/* SaatDin panel frontend — vanilla JS, no CDN */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  const csrf = (document.querySelector('meta[name=csrf]') || {}).content || '';
  const SITE = window.SD_SITE || null;

  async function api(url, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ 'x-sd-csrf': csrf }, opts.headers || {});
    if (opts.json !== undefined) {
      opts.body = JSON.stringify(opts.json);
      opts.headers['Content-Type'] = 'application/json';
      delete opts.json;
    }
    const res = await fetch(url, opts);
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : await res.text();
    if (!res.ok) {
      const msg = (data && data.error) || (typeof data === 'string' ? data.slice(0, 300) : 'Something went wrong');
      throw new Error(msg);
    }
    return data;
  }

  function timeLeft(exp) {
    const ms = exp - Date.now();
    if (ms <= 0) return '⌛ Expired';
    const min = Math.floor(ms / 60000);
    const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
    const parts = [];
    if (d) parts.push(d + ' day' + (d > 1 ? 's' : ''));
    if (h) parts.push(h + ' hour' + (h > 1 ? 's' : ''));
    if (!d && m) parts.push(m + ' min');
    return '⏳ ' + (parts.join(' ') || 'under a minute') + ' left';
  }

  // countdown
  const tick = () => $$('.countdown[data-exp]').forEach((el) => {
    el.textContent = timeLeft(Number(el.dataset.exp));
  });
  tick(); setInterval(tick, 30000);

  // ---------- generic tabs ----------
  function bindTabs(barSel, panelAttr, dataKey) {
    const bar = $(barSel);
    if (!bar) return;
    bar.addEventListener('click', (e) => {
      const btn = e.target.closest('.tab');
      if (!btn) return;
      $$('.tab', bar).forEach((t) => t.classList.remove('active'));
      btn.classList.add('active');
      const key = btn.dataset[dataKey];
      $$('[' + panelAttr + ']').forEach((p) => p.classList.toggle('hidden', p.getAttribute(panelAttr) !== key));
    });
  }
  bindTabs('#site-tabs', 'data-panel', 'tab');

  // ---------- site page: file editor ----------
  if (SITE) {
    let curPath = null;
    let curContent = null;
    let dirty = false;
    let selPath = null;   // selected tree item (file OR folder)
    let selType = null;
    const visitorId = (() => {
      let v = localStorage.getItem('sd_visitor');
      if (!v) { v = 'v' + Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('sd_visitor', v); }
      return v;
    })();

    const code = $('#code');
    const curFile = $('#cur-file');

    async function loadTree() {
      const d = await api(`/api/sites/${SITE.slug}/tree`);
      $('#tree-body').innerHTML = renderTree(d.tree);
    }

    function renderTree(nodes) {
      return (nodes || []).map((n) => {
        if (n.type === 'dir') {
          return `<div class="tree-dir">
            <div class="tree-label" data-toggle="${esc(n.path)}">📁 ${esc(n.name)}</div>
            <div class="tree-children" data-children="${esc(n.path)}">${renderTree(n.children)}</div>
          </div>`;
        }
        return `<button class="tree-file${curPath === n.path ? ' active' : ''}" data-path="${esc(n.path)}">📄 ${esc(n.name)}</button>`;
      }).join('');
    }

    function esc(s) {
      return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    $('#tree').addEventListener('click', async (e) => {
      const lab = e.target.closest('.tree-label');
      if (lab) {
        selPath = lab.dataset.toggle; selType = 'dir';
        const box = $(`[data-children="${CSS.escape(lab.dataset.toggle)}"]`);
        if (box) box.classList.toggle('collapsed');
        return;
      }
      const f = e.target.closest('.tree-file');
      if (!f) return;
      if (dirty && !confirm('Unsaved changes will be lost — continue?')) return;
      try {
        const d = await api(`/api/sites/${SITE.slug}/file?path=${encodeURIComponent(f.dataset.path)}`);
        curPath = d.path;
        curContent = d.content;
        code.value = d.content;
        dirty = false;
        selPath = d.path; selType = 'file';
        curFile.textContent = d.path;
        updateGutter();
        $$('.tree-file').forEach((b) => b.classList.toggle('active', b.dataset.path === curPath));
      } catch (err) { alert(err.message); }
    });

    code.addEventListener('input', () => { dirty = true; curFile.textContent = (curPath || '') + ' •'; });
    code.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const s = code.selectionStart, en = code.selectionEnd;
        code.value = code.value.slice(0, s) + '  ' + code.value.slice(en);
        code.selectionStart = code.selectionEnd = s + 2;
        dirty = true;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveFile(); }
    });

    async function saveFile() {
      if (!curPath) return alert('Pick a file first');
      try {
        await api(`/api/sites/${SITE.slug}/file`, { method: 'POST', json: { path: curPath, content: code.value } });
        curContent = code.value;
        dirty = false;
        curFile.textContent = curPath + ' ✓ saved';
      } catch (e) { alert('Save failed: ' + e.message); }
    }
    $('#btn-save').addEventListener('click', saveFile);

    $('#btn-refresh-tree').addEventListener('click', () => loadTree().catch((e) => alert(e.message)));
    $('#btn-newfile').addEventListener('click', async () => {
      const p = prompt('New file path (e.g. app/Models/New.php):');
      if (!p) return;
      try {
        await api(`/api/sites/${SITE.slug}/file`, { method: 'POST', json: { path: p, content: '' } });
        await loadTree();
        const f = $(`.tree-file[data-path="${CSS.escape(p)}"]`);
        if (f) f.click();
      } catch (e) { alert(e.message); }
    });

    // ---------- file manager toolbar ----------
    const parentOf = (p) => (p || '').includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';

    $('#btn-upload').addEventListener('click', () => {
      const dir = selType === 'dir' ? selPath : parentOf(curPath || selPath || '');
      $('#upload-input').click();
      $('#upload-input').onchange = async (ev) => {
        const files = Array.from(ev.target.files || []);
        for (const f of files) {
          try {
            const r = await fetch(`/api/sites/${SITE.slug}/upload?path=${encodeURIComponent(dir)}`, {
              method: 'POST',
              headers: { 'x-filename': f.name, 'x-sd-csrf': csrf, 'Content-Type': 'application/octet-stream' },
              body: f,
            });
            const j = await r.json();
            if (!r.ok) throw new Error(j.error || r.status);
          } catch (err) { alert('Upload failed: ' + err.message); }
        }
        ev.target.value = '';
        await loadTree();
      };
    });

    $('#btn-newdir').addEventListener('click', async () => {
      const base = selType === 'dir' ? selPath : parentOf(curPath || '');
      const name = prompt('Folder name:');
      if (!name) return;
      const pth = (base ? base + '/' : '') + name;
      try {
        await api(`/api/sites/${SITE.slug}/folder`, { method: 'POST', json: { path: pth } });
        await loadTree();
      } catch (e) { alert(e.message); }
    });

    $('#btn-rename').addEventListener('click', async () => {
      const from = selPath || curPath;
      if (!from) return alert('Select a file or folder first');
      const base = parentOf(from);
      const name = prompt('New name:', from.slice(from.lastIndexOf('/') + 1));
      if (!name) return;
      const to = (base ? base + '/' : '') + name;
      try {
        await api(`/api/sites/${SITE.slug}/rename`, { method: 'POST', json: { from, to } });
        if (curPath === from) { curPath = to; curFile.textContent = to; }
        selPath = to;
        await loadTree();
      } catch (e) { alert(e.message); }
    });

    $('#btn-download').addEventListener('click', () => {
      const p = curPath || (selType === 'file' ? selPath : null);
      if (!p) return alert('Select a file first');
      window.open(`/api/sites/${SITE.slug}/download?path=${encodeURIComponent(p)}`, '_blank');
    });

    // delete (file, or folder with confirm)
    $('#btn-delfile').addEventListener('click', async () => {
      const p = selPath || curPath;
      if (!p) return alert('Select a file or folder first');
      const isDir = selType === 'dir';
      if (!confirm(isDir ? `Delete folder "${p}" and EVERYTHING inside it?` : `Delete ${p}?`)) return;
      try {
        await api(`/api/sites/${SITE.slug}/file`, {
          method: 'POST', json: { path: p, __delete: true, __recursive: isDir },
        });
        if (curPath === p || (curPath || '').startsWith(p + '/')) { curPath = null; code.value = ''; curFile.textContent = 'Pick a file'; }
        selPath = null; selType = null;
        await loadTree();
      } catch (e) { alert(e.message); }
    });

    // ---------- line numbers ----------
    const gutter = $('#gutter');
    function updateGutter() {
      if (!gutter || !code) return;
      const n = code.value.split('\n').length;
      let out = '';
      for (let i = 1; i <= n; i++) out += i + '\n';
      gutter.textContent = out;
    }
    code.addEventListener('input', updateGutter);
    code.addEventListener('scroll', () => { if (gutter) gutter.scrollTop = code.scrollTop; });
    updateGutter();

    // ---------- actions ----------
    async function doAction(action, extra) {
      const out = $('#action-out');
      out.textContent = 'Running…';
      try {
        const r = await api(`/api/sites/${SITE.slug}/action`, { method: 'POST', json: Object.assign({ action }, extra || {}) });
        out.textContent = (r.log || '') + (r.out ? '\n' + r.out : '') + (r.ok === false ? '\n❌ ' + (r.error || '') : '\n✅ done');
        out.scrollTop = out.scrollHeight;
        return r;
      } catch (e) {
        out.textContent = '❌ ' + e.message;
        throw e;
      }
    }

    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-action]');
      if (b) { doAction(b.dataset.action).catch(() => {}); }
      const a = e.target.closest('[data-admin]');
      if (a) {
        if (a.dataset.admin === 'extend') {
          api(`/api/sites/${SITE.slug}/extend`, { method: 'POST', json: {} })
            .then((s) => { alert('Expiry extended by 7 days — now: ' + new Date(s.expiresAt).toLocaleString()); location.reload(); })
            .catch((err) => alert(err.message));
        }
        if (a.dataset.admin === 'delete') {
          if (confirm('Delete this site right now? Files, database, process — everything. This cannot be undone.')) {
            api(`/api/sites/${SITE.slug}/delete`, { method: 'POST', json: {} })
              .then(() => { alert('Deleting…'); location.href = '/'; })
              .catch((err) => alert(err.message));
          }
        }
      }
    });

    const cmdInput = $('#cmd-input');
    if (cmdInput) {
      $('#cmd-run').addEventListener('click', () => {
        const c = cmdInput.value.trim();
        if (c) doAction('command', { command: c }).catch(() => {});
      });
      cmdInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#cmd-run').click(); });
    }

    // ---------- reviews & likes ----------
    async function loadReviews() {
      const d = await api(`/api/sites/${SITE.slug}/reviews`);
      $('#rv-likes').textContent = d.likes;
      $('#rv-avg').textContent = '★'.repeat(Math.round(d.avg)) + '☆'.repeat(5 - Math.round(d.avg));
      $('#rv-stats').textContent = `${d.avg.toFixed(1)} average · ${d.count} review${d.count === 1 ? '' : 's'}`;
      const list = $('#rv-list');
      if (!d.reviews.length) { list.innerHTML = 'No reviews yet — be the first!'; return; }
      list.innerHTML = d.reviews.map((r) => `
        <div class="rv-item">
          <div class="row between">
            <b>${esc(r.name)}</b>
            <span class="muted small">${new Date(r.at).toLocaleString()} ${SITE.admin ? `<button class="btn tiny danger" data-rvdel="${r.at}">✕</button>` : ''}</span>
          </div>
          <div class="rv-stars">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</div>
          <div>${esc(r.text)}</div>
        </div>`).join('');
    }
    $('#rv-like').addEventListener('click', async () => {
      try {
        const r = await api(`/api/sites/${SITE.slug}/reviews`, { method: 'POST', json: { action: 'like', visitorId } });
        $('#rv-likes').textContent = r.likes;
        if (r.already) alert('You already liked this ♥');
      } catch (e) { alert(e.message); }
    });
    $('#rv-submit').addEventListener('click', async () => {
      const text = $('#rv-text').value.trim();
      if (!text) return alert('Write something first');
      try {
        await api(`/api/sites/${SITE.slug}/reviews`, {
          method: 'POST',
          json: { name: $('#rv-name').value.trim(), rating: Number($('#rv-rating').value), text, visitorId },
        });
        $('#rv-text').value = '';
        await loadReviews();
      } catch (e) { alert(e.message); }
    });
    document.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-rvdel]');
      if (!b) return;
      if (!confirm('Delete this review?')) return;
      try {
        await api(`/api/sites/${SITE.slug}/reviews`, { method: 'POST', json: { action: 'delete', at: Number(b.dataset.rvdel) } });
        await loadReviews();
      } catch (err) { alert(err.message); }
    });
    loadReviews().catch(() => {});

    // ---------- logs ----------
    let curWhich = 'deploy';
    async function loadLog(which) {
      if (which === 'reload') return;
      curWhich = which;
      const t = await fetch(`/api/sites/${SITE.slug}/logs?which=${which}`).then((r) => r.text());
      const box = $('#log-out');
      box.textContent = t || '(empty)';
      box.scrollTop = box.scrollHeight;
    }
    $('#log-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('.tab');
      if (!b) return;
      $$('.tab', $('#log-tabs')).forEach((t) => t.classList.remove('active'));
      b.classList.add('active');
      loadLog(b.dataset.which).catch(() => {});
    });
    loadLog('deploy').catch(() => {});

    loadTree().catch(() => {});
  }

  // ---------- dashboard: poll while building ----------
  if (location.pathname === '/' && document.querySelector('.grid')) {
    setInterval(async () => {
      try {
        const d = await api('/api/sites');
        const busy = d.sites.some((s) => s.status === 'building');
        if (busy) location.reload();
      } catch (_) { /* ignore */ }
    }, 5000);
  }

  // ---------- new site form ----------
  const form = $('#new-site');
  if (form) {
    let sourceType = 'zip';
    $('#src-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('.tab');
      if (!b) return;
      sourceType = b.dataset.src;
      $$('.tab', $('#src-tabs')).forEach((t) => t.classList.remove('active'));
      b.classList.add('active');
      $$('.src-panel').forEach((p) => p.classList.toggle('hidden', p.dataset.src !== sourceType));
    });

    const slugIn = $('#slug');
    slugIn.addEventListener('input', () => {
      $('#slug-preview').textContent = slugIn.value || 'your-app';
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = $('#submit-btn');
      const prog = $('#deploy-progress');
      const logBox = $('#deploy-log');
      btn.disabled = true;
      prog.classList.remove('hidden');
      logBox.textContent = 'Preparing…';

      try {
        const slug = slugIn.value.trim();
        const db = $('#db').value;
        const runtime = form.runtime.value;
        let res;

        if (sourceType === 'zip') {
          const file = $('#zip').files[0];
          if (!file) throw new Error('Choose a zip file');
          logBox.textContent = 'Uploading… (' + Math.round(file.size / 1024) + ' KB)';
          res = await fetch(`/api/sites?slug=${encodeURIComponent(slug)}&source=zip&db=${db}&runtime=${runtime}`, {
            method: 'POST',
            headers: { 'x-filename': file.name, 'x-sd-csrf': csrf, 'Content-Type': 'application/zip' },
            body: file,
          }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; });
        } else {
          const url = $('#giturl').value.trim();
          const branch = form.branch.value.trim();
          if (!url) throw new Error('Enter a git URL');
          logBox.textContent = 'Cloning & deploying…';
          res = await api(`/api/sites?slug=${encodeURIComponent(slug)}&source=git&db=${db}&runtime=${runtime}&url=${encodeURIComponent(url)}&branch=${encodeURIComponent(branch)}`, { method: 'POST', json: {} });
        }

        logBox.textContent = `Site created: http://${res.host}\nChecking status…`;
        pollStatus(res.slug, logBox);
      } catch (err) {
        logBox.textContent = '❌ ' + err.message;
        btn.disabled = false;
      }
    });

    async function pollStatus(slug, logBox) {
      try {
        const s = await api(`/api/sites/${slug}/status`);
        if (s.status === 'building') {
          logBox.textContent = `Building… (${slug})\nPlease wait a few more seconds`;
          setTimeout(() => pollStatus(slug, logBox), 3000);
        } else if (s.status === 'error') {
          logBox.textContent = '❌ Deploy failed:\n' + (s.lastError || '');
          $('#submit-btn').disabled = false;
        } else {
          logBox.textContent = `✅ Live! http://${s.host}\nOpening the manage page in 3 seconds…`;
          setTimeout(() => { location.href = '/s/' + slug; }, 3000);
        }
      } catch (e) {
        logBox.textContent = '⚠️ ' + e.message;
        setTimeout(() => pollStatus(slug, logBox), 4000);
      }
    }
  }
})();
