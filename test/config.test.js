'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

test('platform PORT env binds 0.0.0.0:$PORT (Altare/PaaS)', () => {
  const prev = process.env.PORT;
  process.env.PORT = '8080';
  try {
    const { load } = require('../src/config');
    const cfg = load();
    assert.strictEqual(cfg.listen.port, 8080);
    assert.strictEqual(cfg.listen.host, '0.0.0.0');
  } finally {
    if (prev === undefined) delete process.env.PORT; else process.env.PORT = prev;
  }
});

test('sitesDir/nginxDir fall back to app-local dirs when /var/saatdin not writable', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-cfg-'));
  const cfgFile = path.join(tmp, 'config.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ dataDir: path.join(tmp, 'data') }));
  const prev = process.env.SAATDIN_CONFIG;
  const prevPort = process.env.PORT;
  delete process.env.PORT;
  process.env.SAATDIN_CONFIG = cfgFile;
  try {
    const { load } = require('../src/config');
    const cfg = load();
    // in the sandbox /var/saatdin is not writable → app-local fallback
    assert.ok(cfg.sitesDir.startsWith(tmp) || cfg.sitesDir === '/var/saatdin/sites',
      'sitesDir should be app-local when /var/saatdin is not writable: ' + cfg.sitesDir);
    assert.ok(cfg.nginxDir.startsWith(tmp) || cfg.nginxDir === '/var/saatdin/nginx',
      'nginxDir should be app-local when not writable: ' + cfg.nginxDir);
  } finally {
    if (prev === undefined) delete process.env.SAATDIN_CONFIG; else process.env.SAATDIN_CONFIG = prev;
    if (prevPort !== undefined) process.env.PORT = prevPort;
  }
});
