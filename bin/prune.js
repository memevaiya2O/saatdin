#!/usr/bin/env node
'use strict';
// cron এন্ট্রি: প্যানেল চলা থাকলে HTTP দিয়ে প্রাইম (রেজিস্ট্রি লক-কনফ্লিক্ট এড়াতে),
// না চললে সরাসরি লোকালি প্রাইম।
const http = require('http');
const { load } = require('../src/config');
const { Registry } = require('../src/registry');
const { pruneOnce } = require('../src/prune');
const { ensureSecret } = require('../src/auth');

const cfg = load();

function viaHttp() {
  return new Promise((resolve) => {
    const req = http.request({
      host: cfg.listen.host,
      port: cfg.listen.port,
      path: '/internal/prune',
      method: 'POST',
      timeout: 60000,
      headers: { 'x-sd-internal': ensureSecret(cfg.dataDir) },
    }, (res) => {
      let b = '';
      res.on('data', (c) => { b += c; });
      res.on('end', () => resolve({ via: 'http', status: res.statusCode, body: b }));
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.end();
  });
}

async function main() {
  const r = await viaHttp();
  if (r && r.status === 200) {
    console.log(`[prune] panel ok ${r.body}`);
    return;
  }
  // ফলব্যাক: সরাসরি
  const registry = new Registry(cfg.dataDir);
  const out = await pruneOnce(cfg, registry, { log: (m) => console.log(m) });
  console.log(`[prune] local done removed=${out.removed.length} errors=${out.errors.length}`);
}

main().catch((e) => { console.error('[prune] error', e.message); process.exit(1); });
