'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { mkdtemp, cookieFrom } = require('./helpers');
const { createAdmin } = require('../src/auth');
const { Registry } = require('../src/registry');

// ---------- harness ----------
async function withServer(fn) {
  const dataDir = mkdtemp('sd-api-data-');
  const sitesDir = mkdtemp('sd-api-sites-');
  const nginxDir = mkdtemp('sd-api-nginx-');
  createAdmin(dataDir, 'admin', 'testpass123');
  const { start } = require('../server');
  const { server } = await start({
    dataDir, sitesDir, nginxDir,
    baseDomain: 'test.local',
    sitePattern: '{slug}.{base}',
    expiryDays: 7,
    publicEdit: true,
    dryRun: true,
    quiet: true,
    listen: { host: '127.0.0.1', port: 0 },
    portRange: [18300, 18399],
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base, { dataDir, sitesDir, nginxDir });
  } finally {
    server.close();
  }
}

async function get(base, url, cookie, extra = {}) {
  const res = await fetch(base + url, { headers: { ...(cookie ? { cookie } : {}), ...extra } });
  let parsed = null;
  try { parsed = await res.json(); } catch {}
  return { status: res.status, json: () => parsed, res };
}

async function post(base, url, body, cookie, extra = {}, raw = null) {
  const res = await fetch(base + url, {
    method: 'POST',
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...extra,
    },
    body: raw ?? (body ? JSON.stringify(body) : null),
  });
  let parsed = null;
  try { parsed = await res.json(); } catch {}
  return { status: res.status, json: () => parsed, res };
}

async function login(base) {
  const res = await fetch(`${base}/login`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'username=admin&password=testpass123',
  });
  assert.strictEqual(res.status, 302);
  return cookieFrom(res);
}

// Create a site through the API, then read the full record (incl. appDir) from the registry file.
async function tempSite(ctx, base, cookie, slug) {
  const r = await post(base, '/api/v1/sites', {
    slug, source: 'git', url: 'https://example.invalid/saatdin-test.git',
  }, cookie);
  assert.ok(r.status === 201 || r.status === 200,
    `create ${slug} failed: ${r.status} ${JSON.stringify(r.json())}`);
  const site = new Registry(ctx.dataDir).getBySlug(slug);
  assert.ok(site, `registry has no ${slug}`);
  return site;
}

// ---------- tests ----------
test('GET /api/v1/ping is open', async () => withServer(async (base) => {
  const r = await get(base, '/api/v1/ping');
  assert.equal(r.status, 200);
  assert.equal(r.json().ok, true);
  assert.equal(r.json().name, 'saatdin');
}));

test('admin endpoints require session or token', async () => withServer(async (base) => {
  let r = await get(base, '/api/v1/sites');
  assert.equal(r.status, 401);
  r = await get(base, '/api/v1/sites?token=nope');
  assert.equal(r.status, 401);
}));

test('token grants access to admin endpoints + rotate works', async () => withServer(async (base) => {
  const jar = await login(base);
  let r = await post(base, '/api/token/rotate', null, jar);
  assert.equal(r.status, 200);
  const token = r.json().token;
  assert.ok(token.length > 20);

  r = await get(base, '/api/v1/sites', null, { Authorization: `Bearer ${token}` });
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.json().sites));

  r = await get(base, `/api/v1/sites?token=${token}`);
  assert.equal(r.status, 200);

  r = await post(base, '/api/v1/sites', { slug: 'tokenapp', source: 'git', url: 'https://example.invalid/t.git' }, null, {
    Authorization: `Bearer ${token}`,
  });
  assert.equal(r.status, 201, JSON.stringify(r.json()));
  assert.equal(r.json().slug, 'tokenapp');
}));

test('file save + read via API (publicEdit mirror)', async () => withServer(async (base, ctx) => {
  const jar = await login(base);
  const site = await tempSite(ctx, base, jar, 'fileapp');
  let r = await post(base, '/api/v1/sites/fileapp/file', { path: 'a/b.txt', content: 'hello api' });
  assert.equal(r.status, 200, JSON.stringify(r.json()));
  assert.equal(fs.readFileSync(path.join(site.appDir, 'a/b.txt'), 'utf8'), 'hello api');
  r = await get(base, '/api/v1/sites/fileapp/file?path=a/b.txt');
  assert.equal(r.status, 200);
  assert.equal(r.json().content, 'hello api');
}));

test('folder + rename + recursive delete via API', async () => withServer(async (base, ctx) => {
  const jar = await login(base);
  const site = await tempSite(ctx, base, jar, 'treeapp');
  assert.equal((await post(base, '/api/v1/sites/treeapp/folder', { path: 'x' })).status, 200);
  assert.equal((await post(base, '/api/v1/sites/treeapp/file', { path: 'x/1.txt', content: '1' })).status, 200);
  assert.equal((await post(base, '/api/v1/sites/treeapp/file', { path: 'x/2.txt', content: '2' })).status, 200);
  assert.equal((await post(base, '/api/v1/sites/treeapp/rename', { from: 'x', to: 'y' })).status, 200);
  assert.ok(fs.existsSync(path.join(site.appDir, 'y/1.txt')));
  const r = await post(base, '/api/v1/sites/treeapp/file', { path: 'y', __delete: true, __recursive: true });
  assert.equal(r.status, 200, JSON.stringify(r.json()));
  assert.ok(!fs.existsSync(path.join(site.appDir, 'y')));
}));

test('upload endpoint stores files under root', async () => withServer(async (base, ctx) => {
  const jar = await login(base);
  const site = await tempSite(ctx, base, jar, 'upapp');
  const r = await post(base, '/api/v1/sites/upapp/upload?path=', null, null, {
    'x-filename': 'hello.txt',
    'content-type': 'text/plain',
  }, Buffer.from('uploaded!'));
  assert.equal(r.status, 200, JSON.stringify(r.json()));
  assert.equal(fs.readFileSync(path.join(site.appDir, 'hello.txt'), 'utf8'), 'uploaded!');
}));

test('reviews: like once per visitor, post, list, admin delete', async () => withServer(async (base, ctx) => {
  const jar = await login(base);
  await tempSite(ctx, base, jar, 'revapp');

  let r = await post(base, '/api/v1/sites/revapp/reviews', { action: 'like', visitorId: 'v1' });
  assert.equal(r.status, 200, JSON.stringify(r.json()));
  assert.equal(r.json().likes, 1);
  r = await post(base, '/api/v1/sites/revapp/reviews', { action: 'like', visitorId: 'v1' });
  assert.equal(r.json().likes, 1);
  assert.equal(r.json().already, true);

  r = await post(base, '/api/v1/sites/revapp/reviews', { name: 'A', rating: 5, text: 'Great!', visitorId: 'v2' });
  assert.equal(r.status, 201, JSON.stringify(r.json()));

  r = await get(base, '/api/v1/sites/revapp/reviews');
  assert.equal(r.json().reviews.length, 1);
  assert.equal(r.json().avg, 5);

  r = await post(base, '/api/v1/sites/revapp/reviews', { name: 'B', rating: 9, text: 'x', visitorId: 'v3' });
  assert.equal(r.status, 400);

  const at = (await get(base, '/api/v1/sites/revapp/reviews')).json().reviews[0].at;
  r = await post(base, '/api/v1/sites/revapp/reviews', { action: 'delete', at });
  assert.equal(r.status, 401, 'anonymous cannot delete reviews');
  r = await post(base, '/api/v1/sites/revapp/reviews', { action: 'delete', at }, jar);
  assert.equal(r.status, 200);
  assert.equal((await get(base, '/api/v1/sites/revapp/reviews')).json().reviews.length, 0);
}));

test('extend/delete/action still guarded on the API alias', async () => withServer(async (base, ctx) => {
  const jar = await login(base);
  const site = await tempSite(ctx, base, jar, 'guardapp');
  assert.equal((await post(base, '/api/v1/sites/guardapp/extend')).status, 401);
  const act = await post(base, '/api/v1/sites/guardapp/action', { action: 'restart' });
  assert.notEqual(act.status, 401, 'action mirrors publicEdit (open to link holders)');
  const r = await fetch(`${base}/api/v1/sites/guardapp`, { method: 'DELETE' });
  assert.equal(r.status, 401);
  assert.ok(fs.existsSync(site.appDir));
}));
