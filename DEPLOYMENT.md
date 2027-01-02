# MTDRB deployment guide

## Release prerequisites

The application contains tenant, member, billing, VAT, and private-document data. Do not expose a new production deployment until the authorization and storage migrations below have been applied to the target Supabase project and the negative security tests have passed.

## Database schema and migrations

**The actual bootstrap path this project's production database was built from —
and the one to follow for any new environment — is `supabase/schema.sql`
followed by every file in `supabase/migrations/`, applied in filename
order.** Numbered files (`001_...` through `007_...`) predate the switch to
timestamped filenames; both naming schemes sort correctly together and the
Supabase CLI (`supabase db push`) or SQL editor will apply them in the right
order either way. Do not hand-pick a subset — treat the migrations directory
as authoritative and run all of it; a list of individually named files here
will drift out of date every time a new migration is added (as the previous
version of this doc did — it referenced `004_`, `008_`, and `009_` files
that no longer exist under those names).

`supabase/complete_schema.sql` and `supabase/complete_schema_v2.sql` are
consolidated alternative schemas, not what the current production project
was actually built from — the live database's applied-migrations history
(`supabase_migrations.schema_migrations`) starts at `supabase/schema.sql`
and includes every migration below it. Don't substitute either
`complete_schema*.sql` file for the real bootstrap path above unless you've
independently verified it produces an equivalent end state; they haven't
been validated against what's actually running in production.

**A new migration's version (the digits its filename starts with) must be greater
than every version already on `main`.** The live database has already run those, so a
lower number would never run there with `supabase db push`, or would run after
migrations written to follow it. `node scripts/check-migrations.mjs` (`npm run
check:migrations`, and the first step of the `validate` job in CI) compares the branch
with `origin/main` and fails on a lower or repeated version, on an existing migration
that was renamed or removed, and on a name that is not `<14 digits>_<name>.sql`. When
it fails because `main` moved on, rename your own, unapplied file to a later version;
never rename one that has been applied.

Migrations of particular note (not exhaustive — see the directory for the
full, current list):

- `005_fix_memberships_rls.sql` — closes a tenant-isolation hole where any
  authenticated user could insert their own membership into any tenant.
- `20260814074442_harden_authorization.sql` — replaces metadata-based
  authorization with membership-derived tenant and role checks, restricts
  membership administration, hardens security-definer functions, and
  removes anonymous execution access to sensitive RPCs.
- `20260814074507_secure_financial_storage.sql` — makes receipt and invoice
  buckets private, constrains file types and size, and creates tenant-scoped
  `storage.objects` policies.
- `20260820175040_create_pos_module.sql` — creates the tenant-scoped POS
  catalog, stock ledger, sales, returns, RLS policies, and atomic
  checkout/return RPCs.
- `20260823064606_restrict_platform_subscription_self_service.sql` and
  `20260823085415_restrict_trigger_function_execute.sql` — close a
  self-service write hole that let a client grant itself an active paid
  subscription, and remove an unintended direct-RPC exposure on the trigger
  function that enforces it.

Do not use the loose historical `fix_*.sql` files at the top level of
`supabase/` as a substitute for the ordered migrations directory.

After applying the migrations, verify the effective deployed state in Supabase:

- `memberships`, `tenants`, invoices, expenses, VAT returns, and all feature tables have RLS enabled.
- `anon` has no execute privilege on tenant-derived or financial RPCs.
- `expense-receipts` and `invoice-files` show `public = false`.
- The storage policies only allow paths in the form `receipts/<tenant UUID>/...` or `invoices/<tenant UUID>/...` and validate the membership role.
- A user from tenant A cannot select, insert, update, delete, or export tenant B’s records or files.
- `pos_categories`, `pos_products`, `pos_stock_movements`, `pos_sales`, `pos_sale_items`, `pos_returns`, and `pos_return_items` have RLS enabled, and the POS RPCs reject anonymous callers and users below employee role.

## Environment variables

Hard-required in Vercel Production and/or a local `.env` — `npm run build:deploy`'s
`scripts/check-env.mjs` fails the build if either is missing or malformed,
and the app throws at runtime outside dev if they're absent:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY` — the project's **publishable** key ("Supabase's keys", below)

Recommended, with safe built-in fallbacks (`src/config/runtimeConfig.ts`) —
a missing value silently falls back rather than failing the build, so set
these deliberately rather than relying on the defaults for a real launch:

- `VITE_APP_NAME` — the product name shown in the app shell. Falls back to "MTDRB Fitness".
- `VITE_DEFAULT_LANGUAGE` — use `en` or `ar`; the language switcher persists the user’s choice. Falls back to `en`.
- `VITE_DEFAULT_CURRENCY` — falls back to `USD`.
- `VITE_DEFAULT_COUNTRY_CODE` — falls back to empty.
- `VITE_DEFAULT_VAT_RATE` — falls back to `0`.
- `VITE_PLATFORM_CURRENCY` — falls back to `USD`. **Paddle cannot bill in BHD, AED, SAR, KWD, OMR or QAR** (use USD, EUR or GBP). Display only: the amount actually charged is whatever the Paddle price (`VITE_PADDLE_*_PRICE_ID`) is set to, so keep the two in sync - the build refuses to deploy with an unsupported currency or no displayed price.
- `VITE_STARTER_PLAN_NAME`, `VITE_STARTER_PRICE`, `VITE_STARTER_EXTRA_LOCATION_PRICE` — the plan name falls back to "Starter". **Set the three prices explicitly** (the build fails without the plan prices): the code's old defaults were in BHD.
- `VITE_PRO_PLAN_NAME`, `VITE_PRO_PRICE`, `VITE_PRO_EXTRA_LOCATION_PRICE` — likewise, "Pro".

Optional:

- `VITE_APP_URL` — the canonical application URL used for authentication redirects. If unset, the app falls back to `window.location.origin`.
- `VITE_FORCE_REAL_CLIENT=true` — required when local development should use a real Supabase project instead of the mock client.
- `VITE_SENTRY_DSN` — sends errors to Sentry as well (`src/services/monitoring.ts`). Not needed: what breaks for people is in the owner console without it ("App problems").

The MTDRB AI assistant, its browser integration, and its (separate, unrelated)
Edge Function are not part of this deployment.

### Supabase's keys

Supabase ends its old keys, `anon` and `service_role` (long ones that start with `eyJ`), in early
2027; it has given no day. The new kinds work beside them until then. The variables keep their
names, only the values change:

| Where | Which key | What makes sure |
|---|---|---|
| The website and `api/` | the publishable one (`sb_publishable_…`), in `VITE_SUPABASE_ANON_KEY` in Vercel | a build with the old one warns, and one with a secret key stops (`scripts/publicKey.mjs`) |
| MTDRB Go | the publishable one, in `EXPO_PUBLIC_SUPABASE_ANON_KEY` at Expo | the key is part of the app people have, so a store build with any other kind stops (`mtdrb-go/app.config.js`) |
| The Edge Functions | `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`, which Supabase fills in itself | nothing to do: on live they were already the new kinds in December 2026 |
| The scheduled jobs | none, only their own secret from the Vault | nothing to do |

Turn the old keys off in Supabase (Project Settings → API Keys) only when nothing uses them any
more: every TestFlight build made before 25 December 2026 does. The live logs tell: in
`edge_logs`, a request with an old key has `request.sb.jwt.apikey.payload.role`, and one with a new
key has `request.sb.apikey.apikey.prefix`.

## Pricing and billing (App Store)

Everything is sold through Apple in-app purchase in MTDRB Go, via RevenueCat; the web has
no checkout. `apple-subscription-sync` reads what RevenueCat says and records it:

| Who | What | Store product(s) | RevenueCat entitlement | Recorded in |
|---|---|---|---|---|
| Personal trainer | MTDRB Go Pro, 12.99 a month or 129.99 a year | `mtdrb_go_pro_month` and `mtdrb_go_pro_annual`, group "MTDRB Go Pro" (current offering) | `pro` | `platform_subscriptions` (`apple`, `pro`) |
| Gym (its admin) | MTDRB Gym, one plan with everything: every location and analytics, 24.99 a month or 249.99 a year | `mtdrb_gym_month` and `mtdrb_gym_annual`, group "MTDRB Gym" (offering `gym`) | `gym` | `platform_subscriptions` (`apple`, `pro`, `extra_locations` 0) |
| Customer | the personal tracker, 4.99 a month or 49.99 a year | `mtdrb_tracking_month` and `mtdrb_tracking_annual`, group "MTDRB Go Tracking" (offering `tracking`) | `tracking` | `app_entitlements` (`tracking`, `active` / `revoked`, `expires_at`, `billing_period`, `is_trial`, `cancel_at`) |

These are the prices decided on 23 December 2026 (`20270119090000_monthly_and_yearly_prices.sql`):
each plan by the month or the year, the year saving 16%, and **7 days free** on every one. The
free days are Apple's introductory offer (Free, 1 week), set on each product in App Store
Connect; Apple gives them once per person and subscription group, and the app shows them only
to someone who can still have them. Before that a trainer paid 9.99 / 99.99, a gym monthly only
and a customer 19.99 a year.

**A free trial is not revenue.** It unlocks everything (`trialing` for a business, an `active`
entitlement with `is_trial` for a customer), but the owner console's paying figures, MRR,
renewals and funnels leave it out until a payment goes through, and Money shows trials on their
own (`trials`, `trials_turning_off`). `metadata.period_type` stays `trial` when the first
payment fails or the trial lapses, so `platform_never_paid()` still knows nothing was paid.

Earlier prices (17 December) had replaced Starter and Pro for 1, 2, 3, 5 or 10 locations (ten `mtdrb_gym_<starter|pro>_<n>`
products) and a one-time 19.99 tracker unlock (`mtdrb_tracking_lifetime`), which were never
on sale. `apple-subscription-sync` still reads any product under the `gym` entitlement as the
one plan, and a one-time unlock bought in the sandbox as a purchase that does not expire.

- A gym's plan is bought in the app and also opens this dashboard (App Store Review
  Guideline 3.1.3(b), multiplatform services). `/subscribe` here only explains that, and
  Settings → Billing shows an Apple plan ("MTDRB Gym", every location included) without
  any way to change it; cancel in MTDRB Go (Account → Your gym's plan) or the Apple Account
  settings. `tenant_location_limit()` has no limit for an `apple` row, so an App Store gym
  adds as many branches as it needs; a legacy Paddle gym keeps one location plus the extra
  locations Paddle bills, and a new gym without a plan has one until it subscribes.
- Personal tracking is the database's lock: the `fitness_tracking_gate` trigger refuses new
  personal food, workout and meal entries without it (`HINT 'tracking_locked'`). The
  subscription counts until `app_entitlements.expires_at` (the end of the free trial, of the
  paid month or year, or of Apple's billing grace period), so a lapsed one locks new entries even if RevenueCat's
  expiry webhook never arrives; every renewal moves the date on. Staff of a
  business with an active plan have it with the plan, and reading, correcting and deleting
  one's own entries never needs it. The AI connector and the `/oauth/consent` page refuse a
  customer without it. Free for everyone: the marketplace, communities, a customer's gym or
  coach membership, and the daily check-in (`portal_checkin`); a check-in or a gym visit
  counts as one workout on a day with nothing logged (`fitness_workout_days`), for streaks,
  weekly goals, XP and community challenges.
- Prices are set in App Store Connect; the app shows the store's own. The website only
  displays them, a month and a year: `VITE_GYM_PRICE` and `VITE_GYM_YEARLY_PRICE` (default
  24.99 and 249.99), `VITE_TRAINER_PRO_PRICE` and `VITE_TRAINER_PRO_YEARLY_PRICE` (12.99 and
  129.99), `VITE_TRACKER_PRICE` and `VITE_TRACKER_YEARLY_PRICE` (4.99 and 49.99). What a year
  saves is worked out (`yearlySaving()`), and the 7 free days are `FREE_TRIAL_DAYS` in
  `src/config/runtimeConfig.ts`. Keep them in step with App Store Connect. `VITE_STARTER_PRICE`
  and `VITE_PRO_PRICE` are now only for legacy Paddle gyms (Settings → Billing).
  Set `VITE_APP_STORE_URL` once the app is public: `/subscribe` and the landing page then
  link to it (until then the landing page says it is coming soon to the App Store, and
  gives no date).
  `/support` is MTDRB Go's **Support URL** for App Store Connect
  (`https://mtdrb.net/support`): how to reach MTDRB, in English and Arabic, with answers on
  subscriptions, signing in, deleting an account, gyms and trainers, and community reports.
  Its address is `VITE_SUPPORT_EMAIL`, by default `legal@mtdrb.net` (what the legal pages
  publish); set it once another mailbox, such as `support@mtdrb.net`, is read, then redeploy.
  The landing page's phone screenshots (`public/screens/app-*.webp`, `-ar` for Arabic) are
  the app's web preview with demo data, 390x844 at 2x with a status bar drawn in.

**Setup** (in this order: each step needs the one before it). Steps 1, 3 (the deploys),
4 and 5 (the deploy) were done on 17 December 2026 for the first prices; what is left
there is marked.

1. Apply `20261218090000_tracking_unlock_and_checkins.sql`, then
   `20261219090000_align_live_with_repo.sql` (see "Live database drift" below), then
   `20261220090000_grant_access_app_store_message.sql`. *Done.* Then
   `20261222090000_one_gym_plan_yearly_tracking.sql` (`supabase db push`). *Done.* Then
   `20270119090000_monthly_and_yearly_prices.sql`, **before** the `apple-subscription-sync`
   that goes with it: that function writes `app_entitlements.billing_period`, `is_trial` and
   `cancel_at`, so every purchase would fail to sync without the columns.
2. App Store Connect and RevenueCat: the products, entitlements and offerings in
   `mtdrb-go/release-checklist.md` (sections 2 and 3). Offerings: the current one for the
   trainer, `gym`, and `tracking`. The Paid Applications agreement, tax and banking must be
   active before anything can be sold.
3. Deploy `apple-subscription-sync` with its secrets (see "MTDRB Go" below); optional
   `REVENUECAT_GYM_ENTITLEMENT` (default `gym`) and `REVENUECAT_TRACKING_ENTITLEMENT`
   (default `tracking`). It reads `app_entitlements` on every sync, so it fails for every
   purchase, a trainer's and a gym's too, until step 1 has run. Point the RevenueCat
   webhook at it, and press *Send test event* there: it is accepted once everything in
   RevenueCat is in place. Redeploy `mtdrb-mcp` (it refuses locked customers) and `delete-account`
   (it also removes a deleted business's marketplace photos). *Deployed for the first
   prices; still to do: redeploy `apple-subscription-sync` and `mtdrb-mcp` for the new
   ones (after step 1), the two RevenueCat secrets and the webhook.*
4. Delete the `credimax-checkout` and `credimax-webhook` Edge Functions (Supabase dashboard,
   Edge Functions). They are not in this repository: an old card checkout that could
   write a gym's `platform_subscriptions` row, over an App Store one. *Both now answer
   410 Gone (a stub replaced each); delete them when convenient.*
5. Vercel: `VITE_APP_STORE_URL`, and the prices (`VITE_GYM_PRICE`, `VITE_TRAINER_PRO_PRICE`,
   `VITE_TRACKER_PRICE` and their `_YEARLY_PRICE` pairs) if they differ from the defaults. The
   Paddle variables are no longer needed; `scripts/check-env.mjs` no longer asks for them.
   Deploy the dashboard after step 1: its approval page calls `portal_tracking_status`.
   *Deployed; still to do: `VITE_APP_STORE_URL` once the app is public, then redeploy.*
6. EAS: `EXPO_PUBLIC_REVENUECAT_IOS_API_KEY` (RevenueCat's public App Store key,
   `appl_…`) for the production build environment, then a new MTDRB Go build. Without it
   the app shows "In-app purchase isn't set up in this build" and sells nothing.
7. Cancel any Paddle test subscriptions in the Paddle dashboard.

**Live database drift (December 2026 audit)**

A comparison of every function, policy, trigger, column, index and constraint of the live
database with one built from these migrations found that live had drifted:

* Six migrations had been applied to live on 17 October 2026 without being committed. They
  are now in `supabase/migrations/20261017*.sql`, recovered from
  `supabase_migrations.schema_migrations` byte for byte.
* The numbered migrations `001`-`007` had run on live after the dated hardening ones, which
  put back their tenant-wide policies on `plans`, `subscriptions`, `class_waitlist`,
  `trainer_schedule` and `tasks` (any staff login, a trainer too, could change plan prices
  and members' subscriptions), `updated_at` triggers on `invoices` and `vat_returns`, which
  have no such column (every invoice update failed: recording a payment, cancelling), and
  the old `get_*_metrics` bodies (they failed). Live's staff roles were
  owner/admin/manager/trainer/staff, so an employee could not be added. `expenses` needed a
  title that MTDRB Go never sends (every expense from the app failed) and a description
  the dashboard leaves out when it is empty.

`20261219090000_align_live_with_repo.sql` repairs all of it and changes nothing on a
database that never drifted; `supabase/tests/live_alignment.test.sql` recreates the drift
and checks the repair. Change the live database only through migration files committed
here, applied in filename order.

The migration history had drifted too: 20 migrations (`20261019090000` to `20261027090000`)
had been run on live without being recorded, and 21 were recorded under the time they were
applied instead of their file's version, so `supabase db push` would have refused to run
(and its suggested `migration repair` would have re-run them). On 17 December 2026, after
the three migrations above, `supabase_migrations.schema_migrations` was set to exactly this
repository's 68 files, by version and name (the 20 unrecorded ones with no statements,
since what ran is unknown). The schema itself was then compared again: every column,
constraint, function (with its grants), index, policy and trigger matches a database built
from these files. So `supabase db push` now applies only files added after
`20261220090000`. If a migration is ever applied another way (the Supabase MCP server's
`apply_migration` records the time it ran), record it under its file's version.

## Payment gateway (Paddle) and Edge Functions (retired)

New gyms no longer subscribe through Paddle (see "Pricing and billing" above). What
follows describes the integration as it was, for subscriptions it billed before.

Platform subscription billing (gym owners paying MTDRB for Starter/Pro
plans) goes through Paddle Billing, a merchant-of-record provider (Paddle
is the seller of record and handles VAT/sales tax compliance itself). This
replaced an earlier CrediMax integration whose CORS configuration could
not be gotten working reliably; see git history for that attempt.

- The checkout was entirely client-side: `Subscribe.tsx` loaded
  `https://cdn.paddle.com/paddle/v2/paddle.js` and called
  `Paddle.Checkout.open()` directly with a price ID. It was removed in December
  2026 (the web has no checkout), and the CSP in `vercel.json` /
  `nginx.conf.template` no longer allows Paddle's scripts or frames.
- `paddle-webhook` — public; receives Paddle's subscription event
  notifications, verifies Paddle's HMAC webhook signature (`Paddle-Signature`
  header). Only server-side code (this webhook and the `paddle-*` Edge
  Functions, using the service role) and the audited platform-owner RPCs may
  write `platform_subscriptions`; a tenant admin's browser may not (see
  `enforce_platform_subscription_self_service()` in
  `supabase/migrations/20261022120000_cancel_at_and_billing_only_writes.sql`).
  JWT verification disabled (`supabase/config.toml`) — Paddle calls this
  server-to-server, authenticated by its own signature, not a Supabase JWT.

This must be deployed (`supabase functions deploy paddle-webhook`, or via
the Supabase dashboard) whenever this repo is deployed to a new
environment — unlike the rest of this app, it runs server-side, not as
part of the frontend build.

Required **client-side** vars (`VITE_*`, safe to expose — Paddle client
tokens and price IDs are not secrets, the same way a Stripe publishable
key isn't):

- `VITE_PADDLE_CLIENT_TOKEN` — from Paddle's dashboard (Developer Tools →
  Authentication). Use the sandbox token while testing, the live token
  once approved for production.
- `VITE_PADDLE_ENVIRONMENT` — `sandbox` or `production`. Defaults to
  `sandbox` if unset — **set this explicitly for a real production
  deployment**, or checkout will silently run against Paddle's sandbox.
- `VITE_PADDLE_STARTER_PRICE_ID`, `VITE_PADDLE_PRO_PRICE_ID` — the price
  IDs from your Paddle catalog for the Starter and Pro plans.
- `VITE_CHECKOUT_ENABLED` — **the pause switch.** Sign-up and checkout are
  open to everyone by default as soon as the token and both price IDs are set;
  there is no invite-only mode. Set it to exactly `false` (case-insensitive) to
  pause new subscriptions: `/subscribe` then tells customers subscriptions are
  unavailable and the buttons are disabled. Anything else (unset, blank,
  `true`) leaves checkout open. `npm run build:deploy` (also what the Vercel
  and Docker builds run) checks it via `scripts/checkoutConfig.mjs`: it
  **fails** if checkout would be open while the token or either price ID is
  missing (set `VITE_CHECKOUT_ENABLED=false` to ship a deliberately paused
  build), or if the token doesn't match `VITE_PADDLE_ENVIRONMENT` (sandbox
  tokens start with `test_`); it **warns** when pausing, and when a Vercel
  production build still points at the sandbox. Docker builds must pass these
  as build args — the Dockerfile declares them.

Required Edge Function secrets (`supabase secrets set`, **not** `VITE_*`):

- `PADDLE_WEBHOOK_SECRET` — the notification destination's signing secret
  from Paddle's dashboard (Developer Tools → Notifications), used to
  verify `Paddle-Signature`.
- `PADDLE_STARTER_PRICE_ID`, `PADDLE_PRO_PRICE_ID` — the same price IDs as
  the `VITE_*` versions above; the webhook maps an incoming subscription's
  price ID back to a `plan_tier` with these, independently of the client.
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` — Supabase provides these
  automatically to every Edge Function; nothing to set.

**Pricing and currency.** Paddle's API lists the currencies it can bill in
(USD, EUR, GBP, JPY, AUD, CAD, CHF, HKD, SGD, SEK, ARS, BRL, CLP, CNY, COP, CZK,
DKK, HUF, ILS, INR, KRW, MXN, NOK, NZD, PEN, PLN, RUB, THB, TRY, TWD, UAH, VND,
ZAR): **BHD is not one of them**, nor are AED, SAR, KWD, OMR or QAR. USD is
offered in Bahrain, the UAE, Saudi Arabia, Kuwait, Oman and Qatar, so price in
USD (or EUR/GBP) and add per-country overrides in Paddle if you want local
figures. The displayed prices come from `VITE_STARTER_PRICE`, `VITE_PRO_PRICE`,
the two `VITE_*_EXTRA_LOCATION_PRICE` values and `VITE_PLATFORM_CURRENCY` - set
them to exactly what the Paddle prices charge. Paddle prices are immutable in
amount: to change a price, create a new one and update the `*_PRICE_ID` vars.
`scripts/seed-paddle-catalog.mjs` creates the catalog and takes the amounts from
`PADDLE_STARTER_PRICE`, `PADDLE_PRO_PRICE`, `PADDLE_STARTER_EXTRA_PRICE` and
`PADDLE_PRO_EXTRA_PRICE` (no defaults: they are a pricing decision). The
Paddle request shapes this integration uses (cancel `effective_from`, update
`items` + `proration_billing_mode`, `scheduled_change: null` to un-cancel, the
`subscription.*` event names) were checked against Paddle's API reference in
October 2026 and match.

Set up in Paddle's dashboard before this can go live: create the Starter
and Pro products/prices (sandbox first), point a webhook notification
destination at `paddle-webhook`'s deployed URL subscribed to at least
`subscription.created`, `subscription.updated`, `subscription.canceled`,
and confirm no trial period is configured on either price (nothing
sold on the web has a free trial, only the App Store plans — see
`supabase/migrations/20260909162346_revoke_self_service_trial_creation.sql`).

The webhook's event field names follow Paddle's published Billing API v2
documentation (`developer.paddle.com/webhooks`), which is public and
stable — but still run at least one real sandbox subscription through the
full flow (checkout → webhook → `platform_subscriptions` row → dashboard
access) before relying on this for real customer traffic.

## Database tests

The database rules are tested in SQL (`supabase/tests/*.test.sql`): row level
security and cross-tenant isolation (`tenant_isolation`), the platform console,
subscription and billing guards (`cancel_subscription`, `past_due_grace`,
`extra_locations`, `self_serve_entitlement`, `account_deletion`,
`multiple_taxes`), the names staff see of each other (`team_directory`), POS money (`pos_currency_decimals`) and the MTDRB Go side
(`trainers_portal_marketplace`, `marketplace_storefront`, `fitness_tracking`, and
`progress_performance`, which fails if `portal_progress` reads the log more than once or
two years of logs take 3 seconds). CI runs them on every
pull request in a throwaway Postgres 16; locally:

```
PGHOST=localhost PGUSER=postgres PGPASSWORD=... scripts/run-sql-tests.sh
```

The script **drops and recreates** its own database (`mtdrb_sql_tests` unless you
pass a name), so never aim it at a database you care about.

`database_health.test.sql` holds the whole schema to what the Supabase advisors
check, so a new table or function cannot bring the warnings back:

- **A function that writes is `VOLATILE`.** PostgREST runs a call to a `STABLE` or
  `IMMUTABLE` function in a read-only transaction, where any write (counting a rate
  limit with `check_rate_limit()` included) fails. `get_lockout_threshold()` was
  `STABLE` until December 2026, so the sign-in page never got a gym's own lockout
  setting and always used 5.
- **Every `UPDATE` and `DELETE` in a function has its own `WHERE`.** Supabase's API connects
  with the `safeupdate` extension loaded (`session_preload_libraries` of the `authenticator`
  role), which refuses one without, inside a function too: `UPDATE requires a WHERE clause`.
  pg_cron does not load it and neither does the test database, so such a function works
  everywhere except when it is called on live. Four did not until December 2026
  (`20270126090000_api_updates_need_where.sql`): the reminder emails' sender, the phone
  notifications' (two) and *Save* on the owner console's friend offer. For a table that holds
  one row, write `WHERE only_row`.
- **Rate-limit counters do not pile up.** `prune_rate_limits()` runs every hour
  (pg_cron, job `prune-rate-limits`) and deletes counters whose window started over two
  days ago; the longest window in use is one day, so raise it before using a longer one.
  The sign-in page's lockout lookup, which anyone can call, counts by a short hash of
  the email: a script cannot grow the table without end and no address is stored
  (`supabase/tests/platform_hygiene.test.sql`).
- **Every foreign key has an index** that starts with its columns, so deleting a
  member, product or sale does not scan the tables that point at it.
- **Policies call `(SELECT auth.uid())`**, not `auth.uid()`, so it is worked out once
  per statement instead of once per row.
- **One permissive policy per table, role and command.** A "manage" policy is split
  into `INSERT`, `UPDATE` and `DELETE` when the table already has a read policy.
- **`platform_subscriptions` has only a read policy.** The browser can read its own
  gym's plan and never write it; billing writes use the service role, and the owner
  console's `platform_*` functions are `SECURITY DEFINER`. The
  `enforce_platform_subscription_self_service` trigger still refuses such writes
  underneath, and the subscription tests check both layers.

These tests prove the **schema and migrations** on a plain Postgres with a small
stand-in for Supabase (`supabase/tests/support/supabase_shim.sql`). They do not
prove your hosted project. The same files could be pointed at a Supabase
**branch** (not production) after applying the migrations there - each runs in
one transaction and rolls back - but that has not been tried: the fixtures insert
into `auth.users` directly, which a real Supabase project may constrain. The
September audit's remaining live checks (a second tenant's real JWT against the
hosted API, storage buckets) still need doing by hand against a branch.

## Point of sale and currency decimals

POS amounts follow the sale's currency: 3 decimals for BHD/KWD/OMR/JOD/TND
(1 BHD = 1000 fils), 0 for JPY and similar, otherwise 2
(`public.currency_decimals()`, the same table as `src/utils/invoiceMath.ts`).
`20261022180000_pos_currency_decimals.sql` widens the POS money columns to
`numeric(12,3)` (existing values are unchanged) and rewrites
`complete_pos_sale()` / `return_pos_sale()` to round per currency, so apply it
**before** deploying the frontend: the new price inputs accept 3 decimals and
the old function would round them away. Sales recorded before it were rounded
to 2 decimals and stay as recorded. `src/utils/posMath.ts` computes the cart
preview the same way the database does; if you change one, change the other
and the shared golden cases in `src/utils/posMath.test.ts` and
`supabase/tests/pos_currency_decimals.test.sql`.

## Extra locations (paid add-on)

Every plan includes **one** location. Each additional branch is a paid
add-on: a second line item on the tenant's Paddle subscription whose quantity
is the number of extra locations (Starter +10 BHD/month, Pro +15 BHD/month by
default). Three pieces make it real, and all three must be in place:

- **Database** (`supabase/migrations/20261022090000_add_extra_locations.sql`):
  `platform_subscriptions.extra_locations`, and a `BEFORE INSERT` trigger on
  `branches` that refuses a branch beyond `1 + extra_locations` with SQLSTATE
  `LC001` (`location_limit_reached`). The limit lives in Postgres, so a direct
  REST insert cannot bypass the UI. `extra_locations` is service-role-only: a
  tenant admin cannot write `platform_subscriptions` at all.
  **Never limited:** gyms with no subscription row (the existing, untracked
  tenants), manual grants from `/superadmin` (`payment_provider = 'manual'`),
  and `enterprise`/`demo` tiers. Existing branches are never removed — a gym
  already over its limit just cannot add more.
- **Edge Function `paddle-manage-locations`**: a tenant admin (checked in
  Postgres from their own JWT) sets the absolute number of extra locations. It
  reads the subscription's current items from Paddle, replaces only the
  add-on item, and PATCHes with `proration_billing_mode`
  `prorated_immediately` when adding (the saved payment method is charged
  the prorated amount straight away) or `prorated_next_billing_period` when
  removing (credit from the next renewal). Deploy it with
  `supabase functions deploy paddle-manage-locations`. Redeploy
  `paddle-webhook` too: it now reads the add-on quantity and stores the
  **total** recurring amount (base + extras) in `amount`.
- **Paddle catalog**: one add-on product/price per plan.
  `PADDLE_API_KEY=... node scripts/seed-paddle-catalog.mjs --addons-only`
  creates them (add `--dry-run` first to inspect the request bodies; use
  `--addons-only` if Starter/Pro already exist so they are not duplicated).

Edge Function secrets (in addition to the Paddle ones above):

- `PADDLE_API_KEY` — a **server-side** Paddle API key (sandbox keys contain
  `_sdbx`). Never put it in a `VITE_*` variable.
- `PADDLE_ENVIRONMENT` — `sandbox` (default) or `production`.
- `PADDLE_STARTER_EXTRA_LOCATION_PRICE_ID`,
  `PADDLE_PRO_EXTRA_LOCATION_PRICE_ID` — the add-ons' **monthly** price IDs.
  Both functions read these; without them the webhook leaves
  `extra_locations` untouched and the manage function answers 503.
- `APP_ALLOWED_ORIGINS` — comma-separated app origins allowed to call the
  function from a browser (falls back to `PLATFORM_ALLOWED_ORIGINS`).

The price shown in the app (`VITE_STARTER_EXTRA_LOCATION_PRICE`,
`VITE_PRO_EXTRA_LOCATION_PRICE`) is display only, like the base plan prices:
what is charged is the Paddle add-on price, so change both together (Paddle
prices are immutable, so a new amount means a new price and a new ID).

**Unverified against a live Paddle account** (the `paddle-docs` MCP server was
not connected when this was written): the `PATCH /subscriptions/{id}` request
body, that an add-on price's `quantity` range is honoured per subscription
item, and the webhook's `items[]` shape for a two-item subscription. Before
real customers: in the sandbox, subscribe, add an extra location in the app,
and confirm (1) Paddle shows two items — plan ×1, extra location ×N — and
charged the prorated amount, (2) `platform_subscriptions.extra_locations` = N
and `amount` = base + N × add-on, (3) a branch beyond the limit is refused by
the database, (4) removing unused extras lowers the quantity at renewal.

**Out-of-order webhooks.** Paddle can deliver events late or out of order. The
webhook stores the `occurred_at` of the newest event it has applied
(`platform_subscriptions.paddle_event_at`, migration
`20261022200000_paddle_event_ordering.sql`) and ignores any older one, so a late
"active" can no longer overwrite a newer cancel or past-due. The check is
repeated inside the `UPDATE`, so two events racing cannot both win. Events with
the same timestamp are applied (a redelivery is harmless); an event with no
`occurred_at` is applied as before.

## Upgrading from Starter to Pro

A tenant admin on Starter upgrades from Settings → Billing ("Upgrade to Pro"; the
Analytics upgrade page links straight to it). The gym keeps its subscription:
Paddle swaps the plan on it and charges the **prorated difference to the card on
file immediately**. The dialog shows that amount and the new monthly price before
the button, so nothing is charged without the admin seeing it.

- **Edge Function `paddle-change-plan`** — `{ "action": "preview" }` calls
  Paddle's `PATCH /subscriptions/{id}/preview` and returns the amount charged
  today (the immediate transaction's grand total, falling back to
  `update_summary`) and the new recurring price; nothing is applied.
  `{ "action": "upgrade" }` sends the same complete item list to
  `PATCH /subscriptions/{id}` with `proration_billing_mode: "prorated_immediately"`
  and `on_payment_failure: "prevent_change"`, so a declined card leaves the
  subscription exactly as it was. The item list is built from Paddle's own copy
  of the subscription: the Starter price becomes the Pro price, any extra
  locations move to the Pro add-on price **at the same quantity**, and anything
  else on the subscription is kept. The price IDs come from the secrets, never
  from the request. The caller must be the gym's admin (checked in Postgres from
  their own JWT). Previews are limited to 30 an hour per gym and upgrades to 10.
- **Idempotent.** If Paddle already shows Pro (a double click, a retry, an
  upgrade whose record never saved) the function charges nothing and just repairs
  `platform_subscriptions`. Like the other billing functions it saves `plan_tier`,
  `amount`, `currency` and `extra_locations` itself and `paddle-webhook` does the
  same from `subscription.updated`; both read the same items, so they agree.
- **Who can upgrade.** Only a self-service (Paddle) subscription that is `active`,
  not set to cancel, and on the configured Starter price. Past-due gyms are told
  to fix the card first; manual grants and enterprise plans are changed from the
  owner console; annual prices are refused until annual price IDs are configured.
  There is no downgrade here.
- **Setup.** Deploy with `supabase functions deploy paddle-change-plan`. It uses
  `PADDLE_API_KEY`, `PADDLE_ENVIRONMENT`, `PADDLE_STARTER_PRICE_ID`,
  `PADDLE_PRO_PRICE_ID`, `APP_ALLOWED_ORIGINS` and, for gyms that already pay for
  extra locations, `PADDLE_PRO_EXTRA_LOCATION_PRICE_ID`. If that last secret is
  missing the function refuses (rather than drop a gym's paid locations).
- **Confirm in the sandbox before live.** The request shapes were checked against
  Paddle's API reference, but the preview's `immediate_transaction` /
  `update_summary` fields are read defensively; run one Starter subscription
  through the upgrade and compare the amount in the dialog with the transaction
  Paddle creates.

## Billing tab: payment method and invoices

Settings → Billing shows the gym's plan, the card on file and the invoices issued
so far. The plan comes from the `platform_subscriptions` row; the card and invoices
come from Paddle through a read-only Edge Function, and the card is changed on
Paddle's own hosted page (the app never handles card numbers).

- **Edge Function `paddle-billing-info`** — `{ "action": "overview" }` reads the
  Paddle subscription (`GET /subscriptions/{id}`: `management_urls.update_payment_method`)
  and its transactions (`GET /transactions?subscription_id=…`), and returns the card
  brand, last four digits and expiry of the newest captured payment, the update link
  and the invoice list (number, date, amount, status). `{ "action": "invoice",
  "transaction_id": "txn_…" }` returns a one-hour download link for one PDF
  (`GET /transactions/{id}/invoice`). The caller must be the gym's admin (checked in
  Postgres from their own JWT); the only thing that scopes what is read is the gym's
  own stored Paddle subscription ID, and an invoice request for a transaction that
  belongs to any other subscription is answered exactly like a missing one. Only the
  fields the screen shows leave the function (no customer name, email or address).
  Overview is limited to 60 requests an hour per gym and invoice links to 30.
- **Setup.** Deploy with `supabase functions deploy paddle-billing-info`. It uses
  `PADDLE_API_KEY`, `PADDLE_ENVIRONMENT` and `APP_ALLOWED_ORIGINS`; nothing new to set.
- **What a gym sees.** Self-service (Paddle) gyms get the card, an "Update payment
  method" link that opens Paddle's page in a new tab (with a Refresh button for when
  they come back), and a table of invoices with a PDF download for each paid one.
  Plans granted from the owner console have no card or invoices, so they see a short
  explanation instead. Non-admin staff see only the plan.
- **Confirm in the sandbox.** The request shapes were checked against Paddle's API
  reference, but `payments[].method_details.card` and `management_urls` are read
  defensively; after a sandbox checkout, confirm the card shows as expected, the
  update link opens Paddle's page, and an invoice PDF downloads.

## Cancelling a subscription

A tenant admin cancels from Settings → Billing. Cancelling is **scheduled in
Paddle for the end of the period already paid for**: the gym keeps full access
until then, is not billed again, and can change its mind ("Keep subscription")
before that date. When the date arrives Paddle sends `subscription.canceled`,
`paddle-webhook` sets the row to `cancelled`, and access ends.

- **Edge Function `paddle-cancel-subscription`** — `{ "action": "cancel" }`
  calls Paddle's `POST /subscriptions/{id}/cancel` with
  `effective_from: "next_billing_period"`; `{ "action": "resume" }` removes the
  scheduled cancellation (`PATCH /subscriptions/{id}` with
  `scheduled_change: null`). It asks Paddle first and records
  `platform_subscriptions.cancel_at` only after Paddle accepts, so the app can
  never show "cancelled" while Paddle keeps billing. The caller must be the
  gym's admin (checked in Postgres from their own JWT); it is idempotent and
  rate-limited. Deploy with `supabase functions deploy paddle-cancel-subscription`
  and redeploy `paddle-webhook`. It uses the same secrets as
  `paddle-manage-locations` (`PADDLE_API_KEY`, `PADDLE_ENVIRONMENT`,
  `APP_ALLOWED_ORIGINS`); nothing new to set.
- **The row's `status` stays `active` while a cancellation is pending**, so
  access continues through `is_tenant_entitled()` / `current_period_end`. The
  webhook reads Paddle's `scheduled_change` into `cancel_at`, and if Paddle
  reports no `next_billed_at` it uses the cancel date (or the billing period's
  end) as `current_period_end`, so an active row never has "no end" (which the
  entitlement check treats as access for ever).
- **Tenants can no longer write `platform_subscriptions` from the browser**
  (`20261022120000_cancel_at_and_billing_only_writes.sql`). The old in-app
  cancel flipped the row's status without telling Paddle: the customer kept
  being billed and the next webhook set the row back to `active`. **Order
  matters:** apply the migration first (Settings now reads `cancel_at`; against
  a database without it that query fails and Settings would show the gym as
  Free), then deploy the two functions, then the frontend. Between the
  migration and the new frontend the old Cancel button shows an error instead
  of cancelling, so keep that gap short.
- **Not self-service:** access granted by the platform owner (`manual`) has
  nothing in Paddle to cancel. Settings hides the cancel option for it; the
  owner revokes it from `/superadmin`.
- **Unverified against a live Paddle account** (the `paddle-docs` MCP server
  was not connected when this was written): the `cancel` and `PATCH` request
  bodies, and the `scheduled_change` / `next_billed_at` fields on the
  subscription entity for a cancel-at-period-end. In the sandbox: subscribe,
  cancel in the app, and confirm (1) Paddle shows the subscription as set to
  cancel on the period end date, (2) `cancel_at` is that date and `status` is
  still `active`, (3) "Keep subscription" clears both, (4) when the date
  passes (use Paddle's sandbox to advance the clock, or cancel with a short
  period) the row becomes `cancelled` and access ends.

## Refunds (14-day money-back guarantee)

The Refund & Cancellation page promises a full refund of the first payment (and
anything added in that period, such as extra locations) if the gym asks within 14
days; later renewals are not refundable. Requests come to `legal@mtdrb.net`
(change the address in `src/pages/Legal.tsx` if you prefer a support mailbox).
The app has no refund button on purpose: refunds are money leaving your account,
so a person does them.

To process one: find the transaction in Paddle (Transactions), confirm it is
inside the 14 days and the email matches the gym, and refund it in full
(Paddle → the transaction → Refund). **A refund does not cancel the
subscription.** Also cancel it immediately in Paddle (Subscriptions → Cancel →
immediately), otherwise it renews. `paddle-webhook` then sets the gym to
`cancelled` and its access ends, as the policy says. Remind the customer to
download their data first (Settings → Data & privacy); if they ask you to
delete it as well, they can delete the gym themselves.

Paddle is the merchant of record and also gives buyers its own refund rights, so
a customer may go to Paddle directly; refunds issued there show up in your Paddle
dashboard, but they do not cancel the subscription either, so check
Subscriptions for refunded-but-active ones from time to time.

## Deleting an account (right to erasure) and exporting data

**Settings → Data & privacy.** A gym admin can (a) download everything in the gym
as one JSON file, (b) download everything held about one member (for that
member's own data request), and (c) permanently delete the gym. Anyone else can
delete just their own account. Both deletions ask the person to type the gym's
exact name (or their email) first.

- **Edge Function `delete-account`** — `{ "scope": "gym" | "me", "confirm": "..." }`.
  The caller is resolved from their JWT (nothing about identity comes from the
  request body). For `gym` it **cancels a live Paddle subscription immediately
  first** (`POST /subscriptions/{id}/cancel`, `effective_from: "immediately"`)
  and deletes nothing if Paddle refuses, so a gym is never billed for something
  that no longer exists; then one database transaction
  (`account_delete_gym()`) deletes the gym and its staff accounts; then the
  uploaded files are removed from the six storage buckets (best effort, reported
  to the caller). Platform-owner accounts are refused. Rate limited to 5
  attempts an hour per person. Deploy with
  `supabase functions deploy delete-account`; it uses the same secrets as
  `paddle-cancel-subscription` (`PADDLE_API_KEY`, `PADDLE_ENVIRONMENT`,
  `APP_ALLOWED_ORIGINS`). Redeploy `paddle-webhook` too: it now ignores the
  cancellation event that arrives after a gym is gone instead of failing and
  being retried for days.
- **Migration `20261024090000_self_service_account_deletion.sql`**:
  `account_delete_gym()` and `account_delete_user()`, callable by the service
  role only. They reuse the owner console's deletion rules (returns are removed
  before sales, a leaving user's records are handed to another admin, a gym's
  only admin must delete the gym instead). The audit row they write holds only
  internal ids and counts - no email, no gym name.
- **What survives a deletion:** the anonymous audit row, payment records held by
  Paddle, and copies in Supabase's backups until they expire. The privacy policy
  says so.
- **A test keeps this honest:** `supabase/tests/account_deletion.test.sql` fails
  if any table with a `tenant_id` column stops cascading from `tenants`, so a
  future table cannot silently survive a gym's deletion. When you add a storage
  bucket, add its `<folder>/<tenant id>/` prefix to
  `supabase/functions/_shared/tenant-storage.ts`.
- **The export reads through row level security**, so it can only ever contain
  the signed-in gym's rows. Tables it cannot read are listed under `errors` in
  the file rather than skipped silently. Internal platform tables are excluded.
- **Unverified against a live Paddle account:** the immediate-cancel request
  body. In the sandbox, subscribe, delete the gym, and confirm Paddle shows the
  subscription cancelled and the gym is gone.

## Failed renewal payments (grace period)

When a renewal charge fails Paddle emails the customer and retries for a while
(subscription status `past_due`). The gym keeps access for **7 days** from the
first failure instead of being locked out at once:

- `paddle-webhook` stores `past_due` and sets
  `platform_subscriptions.grace_until` (now + `PAST_DUE_GRACE_DAYS`, in
  `supabase/functions/_shared/paddle-subscription.ts`) when the subscription
  *first* goes past due. Paddle's later retry events keep the original date, so
  retries cannot extend the grace; a recovered payment returns the row to
  `active` and clears it.
- Access follows `grace_until` in both `is_tenant_entitled()` (database) and
  `isSubscriptionEntitled()` (app): `past_due` with no future grace date means
  no access. When the date passes, or Paddle gives up and sends
  `subscription.canceled`, access ends.
- A banner in the app shell tells the gym to update its payment method before
  the date; Settings shows "Payment failed" and still offers Cancel. Migration:
  `supabase/migrations/20261022150000_past_due_grace.sql` (apply before
  deploying the webhook and frontend).
- Choose the grace length with Paddle's own retry schedule in mind (Dashboard →
  Billing → Retries): if Paddle stops retrying sooner than 7 days it cancels the
  subscription and access ends then.
- The owner console shows a gym inside its grace period as **Payment failed**
  (its own access state, filter and overview tile; migration
  `20261022210000_console_past_due_state.sql`). It counts as having access and as
  billed through Paddle, so "Grant access" refuses to overwrite it while Paddle is
  still retrying the card. After the grace date it shows "No access".
- **Unverified against a live Paddle account:** that a failed renewal arrives as
  `subscription.past_due` / `subscription.updated` with `status: "past_due"`.
  In the sandbox, use a card that fails on renewal and check the row goes
  `past_due` with a `grace_until` 7 days out, then `active` with it cleared when
  a retry succeeds.

## Self-serve sign-up (public launch)

Anyone can now sign up, create a gym and pay without the owner. The path is:

1. `/signup` creates the Supabase Auth user (gym name and full name travel in
   the user's metadata). With **Confirm email** on — required, see below — no
   session exists yet, so the page shows "check your email" with a resend button
   (60 s cooldown).
2. The confirmation link lands on `/welcome` (`src/pages/Welcome.tsx`), which
   calls `ensureGym()` (`src/utils/ensureGym.ts`): it reuses an existing
   membership or creates the gym through `create_tenant_with_membership` as its
   admin, using the gym name from signup. It is safe to repeat (retry, second tab).
   A signed-in user with no gym is sent to `/welcome` from anywhere in the app.
3. `/welcome` continues to `/subscribe`; Paddle checkout opens
   (`VITE_CHECKOUT_ENABLED` — see the Paddle section); the webhook writes the
   subscription row and the gym gets access. The owner is not involved.

**Database rule (migration `20261023090000_new_gyms_need_a_subscription.sql`).**
A gym with no `platform_subscriptions` row used to count as entitled so that gyms
from before the subscription system were not locked out. That would let a
self-serve sign-up skip checkout and write through the API for free, so the
rule is now: no row = entitled **only** for gyms listed in
`legacy_unbilled_tenants`. The migration lists every gym that exists today, has
no subscription row and was created before 2026-09-09 (when the entitlement
check was introduced). Review that list before applying to production:

```sql
select t.id, t.name, t.created_at from public.tenants t
where t.created_at < timestamptz '2026-09-09 00:00:00+00'
  and not exists (select 1 from public.platform_subscriptions s where s.tenant_id = t.id);
```

A gym created since then with no row is treated as unpaid. To grandfather one by
hand, insert its id into `legacy_unbilled_tenants` as the service role; the table
is closed to every browser role. An unpaid new gym is also limited to one
location. (The owner console still lists such a gym as "awaiting activation" and
can still comp it, and *Invite a gym* remains available as a concierge path.)

**Supabase Auth settings the owner must set** (Supabase dashboard — these are not
in the repo and the app cannot check them):

- Authentication → Providers → Email: **Confirm email ON**. Without it anyone
  can register with someone else's address.
- Authentication → URL Configuration: **Site URL** = the production URL, and add
  `<production URL>/welcome` and `<production URL>/me` (and the preview URL pattern
  if you test there) to **Redirect URLs**. `/me` is where the "Email me a sign-in
  link" button on the sign-in page returns to. A confirmation link to an unlisted URL falls back to the
  Site URL and the user lands on the wrong page.
- Authentication → SMTP: configure **custom SMTP**. Supabase's built-in mailer is
  heavily rate-limited (a handful of emails per hour) and meant for testing; at
  launch sign-ups would silently stop receiving their confirmation email.
- **CAPTCHA (Cloudflare Turnstile): leave it off in Supabase for now.** Supabase asks
  every caller for a token once it is on, and MTDRB Go's own email sign-in, sign-up and
  password-reset forms have no challenge to solve, so turning it on locks app users out.
  Supabase's rate limits and the per-account lockout protect these forms meanwhile. The website is ready for it:
  every form that signs in, signs up, resends, resets or checks a password renders a
  Turnstile challenge when a site key is set. Once an app build that sends a token is
  what people have, set it up in this order:
  1. Cloudflare dashboard → Turnstile → add a widget for your production domain
     (and `localhost` if you test there). Copy the **site key** and **secret key**.
  2. Set `VITE_TURNSTILE_SITE_KEY` (Vercel env / Docker build arg) and redeploy.
  3. Supabase → Authentication → Attack Protection → enable CAPTCHA, provider
     Turnstile, paste the **secret key**.
  Set **both or neither**. Supabase enforces the check on every one of those
  calls, so enabling it in Supabase without the site key deployed locks everyone
  out of signing in; the site key without Supabase enforcement is harmless but
  protects nothing. The CSP in `vercel.json` / `nginx.conf.template` already
  allows `challenges.cloudflare.com`. A production Vercel build without the key
  prints a warning. Also review Authentication → Rate Limits.
- Authentication → Email Templates: paste the five emails in `supabase/templates/`, each in English
  and then in Arabic. Change the file first, then the screen, so that there is one copy.

  | In Supabase | File | Subject | Who gets it |
  |---|---|---|---|
  | Confirm signup | `confirm-signup.html` | `Confirm your MTDRB account / أكّد حسابك في MTDRB` | everyone who signs up: gyms and personal trainers on this site, and customers and trainers in MTDRB Go (whose link opens the app). So it must not say "your gym" or "choose a plan". Someone who asks for a sign-in link before confirming gets this one too |
  | Invite user | `invite-user.html` | `You're invited to MTDRB / دعوة للانضمام إلى MTDRB` | a gym or trainer invited from the owner console (`.Data.business_name` holds its name) and a team member invited from Team & roles (`.Data` is empty): the text has a sentence for each |
  | Magic link | `magic-link.html` | `Your MTDRB sign-in link / رابط الدخول إلى MTDRB` | "Email me a sign-in link", on the sign-in page and on the AI apps' approval page |
  | Change email address | `change-email.html` | `Confirm your new MTDRB email / أكّد بريدك الجديد في MTDRB` | a new address typed in Settings; the old address gets it too while *Secure email change* is on |
  | Reset password | `reset-password.html` | `Reset your MTDRB password / إعادة تعيين كلمة مرور MTDRB` | "Forgot password" on the site and in the app, and the owner console's *Send password reset* |

  They are Go templates, so `{{ if }}` works. Leave link tracking off at the mail provider: it
  rewrites the links, and a rewritten one signs nobody in.

**Not built, and worth knowing before launch**

- No free trial without a subscription: a new gym must subscribe in MTDRB Go to use
  the product, and the first 7 days of that are free (Apple's introductory offer).
- Account deletion and data export exist (see "Deleting an account").
- A user who signs up and never confirms leaves an unconfirmed Auth user and no
  gym — nothing to clean up on the app side.

## Gym set-up wizard and dashboard tour

**The wizard** (`/onboarding`, `src/pages/Onboarding.tsx`, one component per step in
`src/components/onboarding/`) is for the admin of a gym with an active plan: gym details
and tax, main location and opening hours, team, first membership plans, member import,
check-in, marketplace listing, and connecting members to MTDRB Go.

- **When it opens.** Signing in, opening the dashboard (`AuthSetup`) and `/subscribe`
  all ask `needsGymOnboarding()` (`src/api/onboarding.ts`). It is false for other staff,
  a personal trainer's business and a gym without a plan, and also when the check fails or
  takes over four seconds: a slow read never keeps someone out of the dashboard. The front-desk
  screen is never interrupted. The wizard never creates a business.
- **Where it is remembered.** On the gym, so any admin can continue it and nobody is asked
  twice: `gym_settings.metadata.setup` holds `onboarding_step` (where to pick up),
  `onboarded_at` (finished or skipped) and `onboarding_skipped`. Gyms set up by the earlier
  wizard count as done (`setup.configured_at` with no step, or the old
  `onboarding_completed` flag, which is no longer written). No migration.
- **What it saves.** Each step saves as it is left; every step but the first can be
  skipped, and so can the whole wizard. Opening hours go into
  `branches.metadata.business_hours`, the shape Branches edits; `tenants.metadata` is merged,
  never replaced; staff are invited through `invite-staff` to an address the admin typed; a
  plan is created only for a length that was given a price (30, 90 or 365 days); the logo goes
  to the `gym-logos` bucket and is shown at the top of the sidebar. A failed save is shown
  and the wizard stays on the step; going back, to another step or out asks first when
  something typed is not saved.
- After it is done the wizard stays open to the admin from the dashboard checklist
  ("Open the set-up guide") and `/onboarding?step=<id>`. Changing the gym's details then never
  puts a step back on record, which would send a gym the old wizard set up through it again.

**The tour.** A person who has not been asked yet is offered a short tour on the dashboard:
one card at a time beside the sidebar links they have and the search box. Either answer is
remembered for that person (`user_metadata.tour_seen_at` and this browser), and Profile can
start it again. It is a preference only: nothing is decided from it.

**Trying it without a backend.** `sessionStorage["mtdrb.demoSetup"] = "new"` makes the demo
gym one that has only just subscribed (`src/mocks/demoSetup.ts`; `useDemoNewGym()` in
`e2e/helpers.ts`).

## Gym configuration (region, currency, tax)

Each gym configures itself in the setup wizard (first step) and afterwards in
**Settings → Business & tax**: country, currency, timezone, whether it charges
sales tax and under what name/rate/registration number, whether the prices it
enters include tax, and business details printed on receipts. Nothing is
hard-coded to a country: choosing a country only *suggests* a currency, timezone
and the usual standard tax rate (`src/config/regions.ts`; rates are a starting
point, not tax advice, and the owner can change every value).

- **Storage** needs no migration: the existing `gym_settings.currency`,
  `vat_enabled`, `vat_rate` columns plus `metadata.general.{country,timezone}`,
  `metadata.tax`, `metadata.business` and `metadata.setup.configured_at`.
  `src/config/gymConfig.ts` is the only code that reads or writes them, and a
  save merges into the stored metadata so other keys are kept. `vat_rate` is
  `numeric(5,2)`, so rates have at most two decimals (7.5 is fine).
- **No time zone saved** (or one that does not exist) means `Asia/Riyadh`, everywhere:
  `DEFAULT_TIMEZONE` in the dashboard and `public.fitness_time_zone()` in the database,
  which bookings, check-in, expiry, activity, goals and the customer's log all use. It is
  a constant, not a setting, because the two sides have to agree on what day it is.
- **Env defaults** (`VITE_DEFAULT_CURRENCY`, `VITE_DEFAULT_VAT_RATE`,
  `VITE_DEFAULT_COUNTRY_CODE`) now only seed a gym that
  has not configured itself. For a global product leave them unset: a new gym is
  then pre-filled from the country its browser timezone points to.
- **Everything else follows the gym's own values**: invoice and expense
  defaults, POS products and receipts, the VAT dashboard, dashboards (day and
  month boundaries use the gym's timezone), and money decimals (BHD/KWD/OMR 3,
  JPY 0, otherwise 2).
- **Several taxes.** A gym can list up to five taxes (a service charge and VAT;
  GST and a provincial tax). Each has a name, a rate, and an optional "charged on
  top of the taxes above" (compound) flag. Everything that multiplies - invoices,
  expenses, POS products and `complete_pos_sale()` - still uses ONE combined rate
  (`gym_settings.vat_rate`, which is `numeric(5,2)`, so the taxes together must
  come to a rate with at most two decimals; the form says so if they don't).
  What is new is a snapshot of how each invoice's and POS sale's tax splits
  between the taxes (`tax_breakdown`, set when the document is created and never
  rewritten when the gym later changes its taxes). Receipts, the invoice summary
  and the VAT dashboard ("Tax collected, by tax") show it. The split is
  `src/utils/taxMath.ts` in the browser and `allocate_tax_breakdown()` in SQL;
  `taxMath.test.ts` and `supabase/tests/multiple_taxes.test.sql` share identical
  golden cases. **Order matters:** apply `20261024120000_multiple_taxes.sql`
  BEFORE deploying the frontend - invoice creation writes `tax_breakdown`, which
  fails against a database without the column.
- **Not covered**: the interface is English/Arabic only; no tax-authority
  e-invoicing (e.g. ZATCA, FTA); expenses record one VAT amount, not a per-tax split. Zakat is an annual levy on
  the business, not a tax added to each sale, so it is deliberately not modelled
  here.
- **Shop (POS) tax in the VAT dashboard**: "VAT collected" (total, monthly and
  per tax) = paid invoices + completed POS sales - tax refunded on POS returns.
  Voided sales and cancelled returns are ignored. A return stores the
  tax it gave back (`pos_returns.vat_total` and a per-tax `tax_breakdown`,
  written by `return_pos_sale()`): each returned line's tax pro rata to the
  quantity, the final return of a line taking exactly what is left, so the
  refunds of a sale add up to the tax it charged; it counts in the month the
  return was made. Apply `20261024230000_pos_return_tax.sql` BEFORE the frontend
  (it adds the columns the dashboard reads and backfills earlier returns with
  the same pro-rata arithmetic). Logic and tests: `src/utils/posVat.ts`,
  `supabase/tests/pos_currency_decimals.test.sql`. This is a working figure for the gym, not a filed
  return - check it with the gym's accountant.

**Setup checklist.** The admin of a gym that has not finished the basics sees a "Get
your gym set up" card on the dashboard: region and tax, logo, a plan, the team, a member,
a class, check-in (a credential made or a visit recorded), a published marketplace listing
and an invoice. A personal trainer's list is a package, a client, a session and the
listing. The card lists only the steps still to do and counts the rest ("7 of 9 done"). Each
tick is computed from real data, not stored; the card hides itself when
everything is done or when dismissed (remembered per business in that browser only).

**The dashboard's first page** goes from today outwards: the steps still to do, who is in and
today's next five classes (`LiveKPITracker`), who needs attention, what is owed
(`fetchMoneyOwed()`, by Billing's own rule and only for staff who may see money), then the month.
**Members** opens on the full list with the totals in one line; the change since last month is
under Analytics.

**Look.** The dashboard uses MTDRB Go's typefaces (`src/assets/fonts`), the GO mark
(`src/components/GoMark.tsx`) and one main colour, `accent` / `on-accent`: Carbon on light and
white on dark (variables in `src/index.css`). Blue is only for a state or a chart. On a page
that is light whatever the theme, use `carbon` with white instead: `accent` turns white in dark mode.

## Membership plans and expense categories

**Membership plans.** The Plans page (admin) defines plans: name, price and
duration in days. Members are now actually put on them:

- **Add Member** has a "Membership plan" section (shown once the gym has an
  active plan): choose a plan, optionally change the price (a discount, or 0).
- **Renew or change plan** (the refresh icon on a member row, employee and
  above) puts an existing member on a plan. If they are still paid up, the
  default is to continue from the day after their current end date, so no paid
  day is lost; a lapsed member starts today and is reactivated. A suspended
  member keeps their suspension.
- A plan of N days gives exactly N days of access: start to start + N - 1. The
  expiry date is the last day the member may enter (the door readers use it).
  "Today" and every date here are in the gym's own timezone.
- It all runs in `assign_member_plan()` (migration
  `20261025090000_membership_plans.sql`), which sets `members.plan_id`,
  `membership_type` (the plan's name), `expiry_date` and the price paid
  (`metadata.membership_price`). A plan must be active and belong to the gym;
  deleting a plan just leaves its members without one.
- The Plans page's "members on this plan" now comes from `plan_member_counts()`
  (active/trial members whose expiry has not passed); the old stored
  `plans.members_count` column is no longer used.
- **The sale is recorded with it.** Unless "Record the payment" is unticked (or
  the price is 0), applying a plan also creates a **paid membership invoice**,
  in the same transaction as the plan change: net, tax and total follow the gym's
  tax settings (price inclusive of tax, or tax added on top, split per tax in
  `tax_breakdown`), dated in the gym's calendar, with the payment method chosen
  in the dialog. So revenue and the VAT dashboard include every renewal. It does
  not talk to a card terminal or Paddle - it records money the gym has taken.
  Migrations (apply in this order, all BEFORE deploying the frontend):
  `20261025090000_membership_plans.sql`, `20261025100000_money_columns_three_decimals.sql`,
  `20261025110000_plan_invoice.sql`.

**Three-decimal currencies (BHD, KWD, OMR, JOD, TND).** Invoices, expenses,
plan and class prices, trainer rates, VAT returns and subscriptions were stored
with two decimals, so a Bahraini invoice of 20.505 BHD was saved as 20.51 and its
VAT drifted from the line items. `20261025100000_money_columns_three_decimals.sql`
widens them to three decimals (nothing is lost; existing values are kept as they
are). Only gyms in those currencies see a difference.

**Expense categories.** Settings > Business & tax has an "Expense categories"
editor: owners add categories of their own (up to 30, 40 characters each) next
to the standard ones (Salaries, Rent, Utilities, ...). They are saved in
`gym_settings.metadata.expenses.categories` (no migration; `src/config/
gymConfig.ts` reads and writes them) and an expense stores the category as
plain text, so reports group by the name. Removing a custom category does not
change expenses that already use it.

**Still fixed by design:** staff roles (admin / employee / trainer - they decide
what the database allows), the payment-method list (accounting and reports
depend on it), and the interface languages (English and Arabic).

## Landing page

`/` is `src/components/landing/`, made to the *MTDRB GO brand guidelines* (2027, v2.0):
Carbon, Sand and Chalk, Inter and IBM Plex Sans Arabic, GO for the people who train first,
then coaches, then gyms. Its look is all in `landing.css`, under `.go`, so none of it reaches
the dashboard. The fonts and the GO mark are in `assets/`; the fonts are cut down from the
open-licensed originals, whose licences are beside them.

- **Phone screens** (`AppScreens.tsx`). Food, a coach's day and a gym's day are the app itself
  (`public/screens/app-*.webp`, "Pricing and billing"). Today, Log by chat, a class and
  Progress are drawn in HTML after the guidelines' reference screens, with drawn pictures
  behind them, and the footer says so. The guidelines want captures of the released app: save
  one as `public/screens/app-<name>.webp` and `-ar`, show it with `Capture`, and correct that
  line in the footer.
- **Dashboard pictures** (`public/screens/<view>.webp`, `-ar` for Arabic, `-1440` for smaller
  windows) are this dashboard in the demo mode (`npm run dev`), dark, 1440 px wide at 2x and
  cut to 2880x1690, above the signed-in name. Take them again when those screens change.
- **Link preview** (`public/screens/og-home.jpg`, 1200x630, named in `index.html`) is the page's
  first screen. Every address on the site shares it, a trainer's `/s/…` links included, except a
  business's page and an invite, which `api/` gives their own ("Public pages", "Invites and
  friends").
- **Weight.** A first visit on a phone downloads about 500 KB before any scrolling, most
  of it the site's shared code. Keep pictures lazy and the dashboard's at the size the
  window needs.
- **What it says** has to be true of the app today: no testimonials, results, food counts,
  launch date or comparison with others. "Control the Game." stays in English only on the
  English page; the Arabic line is the guidelines' proposal and needs a native reader's yes.

## Performance: first load and very large member lists

**First load.** This work cut the code a visitor downloads on the landing page from
about 287 KB to 214 KB gzipped (the animation engine, 18 KB of that, arrives after the
first paint). It has grown with the app since, to about 310 KB in December 2026; the
page's own weight is under "Landing page". Done by:
- removing an unused UI library (`@mui/material` and its Emotion packages: it only
  wrapped the app in a provider and no component used it);
- loading the Arabic text on demand (`src/i18n.ar.ts`; English stays in the main
  file and is the fallback; the app waits for Arabic before it first renders if
  that is the reader's language, so there is no flash of English);
- the slim `m` form of the animation library with `<LazyMotion>`;
- `jsPDF` (about 120 KB) loads only when someone exports a PDF, so every screen with
  a CSV export no longer carries it;
- the calendar and the chart-heavy analytics tabs (members, billing, trainers,
  tasks, classes) load when that tab is first opened: Members 255 -> 61 KB,
  Billing 174 -> 58 KB, Trainers 137 -> 20 KB, Classes 515 -> 246 KB (raw);
- stable libraries (React, Supabase, i18next) in their own files, so a returning
  visitor re-downloads only the app's small own code after a deploy.
Analytics and Insights are chart pages by nature (the charting library is about
104 KB gzipped) and still load it.

**Members list.** The page used to download every member and filter in the
browser. It now fetches one page at a time with the search and filter applied in
the database (`src/api/memberList.ts`): search is per word across first name, last
name, email and phone; the headline numbers are head-only counts; the CSV export
reads every member page by page (it was silently cut off at 1,000 rows).
Apply `20261027090000_members_search_indexes.sql` for big gyms (trigram indexes
for the search, name-order and newest-first indexes). Measured on 180,000
members for one gym: first page 26 ms -> 0.1 ms, a two-word search 135 ms ->
6 ms, a phone-digits search 109 ms -> 8 ms. The page works without the migration,
just slower on large tables. Still reading all members (a few columns, not the
whole row): the Members analytics tab, and pickers that list members.

## Team and custom roles

Until now a gym's staff were admin / employee / trainer. **Settings > Team &
roles** (admins only) now lets an owner invite staff by email and give each person
a built-in role or a **custom role** of their own ("Front desk", "Accountant",
"Coach"), choosing exactly what that role may do.

**Permissions** (the database's `staff_permission_catalog()`; mirrored in
`src/config/staffPermissions.ts`):

| Permission | What it covers |
|---|---|
| `members.manage` | add / edit / remove members and subscriptions, put them on plans, book them into classes |
| `billing.view` | see invoices, expenses, VAT, revenue figures and their files |
| `billing.manage` | create / change invoices and expenses (includes `billing.view`); needed to record a payment with a plan |
| `pos.use` | sell, process returns, see sales |
| `pos.manage` | products, categories, stock |
| `classes.manage` | classes, bookings, trainer schedules |
| `trainers.manage` | trainer records and documents |
| `attendance.manage` | check members in/out, the scanner screen, member credentials |

**How it stays safe**

- A custom role sits on a built-in **tier** (employee or trainer) and can only
  *narrow* it. Every existing row-level-security rule is unchanged; the new
  `RESTRICTIVE` policies are ANDed with them, so a custom role can never do
  something its tier couldn't. A person with no custom role (everyone today) is
  unaffected: `has_permission()` returns true for them and the old policies decide.
- Only a gym **admin** can create, edit or delete roles or move people between
  them (`staff_role_save`, `staff_role_delete`, `staff_set_role`, `staff_remove`;
  the role tables have no write privileges for the browser). An admin never holds
  a custom role, so the owner can't lock themselves out, and an admin can't change
  or remove themselves.
- The `SECURITY DEFINER` functions that touch finance, the shop, attendance or
  plans check the permission themselves (they bypass RLS): `complete_pos_sale`,
  `return_pos_sale`, `adjust_pos_inventory`, `attendance_scan`,
  `attendance_issue_credential`, `assign_member_plan`, `get_financial_metrics`,
  `generate_vat_return`, `calculate_vat_compliance_score`, and the revenue figures
  in `get_analytics_overview` (they read 0 without `billing.view`).
  **When you add a function like that, add the check - and a test in
  `supabase/tests/custom_roles.test.sql`.**
- The screens hide what a role can't do (menu items, the shop's inventory tab,
  the add buttons). That is a convenience only: the database refuses the action
  either way. If the database hasn't been updated yet, or `my_staff_access()`
  fails, the screens simply behave as before.

**Not covered by permissions** (any staff member keeps these): reading members,
classes and trainers; tasks, notifications and the activity feed. Branches, rooms,
gym settings, plans and devices stay admin-only as they always were.

**Inviting.** The `invite-staff` Edge Function (admin only, verified from the
caller's own token; the gym comes from that token, never from the request) sends
the Supabase Auth invitation and adds the person with `staff_provision()`. One
login belongs to **one gym**: inviting an email that already has an account is
refused, because the app opens a person's oldest membership. A gym can have at
most 50 staff accounts and 20 custom roles. An invited person shows as "Invited,
not signed in yet" until they set a password.

**Two-step sign-in for staff.** Settings → Security → *Two-step sign-in* asks everyone
on the business's team for a code from an authenticator app. It is
`gym_settings.require_staff_mfa`, off by default, changed only by `staff_mfa_set()`
(`supabase/migrations/20270108090000_staff_mfa.sql`).

- Turning it on or off needs an admin whose own session has passed the second step, so
  an admin proves their authenticator works before anyone depends on it, and a stolen
  password alone cannot turn it off.
- While it is on, `has_tenant_role(…, 'admin')` is false for a session without the
  second step, in the browser, in MTDRB Go and straight against the API. Everything
  admin-only follows from that: settings, branches, plans, roles, invitations and
  deleting the business. Work open to employees and trainers, reading members and
  invoices included, is held back by the screens only, so a till or a door scanner that is
  already signed in keeps working.
- The `delete-account` Edge Function refuses such an admin both the business and their own
  account until they give a code. Redeploy it with this migration
  (`supabase functions deploy delete-account`): the older version would take them for
  ordinary staff and let a password alone delete their account.
- The dashboard shows the code screen (`StaffMfaGuard`) when `my_staff_access()` answers
  `mfa_required: true`. Someone with no authenticator yet sets one up there, the next time
  they open the dashboard. **MTDRB Go** gets the same field: until it asks for a code too,
  an admin of a business that turned this on is refused the admin-only parts of the app.
- Someone who lost their phone: the platform owner resets it with *Reset MFA* in the
  console (`platform_reset_user_mfa`).
- The switch that was here before saved a preference nothing read
  (`metadata.security.two_factor_auth`). It was not carried over: nobody had set up an
  authenticator, so treating it as "on" would have surprised people at sign-in.
- Supabase → Authentication → Multi-Factor must have authenticator apps (TOTP) on; the
  owner's console already needs that. `supabase/tests/staff_mfa.test.sql` covers the rules.

**Deploy:** apply `supabase/migrations/20261026090000_custom_roles.sql` BEFORE the
frontend (it is also safe to deploy the frontend first: the screens fall back to
today's behaviour, but the Team tab will show an error), then

```
supabase functions deploy invite-staff
supabase secrets set STAFF_ALLOWED_ORIGINS=https://app.example.com STAFF_APP_URL=https://app.example.com
```

and in Supabase Auth: add `<app>/reset-password` to **Redirect URLs** (the
platform invitations already need it) and edit the **Invite user** email template
so it reads sensibly for a gym staff member.

## Class roster

Classes → **Roster** (also a click on a class in the calendar) is the front desk's list for
one class: who is booked, who is here, who did not come, and who is waiting. Anyone whose
role has `classes.manage` or `members.manage` can work it, and it shows names, phone, plan
and whether the membership is current, never invoices.

It reads and writes only through functions (`20270102090000_class_roster.sql`), each of
which answers with the new roster:

| Function | Does |
|----------|------|
| `class_roster` | The class, its bookings and its waitlist |
| `class_staff_book` | Books a member, or books and checks in at once |
| `class_booking_set_status` | Check in, no-show, cancel, or undo any of them |
| `class_waitlist_add` / `class_waitlist_remove` | The waitlist |
| `class_waitlist_promote` | Gives a place to the next person, or to a chosen one |
| `class_booking_excuse` | Takes a no-show or a late cancellation out of the count, or puts it back |

The rules:

- **A place** is taken by `booked`, `checked_in` and `completed`. A trigger keeps
  `classes.current_bookings` equal to that count, whoever changes a booking.
- **A place that comes free before the class starts goes to the first person waiting whose
  membership is current**, in the same trigger, so a customer cancelling in the app fills it
  too. Promotion removes the waitlist row. Someone whose membership has ended is passed over
  and keeps their turn; staff can still give them a place by hand.
- **The roster shows the booking rules** customers are held to in that class, late
  cancellations, and who has booking paused ("Booking rules and the waitlist" below).
- **Staff may book a member whose membership has ended.** The screen warns; the desk decides.
  Customers in the app may not.
- **Check-in opens 12 hours before the class**; no-show opens when it starts. Neither closes,
  so yesterday's roster can be corrected.
- **Checking in also records a visit** in `attendance_events` (external id
  `class-booking-<booking id>`), unless the member already has one that day. Undoing the
  check-in removes that visit and no other; if they were checked in to another class that
  day, the visit moves to that one. After the class has ended the visit is recorded
  at the class's start and as `access`, so nobody appears to be in the gym now.
- **A booking ahead of a renewal is allowed on purpose**: a member who is current today may be
  booked for a class after their plan ends, unless they are frozen or have cancelled by then.
  The door still refuses an ended plan on the day.
- **Cancelling a class cancels its bookings**, wherever it was done, and undoing that brings
  back the ones it cancelled (`classes_bookings_follow`). Customers see the class as called
  off. MTDRB Go works its class list through the same functions.

## Repeating classes

Add Class and Edit Class are one form (`ClassFormModal`). A new class can repeat every day,
on chosen weekdays, on chosen weekdays every two weeks, or monthly, until a date or for a
number of sessions, up to 366 (`src/utils/classSeries.ts`). Times are the gym's time zone
(Settings), whatever the browser's, so a clock change does not move a session. Monthly keeps
the day of the month and uses the last day of a shorter month. Each session is an ordinary
row in `classes`; `metadata.series_id` records which were made together. Editing or
cancelling still acts on one session.

## Booking rules and the waitlist

`20270111090000_booking_rules_and_waitlist.sql`. The rules used to be a "Booking Policies"
form on each branch that nothing read. They now belong to the business, in
`gym_settings.metadata.booking`, and the database applies them.

Settings → Business has the form (`BookingRulesCard`, admins only). `booking_rules_save()`
is the only writer; it refuses a number outside its limits, and other settings screens keep
the block because they merge the metadata. A class can have its own opening, closing and
cancellation times and its own waitlist setting (Classes → Class settings → Advanced, kept in
`classes.metadata.booking`; empty means "same as the business").

| Rule | Meaning | Nothing set |
|------|---------|-------------|
| `open_days` | Booking opens at midnight, this many days before (business's time zone) | Always open |
| `close_hours` | Booking closes this many hours before the start | At the start |
| `cancel_hours` | Cancelling later than this is recorded as late | Never late |
| `per_day` | Most classes one person books on one day | No limit |
| `waitlist`, `waitlist_max` | Customers may join a full class's waitlist, and its length | On, no limit |
| `promote_hours` | Nobody is moved up automatically later than this before the start | Until the start |
| `strike_limit`, `strike_days`, `block_days` | That many late cancellations and no-shows within the days pause booking for some days | Off, 30, 7 |

- **They bind people booking for themselves**, in the app and on `/me` (`portal_book_class`,
  `portal_waitlist_join`). The front desk can always book, cancel and promote; the roster
  shows the rules, and the desk decides.
- **A late cancellation is never refused.** The place is worth more to the next person than
  an empty mat, so it goes through and is recorded. Without a strike limit it has no
  consequence.
- **Strikes are worked out from the bookings**, never stored. Turning the limit on counts
  from that moment, not backwards. **Excuse** on the roster (`class_booking_excuse`) takes
  one no-show or late cancellation out of the count, and can put it back. A class the
  business cancels is never late, nor is a place that came from the waitlist after the
  free-cancellation time had passed.
- **The waitlist.** Customers join and leave a full class themselves. A place that comes
  free, or is added by a bigger capacity, goes to the first person who can take it: someone
  frozen, leaving before the class, or with as many bookings that day as allowed is passed
  over and keeps their turn.
- **Existing gyms.** The migration carries a branch's old form over only where it had been
  changed from its defaults, and removes it from the branches. Nothing else changes for
  anybody until an admin saves a rule.

Tests: `supabase/tests/booking_rules.test.sql`.

## Freezing and cancelling a membership

`20270110090000_member_freeze_and_cancellation.sql`; the web client is
`src/api/memberLifecycle.ts`. Everything goes through functions that need `members.manage`,
in one step each, so the dates, the bookings and the history cannot disagree:

| Function | Does |
|----------|------|
| `member_freeze` / `member_unfreeze` | Freezes from a day to a day (both included), ends a freeze early, or calls off a planned one |
| `member_cancel` / `member_cancel_undo` | Ends a membership now or on its last paid day, and takes that back |
| `member_history` | What happened to one membership, newest first |
| `member_cancellation_summary` | Why people left, for the Analytics tab |
| `portal_request_freeze` | The customer's request, with its days |

- **Freeze.** While frozen a member cannot check in at the door or book. The paid period
  moves out by the length of the freeze when it starts; ended early, only the days used are
  kept. Class places inside the freeze are given back, so the waitlist moves up. It starts at
  most a year ahead and lasts at most a year. A plan cannot be assigned while it runs.
- **Cancel now** ends the membership today and cancels every future booking. **At the end of
  the period** the member stays active, `members.cancel_at` holds the last day, the lists show
  "Cancelled: the last day is ...", and only bookings after it are cancelled. It is offered
  only while a paid period is left, and renewing clears it.
- **Reasons are a fixed list** (freeze: travel, health, work, financial, other), with an
  optional note for staff. The note is never shown to the customer, nor included in their
  data download; the dates and reasons are.
- **Requests from the app.** Approving a freeze or a cancellation in Members → Requests opens
  the form filled in from the request, and saving it approves the request in the same step.
- **The job.** pg_cron runs `member_lifecycle_run()` every 15 minutes (`member-lifecycle`):
  it starts and ends freezes on their day and ends memberships after `cancel_at`, in each
  business's time zone. Check in Supabase → Integrations → Cron that it is there after the
  migration. Check-in and booking read the dates themselves, so they are right even if the
  job is late.
- `member_status_history` has no browser privileges, and the three columns
  (`freeze_from`, `freeze_until`, `cancel_at`) can be changed only by these functions
  (`members_lifecycle_guard`). Cancellations recorded before are copied into the history.

Apply both migrations before deploying the web app that goes with them.
Tests: `supabase/tests/member_freeze.test.sql`, and `custom_roles.test.sql` for the
permission.

## Automations and follow-ups

`20270115090000_automations_and_follow_ups.sql`, the `member-automations` Edge Function,
Settings → **Automations** (`AutomationsTab.tsx`) and `/dashboard/follow-ups`
(`src/pages/FollowUps.tsx`; both call `src/api/automations.ts`). A business has seven
messages it can turn on; none is on by default:

| Kind | About | Default | Key (one message per...) |
|------|-------|---------|--------------------------|
| `renewal` | Current memberships about to end, until the last day | 7 days before | expiry date |
| `expired` | Memberships that ran out, for a week; not cancelled ones | 3 days after | expiry date |
| `overdue_invoice` | Everything a member owes in one message, for two weeks | 3 days after | newest due date |
| `birthday` | Current members with a date of birth on the staff record | on the day | year |
| `inactive` | Nobody seen, for two weeks; not with a class booked or just back from a freeze | after 14 days | last visit |
| `welcome` | New members, for a week; not imported ones (`metadata.imported`) | same day | once |
| `class_reminder` | People booked before the day it goes out | 1 day before | class and date |

- **Never twice.** `automation_deliveries` is unique on business, kind, member and key.
  Changing a rule, turning it off and on or running the job again cannot make a second
  copy, and rows are deleted only after 400 days.
- **Only while it is true.** `automation_due()` works the list out from the records, and
  `automation_build()` drops whatever is waiting and no longer in it. It runs hourly, before
  each batch of emails and when somebody opens Follow-ups, so whoever just paid is left alone.
- **How it goes.** Email when the sender works and the address is real; the MTDRB Go inbox
  as well, or instead, if the rule says so; and the Follow-ups list for whoever is left, with
  the message ready for WhatsApp. An email refused, or failing three times, goes to
  Follow-ups too. One whose fate is unknown after 20 hours is given to nobody: it may have
  arrived.
- **When.** 09:00 to 20:00 in the business's time zone, and only with an active plan.
- **Words.** `automation_kinds()` holds MTDRB's own in both languages; a rule keeps a text only
  if the admin changed it. The member's language comes from their record. `{first_name}`,
  `{gym}`, `{days}`, `{amount}`, `{date}`, `{class}` and `{time}` are filled in, and a field
  that a kind does not have is refused when saving.
- **Consent.** `members.reminders_ok`, on unless someone turns it off: these are messages about
  a membership the person has, not adverts, and the settings page asks admins not to put
  offers in them. The member turns it off from the link in an email (`/reminders`), at
  `/me/memberships` or in the app; then `members_reminders_guard` stops staff turning it back
  on. Staff can turn it off for someone who asks (Edit Member).
- **Who.** Rules: admins (`automation_*`). Follow-ups: employee or higher with `members.manage`
  (`followups_*`, `followup_*`); reminders about invoices also need `billing.view` or
  `billing.manage`. The tables are closed. The activity feed says that a reminder was sent to
  someone, never what about.

**The job.** pg_cron runs `member_automations_run()` every 15 minutes. It makes the lists
(hourly), then calls the function next to `platform-alerts`: the address and the shared secret
are the alert job's (`platform_alerts_url`, `platform_alerts_cron_secret`), so there is
nothing new to configure and a copy of the database never emails anyone's members. Each call
says whether `RESEND_API_KEY` is set (`automation_status`); with no call for three hours, email
counts as unavailable and messages go to the app and Follow-ups. The function sends at most 25
messages a run, two a second, each with its row's id as Resend's `Idempotency-Key`.

Going live: `supabase db push`, deploy `member-automations`, then the site. Email needs what
"Alerts" already set up. Optional: `MEMBER_EMAILS_FROM` (default `reminders@mtdrb.net`, on the
domain verified in Resend). Check Resend's daily limit: all businesses share it, and past it
the rest wait, then go to Follow-ups after 20 hours.

**For MTDRB Go.** `portal_inbox(p_limit)` returns `unread`, `messages` (`id`, `kind`,
`member_id`, `business`, `language`, `title`, `body`, `at`, `read`) and `reminders` (`member_id`,
`business`, `on`); `portal_inbox_read(p_ids)` marks them read, all of them without an argument;
`portal_reminders_set(p_member_id, p_on)` is the switch. These are free (no tracking gate). A
message in the inbox is also a notice, so it reaches the phone ("Phone notifications"). Staff in the app can use
`followups_list`, `followups_waiting`, `followup_done` and `followup_undo` as the dashboard does.

Tests: `supabase/tests/automations.test.sql`, `supabase/functions/member-automations/handler.test.ts`,
`e2e/automations.spec.ts`. The demo's stand-in is `src/mocks/automationsMock.ts` (no email there).

## Phone notifications

`20270120090000_phone_notifications.sql`, the `push-send` Edge Function, the bell on the
dashboard and at `/me` (`NoticeBell.tsx`, `src/api/myNotices.ts`), and MTDRB Go's
bell and settings. One list of notices per person (`app_notices`), and the same notices on
their phone. Somebody can be a client of one gym and work at another, so `my_notices()` and
`my_notices_read()` take a side: the dashboard shows the business's, `/me` the customer's, and
the number on the app's icon counts both.

- **Raised by the database.** Triggers `notice_from_*` sit where each thing happens, so the
  app, the website and the AI connector all raise the same one. Nobody is told about their own
  doing, a booking undone within two minutes takes its notice back, and trouble with a notice
  is a warning in the log, never a failed booking.
- **By the clock.** `notices_on_time()` makes the ones nothing happens for: a class, session or
  event that starts within the hour, and tomorrow's schedule for a coach between 20:00 and 22:00
  where the business is. `push_run()` calls it about every five minutes. The app reminds of the
  same things by itself on a phone the server does not reach; `push_settings()` says so
  (`reached`: a phone is saved, Apple took one lately, and the owner has not paused them), and
  then the app leaves them to the server.
- **Who.** `notice_kinds()` has each kind's side, the group people can switch off, and the tier
  and permission it needs. It is asked when the notice is made, when the list is read and
  before anything is sent, so somebody who leaves or loses a permission stops seeing clients.
  Customers hear about their bookings, programme, requests, communities and messages; the front
  desk about enquiries and requests; a coach about their own classes and clients.
- **What a phone shows.** Whoever is near can read it: a class, a business, a first name and an
  initial. Never an amount, a weight, an injury, a reason, or what is in somebody's log.
- **When.** 08:00 to 22:00 where the phone is, unless it is about something within a day. A
  notice more than a day old is not sent any more, only listed. After three posts in a day, a
  community's next ones are listed without a buzz.
- **At most once.** `push_claim()` hands a notice out one time. One that was handed over and
  never reported counts as unknown after ten minutes and is not sent again.
- **Switches.** Each person's own (`push_preferences`), and the owner's for everybody
  (`notifications`, under Controls).

**The job.** pg_cron runs `push_run()` every minute; it calls `push-send` only when a notice or a
receipt is waiting, at the address and with the secret the alert job already has
(`platform_alerts_url`, `platform_alerts_cron_secret`), so there is nothing new to configure and
a copy of the database never buzzes anyone. Once a day it deletes notices over 60 days old,
phones not seen for 270 days, and pg_cron's own history over 14 days. The function gives Expo 100
at a time, retries only what Expo says it did not take, and asks for receipts a quarter of an hour
later to forget phones that no longer have the app. `push_status` has the last run and the last
thing that stopped everybody's. The privacy page says what is kept with a phone and when it goes
(sections 1 and 9, `src/pages/Legal.tsx`): change it together with this.

**Going live.**

1. `supabase db push`, then `supabase functions deploy push-send`. It answers 503 until
   `PLATFORM_ALERTS_CRON_SECRET` is set, and nothing calls it until the two Vault secrets are
   ("Alerts"). The list in the app and on the dashboard works without any of that.
2. An iPhone needs a push key from Apple and a build that asks for the right: the `full` build
   profile, step by step in `mtdrb-go/release-checklist.md`, "The full build". The usual build
   leaves it out, which is what lets it build with the signing profile it has now. The app's
   own reminders and the list behind the bell work either way.
3. Leave *Enhanced Security for Push Notifications* off at expo.dev, or set
   `EXPO_ACCESS_TOKEN` as an Edge Function secret.

**Adding a kind.** A line in `notice_kinds()`, a trigger that ends in the same `EXCEPTION` block,
words in both languages that say nothing private, `src/utils/noticeLinks.ts` (its test reads the
kinds from the migration), `mtdrb-go/lib/notice-routes.ts` (another repository, so by hand: the
list of kinds, the screen and the icon), and a case in
`supabase/tests/phone_notifications.test.sql`. An app that does not know a kind shows it in the
list and opens nothing.

Tests: `supabase/tests/phone_notifications.test.sql`, `supabase/functions/push-send/handler.test.ts`,
`src/components/__tests__/NoticeBell.test.tsx`, `e2e/notifications.spec.ts`. The demo's stand-in is
`src/mocks/noticesMock.ts`.

## Leads

`20270116090000_leads_and_promo_codes.sql`, `/dashboard/leads` (`src/pages/Leads.tsx`,
`src/components/leads/`, `src/api/leads.ts`). A lead is someone who asked about joining and is
not a member yet: a name, a phone number or an email address, where they heard of the business,
the plan they want, a note and the day to get back to them.

- **Stages.** New, Contacted, Trial, then Joined (`won`) or Didn't join (`lost`, with a reason).
  A closed one can be opened again, except one that joined.
- **Nobody twice.** An open lead with the same phone number or email is refused
  (`lead_duplicate`). Numbers are compared by their last eight digits (`phone_key()`), so
  "+973 3300 0000" and "33000000" are one person.
- **Joining** (`lead_convert()`) uses the member who is already there with the same email, or
  the same phone number and first name; otherwise it makes one, as *pending*. The dashboard then
  opens the plan window. The lead stays as the record of where the member came from.
- **The sidebar's number** (`leads_waiting()`) is whoever has a day that has come, plus new ones
  with no day set.
- **Where they come from** (`lead_summary()`) also counts MTDRB Go join requests, as "MTDRB Go".
  Those are answered in Members → Requests; the Leads page says how many wait.
- **Who.** Employee or higher with `members.manage`. The table is closed; everything goes through
  `lead_*`. The note is the business's own: a customer's copy of their data (`portal_export()`)
  has the enquiry without it.
- **From the business's page.** An enquiry sent on `mtdrb.net/go/<name>` arrives here by itself, with
  the person's own message ("Public pages").
- **WhatsApp links.** A number written the local way gets the business's country code
  (`src/utils/whatsappLink.ts`, by country, or by currency when no country is set).

## Public pages

`20270121090000_public_pages.sql`, `mtdrb.net/go/<name>` (`src/pages/BusinessPage.tsx`,
`src/components/businessPage/`), the directory `/discover` (`src/pages/Discover.tsx`), *Your
page* under Settings → Marketplace (`PublicPageCard.tsx`) and in MTDRB Go, `api/go.js` and
`api/sitemap.js`. A page any gym or trainer can put in an Instagram bio, on a poster or in a
chat: what they offer, what it costs, this week's classes, and a form that turns the visitor
into a lead.

- **When there is one.** The first time a business publishes its listing it gets a page by
  itself, named after it ("Gold's Gym" → `golds-gym`; Arabic names are spelled in Latin
  letters). An admin can also make one without publishing: then only people with the link find
  it, and search engines are told to leave it out.
- **What is on it** is the listing (name, photos, prices when *show prices* is on, description,
  coaches' first names, rating from three ratings up) and what the admin switches on: WhatsApp,
  Instagram, group classes of the next seven days, active locations with their hours. Never a
  member, a one-to-one session, a surname, or contact details nobody chose. `public_page()` is
  callable by anyone, so everything it returns is public.
- **When it shows.** `page_state()`: the owner's switch (`public_pages`, under Controls), a
  listing taken down in moderation, the business's plan, then the admin's own switch. A page that
  cannot be seen and a name nobody has look the same from outside.
- **Names.** Three to thirty letters, digits and dashes; words that could pass for MTDRB or for a
  part of the site are refused (`page_name_reserved()`). A business can have six in all, and the
  old ones go on opening its page, because they are printed on posters. Nobody else can take one.
  Only the owner takes one away ("What the new parts bring").
- **Asking.** `public_enquiry()` makes a lead ("Leads") with where the person came from, the plan
  or class they chose and their message (no links in it). Somebody who is on the list already is
  brought up to date instead of written twice. Limits: 20 an hour from one address, 60 an hour
  and 300 a day to one business. Nothing is paid on the page.
- **The numbers** are counts per day and per source (`business_page_days`), one visit a day per
  browser, with no trace of who it was. `?s=qr`, `?s=instagram` and the like say where a link was
  put; without one, the site the visitor came from does. 400 days are kept.
- **A WhatsApp number typed the local way** gets the business's own country code
  (`page_phone()`): "055 000 0000" on its own would open a chat with somebody in Brazil.

**Link previews.** WhatsApp, Instagram and search engines do not run the website, so on Vercel
`/go/<name>` goes to `api/go.js`: the same `index.html` with the business's name, photo and
description in it, and the page's data, so it opens at once. It uses the public key like any
visitor (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`), is kept at the edge for a minute (a page
that was switched off is gone within five), and falls back to the plain `index.html` when the
database does not answer. `/sitemap.xml` lists every page that search engines may show. On
another host both addresses still work, without the previews.

Photos are made smaller in the browser before they are uploaded (`src/utils/shrinkPhoto.ts`):
WhatsApp leaves out the picture under a link when the file is large.

Going live: apply the migration, then release the website. Businesses whose listing is public get
their page from the migration itself. Submit `https://mtdrb.net/sitemap.xml` in Google Search
Console once.

Tests: `supabase/tests/public_pages.test.sql`, `api/_lib/pageHtml.test.js` (against the real
`index.html` and `vercel.json`), `src/utils/businessPage.test.ts`, `e2e/public-pages.spec.ts`. The
demo's stand-in is `src/mocks/businessPagesMock.ts`: `/go/demo-gym` is the demo gym's own page, and
what is sent there arrives in its Leads.

## Invites and friends

`20270122090000_invites_and_friends.sql`, `mtdrb.net/j/<code>` (`src/pages/Invite.tsx`,
`src/components/invite/`, `src/api/invites.ts`), `api/join.js`. One address for every code there
is, so whoever gets one taps it instead of typing it. On an iPhone it offers the app first;
everywhere else, an Android phone included, it goes on in the browser.

| Whose code | What opening it does |
| --- | --- |
| **A member's own** (their profile → MTDRB Go app; works once, 14 days) | Connects the account to that member |
| **A business's link for everyone** (Members → *Invite all your members to the app*, the set-up wizard, MTDRB Go) | Connects the account to the member with the same confirmed email address; anybody else asks, and staff choose who they are |
| **A community's** | Joins it; only in the app, so a browser shows the code |
| **A friend's** (`/me/account`, MTDRB Go) | Free days of the personal tracker for somebody new |

- **Nobody is connected by accident.** The page says which account is signed in and asks before
  it does anything. It goes on by itself only for an account that was made for this very invite
  (`user_metadata.invite_code`); a code left in a shared computer's browser is only a way back.
  Logins that run a business are told to use a personal account.
- **Making the account** is on the same page. The confirmation email leads to `/welcome`, which
  returns to the invite, also on another device. `<production URL>/welcome` has to be in Supabase
  Auth's Redirect URLs, as before.
- **Asking.** Somebody whose address no member has leaves a name and a number
  (`join_requests.via = 'link'`). In Requests, *Is this one of your members?* lists those with the
  same address, number or name (`join_request_matches()`), and one press connects them
  (`join_request_accept(…, p_member_id)`), so nobody ends up on the list twice. The same help is
  there for requests from the marketplace.
- **The business's link** is on until an admin turns it off, and can be replaced: the old one
  stops at once, on every poster. It works while the business has an active plan. The card says
  how many members use the app and has the link, a WhatsApp message, a QR code and a poster.
- **A friend's invite** gives somebody new free days straight away, without a card. New means an
  account under 14 days old that runs no business and never bought the tracker, once per person.
  Whoever sent it earns days when that friend has logged on a few different days. Earned days
  wait until they are started, and never run while the tracker is open for another reason.
  They are in `friend_days`: not in `app_entitlements` (what Apple sold), not in
  `platform_tracking_grants` (what the owner gave), never XP, never for sale. An inviter sees
  numbers, never who joined.
- **The owner's side.** Controls → *Friend invites*: how many joined, kept logging and bought the
  tracker, and the four numbers (free days for the friend, 14; days back for the sender, 30; days
  the friend must log first, 3; rewards a year, 12). Changing them needs a reason, goes in the
  history (`set_friend_offer`) and holds from then on. Controls → Switches pauses them. A
  customer's page says what their free days are, in numbers only.
- **The job** `friend-rewards` runs every 15 minutes (`friend_rewards_run()`): it gives earned days
  and tells people two days before free days end.
- **Counts.** `invite_counts` has how many links were opened and used, by day and kind, and
  nobody's name or address.

**Link previews.** On Vercel `/j/<code>` goes to `api/join.js`: the same `index.html` with the
business's or community's name and picture in it. It never says which member an invite is for, an
invite that was used or closed only says that it is one, and nothing is kept at the edge. A
friend's invite has its own picture (`public/screens/og-go.jpg`), in both languages.

**Opening the app straight from a link.** `public/.well-known/apple-app-site-association` tells
iPhones that `/j/…` and `/go/…` belong to MTDRB Go, and that a password saved on mtdrb.net can be
offered in the app. It takes effect with a build that has the associated-domains entitlement
(`release-checklist.md` in mtdrb-go, "The full build"). Until then
the page opens in Safari with an *Open in MTDRB Go* button, and once `VITE_APP_STORE_URL` is set
Safari shows Apple's own bar for the app.

Going live: apply the migration, then release the website. Nothing has to be set up. If App Review
ever objects to the free days, pause *Friend invites*: codes and days already given are kept.

Tests: `supabase/tests/invites_and_friends.test.sql`, `api/_lib/inviteHtml.test.js`,
`src/pages/__tests__/Invite.test.tsx`, `e2e/invites.spec.ts`. The demo's codes are at the top of
`src/mocks/invitesMock.ts`.

## Promo codes

`20270116090000_leads_and_promo_codes.sql`, Plans → **Promo codes** (`src/components/plans/`, `src/api/promoCodes.ts`). A
code takes a percentage or an amount off the business's **own** plans, sold at the front desk or
arranged with the coach. It has nothing to do with what MTDRB sells through the App Store.

- **Making one** is the admin's (`promo_code_save`, `promo_code_delete`): some plans or all,
  first and last day, how many times it can be used, new customers only (nobody who has paid for
  a membership here before), and whether customers may use it in MTDRB Go.
- **Using one** is part of selling the plan: `assign_member_plan(…, p_promo_code)` checks the
  code, takes the discount off the price given and records the use in the same step as the
  invoice. The window asks `promo_code_quote()` as the code is typed.
- **Once per person**, always. Cancelling or deleting the invoice gives the use back
  (`invoices_promo_give_back`). A code that has been used cannot be deleted, only turned off.
- **From the app.** A customer can type a code when asking to join or renew
  (`join_requests.promo_code`, `membership_requests.promo_code`). `portal_promo_quote()` tells
  them the price first, at most 20 times an hour. No money is taken: staff see the code on the
  request, and it is filled in when they put that person on a plan (`promo_code_waiting()`).
- **`assign_member_plan`, `marketplace_request_join` and `portal_request_change` have one more
  argument at the end**, with a default, so app versions already in people's hands keep working.

Tests for both: `supabase/tests/leads_and_promo_codes.test.sql`, `src/api/leads.test.ts`,
`src/api/promoCodes.test.ts`, `e2e/leads.spec.ts`. Stand-ins: `src/mocks/leadsMock.ts`,
`src/mocks/promoCodesMock.ts`. Apply the migration before deploying the site.

## Tasks and the team's names

Tasks are given to staff logins. `team_directory()`
(`20270104090000_team_directory.sql`) returns the caller's own colleagues: id, name and
role, never an email address, for any staff tier. The full team list with emails and invites
stays admin-only (`tenant_staff()`). Apply that migration before deploying the web app that
goes with it, or the Tasks screen cannot name anyone.

## One rule for each figure

Every screen used to count for itself, so the same gym had a different attendance, revenue
and number of active members on each page. Each figure now has one rule, in one place, for
the dashboard, the analytics, the exports and MTDRB Go:

| Figure | Rule | Where |
|--------|------|-------|
| Active member | By the dates, never by the status column alone: nothing changes it when a plan runs out | `isMemberActive()`, `activeFilters()` (`memberActivity.ts`); `member_can_book_on()` in SQL; `clientIsCurrent()` in the app |
| Revenue | Paid invoices, tax included, on the day they were **paid**. Shop sales are shown beside it, less returns, never added in | `paidIn()`, `revenueOf()` (`invoiceDays.ts`) |
| Number of invoices | By the day they were issued | `issuedIn()` |
| Owed | What is left of an unpaid invoice after part payments; overdue follows the due date | `amountOwed()`, `invoiceStatusOn()` (`billingFilters.ts`) |
| Expenses | All but rejected and cancelled ones. The amount includes its tax | `countsAsExpense()` |
| VAT | Paid invoices on the day they were paid, shop sales less returns, tax on expenses that count | `vatFigures()` |
| Attendance | Of the places taken in classes that were held, how many came | `classPeriodStats()` (`classStats.ts`) |
| Plan name | Only for somebody who is on one | `planNameOf()`; `member_plan_name()` in SQL |

An invoice marked paid gets its paid day and amount from the database
(`invoices_paid_day()`), whichever screen marked it.

**Days and times are the business's** (`gym_settings` time zone, `Asia/Riyadh` without one):
`toZonedDateString()`, `showDay()`, `showInstant()`, and `businessDay()` (`lib/format.ts`) in the app. Never
the browser's or the phone's, except in a customer's own area.

`src/types/supabase.ts` is written from the migrations by `node scripts/gen-db-types.mjs`
(after `scripts/run-sql-tests.sh`), and CI fails when it is out of date.

## Uploaded files

Each business's files are under `<folder>/<tenant id>/`; the buckets are listed in
`supabase/functions/_shared/tenant-storage.ts`.

- `expense-receipts`, `invoice-files`, `task-attachments` and `trainer-documents` are private:
  the record keeps the path, and a screen opens a link made for the moment (`openPrivateFile()`, `src/utils/storage.ts`). Papers kept on a trainer need
  `trainers.manage`.
- `gym-logos`, `profile-pictures` and `marketplace-media` show to anybody who has the address,
  but only the business can list what is in its folder.
- Replacing the file kept with an invoice or an expense, or deleting a task or a trainer, removes
  the file too.

## Requests waiting, and who sees revenue

- Join requests and membership requests from MTDRB Go show as a number on Members in the
  sidebar, on its Requests tab and on the bell. The bell lists only these; follow-ups have
  their own number in the sidebar.
- Trainers, and custom roles without `billing.view` or `billing.manage`, do not see revenue on the dashboard
  (`canSeeMoney`, `src/hooks/usePermissions.ts`). RLS already kept invoices from them, so the
  card used to read 0.
- Billing → **Tax and currency** shows what new invoices use and links to Settings. It
  replaced switches for automatic invoices, reminders and VAT that saved nothing (reminders are
  now real: "Automations and follow-ups").
- Members → Import reads quoted fields with commas, quotes and line breaks (`src/utils/csv.ts`)
  and names the lines it leaves out.
- A member has one form and one note (`metadata.staff_notes`), shared with MTDRB Go. The file
  Members → Export writes is the one Import reads, in English or Arabic (`importedMember.ts`).
- A plan somebody is on can be taken off sale but not deleted, and selling a plan shows the
  amount to collect, tax included.
- A business has one name: changed in Settings or in MTDRB Go, it changes everywhere.
- What the database refuses is said in the reader's language (`problemText()`,
  `src/utils/problem.ts`; `friendlyError()` in the app). A raw database message is never shown.

## Member activity and who needs attention

`20270103090000_member_activity.sql` works out who comes and who has gone quiet. The
dashboard's **Needs attention** card (every plan), the activity lists in the Members filter,
the tags on each member and the figures on Members → Analytics all come from the same
function, so a count always opens a list of that many people. All of it needs
`members.manage`; overdue invoices also need `billing.view` or `billing.manage`, and are left
out, not shown as zero, for anyone else.

**A visit** is one day, in the gym's time zone, on which the member had an accepted check-in,
was checked in to a class, or had a session logged by a coach. What customers log for
themselves in MTDRB Go, and their own daily check-in there, are private and never counted.

A member whose membership is current **needs attention** for any of these reasons:

| Reason | When |
|--------|------|
| No visit | 14 days or more since the last visit (or since joining) |
| Coming much less | 4 or more visits in the 30 days before, and at most half as many in the last 30 |
| New, hardly coming | Joined 14 to 30 days ago with fewer than 2 visits |
| Membership ending | Ends within 7 days |
| Overdue invoice | An unpaid invoice past its due date |

"Regulars" came on 8 or more days in the last 30. **A business with no visit recorded in the
last 14 days flags nobody for absence**: it does not check people in, so nothing is known.
The lists are in the address (`/dashboard/members?segment=no_visit&days=30`), so they can be
bookmarked.

When changing this: staff change bookings and waitlists only through the `class_*` functions,
the places and the promotion stay in the trigger, and last visit, visits and at-risk come only
from `member_activity_facts()`, never worked out again in the browser. The demo's copies of the
rules are `src/mocks/classRosterMock.ts` and `src/mocks/memberActivityMock.ts`.

The dashboard's live strip counts a member as in the gym from a check-in until a check-out
the same day, and a class as running by the clock.

## Go-live runbook (sandbox first, then live)

Prices decided: **USD 49 (Starter) / 89 (Pro) a month; extra location 25 / 40**,
monthly only. Paddle's sandbox and live accounts are separate: do every step in
the sandbox, run the smoke test, then repeat steps 3-6 for live.

1. **Database (staging Supabase branch first, never production).** Run the
   grandfathered-gyms query under "Self-serve sign-up", then apply every file in
   `supabase/migrations/` in filename order (`supabase db push`). Run
   `scripts/run-sql-tests.sh` against a throwaway Postgres to be sure the repo
   itself is green.
2. **Auth.** Supabase dashboard: Confirm email on; Site URL and `<url>/welcome`
   redirect; custom SMTP. No CAPTCHA yet: it would lock MTDRB Go's email sign-in out
   ("Self-serve sign-up").
3. **Create the Paddle catalog** (in the sandbox, with the sandbox API key
   - sandbox keys contain `_sdbx`):

   ```
   PADDLE_STARTER_PRICE=49 PADDLE_PRO_PRICE=89 \
   PADDLE_STARTER_EXTRA_PRICE=25 PADDLE_PRO_EXTRA_PRICE=40 \
   PADDLE_API_KEY=pdl_sdbx_... node scripts/seed-paddle-catalog.mjs --dry-run
   ```

   Read the dry run, then run it again without `--dry-run`. It prints the four
   monthly price IDs; running it twice duplicates the products. In the dashboard
   check: no trial period, the add-on prices allow quantity 1-50, and the
   currency is USD. Decide tax-exclusive or tax-inclusive pricing once
   (Paddle → Checkout / tax settings).
4. **Webhook destination** (Paddle → Developer tools → Notifications): URL
   `https://<project-ref>.supabase.co/functions/v1/paddle-webhook`, subscribed to
   `subscription.created`, `.updated`, `.activated`, `.canceled`, `.past_due`,
   `.paused`, `.resumed`. Copy its signing secret. Also create a **client-side
   token** (Developer tools → Authentication) and **approve your app's domain**
   for checkout (Checkout settings).
5. **Edge Function secrets and deploy.**

   ```
   supabase secrets set \
     PADDLE_API_KEY=... PADDLE_ENVIRONMENT=sandbox PADDLE_WEBHOOK_SECRET=... \
     PADDLE_STARTER_PRICE_ID=pri_... PADDLE_PRO_PRICE_ID=pri_... \
     PADDLE_STARTER_EXTRA_LOCATION_PRICE_ID=pri_... PADDLE_PRO_EXTRA_LOCATION_PRICE_ID=pri_... \
     APP_ALLOWED_ORIGINS=https://your-app.example PLATFORM_ALLOWED_ORIGINS=https://your-app.example \
     PLATFORM_APP_URL=https://your-app.example \
     STAFF_ALLOWED_ORIGINS=https://your-app.example STAFF_APP_URL=https://your-app.example
   supabase functions deploy paddle-webhook paddle-manage-locations \
     paddle-cancel-subscription paddle-change-plan paddle-billing-info \
     delete-account platform-invite-gym invite-staff attendance-ingest \
     apple-subscription-sync
   ```

   Ten functions in all. `apple-subscription-sync` (MTDRB Go's App Store billing)
   needs `REVENUECAT_SECRET_API_KEY` and `REVENUECAT_WEBHOOK_AUTH`; see "MTDRB Go:
   trainers, customer app and marketplace". `invite-staff` (Team & roles) needs the `STAFF_*` pair;
   `platform-invite-gym` (owner console) needs `PLATFORM_APP_URL`;
   `attendance-ingest` needs nothing extra (Supabase provides its keys).

6. **Frontend env (Vercel).** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
   `VITE_APP_URL`, `VITE_PADDLE_ENVIRONMENT=sandbox`,
   `VITE_PADDLE_CLIENT_TOKEN=test_...`, `VITE_PADDLE_STARTER_PRICE_ID`,
   `VITE_PADDLE_PRO_PRICE_ID`, `VITE_PLATFORM_CURRENCY=USD`,
   `VITE_STARTER_PRICE=49`, `VITE_PRO_PRICE=89`,
   `VITE_STARTER_EXTRA_LOCATION_PRICE=25`, `VITE_PRO_EXTRA_LOCATION_PRICE=40`,
   `VITE_TURNSTILE_SITE_KEY`. Remove any older BHD values and any
   `VITE_DEFAULT_*` region values. The build fails with a clear message if
   something above is missing or the currency is one Paddle can't bill in.
7. **Smoke test** (a real browser, sandbox card `4242 4242 4242 4242`). After each
   step, look at the **Result** column; a mismatch is the bug to chase.

   | Do | Expect |
   |---|---|
   | Sign up with a fresh email | "Check your email" panel, resend works after 60 s |
   | Open the email link | `/welcome` creates the gym, lands on `/subscribe` |
   | Subscribe to Starter | Paddle overlay shows USD 49 (plus tax per your setting); after paying, `platform_subscriptions` has `active`, `starter`, `amount 49`, `currency USD`, and the dashboard opens |
   | Wizard step 1 | Country suggests currency, timezone and tax; continuing saves them. Close the tab and sign in again: it opens at the next step |
   | Branches → add an extra location | Paddle subscription shows two items (plan x1, extra x1); `extra_locations = 1`; a second branch can now be created |
   | Settings → Billing → Cancel | Paddle shows it set to cancel at period end; access continues; "Keep subscription" clears it |
   | Pay with a failing card (`4000 0000 0000 0341`) at renewal / dashboard "retry" | Status `past_due`, banner with a 7-day grace, access continues |
   | Another browser: second gym, try to read gym 1's ids through the API | Nothing returned (RLS) |
   | Settings → Data & privacy → delete the gym | Subscription cancelled in Paddle, gym and files gone, sign-in lands on the landing page |

   The sandbox can also advance time (Paddle → simulate) to test a renewal and
   the end of a cancelled period.
8. **Go live.** In Paddle's live account repeat steps 3-5 with the live API key
   (`PADDLE_ENVIRONMENT=production`), a live client token (`live_...`), the
   live webhook secret and the live price IDs; in Vercel set
   `VITE_PADDLE_ENVIRONMENT=production` and the live token and price IDs. Make one
   real purchase with your own card, refund it in Paddle, and cancel it.
   Remove the sandbox values from production environments.

## Worldwide launch checklist

Things the code cannot do for you, in the order I would do them.

1. **Database first, then functions, then the frontend.** Apply every migration
   in filename order (the last two are `20261024090000_self_service_account_deletion`
   and `20261024120000_multiple_taxes`); deploy `delete-account` and redeploy
   `paddle-webhook`; only then deploy the frontend. The new frontend writes
   `invoices.tax_breakdown` and reads `pos_sales.tax_breakdown`, which fail
   against a database without them.
2. **Prices in more than one currency.** The app prices the platform in
   `VITE_PLATFORM_CURRENCY` (currently BHD). Whether Paddle accepts BHD for your
   products is **unconfirmed**. Paddle supports a limited list of currencies and
   shows customers a local price when you add per-country prices to a price
   object. Before launch: check Paddle's supported-currency list in the
   dashboard, create prices in USD (and EUR/GBP if you want them), and complete a
   sandbox purchase from a non-Gulf country. If BHD is not supported, change the
   price IDs and `VITE_PLATFORM_CURRENCY`/`VITE_STARTER_PRICE`/`VITE_PRO_PRICE`
   (the plan cards read them) - no code change is needed. The extra-location
   add-on has its own price IDs and the same question.
3. **Taxes on your own subscription.** Paddle is the merchant of record: it
   calculates and remits VAT/sales tax on what gyms pay you. Confirm in the
   dashboard that tax is enabled for the countries you sell to and whether your
   prices are tax-inclusive or exclusive.
4. **Legal review.** The Terms, Privacy and Refund pages are drafts a lawyer has
   not reviewed. In particular: the governing-law clause names the laws and
   courts of the Kingdom of Bahrain (the contracting company is Bahraini; have a
   lawyer confirm the wording, the company's legal name and address, and whether
   Bahrain's Personal Data Protection Law (Law No. 30 of 2018) needs a
   registration or notification from you as a processor); the privacy page names the processors the code actually uses (Supabase, Vercel,
   Paddle, Cloudflare Turnstile, optional Sentry) and describes the controller /
   processor split and the retention behaviour described above; sign data
   processing agreements with each provider; decide whether you need an EU/UK
   representative. If you add Google Tag Manager or any analytics, add a cookie
   consent banner first: today the app stores only session, language/theme and a
   session-only UTM record, and pushes events to a `dataLayer` that nothing reads.
5. **Where the data lives.** Choose the Supabase project region deliberately
   (EU gyms may expect EU hosting); it cannot be moved later without a migration.
   Use a paid Supabase plan: the free tier pauses after inactivity and has no
   point-in-time recovery. Turn on backups/PITR and test a restore once.
6. **Email and abuse.** Custom SMTP, Confirm email, redirect URLs and Auth's rate
   limits, as described under "Self-serve sign-up" (CAPTCHA stays off until the app
   has it).
7. **Support and status.** A monitored `support@` / `legal@mtdrb.net` mailbox
   (the legal pages publish `legal@mtdrb.net`), a place to report problems, and a
   status page. What breaks for people is under App problems in the owner console, and
   the urgent ones come by email ("App problems").
8. **Languages.** The interface is English and Arabic only. Adding a language
   means translating the `translation` block in `src/i18n.ts` (about 5,000
   strings), registering it in `LanguageSwitcher`, and checking dates and
   numbers; a missing key shows its raw key name. Gym owners elsewhere can use
   the English interface; their members' data is entered by them and is not
   translated.
9. **Per-country invoicing rules.** Some countries require specific invoice
   formats or e-invoicing (Saudi ZATCA, UAE FTA, India GST e-invoice). The app
   records tax correctly and prints the gym's tax number on POS receipts, but it
   does not generate authority-compliant e-invoices.

## Door and reader integration (entry / exit hardware)

Gyms use very different hardware, so the app does not talk to any one brand.
It exposes a vendor-neutral layer; anything that can send an HTTP request (a
controller's webhook/HTTP push, a small bridge box, a script) can plug in, and
a tablet at the desk works with no integration at all.

**Deploy order:** apply `supabase/migrations/20261024150000_access_control.sql`
*before* the frontend, then `supabase functions deploy attendance-ingest`
(`verify_jwt = false` is already set in `supabase/config.toml`; the function
authenticates with the device key instead).

**Setting up a reader (gym admin):** Attendance → Readers → add a device, pick
its direction (entry / exit / auto), then "Create key". The key
(`mtdrb_dev_…`) is shown **once**; only its SHA-256 is stored. Rotating a key
invalidates the old one; revoking stops the reader immediately. The panel
shows a ready-to-paste `curl` example:

```
POST https://<project>.supabase.co/functions/v1/attendance-ingest
x-device-key: mtdrb_dev_…
{"credential_type":"qr|badge|vendor_user_id","credential":"…","external_event_id":"<unique per scan>","occurred_at":"<ISO time, optional>"}
→ {"allowed":true|false,"reason":"…","duplicate":false,"direction":"check_in","member":{"name":"…","expiry_date":"…"}}
```

The device should open the door only when `allowed` is `true`.

**Credentials (Attendance → Member credentials):** a printable QR
(`MTDRB-` + 20 hex, shown once), an RFID/NFC card or fob UID, or the member's
user id inside a terminal (`vendor_user_id`). Card UIDs and QR tokens are stored
hashed; no biometric templates are ever stored — fingerprint/face terminals keep
those on the device and send only their own user id.

**Rules the server enforces:**
- Allowed only if the member status is active or trial **and** the expiry date
  is not past, evaluated in the gym's own timezone (Gym settings).
- Entry readers always record a check-in, exit readers a check-out; `auto`
  alternates (check-in, then check-out; a new check-in after 16 h).
- Idempotent on `external_event_id`; a second tap within 5 s on the same reader
  is recorded as `duplicate`, not a second visit.
- Refused taps are logged as `rejected` with a reason (and don't count in
  attendance metrics). An unknown credential is denied and **not** stored.
- Device scans do not check the gym's own subscription entitlement; the desk
  kiosk (`/dashboard/attendance/kiosk`, any keyboard-style USB/Bluetooth
  scanner or card reader works) does.
- Rate-limited and size-limited at the function (429 / 413).

**Not built:** vendor-specific adapters (ZKTeco ADMS push, Hikvision ISAPI,
Suprema, etc.) — they need a real device to test against; camera-based QR
scanning in the kiosk; blocking entry for unpaid invoices.

## Platform owner console (`/superadmin`)

The owner-only console for seeing every business on the platform (gyms and
personal trainers), what each one pays and through what, and giving free
access as an exception. It is **authorised in Postgres, not in the UI**: every
`platform_*` RPC (`supabase/migrations/20261019090000_create_platform_admin_console.sql`)
requires an allowlist row in `platform_admins` **and** a live MFA (aal2)
session with a verified TOTP factor. It shows account-level data only (business
name, admin emails, access state, usage counts) — never member records, or food or
workout logs. A community post is shown only when somebody has reported it.

**One-time setup**

1. Apply the migration with `supabase db push` so the recorded version matches
   the filename. First compare the live trigger function with the repo:
   `select pg_get_functiondef('public.enforce_platform_subscription_self_service'::regproc);`
   against `20260909162346_revoke_self_service_trial_creation.sql` — the
   migration replaces it (adding one early return for the audited RPCs).
2. Supabase → Authentication → Multi-Factor: make sure **TOTP** is enabled.
3. Create the owner login in Supabase → Authentication → Users → *Add user*
   (auto-confirm). Do **not** use `/signup`: that creates a gym. A dedicated
   owner account with no gym is cleanest; if the owner also runs a gym, either
   comp that gym from the console or bookmark `/superadmin`.
4. Allowlist it (SQL editor):
   ```sql
   insert into public.platform_admins (user_id, note)
   select id, 'owner' from auth.users where email = '<owner-email>';
   ```
5. Sign in at `/login`; you land on the console and are asked to enrol an
   authenticator app. **Enrol a second device, or store the secret shown under
   the QR code somewhere safe.**
6. Run the checks in `supabase/POST_DEPLOYMENT_CHECKLIST.md` ("Platform owner
   console").

**What it shows** (`supabase/migrations/20261223090000_owner_console_current_model.sql`)

Businesses sign up and pay by themselves (`CLAUDE.md`, "Billing"), so the console
is for watching, not for switching gyms on:

- **Access**, worked out by `platform_access_state()`: *Paying* (a live App Store
  or Paddle subscription), *Free access* (a grant from this console), *Free trial*
  (the App Store's 7 free days: not paying yet),
  *Not subscribed* (signed up, never subscribed), *Payment issue* (a renewal Apple
  or Paddle couldn't charge) and *No access* (lapsed, cancelled or ended).
- **Businesses** lists gyms and personal trainers (`tenants.kind`), with a type
  filter (`?type=gym` or `?type=trainer`), the plan (MTDRB Gym or MTDRB Go Pro,
  monthly or yearly) and when it renews or ends.
- **Dashboard, Money, Growth and usage, Needs you**: see "Dashboard, money and
  alerts" below. They replace the old Overview page (`/superadmin/overview` now
  opens the Dashboard). TestFlight and App Review purchases (Apple's sandbox,
  `metadata.sandbox`) are labelled *Test* and never count as money.
- A business's page adds the plan's dates, a grace period, the App Store product
  and the RevenueCat customer id (or the Paddle subscription id, for a legacy gym).

The migration adds `platform_tenant_facts()` (internal: no client role can call
it) and replaces `platform_overview`, `platform_list_tenants` (one optional
argument more, `p_kind`), `platform_tenant_detail` and `platform_gyms_by_country`
with versions that return more fields; nothing is removed, so an older page keeps
working against it. Apply it before the frontend.
`supabase/tests/owner_console_current_model.test.sql` covers it.

**Dashboard, money and alerts** (`supabase/migrations/20261226090000_owner_console_dashboard.sql`,
the `platform-alerts` Edge Function; design in `docs/superpowers/specs/2026-12-19-owner-console-*.md`)

- **Dashboard** (`/superadmin`): what needs you, MRR, ARR, proceeds, paying, new
  accounts, active people, the MRR trend and this month's movements, sign-ups, the
  business funnel and a health summary. Every page has a 7-day, 30-day, 90-day or
  12-month range.
- **Money**: MRR by plan, MRR gained and lost, billed → Apple's commission → tax →
  proceeds → running costs → profit, what's coming up, by plan, by country, the
  latest App Store activity and the running costs you keep (*Add a cost*).
- **Growth and usage**: sign-ups by kind, businesses by country, the business and
  customer funnels, active people per week, weekly cohorts and what people did.
  Below them, from its own request (`platform_feature_use()`,
  `20270117090000_platform_feature_use.sql`, `FeatureUse.tsx`): **Gone quiet**, businesses
  with a plan where nobody recorded anything for 14 days (automatic invoices and messages
  don't count, nor does a business that joined less than 14 days ago), and how many gyms,
  trainers and customers use each part of the product. Counts only: it never names a
  member or a customer. A new part of the product gets a row in its `used` or `did` list,
  a key in `BusinessFeatureKey` or `CustomerFeatureKey`, and a label.
- **Needs you**: urgent and daily items (failing functions, community reports open
  20+ hours, the site down, sign-up emails not confirmed, purchase sync failing,
  payment issues, free access ending, businesses stuck at sign-up, missing setup),
  each with *Hide for 7 days*, then whether everything is working.

Where the numbers come from:

- **MRR and ARR**: live, non-test App Store subscriptions × the list prices in the
  site's settings (`src/config/runtimeConfig.ts`); a yearly plan counts a twelfth a
  month, and a free trial counts nothing until it is paid for. Plan keys: `tracker` is the
  yearly personal tracker and `tracker_month` the monthly one. The database
  returns counts and the page multiplies, so prices live only in the site.
- **Billed, proceeds, refunds, activity, gained and lost**: `apple-subscription-sync`
  stores every RevenueCat webhook event in `platform_billing_events` (once per event
  id). Proceeds = price × (1 − tax − commission), RevenueCat's estimates; Apple's
  payout is the final figure. History starts with the first stored event.
- **Trends**: `platform_daily_metrics`, one snapshot a day (taken hourly by pg_cron
  and by each alert run). Charts say "No history yet" until there is one.
- **Errors**: the live Edge Functions write caught errors to
  `platform_function_errors` (name and message only). A crash or timeout before the
  handler shows only in Supabase's own logs.

**Alerts** (`platform-alerts`, every 15 minutes through pg_cron and pg_net): checks
`mtdrb.net` and `www.mtdrb.net`, notes which required secrets are set (never their
values), takes the snapshot, emails urgent items (at most once a day each) and a
07:00 Bahrain-time morning email (sent even when nothing is open) from
`alerts@mtdrb.net` through Resend to every platform owner's account email.

Going live, once:

1. **Resend**: add and verify `mtdrb.net` (its DNS records in Namecheap) and create
   an API key. The same setup is Supabase's SMTP for sign-up emails. One of the records is an
   MX record for `send`, and Namecheap takes MX records only with Mail Settings on *Custom MX*,
   which switches its free Email Forwarding off. If `legal@mtdrb.net` is forwarded that way, give
   it a mailbox first (one that can also answer), and put both sets of records in.
2. In Terminal: `openssl rand -hex 32`, kept in your password manager (the cron value).
3. **Supabase → Edge Functions → Secrets**: `RESEND_API_KEY` and
   `PLATFORM_ALERTS_CRON_SECRET` (the cron value). Optional: `ALERTS_FROM`,
   `PLATFORM_APP_URL` (default `https://mtdrb.net`).
4. **Supabase → Vault** (the Vault screen, not the SQL editor): a secret named
   `platform_alerts_cron_secret` with the same cron value, and one named
   `platform_alerts_url` with this project's own address,
   `https://<project ref>.supabase.co/functions/v1/platform-alerts`. The job calls the
   address in the Vault of the database it runs in, so a branch or a copy never calls
   production; without it the job does nothing and Needs you says the alert check is not
   running. (`20270106090000_alert_job_address.sql` fills it in where alert checks had
   already been recorded. A copy made by restoring production's data brings the secret
   with it: change or delete it there.) Instead of step 2, the database can make the password
   itself, so that nobody types it and it is in no statement and no log; copy it from the Vault
   screen into `PLATFORM_ALERTS_CRON_SECRET` afterwards:

   ```sql
   SELECT vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'platform_alerts_cron_secret');
   SELECT vault.create_secret('https://<project ref>.supabase.co/functions/v1/platform-alerts', 'platform_alerts_url');
   ```
5. `supabase db push`, then deploy `platform-alerts`, `member-automations`, `apple-subscription-sync`,
   `delete-account`, `invite-staff`, `platform-invite-gym`, `platform-delete-business`,
   `attendance-ingest` and `mtdrb-mcp`; then the site.
6. Within 15 minutes Needs you shows the alert check ran and no `setup:` items
   except what you're still setting up; the next morning's email arrives at 07:00.

`supabase/tests/owner_console_dashboard.test.sql` covers the database side; the
functions' `handler.test.ts` files and the pages' tests run in `npm run validate`.

**Business and user controls** (`supabase/migrations/20261021150000_platform_admin_gym_and_user_controls.sql`)

Apply this after the console migration above (same way: `supabase db push`, or
paste it in the SQL editor and then record it in the migrations history). It
adds, on a business's page in the console:

- **Suspend / unsuspend a business.** Everyone who belongs *only* to that
  business is banned and signed out; people who also belong to another business
  are not touched, and unsuspending lifts only the bans the suspension placed.
  Limit: a ban stops sign-in and refresh at once, but an access token already
  issued stays valid until it expires (Supabase default: 1 hour).
- **Delete a business.** Permanent; you type its exact name. Optionally also
  deletes the accounts of people who belong only to that business. Refused while
  a Paddle subscription is live (cancel it in Paddle first) and for any business
  that contains a platform admin. The page calls the `platform-delete-business` Edge
  Function, which runs `platform_delete_gym()` with the owner's own token (so the rules
  and the audit row are the database's) and then removes the files the business
  uploaded (receipts, invoice files, logos, listing photos). If some files could not be
  removed, the page says so and names the folder; the business is deleted either way.
  Deploy it **before the site** with `supabase functions deploy platform-delete-business`;
  it uses the `PLATFORM_ALLOWED_ORIGINS` secret `platform-invite-gym` already has.
- Neither suspending nor deleting stops an **App Store** subscription: only the
  person who subscribed can cancel it, in their Apple Account settings. The dialogs
  say so for a business that pays through the App Store.
- **Ban / unban, reset MFA, change role, delete a user.** Deleting needs the
  user's email typed, and hands their POS records, tasks and stock movements to
  the gym's longest-standing *other* admin (those columns would otherwise block
  the delete). It refuses to delete a gym's only admin (promote someone first,
  or delete the gym), and to demote a gym's last admin.

**Moderation, controls and activity** (`supabase/migrations/20270113090000_owner_console_controls.sql`)

- **Moderation → Reports** (`/superadmin/moderation`): what people reported in
  communities, oldest first, with the reported post. *Dismiss*, *Remove post* (closes
  every open report about it), *Ban author* or *Delete community*. App Store guideline
  1.2 expects an answer within a day; the menu shows how many are open, and one open 20
  hours is urgent on Needs you and in the alert emails. The console never returns who
  reported something.
- **Moderation → Recipes** ("Community recipes"): reported recipes, those whose figures look
  odd, hidden ones and all of them; *Keep*, *Hide recipe* and *Stop this person sharing*;
  the words a recipe can't use, with their exceptions. An open report is on Needs you, and
  urgent after 20 hours.
- **Moderation → Communities**: every community, its owner and counts. No posts and no
  members' names.
- **Moderation → Marketplace**: listings as customers see them. *Hide listing* writes
  `marketplace_blocks`, which `marketplace_is_listed()` checks; the business reads the
  reason above its listing editor (`marketplace_listing_notice()`) and cannot undo it.
- **Controls → Switches** (`platform_switches`): new gyms, new personal trainers, the
  marketplace, communities, AI apps, and automatic reminders (`reminders`,
  checked by `automation_allowed()`: nothing is made or sent, and Settings → Automations says
  so). The database refuses a paused part
  with the hint `paused` (`tenants_signups_guard`, `community_me()`,
  `marketplace_is_listed()`), whichever app asks; `mtdrb-mcp` reads `ai_connector` and
  answers 503. Inviting a business from the console works while sign-ups are paused.
  Screens read `app_switches()` (callable by `anon`) to say so first, and treat a failed
  read as "on".
- **Controls → Automatic reminders** (`platform_reminders_summary()`): how many businesses use
  them, what went out in the last 7 days and whether email works. Counts only.
- **Controls → Announcements** (`platform_announcements`): a line in English and Arabic
  for everyone, gyms, trainers or customers, from and until a time. `my_announcements()`
  returns at most three to the signed-in person; closing one is remembered on the device.
- **Controls → Owner access**: read-only on purpose. Add or remove an owner in the SQL
  editor (`platform_admins`), so a stolen session can't make another owner.
- **Activity**: the whole audit log, 50 at a time.
- **A business's page → Details**: its name, country, time zone and currency (the
  currency only until money is recorded), and its listing. **Sign-in help**, there and on
  a customer's page: send the password reset or confirmation email again (Supabase Auth's
  own emails, so they need SMTP working), or confirm an address by hand. The owner never
  sees or sets a password.
- **A customer's page → Delete customer**: their account, log and the communities they
  own. It doesn't stop Apple billing them; the dialog says so.

Going live: the migration, then `supabase functions deploy mtdrb-mcp` (it calls
`app_switches()`, so the migration must be first), then the website.
`supabase/tests/owner_console_controls.test.sql` covers it.

Rules the database enforces (not just the UI): every action needs a reason of
3 to 500 characters and is written to the append-only audit log; nobody can act
on their own account or on a platform admin; role changes only accept
`admin`, `employee` or `trainer`. These controls show account-level data only;
the audit log records counts and account emails, never member records.

Check it landed with the "Gym and user controls" queries in
`supabase/POST_DEPLOYMENT_CHECKLIST.md`, and run
`supabase/tests/platform_admin_controls.test.sql` on a Supabase branch or a
local stack before applying it to production.

**App problems** (`supabase/migrations/20270125090000_growth_loops_and_app_errors.sql`)

When MTDRB Go or the website stops working for somebody, it says so by itself: `/superadmin/problems`
(`Problems.tsx`), with the number of open ones in the menu. Nothing has to be set up, and nothing
goes to anybody but MTDRB's own database.

- **What a report says**: the error, where in the code, the page (`/(client)/membership/[id]`),
  the version, iOS or the browser, and the language. Never who, or what they logged: it is sent with the public
  key and without the person's session. What could be somebody's is taken out on the phone or in
  the browser, and once more in the database (`app_problem_clean()`): addresses, long numbers,
  codes, Arabic, and quoted text that is not a name in the code.
- **Four kinds**, the worst first. *Could not buy*: nothing is on sale, Apple refused for a reason
  that is ours to fix, or a purchase Apple confirmed was not recorded or did not open anything.
  *The app closed*: the whole app or site stopped. *A page did not open*. *Something failed*: the
  rest went on, which includes a function on the server that answers with an error.
- **What is left out**: being offline, somebody changing their mind, purchases switched off on the
  device, an extension's or another site's script, and the refusals the database writes for people.
- **How many**: one browser or phone tells one problem once a day, so a day's reports are about as
  many people. The phone keeps what it could not send (ten at most) for the next time it is online.
  The database takes 30 calls an hour from one address and 40 new problems an hour in all, and
  keeps 2,000; days are kept for 90 days, and a problem nobody has met for 180 is deleted.
- **Mark as fixed, Ignore, Open again.** A fixed problem opens again by itself when a version newer
  than any known at that moment still has it, and says that it came back. *Copy for a developer*
  gives the message, the page, the versions and the place in the code.
- **Needs you** lists the five that most people met today and yesterday (`crash:<id>`): *Could not
  buy* is urgent from the first report, so it is emailed at the next alert check; an app or a page
  that stopped is listed from the first and urgent from the fifth; anything else is listed from ten.
- **On the page itself** people read that something went wrong, in their language, and can try
  again; the menu, or the app's other tabs, go on working (`ErrorBoundary.tsx`;
  `mtdrb-go/components/problem-boundary.tsx`). After a release the website loads itself once more
  when an open tab asks for a file that is gone (`src/utils/siteVersion.ts`).
- **Not seen here**: a crash in the native part of the app. Apple collects those: Xcode → Organizer →
  Crashes, or App Store Connect → TestFlight → Crashes.

The rules for what is said live in three places that change together: the migration,
`src/utils/problemReport.ts` and `mtdrb-go/lib/problems.ts`. The three have tests with the same
examples (`growth_loops_and_app_errors.test.sql`, `problemReport.test.ts`, `mtdrb-go/tests/problems.test.ts`).
To see it work before going live, run a built website against a local database: `npm run build` with
`VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` pointing there. The demo and `npm run dev` tell
nobody.

**What the new parts bring** (same migration)

- **Growth and usage → What the new parts bring** has a card for each: *Public pages* (pages open
  now, visits by day and by where they came from, enquiries, those who became customers, the most
  visited), *Invites* (opened and used, by whose code it was; how many asked to be connected and how
  many wait), *Friends who came through friends* (joined, kept logging, bought the tracker, days
  given), *Phone notifications* (phones, sent, read, failed, too late, by kind; notices are kept for
  60 days, so a longer range shows those) and *Apple Health* (connected, synced this week, workouts
  brought in). `platform_loops()`: counts only, never who. Somebody on a free trial has not bought.
  *What businesses use* and *What customers use* have a row for each too (`platform_feature_use()`).
- **Needs you** says when notifications have stopped (`push:stopped`): some wait for an hour, or
  Expo refuses them.
- **A business's page → Public page** (`BusinessPageCard.tsx`): whether its page is open and why
  not, its address and older names, the last 30 days. *Change the name* keeps the old ones working
  and does not count towards the six a business may have. *Take away* is for a name that passes for
  somebody else's: its address stops working at once, the page goes on under another name, and the
  name is **held** (`page_names_held`) so nobody gets it by accident.
- **Moderation → Page names** lists every held name, with the reason, also when that business is
  gone. *Let it go* frees one, and so does giving it to a business. Each needs a reason and is in
  the activity log (`page_rename`, `page_name_take`, `page_name_free`).

Going live: the migration, then the website; `platform-alerts` needs no new version. Until people
have the version of MTDRB Go that reports, only the website's problems arrive.
`supabase/tests/growth_loops_and_app_errors.test.sql`, `src/pages/superadmin/__tests__/` and
`e2e/failures.spec.ts` cover it; the demo's stand-in is `src/mocks/platformLoopsMock.ts`.

**Create a gym and invite its admin** (`supabase/migrations/20261021170000_platform_admin_provision_gym.sql` + the `platform-invite-gym` Edge Function)

*Businesses → Invite a gym* creates a gym, emails its admin an invitation, and
gives the gym MTDRB Gym free for the length you choose (14 days to 1 year; "No
end date" stays on the business's own *Give free access* dialog). After that,
the gym's admin subscribes in MTDRB Go. The invited person clicks the link, sets
a password on the existing `/reset-password` page, and lands in their gym.

*Businesses → Invite a trainer* does the same for a personal trainer
(`supabase/migrations/20261224090000_platform_invite_trainer.sql`): it creates
their business as the trainer sign-up does (kind `trainer`, in one of the six
Gulf countries, with that country's currency and time zone, and a trainers row
for the trainer themself), emails them, and gives MTDRB Go Pro free for the
length you choose; after that they subscribe in MTDRB Go. The same Edge
Function sends both invitations (it takes `kind: "trainer"` and a `country`) and
calls `platform_provision_trainer` for a trainer, with the same rules: a pending
invitation only, the caller's own token, an audit row (`create_trainer`). The
invitation email can say which with `{{ .Data.business_kind }}` (`gym` or
`trainer`) and `{{ .Data.business_name }}`; `{{ .Data.gym_name }}` still works.
Deploy order: the migration, then `supabase functions deploy platform-invite-gym`,
then the website (an older function refuses a trainer's invitation rather than
making a gym).

How it is built, and why: the invitation email can only be sent with the Auth
admin API, so a small Edge Function sends it. Everything that matters is
decided in Postgres: the function first checks the caller is a fully verified
platform admin (allowlist + MFA), and then calls `platform_provision_gym` *with
the caller's own token*, so the audit log shows who did it. That function
refuses any account that is not a pending, never-signed-in invitation, so it can
never be pointed at someone's existing account. If provisioning fails, the
function deletes the account the invitation created, so a failure leaves nothing
behind.

One-time setup:

1. Apply `20261021170000_platform_admin_provision_gym.sql` (after the two earlier
   console migrations).
2. Deploy the function: `supabase functions deploy platform-invite-gym`
   (`supabase/config.toml` already sets `verify_jwt = false`; the function verifies
   the caller itself, because the browser's CORS preflight carries no token).
3. Set its two secrets (`SUPABASE_*` ones are provided automatically):
   ```
   supabase secrets set PLATFORM_APP_URL=https://<your app domain>
   supabase secrets set PLATFORM_ALLOWED_ORIGINS=https://<your app domain>
   ```
   `PLATFORM_ALLOWED_ORIGINS` is a comma-separated list; add
   `http://localhost:3000` only for local testing against a real project.
4. Supabase → Authentication → URL Configuration: add
   `https://<your app domain>/reset-password` to **Redirect URLs**. If it is missing,
   the invitation link lands on the Site URL instead and the person cannot set a
   password.
5. Supabase → Authentication → Email Templates → **Invite user**: replace the
   default wording (it says "create a user") with `supabase/templates/invite-user.html`.
   Supabase's built-in email sender is limited to a handful of messages per hour;
   configure custom SMTP before inviting more than a few gyms.

Behaviour to know: an email that already has an account is refused with a clear
message (nothing is created); the function allows 10 invitations per owner per
hour; an invited person who never accepts leaves an unconfirmed account and a
gym, which you can delete from the gym's page. The set-password page still
says "reset password" for an invited admin.

**Operations**

- Add/remove admins in SQL (`insert into` / `delete from public.platform_admins`).
  Removal takes effect on the next request.
- Lost authenticator: `delete from auth.mfa_factors where user_id = '<uuid>';`
  then sign in and enrol again.
- Every grant/revoke/note is written to `platform_audit_log` (append-only) with
  the actor, reason and before/after. Refused attempts roll back and leave no row.
- Consider a shorter JWT expiry (Auth settings) — the live-session check makes
  sign-out effective immediately, but a stolen token otherwise lives until expiry.
- Break-glass: the SQL editor / service role can still write
  `platform_subscriptions` directly, as before.

**How free access interacts with the App Store and Paddle**

*Give free access* is for exceptions (a partner gym, App Review, a support
case). It writes `platform_subscriptions` with `payment_provider = 'manual'`,
`amount = 0` and always the full plan (`plan_tier = 'pro'`: every location and
analytics for a gym, MTDRB Go Pro for a trainer); "No end date" lasts until you
end it. A business with a live App Store or Paddle subscription is read-only in
the console (`platform_grant_access` refuses it): Apple subscriptions are
cancelled by the subscriber in their Apple Account settings, Paddle ones in Paddle.
When a business with free access later subscribes in MTDRB Go,
`apple-subscription-sync` replaces the free access with its App Store row
(`decideWrite`), and the console then shows it as paying. If a gym *ever* had a
Paddle subscription, cancel it in Paddle before giving free access: the webhook
upserts on every event, so a late or retried event can overwrite the grant.
Owner state is deliberately never stored in `platform_subscriptions.metadata`,
which the webhooks overwrite.

**Customers and free tracker access** (`supabase/migrations/20261225090000_owner_console_customers.sql`)

*Customers* lists MTDRB Go accounts that run no business (no staff membership, not
anonymous, not deleted, not a platform admin): their email, when they signed up and
last signed in, their personal tracker and the gyms and coaches they belong to, with
a search by email, filter chips (*Subscribed*, *Free trial*, *Free access*, *Test purchase*,
*Ended*, *No tracker*, *Banned*) and four sort orders. A customer's page adds the
tracker's dates (the App Store product and whether it is a TestFlight purchase), the
gyms and coaches they are a member or client of, how many communities they own, run
or belong to (counts only), and the console's own changes to that account. It never
shows their food or workout log.

What the owner can do there:

- **Give the personal tracker free** (14 days to 1 year, until a date up to 5 years
  ahead, or with no end date, which needs the customer's email typed), change its end
  date, and end it. This is for
  exceptions: a partner, an App Review demo account, a support case. It is stored in
  `platform_tracking_grants`, written only by `platform_grant_tracking` /
  `platform_revoke_tracking`, and never in `app_entitlements`, which stays
  `apple-subscription-sync`'s alone. `fitness_tracking_via()` counts it after a
  purchase and a business plan (`'complimentary'`), so the `fitness_tracking_gate`
  trigger, the app, Log by chat and the AI connector all honour it.
  `portal_tracking_status()` reports it as `via: 'purchase'` (so MTDRB Go's Account
  shows the tracker as unlocked and active) plus `free_access: true` and
  `free_access_until`.
- It is refused while the customer has a live App Store purchase (only they can
  cancel it, in their Apple Account settings; a TestFlight purchase counts) and for staff,
  whose tracker comes with their business's plan. If the customer buys the tracker
  later, the purchase comes first and the free access stays in the background until
  its end date.
- **Ban / unban** and **reset MFA** use the existing `platform_ban_user`,
  `platform_unban_user` and `platform_reset_user_mfa`, with the same rules (a reason of
  3 to 500 characters, audited, never on a platform admin or yourself).
- **Delete customer** came later ("Moderation, controls and activity"). Customers can also
  delete their own account in MTDRB Go (Account → Delete account), which Apple requires the
  app to offer.

Free access belongs to the account. If a customer with free access later starts or
joins a business, the console lists them under that business instead, and the free
access still unlocks their tracker until its end date while the business has no
plan; end it first if that matters.

The migration also adds the audit actions `grant_tracking` and `revoke_tracking`
and an internal `platform_customer_facts()` (no client role can call it). Apply it
before the website; `supabase/tests/owner_console_customers.test.sql` covers it.

**Tests**: `supabase/tests/` holds a Supabase shim and a SQL suite that runs on a
plain Postgres 16 (see the header of `platform_admin_console.test.sql`).

**Where are the businesses? ("Businesses by country")** Growth and usage has a
"Businesses by country" table (new businesses and how many subscribed, for the chosen
range, from `platform_growth`). `platform_gyms_by_country()` (businesses, gyms,
trainers, paying and members or clients per country) is still served
(`20261024180000_platform_gyms_by_country.sql`, extended by
`20261223090000_owner_console_current_model.sql`). A business's country is the
one it picked in its own setup; those that haven't chosen one yet are listed as
"Not set yet". It counts businesses, not visitors: for buyers' countries use App
Store Connect, and for site visitors Vercel Analytics.

The Businesses list also shows each business's country and has a country filter
(`?country=BH`, or `?country=none` for businesses that haven't chosen one); the
filter works from the Businesses list. That needs
`20261024210000_gyms_list_country_filter.sql`, which replaces
`platform_list_tenants` with a version that has one extra optional argument —
apply it before the frontend.

## MTDRB Go: trainers, customer app and marketplace

MTDRB Go (the iOS app, repository `mtdrb-go`) runs on this same Supabase project.
Migration `20261211090000_trainers_portal_marketplace.sql` and the Edge Function
`apple-subscription-sync` are what it needs here; the app's own steps are in
`mtdrb-go/release-checklist.md`.

**What the migration adds**

- **Personal-trainer workspaces.** `tenants.kind` is `gym` (every existing row) or
  `trainer`. `create_trainer_workspace()` makes a trainer's tenant with them as its
  admin. Nothing else is new: clients are `members`, packages are `plans`, sessions
  are `classes` (capacity 1 for one-to-one) with `class_bookings`, payments are
  `invoices`, plus `expenses` and `tasks`, under the same RLS, `has_permission()`
  and `is_tenant_entitled()` rules as a gym. A trainer can also sign in to this web
  dashboard and sees the same data ("Personal trainers on the web" below).
- **Customer accounts.** A customer is an auth user with no staff membership. They
  are linked to a gym's or trainer's `members` row through `members.user_id`, which
  only three things can set: `portal_claim_invite()` (a one-time code staff create in
  the member's profile → **MTDRB Go app**; 8 characters, stored hashed, valid 14 days),
  `join_request_accept()`, and `business_connect()` behind a business's own link
  ("Invites and friends"). Customers never read tables directly; the
  `portal_*` functions return only their own memberships, bookings, invoices and
  requests, and let them book or cancel classes, join a waitlist, ask to renew /
  freeze / cancel, and unlink.
- **Booking rules, the waitlist and freezes: what the app has to do** (the database side is
  "Booking rules and the waitlist" and "Freezing and cancelling a membership"; `/me` is a
  working example of every one of these). An app that has not been updated keeps working:
  nothing was taken away, and a refusal still arrives as a sentence with a `HINT`.
  - **Join waitlist button.** On a class with `spots_left = 0`, no booking and
    `waitlist_open`, show **Join waitlist** instead of a greyed-out Book: it calls
    `portal_waitlist_join(p_member_id, p_class_id)`, which answers `{position}`. With
    `waitlist_position` set, show the place and **Leave** (`portal_waitlist_leave`, same
    arguments). If the class also has `spots_left` (a place that came free too late to move
    anyone up), show **Book** beside it: booking takes them off the waitlist.
  - `portal_classes` also returns `opens_at`, `closes_at`, `cancel_free_until` and
    `waitlist_count`: say when booking opens or that it has closed.
  - `portal_overview` has a top-level `waitlists` list. Each upcoming booking has
    `from_waitlist` and `promoted_at` ("You got a place from the waitlist") and
    `cancel_free_until`; each membership has `freeze` (`from`, `until`, `active`),
    `cancel_at`, `booking_rules`, `strikes` and `booking_blocked_until`.
  - `portal_cancel_booking` answers `{late, strikes, strike_limit, blocked_until}`. After
    `cancel_free_until`, ask before calling it.
  - `portal_request_freeze(p_member_id, p_from, p_to, p_note)` replaces
    `portal_request_change` for a freeze, so the business gets the days.
  - Hints to translate: `class_gone`, `class_full`, `not_active`, `frozen`, `leaving`,
    `blocked`, `not_open`, `closed`, `day_limit`, `already_booked`, `no_waitlist`,
    `has_places`, `waitlist_full`, `booking_gone`, `dates`.
  - For staff in the app: `member_freeze`, `member_unfreeze`, `member_cancel`,
    `member_cancel_undo` and `member_history` need `members.manage`. The old way of
    cancelling, writing the member row directly, is refused for the new columns.
- **Marketplace.** `marketplace_profiles` is opt-in: a business appears only after
  its admin publishes a listing (**Settings → Marketplace**, or the app's More →
  Marketplace listing), and only while it is entitled and not suspended. `marketplace_search()` and
  `marketplace_profile()` are open to `anon` and return listing fields, plan names
  and prices, and the first names and specialties of its trainers; never member data. "Request to join" creates a
  `join_requests` row.
- **Storefront (migration `20261212090000_marketplace_storefront.sql`).** The app's
  Discover tab is laid out like a delivery app: a city picker, search, category
  tiles, offer banners, rails (top rated, online coaching, new) and cards with a
  cover photo, logo, rating and offer. Listings carry `cover_path`, `logo_path`
  (files in the public **`marketplace-media`** bucket under
  `listings/<tenant id>/`; only that business's admin can write there, and the
  database refuses a path in another folder) and a 60-character `offer`.
  Without a cover photo the app draws artwork from the specialties. Gym deletion
  removes the folder with the gym's other files.
- **Ratings.** Customers rate a business 1-5 stars through `portal_rate()`, only
  while their account is linked to one of its member rows and never as its
  staff. There is no written review, so there is no user-generated text to
  moderate. `marketplace_ratings` has no browser privileges; the average is
  published only from three ratings, so a single customer's rating can't be read
  off a listing. The admin sees the split by stars in **Settings → Marketplace**
  (`marketplace_my_ratings()`). Ratings come from linked members, whom the gym
  itself creates, so treat them as member feedback rather than audited reviews.
- **Rep and calorie tracking (migration `20261213090000_fitness_tracking.sql`).**
  The app's **Track** tab lets a customer log food by meal (name, calories, and
  optional protein / carbs / fat) against a daily calorie target, and workouts as
  sets of reps × kg, with an exercise's history and best set. A trainer logs the
  sets of a session from the client's profile (**Training log**); the customer
  sees those read-only, labelled with the business's name.
  - The tables (`fitness_workouts`, `fitness_sets`, `fitness_food`,
    `fitness_goals`, `fitness_shares`, and later `fitness_profiles` and
    `fitness_goal_history`) have **no browser privileges at all**.
    Customers reach their own log only through the `portal_fitness_*`,
    `portal_food_*`, `portal_workout_*` and `portal_exercise_history` functions
    (which read `auth.uid()`), and staff through `member_fitness`,
    `member_workout_save` and `member_workout_delete`, which need the trainer tier
    and `members.manage` (a custom role without it is refused; covered in
    `custom_roles.test.sql`), and an active subscription to write.
  - A customer's own log is **private by default**. They can share it with one of
    their memberships (`portal_fitness_share`; the app offers it for trainer
    memberships); staff of that business then see the food, own workouts and
    target, read-only. Sessions a business logs are always visible to it and to the
    linked customer. A share belongs to the app link: unlinking, or the member row
    being linked to someone else, removes it (`members_fitness_share_cleanup`).
  - Deleting a customer's account deletes their own log (foreign keys to
    `auth.users`); sessions a business logged stay with that business's member
    record until the business deletes it. Deleting a business deletes its sessions.
  - Limits: 600 writes an hour per person or business, 100 food entries and 20
    workouts per day, 100 sets per workout, dates from 2000 up to tomorrow, and
    ranges of at most 93 days. Weights are in kilograms, and there is no Apple
    Health link yet (see "Body tracking" below).
  - **Barcode scanning (migration `20261213100000_food_barcodes.sql`).** In Add
    food, the customer scans a pack (or types its number). The phone looks the
    barcode up in [Open Food Facts](https://world.openfoodfacts.org), a free,
    crowd-sourced database, by calling its public API directly. Only the barcode
    is sent, never the user's identity, and no key is needed. A product found
    there comes with its figures per 100 g. The customer then picks a portion
    (one serving, 100 g or their own amount), and the app shows the required
    attribution (the data is under the Open Database Licence). Whatever is
    logged is saved with its barcode (`fitness_food.barcode`, 8–14 digits, on a
    quick entry; inside `fitness_food.ingredients` on an ingredient entry).
    `portal_food_barcode()` returns the caller's **own** latest use of a
    barcode, so a product missing from Open Food Facts only has to be typed in
    once. Since `20261229110000_barcode_memory_ingredients.sql` that includes a
    product logged as an ingredient (the way the app logs a scanned product):
    the answer then has the usual fields (name, meal, calories, protein, carbs,
    fat and last eaten, worked out for the amount eaten that time) plus
    `amount`, `unit` and `per_100g` (`kcal`, and `protein_g` / `carbs_g` /
    `fat_g` when known), so the app can offer the same portion or another
    amount. Saved meals are recipes and are not searched. That memory is personal: it is never shared between customers, and is
    not part of what a shared log shows. If Open Food Facts lacks too many
    regional products, a paid database (Nutritionix, FatSecret, Edamam) can be
    put behind an Edge Function later; keep its key in Edge Function secrets.
  - On the web, the log is in the member's profile (**Goals and progress for staff**, below).
- **Look around first.** The app's sign-in screen links to `/explore`, the same
  Discover screens without an account; asking to join sends the person to sign
  in.
- **Requests inbox.** **Members → Requests** lists join requests and members'
  renew / freeze / cancel requests; staff accept (picking or creating the member
  row) or decline with a note. These, and creating app codes, need
  `members.manage`; they are covered in `custom_roles.test.sql`.
- **Gym staff in the app.** A gym's staff can sign in to MTDRB Go with the login
  this dashboard gave them and run the gym from the app's business side: members
  (add, edit, assign a plan, app codes), classes and who teaches them, manual
  front-desk check-in (an `attendance_events` row with `method = 'staff'`),
  payments and expenses, join and membership requests, trainers, plans, the
  marketplace listing and the gym's name. It needs no migration: the app calls
  `my_staff_access()` and hides what this dashboard's route guards and `can()`
  would hide (a trainer-tier coach gets no Members or Money tab, a custom role
  without `billing.view` no Money tab, and so on). As on the web, that is only
  presentation; RLS and `has_permission()` are the guarantee. Staff and roles,
  branches, the shop and POS, door-access devices and QR scanning, reports and
  analytics stay on the web. The app narrows a coach's Today to their own classes
  only when their `trainers` row has `metadata.user_id` set to their login, and
  this dashboard has no field for that yet, so coaches currently see the whole
  day.
- **Communities** (migration `20261215090000_communities.sql`). Anyone signed in to
  MTDRB Go can create a community (a running club, a training group) and becomes
  its owner; people join with its invite code, or from the list when the owner
  makes it public. It is not a chat: only the owner and the admins they name post
  updates and events (date, place, optional number of places). Members react with
  one of five emoji and join events; a full event has a waiting list, and the first
  person waiting moves in when someone drops out or the places go up. Members see
  counts only; the owner and admins see names. Removing a member also bars them
  from rejoining. Communities are not tenant data: they belong to app accounts, and
  deleting an account deletes the communities it owns. Every table is closed and
  the app uses the `community_*` functions (signed-in only, none for anon).
  **Reports** from the app's Report buttons land in `community_reports` (reason,
  optional note, the post if any); App Review expects someone to act on them within
  24 hours, so read them in the Supabase table editor (open ones have no
  `resolved_at`) until the owner console has a page for them. To take a community
  down, delete its row as the service role.
- **Progress, XP and challenges** (migration `20261216090000_progress_and_challenges.sql`).
  `portal_progress(today)` works out a customer's streak (days with anything logged;
  one rest day per Monday-to-Sunday week), this week against their weekly workout goal
  (`portal_weekly_goal_set`, 1 to 14), personal records (a day's heaviest set of an
  exercise beating every earlier day's), last week's recap, badges (kept in
  `fitness_badges` once earned) and **XP**, a score worked out from the log each time:
  10 per active day, 20 per workout (2 a day), 30 per record (3 a day), 50 per week the
  goal was met (`fitness_goal_weeks`), 40 per community event attended (1 a day) and 100
  per finished challenge (1 a week). Only logs entered within 7 days of their date count,
  so history cannot be typed in afterwards. Nothing counts calories, XP is never lost
  for resting, and it cannot be bought or spent. **Seasons** are calendar quarters:
  levels run on the XP earned in the current season (Bronze 0, Silver 300, Gold 800,
  Platinum 1,600, Diamond 2,600, Elite 4,000, set in the app), so everyone starts again
  from Bronze every three months, and `portal_progress` returns the last eight seasons'
  XP for the app's past-seasons shelf. Lifetime XP, badges and records never reset.
  Community owners and admins set **challenges** (`community_challenge_save`: workouts or active days between two dates,
  up to 3 months); members opt in with `community_challenge_join`, which shares only
  their count on the leaderboard, with their first name only if they turn it on (admins
  see "Member" otherwise too). Leaving or being removed from a community clears its
  challenge entries. Tables are closed; the functions are signed-in only.
  **Speed** (migration `20261229100000_progress_performance.sql`): `portal_progress`
  used to ask the log the same questions about thirty times (XP for twelve ranges, each
  re-working every personal record), which took 3 to 34 seconds for someone with one
  to two years of logs, past Supabase's 8 second statement timeout. It now reads the
  history once (`fitness_xp_facts`: active days, workouts per day, records, goal weeks,
  events, finished challenges) and tallies each range from that in memory
  (`fitness_xp_tally`); `fitness_prs` picks each day's best set once, and a gym's time
  zone is checked with `fitness_time_zone` instead of listing every zone on disk. Two
  years of logs with a record every session take about 50 ms, the output is the same
  field for field (checked against the old functions on two years of varied logs), and
  XP is still worked out from the log each time. `progress_performance.test.sql` keeps
  it that way: it counts the inner calls (records worked out once, the history read
  once) and fails if two years of logs take 3 seconds. Nothing changes for the app.
- **Food from ingredients and saved meals** (migration `20261217090000_food_ingredients.sql`).
  A food entry can carry its ingredients (`fitness_food.ingredients`: name, amount in g or
  ml, and kcal / protein / carbs / fat per 100 g); `portal_food_save` works the entry's
  totals out from them, so they always match, and changes an entry later. Saved meals
  (`fitness_meals`, "My meals") are recipes with a number of servings; `portal_meal_log`
  scales the ingredients to the servings eaten. `portal_ingredient_recents` offers the
  person's own past ingredients only. The table is closed; the functions are signed-in only.
- **The food list** (in the app, `mtdrb-go/lib/foods.ts`): about 650 everyday and Gulf foods,
  each with its English and Arabic name, the other words people type for it, typical figures
  per 100 g and the portions it is eaten in (a piece, a cup, a plate). *Add food* → *Search*,
  the ingredient editor and *Log by chat* all read it, on the phone: no connection is needed
  and nobody is told what is searched for. It is made from
  `mtdrb-go/scripts/food-list/foods.txt` with `build.mjs` (figures from the USDA's public
  domain SR28 table, typical packs, or worked out from a recipe; Gulf dishes compared with
  Bahrain's published tables); edit that file, never `lib/food-data.ts`. A food added from it
  is saved with `portal_food_save` as an entry of one ingredient, so the database works its
  totals out, and the app opens it again with its portions. The list is fixed: nothing anybody
  types goes into it. A brand or a recipe can differ, which the app says.
- **Fitness profile, goals and targets** (migration `20261229120000_fitness_profile_and_goals.sql`).
  A customer's set-up now lives in the database, so targets are worked out from who
  they are and what they want instead of typed in.
  - **Profile** (`fitness_profiles`, one row per account): sex (`female` / `male`),
    birth date (13 to 100 years old), height (100-250 cm), the weight given at set-up
    (30-300 kg), activity level (`sedentary`, `light`, `moderate`, `active`,
    `very_active`), experience (`beginner`, `intermediate`, `advanced`), training days a
    week (1-7), session length (15-180 min), equipment (any of `full_gym`, `dumbbells`,
    `barbell`, `machines`, `bands`, `bodyweight`), where they train (`gym`, `home`,
    `outdoors`, `mixed`), units (`metric` / `imperial`: display only, everything is
    stored metric) and pregnant or nursing (kept only for women). Every field may be
    left empty. `portal_fitness_profile()` returns `{ onboarded, profile (with age),
    latest_weight_kg, missing, goal, targets }`: `missing` lists what targets still
    need (sex, birth_date, height_cm, weight_kg, activity_level) and `targets` is the
    calculator's breakdown for the current goal. `portal_fitness_profile_save(...)`
    replaces the whole profile (a left-out field is cleared) and returns the same
    object. Its first save is the end of onboarding: it sets `onboarded_at` on the
    profile and, if the account's user metadata has none, there too, so a person who
    set up on one device or on the web is not asked again by older app builds.
  - **Goals** (on `fitness_goals`): `goal_type` is `lose_weight`, `gain_muscle`,
    `maintain`, `recomp`, `get_stronger`, `endurance` or `general_fitness`, with a
    target weight and weekly pace for losing or gaining, the start weight and date,
    calorie / protein / carbs / fat / water / steps targets and `targets_mode`:
    `auto` (worked out here) or `manual` (the person's own numbers). The goal's
    `weekly_rate_kg` is the pace the person asked for (empty: the default); the safe
    limits are applied each time targets are worked out, and the breakdown's
    `weekly_rate_kg` is what today's targets deliver (0 while `maintenance_only`, so a
    loss goal set at 17 gets its deficit at 18). A water target the person chose stays
    when `auto` targets are worked out again; a worked-out one follows the weight.
    Targets typed in before this migration are the first version of the history. A new goal type
    or target weight starts the goal again from today's weight; a new pace or new
    numbers keep its start. `portal_goal_preview(goal, target, pace, [profile values])`
    shows what a goal would give and writes nothing (profile values passed to it are
    used instead of the saved ones, so onboarding can show "Your plan" before
    saving); it returns the breakdown below plus `complete`, `missing` and
    `projected_date`. `portal_goal_set(goal, target, pace, mode, [calories, protein,
    carbs, fat], water, steps)` saves it and returns `portal_fitness_profile()`.
    `portal_fitness_goal_set` (typing a calorie / protein target, as before) still
    works and makes the targets `manual`; `portal_weekly_goal_set` is unchanged.
    Every change adds a version to `fitness_goal_history` (`portal_goal_history()`,
    newest first; `end_reason` is `changed`, or `recomputed` when `auto` targets
    followed a new profile or weight). `auto` targets are worked out again whenever
    the profile is saved, and `fitness_goal_refresh(user, weight, false)` does it
    for a weigh-in that moves more than 1 kg (for the weight log to call).
  - **The calculator** (`fitness_targets`, internal and pure). BMR is Mifflin-St Jeor
    (10 × kg + 6.25 × cm - 5 × age, + 5 for men, - 161 for women); TDEE is BMR × 1.2 /
    1.375 / 1.55 / 1.725 / 1.9 by activity. Losing: 7,700 kcal per kg, 0.5 kg a week
    by default, at most 1 kg and 1% of body weight a week, a deficit of at most 25% of
    TDEE, and never under 1,200 kcal (women) / 1,500 kcal (men), or under TDEE when
    that is lower. Gaining muscle: 0.25% to 0.5% of body weight a week (0.25% by
    default), a surplus of at most 500 kcal. Recomposition: TDEE - 10%, same floor.
    Other goals: TDEE. Protein per kg: 2.0 losing, 2.2 recomposition, 1.8 gaining and
    strength, 1.6 maintaining and general fitness, 1.4 endurance; over BMI 30, per kg
    of the target weight (or the weight at BMI 25). Fat: the larger of 0.8 g per kg
    and 20% of calories; carbs the rest; water 35 ml per kg. Calories are rounded to
    10 kcal. Under 18, or pregnant or nursing: maintenance calories whatever the goal
    (`maintenance_only`, `maintenance_reason` `under_18` / `pregnant_or_nursing`).
    Refused (`allowed: false` in the preview, an error from `portal_goal_set`, even
    in `manual` mode): losing weight under BMI 18.5 (`underweight`), a loss target
    under BMI 18.5 (`target_below_healthy_bmi`), and a target on the wrong side of
    today's weight (`target_not_below` / `target_not_above`). The breakdown also has
    `bmi`, `bmr`, `activity_factor`, `tdee`, `adjustment`, `requested_rate_kg`,
    `weekly_rate_kg` (what the targets deliver), `rate_capped`, `deficit_capped`,
    `surplus_capped`, `floor_applied`, `protein_per_kg`, `protein_basis_kg` and
    `weeks_to_target`, so the apps can explain every number in plain words.
  - **Health disclaimer.** Wherever targets are shown or set (onboarding's "Your
    plan", the goal editor), the apps show, translated: "These targets are estimates
    from general formulas, not medical advice. Talk to a doctor or dietitian before
    changing how you eat, especially if you are pregnant or nursing, under 18, or have
    a health condition." (App Store guideline 1.4.1.)
  - **Macros over time.** `portal_fitness_range` days now carry `carbs_g` and `fat_g`,
    and it returns the protein, carbs and fat targets with the calorie one;
    `portal_fitness_day` adds the carbs, fat and water targets and the goal type.
    `portal_fitness_weeks(from, to)` gives Monday-to-Sunday weeks (up to 53) with the
    average calories and macros over the days with food logged (an empty day is not
    a day of eating nothing), and the week's workouts, sets and calories burned, for
    trend screens past the 93-day day view. `member_fitness` adds the carbs and fat
    targets, still only while the log is shared.
  - Rules: set-up is free (none of these tables has the tracking gate), nothing here
    earns XP, a badge or a streak (no reward for a deficit, a lower target or weight
    lost), the tables are closed and reached only through these `portal_*` functions,
    staff see none of it beyond `member_fitness`, and the stored values are English
    (the apps translate labels). Tests: `supabase/tests/fitness_profile_goals.test.sql`.
  - **What the app should do.** First run: welcome, then about you (sex, birth date,
    height, weight, units), activity level, goal (cards for the seven goals), target
    and pace for losing or gaining (offer the range the preview allows; show
    `maintenance_reason` and a refusal `reason` as friendly explanations), training
    (experience, days, session length, equipment, location), then "Your plan" from
    `portal_goal_preview` (calories, protein / carbs / fat, BMR and TDEE in plain
    words, the disclaimer), and save with `portal_fitness_profile_save` then
    `portal_goal_set`. Every step can be skipped; without the profile's basics the
    goal is saved with `p_mode => 'manual'` and no numbers. Today's screen shows
    every target from `portal_fitness_day`; the goal and profile can be edited any
    time from Account (`portal_fitness_profile`, `portal_goal_history`).
- **Body tracking and goal progress** (migration `20261230090000_body_tracking.sql`).
  A goal can now be followed: weigh-ins with a smoothed trend, measurements, water, a
  week in numbers and a weekly check-in that adjusts the calorie target from what the
  person's body actually did.
  - **Weigh-ins** (`fitness_weights`, one a day, 30-300 kg, optional body fat 3-70%).
    `portal_weight_log(day, kg, [body_fat_pct])` logs or corrects a day,
    `portal_weight_delete(day)` removes it, and `portal_weight_trend(from, to)` (up to 730
    days) returns `latest`, `trend_kg`, `rate_14d_kg` / `rate_28d_kg` (kg a week, negative
    when losing; NULL until there are 15 / 29 days of history), `weigh_ins`, `entries`
    (each weigh-in with the trend on its day), `trend` (every day, for the chart's line)
    and `goal` (below). The trend is an exponentially smoothed average (alpha 0.1), with
    a day without a weigh-in counted as the straight line between its neighbours, as in
    MacroFactor, Happy Scale and Libra: a salty dinner barely moves it. Show the raw
    weigh-ins as dots and the trend as the line, and talk about the trend. Each weigh-in
    moves the profile's weight to the trend (so `latest_weight_kg`, new goals' start
    weight and `auto` targets follow it; `auto` targets are worked out again once it has
    moved more than 1 kg). `portal_fitness_day` has the day's `weight` and
    `portal_fitness_range` days a `weight_kg`.
  - **Goal progress** (`goal` in `portal_progress`, `portal_weight_trend`,
    `portal_week_summary`, and `progress` in `portal_fitness_profile`): `goal_type`,
    `started_on`, `start_weight_kg`, `current_kg` (`current_source` `trend`, or `profile`
    before the first weigh-in), `target_weight_kg`, `change_kg`, `remaining_kg`, `percent`
    (0-100 from start to target), `planned_rate_kg` (what today's targets deliver),
    `actual_rate_kg` (the trend's, 28 days or else 14), `projected_date` (NULL unless
    moving towards the target at 0.05 kg a week or more, within five years) and `status`:
    `reached`, `on_track` (within 25% of the planned pace), `ahead`, `behind`,
    `moving_away`, `steady` / `drifting` (maintain, recomposition, and maintenance-only
    goals: within 0.25 kg a week or not) or `not_enough_data`; NULL for goals that are
    not about weight (get stronger, endurance, general fitness). It describes, nothing more.
  - **Measurements** (`fitness_measurements`, one set a day: waist, hips, chest, neck,
    arm, thigh in cm and a body-fat reading). `portal_measurements_save(day, ...)` replaces
    that day's (at least one value), `portal_measurements_delete(day)`, and
    `portal_measurements_list(from, to)` (up to 730 days) returns `entries` newest first
    and `changes` (first to latest, for fields measured twice). Each entry has
    `navy_body_fat_pct`, the US Navy estimate (Hodgdon and Beckett: neck and waist for men,
    plus hips for women, and the profile's height; NULL when something is missing).
    Label it an estimate.
  - **Water** (`fitness_water`, ml a day, 0-10,000). `portal_water_add(day, ±ml)` adds or
    takes away up to 5 litres at a time and returns the day's `ml` and `target_ml`. The
    target is the goal's `water_target_ml` (35 ml per kg for `auto` goals, or the
    person's own), else 35 ml per kg of the profile's weight. `portal_fitness_day` has
    `water_ml` and `water_target_ml`; `portal_fitness_range` days have `water_ml`.
    Water logged as food counts too (`20270127090000_water_logged_as_food.sql`): the day's
    water is always `fitness_water_days()`, never `fitness_water` alone, and an entry counts
    when it is only water. `water_food_ml` is that part, which the water buttons cannot take back.
  - **The week in numbers.** `portal_week_summary(any day of the week)` gives the Monday
    to Sunday week: `food` (days logged, average calories / protein / carbs / fat over the
    days with food, and `days_within_10pct` of the calorie target), `targets`, `workouts`
    (logged, active days counting check-ins and gym visits, the weekly goal and the
    profile's training days), `weight` (weigh-ins and the trend's change), `measurements`
    (changes since the last set before the week), `water`, `prs`, `goal`, and for a
    finished week `checkin`.
  - **Weekly check-in.** For a finished week, the expenditure is worked out from the log
    (MacroFactor-style): over the 28 days to its Sunday (else 21), with food on at least
    70% of the days and two weigh-ins a week, energy out = average intake on logged days
    - trend change × 7,700 kcal per kg / days. An estimate outside 1,000-6,000 kcal is
    dropped (`implausible`: usually food left unlogged). From it the check-in suggests a
    calorie target for the goal's pace with the calculator's safe limits (the floors, at
    most 1 kg and 1% a week, a deficit of at most 25%, +500 kcal at most, maintenance only
    under 18, pregnant or nursing), the goal's protein, fat at least 0.8 g/kg and 20%, and
    carbs the rest. `checkin` is `{ available, decided, estimated_tdee, formula_tdee,
    suggested_calories, current_calories, change, suggest_change (false under 50 kcal),
    protein_g, carbs_g, fat_g, estimate }`, or `available: false` with `reason`
    (`no_goal`, `profile_incomplete`, `not_enough_food_days`, `not_enough_weigh_ins`,
    `implausible`). `portal_week_checkin_decide(week, accept)` answers one of the last two
    finished weeks, once (`fitness_checkin_weeks`). Accepting sets those targets
    (`targets_mode` becomes `manual`, so a weigh-in does not put the formula's back; the
    next check-in keeps adjusting them) and adds a goal version with `end_reason`
    `checkin`; declining keeps the targets. The app shows the disclaimer with it.
  - **Rules.** Weigh-ins, measurements and water are personal entries: a new day meets the
    tracking gate (the trigger, so the app, Log by chat and the AI connector meet it
    alike); correcting a day that already has one, deleting and reading stay free, as
    do the check-in answer and the start weight given at set-up. None of it earns XP,
    a badge or a streak, and calorie adherence and weight change are shown, never rewarded
    (`fitness_xp_facts` does not read these tables). The tables are closed; staff see
    weigh-ins (`weights`, with the trend, and `weight`, the status) and `measurements`
    through `member_fitness` only while the log is shared, and water and weigh-ins in its
    `days` likewise. A weigh-in from Apple Health (`source = 'health'`; "Apple Health: watches,
    bands and scales") is a gated personal entry like a typed one. Tests:
    `supabase/tests/body_tracking.test.sql`.
  - **What the app should do.** Today: a water card (+250 ml, long-press to take away)
    and a weigh-in button. A Body screen: the weight chart (dots and trend line, 1M / 3M /
    1Y / All from `portal_weight_trend`), the goal card (start → current → target bar,
    percent, the status in plain words, the projected date as "about …"), measurements
    with the body-fat estimate and its change, and the history. Monday: the week in
    numbers from `portal_week_summary(last Monday)`, then, when `checkin.available` and
    `suggest_change`, "Your body used about N kcal a day; to keep your pace, eat M"
    with Accept and Keep my targets (`portal_week_checkin_decide`), the disclaimer
    underneath. Without personal tracking these show read-only, and logging explains
    the subscription in MTDRB Go (no web purchase).
- **Goals and progress for staff** (migration `20270101090000_member_goals.sql`).
  What a business and its member are working towards, kept by the business.
  - **Two records, never mixed.** `member_main_goals` and `member_measurements` belong to the
    tenant: staff write them and the linked customer can read them. The customer's own goal,
    profile, food and weigh-ins (`fitness_*`) stay theirs, and staff see them only while
    `fitness_shares` holds. Nothing is copied from one to the other.
  - **Goals** (`lose_weight`, `gain_muscle`, `maintain`, `get_stronger`, `endurance`,
    `flexibility`, `general_fitness`, `rehab`, `sport`): one active goal per member, with a
    start and target weight, target date, weekly sessions target and a note the customer can
    read. Saving another type closes the old one as `replaced`; staff can mark one `achieved`
    or `abandoned`. A target date may not need losing more than 1 kg or 1% of body weight a
    week, or gaining more than 0.5%, counted from the latest weigh-in for a goal under way.
  - **Beside the client file** (`20261228090000_client_file.sql`). A member has one main goal
    here, and a coach can also keep a list of targets in MTDRB Go (`member_goals`: a waist, a
    lift, a number of sessions); the two are separate and nothing is copied. Readings are one
    record: `member_body_checks` is a view of `member_measurements` with a row a day for
    weight, body fat, muscle mass and waist, so a weight typed in either place shows in both.
    Anything else a coach measures (hips, an arm) shows only in the app.
  - **Measurements**: weight, body fat, muscle mass and waist, by hand or from an InBody
    print-out, one row a day. Saving a day replaces it whole, so a screen must open the day
    with the values it already has (the web does).
  - **How a goal reads** (`progress`, worked out by the database): `reached`, `on_track`,
    `behind`, `moving_away` or `not_enough_data`. A weight goal is on track up to 10 points
    under the straight line to its date; a sessions goal at 75% of its weekly target over the
    last four full weeks. A session is a day with a workout the business logged, an accepted
    check-in or, while shared, the customer's own workout. It earns no XP, badge or streak.
  - **Functions.** Staff (trainer tier + `members.manage`; writing also needs an active plan):
    `member_progress`, `member_main_goal_save`, `member_main_goal_close`, `member_main_goal_import`,
    `member_body_check_save`, `member_body_check_delete` and `member_main_goal_summary` (counts,
    no names). The browser can only read `member_main_goals` (the list's goal filter), narrowed
    by `member_main_goals_perm_sel`; the readings are closed to it.
  - **`member_fitness`** now also returns, only while shared, `profile` (sex, age, height,
    activity, experience, training set-up; never the birth date or anything about pregnancy),
    `goal`, `goal_progress` (without the planned pace, and with no status where a loss or gain
    plan is on maintenance, since that would reveal a pregnancy), the carbs and fat targets, and `weights` / `measurements`.
  - **On the web**: Members -> a member's profile -> **Goals & progress** and **Training log**
    (7 / 30 / 90 days, sessions can be added, changed and deleted), a goal filter on Members
    (`?goal=lose_weight` opens it), a goal in Add and Edit Member, and **Members by goal** on
    the dashboard (analytics: hidden on Starter).
  - **Intake goals.** `metadata.primary_goals` (Add Member), `metadata.fitness_goal` (Edit
    Member) and `metadata.goals` (CSV import) became each member's first goal and are no
    longer read. The old form saved three sessions a week for everyone without asking, so a 3
    was not carried over. A CSV import now sets goals from its Goals column
    (`weight_loss;strength`; the first one known is used).
  - **What the app should do.** On a membership's screen, call `portal_member_goals()`: one
    entry per linked membership (`member_id`, `business`, `business_kind`, `goal` with
    `progress`, `history`, `measurements` newest first, `week`, `weeks`). Show it read-only,
    labelled with the business's name: start -> now -> target bar, the status in plain words,
    sessions this week and the measurements. During set-up it can offer the business's goal as
    a starting suggestion; the customer confirms it, and it is saved with `portal_goal_set`.
    The app's business side can use the same staff functions, and could offer sharing to gym
    members as it does to a trainer's clients (`portal_fitness_share` already allows it).
  - Tests: `supabase/tests/member_goals.test.sql`, `custom_roles.test.sql`,
    `e2e/member-goals.spec.ts`.
- **First launch.** The app shows its welcome slides once per phone before the first
  sign-in, and a customer's first-run setup once per account. Finishing it sets
  `onboarded_at` in the account's user metadata (`supabase.auth.updateUser`); since
  `20261229120000_fitness_profile_and_goals.sql` the set-up is the fitness profile and
  goal above, and `portal_fitness_profile_save` sets that metadata itself, so a second
  phone or the web skips it.
- **Arabic and the Gulf.** MTDRB Go is in English and Arabic (right to left), for
  the six Gulf countries: a new trainer business, a listing and Discover offer only
  Bahrain, Kuwait, Oman, Qatar, Saudi Arabia and the UAE, and the currency follows
  the country (BHD, KWD, OMR, QAR, SAR, AED). Nothing changed in the database for
  it; this dashboard still allows any country and currency, and a business made
  with another currency keeps it in the app. The app translates labels only:
  values it writes stay in English, notably expense categories ("Equipment",
  "Rent", ...), which this dashboard reads from the same `expenses` rows.
- Limits: 200 app codes per business per hour, 10 code attempts per customer per
  hour, 10 join requests per customer per day, 60 bookings per hour, 20 change
  requests per day (`check_rate_limit`).
- The owner console refuses a manual grant over a **live App Store subscription**,
  as it already did for Paddle (only the person who subscribed, a trainer or a gym's
  admin, can cancel an App Store subscription, so Apple would keep charging them).
  Deleting such a business from the console does not stop Apple billing; the console
  says so.

**Trainer billing (App Store, through RevenueCat)**

MTDRB Go sells **MTDRB Go Pro** as an auto-renewing App Store subscription; Apple
requires in-app purchase for this. RevenueCat validates the purchase; the app logs
RevenueCat in with the Supabase user id. `apple-subscription-sync` then writes the
trainer's `platform_subscriptions` row with `payment_provider = 'apple'`,
`plan_tier = 'pro'`, the status (`trialing`, `active`, `past_due` while Apple
retries a failed payment, `cancelled`, `expired`), period end, grace end and a
scheduled `cancel_at`. `amount` holds the **monthly equivalent** in the store
currency (an annual price divided by 12); `metadata` records the product, list
price, billing period and whether it is still the free trial (`period_type`). Settings → Billing shows such a workspace as "App Store"
with no price, card or invoices, and points to Apple for changes.

It is called two ways, and in both it asks RevenueCat what the person has
(`revenuecat.ts`) instead of trusting the request:

- by the app right after a purchase or restore, with the user's own JWT (it can
  only sync itself; 30 calls an hour);
- by RevenueCat's webhook on every renewal, cancellation, billing issue, expiry,
  refund and transfer, authenticated by the Authorization value you configure in
  RevenueCat. A RevenueCat outage returns 502 so RevenueCat retries. Its *Send test event*
  button checks the set-up instead: the key, the App Store app and its in-app purchase key,
  and that each plan's entitlement and offering has its monthly and its yearly product. It is
  accepted when all of that is there, and otherwise refused with what is missing, which the
  owner console shows too.

It only writes to the business whose oldest membership for that user is `admin` (a
trainer's workspace or a gym), and never overwrites a live Paddle row: a gym still
billed by Paddle keeps that subscription until a person cancels one of the two. A live
manual grant from the owner console is replaced by a live App Store subscription,
because Apple now bills that business (a lapsed purchase never replaces a live grant).
A Paddle subscription or a manual grant unlocks a trainer workspace exactly as it
unlocks a gym.

**Gym plans are sold in the app too** (see "Pricing and billing" above). A gym's admin
buys MTDRB Gym, the one plan with every location and analytics, in MTDRB Go (`/setup/subscribe`), and
the plan also opens this dashboard (App Store Review Guideline 3.1.3(b), multiplatform
services). Other staff of a gym without a plan get a neutral screen that sells nothing
(`/setup/inactive`: check again, use the client side, sign out). A gym still billed by
Paddle keeps that subscription until it is cancelled. Re-read 3.1.3 before each
submission.

**What is read from RevenueCat** (`apple-subscription-sync/revenuecat.ts`). RevenueCat has two
versions of its API, and a secret key is made for one of them: a new project gets version 2
keys only, and version 1 refuses those with a 403. The function works with either. It asks
version 2 first and turns the answer into version 1's shape, so `handler.ts` keeps one set of
rules:

- Whether something is open is RevenueCat's `gives_access`, not the date. A refund closes it at
  once; Apple's grace period keeps it open to the end RevenueCat gives
  (`active_entitlements`), or for three days when it gives none.
- A trial stays a trial until something was paid (`total_revenue_in_usd`) or Apple has already
  renewed it.
- Test purchases (TestFlight, App Review) are asked for by name, because RevenueCat can leave
  them out otherwise. A real one that is open comes before a test one, and a purchase that does
  not say it is real counts as a test.
- An answer that can't be read is an error, never "nothing bought". When only a product's name
  can't be read, the plan still opens and MTDRB is told.
- A purchase whose product is attached to no entitlement opens nothing, and MTDRB is told which
  product to attach.

The addresses and fields were checked against types generated from RevenueCat's own description
of version 2, and the whole function was run against a stand-in RevenueCat. **Confirm with
*Send test event* and a TestFlight purchase before launch.**

**Setup**

1. Apply the migrations with the rest (`supabase db push`): `20261211090000`,
   `20261212090000`, `20261213090000` and `20261213100000`.
2. Secrets and deploy (`verify_jwt = false` is already in `supabase/config.toml`;
   the function checks the JWT or the webhook value itself):

   ```
   supabase secrets set \
     REVENUECAT_SECRET_API_KEY=... \
     REVENUECAT_WEBHOOK_AUTH="$(openssl rand -hex 32)"
   # optional: REVENUECAT_PROJECT_ID - only for a key that can see more than one project
   # optional: REVENUECAT_ENTITLEMENT=pro (the default)
   # optional: REVENUECAT_ACCEPT_SANDBOX=false - leave it on (the default) until
   #   after App Review, which buys in the sandbox; while on, TestFlight testers'
   #   free sandbox purchases also unlock workspaces.
   supabase functions deploy apple-subscription-sync
   ```

   Keep the webhook value: RevenueCat needs the same string. The secret key is made in
   RevenueCat → Project settings → API keys → *+ New*: version **V2**, with *Customer
   information* and *Project configuration* on read only and the rest on no access. (A
   version 1 key, where a project still has one, works too.)
3. RevenueCat: add the App Store app (bundle id `com.app.trainercoachios`) with its in-app
   purchase key (App Store Connect → Users and Access → Integrations → In-App Purchase;
   without it RevenueCat records no purchase), import the monthly and annual products, attach both to an entitlement named `pro`, put
   them in the current offering (the gym's `mtdrb_gym_month` and `mtdrb_gym_annual` go in
   entitlement `gym` and offering `gym`, `mtdrb_tracking_month` and `mtdrb_tracking_annual`
   in entitlement `tracking` and offering `tracking`), and add a webhook to
   `https://<project-ref>.supabase.co/functions/v1/apple-subscription-sync` with the
   Authorization header set to `REVENUECAT_WEBHOOK_AUTH`.
4. Supabase Auth:
   - **Apple** provider on, with the app's bundle id under Client IDs (the app signs
     in natively with `signInWithIdToken`, so no Services ID secret is needed for it).
   - **Redirect URLs**: add `mtdrbgo://**` so confirmation and password-reset
     emails sent from the app open the app.
5. In RevenueCat press *Send test event* on the webhook: it is accepted when everything
   above is in place. Then check with a sandbox purchase in TestFlight: within seconds the trainer's row in
   `platform_subscriptions` shows `apple` / `active` and the app unlocks; cancel in
   the sandbox and `cancel_at` appears; let it expire and the workspace locks.


### Community recipes

`supabase/migrations/20270131090000_recipes.sql`. Somebody with the tracker shares a saved meal
("My meals") to **Discover → Recipes**, with their first name and initial or "Shared anonymously".
Anybody, also signed out, can search, open and read it with its ingredients, instructions and
figures (`recipe_search`, `recipe_shelf`, `recipe_open`, the only three `anon` may call).
*Save to My meals* and *Log serving* need the tracker, like any new entry.

- **A copy, not a link.** `recipe_share()` takes a copy of the saved meal, so changing the meal
  changes nothing for others until its owner updates the shared one (`version` goes up when the
  ingredients or servings change, and somebody who has the older one open is told). A saved copy is
  an ordinary meal of whoever saved it: it outlives the recipe and its author's account, and cannot be shared as
  one's own (`fitness_meals.from_recipe`). Taking a recipe back (`recipe_unshare`) works without a
  subscription and while the part is paused; recipes of somebody whose subscription ended stay.
- **Who shared it.** An answer for other people never has the author's id, and an anonymous one has
  nothing. Hiding the person behind an anonymous recipe hides only their other anonymous ones, so
  it gives nobody away. "Coach" is a personal trainer with an active listing who shares with their
  name. The console sees whose it is either way, and the screens say so.
- **Checks before it is public**: the tracker, an account of at least a day, the sharer says it is theirs,
  no contact details or blocked words (`recipe_text_problem()`, `blocked_terms` with exceptions),
  possible macros, a question when calories and macros do not fit (then it is flagged), not the same
  dish as another (amounts compared in proportion, names through `food_words` in both languages),
  5 new a day and 100 in all.
- **After**: *Report* and *Hide recipes from this person* on every recipe. Three reports since its last change, from accounts
  older than a week, hide it until the owner decides; one the owner kept is not hidden again
  by reports until its author changes it.
- **Scanned ingredients** stay marked (`scanned`), and the screens credit Open Food Facts. The
  barcode itself never leaves its owner's meals: the barcode memory, the ingredient memory and the app's
  food list are still nobody's shared catalogue.
- **The order**: what people used lately, a coach's slightly higher among equals, and *New from the
  community* apart, one from each person. How many people used it shows from three up.
- **Words**: `food_words` is the app's own food list, made by `mtdrb-go/scripts/food-list/words-sql.mjs`
  (`machboos` finds `مجبوس`). `food_fold()` is the twin of `fold()` in `mtdrb-go/lib/foods.ts`; the same examples are in both
  tests.
- An AI app (`from_ai_app()`) cannot share, save, report or see what somebody shares.

Going live: the migration first, then the website, then the app: an older app keeps working, and
keeps a meal's instructions although it does not know them. `supabase/tests/recipes.test.sql` covers it.

### Apple Health: watches, bands and scales

MTDRB Go reads Apple Health on the iPhone, read only, once the person connects it
(`20270124090000_apple_health.sql`). One connection covers an Apple Watch and every brand whose
own app writes there: Google's does for Fitbit (Fitbit Air too), and so do Garmin Connect,
Oura, WHOOP and most smart scales. There is no connection to any of those brands' own services.

- **What comes in**: steps and active energy a day (`fitness_health_days`), workouts
  (`fitness_health_workouts`) and the day's weigh-in (`fitness_weights`, `source = 'health'`).
  `fitness_health_links` says that it is connected, when it was last updated and when it was
  stopped. Nothing else is asked for, and nothing is written to Apple Health.
- **Only the app sends it**: `portal_health_sync(from, to, days, workouts, weights, connect)`, the
  last 90 days when connecting, later at least the last 14. A workout or a weigh-in that is no
  longer in Apple Health leaves the log for the days sent; an empty list removes nothing, because
  a locked iPhone answers with nothing. `portal_health_status()`,
  `portal_health_disconnect(forget)` and `portal_health_workout_remove(id)` work from the website
  too (`/me/account`, `/me/log`).
- **What counts** (one rule each; never work it out again in a screen):
  - `fitness_health_counts()`: from 10 minutes, a walk from 30.
  - `fitness_health_same()`: whether it is a session that was logged the same day as well. Then the
    two are one workout, and calories typed for the session win. It knows the app's machines by their
    English names (`20270130090000_health_same_machines.sql` has the latest list): a new one in
    `mtdrb-go/lib/i18n-library.ts` that a watch records too is added there.
  - `fitness_health_extra()`: what a day gains, one workout at most. Streaks, XP, goals and
    challenges read it, for a workout brought in within the 7 days any entry has. Steps and
    calories never earn anything.
- **Free and paid**: steps, energy and workouts are free for everybody. A weigh-in needs the
  personal tracker, like a typed one, and never replaces a typed one.
- **Who sees it**: the person; their gym or coach only while they share their log
  (`member_fitness`: `health`, and `steps` and `active_kcal` in `days`); a challenge counts it like
  anything logged. Never an AI app: the database leaves it out for `from_ai_app()` and says so
  (`health_left_out`), and the weight in the profile with it once a weigh-in came in that way. The
  daily targets and the estimated calories used stay visible there, and the privacy page says so.
  Never in `share_*`, `marketplace_*`, advertising or iCloud.
- **Stopping**: *Stop, and keep what came in* or *Stop, and delete what came in*. Something removed
  here stays away, and Apple Health keeps its own. The download has it (`fitness.apple_health`).
- **The build**: only MTDRB Go's `full` build has the entitlement, the sentence iOS shows and the
  code (`mtdrb-go/release-checklist.md`, "The full build"). The usual build never mentions it, so
  the landing page must not promise it before a full build is in the App Store.
- Tests: `supabase/tests/apple_health.test.sql`; the website's in `portal.test.tsx` ("what a watch
  recorded"), `memberGoals.test.ts` and `watchWorkouts.test.ts`. In the demo, `customer` and
  `free` have a watch, and `new_customer` has none.

### Personal trainers on the web

A personal trainer's business (`tenants.kind = 'trainer'`) runs on this dashboard too,
with the same account as MTDRB Go, the same data and the same database rules as a
gym. Nothing in the database changed for it: the web only words and arranges the
screens the way the app does.

- **Words.** While a trainer's business is signed in, `src/businessWording.ts` lays
  the app's words over the dashboard's text: clients, sessions, packages and "your
  business", in English and Arabic (Arabic's own plural forms included).
  `AuthProvider` reads `tenants.kind` into `userMetadata.business_kind`; a gym, or
  signing out, puts the original text back. A screen a trainer sees that says member,
  class, plan or gym needs an entry there; `businessWording.test.ts` checks that each
  entry exists in its languages with the same placeholders.
- **Screens.** The sidebar is Dashboard; Clients, Sessions, Packages; Billing,
  Analytics; Tasks, Settings. A gym's own pages (the trainer list, front-desk check-in
  and its scanner screen, the point of sale, branches) are wrapped in `GymOnly` and
  send a trainer to the dashboard, and Settings has no Team tab. This mirrors the
  app (`mtdrb-go/lib/access.ts`: `trainers` and `checkIn` are gym-only), so keep the
  two in step. It is arrangement, not security: RLS and `has_permission()` are the
  same for both kinds.
- **Analytics and filters.** Branch filters, revenue by branch and the staff
  productivity charts are hidden for a trainer's business (it has no branches or
  staff); the rest is worded as clients, sessions and packages.
- **A client's coach.** A client added or imported on the web gets the business's own
  trainer row (`ownerTrainerId()`: the one `create_trainer_workspace()` made for the
  owner), as MTDRB Go and `join_request_accept()` do, so the client's app shows who
  coaches them. A new session starts with that trainer chosen.
- **Signing up.** `/signup?type=trainer` (the landing page's trainer card links
  there) asks for the name clients see and the Gulf country the trainer coaches in.
  It records `intent: "trainer"` with first and last name, as the app does.
  `create_trainer_workspace()` then runs with that country's currency and time zone:
  from the form when sign-up returns a session, or from `/welcome` after the email is
  confirmed. The trainer subscribes to MTDRB Go Pro in the app: `/subscribe` says how,
  and Settings → Billing shows MTDRB Go Pro. There is no checkout on the web.
- **Accounts without a business.** Opening the dashboard (`AuthSetup`) makes a gym
  only for an account that signed up here as one (`user_metadata.gym_name`). Every
  other account without a membership goes to `/welcome` (`setupKindFor()`):
  - a trainer finishes setting up;
  - a customer's MTDRB Go account (`intent: "client"`) goes to its own area, `/me`
    ("Customers on the web" below); `/welcome` still explains the account and links there;
  - an account that says neither is asked whether it is a gym or a trainer.

  Before this, `AuthSetup` gave each of them a "My Gym", which also made an app
  customer a gym's staff.
- **Trying it.** In the demo backend:
  - `sessionStorage["mtdrb.demoKind"] = "trainer"` plays a trainer's business
    (`useDemoKind()` in `e2e/helpers.ts`);
  - `sessionStorage["mtdrb.demoAccount"]` set to `customer`, `trainer_signup` or
    `no_business` plays an account without one.

  `e2e/trainer.spec.ts` covers the words, the hidden pages, sign-up and `/welcome`,
  with axe.

### Customers on the web (`/me`)

MTDRB Go is an iPhone app, so a member with an Android phone had nowhere to go. `/me`
is the customer's side of it in any browser, in English and Arabic, light and dark.
Every read and write is a `portal_*` function answering for
`auth.uid()`, and there is no tenant table in it (`src/api/portal.ts` is the only
client, `src/pages/portal/` the screens).

- **Who gets it** (`CustomerGuard`, `customerAreaRedirect()`). Anyone signed in with no
  staff membership. Staff are sent to the dashboard and a platform owner to the
  console. Opening it never makes a business: `setupKindFor()` stays the only gate.
- **Someone who signed up as a trainer or a gym and never finished** also lands here. A
  banner says so and takes them to `/welcome` to finish (`setupKindFor()`); ordinary
  customers never see it.
- **Signing in.** Email and password, or "Email me a sign-in link" on `/login`
  (`EmailLinkSignIn`, Supabase's magic link, `shouldCreateUser: false`), because most
  customers signed up with Apple and have no password. An unknown address gets the same
  answer as a known one, and a link that has expired or was already used returns to
  `/login` saying so. It needs `<production URL>/me` in Supabase Auth's Redirect URLs.
  Sign in with Apple is not offered on the web, and an account that hid its email has to
  use its relay address.
- **First-run set-up** (`/me/setup`), until the profile has `onboarded_at`: welcome,
  about you, activity, goal, target and pace (only for losing weight and gaining
  muscle), training, then the plan from `portal_goal_preview`. Nothing is written before
  the last step, which saves the profile and then the goal. Every question can be left
  empty and the rest can be skipped; if the calculator is missing answers, the goal is
  kept with no targets and home offers "Finish your plan". Under 18, pregnant or nursing,
  a BMI under 18.5 and a target below the healthy range are explained on the step where
  they matter. The limits in `src/utils/customerPlan.ts` mirror the database's and only
  save a round trip; `fitness_targets()` decides.
- **Home** (`/me`): today against the targets, goal progress, the weight trend, last
  week's check-in (accept or keep), this week, and streak, level and the free "I trained
  today" check-in. Weight is stated, never cheered.
- **Log** (`/me/log`): food, water, weight and measurements by day. Workouts are read
  here and logged in the app. What a watch recorded is here as well, and can be taken out.
- **Goal** (`/me/goal`): the goal, targets with how they were worked out, own numbers
  instead, the profile, the weekly workout goal, and the history of goals.
- **Memberships** (`/me/memberships`): gyms and coaches, classes to book and cancel,
  messages from the gym or coach and the switch for its reminders, invoices to read (never
  pay), requests to renew, freeze or cancel, the share switch, *Have a code?* (any code there
  is, "Invites and friends") and disconnecting.
- **Account** (`/me/account`): personal tracking, Apple Health once it was connected in the app
  (stop it, delete what came in), *Invite a friend* with the free days saved up,
  *Download my data*, sign out, delete the account. The download is `portal_export()` (`20270109090000_portal_export.sql`): one JSON
  file with the account, profile, goals and their history, the whole log, badges, shares,
  memberships with their bookings, messages, waitlists, visits, invoices, shop purchases and requests, and communities. It
  answers for `auth.uid()` only. It leaves out what a business wrote for itself about the
  person (its own notes on the member record) and other members' names. **A new table that holds something about
  a customer has to be added to it**, and to the privacy policy's section 9.
  Memberships and Account open before set-up is done.
- **Personal tracking** is not sold here. Without it the log is read-only and one
  sentence says it is a subscription in the app: no price, no button, no link. The lock
  is the database's `fitness_tracking_gate`; hiding the forms is only a courtesy.
  Deleting, the check-ins, the goal and memberships stay free. (The database also
  lets a locked account correct a day it already has; the web shows it read-only.)
- **Trying it.** In the demo backend `sessionStorage["mtdrb.demoAccount"]` set to
  `customer`, `free` (no personal tracking) or `new_customer` (`useDemoAccount()` in
  `e2e/helpers.ts`; the stand-in is `src/mocks/portalMock.ts`).

What the iOS app should mirror, so a person meets the same steps in both:

| Web | iOS |
| --- | --- |
| `/me/setup` | First-run set-up with the same steps, order and skip rules, and the plan with its breakdown and disclaimer |
| `/me` | Today against targets, goal progress, weight trend, last week's check-in |
| `/me/log` | Water, weight and measurements beside the food and workout log |
| `/me/goal` | Goal, targets (worked out or own numbers), profile and goal history |
| `/me/memberships` | The membership, booking, invoice and request screens the app already has |

### AI connector: ChatGPT, Claude and other AI apps

People can add MTDRB Go as a connector in their own ChatGPT, Claude or any other
MCP app, then tell it what they trained or ate and have it saved to their log, or
ask it about their week. Personal trainers get tools for their clients instead ("AI
connector: personal trainers", below). Three pieces:

- **`supabase/functions/mtdrb-mcp`**: the connector (Model Context Protocol over
  streamable HTTP, answered as plain JSON). Its address is
  `https://<project-ref>.supabase.co/functions/v1/mtdrb-mcp`. Tools: `log_workout`, `log_sport`,
  `log_food` (ingredients with grams and per-100 g figures go to `portal_food_save`,
  so the database works the totals out; calories-only items go to `portal_food_add`),
  `log_weight`, `log_water`, `get_goal`, `preview_goal`, `set_goal`,
  `get_weight_trend`, `get_week_summary`, `get_day`, `get_progress`,
  `get_exercise_history`, `get_recent`, `get_schedule` and `delete_entry`. Each runs
  the same `portal_*` function the app uses, as the signed-in person. `handler.ts`
  holds the customer's tools and the protocol, `coach.ts` the trainer's and `tool.ts` what
  they share; all are tested by `npm test`. `index.ts` only wires them to Supabase.
- **`/oauth/consent` on mtdrb.net** (`src/pages/OAuthConsent.tsx`): where the AI
  app sends people to sign in and allow or cancel. It shows the app's name, what
  it can and cannot do, and the host it will send them back to (a dynamically
  registered app can call itself anything, so the host is what to check).
  This dashboard's supabase-js has no `auth.oauth` methods and newer versions do
  not fit its hand-written database types, so `src/api/oauthConsent.ts` makes the
  same three Auth requests itself.
- **MTDRB Go → You → AI apps** (a trainer: **More → AI apps**): the address to copy, the
  steps, where ChatGPT, Claude, Muse, Grok and Perplexity keep it, and the connected apps
  with Disconnect (Supabase's grants). Any app that takes a connector's address and signs
  people in can connect: name some of them, never as if they were the only ones.

**Goals, weight, water and the week.**

| Tool | Runs | Notes |
| --- | --- | --- |
| `get_goal` | `portal_fitness_profile` | The goal, targets in force and progress. The profile itself (birth date, sex, pregnancy) is not sent; neither is why someone is kept at maintenance |
| `preview_goal` | `portal_fitness_profile`, `portal_goal_preview` | Saves nothing. A target weight or pace left out stays as the current goal of that type has it |
| `set_goal` | the same two, then `portal_goal_set` (`auto`) | Needs the target weight the preview showed (`null` for none; it is never filled in unseen) and `agreed_calories`, the calories it showed; if they don't match it answers with the targets and saves nothing. Keeps the steps target and a water target the person chose |
| `log_weight` | `portal_weight_trend`, `portal_weight_log` | Correcting a day keeps its body fat and names the weight replaced; a weight more than 10% off the previous weigh-in (last 60 days) is questioned (pounds sent as kg) |
| `get_weight_trend` | `portal_weight_trend` | 90 days unless asked for more (at most 730) |
| `log_water` | `portal_water_add` | A negative amount takes a mistake back |
| `get_week_summary` | `portal_week_summary` | `weeks_ago` 0 to 104. A check-in suggestion is read out for the last two finished weeks; the person answers it in the app or at `/me`. The goal and targets are today's, so a finished week has no projected date. Body measurements are left out: the consent page doesn't name them |

`delete_entry` also deletes a weigh-in, by its date. Calculated targets, projected dates,
estimated calories used and food figures are called estimates, targets come with the
not-medical-advice note, and the wording stays neutral: no praise for eating or weighing
less. A profile is filled in by its owner in MTDRB Go, never through an AI app.
`get_progress` is not marked read-only, because `portal_progress` records the badges and
weekly goals it finds reached. New weigh-ins and water meet the tracking gate in the
database, as in the app.

**Rate limit.** Each person has 60 requests a minute and 600 an hour across all their AI
apps (`RATE_LIMITS` in `handler.ts`), counted by `check_rate_limit()` under
`mcp:minute:<user id>` and `mcp:hour:<user id>`. A batch counts once per tool call and
holds at most 20 messages. Over the limit the answer is HTTP 429 with `Retry-After` and a
JSON-RPC error (`-32000`), before the account checks and with nothing run. If the counter
itself fails, the request goes through and the fault is recorded in
`platform_function_errors`. If the account can't be checked the answer is 503, not 401,
so the AI app doesn't ask the person to sign in again.

**The owner's switch.** While *AI apps* is paused in the owner console, every
request gets 503 with `Retry-After` and nothing runs (`PAUSED_REFUSAL`); it is not a 401
or 403, so connections are kept and work again when it is turned on. `/oauth/consent`
says the same instead of offering to connect.

**Who can connect.** Sign-in goes through Supabase Auth's OAuth 2.1 server, and the
token the AI app receives is a whole session for that person, not one limited to the
connector's tools. Supabase puts a `client_id` claim on those tokens and on no others,
and `from_ai_app()` reads it. While it is there `get_user_tenant_id()`,
`has_tenant_role()` and `has_permission()` answer as for someone with no business, so row
level security and every staff function are closed to the token, whatever it calls. It
can't open a business, change a membership or delete an account either.

`my_ai_account()` says what kind of login it is, and opens nothing:

| Login | What its AI app gets |
| --- | --- |
| Customer with personal tracking | The tools above, on their own log |
| Personal trainer (the admin of their own `kind = 'trainer'` business) with an active plan | The trainer's tools, below |
| Gym staff, platform owners | Nothing: the approval page offers only Cancel, and the connector answers 403 |

#### AI connector: personal trainers

The same address gives a personal trainer other tools (`supabase/functions/mtdrb-mcp/coach.ts`).
Each runs a `coach_ai_*` function (`20270114090000_trainer_ai_tools.sql`):

| Tool | Runs | Gives |
| --- | --- | --- |
| `get_overview` | `coach_ai_overview` | Today's sessions; clients gone quiet, coming less often or running out; requests and drafts waiting |
| `find_clients` | `coach_ai_clients` | Clients by first name, with package, sessions left, last and next session. A full name can be searched for; only the first comes back |
| `get_client` | `coach_ai_client` | Before a session: goal, programme and what is next, the last sessions with their sets, injuries if shared |
| `get_sessions` | `coach_ai_schedule` | The calendar, up to a month |
| `list_programmes`, `get_programme` | `coach_ai_programmes`, `coach_ai_programme` | The trainer's programmes |
| `save_programme_draft` | `coach_ai_programme_draft` | Writes a draft, or replaces one still waiting |
| `log_client_session` | `coach_ai_session_save` | A session the trainer says a client did; can mark the programme's session done, and correct one from the last week |

- **Never sent:** surnames, email addresses, phone numbers, waivers, the
  questionnaire, notes, weights and measurements, invoices, and what a client logged for
  themselves, even when they share it with the trainer.
- **Injuries are off** until the trainer turns them on in MTDRB Go (More → AI apps;
  `gym_settings.ai_share_injuries`). Then the app gets the area, how serious it is and what
  to avoid, never the trainer's description.
- **Programmes are drafts** (`programmes.draft`). The app and the database show them as
  such, `programme_assign()` refuses them, and saving one (`programme_save()`) is how the
  trainer approves it. After that the AI app can read it but not change it. At most 30 wait
  at a time.
- **It can't** book, cancel, message, charge, assign or delete.
- **Each AI app is allowed by the trainer** on the approval page, which records it
  (`trainer_ai_allow()`, `trainer_ai_apps`) from the trainer's own session, with their code
  when the business asks for one. An app someone had connected to their own log before they
  became a trainer gets nothing of the business: the connector tells them to disconnect it
  and connect it again. Disconnect in the app removes the record as well as the grant.
- Clients are told in section 9 of the privacy page.
- `supabase/tests/trainer_ai_tools.test.sql` reads every table and calls every function an
  AI app's token may call, and fails if a surname, an email or a phone number comes back.

**Setup**

1. Apply `20261216090000_progress_and_challenges.sql` and
   `20261217090000_food_ingredients.sql` (`get_progress` and ingredient logging
   need them), and `20261229120000_fitness_profile_and_goals.sql`,
   `20261230090000_body_tracking.sql` and `20261231090000_body_tracking_fixes.sql`
   (the goal, weight, water and week tools), and `20270114090000_trainer_ai_tools.sql`
   (`my_ai_account()` and the trainer's tools) before deploying this version of the
   function: without the last one it answers 503. The version before it works with that
   migration applied and goes on refusing trainers. Deploy `delete-account` too: it now
   refuses an AI app's token.
2. Supabase Dashboard → Authentication → **OAuth Server**: turn it on, set the
   authorization path to `/oauth/consent` (with the Site URL `https://mtdrb.net`
   that is `https://mtdrb.net/oauth/consent`), and allow **dynamic client
   registration** (the AI apps register themselves). The feature is in beta.
3. Authentication → URL Configuration → Redirect URLs: add
   `https://mtdrb.net/oauth/consent` (the page's "Email me a sign-in link" returns
   there, for people who signed up with Apple and have no password).
4. `supabase functions deploy mtdrb-mcp` (`verify_jwt = false` is already in
   `supabase/config.toml`: the AI app's first call has no token and must get the
   function's own 401, which says where to sign in). It needs no secrets of its own
   (the rate limit uses the service-role key Supabase provides). AI apps connected
   before a new tool was added show it after they refresh the connector.
5. Deploy this dashboard so `/oauth/consent` exists.
6. Try it: in Claude, Connectors → Add → Add custom connector with the
   address; in ChatGPT (web; not every plan has it), Plugins → + → Add custom MCP server
   with the address and OAuth. Sign in as
   a customer account, allow, and say "log pull day: lat pulldown 3x10 at 50 kg".
   A gym's staff login should get "Use a personal account". As a personal trainer, ask
   "who needs attention?" and "write Sara a 4-week strength programme", then check that the
   draft waits in the app under More → Programmes.

To run the connector against a local database without deploying, serve
`handler.ts` from Node with a `verify` that checks a locally signed token and an
`rpc` that runs `SELECT public.<function>(...)` after
`set_config('request.jwt.claims', ...)` and `SET LOCAL ROLE authenticated` (the
same thing PostgREST does), then connect with `@modelcontextprotocol/sdk`'s
`StreamableHTTPClientTransport`.

### Coaching and business tools

Trainers' tools in MTDRB Go, in three migrations and a later one (apply in order, before the website and
the app that use them):

- **`20261227090000_programmes_and_logger.sql`**: workout programmes (blocks of weeks, training
  days, exercises), one running programme per client, and the sessions done, in order, so a
  missed week skips nothing. Sets in the logger gain effort (RPE), a warm-up mark, a note and
  the exercise they were swapped from; apps that don't send them keep working.
- **`20270128090000_timed_sets.sql`**: sets counted in time and distance. A bike, a rower or a run
  has minutes and kilometres, a plank or a stretch has seconds, a carry has seconds and a weight;
  everything else keeps reps and a weight. What an exercise is counted in comes from its name:
  `mtdrb-go/lib/measure.ts` and `src/utils/exerciseMeasure.ts` hold the same rules and the same
  test examples, so change the two together.
  - `fitness_sets.seconds` and `distance_m` are optional, and `reps` is 1 for a timed set, so
    records, totals and older apps keep working. Nothing already saved was changed: a bike logged
    in reps still reads in reps.
  - A programme's exercise has an optional `unit` (`seconds` or `metres`), which `reps_min` and
    `reps_max` then count.
  - Go live in this order: this migration, then `mtdrb-mcp`, the website and the app. Before the
    migration the database would drop a time without a word.
- **`20270129090000_sports.sql`**: "Log a sport". A match, a swim or a climb is a workout of one timed
  set, with `fitness_workouts.sport` (its key) and `score`, so streaks, points, challenges and records
  count it like any session.
  - `fitness_sports()` is the list: each sport's English name, whether it has a score, a distance or
    only a time, and the distance of its best time. `mtdrb-go/lib/sports.ts`, `src/utils/sports.ts` and
    `supabase/functions/mtdrb-mcp/sports.ts` hold the same one: change the four together
    (`sports.test.ts` here and in the app).
  - A person saves with `portal_sport_save()` (behind the tracking gate, like any new workout), a coach
    with `member_sport_save()`. `portal_sports()` adds up each sport: the month, the longest, the
    fastest. A session changed into something else in an older app stops being a sport.
  - In an AI app it is the `log_sport` tool. In the app, Log by chat reads "played padel for 90
    minutes, won 6-4 6-3" with fixed rules.
  - Go live in this order: this migration, then `mtdrb-mcp`, the website and the app.
- **`20261228090000_client_file.sql`**: notes, injuries (with movements to avoid), tags, goals,
  measurements, the seven-question health questionnaire and a waiver worded by the admin.
  Customers fill in and sign their own. This is health data: say so in the privacy policy, and
  have the waiver's wording checked by a lawyer. It also had progress photos; MTDRB keeps no
  pictures of anybody's body, and `20270123090000_no_body_photos.sql` removed them. Their
  bucket, `client-photos`, is empty and closed to everyone; it can be deleted in Supabase
  (Storage).
- **`20261229090000_business_tools.sql`**: repeating invoices, `business_report()`,
  `business_insights()`, links for clients, calendar feeds and signed-in devices.
  - Repeating invoices are made by the `recurring-invoices` pg_cron job (hourly, at :17), as
    drafts unless told to issue themselves. Nothing is sent to a client.
  - `mtdrb.net/s/<token>` (`src/pages/SharedPage.tsx`) opens a workout recap (90 days), a
    monthly report or an invoice (a year). Sending again, or closing the link, erases the
    earlier page.

Edge Functions: deploy the new `calendar-feed` (the address a calendar app subscribes to is
`<project URL>/functions/v1/calendar-feed/<token>.ics`), and redeploy `platform-alerts` (it now
removes files queued in `storage_cleanup`; that needs its cron secret, "Needs you").

Tests: `supabase/tests/programmes.test.sql`, `client_file.test.sql`, `business_tools.test.sql`.

Two-step sign-in is turned on in the app (Account, Security; Supabase Auth TOTP). The app and
this website (`src/components/auth/SecondStepGate.tsx`) then ask for the code after the
password, and `/oauth/consent` waits for it too. The check is on these sign-in screens: the
database itself does not refuse a password-only session, except in the owner console and for
admins of a business that asks its staff for two steps ("Two-step sign-in for staff"). There,
`SecondStepGate` asks anyone who has an authenticator and `StaffMfaGuard` sets one up for
staff who have none, so nobody is asked twice. If
someone loses their authenticator, confirm who they are, then remove the factor in Supabase
(Authentication, Users).

## Financial document migration

New receipt and invoice records store an object path rather than a public URL. The UI requests a five-minute signed URL only when a user opens a document. Existing values that use the old Supabase public URL format are converted to their object path by `src/utils/storage.ts`; arbitrary external URLs are rejected. After confirming signed access works, remove any old public bucket access and invalidate old public URLs where your storage policy permits.

## Vercel

The repository’s `vercel.json` uses `npm ci`, `npm run build:deploy`, SPA routing, two functions in `api/` (link previews and the sitemap, see “Public pages”), and security headers including `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, and HSTS. `build:deploy` runs typecheck and `scripts/check-env.mjs`, which fails fast if the public Supabase URL/key are missing or malformed. Production source maps are disabled in `vite.config.ts`.

Use the actual Production deployment URL (Vercel → project → Domains — the one marked **Production**, not a `-git-<branch>-` preview alias). Confirm that Deployment Protection is not blocking Production if the application is intended to be publicly reachable.

Supabase’s free tier may pause a project after inactivity. If authentication or data requests hang, check whether the project is paused before diagnosing the client.

## Local development and validation

The default `npm run dev` path on `localhost` uses the mock Supabase client and demo data. This is controlled by `src/utils/isLocalhost.ts`. Use `VITE_FORCE_REAL_CLIENT=true` when testing RLS, storage, or database functions locally.

Run the following before deployment:

```bash
npm ci
npm run check:migrations
npm run typecheck
npm run lint
npm test -- --run
npm run e2e
npm run test:coverage
npm audit --omit=dev
npm run build:deploy
```

`npm run typecheck` covers the app, its tests, the browser tests and the Deno-free part of
the Edge Functions (`tsconfig.functions.json`). The functions' `index.ts` files need Deno:
CI's `edge-functions` job runs `deno check` and `deno lint` on them. CI also fails when
`npm audit --omit=dev` finds a critical or high advisory, and when the demo backend or its
data is in the production bundle (`scripts/check-dist-no-mock.mjs`). Dependabot
(`.github/dependabot.yml`) proposes updates weekly.

The dev server listens on this computer only. To open it from a phone or through a proxied
preview, start it with `VITE_DEV_HOST=1 npm run dev`.

`npm run build:deploy` must be run with the Production values configured in Vercel. A local build without `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` is expected to fail with an actionable configuration message; this prevents a blank production artifact from being published.

### Browser end-to-end and accessibility tests

`npm run e2e` starts the app on the demo backend (the same credential-free mode as `npm run dev`, so it needs no database, accounts or secrets) and drives it in a real Chromium browser with Playwright. CI runs it as the `e2e` job on every pull request.

| Spec | What it checks |
| --- | --- |
| `e2e/a11y.spec.ts` | Every public and signed-in screen scanned with axe against WCAG 2.2 level A/AA, in light and dark mode and in English and Arabic (colour contrast, labels, names, keyboard focus in dialogs, skip link). Any finding fails the run. |
| `e2e/responsive.spec.ts` | Runs on a phone (393 px) and a tablet (768 px): no sideways scrolling, minimum tap-target size, the menu button opens the navigation. English and Arabic. |
| `e2e/members.spec.ts`, `pos.spec.ts`, `billing.spec.ts`, `settings.spec.ts`, `app.spec.ts` | The main flows: member search, paging and adding a member on a plan; selling in the shop with a discount and VAT; invoices and expenses; the team, custom roles and expense categories; language, right-to-left layout, dark mode and navigation. |
| `e2e/onboarding.spec.ts` | The gym set-up wizard from start to finish, picking it up again, skipping it, who it turns away; the checklists of a new gym and a new trainer; the dashboard tour on a computer and a phone. |
| `e2e/portal.spec.ts` | The customer area at `/me`: set-up from the first question to a saved plan, home, the read-only view without personal tracking, class booking and requests, downloading one's own data, and that staff keep the dashboard. |
| `e2e/two-step.spec.ts` | Two-step sign-in: the dashboard opens only after the right code, and an admin turns it on in Settings with their own code first (`useDemoStaffMfa()`; the demo's code is 123456). |

Useful variations:

```bash
npm run e2e -- --project=phone           # one device
npm run e2e -- e2e/pos.spec.ts           # one file
npx playwright show-report               # after a CI failure, open the downloaded report
```

First run on a machine: `npx playwright install --with-deps chromium`. Where a Chromium is already installed (a sandbox), set `PW_CHROMIUM` to its path instead. The demo backend lives in `src/mocks/`; when a flow needs a database function the demo does not imitate yet, add it there (see `posMock.ts`) rather than skipping the test. Real database rules are covered by the SQL tests, not here.

The release gate should fail on lint warnings, missing coverage, or critical/high production advisories. Any temporary dependency exception must be documented with an owner and expiration date.
