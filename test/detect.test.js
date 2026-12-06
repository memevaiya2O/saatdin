'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { detectRuntime, hasMigrations, fileTree } = require('../src/detect');
const { mkdtemp, writeFiles, LARAVEL_FILES, NEXT_FILES, NODE_FILES, PHP_FILES } = require('./helpers');

test('detect laravel', () => {
  const d = writeFiles(mkdtemp(), LARAVEL_FILES);
  assert.strictEqual(detectRuntime(d).runtime, 'laravel');
  assert.strictEqual(hasMigrations(d), true);
});

test('detect next', () => {
  const d = writeFiles(mkdtemp(), NEXT_FILES);
  assert.strictEqual(detectRuntime(d).runtime, 'next');
});

test('detect node', () => {
  const d = writeFiles(mkdtemp(), NODE_FILES);
  assert.strictEqual(detectRuntime(d).runtime, 'node');
});

test('detect plain php', () => {
  const d = writeFiles(mkdtemp(), PHP_FILES);
  assert.strictEqual(detectRuntime(d).runtime, 'php');
});

test('detect unknown', () => {
  const d = mkdtemp();
  assert.strictEqual(detectRuntime(d).runtime, 'unknown');
});

test('fileTree hides node_modules and dotfiles, allows traversal safety', () => {
  const d = writeFiles(mkdtemp(), {
    ...LARAVEL_FILES,
    'node_modules/pkg/index.js': 'x',
    '.git/config': 'x',
    '.env.example': 'APP_KEY=',
  });
  const tree = fileTree(d, '');
  const names = tree.map((n) => n.name);
  assert.ok(names.includes('artisan'));
  assert.ok(names.includes('.env.example'));
  assert.ok(!names.includes('node_modules'));
  assert.ok(!names.includes('.git'));
  const withHidden = fileTree(d, '', { showHidden: true }).map((n) => n.name);
  assert.ok(withHidden.includes('node_modules'));
});
