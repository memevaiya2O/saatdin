# ☀️ SaatDin — ৭ দিনের টেম্পোরারি হোস্টিং প্যানেল

> **সাত দিন** চলে, তারপর নিজে থেকেই মুছে যায়।
> Cloudflare Tunnel-এর মতো পাবলিক অ্যাক্সেস — ডোমেইনের সাবডোমেইনে যে কেউ ভিজিট করতে পারবে।

SaatDin একটা ওপেন-সোর্স (MIT) সেলফ-হোস্টেড প্যানেল যেটা তোমার VPS-এ বসে যেকোনো Laravel / PHP / Node.js / Next.js প্রজেক্ট **সাত দিনের জন্য** পাবলিকলি চালু করে দেয় — আর মেয়াদ শেষ হলে ফাইল, ডেটাবেজ আর প্রসেস সব **হার্ড-ডিলিট** করে ফেলে।

---

## ✨ ফিচার

| ফিচার | বিবরণ |
|---|---|
| 🕳️ **টানেল-স্টাইল অ্যাক্সেস** | প্রতিটি সাইট পায় `http://slug.example.com` — কোনো পোর্ট খুলতে হয় না |
| ⏳ **৭ দিন অটো-এক্সপায়ার** | ক্রন প্রতি ১৫ মিনিট চেক করে; মেয়াদ শেষ = ফাইল + ডেটাবেজ + প্রসেস সব মুছে যায় |
| ✏️ **ব্রাউজারে কোড এডিটর** | ফাইল ট্রি, টেক্সট এডিটর (Ctrl+S), নতুন ফাইল, ডিলিট — লগইন ছাড়াই (চাইলে বন্ধ করা যায়) |
| 🛠️ **রান ও কন্ট্রোল** | রিস্টার্ট / স্টপ / স্টার্ট / বিল্ড / কমান্ড রান — যেকোনো কমান্ড চালানো যায় |
| 🗄️ **ডেটাবেজ অটো-প্রোভিশন** | MySQL, PostgreSQL বা SQLite — সাইট তৈরির সময়ই আলাদা DB + ইউজার বানায় |
| 📜 **লগ** | ডিপ্লয় লগ, রানটাইম লগ, nginx অ্যাক্সেস লগ — সব প্যানেল থেকে |
| 🔐 **অ্যাডমিন প্যানেল** | শুধু তুমি সাইট তৈরি/মুছবেন; ভিজিটর পারবে এডিট + রান (publicEdit) |
| 🧰 **সোর্স** | জিপ আপলোড অথবা গিট URL (branch সহ) |

## 🏗️ কীভাবে কাজ করে

```
 ব্রাউজার  ──►  nginx :80
                  │
                  ├─ Host: panel.example.com ──► প্যানেল (Node.js :3400)
                  │                              ├─ ফাইল এডিটর / টুলস / লগ
                  │                              ├─ ডিপ্লয় ইঞ্জিন (composer/npm/git)
                  │                              └─ ক্রন প্রাইমার (মেয়াদ শেষ → ডিলিট)
                  │
                  └─ Host: myapp.example.com ─┬─ PHP/Laravel → php-fpm পুল (saatdin.sock)
                                              └─ Node/Next  → pm2 প্রসেস (127.0.0.1:81xx)
```

- **PHP/Laravel**: nginx → শেয়ারড php-fpm পুল (`/run/php/saatdin.sock`)
- **Node/Next**: pm2 প্রসেস → nginx reverse-proxy (৮১xx পোর্ট, ইন্টারনাল)
- **DB**: প্রতিটি সাইটের আলাদা ডেটাবেজ (`sd_*`), ডিলিটের সময় `DROP`

## 📦 রিকোয়ারমেন্ট

- VPS: Ubuntu 22.04/24.04 বা Debian 12/13 (২ vCPU / ৪GB RAM আদর্শ; ১GB দিয়েও চলবে সংখ্যা কম রাখলে)
- একটা ডোমেইন যেটার A + wildcard (`*`) রেকর্ড তোমার VPS IP-তে পয়েন্ট করা
- রুট অ্যাক্সেস

## 🚀 দ্রুত ইনস্টল

```bash
git clone https://github.com/তোমার-ইউজারনেম/saatdin.git
cd saatdin
sudo bash install.sh --domain example.com
```

ইনস্টলার যা করে:
nginx + PHP 8.x (Laravel-এর সব এক্সটেনশন) + Node.js 20 + Composer + pm2 + MariaDB + PostgreSQL ইনস্টল → `saatdin` ইউজার → প্যানেল systemd সার্ভিস → ক্রন (প্রতি ১৫ মিনিট মেয়াদ চেক) → অ্যাডমিন পাসওয়ার্ড তৈরি (টার্মিনালে প্রিন্ট হবে)।

**DNS সেটআপ** (ডোমেইন রেজিস্ট্রারে):

```
@        A     → VPS_IP
panel    A     → VPS_IP
*.example.com   A     → VPS_IP      ← সাইটগুলোর জন্য আবশ্যক
```

DNS propagate হলে প্যানেল: `http://panel.example.com` (তার আগেও `http://VPS_IP/` দিয়ে চলবে)।

## 📖 ব্যবহার

1. প্যানেলে লগইন করো → **＋ নতুন সাইট**
2. স্লাগ দাও (যেমন `my-app` → `my-app.example.com`), জিপ আপলোড বা গিট URL, ডেটাবেজ বাছো
3. অটো-ডিটেক্ট: `artisan`+`composer.json` → **Laravel**, `next` → **Next.js**, `package.json` → **Node**, `index.php` → **PHP**
4. ডিপ্লয় শেষ হলে সাইট লাইভ — ম্যানেজ পেজে **ফাইল / টুলস / লগ / তথ্য** ট্যাব
5. ⏳ কাউন্টডাউন দেখাবে কত দিন বাকি; অ্যাডমিন **＋৭ দিন** বাড়াতে পারবেন
6. মেয়াদ শেষ → পরের ক্রন চক্রেই সব মুছে যাবে (অথবা ড্যাশবোর্ড থেকে **এখনই মুছুন**)

### সাপোর্টেড স্ট্যাক

| রানটাইম | ইনস্টল | রান | ডেটাবেজ |
|---|---|---|---|
| Laravel 10/11/12 | `composer install` | nginx + php-fpm | MySQL/MariaDB, PostgreSQL, SQLite |
| সাধারণ PHP | `composer install` (থাকলে) | nginx + php-fpm | — |
| Node.js | `npm install` | pm2 (`npm start`) | `.env`-এ `DATABASE_URL` |
| Next.js | `npm install` + `npm run build` | pm2 (`next start`) | ঐক্যবদ্ধ |

## ⚠️ নিরাপত্তা সতর্কতা (পড়ুন!)

- **`publicEdit: true` মানে**: সাইটের লিংক যার কাছে যাবে সে কোড এডিট, ফাইল ডিলিট এবং **যেকোনো কমান্ড** চালাতে পারবে (প্যানেল ইউজার হিসেবে)। এটা তুমি ইচ্ছাকৃতভাবে চেয়েছ — "কোনো রেস্ট্রিকশন নেই"। সেন্সিটিভ কাজের সাইটে `config.json` → `"publicEdit": false` করে দিয়ে রিস্টার্ট করো।
- প্যানেল লগইন ছাড়া ড্যাশবোর্ড/ডিলিট কাজ করে না (সেশন কুকি + CSRF/Origin চেক)।
- সাইটগুলো **HTTP-তে** চলে (DNS-01 চ্যালেঞ্জ দিয়ে wildcard HTTPS যোগ করা যায় — [docs/SETUP.md](docs/SETUP.md) দেখো)।
- ৪GB RAM VPS-এ একসাথে অনেক Next.js বিল্ড চালালে RAM শেষ হতে পারে — সাইট সংখ্যা সামলে চালাও।

## ⚙️ কনফিগ (`config.json`)

```jsonc
{
  "baseDomain": "example.com",       // মূল ডোমেইন
  "panelHost": "panel.example.com",  // প্যানেল হোস্ট
  "sitePattern": "{slug}.{base}",    // "{slug}.{admin}.{base}" ও চলবে
  "expiryDays": 7,                   // মেয়াদ
  "portRange": [8100, 8999],         // ইন্টারনাল পোর্ট
  "publicEdit": true,                // সবার জন্য এডিট/রান
  "sitesDir": "/var/saatdin/sites",
  "nginxDir": "/var/saatdin/nginx",
  "phpFpmUnit": "php8.3-fpm",
  "db": { "mysql": {...}, "postgres": {...} }
}
```

পরিবর্তনের পর: `sudo systemctl restart saatdin-panel`

## 🛠️ ডেভ ও টেস্ট

```bash
node --test test/          # ২১টি ইউনিট + e2e টেস্ট
SAATDIN_DRY_RUN=1 node server.js   # সাইড-ইফেক্ট ছাড়া লোকাল ট্রাই
```

`dryRun` মোডে git/unzip/ফাইল-লেখা হয়, কিন্তু composer/npm/pm2/mysql/nginx-রিলোড চলে না — টেস্টের জন্য।

## 🗑আনইনস্টল

```bash
sudo systemctl disable --now saatdin-panel
sudo rm -f /etc/systemd/system/saatdin-panel.service /etc/cron.d/saatdin \
           /etc/nginx/sites-enabled/saatdin-panel /etc/nginx/conf.d/zz-saatdin.conf \
           /etc/sudoers.d/saatdin
sudo rm -rf /var/saatdin
sudo systemctl reload nginx
```

## 📄 লাইসেন্স

[MIT](LICENSE) — খোলা উৎস, যে কেউ ব্যবহার ও পরিবর্তন করতে পারবে।

## 📚 আরও

- বিস্তারিত সেটআপ, HTTPS, ট্রাবলশুটিং: [docs/SETUP.md](docs/SETUP.md)
