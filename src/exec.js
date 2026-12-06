'use strict';
const { spawn } = require('child_process');

/**
 * কমান্ড চালানোর সেফ হেলপার।
 * dryRun হলে আসল কমান্ড চালানো হয় না, শুধু লগে "DRY-RUN" লেখা হয়।
 */
function run(cmd, args, opts = {}) {
  const {
    cwd, env, timeoutMs = 10 * 60 * 1000, input,
    dryRun = false, onLine, allowedToFail = false,
  } = opts;

  const display = `${cmd} ${(args || []).join(' ')}`;
  if (dryRun) {
    const line = `[dry-run] ${display}`;
    if (onLine) onLine(line);
    return Promise.resolve({ code: 0, out: line + '\n', dry: true });
  }

  return new Promise((resolve) => {
    let out = '';
    let settled = false;
    const child = spawn(cmd, args, {
      cwd,
      env: Object.assign({}, process.env, env || {}),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch (_) { /* ignore */ }
    }, timeoutMs);

    const onData = (buf) => {
      const s = buf.toString();
      out += s;
      if (out.length > 400000) out = out.slice(-400000); // log আকার সীমা
      if (onLine) {
        for (const ln of s.split('\n')) if (ln.trim() !== '') onLine(ln.replace(/\s+$/, ''));
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);

    if (input != null && child.stdin) {
      child.stdin.end(input);
    }

    const done = (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code !== 0 && !allowedToFail) {
        const err = new Error(`কমান্ড ব্যর্থ (${code}): ${display}\n${out.slice(-4000)}`);
        err.code = code;
        err.out = out;
        resolve({ code, out, error: err });
        return;
      }
      resolve({ code, out });
    };
    child.on('error', (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const err = new Error(`কমান্ড চালানো যায়নি: ${e.message}`);
      if (allowedToFail) resolve({ code: -1, out: String(e.message) });
      else resolve({ code: -1, out: String(e.message), error: err });
    });
    child.on('close', done);

    if (input == null && child.stdin) child.stdin.end();
  });
}

/** run এর মতোই, কিন্তু ব্যর্থ হলে থ্রো করে */
async function runOrThrow(cmd, args, opts = {}) {
  const r = await run(cmd, args, opts);
  if (r.error) throw r.error;
  return r;
}

module.exports = { run, runOrThrow };
