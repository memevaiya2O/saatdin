'use strict';
const http = require('http');
const { load } = require('./src/config');
const { createApp } = require('./src/router');

function start(overrides = {}) {
  const cfg = Object.assign(load(), overrides);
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
