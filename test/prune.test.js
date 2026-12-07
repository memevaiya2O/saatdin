'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { mkdtemp, writeFiles } = require('./helpers');
const { Registry } = require('../src/registry');
const { pruneOnce, deleteSite } = require('../src/prune');
const { createAdmin } = require('../src/auth');

function makeEnv() {
  const dataDir = mkdtemp('sd-p-data-');
  const sitesDir = mkdtemp('sd-p-sites-');
  const nginxDir = mkdtemp('sd-p-nginx-');
  createAdmin(dataDir, 'admin', 'x');
  const cfg = {
    dataDir, sitesDir, nginxDir, dryRun: false,
    expiryDays: 7, baseDomain: 't.local', sitePattern: '{slug}.{base}',
    pm2Bin: 'pm2', portRange: [1, 2],
    db: { mysql: {}, postgres: {} },
  };
  const registry = new Registry(dataDir);
  return { cfg, registry, sitesDir, nginxDir, dataDir };
}

function addSite(registry, sitesDir, nginxDir, { slug, expired, runtime = 'laravel' }) {
  const id = 'id' + slug;
  const appDir = path.join(sitesDir, id);
  writeFiles(appDir, { 'index.php': '<?php', 'keep.txt': 'x' });
  fs.writeFileSync(path.join(nginxDir, `saatdin-${id}.conf`), '# conf');
  const now = Date.now();
  return registry.put({
    id, slug, host: `${slug}.t.local`, port: 19000 + registry.all().length,
    runtime, status: 'running', createdAt: now,
    expiresAt: expired ? now - 1000 : now + 7 * 86400000,
    appDir, db: { engine: 'sqlite', file: path.join(appDir, 'db.sqlite') },
    source: { type: 'git', url: 'x' },
  });
}

test('prune removes only expired sites (hard delete)', async () => {
  const { cfg, registry, sitesDir, nginxDir } = makeEnv();
  const keep = addSite(registry, sitesDir, nginxDir, { slug: 'keep', expired: false });
  const gone = addSite(registry, sitesDir, nginxDir, { slug: 'gone', expired: true });
  fs.writeFileSync(path.join(sitesDir, gone.id, 'db.sqlite'), 'data');

  const out = await pruneOnce(cfg, registry, { log: () => {} });
  assert.deepStrictEqual(out.removed, ['gone']);
  assert.strictEqual(out.errors.length, 0);

  assert.ok(registry.get(keep.id));
  assert.ok(!registry.get(gone.id));
  assert.ok(fs.existsSync(path.join(sitesDir, keep.id)));
  assert.ok(!fs.existsSync(path.join(sitesDir, gone.id)));
  assert.ok(fs.existsSync(path.join(nginxDir, `saatdin-${keep.id}.conf`)));
  assert.ok(!fs.existsSync(path.join(nginxDir, `saatdin-${gone.id}.conf`)));

  // also removed from the registry file
  const reloaded = new Registry(cfg.dataDir);
  assert.strictEqual(reloaded.all().length, 1);
  assert.strictEqual(reloaded.all()[0].slug, 'keep');
});

test('deleteSite removes node process config + dir', async () => {
  const { cfg, registry, sitesDir, nginxDir } = makeEnv();
  const s = addSite(registry, sitesDir, nginxDir, { slug: 'nodesite', expired: false, runtime: 'node' });
  await deleteSite(cfg, registry, s.id, () => {});
  assert.ok(!registry.get(s.id));
  assert.ok(!fs.existsSync(path.join(sitesDir, s.id)));
  assert.ok(!fs.existsSync(path.join(nginxDir, `saatdin-${s.id}.conf`)));
});

test('registry survives atomic save/load', () => {
  const { registry, dataDir } = makeEnv();
  registry.put({ id: 'a1', slug: 'a', createdAt: 1, expiresAt: 2, port: 5 });
  const r2 = new Registry(dataDir);
  assert.strictEqual(r2.get('a1').slug, 'a');
  r2.remove('a1');
  assert.strictEqual(new Registry(dataDir).all().length, 0);
});
