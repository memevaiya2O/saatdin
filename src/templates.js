'use strict';

/** nginx / .env টেমপ্লেট রেন্ডার */

function nginxPhp(site, cfg) {
  const root = site.runtime === 'laravel' ? `${site.appDir}/public` : site.docRoot;
  return `# saatdin:${site.id} (php)
server {
    listen 80;
    listen [::]:80;
    server_name ${site.host};

    root ${root};
    index index.php index.html;

    client_max_body_size 64m;

    location / {
        try_files $uri $uri/ /index.php?$query_string;
    }

    location ~ \\.php$ {
        include snippets/fastcgi-php.conf;
        fastcgi_pass unix:/run/php/saatdin.sock;
        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
        fastcgi_read_timeout 300s;
    }

    location ~ /\\.(?!well-known).* { deny all; }

    access_log /var/log/nginx/saatdin-${site.id}.access.log;
    error_log  /var/log/nginx/saatdin-${site.id}.error.log;
}
`;
}

function nginxProxy(site) {
  return `# saatdin:${site.id} (proxy -> 127.0.0.1:${site.port})
server {
    listen 80;
    listen [::]:80;
    server_name ${site.host};

    client_max_body_size 64m;

    location / {
        proxy_pass http://127.0.0.1:${site.port};
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }

    access_log /var/log/nginx/saatdin-${site.id}.access.log;
    error_log  /var/log/nginx/saatdin-${site.id}.error.log;
}
`;
}

function renderNginx(site, cfg) {
  return site.runtime === 'php' || site.runtime === 'laravel'
    ? nginxPhp(site, cfg)
    : nginxProxy(site);
}

/** Laravel/PHP .env — আগে থেকে থাকলে মার্জ, না থাকলে নতুন */
function renderEnv(site, dbInfo) {
  const existing = site.envExisting || '';
  const lines = existing.split('\n');
  const map = new Map();
  let order = [];
  for (const ln of lines) {
    const m = ln.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/);
    if (m) { map.set(m[1], m[2]); order.push(m[1]); }
    else order.push(null); // comment/blank preserve
  }

  const set = (k, v) => {
    if (map.has(k)) map.set(k, v);
    else { map.set(k, v); order.push(k); }
  };

  set('APP_URL', `http://${site.host}`);
  if (site.runtime === 'laravel') set('APP_KEY', '');
  if (dbInfo && dbInfo.engine && dbInfo.engine !== 'sqlite') {
    const isPg = dbInfo.engine === 'postgres';
    set('DB_CONNECTION', isPg ? 'pgsql' : 'mysql');
    set('DB_HOST', dbInfo.host || '127.0.0.1');
    set('DB_PORT', String(dbInfo.port || (isPg ? 5432 : 3306)));
    set('DB_DATABASE', dbInfo.database);
    set('DB_USERNAME', dbInfo.username);
    set('DB_PASSWORD', dbInfo.password);
    if (isPg) set('DB_SCHEMA', 'public');
  } else if (dbInfo && dbInfo.engine === 'sqlite') {
    set('DB_CONNECTION', 'sqlite');
    set('DB_DATABASE', dbInfo.file);
  }

  const out = [];
  const seen = new Set();
  for (const k of order) {
    if (k === null) { out.push(''); continue; } // আসল লাইন মুছে দিচ্ছি না — comment আলাদা হ্যান্ডল
    seen.add(k);
    out.push(`${k}=${map.get(k)}`);
  }
  // comment/blank lines ফিরিয়ে আনা (সহজভাবে: existing comments রাখা)
  const comments = lines.filter((l) => l.trim() === '' || l.trim().startsWith('#'));
  const body = out.filter((l) => l !== '').join('\n');
  return [...comments, body, ''].join('\n');
}

module.exports = { renderNginx, renderEnv, nginxPhp, nginxProxy };
