# ☀️ SaatDin — 7-day temporary hosting panel

> **Lives for seven days**, then deletes itself.
> Cloudflare-Tunnel-style public access — anyone can visit it on a subdomain of your domain.

SaatDin is a self-hosted, open-source (MIT) panel that runs on your VPS and puts any
Laravel / PHP / Node.js / Next.js project **online for 7 days** — then **hard-deletes**
the files, database and process when the deadline hits.

---

## ✨ Features

| Feature | Description |
|---|---|
| 🕳️ **Tunnel-style access** | Every site gets `http://slug.example.com` — no ports to open |
| ⏳ **7-day auto-expiry** | Cron checks every 15 min; expired = files + database + process all gone |
| ✏️ **In-browser code editor** | File tree, text editor (Ctrl+S), create/delete files — no login required (can be disabled) |
| 🛠️ **Run & control** | Restart / stop / start / build / run any command |
| 🗄️ **Auto-provisioned databases** | MySQL, PostgreSQL or SQLite — a separate DB + user is created per site |
| 📜 **Logs** | Deploy log, runtime log, nginx access log — all from the panel |
| 🔐 **Admin panel** | Only you create/delete sites; visitors can edit + run (`publicEdit`) |
| 🧰 **Sources** | ZIP upload or git URL (with branch) |
| 📁 **File manager** | Create folders, upload, rename, download, delete (incl. recursive folder delete) — in the panel |
| ⭐ **Likes & reviews** | Visitors can like a site once and post 1–5★ reviews; admins can moderate — visible on the manage page |
| 🔌 **REST API** | Full API with a Bearer token: create/edit/run/delete sites, read logs, manage reviews — see [API](#-rest-api) |

## 🏗️ How it works

```
 browser  ──►  nginx :80
                 │
                 ├─ Host: panel.example.com ──► panel (Node.js :3400)
                 │                              ├─ file editor / tools / logs
                 │                              ├─ deploy engine (composer/npm/git)
                 │                              └─ cron pruner (expiry → delete)
                 │
                 └─ Host: myapp.example.com ─┬─ PHP/Laravel → php-fpm pool (saatdin.sock)
                                             └─ Node/Next  → pm2 process (127.0.0.1:81xx)
```

- **PHP/Laravel**: nginx → shared php-fpm pool (`/run/php/saatdin.sock`)
- **Node/Next**: pm2 process → nginx reverse-proxy (internal port 81xx)
- **DB**: a separate database per site (`sd_*`), dropped on delete

## 📦 Requirements

- VPS: Ubuntu 22.04/24.04 or Debian 12/13 (2 vCPU / 4 GB RAM ideal; 1 GB also works with fewer sites)
- A domain whose A + wildcard (`*`) records point at your VPS IP
- Root access

## 🚀 Quick install

```bash
git clone https://github.com/your-username/saatdin.git
cd saatdin
sudo bash install.sh --domain example.com
```

What the installer sets up:
nginx + PHP 8.x (all Laravel extensions) + Node.js 20 + Composer + pm2 + MariaDB + PostgreSQL → `saatdin` user → panel as a systemd service → cron (expiry check every 15 min) → admin account (password printed in the terminal).

**DNS setup** (at your registrar):

```
@        A     → VPS_IP
panel    A     → VPS_IP
*.example.com   A     → VPS_IP      ← required for the sites
```

After DNS propagates the panel lives at `http://panel.example.com`
(and `http://VPS_IP/` works even before that).

## 📖 Usage

1. Log in to the panel → **＋ New site**
2. Pick a slug (e.g. `my-app` → `my-app.example.com`), upload a zip or give a git URL, choose a database
3. Auto-detect: `artisan`+`composer.json` → **Laravel**, `next` → **Next.js**, `package.json` → **Node**, `index.php` → **PHP**
4. When the deploy finishes the site is live — manage page has **Files / Tools / Logs / Info / Reviews** tabs; the Files tab has a full file-manager toolbar (upload, new folder, rename, download, delete) and the editor has line numbers
5. ⏳ A countdown shows how long is left; admins can **＋ Extend 7 days**
6. Expiry → the next cron cycle deletes everything (or hit **Delete now** in the dashboard)

### Supported stacks

| Runtime | Install | Run | Database |
|---|---|---|---|
| Laravel 10/11/12 | `composer install` | nginx + php-fpm | MySQL/MariaDB, PostgreSQL, SQLite |
| Plain PHP | `composer install` (if present) | nginx + php-fpm | — |
| Node.js | `npm install` | pm2 (`npm start`) | `DATABASE_URL` in `.env` |
| Next.js | `npm install` + `npm run build` | pm2 (`next start`) | unified |

## 🔌 REST API

Everything in the panel is available over HTTP under **`/api/v1/...`** (the unversioned `/api/...` paths work too). A docs page lives at **`/api`** inside the panel.

**Auth model**

| Kind of endpoint | Examples | Who can call |
|---|---|---|
| Open (mirrors `publicEdit`) | `GET status/tree/file/logs/reviews`, `POST file/folder/rename/upload/action/reviews` | Anyone with the site link — no login |
| Admin | `GET/POST /sites`, `DELETE /sites/:slug`, `POST extend`, `GET /api/token*` | Admin session cookie **or** `Authorization: Bearer <token>` (or `?token=`) |

The token is stored at `data/api-token` (mode 600). View/rotate it at **`/api`** in the panel, or:

```bash
# with a token (read it from data/api-token or the /api page)
export SAATDIN_TOKEN=$(cat data/api-token)

curl -H "Authorization: Bearer $SAATDIN_TOKEN" https://YOUR-PANEL/api/v1/sites   # list
curl -X POST https://YOUR-PANEL/api/v1/ping                                      # open connectivity check

# create a site
curl -X POST https://YOUR-PANEL/api/v1/sites \
  -H "Authorization: Bearer $SAATDIN_TOKEN" -H 'Content-Type: application/json' \
  -d '{"slug":"myapp","source":"git","url":"https://github.com/you/repo.git","db":"mysql"}'

# edit a file (open — same as publicEdit)
curl -X POST https://YOUR-PANEL/api/v1/sites/myapp/file \
  -H 'Content-Type: application/json' \
  -d '{"path":"README.md","content":"# hello"}'

# run a command (open — same as publicEdit)
curl -X POST https://YOUR-PANEL/api/v1/sites/myapp/action \
  -H 'Content-Type: application/json' \
  -d '{"action":"command","command":"ls -la"}'

# like / review (open)
curl -X POST https://YOUR-PANEL/api/v1/sites/myapp/reviews \
  -H 'Content-Type: application/json' \
  -d '{"action":"like","visitorId":"v1"}'
```

Endpoint summary: `GET ping`, `GET/POST sites`, `GET/DELETE sites/:slug`, `sites/:slug/(status|tree|file|logs|folder|rename|upload|download|extend|action|reviews)`. `POST file` with `{"path":"x","__delete":true,"__recursive":true}` deletes a folder tree. Rotate the token with `POST /api/token/rotate` (admin).

## ⚠️ Security notes (read this!)

- **`publicEdit: true`** means: anyone with the site link can edit files, delete files and run **any command** (as the panel user). That is exactly the "no restrictions" behavior requested. For sensitive sites set `"publicEdit": false` in `config.json` and restart.
- Dashboard actions (create/delete/extend) always require the admin login (session cookie + CSRF/origin checks).
- Sites run over **HTTP** (wildcard HTTPS via DNS-01 can be added — see [docs/SETUP.md](docs/SETUP.md)).
- On a 4 GB VPS, many simultaneous Next.js builds can exhaust RAM — keep the number of sites reasonable.

## ⚙️ Configuration (`config.json`)

```jsonc
{
  "baseDomain": "example.com",       // apex domain
  "panelHost": "panel.example.com",  // panel hostname
  "sitePattern": "{slug}.{base}",    // "{slug}.{admin}.{base}" also works
  "expiryDays": 7,                   // lifetime
  "portRange": [8100, 8999],         // internal ports
  "publicEdit": true,                // open edit/run for link holders
  "sitesDir": "/var/saatdin/sites",
  "nginxDir": "/var/saatdin/nginx",
  "phpFpmUnit": "php8.3-fpm",
  "db": { "mysql": {...}, "postgres": {...} }
}
```

After changing it: `sudo systemctl restart saatdin-panel`

### Environment variables

| Var | Effect |
|---|---|
| `PORT` | Listen on `0.0.0.0:$PORT` (set automatically by PaaS hosts like Altare) |
| `SAATDIN_BIND_HOST` | Override bind host when `PORT` is set (default `0.0.0.0`) |
| `SAATDIN_ADMIN_USER` / `SAATDIN_ADMIN_PASS` | **Fixed admin credentials** — created/updated on every boot (env wins) |
| `SAATDIN_CONFIG` | Path to config.json |
| `SAATDIN_DRY_RUN=1` | Skip composer/npm/pm2/mysql/nginx side effects |

Example — pin the login on a PaaS (Altare console → app → Variables):

```bash
SAATDIN_ADMIN_USER=admin
SAATDIN_ADMIN_PASS=your-strong-password
```

> Never commit real passwords to git — use env vars (or config.json on the
> server, which is gitignored).

## ☁️ Deploy on Altare (or any $PORT-based host)

The panel is 12-factor ready, so it runs as a plain Altare **App**:

- binds `0.0.0.0:$PORT` automatically when the platform injects `PORT`
- `GET /health` endpoint for the platform health check
- on first boot it **creates the admin account and prints the password in the deploy logs** (Logs page → copy it)
- no pm2 needed — Node sites fall back to a detached background process
- zero npm dependencies (`npm install` is instant)

```text
Altare console → Apps → New app → GitHub repository → pick this repo → Deploy
→ open https://<name>.go.altare.global → log in with admin / password from Logs
```

> **Note:** PHP/Laravel *sites* need nginx + php-fpm, which only a full machine
> provides. On Altare use a **Sandbox** (SSH, root) + `sudo bash install.sh`
> for the complete experience; an App hosts the panel itself perfectly.

## 🩺 Health check (if the panel/URL is not responding)

```bash
sudo bash bin/doctor.sh
```

Prints PASS/FAIL for every component (permissions, panel service, nginx, cron, php-fpm, pm2, disk/RAM) — each FAIL comes with the exact fix command. Typical quick fix:

```bash
sudo chown -R saatdin:saatdin /var/saatdin
sudo systemctl reset-failed saatdin-panel
sudo systemctl restart saatdin-panel
```

## 🛠 Development & tests

```bash
node --test test/          # 21 unit + e2e tests
SAATDIN_DRY_RUN=1 node server.js   # run locally without side effects
```

In `dryRun` mode git/unzip/file writes still happen, but composer/npm/pm2/mysql/nginx-reload are skipped — made for tests.

## 🗑 Uninstall

```bash
sudo systemctl disable --now saatdin-panel
sudo rm -f /etc/systemd/system/saatdin-panel.service /etc/cron.d/saatdin \
           /etc/nginx/sites-enabled/saatdin-panel /etc/nginx/conf.d/zz-saatdin.conf \
           /etc/sudoers.d/saatdin
sudo rm -rf /var/saatdin
sudo systemctl reload nginx
```

## 📄 License

[MIT](LICENSE) — open source; anyone may use and modify it.

## 📚 More

- Detailed setup, HTTPS, troubleshooting: [docs/SETUP.md](docs/SETUP.md)
