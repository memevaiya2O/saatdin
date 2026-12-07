'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const COOKIE = 'sd_session';

function ensureSecret(dataDir) {
  const f = path.join(dataDir, 'secret');
  try {
    const s = fs.readFileSync(f, 'utf8').trim();
    if (s.length >= 32) return s;
  } catch (_) { /* create below */ }
  const s = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(f, s, { mode: 0o600 });
  return s;
}

function adminFile(dataDir) { return path.join(dataDir, 'admin.json'); }

function loadAdmin(dataDir) {
  try { return JSON.parse(fs.readFileSync(adminFile(dataDir), 'utf8')); }
  catch (_) { return null; }
}

function saveAdmin(dataDir, admin) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(adminFile(dataDir), JSON.stringify(admin, null, 2), { mode: 0o600 });
}

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}

function createAdmin(dataDir, username, password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const admin = {
    username: String(username || 'admin'),
    salt,
    hash: hashPassword(password, salt),
    createdAt: Date.now(),
  };
  saveAdmin(dataDir, admin);
  return admin;
}

function verifyPassword(admin, password) {
  if (!admin) return false;
  const h = hashPassword(password, admin.salt);
  try {
    return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(admin.hash, 'hex'));
  } catch (_) { return false; }
}

function sign(secret, payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}

function verify(secret, token) {
  if (!token || typeof token !== 'string') return null;
  const i = token.lastIndexOf('.');
  if (i <= 0) return null;
  const body = token.slice(0, i);
  const mac = token.slice(i + 1);
  const expect = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  try {
    if (!crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expect))) return null;
  } catch (_) { return null; }
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch (_) { return null; }
}

function issueSession(secret, username, days = 7) {
  return sign(secret, { u: username, exp: Date.now() + days * 86400000, i: crypto.randomBytes(4).toString('hex') });
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const p of raw.split(';')) {
    const i = p.indexOf('=');
    if (i === -1) continue;
    out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  }
  return out;
}

function sessionFromRequest(cfg, secret, req) {
  const tok = parseCookies(req)[COOKIE];
  return verify(secret, tok);
}

// Logout revocation (deny a stateless token)
function revokedFile(dataDir) { return path.join(dataDir, 'revoked.json'); }

function revoke(dataDir, payload) {
  if (!payload || !payload.i) return;
  let arr = [];
  try { arr = JSON.parse(fs.readFileSync(revokedFile(dataDir), 'utf8')); } catch (_) { /* new */ }
  arr = arr.filter((x) => x.exp > Date.now());
  if (!arr.some((x) => x.i === payload.i)) arr.push({ i: payload.i, exp: payload.exp });
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(revokedFile(dataDir), JSON.stringify(arr), { mode: 0o600 });
}

function isRevoked(dataDir, payload) {
  if (!payload || !payload.i) return false;
  try {
    const arr = JSON.parse(fs.readFileSync(revokedFile(dataDir), 'utf8'));
    return arr.some((x) => x.i === payload.i);
  } catch (_) { return false; }
}

/** Host as seen by the app, honoring reverse-proxy headers */
function effectiveHost(req) {
  const xfh = req.headers['x-forwarded-host'];
  if (xfh) return String(xfh).split(',')[0].trim();
  return String(req.headers.host || '');
}

/**
 * True when the Host is a loopback/IP/container-internal name — i.e. a
 * platform proxy (Altare, tunnels, dev previews) rewrote it, so it can no
 * longer be compared with the browser's Origin. Admin POSTs stay safe:
 * the session cookie is SameSite=Lax and is never sent cross-site.
 */
function isInternalHost(host) {
  const hostname = String(host || '').split(',')[0].trim().split(':')[0].replace(/^\[|\]$/g, '');
  if (!hostname) return true;
  if (hostname === 'localhost') return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return true; // literal IPv4
  if (hostname === '::1') return true;
  if (!hostname.includes('.')) return true; // container/short name (e.g. "saatdin-app")
  return false;
}

/** Same-origin check for POST requests (CSRF protection, proxy-aware) */
function sameOriginOk(req) {
  const eff = effectiveHost(req);
  const matches = (url) => {
    try {
      const u = new URL(url);
      return u.host === eff || u.hostname === String(eff).split(':')[0].replace(/^\[|\]$/g, '');
    } catch (_) { return false; }
  };

  const origin = req.headers.origin;
  if (origin) {
    if (matches(origin)) return true;
    // proxy rewrote Host to an internal address → cannot compare; rely on SameSite
    return isInternalHost(eff);
  }
  const ref = req.headers.referer;
  if (!ref) return true; // curl / manual clients
  if (matches(ref)) return true;
  return isInternalHost(eff);
}

module.exports = {
  COOKIE, ensureSecret, loadAdmin, createAdmin, verifyPassword,
  issueSession, parseCookies, sessionFromRequest, sameOriginOk, hashPassword,
  revoke, isRevoked,
};
