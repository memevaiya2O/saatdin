#!/usr/bin/env bash
# ============================================================
# SaatDin — VPS প্রোভিশনিং স্ক্রিপ্ট
# সাপোর্ট: Ubuntu 22.04/24.04, Debian 12/13
# চালান:  sudo bash install.sh --domain example.com
# ঐচ্ছিক:  --panel-host panel.example.com  --expiry 7
# ============================================================
set -euo pipefail

DOMAIN=""
PANEL_HOST=""
EXPIRY=7
PANEL_PORT=3400

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift 2 ;;
    --panel-host) PANEL_HOST="$2"; shift 2 ;;
    --expiry) EXPIRY="$2"; shift 2 ;;
    --port) PANEL_PORT="$2"; shift 2 ;;
    -h|--help) grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "অজানা অপশন: $1"; exit 1 ;;
  esac
done

if [[ $EUID -ne 0 ]]; then
  echo "❌ এটা root হিসেবে চালাতে হবে:  sudo bash install.sh --domain yourdomain.com"
  exit 1
fi

if [[ -z "$DOMAIN" ]]; then
  read -rp "আপনার ডোমেইন (যেমন example.com): " DOMAIN
  [[ -z "$DOMAIN" ]] && { echo "❌ ডোমেইন ছাড়া সম্ভব না"; exit 1; }
fi
if [[ -z "$PANEL_HOST" ]]; then PANEL_HOST="panel.$DOMAIN"; fi

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
INSTALL_DIR="/var/saatdin"
PANEL_DIR="$INSTALL_DIR/panel"
PHP_VER="$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;' 2>/dev/null || true)"

echo "=============================================="
echo " ☀️  SaatDin ইনস্টল হচ্ছে"
echo "   ডোমেইন : $DOMAIN"
echo "   প্যানেল: http://$PANEL_HOST  (port $PANEL_PORT)"
echo "   মেয়াদ  : $EXPIRY দিন"
echo "=============================================="

export DEBIAN_FRONTEND=noninteractive

# ---------- 1) প্যাকেজ ----------
echo "▶ প্যাকেজ ইনস্টল (nginx, php, node, mariadb, postgresql...)"
apt-get update -qq
apt-get install -y -qq \
  nginx git unzip curl ca-certificates ufw \
  sqlite3 mariadb-server postgresql postgresql-client rsync openssl python3 \
  php-cli php-fpm php-mbstring php-xml php-curl php-zip \
  php-mysql php-pgsql php-sqlite3 php-gd php-intl php-bcmath \
  composer cron 2>&1 | tail -3

PHP_VER="$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;')"
PHP_FPM_UNIT="php${PHP_VER}-fpm"
echo "   PHP version: $PHP_VER (fpm unit: $PHP_FPM_UNIT)"

# Node.js ≥18 (না থাকলে/পুরনো হলে NodeSource 20.x)
NODE_OK=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -v | sed 's/^v//' | cut -d. -f1)"
  [[ "$NODE_MAJOR" -ge 18 ]] && NODE_OK=1
fi
if [[ $NODE_OK -eq 0 ]]; then
  echo "▶ Node.js 20.x ইনস্টল হচ্ছে..."
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash - >/dev/null 2>&1
  apt-get install -y -qq nodejs 2>&1 | tail -2
fi
echo "   Node: $(node -v)  npm: $(npm -v)"

echo "▶ pm2 ইনস্টল হচ্ছে..."
npm i -g pm2 >/dev/null 2>&1 || true

# ---------- 2) ইউজার ও ডিরেক্টরি ----------
echo "▶ saatdin ইউজার ও ডিরেক্টরি"
id -u saatdin >/dev/null 2>&1 || useradd -m -d "$INSTALL_DIR" -s /bin/bash saatdin
usermod -aG www-data saatdin || true
mkdir -p "$PANEL_DIR" "$INSTALL_DIR/sites" "$INSTALL_DIR/logs"
chown -R saatdin:saatdin "$INSTALL_DIR"
# সেটগিড: নতুন ফাইলের গ্রুপ www-data থাকবে (nginx/php পড়তে-লিখতে পারবে)
chown saatdin:www-data "$INSTALL_DIR/sites"
chmod 2775 "$INSTALL_DIR/sites"

# ---------- 3) প্যানেল কপি ----------
echo "▶ প্যানেল ফাইল কপি হচ্ছে → $PANEL_DIR"
rsync -a --delete \
  --exclude 'data/' --exclude 'config.json' --exclude 'node_modules/' \
  --exclude '.git/' --exclude '*.log' \
  "$REPO_DIR/" "$PANEL_DIR/"

# ---------- 4) কনফিগ ----------
if [[ ! -f "$PANEL_DIR/config.json" ]]; then
  echo "▶ config.json তৈরি"
  cat > "$PANEL_DIR/config.json" <<JSON
{
  "baseDomain": "$DOMAIN",
  "panelHost": "$PANEL_HOST",
  "adminName": "admin",
  "sitePattern": "{slug}.{base}",
  "expiryDays": $EXPIRY,
  "portRange": [8100, 8999],
  "listen": { "host": "127.0.0.1", "port": $PANEL_PORT },
  "publicEdit": true,
  "sitesDir": "$INSTALL_DIR/sites",
  "nginxDir": "/var/saatdin/nginx",
  "dryRun": false,
  "phpFpmUnit": "$PHP_FPM_UNIT",
  "db": {
    "mysql": { "host": "127.0.0.1", "port": 3306, "user": "saatdin_admin", "password": "MYSQL_PASS" },
    "postgres": { "host": "127.0.0.1", "port": 5432, "user": "saatdin_admin", "password": "PG_PASS" }
  }
}
JSON
fi

# ---------- 5) ডেটাবেজ অ্যাডমিন ----------
echo "▶ MariaDB সেটআপ"
systemctl enable --now mariadb >/dev/null 2>&1 || service mariadb start
MYSQL_PASS="$(grep -o '"password": "[^"]*"' "$PANEL_DIR/config.json" | head -1 | sed 's/.*: "//;s/"//' || true)"
if [[ "$MYSQL_PASS" == "MYSQL_PASS" || -z "$MYSQL_PASS" ]]; then
  MYSQL_PASS="$(openssl rand -hex 16 2>/dev/null || head -c16 /dev/urandom | xxd -p)"
  python3 - "$PANEL_DIR/config.json" "$MYSQL_PASS" <<'PY'
import json,sys
p,w=sys.argv[1],sys.argv[2]
c=json.load(open(p)); c['db']['mysql']['password']=w
json.dump(c,open(p,'w'),indent=2,ensure_ascii=False)
PY
fi
mysql -uroot <<SQL
CREATE USER IF NOT EXISTS 'saatdin_admin'@'localhost' IDENTIFIED BY '${MYSQL_PASS}';
ALTER USER 'saatdin_admin'@'localhost' IDENTIFIED BY '${MYSQL_PASS}';
GRANT ALL PRIVILEGES ON *.* TO 'saatdin_admin'@'localhost' WITH GRANT OPTION;
FLUSH PRIVILEGES;
SQL
echo "   ✅ MariaDB অ্যাডমিন তৈরি"

echo "▶ PostgreSQL সেটআপ"
systemctl enable --now postgresql >/dev/null 2>&1 || service postgresql start
PG_PASS="$(python3 -c "import json;print(json.load(open('$PANEL_DIR/config.json'))['db']['postgres']['password'])")"
if [[ "$PG_PASS" == "PG_PASS" || -z "$PG_PASS" ]]; then
  PG_PASS="$(openssl rand -hex 16 2>/dev/null || head -c16 /dev/urandom | xxd -p)"
  python3 - "$PANEL_DIR/config.json" "$PG_PASS" <<'PY'
import json,sys
p,w=sys.argv[1],sys.argv[2]
c=json.load(open(p)); c['db']['postgres']['password']=w
json.dump(c,open(p,'w'),indent=2,ensure_ascii=False)
PY
fi
sudo -u postgres psql -v ON_ERROR_STOP=0 <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='saatdin_admin') THEN
    CREATE ROLE saatdin_admin LOGIN CREATEDB CREATEROLE PASSWORD '${PG_PASS}';
  ELSE
    ALTER ROLE saatdin_admin WITH LOGIN CREATEDB CREATEROLE PASSWORD '${PG_PASS}';
  END IF;
END \$\$;
SQL
echo "   ✅ PostgreSQL অ্যাডমিন তৈরি"

# ---------- 6) PHP-FPM পুল (সাইটগুলোর জন্য) ----------
echo "▶ PHP-FPM পুল 'saatdin'"
POOL_FILE="/etc/php/${PHP_VER}/fpm/pool.d/saatdin.conf"
if [[ ! -f "$POOL_FILE" ]]; then
  cat > "$POOL_FILE" <<'POOL'
[saatdin]
user = www-data
group = www-data
listen = /run/php/saatdin.sock
listen.owner = www-data
listen.group = www-data
listen.mode = 0660

pm = dynamic
pm.max_children = 16
pm.start_servers = 2
pm.min_spare_servers = 1
pm.max_spare_servers = 4
pm.max_requests = 500

security.limit_extensions = .php
clear_env = no
catch_workers_output = yes
decorate_workers_output = no

php_admin_value[memory_limit] = 512M
php_admin_value[upload_max_filesize] = 64M
php_admin_value[post_max_size] = 64M
php_admin_value[max_execution_time] = 300
php_admin_value[date.timezone] = Asia/Dhaka
POOL
fi
systemctl restart "$PHP_FPM_UNIT"
echo "   ✅ $PHP_FPM_UNIT রিস্টার্ট"

# ---------- 6b) nginx-তে রাইটেবল কনফিগ ডিরেক্টরি ----------
echo "▶ nginx include: /var/saatdin/nginx"
mkdir -p /var/saatdin/nginx
chown saatdin:saatdin /var/saatdin/nginx
chmod 755 /var/saatdin/nginx
if [[ ! -f /etc/nginx/conf.d/zz-saatdin.conf ]]; then
  echo 'include /var/saatdin/nginx/*.conf;' > /etc/nginx/conf.d/zz-saatdin.conf
fi

# ---------- 7) sudoers (nginx রিলোড) ----------
echo "▶ sudoers সেটআপ"
cat > /etc/sudoers.d/saatdin <<SUDO
saatdin ALL=(root) NOPASSWD: /usr/sbin/nginx -t, /usr/sbin/nginx -s reload, /usr/bin/systemctl reload ${PHP_FPM_UNIT}, /usr/sbin/service ${PHP_FPM_UNIT} reload
SUDO
chmod 440 /etc/sudoers.d/saatdin
visudo -cf /etc/sudoers.d/saatdin >/dev/null

# ---------- 8) nginx প্যানেল ভহোস্ট ----------
echo "▶ nginx প্যানেল ভহোস্ট"
# পুরনো default সরানো
rm -f /etc/nginx/sites-enabled/default 2>/dev/null || true
rm -f /etc/nginx/sites-enabled/000-default 2>/dev/null || true
cat > /etc/nginx/sites-available/saatdin-panel <<NGINX
# SaatDin panel — সব unknown host এখানে যাবে; সাইটগুলো server_name দিয়ে আলাদা হবে
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;

    client_max_body_size 200m;

    location / {
        proxy_pass http://127.0.0.1:${PANEL_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }
}
NGINX
ln -sf /etc/nginx/sites-available/saatdin-panel /etc/nginx/sites-enabled/saatdin-panel
nginx -t
systemctl reload nginx

# ---------- 9) অ্যাডমিন তৈরি ----------
echo "▶ অ্যাডমিন অ্যাকাউন্ট"
ADMIN_OUT=""
if [[ ! -f "$PANEL_DIR/data/admin.json" ]]; then
  ADMIN_OUT="$(cd "$PANEL_DIR" && node bin/setup-admin.js --user admin)"
  echo "$ADMIN_OUT"
else
  echo "   (আগে থেকেই আছে — বাদ)"
fi

# ---------- 10) systemd: প্যানেল ----------
echo "▶ systemd সার্ভিস saatdin-panel"
cat > /etc/systemd/system/saatdin-panel.service <<UNIT
[Unit]
Description=SaatDin control panel
After=network.target mariadb.service postgresql.service

[Service]
Type=simple
User=saatdin
Group=saatdin
WorkingDirectory=${PANEL_DIR}
ExecStart=/usr/bin/node ${PANEL_DIR}/server.js
Restart=always
RestartSec=3
Environment=NODE_ENV=production
Environment=HOME=/var/saatdin

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable --now saatdin-panel >/dev/null 2>&1 || systemctl restart saatdin-panel

# ---------- 11) pm2 startup (সাইট প্রসেস) ----------
echo "▶ pm2 startup"
sudo -u saatdin env HOME=/var/saatdin PATH="$PATH" pm2 startup systemd -u saatdin --hp /var/saatdin >/dev/null 2>&1 || true
sudo -u saatdin env HOME=/var/saatdin pm2 save >/dev/null 2>&1 || true

# ---------- 12) cron: মেয়াদ শেষ হলে ডিলিট ----------
echo "▶ cron (প্রতি ১৫ মিনিট মেয়াদ চেক)"
cat > /etc/cron.d/saatdin <<CRON
SHELL=/bin/sh
PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin
*/15 * * * * saatdin /usr/bin/node ${PANEL_DIR}/bin/prune.js >> ${INSTALL_DIR}/logs/prune.log 2>&1
CRON
chmod 644 /etc/cron.d/saatdin

# ---------- 13) ফাইল অনুমতি ----------
chown -R saatdin:saatdin "$INSTALL_DIR"
chown saatdin:www-data "$INSTALL_DIR/sites"
chmod 2775 "$INSTALL_DIR/sites"
find "$INSTALL_DIR" -type d -exec chmod u+rwx,g+rws,o+rx {} \; 2>/dev/null || true
find "$INSTALL_DIR" -type f -exec chmod u+rw,g+r {} \; 2>/dev/null || true

# ---------- 14) ফায়ারওয়াল ----------
if command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH >/dev/null 2>&1 || true
  ufw allow 80/tcp >/dev/null 2>&1 || true
  ufw allow 443/tcp >/dev/null 2>&1 || true
  if ufw status 2>/dev/null | grep -q "Status: active"; then
    echo "   ufw আগে থেকেই active — নতুন রুল যোগ হয়েছে"
  else
    echo "   ⚠️  ufw বন্ধ আছে। চাইলে নিজে চালু করুন (SSH লক হওয়া এড়াতে সতর্কতাসহ):"
    echo "      ufw allow 22/tcp && ufw enable"
  fi
fi

# ---------- 15) সামারি ----------
IP="$(curl -s4 ifconfig.me 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || true)"
IP="${IP:-VPS_IP}"
echo ""
echo "=============================================="
echo " ✅  SaatDin ইনস্টল সম্পন্ন!"
echo "----------------------------------------------"
echo " 🌐 প্যানেল   : http://${PANEL_HOST}"
echo "    (DNS সেট হওয়া পর্যন্ত): http://${IP}/"
if [[ -n "$ADMIN_OUT" ]]; then
  echo "$ADMIN_OUT" | sed 's/^/    /'
fi
echo "----------------------------------------------"
echo " 📌 এখন যা করবেন:"
echo " 1) DNS এ A রেকর্ড:"
echo "      @        A  → ${IP}"
echo "      panel    A  → ${IP}"
echo "      *.${DOMAIN}  A  → ${IP}   (সাইটগুলোর জন্য wildcard)"
echo " 2) প্যানেলে লগইন দিয়ে সাইট ডিপ্লয় করুন"
echo " 3) প্রতিটি সাইট চলবে ${EXPIRY} দিন — পরে অটো-ডিলিট"
echo "----------------------------------------------"
echo " 📄 লগ: journalctl -u saatdin-panel -f"
echo "        tail -f ${INSTALL_DIR}/logs/prune.log"
echo "=============================================="
