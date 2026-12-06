#!/usr/bin/env node
'use strict';
// অ্যাডমিন তৈরি/রিসেট: node bin/setup-admin.js [--user admin] [--pass secret]
// --pass না দিলে র‍্যান্ডম পাসওয়ার্ড তৈরি হয় ও প্রিন্ট হয়।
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
console.log('✅ অ্যাডমিন তৈরি হয়েছে');
console.log(`   ইউজারনেম: ${username}`);
console.log(`   পাসওয়ার্ড: ${password}`);
console.log('   (শুধু এখনই দেখা যাবে — নামিয়ে রাখুন)');
