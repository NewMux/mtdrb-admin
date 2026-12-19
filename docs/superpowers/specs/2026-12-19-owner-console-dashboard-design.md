# Owner console: Dashboard, Money, Growth and usage, Needs you

19 December 2026. Agreed with the owner from the clickable mockup
(https://claude.ai/artifact/Dgv3JuUpuWqrRbQwdw2B14), which shows every screen with sample numbers.

## Why

The owner wants `mtdrb.net/superadmin` to show the whole business: money (MRR, ARR, what Apple
keeps, what reaches them, profit), growth, how much MTDRB Go is used, and whether everything is
working, and to tell them by email when something needs them.

Today the console has Overview, Businesses and Customers, built only from the current state of the
database. It keeps no history, so nothing can be charted over time, and nothing alerts anyone.

## What changes for the owner

The nav becomes **Dashboard · Needs you · Money · Growth and usage · Businesses · Customers**.
`/superadmin` opens on Dashboard. The current Overview page is replaced: everything it shows moves
into Dashboard, Money or Needs you. Businesses and Customers stay as they are.

Every page has a date range (7 days, 30 days, 90 days, 12 months; 30 days by default) that sets
the window for its charts and "last N days" figures. Every chart has hover values and a table or
legend that carries the same information, per the accessibility rules in `CLAUDE.md`. The console
stays English-only, except toast text (`toasts` in `src/i18n.ts` and `src/i18n.ar.ts`).

### Dashboard

- **Needs you strip**: the count of open items (urgent first) and the first three, linking to
  Needs you.
- **Six tiles**: MRR with its change against 30 days ago and a sparkline; ARR; proceeds in the
  window; paying (businesses and trackers); new accounts in the window (customers, trainers,
  gyms); active people in the last 7 days with the change against the 7 days before.
- **MRR trend** (by week) and **MRR this month** (gained from new subscriptions, came back, lost,
  net change, plus MRR at risk from subscriptions set not to renew and from billing issues).
- **New accounts per day**, the **business sign-up funnel**, and a **health** summary (site,
  server errors in 24 hours, sign-up emails confirmed, purchases syncing, the alert check).

### Money

- Tiles: MRR, ARR, proceeds, profit, revenue per paying business (a month), MRR lost in the window
  as a share of MRR at its start.
- **MRR by plan** over time (stacked: MTDRB Gym, Go Pro monthly, Go Pro yearly, personal tracker).
- **MRR gained and lost** by week.
- **Where the money went** in the window: billed, Apple's commission, tax, proceeds, running
  costs, profit.
- **Coming up** (next 30 days): renewals due, set not to renew, billing issues, free access
  ending; and refunds in the window.
- **By plan** table (price, paying, MRR, share, change in the window) and **by country** table
  (paying, MRR, share).
- **Latest App Store activity**: the 20 most recent purchases, renewals, cancellations, billing
  issues, expiries and refunds, with what was billed and what reached the owner.
- **Running costs**: a list the owner keeps (name, amount, monthly or yearly), with Add, Edit and
  Delete. Their monthly total is the "running costs" in profit.

### Growth and usage

- Tiles: new accounts, new businesses, businesses that subscribed (share and median days to
  subscribe), customers active in their first week, customers who bought the tracker, active
  people in 7 days.
- **New accounts per day** by kind (customers, trainers, gyms).
- **Businesses by country** (signed up, subscribed), from the country `platform_tenant_facts()`
  already reads from each business's settings. Customer accounts have no country, so they are not
  split by country; paying customers are, on the Money page, from the App Store country.
- **Business funnel** (gyms and trainers side by side): signed up, confirmed email, added a first
  client or member, subscribed.
- **Customer funnel**: signed up, confirmed email, logged something in their first 7 days, joined
  a gym or coach, bought the personal tracker.
- **Active people per week**, and **do customers keep coming back?**: weekly sign-up cohorts, the
  share active in each of the following weeks (up to 8).
- **What people did**: last 7 days against the 7 before, for workouts, meals, daily check-ins,
  badges earned, sessions booked, held and no-shows (`class_bookings`), gym visits recorded
  (accepted `attendance_events` check-ins), community events held and event sign-ups.

### Needs you

As specified in `2026-12-19-owner-console-needs-you-design.md`, with the health panels from the mockup:

- **Urgent** (emailed within 15 minutes) and **Today** (in the 07:00 Bahrain-time morning email)
  items, each with its action and **Hide for 7 days**; hidden items behind **Show**.
- **Is everything working?**: website (both addresses, response time, the last 30 days of
  checks), sign-ups and purchases (email sign-ups from 24 hours to 1 hour ago confirmed within an
  hour, App Store events received in
  24 hours, last purchase unlocked, purchases that failed to unlock), setup (required secrets set,
  the alert check running), **server functions** (errors caught in 24 hours and 7 days, last
  error), **alerts sent**, and **not connected yet** (app crashes, App Store reviews, support
  inbox, email delivery).

The items:

| Key | Urgency | Shown when |
|---|---|---|
| `function:<name>` | Urgent | That Edge Function recorded an error in the last 60 minutes |
| `reports:<community id>` | Urgent | The community has a report open 20 hours or more (shows its name, owner's email, count, oldest age and reason; never the post or the reporter) |
| `site:down` | Urgent | The last 2 site checks in a row failed |
| `email:unconfirmed` | Urgent | At least 3 email sign-ups (not invited, not Apple) between 24 hours and 1 hour ago, none confirmed |
| `sync:failing` | Urgent | `apple-subscription-sync` recorded an error and no App Store event was stored in the last 60 minutes |
| `payment:<tenant id>` | Today | Access state `past_due` (not a test purchase) |
| `ending:<tenant id>` / `ending-tracker:<user id>` | Today | Free access or a free tracker given from the console ends within 3 days |
| `stuck:<tenant id>` | Today | Signed up 3 or more days ago and still `awaiting_activation` |
| `setup:<secret>` | Today | `RESEND_API_KEY`, `REVENUECAT_SECRET_API_KEY` or `REVENUECAT_WEBHOOK_AUTH` isn't set |
| `setup:alert-job` | Today | No check recorded in the last 60 minutes |

Emails, hiding and the 15-minute job work as in `2026-12-19-owner-console-needs-you-design.md`: one urgent email per item per 24
hours, one morning email a day (sent even when nothing is open), from `alerts@mtdrb.net` through
Resend to every platform owner's account email.

## Where each number comes from

**Prices.** List prices in US dollars, from `src/config/runtimeConfig.ts` (gym 24.99 a month,
Go Pro 9.99 a month or 99.99 a year, tracker 19.99 a year). A yearly plan counts as a twelfth of
its price a month.

**MRR and ARR.** Live, not test, App Store subscriptions times their monthly list price:
businesses whose access state is `paid` or `past_due` (`past_due` still counts, and is shown as at
risk), and customers with an active, non-sandbox tracker. Free access and test purchases never
count. ARR is MRR × 12.

**History.** A daily snapshot (`platform_daily_metrics`) stores, per day, the number of live
subscriptions per plan, paying businesses, paying customers and active people. Trend lines and
"30 days ago" read it. It starts the day this ships; before that day the charts say "no data yet".
MRR history is snapshot counts × today's list prices. Like MRR itself, every dollar figure built
from counts is worked out in the page (as `estimateMonthlyRevenue` does today).

**Billed, proceeds, refunds, activity, gained and lost.** Every RevenueCat webhook event
`apple-subscription-sync` accepts is also stored in `platform_billing_events` (one row per event
`id`, so retries are stored once). From RevenueCat's documentation:

- `price` is the US-dollar price of the transaction, negative for a refund.
- Proceeds = `price` × (1 − `tax_percentage` − `commission_percentage`); both are RevenueCat's
  estimates, as fractions of the price. Apple's commission = `price` × `commission_percentage`;
  tax = `price` × `tax_percentage`.
- A refund is a `CANCELLATION` with `cancel_reason` `CUSTOMER_SUPPORT`. If its `price` isn't
  negative, the refund is counted as minus the absolute value. `REFUND_REVERSED` adds it back: it
  undoes the refund (refunds are counted less reversals) and is never counted as billed.
- A free trial is never MRR. **Gained**: `INITIAL_PURCHASE` events that don't start a trial
  (`period_type` `TRIAL`), and a trial converting to paid: a `RENEWAL` whose previous
  `INITIAL_PURCHASE`, `RENEWAL` or `EXPIRATION` for the same `original_transaction_id` was a trial
  start. **Came back**: a `RENEWAL` whose previous stored event for the same
  `original_transaction_id` was an `EXPIRATION`. **Lost**: `EXPIRATION` events, except a trial's.
  `PRODUCT_CHANGE` (monthly ↔ yearly) counts as neither. The database returns these as counts per
  plan and week (the charts), and per plan over the last 30 days (7 on the 7-day range) by each
  event's time (MRR this month, which whole weeks can't give); the page values them at the plan's
  monthly list price, so prices live only in `runtimeConfig.ts`.
- Only `environment = 'PRODUCTION'` events count toward money; sandbox events are stored, marked,
  and shown in the activity list as "Test".

**Country.** `country_code` of the subscriber's latest stored event.

**Accounts and businesses.** Businesses: `tenants` by `created_at` and `kind`. Customers: auth
users with no staff membership (the definition `platform_customer_facts()` uses), by
`created_at`. Days to subscribe: from `tenants.created_at` to the earliest production charge for
MTDRB Gym or Go Pro (an `INITIAL_PURCHASE` or `RENEWAL` with a price, so a free trial counts from
its first paid renewal) by one of the business's admins; not the subscription row's `created_at`,
which free access or a test purchase can make first, and not an admin's own tracker.

**Activity and active people.** Rows in the window in `fitness_workouts`, `fitness_food`,
`fitness_checkins`, `fitness_badges`, `class_bookings` (with their `classes`),
`attendance_events`, `community_posts` (`kind = 'event'`) and `community_rsvps`. An active person
is an account with a workout, meal or check-in in the week, or a booking that was checked in or
completed for a member linked to that account (`members.user_id`).

**Costs.** Rows the owner keeps in `platform_costs`; a yearly cost counts as a twelfth a month.

## How it works

### Database

One migration, committed before it goes live, with SQL tests (`supabase/tests/owner_console_dashboard.test.sql`).
New tables, each with RLS on, no policies, revoked from `anon` and `authenticated`:

- `platform_billing_events`: `event_id` (primary key), `type`, `environment`, `user_id`
  (RevenueCat's `app_user_id` when it is a Supabase user id; references `auth.users`, set null on
  delete, indexed), `plan` (`gym`, `trainer_pro` or `tracking`) and `billing_period` (`month` or
  `year`), worked out from `product_id` by the sync function, `original_transaction_id`,
  `product_id`, `new_product_id`, `store`, `country_code`, `currency`, `price`,
  `price_in_purchased_currency`, `tax_percentage`, `commission_percentage`, `cancel_reason`,
  `expiration_reason`, `period_type`, `purchased_at`, `expiration_at`, `event_at`, `received_at`.
  Indexed by `event_at` and by `(original_transaction_id, event_at)`. Never the raw body. It has
  no `tenant_id` on purpose: the schema tests require every `tenant_id` table to be deleted with
  its business, and money history must outlive a deleted business. Which business an event
  belongs to is read through the account's admin membership when needed.
- `platform_daily_metrics`: `day` (primary key) and the counts above.
- `platform_costs`: `id`, `name` (1–80 characters), `amount` (≥ 0), `period` (`month` or `year`),
  `created_at`, `updated_at`.
- `platform_function_errors`, `platform_health_checks`, `platform_today_hidden`,
  `platform_alert_log`: as in `2026-12-19-owner-console-needs-you-design.md`.

Functions (owner RPCs start with `require_platform_admin()`; internal ones are executable by
`service_role` only and stay out of `client_rpcs`):

- `platform_money(p_days int)`, `platform_growth(p_days int)`, `platform_today()`: one JSON object
  per page. STABLE, SECURITY DEFINER, a 5-second `statement_timeout` like `platform_list_tenants`.
  Dashboard calls all three and takes what it shows from them.
- `platform_save_cost(p_id uuid, p_name text, p_amount numeric, p_period text)`,
  `platform_delete_cost(p_id uuid)`, `platform_hide_today_item(p_key text)`,
  `platform_unhide_today_item(p_key text)`: VOLATILE, each writes `platform_audit_log` through
  `platform_write_audit`, whose `action` check gains `save_cost`, `delete_cost`, `hide_item` and
  `unhide_item`.
- Internal: `platform_today_items()`, `platform_owner_emails()`,
  `platform_take_daily_snapshot()` (upserts today's row) and
  `platform_record_billing_event(jsonb)` (the sync function's insert, ignoring a repeated
  `event_id`).
- `p_days` must be 7, 30, 90 or 365; anything else is refused.

**Schedules** (only where `pg_cron` exists, so local SQL tests skip them): the snapshot every
hour (`select public.platform_take_daily_snapshot()`), and `platform-alerts` every 15 minutes
through `pg_net`, with the Vault secret `platform_alerts_cron_secret`.

### Edge Functions

- `apple-subscription-sync`: after it authenticates a RevenueCat webhook and before it answers,
  stores the event with `platform_record_billing_event`. A failure to store is reported with
  `reportError` and never changes what the function does or answers.
- `_shared/report-error.ts`, the `reportError` calls in the live functions, and the new
  `platform-alerts` function: as in `2026-12-19-owner-console-needs-you-design.md`, plus the hourly snapshot as a fallback when
  the alert job runs.

### Website

- Pages `src/pages/superadmin/Dashboard.tsx`, `Money.tsx`, `Growth.tsx`, `NeedsYou.tsx`;
  `Overview.tsx` and its test are removed once Dashboard covers them. Overview's "Recent changes"
  moves to the foot of Needs you, and its businesses-by-country card to Growth. The new pages join
  `MAIN_PAGES` in `e2e/pages.ts`, so the axe and responsive runs cover them.
- Charts with Recharts (already a dependency, used by the gym analytics pages): line, stacked
  area, stacked bars and gained-and-lost bars, each with a tooltip, an `aria-label` summary and
  the mockup's colours; funnel bars and the cohort table are plain markup. Shared pieces go in
  `src/components/superadmin/`.
- `fetchMoney`, `fetchGrowth`, `fetchToday`, `saveCost`, `deleteCost`, `hideTodayItem`,
  `unhideTodayItem` in `src/api/platformAdmin.ts`, with types; demo-backend stand-ins with sample
  data for every new RPC.

## Testing

- **SQL**: the test shim's `auth.users` gains `email_confirmed_at` and `raw_app_meta_data`, which
  live Supabase has. Each figure on known rows (MRR with paid, past_due, free, test and sandbox rows; a
  refund with and without a negative price; came back after an expiry; a repeated event id stored
  once), each Needs you item at and just short of its threshold, hiding, costs, `p_days`
  validation, owner-only access and aal2, privileges for the new functions, and the existing
  `database_health` and `platform_admin_console` tests.
- **Edge Functions** (Vitest, like the existing `handler.test.ts` files): `apple-subscription-sync`
  stores each webhook event once with the right plan and period, stores nothing for `TEST` or
  the app path, and answers as before when storing fails; `platform-alerts` as in the Today
  design.
- **Web**: Vitest for each page (loading, error, empty and full states, range switch, costs form,
  hide) and the chart components; `npm run e2e` (axe) on every new screen.
- Before merging: `npm run validate`, `scripts/run-sql-tests.sh`, `npm run e2e`,
  `npm audit --omit=dev`.

## Limits, said on the pages

- Money from before this ships isn't in `platform_billing_events`, and history starts with the
  first snapshot. Nothing has been sold yet, so nothing is lost.
- Proceeds, tax and commission are RevenueCat's estimates; Apple's payout is the final figure.
- Crashes, reviews, support mail and email delivery appear only once those services are connected.
- The checks run inside Supabase, so a Supabase outage can't be reported.

## Going live (owner)

As in `2026-12-19-owner-console-needs-you-design.md` (Resend, the two secrets and the Vault value), then `supabase db push`,
deploy `apple-subscription-sync`, `platform-alerts` and the other updated functions, and merge to
`main` for Vercel. `DEPLOYMENT.md` and `supabase/POST_DEPLOYMENT_CHECKLIST.md` get the steps.
