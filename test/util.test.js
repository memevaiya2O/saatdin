'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { slugify, safeJoin, parseQuery, humanDuration, escapeHtml } = require('../src/util');
const { siteHost } = require('../src/config');

test('slugify', () => {
  assert.strictEqual(slugify('My App!! 2024'), 'my-app-2024');
  assert.strictEqual(slugify('--x--'), 'x');
  assert.strictEqual(slugify('বাংলা সাইট'), '');
});

test('safeJoin blocks traversal', () => {
  const root = '/var/sites/abc';
  assert.strictEqual(safeJoin(root, 'app/index.php'), '/var/sites/abc/app/index.php');
  assert.throws(() => safeJoin(root, '../../etc/passwd'));
  assert.throws(() => safeJoin(root, '/etc/passwd'));
});

test('parseQuery', () => {
  const q = parseQuery('/x?slug=my-app&source=git&url=https%3A%2F%2Fa.b%2Fc');
  assert.strictEqual(q.slug, 'my-app');
  assert.strictEqual(q.source, 'git');
  assert.strictEqual(q.url, 'https://a.b/c');
});

test('humanDuration', () => {
  assert.strictEqual(humanDuration(-1), 'expired');
  assert.match(humanDuration(3 * 86400000 + 2 * 3600000), /3 days 2 hours/);
  assert.match(humanDuration(45 * 60000), /45 min/);
});

test('escapeHtml', () => {
  assert.strictEqual(escapeHtml('<b>&"'), '&lt;b&gt;&amp;&quot;');
});

test('siteHost patterns', () => {
  const cfg = { sitePattern: '{slug}.{base}', baseDomain: 'example.com', adminName: 'rimon' };
  assert.strictEqual(siteHost(cfg, 'myapp'), 'myapp.example.com');
  cfg.sitePattern = '{slug}.{admin}.{base}';
  assert.strictEqual(siteHost(cfg, 'myapp'), 'myapp.rimon.example.com');
});
