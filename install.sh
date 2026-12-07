#!/usr/bin/env bash
# ============================================================
# SaatDin — VPS provisioning script
# Supports: Ubuntu 22.04/24.04, Debian 12/13
# Run:    sudo bash install.sh --domain example.com
# Optional: --panel-host panel.example.com  --expiry 7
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
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done

if [[ $EUID -ne 0 ]]; then
  echo "❌ Must run as root:  sudo bash install.sh --domain yourdomain.com"
  exit 1
fi

if [[ -z "$DOMAIN" ]]; then
  read -rp "Your domain (e.g. example.com): " DOMAIN
  [[ -z "$DOMAIN" ]] && { echo "❌ A domain is required"; exit 1; }
fi
if [[ -z "$PANEL_HOST" ]]; then PANEL_HOST="panel.$DOMAIN"; fi

REPO_DIR="$(cd "$(dirname "$0")" && pwd)"
INSTALL_DIR="/var/saatdin"
PANEL_DIR="$INSTALL_DIR/panel"
PHP_VER="$(php -r 'echo PHP_MAJOR_VERSION.".".PHP_MINOR_VERSION;' 2>/dev/null || true)"

echo "=============================================="
echo " ☀️  Installing SaatDin"
echo "   Domain : $DOMAIN"
echo "   Panel  : http://$PANEL_HOST  (port $PANEL_PORT)"
echo "   Expiry : $EXPIRY days"
echo "=============================================="

export DEBIAN_FRONTEND=noninteractive

# ---------- 1) packages ----------
echo "▶ Installing packages (nginx, php, node, mariadb, postgresql...)"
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

# Node.js ≥18 (install NodeSource 20.x if missing/old)
NODE_OK=0
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -v | sed 's/^v//' | cut -d. -f1)"
  [[ "$NODE_MAJOR" -ge 18 ]] && NODE_OK=1
fi
if [[ $NODE_OK -eq 0 ]]; then
  echo "▶ Installing Node.js 20.x..."
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash - >/dev/null 2>&1
  apt-get install -y -qq nodejs 2>&1 | tail -2
fi
echo "   Node: $(node -v)  npm: $(npm -v)"

echo "▶ Installing pm2..."
npm i -g pm2 >/dev/null 2>&1 || true

# ---------- 2) user & directories ----------
echo "▶ Creating saatdin user and directories"
id -u saatdin >/dev/null 2>&1 || useradd -m -d "$INSTALL_DIR" -s /bin/bash saatdin
usermod -aG www-data saatdin || true
mkdir -p "$PANEL_DIR" "$INSTALL_DIR/sites" "$INSTALL_DIR/logs"
chown -R saatdin:saatdin "$INSTALL_DIR"
# setgid: new files inherit group www-data (so nginx/php can read+write)
chown saatdin:www-data "$INSTALL_DIR/sites"
chmod 2775 "$INSTALL_DIR/sites"

# ---------- 3) copy panel ----------
echo "▶ Copying panel files → $PANEL_DIR"
rsync -a --delete \
  --exclude 'data/' --exclude 'config.json' --exclude 'node_modules/' \
  --exclude '.git/' --exclude '*.log' \
  "$REPO_DIR/" "$PANEL_DIR/"

# ---------- 4) config ----------
if [[ ! -f "$PANEL_DIR/config.json" ]]; then
  echo "▶ Creating config.json"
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

# ---------- 5) database admins ----------
echo "▶ Setting up MariaDB"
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
echo "   ✅ MariaDB admin created"

echo "▶ Setting up PostgreSQL"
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
echo "   ✅ PostgreSQL admin created"

# ---------- 6) PHP-FPM pool (for the sites) ----------
echo "▶ PHP-FPM pool 'saatdin'"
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
echo "   ✅ $PHP_FPM_UNIT restarted"

# ---------- 6b) writable config dir for nginx ----------
echo "▶ nginx include: /var/saatdin/nginx"
mkdir -p /var/saatdin/nginx
chown saatdin:saatdin /var/saatdin/nginx
chmod 755 /var/saatdin/nginx
if [[ ! -f /etc/nginx/conf.d/zz-saatdin.conf ]]; then
  echo 'include /var/saatdin/nginx/*.conf;' > /etc/nginx/conf.d/zz-saatdin.conf
fi

# ---------- 7) sudoers (nginx reload) ----------
echo "▶ Configuring sudoers"
cat > /etc/sudoers.d/saatdin <<SUDO
saatdin ALL=(root) NOPASSWD: /usr/sbin/nginx -t, /usr/sbin/nginx -s reload, /usr/bin/systemctl reload ${PHP_FPM_UNIT}, /usr/sbin/service ${PHP_FPM_UNIT} reload
SUDO
chmod 440 /etc/sudoers.d/saatdin
visudo -cf /etc/sudoers.d/saatdin >/dev/null

# ---------- 8) nginx panel vhost ----------
echo "▶ nginx panel vhost"
# remove old default site
rm -f /etc/nginx/sites-enabled/default 2>/dev/null || true
rm -f /etc/nginx/sites-enabled/000-default 2>/dev/null || true
cat > /etc/nginx/sites-available/saatdin-panel <<NGINX
# SaatDin panel — all unknown hosts land here; sites are matched by server_name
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

# ---------- 9) admin account ----------
echo "▶ Admin account"
ADMIN_OUT=""
if [[ ! -f "$PANEL_DIR/data/admin.json" ]]; then
  ADMIN_OUT="$(cd "$PANEL_DIR" && node bin/setup-admin.js --user admin)"
  echo "$ADMIN_OUT"
else
  echo "   (already exists — skipped)"
fi

# ---------- 9b) fix ownership BEFORE the service starts ----------
# setup-admin runs as root; if data/ stays root-owned the panel (user saatdin)
# cannot write data/secret → crash-loop → systemd start-limit → dead panel → CF 502.
mkdir -p "$PANEL_DIR/data/logs" "$PANEL_DIR/data/tmp"
chown -R saatdin:saatdin "$PANEL_DIR"
chmod 750 "$PANEL_DIR/data"

# ---------- 10) systemd: panel ----------
echo "▶ systemd service saatdin-panel"
cat > /etc/systemd/system/saatdin-panel.service <<UNIT
[Unit]
Description=SaatDin control panel
After=network.target mariadb.service postgresql.service
# never give up restarting (avoid "start request repeated too quickly")
StartLimitIntervalSec=0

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
systemctl reset-failed saatdin-panel >/dev/null 2>&1 || true
systemctl enable --now saatdin-panel >/dev/null 2>&1 || systemctl restart saatdin-panel
sleep 1
if systemctl is-active --quiet saatdin-panel; then
  echo "   ✅ saatdin-panel is active"
else
  echo "   ⚠️  saatdin-panel not active yet — run: sudo bash bin/doctor.sh"
  journalctl -u saatdin-panel -n 15 --no-pager 2>/dev/null | sed 's/^/      /' || true
fi

# ---------- 11) pm2 startup (site processes) ----------
echo "▶ pm2 startup"
sudo -u saatdin env HOME=/var/saatdin PATH="$PATH" pm2 startup systemd -u saatdin --hp /var/saatdin >/dev/null 2>&1 || true
sudo -u saatdin env HOME=/var/saatdin pm2 save >/dev/null 2>&1 || true

# ---------- 12) cron: delete on expiry ----------
echo "▶ cron (expiry check every 15 minutes)"
cat > /etc/cron.d/saatdin <<CRON
SHELL=/bin/sh
PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin
*/15 * * * * saatdin /usr/bin/node ${PANEL_DIR}/bin/prune.js >> ${INSTALL_DIR}/logs/prune.log 2>&1
CRON
chmod 644 /etc/cron.d/saatdin

# ---------- 13) file permissions ----------
chown -R saatdin:saatdin "$INSTALL_DIR"
chown saatdin:www-data "$INSTALL_DIR/sites"
chmod 2775 "$INSTALL_DIR/sites"
find "$INSTALL_DIR" -type d -exec chmod u+rwx,g+rws,o+rx {} \; 2>/dev/null || true
find "$INSTALL_DIR" -type f -exec chmod u+rw,g+r {} \; 2>/dev/null || true

# ---------- 14) firewall ----------
if command -v ufw >/dev/null 2>&1; then
  ufw allow OpenSSH >/dev/null 2>&1 || true
  ufw allow 80/tcp >/dev/null 2>&1 || true
  ufw allow 443/tcp >/dev/null 2>&1 || true
  if ufw status 2>/dev/null | grep -q "Status: active"; then
    echo "   ufw already active — new rules added"
  else
    echo "   ⚠️  ufw is off. Enable it yourself if you want (careful not to lock out SSH):"
    echo "      ufw allow 22/tcp && ufw enable"
  fi
fi

# ---------- 15) summary ----------
IP="$(curl -s4 ifconfig.me 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || true)"
IP="${IP:-VPS_IP}"
echo ""
echo "=============================================="
echo " ✅  SaatDin install complete!"
echo "----------------------------------------------"
echo " 🌐 Panel    : http://${PANEL_HOST}"
echo "    (until DNS is set): http://${IP}/"
if [[ -n "$ADMIN_OUT" ]]; then
  echo "$ADMIN_OUT" | sed 's/^/    /'
fi
echo "----------------------------------------------"
echo " 📌 Next steps:"
echo " 1) Add A records in DNS:"
echo "      @        A  → ${IP}"
echo "      panel    A  → ${IP}"
echo "      *.${DOMAIN}  A  → ${IP}   (wildcard for the sites)"
echo " 2) Log in to the panel and deploy a site"
echo " 3) Each site lives ${EXPIRY} days — then auto-deletes"
echo "----------------------------------------------"
echo " 📄 Logs: journalctl -u saatdin-panel -f"
echo "        tail -f ${INSTALL_DIR}/logs/prune.log"
echo "=============================================="
