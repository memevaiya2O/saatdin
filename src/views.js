'use strict';
const { escapeHtml, humanDuration, isoish, formatBytes } = require('./util');

/** Server-rendered HTML views */

function layout({ title, body, admin = null, csrf = '', flash = '' }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · SaatDin</title>
<link rel="stylesheet" href="/public/style.css">
<meta name="csrf" content="${escapeHtml(csrf)}">
</head>
<body>
<header class="topbar">
  <a class="brand" href="/">☀️ <b>SaatDin</b> <span class="muted">7-day temporary hosting</span></a>
  <nav>
    ${admin
      ? `<span class="muted">Signed in as ${escapeHtml(admin.username)}</span>
         <a class="btn ghost" href="/new">＋ New site</a>
         <a class="btn ghost" href="/api">API</a>
         <form method="post" action="/logout" class="inline"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><button class="btn ghost">Log out</button></form>`
      : `<a class="btn ghost" href="/login">Admin login</a>`}
  </nav>
</header>
${flash ? `<div class="flash">${flash}</div>` : ''}
<main class="wrap">
${body}
</main>
<footer class="footer">SaatDin — open source (MIT) · sites auto-delete after 7 days</footer>
<script src="/public/app.js"></script>
</body>
</html>`;
}

function loginView({ error = '', csrf = '' } = {}) {
  return layout({
    title: 'Login',
    body: `<div class="card narrow">
      <h1>Admin login</h1>
      ${error ? `<p class="error">${escapeHtml(error)}</p>` : ''}
      <form method="post" action="/login" class="stack">
        <label>Username<input name="username" autocomplete="username" required autofocus></label>
        <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <button class="btn primary">Sign in</button>
      </form>
    </div>`,
    csrf,
  });
}

function statusBadge(s) {
  const map = {
    running: ['ok', 'Running'], building: ['warn', 'Building'], stopped: ['off', 'Stopped'],
    error: ['err', 'Error'], deleting: ['warn', 'Deleting'],
  };
  const [cls, label] = map[s] || ['off', s];
  return `<span class="badge ${cls}">${label}</span>`;
}

function countdown(site, now = Date.now()) {
  const left = site.expiresAt - now;
  return `<span class="countdown" data-exp="${site.expiresAt}">${left > 0 ? '⏳ ' + humanDuration(left) + ' left' : '⌛ Expired'}</span>`;
}

function dashboardView({ sites, admin, csrf, now = Date.now() }) {
  const cards = sites.map((s) => `
    <article class="site-card ${s.status}">
      <div class="row between">
        <a class="slug" href="/s/${escapeHtml(s.slug)}">${escapeHtml(s.slug)}</a>
        ${statusBadge(s.status)}
      </div>
      <a class="host" href="http://${escapeHtml(s.host)}" target="_blank" rel="noopener">${escapeHtml(s.host)} ↗</a>
      <div class="meta">
        <span class="tag">${escapeHtml(s.runtime || '?')}</span>
        ${s.db ? `<span class="tag db">${escapeHtml(s.db.engine)}</span>` : ''}
        <span class="muted">${isoish(s.createdAt)}</span>
      </div>
      <div class="row between">
        ${countdown(s, now)}
        <a class="btn small" href="/s/${escapeHtml(s.slug)}">Manage</a>
      </div>
      ${s.status === 'error' && s.lastError ? `<pre class="mini-error">${escapeHtml(String(s.lastError).slice(0, 300))}</pre>` : ''}
    </article>`).join('');

  const empty = `<div class="card empty">
      <h2>No sites yet</h2>
      <p class="muted">Deploy a Laravel, PHP, Node.js or Next.js project (zip or git) — it stays public for 7 days.</p>
      <a class="btn primary" href="/new">＋ Create your first site</a>
    </div>`;

  return layout({
    title: 'Dashboard',
    admin, csrf,
    body: `<div class="row between page-head">
        <h1>Your sites <span class="muted small">${sites.length} total</span></h1>
        <a class="btn primary" href="/new">＋ New site</a>
      </div>
      ${sites.length ? `<div class="grid">${cards}</div>` : empty}
      <p class="hint">💡 Anyone with the link can <b>edit</b>, <b>run</b> and <b>restart</b> the code — no restrictions.</p>`,
  });
}

function newSiteView({ admin, csrf, error = '', form = {}, expiryDays = 7 } = {}) {
  return layout({
    title: 'New site',
    admin, csrf,
    body: `<div class="card narrow">
      <h1>＋ New site</h1>
      ${error ? `<p class="error">${escapeHtml(error)}</p>` : ''}
      <form id="new-site" class="stack" enctype="multipart/form-data">
        <label>Site slug (URL: <code id="slug-preview">your-app</code>.…)
          <input name="slug" id="slug" pattern="[a-z0-9-]{2,48}" placeholder="my-app" required value="${escapeHtml(form.slug || '')}">
        </label>

        <fieldset>
          <legend>Source</legend>
          <div class="tabs" id="src-tabs">
            <button type="button" class="tab active" data-src="zip">Upload ZIP</button>
            <button type="button" class="tab" data-src="git">Git URL</button>
          </div>
          <div class="src-panel" data-src="zip">
            <label>Project .zip file
              <input type="file" name="zip" id="zip" accept=".zip">
            </label>
            <p class="muted small">Must contain artisan / composer.json / package.json. Better to leave vendor or node_modules out of the zip.</p>
          </div>
          <div class="src-panel hidden" data-src="git">
            <label>Repository URL<input name="giturl" id="giturl" placeholder="https://github.com/user/repo.git"></label>
            <label>Branch<input name="branch" placeholder="main"></label>
          </div>
        </fieldset>

        <label>Database
          <select name="db" id="db">
            <option value="none">None</option>
            <option value="mysql">MySQL / MariaDB</option>
            <option value="postgres">PostgreSQL</option>
            <option value="sqlite">SQLite</option>
          </select>
        </label>

        <label>Runtime (auto-detected)
          <select name="runtime">
            <option value="auto">Auto-detect</option>
            <option value="laravel">Laravel</option>
            <option value="php">Plain PHP</option>
            <option value="next">Next.js</option>
            <option value="node">Node.js</option>
          </select>
        </label>

        <button class="btn primary" id="submit-btn">🚀 Deploy</button>
        <div id="deploy-progress" class="progress hidden">
          <div class="spinner"></div>
          <pre id="deploy-log" class="logbox"></pre>
        </div>
      </form>
      <p class="hint">Lifetime: <b>${escapeHtml(String(expiryDays))} days</b> from deploy. After that everything (files, database, process) is auto-deleted.</p>
    </div>`,
  });
}

function fileTreeHtml(nodes, depth = 0) {
  return nodes.map((n) => {
    if (n.type === 'dir') {
      return `<div class="tree-dir">
        <div class="tree-label" data-toggle="${escapeHtml(n.path)}">📁 ${escapeHtml(n.name)}</div>
        <div class="tree-children" data-children="${escapeHtml(n.path)}">${fileTreeHtml(n.children, depth + 1)}</div>
      </div>`;
    }
    return `<button class="tree-file" data-path="${escapeHtml(n.path)}" title="${escapeHtml(n.path)}">📄 ${escapeHtml(n.name)} <span class="muted tiny">${formatBytes(n.size)}</span></button>`;
  }).join('');
}

function siteView({ site, admin, csrf, tree, now = Date.now() }) {
  const isNode = site.runtime === 'node' || site.runtime === 'next';
  const dbInfo = site.db
    ? `<tr><th>Database</th><td><code>${escapeHtml(site.db.engine)}</code> · name <code>${escapeHtml(site.db.database || site.db.file || '')}</code>
        ${site.db.username ? `<br>user <code>${escapeHtml(site.db.username)}</code> · password <code>${escapeHtml(site.db.password)}</code>` : ''}
        <br>host <code>127.0.0.1</code></td></tr>`
    : '<tr><th>Database</th><td class="muted">none</td></tr>';

  const tools = `
    <div class="tool-grid">
      <button class="btn" data-action="restart">🔄 Restart</button>
      ${isNode ? '<button class="btn" data-action="stop">⏹ Stop</button><button class="btn" data-action="start">▶ Start</button><button class="btn" data-action="build">🏗 Build</button>' : ''}
      <button class="btn" data-action="install">📦 Install (composer/npm)</button>
      ${site.runtime === 'laravel' ? '<button class="btn" data-action="migrate">🧱 Migrate</button><button class="btn" data-action="key:generate">🔑 APP_KEY</button><button class="btn" data-action="cache:clear">🧹 Clear cache</button>' : ''}
    </div>
    <div class="cmd-row">
      <input id="cmd-input" placeholder="Any command — e.g. ls -la, cat .env, npx prisma db push ...">
      <button class="btn primary" id="cmd-run">Run</button>
    </div>
    <pre id="action-out" class="logbox">Output will appear here…</pre>`;

  const info = `
    <table class="info">
      <tr><th>Public URL</th><td><a href="http://${escapeHtml(site.host)}" target="_blank" rel="noopener">http://${escapeHtml(site.host)} ↗</a></td></tr>
      <tr><th>Slug</th><td><code>${escapeHtml(site.slug)}</code></td></tr>
      <tr><th>Runtime</th><td><code>${escapeHtml(site.runtime || '-')}</code></td></tr>
      <tr><th>Internal port</th><td><code>${escapeHtml(String(site.port || '-'))}</code></td></tr>
      <tr><th>Created</th><td>${isoish(site.createdAt)}</td></tr>
      <tr><th>Expires</th><td>${isoish(site.expiresAt)} — ${countdown(site, now)}</td></tr>
      ${dbInfo}
      <tr><th>Source</th><td>${site.source && site.source.type === 'git'
        ? `<code>${escapeHtml(site.source.url)}</code> (${escapeHtml(site.source.branch || '-')})`
        : escapeHtml((site.source && site.source.filename) || '-')}</td></tr>
    </table>
    ${admin ? `<div class="admin-zone">
      <h3>Admin actions</h3>
      <div class="tool-grid">
        <button class="btn" data-admin="extend">＋ Extend 7 days</button>
        <button class="btn danger" data-admin="delete">🗑 Delete now</button>
      </div>
    </div>` : ''}`;

  const logs = `
    <div class="tabs" id="log-tabs">
      <button class="tab active" data-which="deploy">Deploy log</button>
      <button class="tab" data-which="runtime">Runtime log</button>
      <button class="tab" data-which="access">nginx access</button>
      <button class="tab" data-which="reload">↻ Refresh</button>
    </div>
    <pre id="log-out" class="logbox tall">Loading…</pre>`;

  const reviewsPanel = `
    <div class="card" id="reviews-box">
      <div class="row between">
        <div>
          <div class="big-stars" id="rv-avg">☆☆☆☆☆</div>
          <span class="muted" id="rv-stats">loading…</span>
        </div>
        <button class="btn primary" id="rv-like">👍 Like <span id="rv-likes">0</span></button>
      </div>
      <hr class="soft">
      <div class="row" id="rv-form">
        <input id="rv-name" placeholder="Your name" maxlength="40" style="max-width:180px">
        <select id="rv-rating" style="max-width:110px">
          <option value="5">★★★★★</option><option value="4">★★★★☆</option>
          <option value="3">★★★☆☆</option><option value="2">★★☆☆☆</option><option value="1">★☆☆☆☆</option>
        </select>
        <input id="rv-text" placeholder="Write a review…" maxlength="1000" style="flex:1">
        <button class="btn primary" id="rv-submit">Post</button>
      </div>
      <div id="rv-list" class="rv-list">No reviews yet — be the first!</div>
    </div>`;

  const editor = `
    <div class="editor-wrap">
      <aside class="tree" id="tree">
        <div class="tree-head">
          <span>Files</span>
          <span>
            <button class="btn tiny" id="btn-newfile">＋ File</button>
            <button class="btn tiny" id="btn-refresh-tree">↻</button>
          </span>
        </div>
        <div id="tree-body">${fileTreeHtml(tree)}</div>
      </aside>
      <section class="editor">
        <div class="editor-bar">
          <span id="cur-file" class="muted">Pick a file (from the left)</span>
          <span class="row">
            <button class="btn tiny" id="btn-upload" title="Upload file into selected folder">⬆ Upload</button>
            <button class="btn tiny" id="btn-newdir" title="New folder">📁＋</button>
            <button class="btn tiny" id="btn-rename" title="Rename selected item">✎ Rename</button>
            <button class="btn tiny" id="btn-download" title="Download current file">⬇</button>
            <button class="btn tiny danger" id="btn-delfile">Delete</button>
            <button class="btn tiny primary" id="btn-save">💾 Save (Ctrl+S)</button>
            <input type="file" id="upload-input" multiple hidden>
          </span>
        </div>
        <div class="editor-body">
          <div id="gutter" class="gutter" aria-hidden="true">1</div>
          <textarea id="code" spellcheck="false" placeholder="…"></textarea>
        </div>
      </section>
    </div>`;

  return layout({
    title: site.slug,
    admin, csrf,
    body: `<div class="site-head">
        <div class="row">
          <a class="btn ghost" href="/">←</a>
          <h1>${escapeHtml(site.slug)}</h1>
          ${statusBadge(site.status)}
          ${countdown(site, now)}
        </div>
        <div class="row">
          <a class="btn" href="http://${escapeHtml(site.host)}" target="_blank" rel="noopener">Open site ↗</a>
          <button class="btn" data-action="restart">🔄 Restart</button>
        </div>
      </div>
      ${site.status === 'error' && site.lastError ? `<pre class="error-box">${escapeHtml(site.lastError)}</pre>` : ''}
      <div class="tabs big" id="site-tabs">
        <button class="tab active" data-tab="files">✏️ Files / Editor</button>
        <button class="tab" data-tab="tools">🛠 Tools &amp; Run</button>
        <button class="tab" data-tab="logs">📜 Logs</button>
        <button class="tab" data-tab="info">ℹ️ Info</button>
        <button class="tab" data-tab="reviews">⭐ Reviews</button>
      </div>
      <div class="tab-panel" data-panel="files">${editor}</div>
      <div class="tab-panel hidden" data-panel="tools">${tools}</div>
      <div class="tab-panel hidden" data-panel="logs">${logs}</div>
      <div class="tab-panel hidden" data-panel="info">${info}</div>
      <div class="tab-panel hidden" data-panel="reviews">${reviewsPanel}</div>
      <script>window.SD_SITE = ${JSON.stringify({ slug: site.slug, runtime: site.runtime, status: site.status, admin: !!admin })};</script>`,
  });
}

function apiView({ admin, csrf, token }) {
  const base = typeof window !== 'undefined' ? '' : '';
  const curl = (method, path, body) =>
    `curl -X ${method} 'https://YOUR-PANEL${path}' \
  -H 'Authorization: Bearer ${'$'}SAATDIN_TOKEN'${body ? ` \
  -H 'Content-Type: application/json' \
  -d '${body}'` : ''}`;
  return layout({
    title: 'API',
    admin, csrf,
    body: `<div class="card">
      <h1>🔌 REST API</h1>
      <p class="muted">Everything in the panel is available over HTTP. Admin operations need
      either your <b>admin session</b> or the <b>Bearer token</b> below. Read/edit endpoints for a
      site are open (same as <code>publicEdit</code>).</p>

      <h3>Token</h3>
      <div class="row">
        <input id="api-token" readonly value="${escapeHtml(token)}" style="font-family:monospace">
        <button class="btn" id="api-copy">Copy</button>
        <button class="btn danger" id="api-rotate">Rotate</button>
      </div>

      <h3>Quick test</h3>
      <pre class="logbox">${escapeHtml("curl https://YOUR-PANEL/api/v1/ping")}</pre>

      <h3>Endpoints</h3>
      <table class="info">
        <tr><th>GET</th><td><code>/api/v1/ping</code> — connectivity (open)</td></tr>
        <tr><th>GET</th><td><code>/api/v1/sites</code> — list sites <span class="muted">(token/session)</span></td></tr>
        <tr><th>POST</th><td><code>/api/v1/sites</code> — create <span class="muted">(token/session)</span><br><code>{"slug":"myapp","source":"git","url":"https://github.com/you/repo.git","db":"mysql"}</code></td></tr>
        <tr><th>GET</th><td><code>/api/v1/sites/:slug/status</code> · <code>/tree</code> · <code>/file?path=</code> · <code>/logs</code> · <code>/reviews</code></td></tr>
        <tr><th>POST</th><td><code>/api/v1/sites/:slug/file</code> <code>{"path","content"}</code> — save file</td></tr>
        <tr><th>POST</th><td><code>/api/v1/sites/:slug/action</code> <code>{"action":"restart|build|command","command":"ls"}</code></td></tr>
        <tr><th>POST</th><td><code>/api/v1/sites/:slug/reviews</code> <code>{"action":"like"}</code> or <code>{"name","rating","text"}</code></td></tr>
        <tr><th>POST</th><td><code>/api/v1/sites/:slug/extend</code> · <code>DELETE /api/v1/sites/:slug</code> <span class="muted">(token/session)</span></td></tr>
      </table>

      <h3>Examples</h3>
      <pre class="logbox">${escapeHtml(curl('GET', '/api/v1/sites'))}</pre>
      <pre class="logbox">${escapeHtml(curl('POST', '/api/v1/sites/myapp/file', '{"path":"README.md","content":"# hi"}'))}</pre>
      <pre class="logbox">${escapeHtml(curl('POST', '/api/v1/sites/myapp/action', '{"action":"command","command":"ls -la"}'))}</pre>
    </div>
    <script>
      document.getElementById('api-copy').onclick = () => {
        navigator.clipboard.writeText(document.getElementById('api-token').value);
      };
      document.getElementById('api-rotate').onclick = async () => {
        if (!confirm('Rotate token? Old token stops working immediately.')) return;
        const r = await fetch('/api/token/rotate', { method: 'POST', headers: { 'x-sd-csrf': ${JSON.stringify(csrf)} } });
        const j = await r.json();
        if (j.token) document.getElementById('api-token').value = j.token;
      };
    </script>`,
  });
}

module.exports = { layout, loginView, dashboardView, newSiteView, siteView, apiView };
