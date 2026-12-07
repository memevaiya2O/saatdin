'use strict';
const http = require('http');
const crypto = require('crypto');
const { load } = require('./src/config');
const { createApp } = require('./src/router');
const { loadAdmin, createAdmin } = require('./src/auth');

// First boot without an admin (e.g. fresh PaaS deploy): create one and
// print the credentials to the logs so the operator can sign in.
function ensureAdminOnBoot(cfg) {
  if (loadAdmin(cfg.dataDir)) return null;
  const pass = crypto.randomBytes(9).toString('base64url');
  createAdmin(cfg.dataDir, 'admin', pass);
  console.log('');
  console.log('====================================================');
  console.log(' 🔑 No admin account existed — one was created now:');
  console.log('    Username: admin');
  console.log(`    Password: ${pass}`);
  console.log('    (copy it now — it is also visible in these logs)');
  console.log('====================================================');
  console.log('');
  return pass;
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
      console.log(`☀️  SaatDin panel → http://${cfg.listen.host}:${addr.port}`);
      console.log(`   baseDomain=${cfg.baseDomain || '(not set)'} pattern=${cfg.sitePattern} expiry=${cfg.expiryDays}d dryRun=${cfg.dryRun}`);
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

module.exports = { start };
