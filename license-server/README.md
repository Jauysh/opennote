# OpenNote License Server (Cloudflare Workers + D1 + Telegram Admin Bot)

Zero-cost (`$0/month` on Cloudflare Free Tier) licensing backend for **OpenNote**:
- **Weekly anonymous board seat counter** (`POST /api/heartbeat`, rolling 45-day active window, 30-day offline grace on smartboards, Lifetime & `offlineOnly` keys never phone home).
- **Private Telegram Admin Bot** (`POST /telegram/<secret>`) to `/issue`, `/stats`, `/metrics`, `/leads`, `/revoke`, `/unrevoke`, and `/extend` signed `ON1.` keys right from your phone.
- **Direct Landing Lead Intake (`POST /api/lead`)** with honeypot spam guard storing school/OEM inquiries in D1 and sending instant Telegram notifications with a ready-to-copy `/issue` command.
- **Daily Renewal & Upsell Cron (`0 7 * * *`)** alerting Telegram 30 days & 7 days before license expiry and whenever a school exceeds its board limit (deduplicated via `alert_log`).
- **Zero-Cookie Landing Analytics (`POST /api/event`)** storing daily aggregated `pageview`, `download_exe`, `download_msi`, and `pricing_click` counts in D1 (no cookies, no IP storage).
- **24/7 Automated Payment Webhooks** for **Polar.sh** (`POST /webhook/polar`, recommended MoR), **Paddle** (`POST /webhook/paddle`), and **LemonSqueezy** (`POST /webhook/lemonsqueezy`) with automatic email delivery via **Resend** and instant Telegram key backup.

---

## 5-Minute Deployment Checklist

### 1. Create the D1 SQLite Database
```bash
cd license-server
npx wrangler login
npx wrangler d1 create opennote-licenses
```
Copy the returned `database_id` into a gitignored `license-server/wrangler.local.toml` (copied from `wrangler.toml`, uncommenting `[[d1_databases]]`), then apply the schema:
```bash
npx wrangler d1 execute opennote-licenses --remote --file=./schema.sql -c wrangler.local.toml
```

### 2. Upload Encrypted Secrets (Never Commit These!)
```bash
# 1. Your existing ECDSA P-256 private signing key
npx wrangler secret put LICENSE_PRIVATE_PEM -c wrangler.local.toml < ~/.config/opennote-licensing/private.pem

# 2. Telegram Admin Bot (create bot via @BotFather, get your numeric chat ID via @userinfobot)
npx wrangler secret put TELEGRAM_BOT_TOKEN -c wrangler.local.toml
npx wrangler secret put TELEGRAM_ADMIN_CHAT_ID -c wrangler.local.toml
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET -c wrangler.local.toml   # any random hex secret (no colons)

# 3. Optional: Automatic Email Delivery (https://resend.com — 3,000 emails/mo free)
npx wrangler secret put RESEND_API_KEY -c wrangler.local.toml
npx wrangler secret put RESEND_FROM_EMAIL -c wrangler.local.toml        # e.g. OpenNote Licensing <licensing@yourdomain.com>

# 4. Optional: Automated Payment Webhooks (Polar.sh recommended)
npx wrangler secret put POLAR_WEBHOOK_SECRET -c wrangler.local.toml
npx wrangler secret put PADDLE_WEBHOOK_SECRET -c wrangler.local.toml
npx wrangler secret put LEMONSQUEEZY_WEBHOOK_SECRET -c wrangler.local.toml

# 5. Optional: Server-Side Meta Conversions API (Lead & Purchase deduplication for Instagram/Facebook Ads)
npx wrangler secret put META_PIXEL_ID -c wrangler.local.toml
npx wrangler secret put META_CAPI_ACCESS_TOKEN -c wrangler.local.toml
```

### 3. Deploy Worker
```bash
npx wrangler deploy -c wrangler.local.toml
```
Note the live URL, e.g. `https://opennote-license-server.<your-subdomain>.workers.dev`.

### 4. Connect Telegram Bot Webhook
```bash
curl "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook?url=https://<WORKER_URL>/telegram/<TELEGRAM_WEBHOOK_SECRET>&secret_token=<TELEGRAM_WEBHOOK_SECRET>"
```
Test by messaging your bot `/help` or `/issue "Test School" school 50 2027-12-31`.

### 5. Connect Future OpenNote Releases (GitHub Repository Variable)
In GitHub → **Settings → Secrets and variables → Actions → Variables → New repository variable**:
- **Name:** `VITE_LICENSE_SERVER_URL`
- **Value:** `https://opennote-license-server.<your-subdomain>.workers.dev`

Every future `vX.Y.Z` Windows build will automatically include your server URL without exposing it in public source code.
