'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function slugify(input) {
  return String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

function randomId(bytes = 4) {
  return crypto.randomBytes(bytes).toString('hex');
}

function randomPassword(len = 20) {
  // url-safe password usable in .env / SQL without quoting issues
  return crypto.randomBytes(len).toString('base64url').replace(/[._-]/g, '').slice(0, len);
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBytes(n) {
  if (!Number.isFinite(n)) return '-';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${u[i]}`;
}

function bnDuration(ms) {
  // human duration in Bengali-ish compact form: ৪ দিন ৩ ঘণ্টা
  if (ms <= 0) return 'মেয়াদ শেষ';
  const min = Math.floor(ms / 60000);
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  const parts = [];
  if (d > 0) parts.push(`${d} দিন`);
  if (h > 0) parts.push(`${h} ঘণ্টা`);
  if (d === 0 && m > 0) parts.push(`${m} মিনিট`);
  return parts.join(' ') || 'এক মিনিটের মধ্যে';
}

function isoish(ts) {
  return new Date(ts).toISOString().replace('T', ' ').slice(0, 19);
}

// safe join: reject traversal outside root
function safeJoin(root, rel) {
  const r = path.resolve(root);
  const target = path.resolve(r, String(rel || ''));
  if (target !== r && !target.startsWith(r + path.sep)) {
    throw new Error('অনুমতি নেই: পাথ সাইটের বাইরে');
  }
  return target;
}

function atomicWriteFileSync(file, data) {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function parseQuery(url) {
  const q = {};
  const i = url.indexOf('?');
  if (i === -1) return q;
  for (const pair of url.slice(i + 1).split('&')) {
    if (!pair) continue;
    const eq = pair.indexOf('=');
    const k = decodeURIComponent((eq === -1 ? pair : pair.slice(0, eq)).replace(/\+/g, ' '));
    const v = eq === -1 ? '' : decodeURIComponent(pair.slice(eq + 1).replace(/\+/g, ' '));
    q[k] = v;
  }
  return q;
}

module.exports = {
  slugify, randomId, randomPassword, escapeHtml, formatBytes,
  bnDuration, isoish, safeJoin, atomicWriteFileSync, sleep, parseQuery,
};
