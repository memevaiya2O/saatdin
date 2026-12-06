'use strict';
const fs = require('fs');
const path = require('path');
const { run } = require('./exec');
const { dropDatabase } = require('./db');
const { reloadNginx } = require('./deploy');
const { pm2Name } = require('./actions');

/**
 * মেয়াদোত্তীর্ণ সাইট হার্ড-ডিলিট: প্রসেস, nginx, ডেটাবেজ, ফাইল — সব।
 */
async function pruneOnce(cfg, registry, { now = Date.now(), log = () => {} } = {}) {
  const removed = [];
  const errors = [];

  for (const site of registry.all()) {
    if (!site.expiresAt || site.expiresAt > now) continue;
    if (site.status === 'deleting') continue;
    log(`⌛ মেয়াদ শেষ: ${site.slug} (${site.host})`);
    try {
      registry.update(site.id, { status: 'deleting' });
      await deleteSite(cfg, registry, site.id, log);
      removed.push(site.slug);
    } catch (e) {
      errors.push(`${site.slug}: ${e.message}`);
      registry.update(site.id, { status: 'error', lastError: `ডিলিট ব্যর্থ: ${e.message}`.slice(0, 500) });
      log(`❌ ডিলিট ব্যর্থ: ${site.slug} — ${e.message}`);
    }
  }

  // আটকে থাকা building সাইট (৩০ মিনিটের বেশি)
  for (const site of registry.all()) {
    if (site.status === 'building' && site.createdAt && now - site.createdAt > 30 * 60 * 1000) {
      registry.update(site.id, { status: 'error', lastError: 'ডিপ্লয় ৩০ মিনিটের বেশি সময় ধরে চলেছে — বাতিল' });
      log(`⚠️ আটকে থাকা ডিপ্লয় বাতিল: ${site.slug}`);
    }
  }

  return { removed, errors };
}

async function deleteSite(cfg, registry, id, log = () => {}) {
  const site = registry.get(id);
  if (!site) return false;
  const dry = cfg.dryRun;

  // 1) node/next প্রসেস
  if (site.runtime === 'node' || site.runtime === 'next') {
    await run(cfg.pm2Bin, ['delete', pm2Name(site)], { dryRun: dry, onLine: log, allowedToFail: true });
  }

  // 2) nginx কনফিগ
  const conf = path.join(cfg.nginxDir, `saatdin-${site.id}.conf`);
  try { fs.unlinkSync(conf); } catch (_) { /* ignore */ }

  // 3) ডেটাবেজ
  if (site.db) await dropDatabase(cfg, site.db, log);

  // 4) ফাইল
  if (site.appDir && site.appDir.startsWith(path.resolve(cfg.sitesDir))) {
    fs.rmSync(site.appDir, { recursive: true, force: true });
    const root = path.dirname(site.appDir);
    if (root !== path.resolve(cfg.sitesDir)) {
      try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) { /* ignore */ }
    }
  }

  // 5) লগ সাইটের (ডিপ্লয় লগ রেখে দিই — debugging কাজে লাগে, ৭ দিনের জন্য সাইটসহ মুছবে না)
  await reloadNginx(cfg, log, dry);

  registry.remove(id);
  log(`🗑️ সম্পূর্ণ মুছে ফেলা হয়েছে: ${site.slug}`);
  return true;
}

module.exports = { pruneOnce, deleteSite };
