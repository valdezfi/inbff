# inBFF — Shopify Affiliate Program Platform

A full-stack app: store owner connects Shopify → creates an
affiliate program → affiliates join and get a unique referral link →
customers click and get redirected to the real Shopify store → Shopify fires
an `orders/paid` webhook → we verify it with HMAC, calculate the commission →
pay it out via Stripe Connect.

---

## Running locally (no Shopify or Stripe needed)

```bash
npm install
npm run dev
```

Open http://localhost:3000. The app falls back to a local JSON file at
`data/db.json` — no database needed for dev.

There is no pre-seeded demo account. Sign up at `/signup` — choose **brand**
to connect a Shopify store and create an affiliate program, or **creator**
to browse the marketplace and join one.

---

## Deploying to a Linux server

### Option A — Docker (recommended)

```bash
# 1. Clone the repo
git clone https://github.com/valdezfi/inbff.git
cd inbff

# 2. Create your env file
cp .env.example .env.local
nano .env.local   # fill in AUTH_SECRET and any optional services

# 3. Build and start
docker compose up -d --build

# App is now running on port 3000
```

### Option B — Direct Node.js (PM2)

```bash
# 1. Install Node 20+
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# 2. Clone & install
git clone https://github.com/valdezfi/inbff.git
cd inbff
cp .env.example .env.local
nano .env.local

# 3. Make startup script executable and run
chmod +x scripts/start.sh
./scripts/start.sh          # builds + starts production server

# Optional: keep it running with PM2
npm install -g pm2
pm2 start "npm start" --name inbff
pm2 save
pm2 startup
```

### Option C — Bash script (dev mode)

```bash
chmod +x scripts/start.sh
./scripts/start.sh dev     # starts next dev
```

---

## Environment variables

Copy `.env.example` to `.env.local` and fill in values:

| Variable | Required | Purpose |
|---|---|---|
| `AUTH_SECRET` | **Always** | Secret for signing JWT session tokens. Run `openssl rand -hex 32`. |
| `MYSQL_URL` | Production | MySQL 8+ connection string (`mysql://user:pass@host:3306/db`). If unset, uses `data/db.json`. |
| `MYSQL_SSL` | Production | Set to `false` to disable TLS (needed for local Docker MySQL). Defaults to enabled. |
| `NEXT_PUBLIC_APP_URL` | Shopify OAuth | Canonical public URL, e.g. `https://inbff.com`. |
| `SHOPIFY_API_KEY` | Shopify OAuth | Public Shopify app client ID. |
| `SHOPIFY_API_SECRET` | Shopify OAuth | Server-only Shopify client secret, also used to verify webhooks. |
| `SHOPIFY_WEBHOOK_SECRET` | Legacy only | Temporary fallback while migrating an existing deployment; native Shopify webhooks use `SHOPIFY_API_SECRET`. |
| `STRIPE_SECRET_KEY` | Payouts | Stripe platform secret key for Connect transfers. |
| `MAILGUN_API_KEY` | Email | Mailgun private API key. If unset, emails are logged to stdout. |
| `MAILGUN_DOMAIN` | Email | Your verified Mailgun sending domain. |
| `MAILGUN_FROM` | Email | From address shown to recipients. |
| `GEMINI_API_KEY` | Creator sourcing | Plans creator searches and qualifies public profiles. |
| `YOUTUBE_API_KEY` | YouTube sourcing | Finds channels and reads recent video performance. |
| `TAVILY_API_KEY` | Instagram/TikTok sourcing | Finds public creator profile URLs. |
| `HUNTER_API_KEY` | Optional enrichment | Looks for a business contact on an explicitly sourced creator website. |
| `INNGEST_EVENT_KEY` | Creator automation | Sends background search and invite events. |
| `INNGEST_SIGNING_KEY` | Creator automation | Verifies the Inngest function endpoint. |

---

## Setting up MySQL

### Creator automation on an existing database

The creator automation adds six tables and leaves the existing affiliate
tables intact. Apply the additive migration before using **Find creators**:

```bash
node scripts/migrate-sourcing.mjs
```

Set `MYSQL_URL` and the provider keys above on the InBFF deployment. Configure
the Inngest endpoint at `/api/inngest` and set `NEXT_PUBLIC_APP_URL` to the
public HTTPS origin. Set `MAILGUN_API_KEY`, `MAILGUN_DOMAIN`, and `MAILGUN_FROM`
to send selected creators an invitation. Invitations are never recorded as
sent when Mailgun is unconfigured.

From a brand program page, open **Find creators**, enter target audience
countries, languages, niches, and platforms, and start a search. The shortlist
uses saved profiles first and adds public provider results when needed. Review
the profile and evidence, then choose **Invite creator**. Only a public business
contact can be used for the invitation; the address is withheld from the brand
UI. The creator receives a program link and an opt-out link. Audience country
breakdowns require analytics shared by the creator and are not inferred from
public search results.

Run `schema/schema.sql` against a fresh database once to create all tables
(docker-compose does this automatically via `docker-entrypoint-initdb.d`):

```bash
mysql --host=<host> --user=<user> -p <database> < schema/schema.sql
```

Table creation uses `IF NOT EXISTS` and is safe to re-run, but the index
statements are not (MySQL has no `CREATE INDEX IF NOT EXISTS`) — only run
this against an empty database.

---

## Native Shopify production checklist

1. Configure the public Shopify app with application URL `https://inbff.com`
   and allowed redirect URL `https://inbff.com/api/shopify/callback`.
   Do not use Unified's host for this native integration.
2. Set `NEXT_PUBLIC_APP_URL=https://inbff.com`, `SHOPIFY_API_KEY`, and
   `SHOPIFY_API_SECRET` in the deployment environment. Current catalog/order
   functionality requests `read_products,read_orders`.
3. Sign in as a brand and connect the store from **Connect Shopify**. Reconnect
   existing stores after this update to register the `orders/paid` subscription.
   Legacy Unified tokens cannot be used with Shopify's Admin API.
4. Deploy `extensions/referly-attribution` with Shopify CLI as this app's theme
   extension. In each connected store, activate **Affiliate attribution** in
   **Online Store → Themes → Customize → App embeds**. This is what writes a
   referral code into Shopify's cart before checkout.
5. Place a paid test order through a generated referral link and confirm the
   `orders/paid` webhook reaches `/api/webhooks/orders`. The endpoint accepts
   only Shopify HMAC signatures made with `SHOPIFY_API_SECRET`.

The app uses the supported Shopify Admin GraphQL API for product sync and
webhook subscriptions. Accelerated checkout can bypass cart attributes; the
webhook also falls back to the order landing URL. Selected products are matched
using Shopify product IDs; commissions use line prices less allocated discounts,
excluding shipping. Currency must match the program; no conversion is performed.

Stripe transfers use a per-commission idempotency key across creator, single,
and bulk payout routes. Creators cannot mark themselves paid when Stripe is
unconfigured; brands can record externally completed payments manually.
Provider integration and end-to-end purchase/refund tests are still required
before treating the platform as production-ready. Refund reversal, brand funding
accounting, and the remaining PRD extensions are not certified by unit tests.

---

## Project structure

```
app/
  page.tsx                        Landing page
  signup/, login/                 Auth pages
  dashboard/                      Creator dashboard (auth-guarded)
    connect-shopify/              Shopify OAuth initiation
    programs/, programs/[id]/     Program management
    payouts/                      Payout management
  affiliate/                      Affiliate dashboard (auth-guarded)
    dashboard/, programs/
    earnings/, payouts/
  marketplace/                    Public program marketplace
  join/[programId]/               Legacy public affiliate join page
  r/[code]/                       Referral link redirect + click tracking
  store/[shopDomain]/             Dev-only test storefront
  api/                            All API routes
lib/
  db.ts       MySQL (when MYSQL_URL set) or JSON file fallback
  types.ts    TypeScript interfaces
  auth.ts     JWT sessions + bcrypt
  email.ts    Mailgun email sending
  shopify.ts  Shopify API helpers
schema/
  schema.sql  Production MySQL schema
scripts/
  start.sh    Linux startup script
Dockerfile    Docker image for Linux deployment
docker-compose.yml
```
