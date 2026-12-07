'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

const DEFAULTS = {
  baseDomain: '',
  panelHost: '',
  adminName: 'admin',
  sitePattern: '{slug}.{base}', // '{slug}.{admin}.{base}' also works
  expiryDays: 7,
  portRange: [8100, 8999],
  listen: { host: '127.0.0.1', port: 3400 },
  publicEdit: true,
  sitesDir: '/var/saatdin/sites',
  nginxDir: '/var/saatdin/nginx',
  dataDir: '', // empty -> <root>/data
  dryRun: false,
  db: {
    mysql: { host: '127.0.0.1', port: 3306, user: 'saatdin_admin', password: '' },
    postgres: { host: '127.0.0.1', port: 5432, user: 'saatdin_admin', password: '' },
  },
  phpBin: 'php',
  composerBin: 'composer',
  npmBin: 'npm',
  pm2Bin: 'pm2',
  phpFpmUnit: 'php8.3-fpm',
  maxZipBytes: 300 * 1024 * 1024,
};

function load() {
  const cfgPath = process.env.SAATDIN_CONFIG || path.join(ROOT, 'config.json');
  let raw = {};
  if (fs.existsSync(cfgPath)) {
    raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  }
  const cfg = Object.assign({}, DEFAULTS, raw);
  cfg.listen = Object.assign({}, DEFAULTS.listen, raw.listen || {});
  cfg.db = {
    mysql: Object.assign({}, DEFAULTS.db.mysql, (raw.db || {}).mysql || {}),
    postgres: Object.assign({}, DEFAULTS.db.postgres, (raw.db || {}).postgres || {}),
  };
  if (!cfg.dataDir) cfg.dataDir = path.join(ROOT, 'data');
  if (process.env.SAATDIN_DRY_RUN === '1') cfg.dryRun = true;
  if (process.env.SAATDIN_LISTEN_PORT) cfg.listen.port = Number(process.env.SAATDIN_LISTEN_PORT);
  cfg._root = ROOT;
  cfg._configPath = cfgPath;
  cfg.sitesDir = path.resolve(cfg.sitesDir);
  cfg.nginxDir = path.resolve(cfg.nginxDir);
  cfg.dataDir = path.resolve(cfg.dataDir);
  return cfg;
}

// Build the public host for a site: substitute {slug} {base} {admin} into the pattern
function siteHost(cfg, slug) {
  return String(cfg.sitePattern || '{slug}.{base}')
    .replace(/\{slug\}/g, slug)
    .replace(/\{admin\}/g, cfg.adminName || 'admin')
    .replace(/\{base\}/g, cfg.baseDomain || 'localhost');
}

module.exports = { load, siteHost, ROOT };
