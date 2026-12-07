'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const { mkdtemp, writeFiles, LARAVEL_FILES, NEXT_FILES, gitInit, makeZip, waitFor, cookieFrom } = require('./helpers');
const { createAdmin } = require('../src/auth');

const BASE = 'http://127.0.0.1';

let ctx = null;

async function boot() {
  const dataDir = mkdtemp('sd-data-');
  const sitesDir = mkdtemp('sd-sites-');
  const nginxDir = mkdtemp('sd-nginx-');

  // source repo (git)
  const gitRepo = gitInit(writeFiles(mkdtemp('sd-repo-'), LARAVEL_FILES));
  // next zip
  const nextDir = writeFiles(mkdtemp('sd-next-'), NEXT_FILES);
  const zipPath = makeZip(nextDir, path.join(mkdtemp('sd-zip-'), 'next.zip'));

  createAdmin(dataDir, 'admin', 'testpass123');

  const { start } = require('../server');
  const { server, cfg } = await start({
    dataDir, sitesDir, nginxDir,
    baseDomain: 'test.local',
    sitePattern: '{slug}.{base}',
    expiryDays: 7,
    publicEdit: true,
    dryRun: true,
    listen: { host: '127.0.0.1', port: 0 },
    portRange: [18100, 18199],
  });
  const port = server.address().port;
  const base = `${BASE}:${port}`;

  const login = async () => {
    const res = await fetch(`${base}/login`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=admin&password=testpass123',
    });
    assert.strictEqual(res.status, 302, 'login should redirect');
    return cookieFrom(res);
  };

  return { server, cfg, base, dataDir, sitesDir, nginxDir, gitRepo, zipPath, login };
}

test('e2e: login → git deploy (laravel) → public edit → actions → zip deploy (next)', async (t) => {
  ctx = await boot();
  const { base, dataDir, sitesDir, nginxDir, gitRepo, zipPath, login } = ctx;
  t.after(() => ctx.server.close());

  const anon = (u, o) => fetch(`${base}${u}`, o);

  // --- health endpoint (no auth, for platform health checks) ---
  let res = await anon('/health');
  assert.strictEqual(res.status, 200);
  const health = await res.json();
  assert.strictEqual(health.ok, true);
  assert.strictEqual(health.name, 'saatdin');

  // --- auth ---
  res = await anon('/', { redirect: 'manual' });
  assert.strictEqual(res.status, 302);
  const cookie = await login();
  assert.ok(cookie && cookie.includes('sd_session'));

  res = await anon('/', { headers: { cookie } });
  assert.strictEqual(res.status, 200);
  assert.match(await res.text(), /New site/);

  // wrong password
  res = await anon('/login', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'username=admin&password=nope', redirect: 'manual',
  });
  assert.strictEqual(res.status, 401);

  // --- deploy laravel from git ---
  res = await anon(`/api/sites?slug=laratest&source=git&db=sqlite&runtime=auto&url=${encodeURIComponent(gitRepo)}&branch=main`, {
    method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: '{}',
  });
  const createdTxt = await res.text();
  assert.strictEqual(res.status, 201, createdTxt);
  const created = JSON.parse(createdTxt);
  assert.strictEqual(created.slug, 'laratest');
  assert.strictEqual(created.host, 'laratest.test.local');

  const site = await waitFor(async () => {
    const r = await anon('/api/sites/laratest/status');
    const j = await r.json();
    if (j.status === 'error') throw new Error(j.lastError);
    return j.status === 'running' ? j : null;
  }, { timeout: 20000, message: 'laravel deploy timeout' });
  assert.strictEqual(site.runtime, 'laravel');

  // files and config were created
  const appDirs = fs.readdirSync(sitesDir);
  assert.strictEqual(appDirs.length, 1);
  const appDir = path.join(sitesDir, appDirs[0]);
  assert.ok(fs.existsSync(path.join(appDir, 'artisan')));
  assert.ok(fs.existsSync(path.join(appDir, '.env')));
  const env = fs.readFileSync(path.join(appDir, '.env'), 'utf8');
  assert.match(env, /APP_URL=http:\/\/laratest\.test\.local/);
  const conf = fs.readFileSync(path.join(nginxDir, `saatdin-${fs.readdirSync(nginxDir)[0].replace('saatdin-', '').replace('.conf', '')}.conf`), 'utf8');
  assert.match(conf, /server_name laratest\.test\.local;/);

  // --- public access (no login) ---
  res = await anon('/s/laratest');
  assert.strictEqual(res.status, 200);
  const html = await res.text();
  assert.match(html, /laratest\.test\.local/);
  assert.match(html, /Files \/ Editor/);

  res = await anon('/api/sites/laratest/file?path=artisan');
  assert.strictEqual(res.status, 200);
  assert.match((await res.json()).content, /laravel artisan/);

  // save file — without login (publicEdit)
  res = await anon('/api/sites/laratest/file', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: 'routes/web.php', content: '<?php // edited by anyone' }),
  });
  assert.strictEqual(res.status, 200, await res.text());
  assert.match(fs.readFileSync(path.join(appDir, 'routes/web.php'), 'utf8'), /edited by anyone/);

  // file tree
  res = await anon('/api/sites/laratest/tree');
  const tree = await res.json();
  assert.ok(tree.tree.some((n) => n.name === 'artisan'));

  // action (dry-run)
  res = await anon('/api/sites/laratest/action', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'command', command: 'echo hello-from-site' }),
  });
  const act = await res.json();
  assert.strictEqual(act.ok, true, JSON.stringify(act));
  assert.match(act.log + (act.out || ''), /hello-from-site/);

  // path traversal blocked
  res = await anon('/api/sites/laratest/file?path=../../etc/passwd');
  assert.strictEqual(res.status, 400);

  // --- admin-only actions ---
  res = await anon('/api/sites/laratest/extend', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.strictEqual(res.status, 401);
  res = await anon('/api/sites/laratest/extend', {
    method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: '{}',
  });
  const ext = await res.json();
  assert.ok(ext.expiresAt > Date.now() + 7 * 86400000 - 60000);

  res = await anon('/api/sites', { headers: { cookie } });
  const list = await res.json();
  assert.strictEqual(list.sites.length, 1);

  // --- zip upload: next.js ---
  const zipBuf = fs.readFileSync(zipPath);
  res = await anon('/api/sites?slug=nexttest&source=zip&db=none&runtime=auto', {
    method: 'POST',
    headers: { cookie, 'x-filename': 'next.zip', 'Content-Type': 'application/zip' },
    body: zipBuf,
  });
  assert.strictEqual(res.status, 201, await res.text());

  const site2 = await waitFor(async () => {
    const r = await anon('/api/sites/nexttest/status');
    const j = await r.json();
    if (j.status === 'error') throw new Error(j.lastError);
    return j.status === 'running' ? j : null;
  }, { timeout: 20000, message: 'next deploy timeout' });
  assert.strictEqual(site2.runtime, 'next');
  assert.strictEqual(site2.host, 'nexttest.test.local');

  const appDirs2 = fs.readdirSync(sitesDir);
  assert.strictEqual(appDirs2.length, 2);

  // both on dashboard
  res = await anon('/', { headers: { cookie } });
  const dash = await res.text();
  assert.match(dash, /laratest/);
  assert.match(dash, /nexttest/);

  // duplicate slug
  res = await anon('/api/sites?slug=laratest&source=git&url=x', {
    method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.strictEqual(res.status, 409);

  // logout — cookie cleared (stateless token ends when the browser cookie is gone)
  res = await anon('/logout', { method: 'POST', redirect: 'manual', headers: { cookie } });
  assert.strictEqual(res.status, 302);
  const setCookie = (typeof res.headers.getSetCookie === 'function' && res.headers.getSetCookie()[0]) || res.headers.get('set-cookie') || '';
  assert.match(setCookie, /sd_session=;/);
  res = await anon('/', { redirect: 'manual' }); // without cookie
  assert.strictEqual(res.status, 302);
  res = await anon('/', { redirect: 'manual', headers: { cookie } }); // old token also revoked
  assert.strictEqual(res.status, 302);

  void dataDir;
});
