'use strict';
const { escapeHtml, bnDuration, isoish, formatBytes } = require('./util');

/** সার্ভার-রেন্ডারড HTML ভিউ */

function layout({ title, body, admin = null, csrf = '', flash = '' }) {
  return `<!doctype html>
<html lang="bn">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · SaatDin</title>
<link rel="stylesheet" href="/public/style.css">
<meta name="csrf" content="${escapeHtml(csrf)}">
</head>
<body>
<header class="topbar">
  <a class="brand" href="/">☀️ <b>SaatDin</b> <span class="muted">৭ দিনের টেম্পোরারি হোস্ট</span></a>
  <nav>
    ${admin
      ? `<span class="muted">স্বাগতম, ${escapeHtml(admin.username)}</span>
         <a class="btn ghost" href="/new">＋ নতুন সাইট</a>
         <form method="post" action="/logout" class="inline"><input type="hidden" name="csrf" value="${escapeHtml(csrf)}"><button class="btn ghost">লগআউট</button></form>`
      : `<a class="btn ghost" href="/login">অ্যাডমিন লগইন</a>`}
  </nav>
</header>
${flash ? `<div class="flash">${flash}</div>` : ''}
<main class="wrap">
${body}
</main>
<footer class="footer">SaatDin — খোলা উৎস (MIT) · সাইটগুলো ${escapeHtml('৭')} দিন পর নিজে থেকেই মুছে যায়</footer>
<script src="/public/app.js"></script>
</body>
</html>`;
}

function loginView({ error = '', csrf = '' } = {}) {
  return layout({
    title: 'লগইন',
    body: `<div class="card narrow">
      <h1>অ্যাডমিন লগইন</h1>
      ${error ? `<p class="error">${escapeHtml(error)}</p>` : ''}
      <form method="post" action="/login" class="stack">
        <label>ইউজারনেম<input name="username" autocomplete="username" required autofocus></label>
        <label>পাসওয়ার্ড<input name="password" type="password" autocomplete="current-password" required></label>
        <input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
        <button class="btn primary">প্রবেশ করুন</button>
      </form>
    </div>`,
    csrf,
  });
}

function statusBadge(s) {
  const map = {
    running: ['ok', 'চালু'], building: ['warn', 'বিল্ড হচ্ছে'], stopped: ['off', 'বন্ধ'],
    error: ['err', 'সমস্যা'], deleting: ['warn', 'মুছছে'],
  };
  const [cls, label] = map[s] || ['off', s];
  return `<span class="badge ${cls}">${label}</span>`;
}

function countdown(site, now = Date.now()) {
  const left = site.expiresAt - now;
  return `<span class="countdown" data-exp="${site.expiresAt}">${left > 0 ? '⏳ ' + bnDuration(left) + ' বাকি' : '⌛ মেয়াদ শেষ'}</span>`;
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
        <a class="btn small" href="/s/${escapeHtml(s.slug)}">ম্যানেজ</a>
      </div>
      ${s.status === 'error' && s.lastError ? `<pre class="mini-error">${escapeHtml(String(s.lastError).slice(0, 300))}</pre>` : ''}
    </article>`).join('');

  const empty = `<div class="card empty">
      <h2>এখনো কোনো সাইট নেই</h2>
      <p class="muted">Laravel, PHP, Node.js বা Next.js প্রজেক্ট আপলোড বা গিট থেকে ডিপ্লয় করুন — ৭ দিন পাবলিকলি চলবে।</p>
      <a class="btn primary" href="/new">＋ প্রথম সাইট তৈরি করুন</a>
    </div>`;

  return layout({
    title: 'ড্যাশবোর্ড',
    admin, csrf,
    body: `<div class="row between page-head">
        <h1>আপনার সাইটসমূহ <span class="muted small">${sites.length}টি</span></h1>
        <a class="btn primary" href="/new">＋ নতুন সাইট</a>
      </div>
      ${sites.length ? `<div class="grid">${cards}</div>` : empty}
      <p class="hint">💡 যে কেউ লিংক পেলে সাইটের কোড <b>এডিট</b>, <b>রান</b> ও <b>রিস্টার্ট</b> করতে পারবে — কোনো রেস্ট্রিকশন নেই।</p>`,
  });
}

function newSiteView({ admin, csrf, error = '', form = {}, expiryDays = 7 } = {}) {
  return layout({
    title: 'নতুন সাইট',
    admin, csrf,
    body: `<div class="card narrow">
      <h1>＋ নতুন সাইট</h1>
      ${error ? `<p class="error">${escapeHtml(error)}</p>` : ''}
      <form id="new-site" class="stack" enctype="multipart/form-data">
        <label>সাইটের স্লাগ (URL: <code id="slug-preview">your-app</code>.${escapeHtml('…')})
          <input name="slug" id="slug" pattern="[a-z0-9-]{2,48}" placeholder="my-app" required value="${escapeHtml(form.slug || '')}">
        </label>

        <fieldset>
          <legend>সোর্স</legend>
          <div class="tabs" id="src-tabs">
            <button type="button" class="tab active" data-src="zip">জিপ আপলোড</button>
            <button type="button" class="tab" data-src="git">গিট URL</button>
          </div>
          <div class="src-panel" data-src="zip">
            <label>প্রজেক্টের .zip ফাইল
              <input type="file" name="zip" id="zip" accept=".zip">
            </label>
            <p class="muted small">ভেতরে artisan / composer.json / package.json থাকতে হবে। vendor বা node_modules থাকলে জিপ বড় হবে।</p>
          </div>
          <div class="src-panel hidden" data-src="git">
            <label>রিপোজিটরি URL<input name="giturl" id="giturl" placeholder="https://github.com/user/repo.git"></label>
            <label>ব্রাঞ্চ<input name="branch" placeholder="main"></label>
          </div>
        </fieldset>

        <label>ডেটাবেজ
          <select name="db" id="db">
            <option value="none">কোনোটি নয়</option>
            <option value="mysql">MySQL / MariaDB</option>
            <option value="postgres">PostgreSQL</option>
            <option value="sqlite">SQLite</option>
          </select>
        </label>

        <label>রানটাইম (ডিটেক্ট করা হবে)
          <select name="runtime">
            <option value="auto">অটো-ডিটেক্ট</option>
            <option value="laravel">Laravel</option>
            <option value="php">সাধারণ PHP</option>
            <option value="next">Next.js</option>
            <option value="node">Node.js</option>
          </select>
        </label>

        <button class="btn primary" id="submit-btn">🚀 ডিপ্লয় করুন</button>
        <div id="deploy-progress" class="progress hidden">
          <div class="spinner"></div>
          <pre id="deploy-log" class="logbox"></pre>
        </div>
      </form>
      <p class="hint">মেয়াদ: ডিপ্লয়ের সময় থেকে <b>${escapeHtml(String(expiryDays))} দিন</b>। এর পর সব (ফাইল, ডেটাবেজ, প্রসেস) অটো-ডিলিট হবে।</p>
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
    ? `<tr><th>ডেটাবেজ</th><td><code>${escapeHtml(site.db.engine)}</code> · নাম <code>${escapeHtml(site.db.database || site.db.file || '')}</code>
        ${site.db.username ? `<br>ইউজার <code>${escapeHtml(site.db.username)}</code> · পাস <code>${escapeHtml(site.db.password)}</code>` : ''}
        <br>হোস্ট <code>127.0.0.1</code></td></tr>`
    : '<tr><th>ডেটাবেজ</th><td class="muted">নেই</td></tr>';

  const tools = `
    <div class="tool-grid">
      <button class="btn" data-action="restart">🔄 রিস্টার্ট</button>
      ${isNode ? '<button class="btn" data-action="stop">⏹ স্টপ</button><button class="btn" data-action="start">▶ স্টার্ট</button><button class="btn" data-action="build">🏗 বিল্ড</button>' : ''}
      <button class="btn" data-action="install">📦 ইনস্টল (composer/npm)</button>
      ${site.runtime === 'laravel' ? '<button class="btn" data-action="migrate">🧱 মাইগ্রেট</button><button class="btn" data-action="key:generate">🔑 APP_KEY</button><button class="btn" data-action="cache:clear">🧹 ক্যাশ ক্লিয়ার</button>' : ''}
    </div>
    <div class="cmd-row">
      <input id="cmd-input" placeholder="যেকোনো কমান্ড — যেমন: ls -la, cat .env, npx prisma db push ...">
      <button class="btn primary" id="cmd-run">চালান</button>
    </div>
    <pre id="action-out" class="logbox">এখানে আউটপুট দেখা যাবে…</pre>`;

  const info = `
    <table class="info">
      <tr><th>পাবলিক URL</th><td><a href="http://${escapeHtml(site.host)}" target="_blank" rel="noopener">http://${escapeHtml(site.host)} ↗</a></td></tr>
      <tr><th>স্লাগ</th><td><code>${escapeHtml(site.slug)}</code></td></tr>
      <tr><th>রানটাইম</th><td><code>${escapeHtml(site.runtime || '-')}</code></td></tr>
      <tr><th>ইন্টারনাল পোর্ট</th><td><code>${escapeHtml(String(site.port || '-'))}</code></td></tr>
      <tr><th>তৈরি</th><td>${isoish(site.createdAt)}</td></tr>
      <tr><th>মেয়াদ শেষ</th><td>${isoish(site.expiresAt)} — ${countdown(site, now)}</td></tr>
      ${dbInfo}
      <tr><th>সোর্স</th><td>${site.source && site.source.type === 'git'
        ? `<code>${escapeHtml(site.source.url)}</code> (${escapeHtml(site.source.branch || '-')})`
        : escapeHtml((site.source && site.source.filename) || '-')}</td></tr>
    </table>
    ${admin ? `<div class="admin-zone">
      <h3>অ্যাডমিন অ্যাকশন</h3>
      <div class="tool-grid">
        <button class="btn" data-admin="extend">＋৭ দিন বাড়ান</button>
        <button class="btn danger" data-admin="delete">🗑 এখনই মুছুন</button>
      </div>
    </div>` : ''}`;

  const logs = `
    <div class="tabs" id="log-tabs">
      <button class="tab active" data-which="deploy">ডিপ্লয় লগ</button>
      <button class="tab" data-which="runtime">রানটাইম লগ</button>
      <button class="tab" data-which="access">nginx অ্যাক্সেস</button>
      <button class="tab" data-which="reload">↻ রিফ্রেশ</button>
    </div>
    <pre id="log-out" class="logbox tall">লোড হচ্ছে…</pre>`;

  const editor = `
    <div class="editor-wrap">
      <aside class="tree" id="tree">
        <div class="tree-head">
          <span>ফাইল</span>
          <span>
            <button class="btn tiny" id="btn-newfile">＋ ফাইল</button>
            <button class="btn tiny" id="btn-refresh-tree">↻</button>
          </span>
        </div>
        <div id="tree-body">${fileTreeHtml(tree)}</div>
      </aside>
      <section class="editor">
        <div class="editor-bar">
          <span id="cur-file" class="muted">ফাইল বেছে নিন (বাঁ পাশ থেকে)</span>
          <span class="row">
            <button class="btn tiny danger" id="btn-delfile">মুছুন</button>
            <button class="btn tiny primary" id="btn-save">💾 সেভ (Ctrl+S)</button>
          </span>
        </div>
        <textarea id="code" spellcheck="false" placeholder="…"></textarea>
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
          <a class="btn" href="http://${escapeHtml(site.host)}" target="_blank" rel="noopener">সাইট খুলুন ↗</a>
          <button class="btn" data-action="restart">🔄 রিস্টার্ট</button>
        </div>
      </div>
      ${site.status === 'error' && site.lastError ? `<pre class="error-box">${escapeHtml(site.lastError)}</pre>` : ''}
      <div class="tabs big" id="site-tabs">
        <button class="tab active" data-tab="files">✏️ ফাইল / এডিটর</button>
        <button class="tab" data-tab="tools">🛠 টুলস ও রান</button>
        <button class="tab" data-tab="logs">📜 লগ</button>
        <button class="tab" data-tab="info">ℹ️ তথ্য</button>
      </div>
      <div class="tab-panel" data-panel="files">${editor}</div>
      <div class="tab-panel hidden" data-panel="tools">${tools}</div>
      <div class="tab-panel hidden" data-panel="logs">${logs}</div>
      <div class="tab-panel hidden" data-panel="info">${info}</div>
      <script>window.SD_SITE = ${JSON.stringify({ slug: site.slug, runtime: site.runtime, status: site.status })};</script>`,
  });
}

module.exports = { layout, loginView, dashboardView, newSiteView, siteView };
