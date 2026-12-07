#!/usr/bin/env node
'use strict';
// Create/reset admin: node bin/setup-admin.js [--user admin] [--pass secret]
// Without --pass a random password is generated and printed.
const crypto = require('crypto');
const { load } = require('../src/config');
const { createAdmin } = require('../src/auth');

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const cfg = load();
const username = arg('user', 'admin');
let password = arg('pass', '');
if (!password) {
  password = crypto.randomBytes(9).toString('base64url');
}
createAdmin(cfg.dataDir, username, password);
console.log('✅ Admin account created');
console.log(`   Username: ${username}`);
console.log(`   Password: ${password}`);
console.log('   (shown only now — write it down)');
