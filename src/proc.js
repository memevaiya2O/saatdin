'use strict';
/**
 * Process supervision without pm2 (used when pm2 isn't installed,
 * e.g. on PaaS containers like Altare). A pidfile per site + nohup-style
 * detached spawn; logs go to data/logs/<id>-runtime.log.
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { run } = require('./exec');
const { sleep } = require('./util');

function pidFile(cfg, site) {
  return path.join(cfg.dataDir, 'pids', `${site.id}.pid`);
}

function runtimeLog(cfg, site) {
  return path.join(cfg.dataDir, 'logs', `${site.id}-runtime.log`);
}

function readPid(cfg, site) {
  try {
    const p = Number(fs.readFileSync(pidFile(cfg, site), 'utf8').trim());
    return Number.isFinite(p) && p > 0 ? p : null;
  } catch (_) { return null; }
}

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (_) { return false; }
}

async function hasPm2(cfg) {
  const r = await run(cfg.pm2Bin || 'pm2', ['--version'], {
    timeoutMs: 8000, allowedToFail: true,
  });
  return r.code === 0;
}

async function stopPid(cfg, site, log = () => {}) {
  const pid = readPid(cfg, site);
  if (!pid) return false;
  if (isAlive(pid)) {
    try { process.kill(pid, 'SIGTERM'); } catch (_) { /* ignore */ }
    for (let i = 0; i < 25 && isAlive(pid); i++) await sleep(200);
    if (isAlive(pid)) {
      try { process.kill(pid, 'SIGKILL'); } catch (_) { /* ignore */ }
    }
    log(`Stopped background process (pid ${pid})`);
  }
  try { fs.unlinkSync(pidFile(cfg, site)); } catch (_) { /* ignore */ }
  return true;
}

function shq(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

function startBackground(cfg, site, spec, log = () => {}) {
  fs.mkdirSync(path.dirname(pidFile(cfg, site)), { recursive: true });
  fs.mkdirSync(path.dirname(runtimeLog(cfg, site)), { recursive: true });
  const out = fs.openSync(runtimeLog(cfg, site), 'a');
  fs.writeSync(out, `\n--- start ${new Date().toISOString()} ---\n`);
  // exec so the pid we store IS the actual process (signals reach it)
  const cmdline = `exec ${[spec.cmd, ...(spec.args || [])].map(shq).join(' ')}`;
  const child = spawn('bash', ['-lc', cmdline], {
    cwd: site.appDir,
    env: Object.assign({}, process.env, spec.env || {}),
    detached: true,
    stdio: ['ignore', out, out],
  });
  child.unref();
  fs.writeFileSync(pidFile(cfg, site), String(child.pid));
  log(`Background process started: pid ${child.pid} → 127.0.0.1:${site.port}`);
  return child.pid;
}

async function startNodeProcess(cfg, site, spec, log = () => {}, dry = false) {
  if (await hasPm2(cfg)) {
    const pm2Name = `sd-${site.id}`;
    await run(cfg.pm2Bin, ['delete', pm2Name], { dryRun: dry, onLine: log, allowedToFail: true });
    const args = [
      'start', spec.cmd, '--name', pm2Name, '--cwd', site.appDir,
      '--update-env', '--', ...spec.args,
    ];
    const r = await run(cfg.pm2Bin, args, {
      dryRun: dry, env: spec.env, onLine: log, timeoutMs: 2 * 60 * 1000, allowedToFail: true,
    });
    if (r.error) log(`⚠️ pm2 start failed: ${r.out.slice(-800)}`);
    else log(`Process started (pm2): ${pm2Name} → 127.0.0.1:${site.port}`);
    return;
  }
  if (dry) { log('[dry-run] background start (pm2 not available)'); return; }
  await stopPid(cfg, site, log);
  startBackground(cfg, site, spec, log);
}

async function stopNodeProcess(cfg, site, log = () => {}, dry = false) {
  if (await hasPm2(cfg)) {
    await run(cfg.pm2Bin, ['stop', `sd-${site.id}`], { dryRun: dry, onLine: log, allowedToFail: true });
    return;
  }
  await stopPid(cfg, site, log);
}

async function startStoppedNodeProcess(cfg, site, spec, log = () => {}, dry = false) {
  if (await hasPm2(cfg)) {
    await run(cfg.pm2Bin, ['start', `sd-${site.id}`, '--update-env'], { dryRun: dry, onLine: log, allowedToFail: true });
    return;
  }
  if (dry) { log('[dry-run] background start'); return; }
  await stopPid(cfg, site, log);
  startBackground(cfg, site, spec, log);
}

async function killNodeProcess(cfg, site, log = () => {}, dry = false) {
  if (await hasPm2(cfg)) {
    await run(cfg.pm2Bin, ['delete', `sd-${site.id}`], { dryRun: dry, onLine: log, allowedToFail: true });
  }
  await stopPid(cfg, site, log);
}

module.exports = {
  pidFile, runtimeLog, readPid, isAlive, hasPm2,
  stopPid, startBackground, startNodeProcess, stopNodeProcess,
  startStoppedNodeProcess, killNodeProcess,
};
