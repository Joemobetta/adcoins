# AdCoins

Watch rewarded video ads you choose to watch, earn coins, and cash out from $5.

Owned by Joegetta Mobetta LLC. Built as an installable PWA (plain HTML/CSS/JS, no build step) on top of Supabase (Auth, Postgres, Edge Functions) and Stripe Checkout for the one-time Premium upgrade.

- **Repo:** https://github.com/Joemobetta/adcoins
- **Live site (Cloudflare-hosted preview):** https://adcoins-rvaalb-preview.freebuff.site (Freebuff Sites, Cloudflare Workers static assets; production slot https://adcoins-rvaalb.freebuff.site)
- **Frontend:** `public/` (static, no build step; loads pinned `@supabase/supabase-js@2.120.1` from jsDelivr, cached by the service worker). Use the same folder for Cloudflare Pages or any static host.
- **Backend:** Supabase project `snkmrmjqdkwkqkexhuvf` (shared project). Every table, function, trigger, index and policy is prefixed `ac_`. Other tables are never touched.
- **Admin panel:** `/admin` (noindex, only emails in `ac_admins`, starts with `joseph@joemobetta.com`)

## Pages

| Path | What it does |
| --- | --- |
| `/` | Landing page: watch ads, earn coins, cash out at $5, Premium pitch |
| `/login.html` | Email + password sign up / sign in, plus Google button |
| `/app.html` | Watch ads: balance, progress to $5, daily cap, cooldown, watch button |
| `/wallet.html` | Balances (total, on hold, cashable, pending payout, paid out) and history |
| `/upgrade.html` | Premium: "Pay $5 once. Earn double per ad forever." Stripe Checkout |
| `/payout.html` | Payout request (PayPal, Venmo, Cash App) and request status |
| `/rules.html`, `/terms.html`, `/privacy.html` | Plain-English rules, terms and privacy |
| `/admin` | Admin panel: users, balances, ad stats, payout requests, flags |

## One config place: `public.ac_config`

All coin numbers and limits live in one row of the `ac_config` table.

| Column | Default | Meaning |
| --- | --- | --- |
| `usd_per_ad_view_cents` | 2 | Approx. ad revenue per US view (shown to users and used in admin) |
| `free_share_percent` | 25 | Share of ad revenue for free users (shown to users) |
| `premium_share_percent` | 50 | Share of ad revenue for Premium users (shown to users) |
| `coins_per_ad_free` | 50 | Coins credited per completed ad for free accounts |
| `coins_per_ad_premium` | 100 | Coins credited per completed ad for Premium accounts |
| `coins_per_dollar` | 100 | Coins equal to $1 (also sets the payout rate) |
| `premium_price_cents` | 500 | One-time Premium price ($5) |
| `daily_ad_cap` | 30 | Completed ads per account per UTC day |
| `ad_cooldown_seconds` | 15 | Pause required between completed ads |
| `ad_session_seconds` | 600 | How long a started ad session stays valid |
| `hold_days` | 7 | Days before coins from an ad become cashable |
| `payout_min_cents` | 500 | Minimum payout ($5) |
| `ad_provider` | `test` | `test`, `adsense` or `gam` |
| `test_ads_enabled` | `true` | Allows the clearly labeled test ad screen |
| `flag_min_seconds` | 8 | Completion faster than this flags the account |
| `flag_max_ads_per_hour` | 12 | More completed ads than this in an hour flags the account |

Change them with SQL, for example:

```sql
update public.ac_config set coins_per_ad_free = 1, coins_per_ad_premium = 2 where id = 1;
```

### Important: check the coin math before paying real money

The requested starting numbers are internally inconsistent with "2 cents per view":

- 2 cents × 25% = **0.5 cents** per free ad; × 50% = **1 cent** per Premium ad.
- But 50 coins (free) / 100 coins (Premium) at 100 coins = $1 pays **$0.50 / $1.00** per ad.
- At the default 30 ads a day that is about **$15/day for a free user** and **$30/day for a Premium user** in payout liability, against about **$0.60/$0.60** of ad revenue.

The app ships with the requested numbers (50/100 coins, 100 coins = $1, $5 Premium, $5 payout minimum) and the admin panel shows a warning with the real liability vs. estimated revenue. To match the 25% / 50% shares, set `coins_per_ad_free = 1` and `coins_per_ad_premium = 2` (0.5 cent rounds up to 1 coin, 1 cent = 2 coins would be $0.02; or use `coins_per_ad_free = 0.5`-style scaling by raising `coins_per_dollar`). Decide this before enabling real payouts.

## How rewarded ads work (honest by design)

1. The user taps **Watch ad**.
2. The browser calls the `ac-ad-start` edge function (signed-in user only). The server records the IP, user-agent and a random device ID, then checks: daily cap, cooldown, and one active watch per account (a partial unique index also enforces this). It creates an `ac_ad_views` row with status `started`.
3. The provider module plays one rewarded ad (`public/js/ads.js`).
4. Coins are credited only when completion is reported:
   - **Test provider (`ad_provider = 'test'`):** a clearly labeled "TEST AD · NO REAL AD · NO REVENUE" screen with a countdown. Closing it early cancels the view (`ac_cancel_ad`) and earns nothing. When it finishes, the browser calls `ac_complete_ad`; the database accepts this **only** while `ad_provider = 'test'` and `test_ads_enabled = true`.
   - **Real provider:** the ad network's signed server-side verification callback hits `ac-ad-ssv`. That function verifies Google's ECDSA signature against Google's public keys, reads the view id from `custom_data`, rejects duplicate `transaction_id`s, and calls `ac_complete_ad(..., p_verified = true)` as `service_role`. The browser cannot credit coins on this path.
5. `ac_complete_ad` credits `coins_per_ad_free` or `coins_per_ad_premium`, writes one `ac_coin_ledger` entry (unique per ad view, so no double credit), sets `available_at = now() + hold_days`, and flags the account if completion was faster than `flag_min_seconds`.

### Never add these (they are fraud and get ad accounts banned)

Do **not** add auto-watching, background or hidden ads, multiple tabs/devices to stack views, bots, auto-clickers, emulators, VPN/IP tricks, click tricks, fake view reporting, or any other way to fake ad views. Only credit coins from a real, user-initiated, completed rewarded ad (verified server side wherever the network allows). This note is a hard rule for every future change to this repo.

## Fraud guards

- Daily cap (default 30, UTC day) and cooldown (default 15s).
- One active watch per account (checked in `ac_start_ad` and enforced by a partial unique index).
- Flags (`ac_profiles.flagged` + `flag_reasons`): `ad_completed_too_fast` (under 8s), `high_hourly_volume` (more than 12 in an hour).
- Logs IP, user-agent and a random device ID with every ad view; logs IP changes and volume flags in `ac_security_log`.
- Admin sees flags, IP/device hints and the security log; admins can reject payouts for flagged accounts.

## Payouts

- The user requests their full cashable balance (matured coins minus coins already reserved by open or paid requests) on `/payout.html`.
- Requires at least `payout_min_cents` ($5), one open request per user, and a valid email/handle.
- The request goes to `/admin`. The admin clicks **Approve**, **Mark paid** (only after sending money by hand) or **Reject** (coins return to the balance).
- **No money moves automatically.**
- Future payout provider options: PayPal Payouts API (mass payouts, needs a PayPal Business account and app credentials), Tremendous or Trolley (gift cards / payouts for US users), or Stripe Connect Express (for a broader payout stack). Add one behind an admin "Send payout" action; keep the manual approval step.

## What Joseph must do (not done yet)

1. **Stripe (Premium $5 one-time):**
   - Create a Stripe account (or use an existing one) and activate it for live payments.
   - In Supabase dashboard → Project `snkmrmjqdkwkqkexhuvf` → **Edge Functions → Secrets**, add:
     - `STRIPE_SECRET_KEY` = your `sk_live_...` (or `sk_test_...` for a test run). Keep it server side only; never put it in the repo or the browser.
     - `STRIPE_WEBHOOK_SECRET` = the `whsec_...` from step 3.
     - `APP_URL` = the live site URL (for example `https://adcoins.pages.dev`).
   - In Stripe dashboard → Developers → Webhooks → add endpoint `https://snkmrmjqdkwkqkexhuvf.supabase.co/functions/v1/ac-stripe-webhook` with events `checkout.session.completed` and `checkout.session.async_payment_succeeded`; copy its signing secret to `STRIPE_WEBHOOK_SECRET`.
   - Optional: set `STRIPE_PRICE_ID` to a $5 one-time Price instead of the inline price.
   - The flow is already built: the Upgrade page calls `ac-stripe-checkout`; returning from Checkout verifies the session; the webhook also applies the upgrade. Until the keys exist the page shows "Checkout is not switched on yet" and charges nothing.
2. **Ad network (real rewarded web ads):**
   - Apply for **Google Ad Manager** (rewarded ads for web; needs an Ad Manager account and an AdSense link for demand) or **Google AdSense** (H5 Games Ads rewarded ads). Other rewarded web ad providers (for example Unity LevelPlay web or IronSource web where available) can be added the same way.
   - Approval and a publisher ID are required before real ads can serve. Put the publisher ID / ad unit ID in the `public/js/ads.js` provider module (`providers.adsense` or `providers.gam`), load the network's rewarded web SDK, and pass the AdCoins `viewId` as the network's custom data / SSV `custom_data`.
   - In the ad unit's server-side verification setting, use `https://snkmrmjqdkwkqkexhuvf.supabase.co/functions/v1/ac-ad-ssv`. The verifier uses Google's public key server (`https://gstatic.com/admob/reward/verifier-keys.json`); override with the `SSV_KEYS_URL` secret if the network publishes keys elsewhere.
   - Only after the module is implemented, set `update ac_config set ad_provider = 'adsense', test_ads_enabled = false where id = 1;` (or `'gam'`).
   - The provider modules for `adsense` and `gam` are currently stubs that show a clear "not connected yet" message. The test-screen path is fully working.
3. **Supabase Auth settings** (shared project, so check before changing):
   - Email confirmation is currently ON. Add your live site URL to Auth → URL Configuration → Site URL and Redirect URLs (for example `https://adcoins.pages.dev/**`), otherwise confirmation and Google sign-in links will not return to the site. The app handles "check your email" already.
   - Google sign-in: enable the Google provider in Supabase Auth and add your Google OAuth client ID and secret there. The button is already on `/login.html`.
4. **Cloudflare Pages:** connect the GitHub repo `Joemobetta/adcoins` (build command: none, output directory: `public`) or deploy `public/` directly. `_headers` sets `X-Robots-Tag: noindex` on `/admin` and `robots.txt` disallows it. The Pages project name used in docs is `adcoins`. The connected Cloudflare login could not create Pages projects (the API token was rejected for account-level Pages calls), so the live link above is a Freebuff Sites deployment on Cloudflare. If you use a different domain, add it as `APP_URL` and as a Supabase Auth redirect URL.
5. **More admins:** insert emails into `public.ac_admins`.
6. **Check the coin math** (see above) before real payouts.

## Admin

- URL: `/admin` (meta `noindex` + `X-Robots-Tag: noindex, nofollow, noarchive` from `_headers`).
- Only emails in `ac_admins` pass `ac_admin_overview()` / `ac_admin_set_payout_status()`; all other accounts get "Not allowed". Admin data access is only through these security definer functions.
- Shows users, balances (total/held/cashable), ads today/total, premium/flag status, IP/device hints, ad stats, payout requests with Approve / Mark paid / Reject, recent ad views, security log and the live config.

## API surface

**Tables (RLS: users read only their own rows; writes happen only through functions):** `ac_config`, `ac_admins`, `ac_profiles`, `ac_ad_views`, `ac_coin_ledger`, `ac_upgrades`, `ac_payout_requests`, `ac_security_log`.

**RPC functions (Postgres, security definer):**

- `ac_get_config()` — public config
- `ac_get_me()` — profile, balances, ads today, cooldown, active view, flags
- `ac_start_ad(device_id, ip, user_agent)` — called by the `ac-ad-start` edge function
- `ac_complete_ad(view_id, proof, verified)` — credits coins; test-mode or service-role verified only
- `ac_cancel_ad(view_id)` — closes an unfinished view with no coins
- `ac_request_payout(method, payout_email, note)`
- `ac_apply_upgrade(user_id, session_id, amount_cents, source)` — service role only
- `ac_admin_overview()`, `ac_admin_set_payout_status(id, status, note)` — admins only

**Edge functions (`supabase/functions/`):**

- `ac-ad-start` (JWT on) — records IP/UA and starts a view
- `ac-ad-ssv` (JWT off) — Google SSV callback, signature checked, credits as service role
- `ac-stripe-checkout` (JWT on) — creates a Checkout session and verifies a paid session on return
- `ac-stripe-webhook` (JWT off) — Stripe signature checked, applies the upgrade

## Run locally

```bash
npm install            # optional; only needed for the scripts below
npm run dev            # serves public/ at http://localhost:3000
# open http://localhost:3000
```

Icons are generated with `python3 scripts/make_icons.py`.

## Deploy

- Static site: Cloudflare Pages, output directory `public` (no build command). `public/_headers` adds security headers and the `/admin` noindex header.
- Database: apply `supabase/migrations/0001_ac_schema.sql` then `0002_ac_cancel_ad.sql` in the Supabase SQL editor (already applied to `snkmrmjqdkwkqkexhuvf`).
- Edge functions: deploy the four folders under `supabase/functions/` (`ac-ad-ssv` and `ac-stripe-webhook` must run with JWT verification OFF; `ac-ad-start` and `ac-stripe-checkout` with JWT verification ON).
