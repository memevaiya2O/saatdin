'use strict';
const fs = require('fs');
const path = require('path');
const { run, runOrThrow } = require('./exec');
const { siteHost } = require('./config');
const { renderNginx, renderEnv } = require('./templates');
const { provisionDatabase } = require('./db');
const { detectRuntime, hasMigrations } = require('./detect');
const { randomId, randomPassword, slugify } = require('./util');

class DeployError extends Error {}

function appendLine(logFile, line) {
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${line}\n`);
  } catch (_) { /* ignore */ }
}

function makeLogger(logFile) {
  return (line) => {
    const s = String(line);
    appendLine(logFile, s);
    return s;
  };
}

/**
 * Create and deploy a new site. The site record is already in the
 * registry (status=building); this runs the pipeline.
 */
async function deploySite(cfg, registry, site, opts = {}) {
  const logFile = path.join(cfg.dataDir, 'logs', `${site.id}-deploy.log`);
  const log = makeLogger(logFile);
  const dry = cfg.dryRun;
  const started = Date.now();

  const fail = async (msg) => {
    log(`❌ FAILED: ${msg}`);
    registry.update(site.id, { status: 'error', lastError: String(msg).slice(0, 2000), buildLog: logFile });
    throw new DeployError(msg);
  };

  try {
    registry.update(site.id, { status: 'building', lastError: null, buildLog: logFile });
    log(`🚀 Deploy started — slug=${site.slug} runtime=${site.runtimeHint || 'auto'} dryRun=${dry}`);

    // 1) fetch source
    const appDir = site.appDir;
    fs.mkdirSync(appDir, { recursive: true });
    if (opts.source.type === 'zip') {
      log(`Unzipping: ${opts.source.filename}`);
      await runOrThrow('unzip', ['-o', '-q', opts.source.path, '-d', appDir], {
        onLine: log, timeoutMs: 5 * 60 * 1000,
      });
      await flattenIfSingleDir(appDir, log);
    } else if (opts.source.type === 'git') {
      log(`Git clone: ${opts.source.url} (${opts.source.branch || 'default branch'})`);
      const args = ['clone', '--depth', '1'];
      if (opts.source.branch) args.push('-b', opts.source.branch);
      args.push(opts.source.url, appDir);
      await runOrThrow('git', args, { onLine: log, timeoutMs: 10 * 60 * 1000 });
    } else {
      return fail(`Unknown source type: ${opts.source.type}`);
    }

    // 2) detect runtime
    const det = detectRuntime(appDir);
    let runtime = det.runtime;
    if (opts.source.runtime && opts.source.runtime !== 'auto') runtime = opts.source.runtime;
    if (runtime === 'unknown') return fail('Project not recognized (needs artisan / composer.json / package.json).');
    site.runtime = runtime;
    site.pkgName = (det.pkg && det.pkg.name) || (det.composer && det.composer.name) || site.slug;
    log(`Runtime: ${runtime}`);

    // 3) port / host / database
    if (!site.port) site.port = allocatePort(cfg, registry);
    site.host = siteHost(cfg, site.slug);
    site.appDir = appDir;
    site.docRoot = fs.existsSync(path.join(appDir, 'public', 'index.php'))
      ? path.join(appDir, 'public') : appDir;
    registry.put(site);
    log(`Host: ${site.host}  Port: ${site.port}`);

    if (opts.dbEngine && opts.dbEngine !== 'none') {
      site.db = await provisionDatabase(cfg, site, opts.dbEngine, log);
      registry.put(site);
    }

    // 4) .env
    const envPath = path.join(appDir, '.env');
    if (runtime === 'laravel' || runtime === 'php') {
      let existing = '';
      if (fs.existsSync(envPath)) existing = fs.readFileSync(envPath, 'utf8');
      else if (fs.existsSync(path.join(appDir, '.env.example'))) {
        existing = fs.readFileSync(path.join(appDir, '.env.example'), 'utf8');
      }
      site.envExisting = existing;
      const envBody = renderEnv(site, site.db);
      fs.writeFileSync(envPath, envBody);
      delete site.envExisting;
      log('.env written');
    } else {
      // node/next: create/merge .env
      const extras = [];
      if (site.db && site.db.engine === 'mysql') {
        extras.push(`DATABASE_URL=mysql://${site.db.username}:${site.db.password}@127.0.0.1:3306/${site.db.database}`);
      } else if (site.db && site.db.engine === 'postgres') {
        extras.push(`DATABASE_URL=postgresql://${site.db.username}:${site.db.password}@127.0.0.1:5432/${site.db.database}`);
      } else if (site.db && site.db.engine === 'sqlite') {
        extras.push(`DATABASE_URL=file:${site.db.file}`);
      }
      extras.push(`APP_URL=http://${site.host}`);
      {
        let cur = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
        for (const e of extras) {
          const k = e.split('=')[0];
          const re = new RegExp(`^${k}=.*$`, 'm');
          if (re.test(cur)) cur = cur.replace(re, e);
          else cur += (cur.endsWith('\n') || cur === '' ? '' : '\n') + e + '\n';
        }
        fs.writeFileSync(envPath, cur);
      }
      log('.env updated');
    }

    // 5) install
    if (runtime === 'laravel' || runtime === 'php') {
      if (det.composer || fs.existsSync(path.join(appDir, 'composer.json'))) {
        log('composer install started...');
        const r = await run(cfg.composerBin, [
          'install', '--no-dev', '--no-interaction', '--optimize-autoloader', '--no-progress',
        ], { cwd: appDir, dryRun: dry, onLine: log, timeoutMs: 12 * 60 * 1000, allowedToFail: true });
        if (r.error) log(`⚠️ composer install problem: ${r.out.slice(-800)}`);
      }
      if (runtime === 'laravel') {
        await laravelSteps(cfg, appDir, log, dry);
      }
    } else {
      // node / next
      log('npm install started...');
      const r = await run(cfg.npmBin, ['install', '--no-audit', '--no-fund'], {
        cwd: appDir, dryRun: dry, onLine: log, timeoutMs: 15 * 60 * 1000, allowedToFail: true,
      });
      if (r.error) return fail(`npm install failed:\n${r.out.slice(-2000)}`);

      if (runtime === 'next') {
        log('next build started (this can take 1-2 minutes)...');
        const env = { PORT: String(site.port), HOSTNAME: '0.0.0.0', NODE_ENV: 'production' };
        const b = await run(cfg.npmBin, ['run', 'build'], {
          cwd: appDir, dryRun: dry, env, onLine: log, timeoutMs: 15 * 60 * 1000, allowedToFail: true,
        });
        if (b.error) return fail(`next build failed (fix the code in the editor, then press Build again):\n${b.out.slice(-2000)}`);
      }
    }

    // 6) start process
    if (runtime === 'node' || runtime === 'next') {
      await startNodeSite(cfg, site, log, dry);
    }

    // 7) nginx
    await writeNginx(cfg, site, log, dry);

    const ms = Date.now() - started;
    log(`✅ Deploy finished in ${(ms / 1000).toFixed(1)}s → http://${site.host}`);
    registry.update(site.id, {
      status: 'running', lastError: null, buildLog: logFile,
      deployedAt: Date.now(), port: site.port, host: site.host, runtime: site.runtime,
      db: site.db || null,
    });
    return site;
  } catch (e) {
    await fail(e.message || String(e));
  }
}

async function flattenIfSingleDir(appDir, log) {
  const entries = fs.readdirSync(appDir).filter((n) => !n.startsWith('.'));
  if (entries.length === 1) {
    const only = path.join(appDir, entries[0]);
    if (fs.statSync(only).isDirectory()) {
      for (const n of fs.readdirSync(only)) {
        fs.renameSync(path.join(only, n), path.join(appDir, n));
      }
      fs.rmdirSync(only);
      log('Flattened single root folder');
    }
  }
}

async function laravelSteps(cfg, appDir, log, dry) {
  const art = (args, opts = {}) => run(cfg.phpBin, ['artisan', ...args], Object.assign({
    cwd: appDir, dryRun: dry, onLine: log, timeoutMs: 3 * 60 * 1000, allowedToFail: true,
  }, opts));

  if (fs.existsSync(path.join(appDir, 'artisan'))) {
    const k = await art(['key:generate', '--force']);
    if (k.error) log(`⚠️ key:generate: ${k.out.slice(-400)}`);
    else log('APP_KEY generated');

    if (hasMigrations(appDir)) {
      log('Running database migrations...');
      const m = await art(['migrate', '--force']);
      if (m.error) log(`⚠️ migrate: ${m.out.slice(-800)}`);
      else log('Migrations complete');
    }
    const sl = await art(['storage:link']);
    if (sl.error) log('storage:link skipped (optional)');

    if (!dry) {
      for (const d of ['storage', 'bootstrap/cache']) {
        const p = path.join(appDir, d);
        if (fs.existsSync(p)) await run('chmod', ['-R', 'ug+rw', p], { onLine: log, allowedToFail: true });
      }
    }
  }
}

function allocatePort(cfg, registry) {
  const [lo, hi] = cfg.portRange;
  const used = registry.usedPorts();
  for (let p = lo; p <= hi; p++) if (!used.has(p)) return p;
  throw new Error('No free port available');
}

async function writeNginx(cfg, site, log) {
  const conf = renderNginx(site, cfg);
  const file = path.join(cfg.nginxDir, `saatdin-${site.id}.conf`);
  fs.mkdirSync(cfg.nginxDir, { recursive: true });
  fs.writeFileSync(file, conf);
  log(`nginx config: ${file}`);
  await reloadNginx(cfg, log, cfg.dryRun);
}

async function reloadNginx(cfg, log, dry) {
  if (dry) { log('[dry-run] nginx reload'); return; }
  const t = await run('sudo', ['-n', '/usr/sbin/nginx', '-t'], { onLine: log, allowedToFail: true });
  if (t.error || t.code !== 0) {
    // fall back to plain nginx -t (dev/sandbox without sudoers)
    const t2 = await run('nginx', ['-t'], { onLine: log, allowedToFail: true });
    if (t2.code !== 0) log(`⚠️ nginx -t problem: ${(t2.out || '').slice(-500)}`);
  }
  const r = await run('sudo', ['-n', '/usr/sbin/nginx', '-s', 'reload'], { onLine: log, allowedToFail: true });
  if (r.error || r.code !== 0) {
    const r2 = await run('nginx', ['-s', 'reload'], { onLine: log, allowedToFail: true });
    if (r2.code !== 0) log(`⚠️ nginx reload failed: ${(r2.out || '').slice(-300)}`);
  }
}

function nodeStartSpec(cfg, site) {
  // how the app process should run
  const pkgPath = path.join(site.appDir, 'package.json');
  let pkg = {};
  try { pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')); } catch (_) { /* ignore */ }
  const env = Object.assign({
    PORT: String(site.port),
    HOSTNAME: '0.0.0.0',
    NODE_ENV: 'production',
  }, site.nodeEnv || {});

  if (site.runtime === 'next') {
    // `next start` works unless standalone output is configured
    if (fs.existsSync(path.join(site.appDir, 'node_modules', 'next', 'dist', 'bin', 'next'))) {
      return { cmd: cfg.npmBin, args: ['exec', '--', 'next', 'start', '-p', String(site.port)], env };
    }
  }
  const startScript = pkg.scripts && pkg.scripts.start;
  if (startScript) return { cmd: cfg.npmBin, args: ['start'], env };
  if (pkg.scripts && pkg.scripts.dev) return { cmd: cfg.npmBin, args: ['run', 'dev'], env };
  return null;
}

async function startNodeSite(cfg, site, log, dry) {
  const spec = nodeStartSpec(cfg, site);
  if (!spec) return log('⚠️ no start script in package.json — process not started');

  const pm2Name = `sd-${site.id}`;
  // remove any previous instance first
  await run(cfg.pm2Bin, ['delete', pm2Name], { dryRun: dry, onLine: log, allowedToFail: true });
  const args = [
    'start', spec.cmd, '--name', pm2Name, '--cwd', site.appDir,
    '--update-env', '--', ...spec.args,
  ];
  const r = await run(cfg.pm2Bin, args, {
    dryRun: dry, env: spec.env, onLine: log, timeoutMs: 2 * 60 * 1000, allowedToFail: true,
  });
  if (r.error) return log(`⚠️ pm2 start failed: ${r.out.slice(-800)}`);
  log(`Process started: ${pm2Name} → 127.0.0.1:${site.port}`);
}

module.exports = {
  deploySite, allocatePort, writeNginx, reloadNginx,
  startNodeSite, nodeStartSpec, makeLogger, appendLine, DeployError,
};
