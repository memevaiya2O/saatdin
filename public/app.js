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
      const msg = (data && data.error) || (typeof data === 'string' ? data.slice(0, 300) : 'সমস্যা হয়েছে');
      throw new Error(msg);
    }
    return data;
  }

  function bnLeft(exp) {
    const ms = exp - Date.now();
    if (ms <= 0) return '⌛ মেয়াদ শেষ';
    const min = Math.floor(ms / 60000);
    const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
    const parts = [];
    if (d) parts.push(d + ' দিন');
    if (h) parts.push(h + ' ঘণ্টা');
    if (!d && m) parts.push(m + ' মিনিট');
    return '⏳ ' + (parts.join(' ') || 'এক মিনিট') + ' বাকি';
  }

  // countdown
  const tick = () => $$('.countdown[data-exp]').forEach((el) => {
    el.textContent = bnLeft(Number(el.dataset.exp));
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
        const box = $(`[data-children="${CSS.escape(lab.dataset.toggle)}"]`);
        if (box) box.classList.toggle('collapsed');
        return;
      }
      const f = e.target.closest('.tree-file');
      if (!f) return;
      if (dirty && !confirm('অসেভ করা পরিবর্তন আছে — বাদ দেবেন?')) return;
      try {
        const d = await api(`/api/sites/${SITE.slug}/file?path=${encodeURIComponent(f.dataset.path)}`);
        curPath = d.path;
        curContent = d.content;
        code.value = d.content;
        dirty = false;
        curFile.textContent = d.path;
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
      if (!curPath) return alert('আগে একটা ফাইল বেছে নিন');
      try {
        await api(`/api/sites/${SITE.slug}/file`, { method: 'POST', json: { path: curPath, content: code.value } });
        curContent = code.value;
        dirty = false;
        curFile.textContent = curPath + ' ✓ সেভ হয়েছে';
      } catch (e) { alert('সেভ ব্যর্থ: ' + e.message); }
    }
    $('#btn-save').addEventListener('click', saveFile);

    $('#btn-refresh-tree').addEventListener('click', () => loadTree().catch((e) => alert(e.message)));
    $('#btn-newfile').addEventListener('click', async () => {
      const p = prompt('নতুন ফাইলের পাথ (যেমন: app/Models/New.php):');
      if (!p) return;
      try {
        await api(`/api/sites/${SITE.slug}/file`, { method: 'POST', json: { path: p, content: '' } });
        await loadTree();
        const f = $(`.tree-file[data-path="${CSS.escape(p)}"]`);
        if (f) f.click();
      } catch (e) { alert(e.message); }
    });
    $('#btn-delfile').addEventListener('click', async () => {
      if (!curPath) return alert('ফাইল বেছে নিন');
      if (!confirm(curPath + ' মুছে ফেলবেন?')) return;
      // delete = save-এর বিকল্প: খালি পাথ পাঠালে সার্ভার ডিলিট করবে না — সোঝা উপায়: content null
      try {
        await api(`/api/sites/${SITE.slug}/file`, { method: 'POST', json: { path: curPath, __delete: true } });
        curPath = null; code.value = ''; curFile.textContent = 'ফাইল বেছে নিন';
        await loadTree();
      } catch (e) { alert(e.message); }
    });

    // ---------- actions ----------
    async function doAction(action, extra) {
      const out = $('#action-out');
      out.textContent = 'চালানো হচ্ছে…';
      try {
        const r = await api(`/api/sites/${SITE.slug}/action`, { method: 'POST', json: Object.assign({ action }, extra || {}) });
        out.textContent = (r.log || '') + (r.out ? '\n' + r.out : '') + (r.ok === false ? '\n❌ ' + (r.error || '') : '\n✅ ঠিক আছে');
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
            .then((s) => { alert('মেয়াদ ৭ দিন বাড়ে — শেষ: ' + new Date(s.expiresAt).toLocaleString()); location.reload(); })
            .catch((err) => alert(err.message));
        }
        if (a.dataset.admin === 'delete') {
          if (confirm('পুরো সাইট এখনই মুছে ফেলবেন? ফাইল, ডেটাবেজ, প্রসেস — সব। এটা ফেরানো যাবে না।')) {
            api(`/api/sites/${SITE.slug}/delete`, { method: 'POST', json: {} })
              .then(() => { alert('মুছে ফেলা হচ্ছে…'); location.href = '/'; })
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

    // ---------- logs ----------
    let curWhich = 'deploy';
    async function loadLog(which) {
      if (which === 'reload') return;
      curWhich = which;
      const t = await fetch(`/api/sites/${SITE.slug}/logs?which=${which}`).then((r) => r.text());
      const box = $('#log-out');
      box.textContent = t || '(খালি)';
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

  // ---------- dashboard: poll building sites ----------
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
      logBox.textContent = 'প্রস্তুত হচ্ছে…';

      try {
        const slug = slugIn.value.trim();
        const db = $('#db').value;
        const runtime = form.runtime.value;
        let res;

        if (sourceType === 'zip') {
          const file = $('#zip').files[0];
          if (!file) throw new Error('জিপ ফাইল বাছুন');
          logBox.textContent = 'আপলোড হচ্ছে… (' + Math.round(file.size / 1024) + ' KB)';
          res = await fetch(`/api/sites?slug=${encodeURIComponent(slug)}&source=zip&db=${db}&runtime=${runtime}`, {
            method: 'POST',
            headers: { 'x-filename': file.name, 'x-sd-csrf': csrf, 'Content-Type': 'application/zip' },
            body: file,
          }).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); return j; });
        } else {
          const url = $('#giturl').value.trim();
          const branch = form.branch.value.trim();
          if (!url) throw new Error('গিট URL দিন');
          logBox.textContent = 'ক্লোন ও ডিপ্লয় শুরু…';
          res = await api(`/api/sites?slug=${encodeURIComponent(slug)}&source=git&db=${db}&runtime=${runtime}&url=${encodeURIComponent(url)}&branch=${encodeURIComponent(branch)}`, { method: 'POST', json: {} });
        }

        logBox.textContent = `সাইট তৈরি হয়েছে: http://${res.host}\nস্ট্যাটাস যাচাই হচ্ছে…`;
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
          logBox.textContent = `বিল্ড চলছে… (${slug})\nআরও কয়েক সেকেন্ড অপেক্ষা করুন`;
          setTimeout(() => pollStatus(slug, logBox), 3000);
        } else if (s.status === 'error') {
          logBox.textContent = '❌ ডিপ্লয় ব্যর্থ:\n' + (s.lastError || '');
          $('#submit-btn').disabled = false;
        } else {
          logBox.textContent = `✅ চালু! http://${s.host}\n৩ সেকেন্ড পর ম্যানেজ পেজে যাওয়া হবে…`;
          setTimeout(() => { location.href = '/s/' + slug; }, 3000);
        }
      } catch (e) {
        logBox.textContent = '⚠️ ' + e.message;
        setTimeout(() => pollStatus(slug, logBox), 4000);
      }
    }
  }
})();
