# 📚 SaatDin — বিস্তারিত সেটআপ গাইড

## ১. ইনস্টলের আগে

### ডোমেইন ও DNS

তোমার VPS-এ যে ডোমেইন আছে (যেমন `example.com`), রেজিস্ট্রারে এই রেকর্রগুলো দাও:

| টাইপ | নাম | ভ্যালু |
|---|---|---|
| A | `@` | VPS-এর IP |
| A | `panel` | VPS-এর IP |
| A | `*` (wildcard) | VPS-এর IP |

- `*` রেকর্ড দিলে যেকোনো সাইট (`my-app.example.com`, `demo.example.com`) কাজ করবে — **এটা আবশ্যক**।
- Cloudflare ব্যবহার করলে: DNS → Records → Add → `A`, Name `*`, IPv4 = VPS IP, **Proxy off** (কমডি প্রকাশিত) রাখো — proxy চালু রাখলে ওয়েবসকেট/সব পোর্ট কাজ করবে না।

### VPS তৈরি

```bash
# রিপো ক্লোন
git clone https://github.com/user/saatdin.git && cd saatdin
sudo bash install.sh --domain example.com
```

ঐচ্ছিক ফ্ল্যাগ:

```bash
sudo bash install.sh --domain example.com --panel-host dash.example.com --expiry 7 --port 3400
```

ইনস্টলার শেষে সামারি প্রিন্ট হবে — তাতে **অ্যাডমিন পাসওয়ার্ড** থাকবে। সেটা এখনই কপি করে রাখো (পরে পাওয়া যাবে না)।

## ২. ইনস্টল যা তৈরি করে

| জিনিস | লোকেশন |
|---|---|
| প্যানেল কোড + ডেটা | `/var/saatdin/panel/` |
| সাইটের ফাইল | `/var/saatdin/sites/<id>/` |
| nginx কনফিগ (প্যানেল লেখে) | `/var/saatdin/nginx/saatdin-*.conf` |
| ডিপ্লয় লগ | `/var/saatdin/panel/data/logs/` |
| php-fpm পুল (সব সাইটের জন্য এক) | `/etc/php/<ver>/fpm/pool.d/saatdin.conf` → `/run/php/saatdin.sock` |
| systemd সার্ভিস | `saatdin-panel.service` |
| মেয়াদ চেক ক্রন (১৫ মিনিট) | `/etc/cron.d/saatdin` |
| sudoers (nginx রিলোড অনুমতি) | `/etc/sudoers.d/saatdin` |
| ডাটাবেজ অ্যাডমিন | MariaDB/PostgreSQL: `saatdin_admin` (পাস config.json-এ) |

ইউজার: **`saatdin`** — প্যানেল, সাইটের ফাইল, pm2 প্রসেস সব এই ইউজারে চলে। nginx/php-fpm `www-data` হিসেবে পড়ে (সেটগিড পারমিশন দিয়ে)।

## ৩. প্রথম ডিপ্লয়

1. `http://panel.example.com` (বা `http://VPS_IP/`) → লগইন
2. **＋ নতুন সাইট** → স্লাগ → সোর্স → ডেটাবেজ → ডিপ্লয়
3. ডিপ্লয় লগ লাইভ দেখা যাবে; শেষ হলে সাইট পেজে রিডাইরেক্ট হবে

### সোর্স থেকে কী চেনা হয়

| ফাইল থাকলে | রানটাইম |
|---|---|
| `artisan` + `composer.json` | Laravel |
| `composer.json` বা `index.php` | PHP |
| `package.json` + `next` | Next.js |
| `package.json` + `scripts.start` | Node.js |

`vendor/` বা `node_modules/` জিপে না রাখাই ভালো — সার্ভারেই ইনস্টল হয় (আরও ছোট আপলোড, সঠিক আর্কিটেকচার)।

### Laravel ডিপ্লয়ে যা অটো-হয়

```
composer install --no-dev
.env তৈরি (APP_URL, DB ক্রেডেনশিয়াল বসানো)
php artisan key:generate --force
php artisan migrate --force      (মাইগ্রেশন থাকলে)
php artisan storage:link
chmod -R ug+rw storage bootstrap/cache
```

সমস্যা হলে **টুলস → কমান্ড** বক্সে নিজে চালান: `php artisan migrate:status` ইত্যাদি।

### Node/Next ডিপ্লয়ে

```
npm install
npm run build        (Next.js — ব্যর্থ হলে এডিটরে কোড ঠিক করে টুলস থেকে আবার 🏗 বিল্ড)
pm2 start → PORT=81xx, HOSTNAME=0.0.0.0
```

## ৪. সাইট ম্যানেজমেন্ট

সাইট পেজের চার ট্যাব:

- **✏️ ফাইল / এডিটর** — বাঁ পাশে ট্রি, ডানে এডিটর। `Ctrl+S` সেভ। `＋ ফাইল` নতুন ফাইল বানায়। `node_modules`, `.git`, `vendor` ডিফল্টে লুকানো (স্ট্যাটাস বারে নয় — পরের আপডেটে টগল)।
- **🛠 টুলস** — রিস্টার্ট/স্টপ/স্টার্ট/বিল্ড/ইনস্টল/মাইগ্রেট বোতাম + ফ্রি কমান্ড রানার (cwd = সাইটের রুট)
- **📜 লগ** — ডিপ্লয় / রানটাইম / nginx অ্যাক্সেস
- **ℹ️ তথ্য** — URL, পোর্ট, DB পাসওয়ার্ড, মেয়াদ; অ্যাডমিনের জন্য **＋৭ দিন** ও **🗑 ডিলিট**

### কে কী করতে পারে

| কাজ | অ্যাডমিন | লিংক-পাওয়া যে কেউ (`publicEdit: true`) |
|---|---|---|
| সাইট তৈরি / ডিলিট / মেয়াদ বাড়ানো | ✅ | ❌ |
| ফাইল এডিট / সেভ / ডিলিট | ✅ | ✅ |
| কমান্ড রান / রিস্টার্ট / বিল্ড | ✅ | ✅ |
| লগ দেখা | ✅ | ✅ |

`publicEdit: false` করলে সব সাইট-পেজ লগইন ছাড়া খুলবে না।

## ৫. HTTPS (ঐচ্ছিক)

সিম্পল ক্লাস্টার-সার্টিফিকেট দিয়ে (সব সাইট একসাথে):

```bash
sudo apt install certbot python3-certbot-nginx
sudo certbot --nginx -d panel.example.com -d '*.example.com'
```

Wildcard-এর জন্য DNS-01 চ্যালেঞ্জ লাগে (রেজিস্ট্রারের API টোকেন) — Cloudflare:

```bash
sudo apt install python3-certbot-dns-cloudflare
# cloudflare.ini বানাও, তারপর:
sudo certbot certonly --dns-cloudflare \
  -d example.com -d '*.example.com' \
  --dns-cloudflare-credentials ~/.secrets/cloudflare.ini
```

সার্ট পাওয়ার পর nginx ভহোস্টগুলোতে 443 + ssl বসাতে হবে (পরের আপডেটে প্যানেল থেকেই অটো হবে)।

## ৬. ট্রাবলশুটিং

| সমস্যা | সমাধান |
|---|---|
| সাইট খুলছে না (404) | `curl -H "Host: slug.example.com" http://VPS_IP/` — কি রেসপন্স আসছে? `ls /var/saatdin/nginx/` — কনফিগ আছে? `sudo nginx -t` |
| সাইট 502 (Node) | `pm2 logs sd-<id>`; `pm2 list`; পোর্ট ঠিক আছে কিনা `ss -lntp \| grep 81` |
| Laravel 500 | সাইটের `storage/logs/laravel.log` দেখো; টুলস থেকে `php artisan route:list` চালাও |
| composer/npm পাওয়া যায় না | `sudo -u saatdin which composer npm` — PATH: systemd ইউনিটে `Environment=PATH` যোগ করো |
| `sudo nginx -t` বলে password চাইছে | `/etc/sudoers.d/saatdin` আছে কিনা দেখো, `visudo -cf` দিয়ে যাচাই |
| সাইট মুছে যায় না | `tail -f /var/saatdin/logs/prune.log` — ক্রন চলছে কিনা `grep saatdin /var/log/syslog` |
| RAM শেষ হচ্ছে | `pm2 list` → অনাবশ্যক প্রসেস `pm2 delete`; php-fpm `pm.max_children` কমাও |
| প্যানেল খুলছে না | `journalctl -u saatdin-panel -n 50` |

## ৭. ব্যাকআপ ও আপগ্রেড

```bash
# ব্যাকআপ (সব সাইট + প্যানেল ডেটা)
sudo tar czf /root/saatdin-backup.tgz /var/saatdin

# আপগ্রেড (কোড নতুন, ডেটা-কনফিগ অক্ষত)
sudo rsync -a --delete --exclude data/ --exclude config.json \
  ./ /var/saatdin/panel/
sudo systemctl restart saatdin-panel
```

ডেটাবেজ ব্যাকআপ: `mysqldump --all-databases` / `pg_dumpall` ক্রনে যোগ করা যায়।

## ৮. পরিকল্পিত রোডম্যাপ

- [ ] wildcard HTTPS অটো-বিল্ড
- [ ] ফাইল ট্রিতে hidden ফাইল টগল (`.env` দেখা/লুকানো)
- [ ] প্রতি-সাইট রিসোর্স লিমিট (CPU/RAM cgroup)
- [ ] সাইট ক্লোন/টেমপ্লেট লাইব্রেরি
- [ ] সোশ্যাল/রিভিউ লেয়ার (প্রয়োজন হলে)
