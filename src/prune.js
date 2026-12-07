'use strict';
const fs = require('fs');
const path = require('path');
const { run } = require('./exec');
const { dropDatabase } = require('./db');
const { reloadNginx } = require('./deploy');
const { pm2Name } = require('./actions');

/**
 * Hard-delete expired sites: process, nginx, database, files — everything.
 */
async function pruneOnce(cfg, registry, { now = Date.now(), log = () => {} } = {}) {
  const removed = [];
  const errors = [];

  for (const site of registry.all()) {
    if (!site.expiresAt || site.expiresAt > now) continue;
    if (site.status === 'deleting') continue;
    log(`⌛ Expired: ${site.slug} (${site.host})`);
    try {
      registry.update(site.id, { status: 'deleting' });
      await deleteSite(cfg, registry, site.id, log);
      removed.push(site.slug);
    } catch (e) {
      errors.push(`${site.slug}: ${e.message}`);
      registry.update(site.id, { status: 'error', lastError: `Delete failed: ${e.message}`.slice(0, 500) });
      log(`❌ Delete failed: ${site.slug} — ${e.message}`);
    }
  }

  // builds stuck for more than 30 minutes
  for (const site of registry.all()) {
    if (site.status === 'building' && site.createdAt && now - site.createdAt > 30 * 60 * 1000) {
      registry.update(site.id, { status: 'error', lastError: 'Deploy was running for over 30 minutes — cancelled' });
      log(`⚠️ Stuck build cancelled: ${site.slug}`);
    }
  }

  return { removed, errors };
}

async function deleteSite(cfg, registry, id, log = () => {}) {
  const site = registry.get(id);
  if (!site) return false;
  const dry = cfg.dryRun;

  // 1) node/next process
  if (site.runtime === 'node' || site.runtime === 'next') {
    await run(cfg.pm2Bin, ['delete', pm2Name(site)], { dryRun: dry, onLine: log, allowedToFail: true });
  }

  // 2) nginx config
  const conf = path.join(cfg.nginxDir, `saatdin-${site.id}.conf`);
  try { fs.unlinkSync(conf); } catch (_) { /* ignore */ }

  // 3) database
  if (site.db) await dropDatabase(cfg, site.db, log);

  // 4) files
  if (site.appDir && site.appDir.startsWith(path.resolve(cfg.sitesDir))) {
    fs.rmSync(site.appDir, { recursive: true, force: true });
    const root = path.dirname(site.appDir);
    if (root !== path.resolve(cfg.sitesDir)) {
      try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) { /* ignore */ }
    }
  }

  await reloadNginx(cfg, log, dry);

  registry.remove(id);
  log(`🗑️ Fully deleted: ${site.slug}`);
  return true;
}

module.exports = { pruneOnce, deleteSite };
