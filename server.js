'use strict';
const http = require('http');
const crypto = require('crypto');
const { load } = require('./src/config');
const { createApp } = require('./src/router');
const { loadAdmin, createAdmin, verifyPassword } = require('./src/auth');

/**
 * Admin account bootstrap, in priority order:
 *  1. SAATDIN_ADMIN_USER / SAATDIN_ADMIN_PASS env vars → fixed credentials,
 *     re-enforced on every boot (env is the source of truth).
 *  2. admin already exists → keep it.
 *  3. nothing → generate a random password and print it to the logs.
 */
function ensureAdminOnBoot(cfg) {
  const envUser = process.env.SAATDIN_ADMIN_USER || '';
  const envPass = process.env.SAATDIN_ADMIN_PASS || '';
  const existing = loadAdmin(cfg.dataDir);

  if (envPass) {
    const username = envUser || 'admin';
    if (!existing) {
      createAdmin(cfg.dataDir, username, envPass);
      console.log(`✅ Admin created from environment: ${username}`);
      return username;
    }
    if (existing.username !== username || !verifyPassword(existing, envPass)) {
      createAdmin(cfg.dataDir, username, envPass);
      console.log(`✅ Admin credentials updated from environment: ${username}`);
      return username;
    }
    return existing.username; // already matches
  }

  if (existing) return existing.username;

  const pass = crypto.randomBytes(9).toString('base64url');
  createAdmin(cfg.dataDir, 'admin', pass);
  console.log('');
  console.log('====================================================');
  console.log(' 🔑 No admin account existed — one was created now:');
  console.log('    Username: admin');
  console.log(`    Password: ${pass}`);
  console.log('    (copy it now — it is also visible in these logs)');
  console.log('    Tip: set SAATDIN_ADMIN_USER / SAATDIN_ADMIN_PASS');
  console.log('    env vars for fixed credentials on every boot.');
  console.log('====================================================');
  console.log('');
  return 'admin';
}

function start(overrides = {}) {
  const cfg = Object.assign(load(), overrides);
  ensureAdminOnBoot(cfg);
  const app = createApp(cfg);
  const server = http.createServer(app);
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(cfg.listen.port, cfg.listen.host, () => {
      const addr = server.address();
      if (!overrides.quiet) {
        console.log(`☀️  SaatDin panel → http://${cfg.listen.host}:${addr.port}`);
        console.log(`   baseDomain=${cfg.baseDomain || '(not set)'} pattern=${cfg.sitePattern} expiry=${cfg.expiryDays}d dryRun=${cfg.dryRun}`);
      }
      resolve({ server, cfg });
    });
  });
}

if (require.main === module) {
  start().catch((e) => {
    console.error('Failed to start:', e.message);
    process.exit(1);
  });
}

module.exports = { start, ensureAdminOnBoot };
