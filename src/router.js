'use strict';
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const { siteHost } = require('./config');
const { Registry } = require('./registry');
const { deploySite, allocatePort } = require('./deploy');
const { siteAction, siteLogs } = require('./actions');
const { pruneOnce, deleteSite } = require('./prune');
const { fileTree } = require('./detect');
const { safeJoin, slugify, randomId, parseQuery, escapeHtml } = require('./util');
const auth = require('./auth');
const views = require('./views');
const { ReviewStore } = require('./store');

const PUBLIC_FILES = {
  '/public/style.css': 'text/css; charset=utf-8',
  '/public/app.js': 'application/javascript; charset=utf-8',
};

function send(res, code, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  res.writeHead(code, Object.assign({ 'Content-Length': buf.length }, headers));
  res.end(buf);
}

function sendHtml(res, code, html) {
  send(res, code, html, { 'Content-Type': 'text/html; charset=utf-8' });
}

function sendJson(res, code, obj) {
  send(res, code, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8' });
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('File too large (limit ' + Math.round(limit / 1024 / 1024) + 'MB)'), { code: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function readJson(req, limit = 6 * 1024 * 1024) {
  return readBody(req, limit).then((b) => {
    if (!b.length) return {};
    try { return JSON.parse(b.toString('utf8')); }
    catch (_) { throw Object.assign(new Error('Invalid JSON'), { code: 400 }); }
  });
}

function streamToFile(req, dest, limit) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const out = fs.createWriteStream(dest);
    let size = 0;
    let failed = false;
    const fail = (e) => {
      if (failed) return;
      failed = true;
      try { out.destroy(); fs.unlinkSync(dest); } catch (_) { /* ignore */ }
      reject(e);
    };
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) fail(Object.assign(new Error('Zip too large (limit ' + Math.round(limit / 1024 / 1024) + 'MB)'), { code: 413 }));
    });
    req.on('error', fail);
    out.on('error', fail);
    out.on('finish', () => { if (!failed) resolve(size); });
    req.pipe(out);
  });
}

function createApp(cfg) {
  const registry = new Registry(cfg.dataDir);
  const secret = auth.ensureSecret(cfg.dataDir);
  const admin = () => auth.loadAdmin(cfg.dataDir);
  const maxZip = cfg.maxZipBytes || 300 * 1024 * 1024;
  const reviews = new ReviewStore(cfg.dataDir);

  // ---- API token (for /api/v1 automation; admin session also works) ----
  const tokenFile = path.join(cfg.dataDir, 'api-token');
  const getApiToken = () => {
    try {
      const t = fs.readFileSync(tokenFile, 'utf8').trim();
      if (t.length >= 16) return t;
    } catch (_) { /* create below */ }
    const t = randomId(24);
    fs.mkdirSync(cfg.dataDir, { recursive: true });
    fs.writeFileSync(tokenFile, t, { mode: 0o600 });
    return t;
  };
  const tokenOk = (req) => {
    const h = String(req.headers.authorization || '');
    const bearer = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
    const qtok = String((req._query && req._query.token) || '');
    const given = bearer || qtok;
    return !!given && given === getApiToken();
  };

  const sessionOf = (req) => {
    const s = auth.sessionFromRequest(cfg, secret, req);
    if (s && auth.isRevoked(cfg.dataDir, s)) return null;
    return s;
  };
  const isAdmin = (req) => {
    const s = sessionOf(req);
    if (!s) return false;
    const a = admin();
    return !!a && s.u === a.username;
  };

  const needAdmin = (req, res) => {
    if (isAdmin(req) || tokenOk(req)) return true;
    sendJson(res, 401, { error: 'Admin login or API token required' });
    return false;
  };

  const canViewSite = (req) => cfg.publicEdit || isAdmin(req);

  const pageCsrf = (req) => {
    const s = sessionOf(req);
    return s ? `${s.i}:${s.u}` : 'public';
  };

  function siteBySlug(req, res, slug) {
    const site = registry.getBySlug(slug);
    if (!site) { sendJson(res, 404, { error: 'Site not found' }); return null; }
    return site;
  }

  async function createFromInput(req, res, q) {
    if (!needAdmin(req, res)) return;
    if (!auth.sameOriginOk(req)) return sendJson(res, 403, { error: 'Origin mismatch' });

    // API clients send JSON {slug,source,url,branch,db,...}; web sends query params.
    let body = {};
    const ct = String(req.headers['content-type'] || '');
    if (ct.includes('application/json')) {
      body = await readJson(req, 64 * 1024).catch(() => ({}));
    }
    const src = Object.assign({}, q, body);

    const slug = slugify(src.slug);
    if (!slug || slug.length < 2) return sendJson(res, 400, { error: 'Invalid slug (min 2 chars, a-z0-9-)' });
    if (registry.getBySlug(slug)) return sendJson(res, 409, { error: 'A site with this slug already exists' });

    const sourceType = src.source || 'git';
    let source;
    let tmpZip = null;

    if (sourceType === 'zip') {
      tmpZip = path.join(cfg.dataDir, 'tmp', `${randomId(8)}.zip`);
      try {
        await streamToFile(req, tmpZip, maxZip);
      } catch (e) {
        return sendJson(res, e.code || 500, { error: e.message });
      }
      source = { type: 'zip', filename: String(req.headers['x-filename'] || 'project.zip'), path: tmpZip };
    } else if (sourceType === 'git') {
      const url = String(src.url || '').trim();
      if (!/^https?:\/\/.+/.test(url) && !/^git@.+/.test(url) && !url.startsWith('/')) {
        return sendJson(res, 400, { error: 'Invalid git URL (use https://...)' });
      }
      source = { type: 'git', url, branch: String(src.branch || '').trim() || null };
    } else {
      return sendJson(res, 400, { error: 'Source type must be zip or git' });
    }

    const id = randomId(6);
    const now = Date.now();
    source.runtime = src.runtime && src.runtime !== 'auto' ? src.runtime : 'auto';
    const site = {
      id,
      slug,
      host: siteHost(cfg, slug),
      port: allocatePort(cfg, registry),
      runtime: null,
      runtimeHint: source.runtime !== 'auto' ? source.runtime : null,
      status: 'building',
      createdAt: now,
      expiresAt: now + cfg.expiryDays * 86400000,
      source,
      db: null,
      appDir: path.join(cfg.sitesDir, id),
      createdBy: 'admin',
    };
    registry.put(site);
    if (tmpZip) source.path = tmpZip;

    // deploy in background
    deploySite(cfg, registry, site, { source, dbEngine: src.db || 'none' })
      .catch((e) => console.error('deploy error', slug, e.message))
      .finally(() => { try { if (tmpZip) fs.unlinkSync(tmpZip); } catch (_) { /* ignore */ } });

    sendJson(res, 201, { ok: true, slug, host: site.host, expiresAt: site.expiresAt });
  }

  async function handle(req, res) {
    const u = new URL(req.url, 'http://localhost');
    let p = u.pathname;
    const q = Object.assign(parseQuery(req.url), Object.fromEntries(u.searchParams));
    req._query = q;
    // versioned API alias: /api/v1/... == /api/... (token or session on admin ops)
    if (p.startsWith('/api/v1/')) p = '/api/' + p.slice('/api/v1/'.length);
    const method = req.method;

    // ---------- API ping (open — lets clients verify connectivity) ----------
    if (method === 'GET' && (p === '/api/v1/ping' || p === '/api/ping')) {
      return sendJson(res, 200, {
        ok: true, name: 'saatdin', version: '1.0.0',
        auth: isAdmin(req) ? 'session' : (tokenOk(req) ? 'token' : 'anonymous'),
        time: new Date().toISOString(),
      });
    }

    // ---------- health (for platform health checks: Altare, uptime monitors) ----------
    if (method === 'GET' && (p === '/health' || p === '/healthz')) {
      return sendJson(res, 200, { ok: true, name: 'saatdin', time: new Date().toISOString() });
    }

    // ---------- static ----------
    if (method === 'GET' && PUBLIC_FILES[p]) {
      const f = path.join(cfg._root, p.replace(/^\//, ''));
      try {
        return send(res, 200, fs.readFileSync(f), { 'Content-Type': PUBLIC_FILES[p] });
      } catch (_) { return send(res, 404, 'not found'); }
    }

    // ---------- internal: cron prune ----------
    if (p === '/internal/prune' && method === 'POST') {
      if (req.headers['x-sd-internal'] !== secret) return sendJson(res, 403, { error: 'forbidden' });
      const out = await pruneOnce(cfg, registry, { log: (m) => console.log('[prune]', m) });
      return sendJson(res, 200, out);
    }

    // ---------- auth pages ----------
    if (method === 'GET' && p === '/login') {
      if (isAdmin(req)) return send(res, 302, '', { Location: '/' });
      return sendHtml(res, 200, views.loginView({ csrf: pageCsrf(req) }));
    }
    if (method === 'POST' && p === '/login') {
      if (!auth.sameOriginOk(req)) return sendJson(res, 403, { error: 'forbidden' });
      const body = await readBody(req, 8192).catch(() => Buffer.alloc(0));
      const form = parseQuery('?' + body.toString('utf8'));
      const a = admin();
      if (!a) return sendHtml(res, 500, '<p>No admin account — run <code>node bin/setup-admin.js</code>.</p>');
      if (a.username === form.username && auth.verifyPassword(a, form.password)) {
        const tok = auth.issueSession(secret, a.username, 7);
        return send(res, 302, '', {
          'Set-Cookie': `${auth.COOKIE}=${tok}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7 * 86400}`,
          Location: '/',
        });
      }
      return sendHtml(res, 401, views.loginView({ error: 'Wrong username or password', csrf: pageCsrf(req) }));
    }
    if (method === 'POST' && p === '/logout') {
      const s = sessionOf(req);
      if (s) auth.revoke(cfg.dataDir, s);
      return send(res, 302, '', { 'Set-Cookie': `${auth.COOKIE}=; Path=/; Max-Age=0`, Location: '/login' });
    }

    // ---------- admin: dashboard / create ----------
    if (method === 'GET' && p === '/') {
      if (!isAdmin(req)) return send(res, 302, '', { Location: '/login' });
      return sendHtml(res, 200, views.dashboardView({ sites: registry.all(), admin: admin(), csrf: pageCsrf(req) }));
    }
    if (method === 'GET' && p === '/new') {
      if (!isAdmin(req)) return send(res, 302, '', { Location: '/login' });
      return sendHtml(res, 200, views.newSiteView({ admin: admin(), csrf: pageCsrf(req), expiryDays: cfg.expiryDays }));
    }

    // ---------- API: sites ----------
    if (p === '/api/sites' && method === 'GET') {
      if (!needAdmin(req, res)) return;
      return sendJson(res, 200, { sites: registry.all().map(publicSite) });
    }
    if (p === '/api/sites' && method === 'POST') {
      return createFromInput(req, res, q);
    }

    // RESTful delete: DELETE /api/sites/:slug (== POST .../delete)
    const md = p.match(/^\/api\/sites\/([a-z0-9-]+)$/);
    if (md && method === 'DELETE') {
      const site = siteBySlug(req, res, md[1]);
      if (!site) return;
      if (!needAdmin(req, res)) return;
      if (!auth.sameOriginOk(req)) return sendJson(res, 403, { error: 'forbidden' });
      deleteSite(cfg, registry, site.id, () => {}).catch((e) => console.error(e));
      return sendJson(res, 202, { ok: true, deleting: true });
    }

    let m = p.match(/^\/api\/sites\/([a-z0-9-]+)\/(tree|file|action|logs|status|delete|extend|folder|rename|upload|download|reviews)$/);
    if (m) {
      const [, slug, what] = m;
      const site = siteBySlug(req, res, slug);
      if (!site) return;

      if (what === 'status' && method === 'GET') {
        if (!canViewSite(req)) return sendJson(res, 401, { error: 'unauthorized' });
        return sendJson(res, 200, publicSite(site));
      }

      if (what === 'delete' && (method === 'POST' || method === 'DELETE')) {
        if (!needAdmin(req, res)) return;
        if (!auth.sameOriginOk(req)) return sendJson(res, 403, { error: 'forbidden' });
        deleteSite(cfg, registry, site.id, () => {}).catch((e) => console.error(e));
        return sendJson(res, 202, { ok: true, deleting: true });
      }
      if (what === 'extend' && method === 'POST') {
        if (!needAdmin(req, res)) return;
        if (!auth.sameOriginOk(req)) return sendJson(res, 403, { error: 'forbidden' });
        const base = Math.max(Date.now(), site.expiresAt || 0);
        registry.update(site.id, { expiresAt: base + 7 * 86400000 });
        return sendJson(res, 200, publicSite(registry.get(site.id)));
      }

      if (!canViewSite(req)) return sendJson(res, 401, { error: 'unauthorized' });

      if (what === 'tree' && method === 'GET') {
        const showHidden = q.hidden === '1';
        return sendJson(res, 200, { tree: fileTree(site.appDir, '', { showHidden }) });
      }

      if (what === 'file' && method === 'GET') {
        try {
          const abs = safeJoin(site.appDir, q.path || '');
          if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
            return sendJson(res, 404, { error: 'File not found' });
          }
          if (fs.statSync(abs).size > 3 * 1024 * 1024) return sendJson(res, 413, { error: 'Files larger than 3MB are not editable' });
          return sendJson(res, 200, { path: q.path, content: fs.readFileSync(abs, 'utf8') });
        } catch (e) {
          return sendJson(res, 400, { error: e.message });
        }
      }

      if (what === 'file' && method === 'POST') {
        if (!auth.sameOriginOk(req)) return sendJson(res, 403, { error: 'forbidden' });
        const body = await readJson(req, 6 * 1024 * 1024).catch((e) => { throw e; });
        try {
          const abs = safeJoin(site.appDir, body.path || '');
          if (body.__delete) {
            if (!fs.existsSync(abs)) return sendJson(res, 404, { error: 'Not found' });
            if (fs.statSync(abs).isDirectory()) {
              if (!body.__recursive) return sendJson(res, 400, { error: 'Folder delete requires __recursive: true' });
              fs.rmSync(abs, { recursive: true, force: true });
            } else {
              fs.unlinkSync(abs);
            }
            return sendJson(res, 200, { ok: true, deleted: body.path });
          }
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, String(body.content ?? ''));
          return sendJson(res, 200, { ok: true, saved: body.path });
        } catch (e) {
          return sendJson(res, e.code === 413 ? 413 : 400, { error: e.message });
        }
      }

      // ----- file manager: folder / rename / upload / download -----
      if (what === 'folder' && method === 'POST') {
        if (!auth.sameOriginOk(req)) return sendJson(res, 403, { error: 'forbidden' });
        const b = await readJson(req, 64 * 1024).catch(() => ({}));
        try {
          const abs = safeJoin(site.appDir, b.path || '');
          if (fs.existsSync(abs)) return sendJson(res, 409, { error: 'Already exists' });
          fs.mkdirSync(abs, { recursive: true });
          return sendJson(res, 200, { ok: true, path: b.path });
        } catch (e) { return sendJson(res, 400, { error: e.message }); }
      }

      if (what === 'rename' && method === 'POST') {
        if (!auth.sameOriginOk(req)) return sendJson(res, 403, { error: 'forbidden' });
        const b = await readJson(req, 64 * 1024).catch(() => ({}));
        try {
          const from = safeJoin(site.appDir, b.from || '');
          const to = safeJoin(site.appDir, b.to || '');
          if (!fs.existsSync(from)) return sendJson(res, 404, { error: 'Source not found' });
          if (fs.existsSync(to)) return sendJson(res, 409, { error: 'Target already exists' });
          fs.mkdirSync(path.dirname(to), { recursive: true });
          fs.renameSync(from, to);
          return sendJson(res, 200, { ok: true, from: b.from, to: b.to });
        } catch (e) { return sendJson(res, 400, { error: e.message }); }
      }

      if (what === 'upload' && method === 'POST') {
        if (!auth.sameOriginOk(req)) return sendJson(res, 403, { error: 'forbidden' });
        const dir = String(q.path || '').replace(/\/+$/, '');
        const fname = path.basename(String(req.headers['x-filename'] || 'upload.bin'));
        if (!fname || fname === '.' || fname === '..') return sendJson(res, 400, { error: 'Bad filename' });
        try {
          const absDir = safeJoin(site.appDir, dir);
          const dest = safeJoin(absDir, fname);
          const tmp = dest + '.uploading';
          await streamToFile(req, tmp, 100 * 1024 * 1024);
          fs.renameSync(tmp, dest);
          return sendJson(res, 200, { ok: true, path: (dir ? dir + '/' : '') + fname });
        } catch (e) {
          return sendJson(res, e.code === 413 ? 413 : 400, { error: e.message });
        }
      }

      if (what === 'download' && method === 'GET') {
        try {
          const abs = safeJoin(site.appDir, q.path || '');
          if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
            return sendJson(res, 404, { error: 'File not found' });
          }
          const st = fs.statSync(abs);
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': st.size,
            'Content-Disposition': `attachment; filename="${path.basename(abs).replace(/"/g, '')}"`,
          });
          return fs.createReadStream(abs).pipe(res);
        } catch (e) { return sendJson(res, 400, { error: e.message }); }
      }

      // ----- likes & reviews (open to visitors) -----
      if (what === 'reviews' && method === 'GET') {
        return sendJson(res, 200, reviews.summary(site.id));
      }
      if (what === 'reviews' && method === 'POST') {
        const b = await readJson(req, 64 * 1024).catch(() => ({}));
        try {
          if (b.action === 'like') {
            const r = reviews.like(site.id, b.visitorId);
            return sendJson(res, 200, Object.assign({ ok: true }, r));
          }
          if (b.action === 'delete') {
            if (!isAdmin(req)) return sendJson(res, 401, { error: 'Admin session required' });
            const ok = reviews.removeReview(site.id, b.at);
            return sendJson(res, ok ? 200 : 404, { ok });
          }
          const rev = reviews.addReview(site.id, b);
          return sendJson(res, 201, { ok: true, review: rev, summary: reviews.summary(site.id) });
        } catch (e) { return sendJson(res, 400, { error: e.message }); }
      }

      if (what === 'logs' && method === 'GET') {
        return send(res, 200, siteLogs(cfg, site, q.which || 'deploy'), { 'Content-Type': 'text/plain; charset=utf-8' });
      }

      if (what === 'action' && method === 'POST') {
        if (!auth.sameOriginOk(req)) return sendJson(res, 403, { error: 'forbidden' });
        const body = await readJson(req, 64 * 1024).catch(() => ({}));
        const lines = [];
        const log = (l) => { lines.push(String(l)); if (lines.length > 400) lines.shift(); };
        try {
          const result = await siteAction(cfg, registry, site, String(body.action || ''), body, log);
          const { appendLine } = require('./deploy');
          appendLine(path.join(cfg.dataDir, 'logs', `${site.id}-deploy.log`), `— action ${body.action}`);
          return sendJson(res, result.ok ? 200 : 400, Object.assign({ log: lines.join('\n') }, result));
        } catch (e) {
          return sendJson(res, 500, { ok: false, error: e.message, log: lines.join('\n') });
        }
      }
    }

    // ---------- API token management (admin) ----------
    if (p === '/api/token' && method === 'GET') {
      if (!needAdmin(req, res)) return;
      return sendJson(res, 200, { token: getApiToken() });
    }
    if (p === '/api/token/rotate' && method === 'POST') {
      if (!needAdmin(req, res)) return;
      if (!auth.sameOriginOk(req)) return sendJson(res, 403, { error: 'forbidden' });
      const t = randomId(24);
      fs.writeFileSync(tokenFile, t, { mode: 0o600 });
      return sendJson(res, 200, { token: t });
    }
    if (p === '/api' && method === 'GET') {
      if (!isAdmin(req)) return send(res, 302, '', { Location: '/login' });
      return sendHtml(res, 200, views.apiView({ admin: admin(), csrf: pageCsrf(req), token: getApiToken() }));
    }

    // ---------- public site page ----------
    m = p.match(/^\/s\/([a-z0-9-]+)$/);
    if (m && method === 'GET') {
      const site = registry.getBySlug(m[1]);
      if (!site) return sendHtml(res, 404, views.layout({ title: 'Not found', body: '<div class="card"><h1>404 — site not found</h1></div>', csrf: pageCsrf(req) }));
      if (!canViewSite(req)) return send(res, 302, '', { Location: '/login' });
      const tree = fileTree(site.appDir, '');
      return sendHtml(res, 200, views.siteView({
        site, admin: isAdmin(req) ? admin() : null, csrf: pageCsrf(req), tree,
      }));
    }

    if (p === '/favicon.ico') return send(res, 204, '');

    return sendHtml(res, 404, views.layout({
      title: '404',
      body: '<div class="card"><h1>404</h1><p class="muted">Page not found — <a href="/">dashboard</a></p></div>',
      csrf: pageCsrf(req),
    }));
  }

  return async function app(req, res) {
    try {
      await handle(req, res);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) sendJson(res, e.code && e.code < 600 ? e.code : 500, { error: e.message || 'Server error' });
      else try { res.end(); } catch (_) { /* ignore */ }
    }
  };
}

function publicSite(s) {
  return {
    slug: s.slug, host: s.host, runtime: s.runtime, status: s.status,
    createdAt: s.createdAt, expiresAt: s.expiresAt, port: s.port,
    lastError: s.lastError || null, db: s.db ? { engine: s.db.engine } : null,
  };
}

module.exports = { createApp, publicSite };
