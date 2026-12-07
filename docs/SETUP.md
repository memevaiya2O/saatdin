# 📚 SaatDin — detailed setup guide

## 1. Before you install

### Domain & DNS

For the domain on your VPS (e.g. `example.com`), create these records at your registrar:

| Type | Name | Value |
|---|---|---|
| A | `@` | VPS IP |
| A | `panel` | VPS IP |
| A | `*` (wildcard) | VPS IP |

- The `*` record makes any site (`my-app.example.com`, `demo.example.com`) work — **required**.
- Using Cloudflare? DNS → Records → Add → `A`, Name `*`, IPv4 = VPS IP, **Proxy off** (DNS only) — with the proxy on, websockets and non-standard ports may break.

### VPS

```bash
git clone https://github.com/user/saatdin.git && cd saatdin
sudo bash install.sh --domain example.com
```

Optional flags:

```bash
sudo bash install.sh --domain example.com --panel-host dash.example.com --expiry 7 --port 3400
```

At the end the installer prints a summary — including the **admin password**.
Copy it now (it cannot be recovered later).

## 2. What the installer creates

| Thing | Location |
|---|---|
| Panel code + data | `/var/saatdin/panel/` |
| Site files | `/var/saatdin/sites/<id>/` |
| nginx configs (written by the panel) | `/var/saatdin/nginx/saatdin-*.conf` |
| Deploy logs | `/var/saatdin/panel/data/logs/` |
| php-fpm pool (one shared pool for all sites) | `/etc/php/<ver>/fpm/pool.d/saatdin.conf` → `/run/php/saatdin.sock` |
| systemd service | `saatdin-panel.service` |
| Expiry cron (every 15 min) | `/etc/cron.d/saatdin` |
| sudoers (nginx reload permission) | `/etc/sudoers.d/saatdin` |
| Database admins | MariaDB/PostgreSQL: `saatdin_admin` (password in config.json) |

User: **`saatdin`** — the panel, site files and pm2 processes all run as this user.
nginx/php-fpm read as `www-data` (setgid permissions).

## 3. First deploy

1. `http://panel.example.com` (or `http://VPS_IP/`) → log in
2. **＋ New site** → slug → source → database → deploy
3. The deploy log streams live; when done you are redirected to the site page

### What is detected from the source

| Files present | Runtime |
|---|---|
| `artisan` + `composer.json` | Laravel |
| `composer.json` or `index.php` | PHP |
| `package.json` + `next` | Next.js |
| `package.json` + `scripts.start` | Node.js |

Keep `vendor/` and `node_modules/` **out** of the zip — they are installed on the server (smaller upload, correct architecture).

### What happens automatically for Laravel

```
composer install --no-dev
.env created (APP_URL, DB credentials injected)
php artisan key:generate --force
php artisan migrate --force      (if migrations exist)
php artisan storage:link
chmod -R ug+rw storage bootstrap/cache
```

If something fails, use **Tools → command box** to run things manually:
`php artisan migrate:status`, etc.

### For Node/Next deploys

```
npm install
npm run build        (Next.js — if it fails, fix the code in the editor and press 🏗 Build again)
pm2 start → PORT=81xx, HOSTNAME=0.0.0.0
```

## 4. Site management

Four tabs on a site page:

- **✏️ Files / Editor** — tree on the left, editor on the right. `Ctrl+S` saves. `＋ File` creates a file. `node_modules`, `.git`, `vendor` are hidden by default.
- **🛠 Tools & Run** — restart/stop/start/build/install/migrate buttons + a free command runner (cwd = site root)
- **📜 Logs** — deploy / runtime / nginx access
- **ℹ️ Info** — URL, port, DB password, expiry; admins also get **＋7 days** and **🗑 Delete**

### Who can do what

| Action | Admin | Anyone with the link (`publicEdit: true`) |
|---|---|---|
| Create / delete / extend site | ✅ | ❌ |
| Edit / save / delete files | ✅ | ✅ |
| Run commands / restart / build | ✅ | ✅ |
| View logs | ✅ | ✅ |

Set `"publicEdit": false` and every site page requires login.

## 5. HTTPS (optional)

Simple certificate for everything at once:

```bash
sudo apt install certbot python3-certbot-nginx
sudo certbot --nginx -d panel.example.com -d '*.example.com'
```

Wildcards need a DNS-01 challenge (registrar API token). With Cloudflare:

```bash
sudo apt install python3-certbot-dns-cloudflare
# create cloudflare.ini, then:
sudo certbot certonly --dns-cloudflare \
  -d example.com -d '*.example.com' \
  --dns-cloudflare-credentials ~/.secrets/cloudflare.ini
```

After you have the cert, add 443 + ssl to the nginx vhosts (planned to become automatic in a future update).

## 6. Troubleshooting

**First run the doctor — it diagnoses everything and prints fix commands:**

```bash
sudo bash bin/doctor.sh
```

Public URL shows **502 / "This app isn't responding"**? That means Cloudflare cannot reach the VPS backend. Run the doctor; the usual culprits, in order:

```bash
# 1) panel dead because data/ is root-owned (crash loop) → fix ownership
sudo chown -R saatdin:saatdin /var/saatdin
sudo systemctl reset-failed saatdin-panel
sudo systemctl restart saatdin-panel

# 2) nginx down
sudo systemctl status nginx; sudo nginx -t; sudo systemctl start nginx

# 3) you use a Cloudflare Tunnel → service must point at a live port
systemctl status cloudflared
curl -I http://127.0.0.1:3400     # panel
curl -I http://127.0.0.1/         # nginx (via default_server)
```

| Problem | Fix |
|---|---|
| Site not opening (404) | `curl -H "Host: slug.example.com" http://VPS_IP/` — any response? `ls /var/saatdin/nginx/` — config there? `sudo nginx -t` |
| Site 502 (Node) | `pm2 logs sd-<id>`; `pm2 list`; check the port with `ss -lntp \| grep 81` |
| Laravel 500 | check the site's `storage/logs/laravel.log`; run `php artisan route:list` from Tools |
| composer/npm not found | `sudo -u saatdin which composer npm` — add `Environment=PATH` to the systemd unit |
| `sudo nginx -t` asks for a password | check `/etc/sudoers.d/saatdin`, validate with `visudo -cf` |
| Sites not deleted | `tail -f /var/saatdin/logs/prune.log` — is cron running? `grep saatdin /var/log/syslog` |
| Out of RAM | `pm2 list` → `pm2 delete` unneeded processes; lower `pm.max_children` in php-fpm |
| Panel down | `journalctl -u saatdin-panel -n 50` |

## 7. Backup & upgrade

```bash
# backup (all sites + panel data)
sudo tar czf /root/saatdin-backup.tgz /var/saatdin

# upgrade (new code, keep data/config)
sudo rsync -a --delete --exclude data/ --exclude config.json \
  ./ /var/saatdin/panel/
sudo systemctl restart saatdin-panel
```

Database backups: add `mysqldump --all-databases` / `pg_dumpall` to a cron.

## 8. Planned roadmap

- [ ] Automatic wildcard HTTPS
- [ ] Hidden-file toggle in the file tree (show/hide `.env`)
- [ ] Per-site resource limits (CPU/RAM cgroups)
- [ ] Site template library / cloning
- [ ] Social/review layer (if ever needed)
