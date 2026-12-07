'use strict';
const fs = require('fs');
const path = require('path');

const HIDDEN_DIRS = new Set(['node_modules', '.git', 'vendor', '.next', '.cache', 'storage/framework/cache']);

/**
 * Detect project type:
 *   laravel | php | next | node | unknown
 */
function detectRuntime(root) {
  const has = (p) => fs.existsSync(path.join(root, p));
  const readJson = (p) => {
    try { return JSON.parse(fs.readFileSync(path.join(root, p), 'utf8')); } catch (_) { return null; }
  };

  const pkg = readJson('package.json');
  const composer = readJson('composer.json');

  if (has('artisan') && composer) return { runtime: 'laravel', pkg, composer };
  if (composer || has('index.php')) return { runtime: 'php', pkg, composer };

  if (pkg) {
    const deps = Object.assign({}, pkg.dependencies, pkg.devDependencies);
    if (deps.next || (pkg.scripts && /next\s+start/.test(pkg.scripts.start || ''))) {
      return { runtime: 'next', pkg, composer };
    }
    if (pkg.scripts && (pkg.scripts.start || pkg.scripts.dev)) {
      return { runtime: 'node', pkg, composer };
    }
  }
  return { runtime: 'unknown', pkg, composer };
}

function hasMigrations(root) {
  const dir = path.join(root, 'database', 'migrations');
  try {
    return fs.readdirSync(dir).some((f) => f.endsWith('.php'));
  } catch (_) { return false; }
}

/** File tree (for the editor) */
function fileTree(root, rel = '', { showHidden = false, depth = 0, maxDepth = 8 } = {}) {
  const abs = path.join(root, rel);
  let entries;
  try { entries = fs.readdirSync(abs, { withFileTypes: true }); }
  catch (_) { return []; }

  const SHOW_ALWAYS = new Set(['.env', '.env.example', '.gitignore', '.htaccess', '.editorconfig']);
  const out = [];
  for (const e of entries.sort((a, b) => {
    if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
    return a.name.localeCompare(b.name);
  })) {
    if (!showHidden && e.name.startsWith('.') && !SHOW_ALWAYS.has(e.name)) continue;
    if (!showHidden && HIDDEN_DIRS.has(e.name)) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      out.push({
        name: e.name, path: r, type: 'dir',
        children: depth < maxDepth ? fileTree(root, r, { showHidden, depth: depth + 1, maxDepth }) : [],
      });
    } else {
      let size = 0;
      try { size = fs.statSync(path.join(root, r)).size; } catch (_) { /* ignore */ }
      out.push({ name: e.name, path: r, type: 'file', size });
    }
  }
  return out;
}

module.exports = { detectRuntime, hasMigrations, fileTree, HIDDEN_DIRS };
