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
        reject(Object.assign(new Error('ফাইল খুব বড় (সীমা ' + Math.round(limit / 1024 / 1024) + 'MB)'), { code: 413 }));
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
    catch (_) { throw Object.assign(new Error('ভুল JSON'), { code: 400 }); }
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
      if (size > limit) fail(Object.assign(new Error('জিপ খুব বড় (সীমা ' + Math.round(limit / 1024 / 1024) + 'MB)'), { code: 413 }));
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
    if (isAdmin(req)) return true;
    sendJson(res, 401, { error: 'অ্যাডমিন লগইন প্রয়োজন' });
    return false;
  };

  const canViewSite = (req) => cfg.publicEdit || isAdmin(req);

  const csrfOf = (req) => {
    const s = sessionOf(req);
    return s ? auth.issueSession(secret, s.u, 0.0001) : ''; // page-embedded token (short-lived, informational)
  };
  // পেজে বসানো টোকেন = সেশন টোকেনের সরাসরি রেফারেন্স নয়; Origin check মূল নিরাপত্তা
  const pageCsrf = (req) => {
    const s = sessionOf(req);
    return s ? `${s.i}:${s.u}` : 'public';
  };

  function siteBySlug(req, res, slug) {
    const site = registry.getBySlug(slug);
    if (!site) { sendJson(res, 404, { error: 'সাইট পাওয়া যায়নি' }); return null; }
    return site;
  }

  async function createFromInput(req, res, q) {
    if (!needAdmin(req, res)) return;
    if (!auth.sameOriginOk(req)) return sendJson(res, 403, { error: 'অরিজিন মিলছে না' });

    const slug = slugify(q.slug);
    if (!slug || slug.length < 2) return sendJson(res, 400, { error: 'স্লাগ অবৈধ (কমপক্ষে ২ অক্ষর, a-z0-9-)' });
    if (registry.getBySlug(slug)) return sendJson(res, 409, { error: 'এই স্লাগে সাইট আছে' });

    const sourceType = q.source || 'git';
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
      await readJson(req, 64 * 1024).catch(() => ({}));
      const url = String(q.url || '').trim();
      if (!/^https?:\/\/.+/.test(url) && !/^git@.+/.test(url) && !url.startsWith('/')) {
        return sendJson(res, 400, { error: 'গিট URL দিন (https://...)' });
      }
      source = { type: 'git', url, branch: String(q.branch || '').trim() || null };
    } else {
      return sendJson(res, 400, { error: 'সোর্স টাইপ হবে zip বা git' });
    }

    const id = randomId(6);
    const now = Date.now();
    source.runtime = q.runtime && q.runtime !== 'auto' ? q.runtime : 'auto';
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

    // ব্যাকগ্রাউন্ডে ডিপ্লয়
    deploySite(cfg, registry, site, { source, dbEngine: q.db || 'none' })
      .catch((e) => console.error('deploy error', slug, e.message))
      .finally(() => { try { if (tmpZip) fs.unlinkSync(tmpZip); } catch (_) { /* ignore */ } });

    sendJson(res, 201, { ok: true, slug, host: site.host, expiresAt: site.expiresAt });
  }

  async function handle(req, res) {
    const u = new URL(req.url, 'http://localhost');
    const p = u.pathname;
    const q = Object.assign(parseQuery(req.url), Object.fromEntries(u.searchParams));
    const method = req.method;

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
      if (isAdmin(req)) return sendHtml(res, 302, metaRedirect('/'));
      return sendHtml(res, 200, views.loginView({ csrf: pageCsrf(req) }));
    }
    if (method === 'POST' && p === '/login') {
      if (!auth.sameOriginOk(req)) return sendJson(res, 403, { error: 'forbidden' });
      const body = await readBody(req, 8192).catch(() => Buffer.alloc(0));
      const form = parseQuery('?' + body.toString('utf8'));
      const a = admin();
      if (!a) return sendHtml(res, 500, '<p>অ্যাডমিন তৈরি হয়নি — <code>node bin/setup-admin.js</code> চালান।</p>');
      if (a.username === form.username && auth.verifyPassword(a, form.password)) {
        const tok = auth.issueSession(secret, a.username, 7);
        return send(res, 302, '', {
          'Set-Cookie': `${auth.COOKIE}=${tok}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${7 * 86400}`,
          Location: '/',
        });
      }
      return sendHtml(res, 401, views.loginView({ error: 'ইউজারনেম বা পাসওয়ার্ড ভুল', csrf: pageCsrf(req) }));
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

    let m = p.match(/^\/api\/sites\/([a-z0-9-]+)\/(tree|file|action|logs|status|delete|extend)$/);
    if (m) {
      const [, slug, what] = m;
      const site = siteBySlug(req, res, slug);
      if (!site) return;

      if (what === 'status' && method === 'GET') {
        if (!canViewSite(req)) return sendJson(res, 401, { error: 'unauthorized' });
        return sendJson(res, 200, publicSite(site));
      }

      if (what === 'delete' && method === 'POST') {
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
            return sendJson(res, 404, { error: 'ফাইল নেই' });
          }
          if (fs.statSync(abs).size > 3 * 1024 * 1024) return sendJson(res, 413, { error: '৩MB এর বড় ফাইল এডিটযোগ্য নয়' });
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
            if (!fs.existsSync(abs)) return sendJson(res, 404, { error: 'ফাইল নেই' });
            if (fs.statSync(abs).isDirectory()) return sendJson(res, 400, { error: 'ফোল্ডার সরাসরি মুছা যায় না' });
            fs.unlinkSync(abs);
            return sendJson(res, 200, { ok: true, deleted: body.path });
          }
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, String(body.content ?? ''));
          return sendJson(res, 200, { ok: true, saved: body.path });
        } catch (e) {
          return sendJson(res, e.code === 413 ? 413 : 400, { error: e.message });
        }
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

    // ---------- public site page ----------
    m = p.match(/^\/s\/([a-z0-9-]+)$/);
    if (m && method === 'GET') {
      const site = registry.getBySlug(m[1]);
      if (!site) return sendHtml(res, 404, views.layout({ title: 'নেই', body: '<div class="card"><h1>৪০৪ — সাইট পাওয়া যায়নি</h1></div>', csrf: pageCsrf(req) }));
      if (!canViewSite(req)) return send(res, 302, '', { Location: '/login' });
      const tree = fileTree(site.appDir, '');
      return sendHtml(res, 200, views.siteView({
        site, admin: isAdmin(req) ? admin() : null, csrf: pageCsrf(req), tree,
      }));
    }

    if (p === '/favicon.ico') return send(res, 204, '');

    return sendHtml(res, 404, views.layout({
      title: '৪০৪',
      body: '<div class="card"><h1>৪০৪</h1><p class="muted">পাওয়া যায়নি — <a href="/">ড্যাশবোর্ড</a></p></div>',
      csrf: pageCsrf(req),
    }));
  }

  return async function app(req, res) {
    try {
      await handle(req, res);
    } catch (e) {
      console.error(e);
      if (!res.headersSent) sendJson(res, e.code && e.code < 600 ? e.code : 500, { error: e.message || 'সার্ভার সমস্যা' });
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

function metaRedirect(to) {
  return `<meta http-equiv="refresh" content="0;url=${escapeHtml(to)}">`;
}

module.exports = { createApp, publicSite };
