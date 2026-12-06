'use strict';
const { run } = require('./exec');
const { randomPassword } = require('./util');

/**
 * প্রতি সাইটের জন্য আলাদা ডেটাবেজ (MySQL/PostgreSQL) বা SQLite ফাইল।
 */
async function provisionDatabase(cfg, site, engine, log = () => {}) {
  if (!engine || engine === 'none') return null;

  const dbUser = `sd_${site.id}`;
  const dbPass = randomPassword(18);
  const dbName = `sd_${site.id}`;
  const dry = cfg.dryRun;

  if (engine === 'sqlite') {
    const file = `${site.appDir}/database/database.sqlite`;
    if (!dry) {
      const fs = require('fs');
      const path = require('path');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (!fs.existsSync(file)) fs.writeFileSync(file, '');
    }
    log(`SQLite ফাইল প্রস্তুত: ${file}`);
    return { engine: 'sqlite', file, database: file, username: '', password: '' };
  }

  if (engine === 'mysql') {
    const c = cfg.db.mysql;
    const q = (sql) => run('mysql', [
      `-h${c.host}`, `-P${c.port || 3306}`, `-u${c.user}`,
      ...(c.password ? [`-p${c.password}`] : []),
      '-e', sql,
    ], { dryRun: dry, onLine: log, allowedToFail: true });

    await q(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`);
    await q(`CREATE USER IF NOT EXISTS '${dbUser}'@'localhost' IDENTIFIED BY '${dbPass}';`);
    await q(`ALTER USER '${dbUser}'@'localhost' IDENTIFIED BY '${dbPass}';`);
    await q(`GRANT ALL PRIVILEGES ON \`${dbName}\`.* TO '${dbUser}'@'localhost';`);
    await q('FLUSH PRIVILEGES;');
    log(`MySQL ডেটাবেজ তৈরি: ${dbName}`);
    return {
      engine: 'mysql', database: dbName, username: dbUser, password: dbPass,
      host: '127.0.0.1', port: 3306,
    };
  }

  if (engine === 'postgres') {
    const c = cfg.db.postgres;
    const env = { PGPASSWORD: c.password };
    const psql = (sql) => run('psql', [
      '-h', c.host, '-p', String(c.port || 5432), '-U', c.user,
      '-d', 'postgres', '-v', 'ON_ERROR_STOP=0', '-c', sql,
    ], { dryRun: dry, env, onLine: log, allowedToFail: true });

    await psql(`CREATE USER "${dbUser}" WITH PASSWORD '${dbPass}';`);
    await psql(`CREATE DATABASE "${dbName}" OWNER "${dbUser}";`);
    log(`PostgreSQL ডেটাবেজ তৈরি: ${dbName}`);
    return {
      engine: 'postgres', database: dbName, username: dbUser, password: dbPass,
      host: '127.0.0.1', port: 5432,
    };
  }

  throw new Error(`অজানা ডেটাবেজ ইঞ্জিন: ${engine}`);
}

async function dropDatabase(cfg, dbInfo, log = () => {}) {
  if (!dbInfo || !dbInfo.engine || dbInfo.engine === 'sqlite') {
    if (dbInfo && dbInfo.engine === 'sqlite' && dbInfo.file) {
      try { require('fs').unlinkSync(dbInfo.file); } catch (_) { /* ignore */ }
    }
    return;
  }
  const dry = cfg.dryRun;
  if (dbInfo.engine === 'mysql') {
    const c = cfg.db.mysql;
    await run('mysql', [
      `-h${c.host}`, `-P${c.port || 3306}`, `-u${c.user}`,
      ...(c.password ? [`-p${c.password}`] : []),
      '-e', `DROP DATABASE IF EXISTS \`${dbInfo.database}\`; DROP USER IF EXISTS '${dbInfo.username}'@'localhost';`,
    ], { dryRun: dry, onLine: log, allowedToFail: true });
  } else if (dbInfo.engine === 'postgres') {
    const c = cfg.db.postgres;
    await run('psql', [
      '-h', c.host, '-p', String(c.port || 5432), '-U', c.user, '-d', 'postgres',
      '-v', 'ON_ERROR_STOP=0',
      '-c', `DROP DATABASE IF EXISTS "${dbInfo.database}";`,
      '-c', `DROP USER IF EXISTS "${dbInfo.username}";`,
    ], { dryRun: dry, env: { PGPASSWORD: c.password }, onLine: log, allowedToFail: true });
  }
}

module.exports = { provisionDatabase, dropDatabase };
