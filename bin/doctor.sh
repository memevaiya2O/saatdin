#!/usr/bin/env bash
# ============================================================
# SaatDin doctor — health check / diagnose (fix hints included)
# Run on the VPS:   sudo bash bin/doctor.sh
# Exit code = number of FAILED checks
# ============================================================
set -u

PASS=0; FAIL=0; WARN=0
G="\033[32m"; R="\033[31m"; Y="\033[33m"; B="\033[36m"; N="\033[0m"

ok()   { PASS=$((PASS+1)); printf "  ${G}✓ PASS${N}  %s\n" "$1"; }
bad()  { FAIL=$((FAIL+1)); printf "  ${R}✗ FAIL${N}  %s\n" "$1"; [ -n "${2:-}" ] && printf "         ${Y}fix:${N} %s\n" "$2"; }
warn() { WARN=$((WARN+1)); printf "  ${Y}! WARN${N}  %s\n" "$1"; [ -n "${2:-}" ] && printf "         ${Y}note:${N} %s\n" "$2"; }
head2() { printf "\n${B}▸ %s${N}\n" "$1"; }

# standard layout (override with SAATDIN_PANEL_DIR if needed)
PANEL_DIR="${SAATDIN_PANEL_DIR:-/var/saatdin/panel}"
CONFIG="$PANEL_DIR/config.json"
[ -f "$CONFIG" ] || CONFIG="${SAATDIN_CONFIG:-}"

echo "=============================================="
echo " ☀️  SaatDin doctor"
echo "=============================================="

# ---------- config ----------
head2 "Config"
if [ -f "$CONFIG" ] && node -e "JSON.parse(require('fs').readFileSync('$CONFIG','utf8'))" 2>/dev/null; then
  ok "config.json exists and is valid JSON ($CONFIG)"
  PORT="$(node -e "const c=require('$CONFIG');console.log((c.listen&&c.listen.port)||3400)")"
  SITE_DIR="$(node -e "const c=require('$CONFIG');console.log(c.sitesDir||'/var/saatdin/sites')")"
  NGINX_DIR="$(node -e "const c=require('$CONFIG');console.log(c.nginxDir||'/var/saatdin/nginx')")"
else
  bad "config.json missing or broken" "cd /var/saatdin/panel && sudo bash install.sh --domain yourdomain.com"
  PORT=3400; SITE_DIR="/var/saatdin/sites"; NGINX_DIR="/var/saatdin/nginx"
fi

# ---------- admin ----------
head2 "Admin account"
if [ -f "$PANEL_DIR/data/admin.json" ]; then
  ok "admin.json exists"
else
  bad "no admin account" "cd $PANEL_DIR && sudo -u saatdin node bin/setup-admin.js --user admin"
fi

# ---------- permissions (the classic 502 cause) ----------
head2 "Permissions"
OWNER="$(stat -c %U "$PANEL_DIR/data" 2>/dev/null || echo '?')"
if [ "$OWNER" = "saatdin" ]; then
  ok "data/ is owned by saatdin"
else
  bad "data/ owned by '$OWNER' (panel cannot write → crash loop)" \
      "sudo chown -R saatdin:saatdin /var/saatdin && sudo systemctl reset-failed saatdin-panel && sudo systemctl restart saatdin-panel"
fi
if sudo -u saatdin touch "$PANEL_DIR/data/.doctor-write-test" 2>/dev/null; then
  ok "saatdin user can write data/"
  rm -f "$PANEL_DIR/data/.doctor-write-test"
else
  bad "saatdin cannot write data/" "sudo chown -R saatdin:saatdin /var/saatdin"
fi

# ---------- panel service ----------
head2 "Panel service (saatdin-panel)"
if systemctl is-active --quiet saatdin-panel; then
  ok "saatdin-panel is active"
else
  bad "saatdin-panel is NOT active" \
      "sudo systemctl reset-failed saatdin-panel; sudo systemctl restart saatdin-panel; journalctl -u saatdin-panel -n 30"
fi
if systemctl is-failed --quiet saatdin-panel 2>/dev/null; then
  bad "saatdin-panel is in failed state (start-limit?)" \
      "sudo systemctl reset-failed saatdin-panel && sudo systemctl restart saatdin-panel"
fi
if journalctl -u saatdin-panel -n 50 --no-pager 2>/dev/null | grep -q "EACCES"; then
  bad "panel log shows EACCES (permission problem)" "sudo chown -R saatdin:saatdin /var/saatdin && sudo systemctl restart saatdin-panel"
fi

# ---------- panel HTTP ----------
head2 "Panel HTTP (127.0.0.1:${PORT})"
CODE="$(curl -s -o /dev/null -w '%{http_code}' -m 5 "http://127.0.0.1:${PORT}/login" 2>/dev/null || echo 000)"
if [ "$CODE" = "200" ] || [ "$CODE" = "302" ]; then
  ok "panel answers on port $PORT (HTTP $CODE)"
else
  bad "panel not answering on port $PORT (HTTP $CODE)" \
      "journalctl -u saatdin-panel -n 30; ss -lntp | grep ${PORT}"
fi

# ---------- nginx ----------
head2 "nginx"
if command -v nginx >/dev/null 2>&1; then
  if sudo nginx -t 2>/dev/null; then ok "nginx config test passes"; else
    bad "nginx -t failed" "sudo nginx -t  # shows the error; fix the listed file"
  fi
  if systemctl is-active --quiet nginx; then ok "nginx is active"; else
    bad "nginx is NOT active" "sudo systemctl start nginx"
  fi
  HCODE="$(curl -s -o /dev/null -w '%{http_code}' -m 5 -H 'Host: doctor.local' http://127.0.0.1/ 2>/dev/null || echo 000)"
  if [ "$HCODE" = "200" ] || [ "$HCODE" = "302" ] || [ "$HCODE" = "401" ]; then
    ok "nginx default_server responds (HTTP $HCODE) → panel reachable via :80"
  else
    bad "nginx not serving the panel on :80 (HTTP $HCODE)" \
        "ls $NGINX_DIR; sudo nginx -t; sudo systemctl reload nginx"
  fi
  if [ -f /etc/nginx/conf.d/zz-saatdin.conf ]; then
    ok "nginx include for $NGINX_DIR present"
  else
    bad "missing /etc/nginx/conf.d/zz-saatdin.conf" \
        "echo 'include $NGINX_DIR/*.conf;' | sudo tee /etc/nginx/conf.d/zz-saatdin.conf && sudo nginx -t && sudo systemctl reload nginx"
  fi
  NCONFS=$(ls "$NGINX_DIR"/saatdin-*.conf 2>/dev/null | wc -l)
  ok "$NCONFS site vhost(s) in $NGINX_DIR"
else
  bad "nginx not installed" "sudo bash install.sh --domain yourdomain.com"
fi

# ---------- sites ----------
head2 "Sites"
if [ -d "$SITE_DIR" ]; then
  NSITES=$(ls -1 "$SITE_DIR" 2>/dev/null | wc -l)
  ok "$NSITES site dir(s) in $SITE_DIR"
else
  warn "sites dir missing (no sites yet?)" "mkdir -p $SITE_DIR"
fi

# ---------- cron (expiry) ----------
head2 "Expiry cron"
if [ -f /etc/cron.d/saatdin ]; then
  ok "/etc/cron.d/saatdin present"
  if systemctl is-active --quiet cron 2>/dev/null || systemctl is-active --quiet crond 2>/dev/null; then
    ok "cron daemon active"
  else
    warn "cron daemon not active" "sudo systemctl start cron"
  fi
else
  bad "expiry cron missing" "re-run sudo bash install.sh (it recreates /etc/cron.d/saatdin)"
fi

# ---------- sudoers ----------
head2 "sudoers"
if [ -f /etc/sudoers.d/saatdin ] && sudo visudo -cf /etc/sudoers.d/saatdin >/dev/null 2>&1; then
  ok "sudoers.d/saatdin valid (nginx reload allowed)"
else
  bad "sudoers.d/saatdin missing/invalid (nginx reload will ask password)" "re-run sudo bash install.sh"
fi

# ---------- php-fpm ----------
head2 "php-fpm"
PHP_UNIT="$(node -e "try{const c=require('$CONFIG');console.log(c.phpFpmUnit||'php8.3-fpm')}catch(e){console.log('php8.3-fpm')}" 2>/dev/null)"
if [ -S /run/php/saatdin.sock ]; then
  ok "pool socket /run/php/saatdin.sock exists"
elif [ -S /run/php/php-fpm.sock ]; then
  ok "pool socket /run/php/php-fpm.sock exists"
else
  if systemctl list-units --type=service --all 2>/dev/null | grep -q "$PHP_UNIT"; then
    if systemctl is-active --quiet "$PHP_UNIT"; then
      bad "php-fpm running but saatdin.sock missing" "cat /etc/php/*/fpm/pool.d/saatdin.conf; sudo systemctl restart $PHP_UNIT"
    else
      bad "$PHP_UNIT not active" "sudo systemctl restart $PHP_UNIT"
    fi
  else
    warn "php-fpm unit not found (only needed for PHP/Laravel sites)" "sudo apt install php-fpm"
  fi
fi

# ---------- pm2 (node sites) ----------
head2 "pm2 (Node/Next sites)"
if sudo -u saatdin env HOME=/var/saatdin pm2 ping >/dev/null 2>&1; then
  ok "pm2 daemon responds (saatdin user)"
else
  warn "pm2 daemon not running (needed only if you have Node sites)" \
       "sudo -u saatdin env HOME=/var/saatdin pm2 startup systemd -u saatdin --hp /var/saatdin"
fi

# ---------- disk / memory ----------
head2 "Resources"
DISK_PCT="$(df -h /var 2>/dev/null | awk 'NR==2{gsub("%","",$5);print $5}')"
if [ -n "${DISK_PCT:-}" ]; then
  if [ "$DISK_PCT" -lt 90 ]; then ok "/var disk usage ${DISK_PCT}%"; else
    bad "/var disk usage ${DISK_PCT}%" "free space: prune old sites / logs"
  fi
fi
MEM_AVAIL="$(awk '/MemAvailable/{printf "%.0f", $2/1024}' /proc/meminfo 2>/dev/null || echo '')"
if [ -n "$MEM_AVAIL" ]; then
  if [ "$MEM_AVAIL" -gt 300 ]; then ok "memory available ${MEM_AVAIL}MB"; else
    warn "only ${MEM_AVAIL}MB RAM available" "close other services; avoid many simultaneous Next.js builds"
  fi
fi

# ---------- summary ----------
echo ""
echo "=============================================="
printf " ${G}PASS${N}=%s  ${R}FAIL${N}=%s  ${Y}WARN${N}=%s\n" "$PASS" "$FAIL" "$WARN"
if [ "$FAIL" -eq 0 ]; then
  echo " ✅ Everything looks good."
  echo " If the public URL still shows 502: the problem is in Cloudflare →"
  echo " check the DNS record IP / tunnel service URL points here."
else
  echo " ❌ Fix the FAIL items above (each has a fix line), then re-run:"
  echo "    sudo bash bin/doctor.sh"
fi
echo "=============================================="
exit "$FAIL"
