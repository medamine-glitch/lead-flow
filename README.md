# LeadFlow: a zero-cost, WhatsApp-first CRM

LeadFlow remembers the situation of every lead, tells the team **who to call and when**, and shows revenue, expenses
and ad performance. It runs entirely on free tiers:

- **Cloudflare Pages** (static PWA + Functions API, Hono)
- **Cloudflare KV** (click codes, retry queue, Google token)
- **A small Cloudflare Worker** (cron every minute)
- **Google Sheets** as the only database (service account, Sheets API v4)
- **Meta WhatsApp Cloud API** (webhook + sending)
- **Web Push** (VAPID, implemented with WebCrypto)

Installable on phones (PWA), English by default with French and Arabic (RTL) ready, light and dark mode.

---

## Contents
1. [How it works](#how-it-works)
2. [Try it locally in 1 minute (demo mode)](#try-it-locally)
3. [Deploy (step by step)](#deploy)
4. [Meta WhatsApp Cloud API walkthrough](#whatsapp)
5. [Add the snippet to your website](#website)
6. [Free-tier budget and design decisions](#budget)
7. [Security notes (incl. password hashing measurement)](#security)
8. [Scripts, tests, project layout](#dev)
9. [Swapping Sheets for D1](#d1)
10. [Troubleshooting](#troubleshooting)

---

<a id="how-it-works"></a>
## 1. How it works

```
Website (leadflow.js) ──click──► /api/public/wa-click ──► KV (code, UTM, fbclid… 48 h)   no lead, counter only
        │                                    └──► wa.me/<number>?text=…[#A7K2Q]
        └──form──► /api/public/leads ──► Sheets: new lead (dedupe by phone)

Visitor SENDS the WhatsApp message ──► Meta webhook ──► /api/webhooks/whatsapp
   verify X-Hub-Signature-256 → 200 immediately → ctx.waitUntil(process):
   [#CODE] → KV click → lead with campaign/ad/UTM (or CTWA referral / known phone / "guessed")
   → stage New, round-robin assignee, notification + push, "call within 60 min" reminder

Agents (PWA) ──► Today view · Kanban · Lead drawer (Situation box) · Quick-log call (<5 s)
Cron Worker (every minute) ──► retry queue · webhook replay · reminders/push · morning summary · daily_stats
```

**Lead rules**
- A click is **not** a lead. Only a real inbound WhatsApp message (or a form submission) creates one.
- Phones are normalised to E.164 (Morocco default: `06…`, `07…`, `+212…`, `00212…`, `212…`, `+212 0…`, Arabic digits).
  An existing phone attaches the event to the existing lead and flags `returned_lead`. A lost lead that comes back reopens as New.
- Attribution order for WhatsApp: `[#CODE]` in the message → Click-to-WhatsApp ad referral → known phone → best-effort
  guess (every click of the last 10 minutes belongs to one campaign, flagged **guessed**) → none.
- Stats show **clicks vs real messages = click-to-message rate** per campaign.

**Call tracking**: logging a call appends to `call_logs`, increments attempts, updates the lead's situation, resolves
open reminders, schedules the next one and applies the stage rules, all in **one Sheets write**. The default rules are
editable in Settings:

| Outcome | Next step |
|---|---|
| no answer | retry +1 d, +2 d, +4 d; after 4 attempts asks "keep trying or mark Lost?" |
| call back later | exact date/time chosen |
| interested | +1 d, stage → In follow-up |
| thinking | +2 d |
| price too high | +3 d |
| not interested / wrong number | confirm Lost + lost reason |
| became client | Won + "create deal" dialog |
| new lead not called | alert assignee after 60 min (working hours), admin after 2 h |

Due dates are moved into working hours. Pushes respect quiet hours (org timezone, default Africa/Casablanca).

---

<a id="try-it-locally"></a>
## 2. Try it locally (demo mode, no Google or Meta account needed)

```bash
npm install
npm run dev            # creates .dev.vars (STORE_DRIVER=memory) and starts Vite + wrangler
```

Open http://localhost:5173 and log in:

| Role | Email | Password |
|---|---|---|
| Admin | `admin@demo.local` | `admin1234` |
| Agent | `sara@demo.local` or `youssef@demo.local` | `agent1234` |

Demo mode keeps ~45 days of realistic data in memory (reset on restart). Sending WhatsApp messages is simulated.

Shortcuts: `N` new lead · `/` search · `C` log a call (on a focused card or inside a lead) · `1-9` pick an outcome ·
`Ctrl+Enter` save.

### Share it from this Windows PC (free, no Cloudflare deploy)
Double-click **`deploy\START-SHARE.cmd`**. It creates `deploy\secrets\share.vars` with random secrets (never
overwritten), asks once for your Google Sheet link (and needs the service-account key saved as
`deploy\secrets\google-key.json`, sheet shared with its email as Editor), opens a Cloudflare quick tunnel, prepares the
sheet (tabs, stages, outcomes, settings, no demo data), creates the admin account (temporary password shown only in that
window), builds in production mode and serves it on port **3002**. The green `https://….trycloudflare.com` address is
printed and copied to the clipboard; it changes at every start, the data (in the Google Sheet) does not.
Ctrl+C or closing the window stops the app and the tunnel. `START-SHARE.cmd` with `-Demo` (run the .ps1) uses in-memory
demo data. `deploy\RESET-LOCAL-DATA.cmd` wipes all CRM rows (asks you to type DELETE) and re-creates only the admin;
`deploy\PUSH.cmd` pushes to GitHub. `npm run create-admin -- --email you@x.com --reset-password` resets a password.

**Google Sheets sync** (optional). Set in `deploy\secrets\share.vars`: `SYNC_ORDERS_TAB` (an orders tab inside the CRM
sheet, e.g. `Feuille 1`) and/or `SYNC_LANDING_SHEET` (link or id of the website form sheet, tab `SYNC_LANDING_TAB`,
default `Sheet1`; share it with the service account too). START-SHARE then runs `scripts/sync-sheets.ts` every 5 minutes
(log: `deploy\data\sync.log`): new rows become leads/deals/notes, edited rows are updated (payments, expenses and notes
are append-only, so a correction entry with the difference is added), removed rows cancel their deal. Confirmed orders:
payment = Prix final + avance; expenses = mafloor prix + livraison, and `tva`: the tva column's amount when it holds a
number, or 20% of the profit when it says `oui`. Corrections are dated on the order's date. Website statuses become outcomes (Settings → Outcomes). First run on existing data:
`npm run sync-sheets -- --rebuild --yes` (deletes all CRM rows except users/stages/outcomes/settings, then imports).
`SYNC_ORDERS_SHEET` (link or id) reads the orders tab from another spreadsheet than the CRM tabs (default: the CRM sheet).

**Sync on Cloudflare (no PC needed).** The cron Worker runs the same sync every 5 minutes (minutes 2, 7, 12, …) when
its secrets include `SYNC_ORDERS_TAB` and/or `SYNC_LANDING_SHEET` (plus optional `SYNC_ORDERS_SHEET`, `SYNC_LANDING_TAB`).
Its memory of imported rows lives in KV under `sync:state` and must be seeded once from the PC's
`deploy\data\sync-state.json` (until then the job refuses to run, so nothing is imported twice):
`npx wrangler kv key put sync:state --path deploy\data\sync-state.json --namespace-id <KV id> --remote`.
Run the sync in **one place only**: once Cloudflare syncs, stop `sync-sheets` / START-SHARE on every PC.

---

<a id="deploy"></a>
## 3. Deploy (everything on free plans)

Requirements: a Cloudflare account (free), a Google account, a Meta Business account, Node 20+.

### 3.1 Google Sheet + service account
1. Create an empty Google Sheet. Copy its id from the URL `https://docs.google.com/spreadsheets/d/<ID>/edit`.
2. In [Google Cloud Console](https://console.cloud.google.com/): create a project → **APIs & Services → Enable APIs** →
   enable **Google Sheets API**.
3. **IAM & Admin → Service Accounts → Create**. No roles are needed. Open it → **Keys → Add key → JSON**. Keep the file
   private: it is git-ignored (`service-account*.json`).
4. **Share the sheet with the service account email** (`…@….iam.gserviceaccount.com`) as **Editor**. Share it with nobody
   else except the owner. The sheet is your database and a readable mirror.
5. Put the values in `.dev.vars` (for the scripts), with the private key on one line and `\n` escapes:
   ```
   GOOGLE_SHEET_ID=1AbC…
   GOOGLE_SERVICE_ACCOUNT_EMAIL=leadflow@my-project.iam.gserviceaccount.com
   GOOGLE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\nMIIE…\n-----END PRIVATE KEY-----\n"
   ADMIN_EMAIL=you@example.com
   ADMIN_PASSWORD=a-long-password
   ```
6. Create all tabs, headers and base rows, and the first admin user:
   ```bash
   npm run init-sheet      # idempotent: adds only what is missing (safe to re-run after upgrades)
   npm run seed            # optional: demo data (refuses if leads exist, unless -- --force)
   ```

Tabs: `leads, messages, call_logs, notes, reminders, notifications, deals, payments, expenses, campaigns, users, stages,
outcomes, settings, daily_stats, activity_log, push_subs`. Row 1 = headers, column A = id. Rows are never deleted
(leads have `archived`), which keeps row numbers stable (see §6).

### 3.2 Cloudflare: KV + Pages project
```bash
npx wrangler login
npx wrangler kv namespace create KV          # copy the id into wrangler.toml AND worker-cron/wrangler.toml
```
Edit `wrangler.toml`: KV id, `PUBLIC_CORS_ORIGINS` (your website origins, comma-separated), `APP_TIMEZONE`.

Create the Pages project and deploy:
```bash
npx wrangler pages project create leadflow --production-branch main
npm run deploy                                # vite build + wrangler pages deploy dist
```
(Or connect the Git repo in the Cloudflare dashboard: build command `npm run build`, output `dist`. Then add the KV
binding `KV` under *Settings → Functions → KV namespace bindings*.)

### 3.3 Secrets (never in the repo)
```bash
P="--project-name leadflow"
npx wrangler pages secret put SESSION_SECRET $P            # 32+ random chars: openssl rand -base64 32
npx wrangler pages secret put PUBLIC_API_KEY_SALT $P       # random
npx wrangler pages secret put CRON_SECRET $P               # random
npx wrangler pages secret put GOOGLE_SHEET_ID $P
npx wrangler pages secret put GOOGLE_SERVICE_ACCOUNT_EMAIL $P
npx wrangler pages secret put GOOGLE_PRIVATE_KEY $P        # paste the key with real newlines or \n
npx wrangler pages secret put WHATSAPP_VERIFY_TOKEN $P     # any random string you choose (§4)
npx wrangler pages secret put WHATSAPP_APP_SECRET $P
npx wrangler pages secret put WHATSAPP_ACCESS_TOKEN $P
npx wrangler pages secret put WHATSAPP_PHONE_NUMBER_ID $P
npx wrangler pages secret put WHATSAPP_BUSINESS_ACCOUNT_ID $P
npx wrangler pages secret put VAPID_PUBLIC_KEY $P          # npm run vapid
npx wrangler pages secret put VAPID_PRIVATE_KEY $P
npx wrangler pages secret put VAPID_SUBJECT $P             # mailto:you@example.com
# optional (Meta Conversions API)
npx wrangler pages secret put META_PIXEL_ID $P
npx wrangler pages secret put META_CAPI_TOKEN $P
# optional (Meta Ads spend sync)
npx wrangler pages secret put META_ADS_ACCOUNT_ID $P
npx wrangler pages secret put META_ADS_TOKEN $P
npm run deploy                                             # redeploy so the secrets are picked up
```

### 3.4 Cron Worker (reminders, push, stats, retry queue)
Pages Functions cannot have cron triggers, so `worker-cron/` is a tiny Worker that imports the same server code and uses
the **same KV namespace and secrets**:
```bash
C="--config worker-cron/wrangler.toml"
for s in GOOGLE_SHEET_ID GOOGLE_SERVICE_ACCOUNT_EMAIL GOOGLE_PRIVATE_KEY VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY VAPID_SUBJECT \
         CRON_SECRET SESSION_SECRET PUBLIC_API_KEY_SALT WHATSAPP_ACCESS_TOKEN WHATSAPP_PHONE_NUMBER_ID; do
  npx wrangler secret put $s $C; done
npm run deploy:cron
```
One trigger `* * * * *`: queues every minute, reminders every 5 min, `daily_stats` every 30 min.
Without the Worker you can call `POST https://<app>/api/internal/cron?tasks=all` with header `x-cron-secret` from any free
scheduler, but the Worker is recommended.

### 3.5 Web Push keys
```bash
npm run vapid     # prints VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY → set them as secrets (Pages + cron Worker)
```
Each user then taps **bell → Enable push notifications** on each device. On iPhone, install the PWA first
(Share → Add to Home Screen, iOS 16.4+).

### 3.6 Recommended hardening (free)
- **Cloudflare WAF → Rate limiting rules** (1 free rule): e.g. `URI Path starts with /api/public/` → 30 requests / 10 s per IP → Block.
- Optional **Cloudflare Access** (free up to 50 users) in front of everything except `/api/public/*` and `/api/webhooks/*`. See §7.

---

<a id="whatsapp"></a>
## 4. Meta WhatsApp Cloud API walkthrough
1. Go to [developers.facebook.com](https://developers.facebook.com/) → **My Apps → Create app** → type **Business** → link your Business portfolio.
2. **Add product → WhatsApp → Set up**. In **API Setup**:
   - Add and verify your business phone number (it must not be registered in the WhatsApp app; migrate it or use a new number).
   - Copy the **Phone number ID** → `WHATSAPP_PHONE_NUMBER_ID`, and the **WhatsApp Business Account ID** → `WHATSAPP_BUSINESS_ACCOUNT_ID`.
3. **Permanent token**: business.facebook.com → *Business settings → Users → System users → Add* (Admin) →
   *Add assets* → your app + WhatsApp account (full control) → **Generate new token** with permissions
   `whatsapp_business_messaging` and `whatsapp_business_management`, expiry **Never** → `WHATSAPP_ACCESS_TOKEN`.
4. **App secret**: *App settings → Basic → App secret* → `WHATSAPP_APP_SECRET` (used to verify `X-Hub-Signature-256`).
5. **Webhook**: *WhatsApp → Configuration → Webhook → Edit*:
   - Callback URL: `https://<your-pages-domain>/api/webhooks/whatsapp` (also shown in *Settings → Integrations*)
   - Verify token: the same value as `WHATSAPP_VERIFY_TOKEN`
   - Then **Webhook fields → subscribe to `messages`** (this includes delivery statuses).
6. Templates (needed to write to someone outside the 24 h window): create and get them approved in *WhatsApp Manager →
   Message templates*. LeadFlow lists approved templates automatically and forces one when the window is closed, with a
   banner that explains why.
7. Put your WhatsApp number (digits, e.g. `2126XXXXXXXX`) in *Settings → General → WhatsApp number*.
8. Publish the app (**App mode: Live**) so real customers' messages reach the webhook.

Media (images, audio, documents) is never stored in Sheets. The CRM keeps the media id and streams the file from Meta on
demand (`/api/chats/media/:id`, access-checked).

**Optional Meta Ads spend sync**: set `META_ADS_ACCOUNT_ID` (Ads Manager → account dropdown, e.g. `act_123…`) and
`META_ADS_TOKEN` (a System user token with `ads_read` on that ad account; if your WhatsApp system-user token already has
`ads_read` you can omit it). The cron imports daily spend per campaign into Expenses (category `ads`, note `meta-sync`)
every hour for the last 3 days, writing only deltas, so it is idempotent and keeps an audit trail. *Settings →
Integrations → Sync last 30 days now* backfills. Spend is keyed by Meta campaign name (or a CRM campaign whose
`utm_campaign` equals the Meta campaign name/id), and Click-to-WhatsApp leads are mapped from their ad id to the same key.
If the ad account currency differs from the CRM currency, set `META_SPEND_FX_RATE`.

**Optional Conversions API**: set `META_PIXEL_ID` + `META_CAPI_TOKEN` (Events Manager → your dataset → *Settings →
Conversions API → Generate access token*), then enable it in *Settings → Integrations*. Sends `Contact` when a new lead
writes and `Purchase` (value, currency) when a deal is won. It uses SHA-256 hashed phone/email, fbp/fbc and `ctwa_clid` for
Click-to-WhatsApp ads, with an `event_id` for deduplication.

---

<a id="website"></a>
## 5. Add the snippet to your website
*Settings → Website snippet* shows ready-to-copy code with your key:
```html
<script src="https://<your-crm>/leadflow.js" data-key="lf_pk_…" data-whatsapp="2126XXXXXXXX" defer></script>

<a href="https://wa.me/2126XXXXXXXX" data-leadflow-whatsapp>Chat on WhatsApp</a>

<form data-leadflow-form>
  <input name="full_name" required> <input name="phone" type="tel" required>
  <input name="website" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px"> <!-- honeypot -->
  <button>Call me back</button>
</form>
```
- `leadflow.js` is 3.4 KB minified with no dependencies. It stores UTM (`utm_*`), `ad_name`/`utm_content`, `fbclid`, `_fbp`,
  `_fbc` (built from fbclid if missing), landing page and referrer for 30 days.
- WhatsApp button: gets a short code (`[#A7K2Q]`) and opens WhatsApp. If the CRM does not answer within 2.4 s, the
  visitor still goes to a plain wa.me link, so they are never blocked.
- Forms: `LeadFlow.submitForm(formEl)` returns a Promise. Auto-bound forms fire `leadflow:success` / `leadflow:error`
  (add `data-silent` to replace the default alert).
- Add your site's origin to `PUBLIC_CORS_ORIGINS`. Rotating the key (*Settings*) invalidates the old one immediately.
- Facebook ads: add `?utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.name}}&utm_content={{ad.name}}` to the
  ad URL, and create a campaign in *Campaigns* with the same `utm_campaign` (record ad spend as expenses with category
  `ads` + that campaign).

---

<a id="budget"></a>
## 6. Free-tier budget and design decisions

The full report is in **[docs/request-budget.md](docs/request-budget.md)**, generated by `npm run budget`. It runs the real
services against a fake Sheets API with a simulated clock, and `tests/budget.test.ts` asserts the results stay **under half
of every limit**:

| Resource | 4 users, busy day | Free limit |
|---|---|---|
| Worker + Functions requests | ~18.6k / day | 100k / day |
| Sheets reads | ~7 / min steady (≤ ~21 worst case across 3 isolates) | 60 / min |
| Sheets writes | ≤ 4 / min peak | 60 / min |
| KV writes | ~660 / day (600 clicks) | 1,000 / day |

**Decisions worth knowing** (the brief left these open, or they work around a limit it did not list):

1. **KV writes are the tightest limit (1,000/day free)**, more than Sheets. So:
   - sessions are **signed HttpOnly cookies** (HMAC), not KV. Revocation = bump `users.session_version`.
   - the shared read cache uses **isolate memory + the Cloudflare Cache API** (free, unlimited), not KV.
   - webhook idempotency checks the `messages` tab (plus an isolate set) instead of a KV key per message.
   - click counters are **not** separate KV writes. Each click is one KV write whose metadata (day, campaign) the cron
     counts with `KV.list`.
   - so ~900 clicks/day fit in KV. **Scaling clicks**: create a free D1 database
     (`npx wrangler d1 create leadflow-clicks`) and bind it as `CLICKS_DB` (commented blocks in both `wrangler.toml`
     files). Clicks move to D1 (100k writes/day) automatically, with no code change.
2. **Row index without KV**: rows are never deleted, so the row number in the cached snapshot is stable and serves as the
   `code → row` index. A row appended in this isolate (number unknown) costs one fresh read before its first update.
   Opening a lead = lead from cache + one `batchGet` of the event tabs → **≤ 2 reads cold, 0 warm**.
3. **Writes**: every action is **one atomic `spreadsheets.batchUpdate`** (`appendCells` + `updateCells` across tabs).
   Updates write **only the changed cells**, so concurrent edits of different fields merge naturally. Increments
   (`call_attempts`, `unread`) re-read the row first. Lead edits send `expected_updated_at` and the UI is told about
   field conflicts. Strings are written as `stringValue` (RAW), so a name like `=IMPORTXML(…)` is never a formula.
4. **Failures**: 429/5xx → truncated exponential backoff (honours `Retry-After`) → still failing → the batch goes to a
   **KV retry queue** (one key per batch) flushed by the cron every minute, in order. Webhook payloads whose processing
   fails before reaching Sheets are stored raw in a **webhook replay queue**. Webhook data is never lost.
5. **Cache TTL**: 12 s for hot tabs, 60 s for config tabs (users, settings, stages, outcomes, campaigns). When one tab
   refreshes, other in-use tabs past half their TTL ride along in the **same `batchGet`**. Writes patch the local snapshot
   and purge the Cache API entry, so the writer sees changes instantly. Other Cloudflare locations can be up to one TTL behind.
6. **No realtime**: polling only while the tab is visible (Board/Today 25 s, bell 30 s, open chat 15 s), refetch on
   focus and after every mutation, optimistic UI for stage moves and messages.
7. **`count_form_leads = false`**: form submissions are *not* added to the board. They are parked in KV for 30 days and
   merged into the lead (name, email, attribution) if that phone later sends a WhatsApp message.
8. **Returned lead**: a WhatsApp message from a known lead is a normal chat message unless the lead was silent for 7+ days.
   Then it is flagged `returned_lead` (and a Lost lead reopens as New).
9. **Agents** see leads assigned to them plus unassigned ones (so nobody misses a lead when round-robin is off).
10. **Expenses are append-only**: corrections append a reversal entry (button in Finance).
11. **Backup**: Settings → Backup: `.xlsx` through Google's own export link (owner's Google login), CSV per tab or full
    JSON through the API (password hashes excluded).

---

<a id="security"></a>
## 7. Security notes
- Every input is validated with Zod. Public endpoints need the public API key header, a CORS allowlist, a per-IP rate
  limit (isolate memory) and a honeypot. Webhooks verify `X-Hub-Signature-256` (constant-time).
- Finance, settings, team, dashboard and stats are enforced **server-side** (`requireAdmin`), and agents never receive
  payments inside lead details. Tested in `tests/finance.test.ts` and `tests/admin.test.ts`, and end-to-end in `e2e/`.
- Mutating API calls need an `x-lf: 1` header (CSRF defence in addition to `SameSite=Lax`).
- Logs contain no PII (no phones, names or message bodies).
- All secrets are Cloudflare secrets. The WhatsApp token is never stored in Sheets.
- Login: 10 attempts/min per IP, and **5 failures lock the account for 15 min** (KV, written only on failures).

**Password hashing (measured)**: PBKDF2-SHA256 through WebCrypto. `npm run bench:pbkdf2` on a laptop gave
5k iterations = 4.7 ms, 10k = 9.3 ms, 20k = 15.5 ms. The free plan allows **10 ms CPU** per request, so the default is
**7,500 iterations** (`DEFAULT_PBKDF2_ITERATIONS`). Each hash stores its own count, so it can be raised later with the
`PBKDF2_ITERATIONS` env var (Workers cap PBKDF2 at 100k), e.g. on the $5 plan. 7.5k is well below OWASP's recommendation
(600k). For a small team the practical risk is low (the hashes live in a private sheet, logins are rate-limited and
locked out), but the **documented stronger option is Cloudflare Access** (free ≤ 50 users): add an Access application for
your domain with an email-OTP or Google policy and bypass rules for `/api/public/*` and `/api/webhooks/*`. Staff then
authenticate with Cloudflare before LeadFlow's own login.

---

<a id="dev"></a>
## 8. Scripts, tests, project layout

| Command | What it does |
|---|---|
| `npm run dev` | Vite + wrangler (API on :8788), demo data in memory |
| `npm test` | Vitest: 106 unit/integration tests |
| `npm run e2e` | Playwright (builds, starts wrangler in demo mode): board, drawer + quick-log, agent/finance 403, dashboard, mobile |
| `npm run budget` | Request-budget simulation → `docs/request-budget.md` |
| `npm run init-sheet` / `npm run seed` | Create tabs + admin / demo data in the real sheet |
| `npm run vapid` | Generate Web Push keys |
| `npm run bench:pbkdf2` | Measure PBKDF2 cost |
| `npm run deploy` / `npm run deploy:cron` | Deploy Pages / cron Worker |

Tests cover phone normalisation, reminder rules and working hours, metric formulas (incl. division by zero), webhook
parsing and signature, Sheets batching (one request per action), the retry queue, cache invalidation (memory + Cache API),
idempotency, dedupe, role enforcement, the Web Push encryption round trip (RFC 8291) and VAPID signatures, cron jobs and
the request budget.

```
functions/api/[[route]].ts   Pages Function entry (Hono)
worker-cron/                 Cron Worker (same code, same bindings)
src/shared/                  types, tab schema, Zod schemas, phone, time zones, reminder rules, metrics (client + server)
src/server/
  app.ts, hono.ts, cron.ts, hooks.ts
  store/   Store (interface) · SheetsStore · MemoryStore · cache · retryQueue
  google/  service-account JWT (WebCrypto RS256) · Sheets REST client
  lib/     crypto, session, rate limit, web push, WhatsApp API, public key
  services/ leads, calls, deals, reminders, whatsapp, clicks, push, stats, dashboard, capi, users
  routes/  auth, leads, calls, public, whatsapp, reminders, finance, admin
src/web/                     React PWA (pages, components/ui in shadcn style, i18n)
public/                      leadflow.js snippet, sw.js, manifest, icons, _routes.json
docs/                        metrics.md, request-budget.md
```

---

<a id="d1"></a>
## 9. Swapping Google Sheets for Cloudflare D1
All business logic talks to the `Store` interface (`src/server/store/Store.ts`): `list`, `listMany`, `get`, `find`,
`getFresh`, `commit(ops)` and `flushRetryQueue`. To move to D1: create one table per tab using `TABS` in
`src/shared/tabs.ts` (columns and types are already defined), implement `D1Store` (`commit` = one `db.batch()`), and add
a `STORE_DRIVER=d1` branch in `src/server/store/index.ts`. Services, routes, UI and tests stay unchanged. Export the
sheet (Settings → Backup → JSON) to import the data.

---

<a id="troubleshooting"></a>
## 10. Troubleshooting
- **`missing tabs …: run npm run init-sheet`**: the sheet is missing tabs. Re-run `npm run init-sheet` (idempotent). New
  columns added in upgrades are also created automatically on the next write.
- **Google 403**: the sheet is not shared with the service account email, or the Sheets API is not enabled.
- **Webhook verification fails**: `WHATSAPP_VERIFY_TOKEN` differs from the token typed in Meta, or the app is not deployed yet.
- **Messages not arriving**: subscribe the `messages` field, make sure the app is **Live**, and check that `WHATSAPP_APP_SECRET` is set
  (otherwise signatures are rejected with 401).
- **"The 24-hour window is closed"**: expected. WhatsApp only allows approved templates then.
- **No push on iPhone**: install the PWA to the home screen first (iOS 16.4+), then enable push from the bell.
- **Retry queue not empty** (Settings → Integrations): Sheets was rate-limited or down. The cron flushes it every minute.
  Check that the cron Worker is deployed with the Google secrets.
- **Snippet CORS error**: add the exact origin (scheme + host) to `PUBLIC_CORS_ORIGINS` and redeploy.
