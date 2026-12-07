'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { sameOriginOk } = require('../src/auth');

const req = (headers) => ({ headers });

test('origin matching host passes', () => {
  assert.strictEqual(sameOriginOk(req({
    host: 'saatdin.go.altare.global',
    origin: 'https://saatdin.go.altare.global',
  })), true);
});

test('platform proxy rewrites Host to internal → still passes (login bug fix)', () => {
  // Altare / tunnel / preview proxy: browser Origin is external,
  // but the app sees Host as loopback or a container name.
  assert.strictEqual(sameOriginOk(req({
    host: '127.0.0.1:8080',
    origin: 'https://saatdin.go.altare.global',
  })), true);
  assert.strictEqual(sameOriginOk(req({
    host: 'saatdin-app:3456',
    origin: 'https://saatdin.go.altare.global',
  })), true);
  assert.strictEqual(sameOriginOk(req({
    host: 'localhost:3456',
    origin: 'https://3456-abc123.e2b.app',
  })), true);
});

test('x-forwarded-host is honored', () => {
  assert.strictEqual(sameOriginOk(req({
    host: '127.0.0.1:3400',
    'x-forwarded-host': 'saatdin.go.altare.global',
    origin: 'https://saatdin.go.altare.global',
  })), true);
});

test('real cross-site (external Host, evil Origin) is rejected', () => {
  assert.strictEqual(sameOriginOk(req({
    host: 'saatdin.go.altare.global',
    origin: 'https://evil.example',
  })), false);
  assert.strictEqual(sameOriginOk(req({
    host: 'saatdin.go.altare.global',
    referer: 'https://evil.example/attack.html',
  })), false);
});

test('no origin/referer (curl) passes', () => {
  assert.strictEqual(sameOriginOk(req({ host: 'x.example' })), true);
});
