'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { renderNginx, renderEnv } = require('../src/templates');

const baseSite = {
  id: 'abc123', slug: 'myapp', host: 'myapp.example.com',
  appDir: '/var/saatdin/sites/abc123', port: 8123, runtime: 'laravel',
  docRoot: '/var/saatdin/sites/abc123',
};

test('nginx for laravel points at public/', () => {
  const c = renderNginx(baseSite, {});
  assert.match(c, /server_name myapp\.example\.com;/);
  assert.match(c, /root \/var\/saatdin\/sites\/abc123\/public;/);
  assert.match(c, /fastcgi_pass unix:\/run\/php\/saatdin\.sock;/);
  assert.match(c, /try_files \$uri \$uri\/ \/index\.php\?\$query_string;/);
});

test('nginx for next proxies to port', () => {
  const c = renderNginx(Object.assign({}, baseSite, { runtime: 'next' }), {});
  assert.match(c, /proxy_pass http:\/\/127\.0\.0\.1:8123;/);
  assert.match(c, /proxy_set_header Upgrade/);
});

test('renderEnv merges existing env', () => {
  const site = Object.assign({}, baseSite, {
    envExisting: 'APP_NAME=Foo\nAPP_KEY=\nDB_CONNECTION=mysql\nDB_DATABASE=old\n',
  });
  const db = { engine: 'mysql', database: 'sd_x', username: 'u', password: 'p', host: '127.0.0.1', port: 3306 };
  const out = renderEnv(site, db);
  assert.match(out, /APP_URL=http:\/\/myapp\.example\.com/);
  assert.match(out, /DB_DATABASE=sd_x/);
  assert.match(out, /DB_USERNAME=u/);
  assert.match(out, /APP_NAME=Foo/);
  assert.match(out, /DB_CONNECTION=mysql/);
});

test('renderEnv sqlite', () => {
  const site = Object.assign({}, baseSite, { envExisting: '' });
  const out = renderEnv(site, { engine: 'sqlite', file: '/x/db.sqlite' });
  assert.match(out, /DB_CONNECTION=sqlite/);
  assert.match(out, /DB_DATABASE=\/x\/db\.sqlite/);
});
