'use strict';
const fs = require('fs');
const path = require('path');
const { run } = require('./exec');
const { nodeStartSpec } = require('./deploy');
const { startNodeProcess, stopNodeProcess, startStoppedNodeProcess } = require('./proc');

/**
 * Real-time site actions: start/stop/restart/build/command.
 * All run as the panel user inside site.appDir.
 */
function pm2Name(site) { return `sd-${site.id}`; }

async function siteAction(cfg, registry, site, action, payload = {}, log = () => {}) {
  const dry = cfg.dryRun;
  const isNode = site.runtime === 'node' || site.runtime === 'next';

  const pm2 = (args, opts = {}) => run(cfg.pm2Bin, args, Object.assign({
    dryRun: dry, onLine: log, allowedToFail: true, timeoutMs: 60000,
  }, opts));

  const artisan = (args) => run(cfg.phpBin, ['artisan', ...args], {
    cwd: site.appDir, dryRun: dry, onLine: log, allowedToFail: true, timeoutMs: 3 * 60 * 1000,
  });

  switch (action) {
    case 'restart': {
      if (isNode) {
        const spec = nodeStartSpec(cfg, site);
        if (spec) await startNodeProcess(cfg, site, spec, log, dry);
        log('Process restarted');
        registry.update(site.id, { status: 'running' });
      } else {
        await reloadFpm(log, dry, cfg);
        log('PHP-FPM reloaded (PHP/Laravel site refreshed)');
      }
      return { ok: true };
    }
    case 'stop': {
      if (isNode) {
        await stopNodeProcess(cfg, site, log, dry);
        registry.update(site.id, { status: 'stopped' });
        log('Site stopped');
      } else {
        log('PHP sites have no separate process — use Delete from the dashboard to take it down');
      }
      return { ok: true };
    }
    case 'start': {
      if (isNode) {
        const spec = nodeStartSpec(cfg, site);
        if (spec) await startStoppedNodeProcess(cfg, site, spec, log, dry);
        registry.update(site.id, { status: 'running' });
        log('Site started');
      } else {
        log('PHP sites are always served through nginx');
      }
      return { ok: true };
    }
    case 'build': {
      if (!isNode) return { ok: false, error: 'Build is only for Node/Next sites' };
      const spec = nodeStartSpec(cfg, site);
      const isNext = site.runtime === 'next';
      log(isNext ? 'next build started...' : 'npm run build started...');
      const r = await run(cfg.npmBin, ['run', 'build'], {
        cwd: site.appDir, dryRun: dry,
        env: Object.assign({ NODE_ENV: 'production', PORT: String(site.port), HOSTNAME: '0.0.0.0' }, spec ? spec.env : {}),
        onLine: log, timeoutMs: 15 * 60 * 1000, allowedToFail: true,
      });
      if (r.error) return { ok: false, error: r.out.slice(-3000) };
      await siteAction(cfg, registry, site, 'restart', {}, log);
      return { ok: true, out: r.out.slice(-3000) };
    }
    case 'install': {
      log('Running install...');
      if (site.runtime === 'php' || site.runtime === 'laravel') {
        const r = await run(cfg.composerBin, ['install', '--no-dev', '--no-interaction', '--optimize-autoloader', '--no-progress'], {
          cwd: site.appDir, dryRun: dry, onLine: log, timeoutMs: 12 * 60 * 1000, allowedToFail: true,
        });
        return r.error ? { ok: false, error: r.out.slice(-3000) } : { ok: true, out: r.out.slice(-3000) };
      }
      const r = await run(cfg.npmBin, ['install', '--no-audit', '--no-fund'], {
        cwd: site.appDir, dryRun: dry, onLine: log, timeoutMs: 15 * 60 * 1000, allowedToFail: true,
      });
      return r.error ? { ok: false, error: r.out.slice(-3000) } : { ok: true, out: r.out.slice(-3000) };
    }
    case 'migrate': {
      log('php artisan migrate --force');
      const r = await artisan(['migrate', '--force']);
      return r.error ? { ok: false, error: r.out.slice(-3000) } : { ok: true, out: r.out.slice(-3000) };
    }
    case 'key:generate': {
      const r = await artisan(['key:generate', '--force']);
      return r.error ? { ok: false, error: r.out.slice(-3000) } : { ok: true, out: r.out.slice(-3000) };
    }
    case 'cache:clear': {
      const results = [];
      for (const a of [['cache:clear'], ['config:clear'], ['route:clear'], ['view:clear']]) {
        const r = await artisan(a);
        results.push(`${a[0]}: ${r.error ? 'failed' : 'ok'}`);
      }
      const out = results.join('\n');
      log(out);
      return { ok: true, out };
    }
    case 'command': {
      const cmd = String(payload.command || '').trim();
      if (!cmd) return { ok: false, error: 'Empty command' };
      if (cmd.length > 500) return { ok: false, error: 'Command too long' };
      log(`$ ${cmd}`);
      const r = await run('bash', ['-lc', cmd], {
        cwd: site.appDir, dryRun: dry, onLine: log, timeoutMs: 3 * 60 * 1000, allowedToFail: true,
      });
      return { ok: !r.error, out: (r.out || '').slice(-6000), code: r.code };
    }
    default:
      return { ok: false, error: `Unknown action: ${action}` };
  }
}

async function reloadFpm(log, dry, cfg) {
  if (dry) { log('[dry-run] php-fpm reload'); return; }
  const unit = (cfg && cfg.phpFpmUnit) || 'php8.3-fpm';
  const r = await run('sudo', ['-n', 'systemctl', 'reload', unit], { onLine: log, allowedToFail: true });
  if (r.error || r.code !== 0) {
    const r2 = await run('sudo', ['-n', 'service', unit, 'reload'], { onLine: log, allowedToFail: true });
    if (r2.code !== 0) log(`⚠️ ${unit} reload failed (check the install script)`);
  }
}

function readTail(file, maxLines = 200, maxBytes = 120000) {
  try {
    const st = fs.statSync(file);
    const start = Math.max(0, st.size - maxBytes);
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(st.size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n');
    return lines.slice(-maxLines).join('\n');
  } catch (_) {
    return '(log not found)';
  }
}

function siteLogs(cfg, site, which = 'deploy') {
  if (which === 'deploy') {
    const f = path.join(cfg.dataDir, 'logs', `${site.id}-deploy.log`);
    return readTail(f);
  }
  if (which === 'runtime') {
    if (site.runtime === 'node' || site.runtime === 'next') {
      const f = path.join(cfg.dataDir, 'logs', `${site.id}-runtime.log`);
      return readTail(f);
    }
    const f = `/var/log/nginx/saatdin-${site.id}.error.log`;
    return readTail(f);
  }
  if (which === 'access') return readTail(`/var/log/nginx/saatdin-${site.id}.access.log`, 100);
  return '';
}

module.exports = { siteAction, siteLogs, pm2Name, readTail };
