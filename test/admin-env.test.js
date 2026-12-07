'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ensureAdminOnBoot } = require('../server');
const { loadAdmin, verifyPassword, createAdmin } = require('../src/auth');

function tmpData() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sd-admin-'));
}

function withEnv(vars, fn) {
  const saved = {};
  for (const k of Object.keys(vars)) { saved[k] = process.env[k]; }
  Object.assign(process.env, vars);
  try { return fn(); }
  finally {
    for (const k of Object.keys(vars)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

test('SAATDIN_ADMIN_PASS creates fixed credentials on first boot', () => {
  const dataDir = tmpData();
  withEnv({ SAATDIN_ADMIN_USER: 'admin', SAATDIN_ADMIN_PASS: 'Riadalh000@' }, () => {
    ensureAdminOnBoot({ dataDir });
    const a = loadAdmin(dataDir);
    assert.strictEqual(a.username, 'admin');
    assert.strictEqual(verifyPassword(a, 'Riadalh000@'), true);
    assert.strictEqual(verifyPassword(a, 'wrong'), false);
  });
});

test('changing env password re-enforces credentials on next boot', () => {
  const dataDir = tmpData();
  withEnv({ SAATDIN_ADMIN_PASS: 'OldPass111!' }, () => ensureAdminOnBoot({ dataDir }));
  withEnv({ SAATDIN_ADMIN_PASS: 'NewPass222@' }, () => ensureAdminOnBoot({ dataDir }));
  const a = loadAdmin(dataDir);
  assert.strictEqual(verifyPassword(a, 'NewPass222@'), true);
  assert.strictEqual(verifyPassword(a, 'OldPass111!'), false);
});

test('without env vars an existing admin is left alone', () => {
  const dataDir = tmpData();
  createAdmin(dataDir, 'admin', 'KeepMe999#');
  withEnv({ SAATDIN_ADMIN_PASS: '', SAATDIN_ADMIN_USER: '' }, () => {
    ensureAdminOnBoot({ dataDir });
  });
  const a = loadAdmin(dataDir);
  assert.strictEqual(verifyPassword(a, 'KeepMe999#'), true);
});

test('without env and without admin, one is generated', () => {
  const dataDir = tmpData();
  withEnv({ SAATDIN_ADMIN_PASS: '', SAATDIN_ADMIN_USER: '' }, () => {
    ensureAdminOnBoot({ dataDir });
  });
  const a = loadAdmin(dataDir);
  assert.ok(a && a.username === 'admin');
  assert.ok(a.hash && a.hash.length >= 64);
});
