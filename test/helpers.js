'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

function mkdtemp(prefix = 'saatdin-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFiles(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  return root;
}

const LARAVEL_FILES = {
  'artisan': `#!/usr/bin/env php\n<?php // test laravel artisan\n`,
  'composer.json': JSON.stringify({
    name: 'test/laravel-app', require: { php: '>=8.2', 'laravel/framework': '^11.0' },
  }, null, 2),
  'public/index.php': `<?php\nrequire __DIR__.'/../vendor/autoload.php';\n$app = null;\n`,
  '.env.example': 'APP_NAME=Laravel\nAPP_ENV=local\nAPP_KEY=\nDB_CONNECTION=mysql\nDB_DATABASE=laravel\n',
  'routes/web.php': `<?php\nRoute::get('/', fn () => 'hi');\n`,
  'app/Http/Controllers/Controller.php': `<?php\nnamespace App\\Http\\Controllers;\nclass Controller {}\n`,
  'database/migrations/0001_01_01_000000_create_users_table.php': `<?php\n// migration\n`,
  'storage/framework/.gitkeep': '',
  'config/app.php': `<?php\nreturn ['name' => 'Laravel'];\n`,
};

const NEXT_FILES = {
  'package.json': JSON.stringify({
    name: 'next-app', version: '1.0.0',
    scripts: { dev: 'next dev', build: 'next build', start: 'next start' },
    dependencies: { next: '14.2.0', react: '18.3.0', 'react-dom': '18.3.0' },
  }, null, 2),
  'next.config.js': `/** @type {import('next').NextConfig} */\nmodule.exports = {};\n`,
  'pages/index.js': `export default function Home() { return <h1>hello</h1>; }\n`,
};

const NODE_FILES = {
  'package.json': JSON.stringify({
    name: 'node-app', version: '1.0.0',
    scripts: { start: 'node server.js' },
  }, null, 2),
  'server.js': `require('http').createServer((q,s)=>s.end('ok')).listen(process.env.PORT||3000);\n`,
};

const PHP_FILES = {
  'index.php': `<?php echo "plain php";\n`,
};

function gitInit(dir, branch = 'main') {
  const opts = { cwd: dir, stdio: 'pipe' };
  execSync('git init -q -b ' + branch, opts);
  execSync('git config user.email "t@t.local"', opts);
  execSync('git config user.name "test"', opts);
  execSync('git add -A', opts);
  execSync('git commit -qm "init"', opts);
  return dir;
}

function makeZip(srcDir, zipPath) {
  execSync(`cd ${JSON.stringify(srcDir)} && zip -rq ${JSON.stringify(zipPath)} .`, { stdio: 'pipe' });
  return zipPath;
}

function waitFor(fn, { timeout = 15000, interval = 150, message = 'timeout' } = {}) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const t = setInterval(async () => {
      try {
        const v = await fn();
        if (v) { clearInterval(t); resolve(v); }
        else if (Date.now() - start > timeout) { clearInterval(t); reject(new Error(message)); }
      } catch (e) {
        if (Date.now() - start > timeout) { clearInterval(t); reject(new Error(message + ' / ' + e.message)); }
      }
    }, interval);
  });
}

function cookieFrom(res) {
  let sc = null;
  if (typeof res.headers.getSetCookie === 'function') {
    const arr = res.headers.getSetCookie();
    sc = arr.length ? arr[0] : null;
  } else {
    sc = res.headers.get('set-cookie');
  }
  if (!sc) return null;
  return sc.split(';')[0];
}

module.exports = {
  mkdtemp, writeFiles, LARAVEL_FILES, NEXT_FILES, NODE_FILES, PHP_FILES,
  gitInit, makeZip, waitFor, cookieFrom,
};
