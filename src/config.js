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

  // Platform-injected PORT (Altare, Heroku-style hosts): bind 0.0.0.0:$PORT
  // so the platform's proxy/health-check can reach us.
  if (process.env.PORT && Number(process.env.PORT) > 0) {
    cfg.listen.port = Number(process.env.PORT);
    cfg.listen.host = process.env.SAATDIN_BIND_HOST || '0.0.0.0';
  } else if (process.env.SAATDIN_LISTEN_PORT) {
    cfg.listen.port = Number(process.env.SAATDIN_LISTEN_PORT);
  }

  if (process.env.SAATDIN_DRY_RUN === '1') cfg.dryRun = true;
  cfg._root = ROOT;
  cfg._configPath = cfgPath;
  cfg.dataDir = path.resolve(cfg.dataDir);

  // If /var/saatdin isn't writable (PaaS/container without install.sh),
  // fall back to app-local directories instead of failing later.
  const canWrite = (dir) => {
    try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch (_) { return false; }
  };
  if (!raw.sitesDir) {
    cfg.sitesDir = canWrite('/var/saatdin') ? '/var/saatdin/sites' : path.join(cfg.dataDir, 'sites');
  }
  if (!raw.nginxDir) {
    cfg.nginxDir = (canWrite('/var/saatdin/nginx') || canWrite('/var/saatdin'))
      ? '/var/saatdin/nginx' : path.join(cfg.dataDir, 'nginx');
  }
  cfg.sitesDir = path.resolve(cfg.sitesDir);
  cfg.nginxDir = path.resolve(cfg.nginxDir);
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
