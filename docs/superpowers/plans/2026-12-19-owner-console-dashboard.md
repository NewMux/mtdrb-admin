# Owner console dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the owner console's Overview with Dashboard, Money, Growth and usage, and Needs you, backed by stored App Store events, daily snapshots, an error log and a 15-minute alert job.

**Architecture:** One migration adds the tables and `platform_*` functions; each page reads one owner RPC returning JSON (Dashboard reads all three). Dollar values built from counts are computed in the browser from `runtimeConfig.ts` prices. `apple-subscription-sync` stores each RevenueCat webhook event; a new `platform-alerts` Edge Function runs checks and sends emails through Resend.

**Tech Stack:** Postgres 16 / Supabase (plpgsql, pg_cron, pg_net, Vault), Deno Edge Functions tested with Vitest, React 18 + Vite + Tailwind, Recharts, Vitest, Playwright + axe.

**Specs (read both first):** `docs/superpowers/specs/2026-12-19-owner-console-dashboard-design.md`, `docs/superpowers/specs/2026-12-19-owner-console-needs-you-design.md`. Mockup: https://claude.ai/artifact/Dgv3JuUpuWqrRbQwdw2B14 (layout and copy reference; its numbers are samples).

## Global Constraints

- Read `CLAUDE.md` first. Its rules on migrations, the owner console, accessibility and toasts apply to every task.
- Change the live database only through the one new migration file `supabase/migrations/20261226090000_owner_console_dashboard.sql` (every SQL task appends to it, in task order). Never apply anything to a live project.
- Every new owner RPC starts with `PERFORM public.require_platform_admin();`, is `SECURITY DEFINER SET search_path = ''`, is `REVOKE ALL ... FROM PUBLIC, anon, authenticated;` then `GRANT EXECUTE ... TO authenticated;`, and is added to `client_rpcs` in `supabase/tests/platform_admin_console.test.sql` (lines 259-275). Internal functions get the REVOKE and `GRANT EXECUTE ... TO service_role;` only.
- A function that inserts, updates or deletes must be `VOLATILE` (`database_health.test.sql`). Every foreign key needs an index. New tables: RLS on, no policies, `REVOKE ALL ON ... FROM anon, authenticated;`. No new table has a `tenant_id` column.
- Read RPCs: `STABLE`, `SET statement_timeout = '5s'`.
- `p_days` accepts exactly 7, 30, 90 or 365; anything else raises `invalid_parameter_value` (SQLSTATE 22023).
- Money: only `environment = 'PRODUCTION'` events count. Proceeds = `price * (1 - coalesce(tax_percentage,0) - coalesce(commission_percentage,0))`. A refund is `type = 'CANCELLATION' AND cancel_reason = 'CUSTOMER_SUPPORT'`, valued `-abs(price)`.
- Prices live only in `src/config/runtimeConfig.ts` (`GYM_PLAN_PRICE` 24.99, `TRAINER_PRO_PRICE` 9.99, `TRAINER_PRO_YEARLY_PRICE` 99.99, `TRACKER_YEARLY_PRICE` 19.99). A yearly plan's monthly value is price / 12. The database returns counts; the page multiplies.
- Plan keys everywhere: `gym_month`, `gym_year`, `trainer_month`, `trainer_year`, `tracker`.
- Owner console copy is English-only; toast text goes through `i18n.t("toasts.…")` with keys in both `src/i18n.ts` and `src/i18n.ar.ts`.
- Accessibility (`npm run e2e` runs axe): AA text colours with `dark:` variants on dark surfaces, named icon-only buttons, `overflow-x-auto` table wrappers, 24×24 px hit areas.
- Chart colours (categorical order, fixed): `#257de0`, `#f47230`, `#00b894`, `#f2a600`; lost/negative `#ec4647`; status good `#0aac23`, warning `#fbb315`, critical `#dc3c3d`, always with an icon and a label.
- Do not commit or push. Leave changes in the working tree on branch `owner-console-today`; the controller commits after the owner agrees.
- Tests: `npx vitest run <path>` for one file, `npm run validate` for lint + typecheck + all Vitest. SQL tests (`scripts/run-sql-tests.sh`) need Postgres 16, which this Mac doesn't have: write them to the house pattern (see Task 1) and they run in CI.

## File map

| File | Responsibility |
|---|---|
| `supabase/migrations/20261226090000_owner_console_dashboard.sql` | All new tables, functions, audit actions, schedules |
| `supabase/tests/support/supabase_shim.sql` | Add `email_confirmed_at`, `raw_app_meta_data` to `auth.users` |
| `supabase/tests/owner_console_dashboard.test.sql` | SQL tests for Tasks 1-4 |
| `supabase/tests/platform_admin_console.test.sql` | `client_rpcs` additions |
| `supabase/functions/_shared/report-error.ts` (+ `.test.ts`) | `reportError()` |
| `supabase/functions/_shared/billing-plan.ts` (+ `.test.ts`) | `planForProduct()` |
| `supabase/functions/apple-subscription-sync/{handler,index,handler.test}.ts` | Store webhook events |
| `supabase/functions/platform-alerts/{handler,index,handler.test}.ts` | Checks and emails |
| `supabase/config.toml` | `[functions.platform-alerts]` |
| `src/types/platformAdmin.ts` | Types for the three RPCs |
| `src/api/platformAdmin.ts` | `fetchMoney`, `fetchGrowth`, `fetchToday`, `saveCost`, `deleteCost`, `hideTodayItem`, `unhideTodayItem` |
| `src/utils/platformMetrics.ts` (+ test) | MRR, series and money maths |
| `src/mocks/platformAdminMock.ts` (+ test) | Demo backend for the new RPCs |
| `src/components/superadmin/{StatTile,Card,RangePicker,StatusIcon,MetricCharts}.tsx` | Shared console pieces |
| `src/pages/superadmin/{Dashboard,Money,Growth,NeedsYou}.tsx` (+ tests) | The pages |
| `src/pages/superadmin/SuperAdminLayout.tsx`, `src/App.tsx` | Nav and routes |
| `e2e/pages.ts` | New pages in `MAIN_PAGES` |
| `DEPLOYMENT.md`, `supabase/POST_DEPLOYMENT_CHECKLIST.md` | Docs |

---

### Task 1: Schema foundation, costs, hiding, events, snapshots

**Files:**
- Create: `supabase/migrations/20261226090000_owner_console_dashboard.sql`
- Create: `supabase/tests/owner_console_dashboard.test.sql`
- Modify: `supabase/tests/support/supabase_shim.sql` (auth.users definition)
- Modify: `supabase/tests/platform_admin_console.test.sql:259-275`

**Interfaces — Produces:**
- Tables (columns exactly):
  - `platform_billing_events(event_id text PK CHECK (char_length(event_id) BETWEEN 1 AND 200), type text NOT NULL, environment text NOT NULL CHECK (environment IN ('PRODUCTION','SANDBOX')), user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL, plan text CHECK (plan IN ('gym','trainer_pro','tracking')), billing_period text CHECK (billing_period IN ('month','year')), original_transaction_id text, product_id text, new_product_id text, store text, country_code text CHECK (country_code ~ '^[A-Z]{2}$'), currency text, price numeric(12,4), price_in_purchased_currency numeric(14,4), tax_percentage numeric(6,5), commission_percentage numeric(6,5), cancel_reason text, expiration_reason text, period_type text, purchased_at timestamptz, expiration_at timestamptz, event_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now())`; indexes on `(event_at DESC)`, `(original_transaction_id, event_at)`, `(user_id)`.
  - `platform_daily_metrics(day date PK, gym_month int, gym_year int, trainer_month int, trainer_year int, tracker int, paying_businesses int, paying_customers int, active_people_7d int, taken_at timestamptz NOT NULL DEFAULT now())`, all ints NOT NULL DEFAULT 0.
  - `platform_costs(id uuid PK DEFAULT gen_random_uuid(), name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80), amount numeric(12,2) NOT NULL CHECK (amount >= 0), period text NOT NULL CHECK (period IN ('month','year')), created_at, updated_at timestamptz NOT NULL DEFAULT now())`.
  - `platform_function_errors`, `platform_health_checks`, `platform_site_checks(checked_at timestamptz PK, ok boolean NOT NULL)`, `platform_today_hidden`, `platform_alert_log(... subject text ...)`: columns as in the Needs you spec.
- `platform_audit_log` action CHECK re-created with the 17 existing actions (see `20261225090000_owner_console_customers.sql:44-54`) plus `save_cost`, `delete_cost`, `hide_item`, `unhide_item`.
- `public.platform_record_billing_event(p_event jsonb) RETURNS boolean` — internal, VOLATILE. Inserts one row from the keys named like the columns (`event_at`, `purchased_at`, `expiration_at` as ISO strings); `ON CONFLICT (event_id) DO NOTHING`; returns true if inserted. A `user_id` that isn't in `auth.users` is stored as null.
- `public.platform_live_plan_counts() RETURNS TABLE(gym_month int, gym_year int, trainer_month int, trainer_year int, tracker int, paying_businesses int, paying_customers int)` — internal, STABLE. Same rules as `platform_overview()`'s `app_store` and `tracking.active` (live = `access_state IN ('paid','trialing','past_due')`, `payment_provider = 'apple'`, not `is_test`; tracker = active, not sandbox, `expires_at` null or future). `paying_businesses` = the four business counts summed; `paying_customers` = `tracker`.
- `public.platform_active_people(p_from timestamptz, p_to timestamptz) RETURNS int` — internal, STABLE. Distinct user ids with a `fitness_workouts.created_at`, `fitness_food.created_at` or `fitness_checkins.created_at` in `[p_from, p_to)`, union `members.user_id` of `class_bookings` with status `checked_in` or `completed` whose `classes.start_time` is in the range.
- `public.platform_take_daily_snapshot() RETURNS void` — internal, VOLATILE. Upserts the row for `(now() AT TIME ZONE 'UTC')::date` from `platform_live_plan_counts()` and `platform_active_people(now() - interval '7 days', now())`.
- `public.platform_save_cost(p_id uuid, p_name text, p_amount numeric, p_period text) RETURNS uuid` — owner, VOLATILE; null `p_id` inserts, otherwise updates (raises `no_data_found` P0002 if missing); audit `save_cost` with `{name, amount, period}`.
- `public.platform_delete_cost(p_id uuid) RETURNS void` — owner, VOLATILE; audit `delete_cost`.
- `public.platform_hide_today_item(p_key text) RETURNS void` / `public.platform_unhide_today_item(p_key text) RETURNS void` — owner, VOLATILE. Key must match `^(function|reports|site|email|sync|payment|ending|ending-tracker|stuck|setup):[A-Za-z0-9_.:-]{1,180}$` else 22023. Hide upserts `hidden_until = now() + interval '7 days'`; audit `hide_item` / `unhide_item` with `{key}`.
- Schedules: a final `DO $$ … $$` that does nothing unless `pg_available_extensions` has both `pg_cron` and `pg_net`; then `CREATE EXTENSION IF NOT EXISTS pg_cron; CREATE EXTENSION IF NOT EXISTS pg_net;`, `cron.schedule('platform-daily-snapshot', '7 * * * *', 'select public.platform_take_daily_snapshot()')` and `cron.schedule('platform-alerts', '*/15 * * * *', $job$ select net.http_post(url := 'https://dewplojbsxyytqixwfkb.supabase.co/functions/v1/platform-alerts', headers := jsonb_build_object('Content-Type','application/json','x-cron-secret', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'platform_alerts_cron_secret'), '')), body := '{}'::jsonb) $job$)`. Unschedule an existing job of the same name first, so the migration can run twice.

- [ ] **Step 1: Extend the shim.** In `supabase_shim.sql` add `email_confirmed_at timestamptz` and `raw_app_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb` to `auth.users`. Run nothing yet.
- [ ] **Step 2: Write the failing SQL tests** in `owner_console_dashboard.test.sql`, copying the harness from `supabase/tests/owner_console_customers.test.sql` lines 1-115 (BEGIN, `test.ok`, `test.expect_err`, `test.become`, `test.owner()`, fixtures) and ending with `SELECT 'ALL PASSED: ' || n || ' checks' FROM test.counter; ROLLBACK;`. Cases:
  - `platform_record_billing_event` (as `service_role`): inserting the same `event_id` twice returns true then false and leaves one row; an unknown `user_id` is stored null; `authenticated` gets 42501.
  - `platform_live_plan_counts()` with fixtures: one apple gym monthly paid, one apple gym past_due, one trainer yearly paid, one trainer monthly test (sandbox metadata), one manual complimentary, one active tracker, one sandbox tracker, one expired tracker → `gym_month = 2, trainer_year = 1, trainer_month = 0, tracker = 1, paying_businesses = 3, paying_customers = 1`.
  - `platform_take_daily_snapshot()` twice in one day leaves one row whose counts match.
  - `platform_save_cost` insert then update then `platform_delete_cost`: rows and three audit rows (`save_cost`, `save_cost`, `delete_cost`); empty name, negative amount and period `'week'` each raise 23514 or 22023; a non-owner gets 42501.
  - `platform_hide_today_item('stuck:abc')` stores `hidden_until` ≈ now + 7 days and an audit row; `'bogus'` raises 22023; unhide deletes it.
  - Each new table: RLS enabled and `has_table_privilege('authenticated', '<table>', 'SELECT')` is false.
- [ ] **Step 3: Write the migration** with the tables, the audit CHECK widening, the functions and the schedules block, following the header/REVOKE/GRANT pattern of `20261225090000_owner_console_customers.sql`.
- [ ] **Step 4: Add** `'platform_save_cost', 'platform_delete_cost', 'platform_hide_today_item', 'platform_unhide_today_item'` to `client_rpcs`.
- [ ] **Step 5: Self-check without Postgres.** Re-read the migration against `database_health.test.sql` rules (lines 76-80, 99, 145-156, 174) and `tenant_isolation.test.sql:173-198`, `account_deletion.test.sql:231-241`. Confirm every `INSERT/UPDATE/DELETE` sits in a VOLATILE function and every FK has an index.

### Task 2: `platform_money(p_days)`

**Files:** Modify the migration (append), the SQL test file, `client_rpcs`.

**Interfaces — Consumes:** Task 1 tables, `platform_live_plan_counts()`, `platform_tenant_facts()`.
**Produces:** `public.platform_money(p_days int) RETURNS jsonb`, owner RPC, STABLE, 5 s timeout:

```json
{
  "generated_at": "…", "days": 30,
  "plans": {"gym_month":0,"gym_year":0,"trainer_month":0,"trainer_year":0,"tracker":0},
  "paying": {"businesses":0,"customers":0},
  "past_due": {"gym_month":0,"gym_year":0,"trainer_month":0,"trainer_year":0},
  "turning_off": {"gym_month":0,"gym_year":0,"trainer_month":0,"trainer_year":0},
  "snapshots": [{"day":"2026-12-19","gym_month":0,"gym_year":0,"trainer_month":0,"trainer_year":0,"tracker":0,"paying_businesses":0,"paying_customers":0,"active_people_7d":0}],
  "movements": [{"week_start":"2026-12-14","plan_key":"gym_month","gained":0,"came_back":0,"lost":0}],
  "totals": {"billed":0,"commission":0,"tax":0,"proceeds":0,"refunds_count":0,"refunds_amount":0},
  "by_country": [{"country_code":"SA","gym_month":0,"gym_year":0,"trainer_month":0,"trainer_year":0,"tracker":0}],
  "coming_up": {"renewals": {"gym_month":0,"gym_year":0,"trainer_month":0,"trainer_year":0,"tracker":0}, "free_ending": 0},
  "recent_events": [{"event_id":"…","event_at":"…","type":"RENEWAL","environment":"PRODUCTION","plan_key":"tracker","country_code":"AE","price":19.99,"proceeds":16.18,"cancel_reason":null,"who_kind":"customer","who_name":null,"tenant_id":null,"user_id":"…"}],
  "costs": [{"id":"…","name":"Supabase Pro","amount":25,"period":"month"}]
}
```

Rules: `snapshots` = rows with `day >= current_date - p_days` (plus the row exactly `p_days` earlier if present), ascending. `plan_key` for an event = `gym_month|gym_year` when `plan='gym'`, `trainer_month|trainer_year` for `trainer_pro`, `tracker` for `tracking`, by `billing_period`. `movements`: production events in the window grouped by `date_trunc('week', event_at)::date` and `plan_key`; `gained` = `INITIAL_PURCHASE`; `came_back` = `RENEWAL` whose previous event (by `event_at`) with the same `original_transaction_id` is an `EXPIRATION`; `lost` = `EXPIRATION`. `totals` over production events in the window with non-null `price`: `billed` = sum(price) of non-refund events; `commission` = sum(price × commission_percentage); `tax` = sum(price × tax_percentage); `proceeds` = sum of proceeds including refunds valued `-abs(price)` with their percentages; refunds as in Global Constraints. `by_country`: live non-test subscriptions now (business rows by the user id in `payment_reference` `revenuecat:<uuid>`, trackers by `app_entitlements.user_id`), country = `country_code` of that user's latest production event, else `'unknown'`. `coming_up.renewals`: live non-test business rows with `current_period_end` in the next 30 days and `cancel_at` null, plus active non-sandbox trackers expiring in the next 30 days; `free_ending`: `access_state = 'complimentary'` with `ends_at` in the next 30 days. `recent_events`: latest 20 of any environment; `who_kind`/`who_name` from the user's admin membership's tenant (`kind`, `name`) else `'customer'`/null.

- [ ] **Step 1: Failing tests** (fixtures inserted as superuser before `test.owner()`): two snapshots 30 days apart appear in order; an `INITIAL_PURCHASE` gym monthly (price 24.99, tax 0.0909, commission 0.15) and a refund `CANCELLATION/CUSTOMER_SUPPORT` tracker with price +19.99 (tax 0, commission 0.15) → `billed = 24.99`, `refunds_count = 1`, `refunds_amount = -19.99`, `proceeds = round(24.99*(1-0.0909-0.15) + (-19.99)*(1-0.15), 2)`; a sandbox event changes nothing in `totals`; an `EXPIRATION` then `RENEWAL` on the same `original_transaction_id` gives `lost = 1, came_back = 1`; `by_country` puts the paying gym admin under its latest event's `SA`; `p_days = 14` raises 22023; non-owner 42501; `costs` lists a saved cost.
- [ ] **Step 2: Implement** `platform_money`, append to the migration; add `'platform_money'` to `client_rpcs`.
- [ ] **Step 3: Self-check** as in Task 1 Step 5.

### Task 3: `platform_growth(p_days)`

**Files:** Modify the migration (append), the SQL test file, `client_rpcs`.

**Produces:** `public.platform_growth(p_days int) RETURNS jsonb`, owner RPC, STABLE, 5 s timeout:

```json
{
  "generated_at":"…","days":30,
  "signups_daily":[{"day":"2026-12-19","customers":0,"trainers":0,"gyms":0}],
  "previous_total":0,
  "by_country":[{"country":"SA","businesses":0,"subscribed":0}],
  "business_funnel":{"gym":{"signed_up":0,"confirmed":0,"first_member":0,"subscribed":0},"trainer":{"signed_up":0,"confirmed":0,"first_member":0,"subscribed":0},"median_days_to_subscribe":null},
  "customer_funnel":{"signed_up":0,"confirmed":0,"active_week1":0,"linked":0,"bought_tracker":0},
  "active_weekly":[{"week_start":"2026-12-14","people":0}],
  "cohorts":[{"week_start":"2026-11-02","people":0,"weeks":[100,null]}],
  "activity":{"workouts":[0,0],"meals":[0,0],"checkins":[0,0],"badges":[0,0],"sessions_booked":[0,0],"sessions_held":[0,0],"no_shows":[0,0],"gym_visits":[0,0],"community_events":[0,0],"event_signups":[0,0]},
  "active_people_7d":[0,0]
}
```

Rules: window = `[now() - p_days days, now())`. `signups_daily` has one row per UTC day in the window (zeros included); customers = auth users matching `platform_customer_facts()`'s definition created that day; gyms/trainers = `tenants.created_at` by `kind`. `previous_total` = all three kinds in the window before. `by_country`: tenants created in the window, `country` from `platform_tenant_facts()` (null → `'unknown'`), `subscribed` = has a `payment_provider = 'apple'` subscription row not `is_test`. Funnels over things created in the window: business `confirmed` = its admin's `email_confirmed_at` is set; `first_member` = has a `members` row; `subscribed` as above; `median_days_to_subscribe` = median of `(platform_subscriptions.created_at - tenants.created_at)` in days, 1 decimal, null if none. Customer funnel: `confirmed` (email_confirmed_at), `active_week1` (a workout, meal or check-in within 7 days of `created_at`), `linked` (a `members.user_id` row), `bought_tracker` (an `app_entitlements` tracking row not sandbox, or a production `INITIAL_PURCHASE` with plan `tracking`). `active_weekly`: `platform_active_people(week_start, week_start + 7 days)` for each ISO week in the window (at least the last 4). `cohorts`: the last 8 ISO weeks of new customers; `weeks[n]` = percentage (integer) of the cohort active in week n after their sign-up week, null when that week hasn't ended. `activity`: `[last 7 days, the 7 before]` counts: `fitness_workouts`, `fitness_food`, `fitness_checkins`, `fitness_badges` by their created/earned time; `class_bookings` created (booked), with status `completed|checked_in` and class start in range (held), status `no_show` with class start in range; `attendance_events` with `direction = 'check_in'` and `status = 'accepted'` by `occurred_at`; `community_posts` with `kind = 'event'`, `cancelled_at` null and `starts_at` in range; `community_rsvps.created_at`. `active_people_7d` = `[platform_active_people(now()-7d, now()), platform_active_people(now()-14d, now()-7d)]`.

- [ ] **Step 1: Failing tests**: a gym and a trainer created today and one customer yesterday show in `signups_daily`; a staff member is not counted as a customer; the trainer with an admin confirmed, a member and an apple subscription counts through every funnel step; a customer with a workout 3 days after sign-up counts in `active_week1`, one at day 9 doesn't; a `no_show` booking counts in `no_shows` not `sessions_held`; a cancelled community event isn't counted; `p_days = 0` raises 22023; non-owner 42501.
- [ ] **Step 2: Implement and append**; add `'platform_growth'` to `client_rpcs`.
- [ ] **Step 3: Self-check** as in Task 1 Step 5.

### Task 4: Needs you functions

**Files:** Modify the migration (append), the SQL test file, `client_rpcs`.

**Produces:**
- `public.platform_today_items() RETURNS jsonb` (internal, `service_role`): `{"generated_at","headline":{"new_accounts_24h","paying","open_items"},"items":[Item],"hidden":[{"key","title","hidden_until"}],"job":{"last_check_at","last_morning_at"}}`, where `Item` = `{"key","urgency":"urgent"|"today","kind","title","detail","since","tenant_id","user_id","email"}` (nullable fields null). Urgent first, then oldest `since` first. Rules per the item table in the dashboard spec and the Needs you spec; `sync:failing` = an `apple-subscription-sync` error in the last 60 minutes and no `platform_billing_events.received_at` in the last 60 minutes.
- `public.platform_owner_emails() RETURNS text[]` (internal).
- `public.platform_today() RETURNS jsonb` (owner): everything from `platform_today_items()` plus `"health":{"site":{"ok","consecutive_failures","checked_at","detail"},"site_days":[{"day","checks","failed"}] (last 30 days),"setup":{"ok","missing":[],"checked_at"},"functions":[{"name","errors_24h","errors_7d","last_error_at","last_message"}] (every function seen in 7 days, plus the six live function names with zeros),"signup_emails":{"signed_up_24h","confirmed_within_hour"},"billing":{"events_24h","last_event_at","sync_errors_7d"},"alerts_sent":[{"sent_at","kind","subject","ok"}] (10),"recent_changes":[audit entries as platform_overview returns them] (10)}`.

- [ ] **Step 1: Failing tests** for each item at and just short of its threshold (function error 59 vs 61 minutes ago; report open 19 h vs 20 h; site failures 1 vs 2; unconfirmed sign-ups 2 vs 3 and one confirmed among 3; payment `past_due` test vs real; free access ending in 2 vs 4 days; stuck 2 vs 3 days; setup row with `missing = ['RESEND_API_KEY']`; no check for 61 minutes → `setup:alert-job`); a hidden key is left out and listed in `hidden`, and returns after `hidden_until` passes; `platform_today()` refuses non-owners; `platform_today_items()` refuses `authenticated`.
- [ ] **Step 2: Implement and append**; add `'platform_today'` to `client_rpcs`.
- [ ] **Step 3: Self-check** as in Task 1 Step 5.

### Task 5: Error helper and stored App Store events

**Files:**
- Create: `supabase/functions/_shared/report-error.ts`, `supabase/functions/_shared/report-error.test.ts`, `supabase/functions/_shared/billing-plan.ts`, `supabase/functions/_shared/billing-plan.test.ts`
- Modify: `supabase/functions/apple-subscription-sync/handler.ts` (`SyncDeps` at 82-102, `handleSync` at 368-421), `index.ts`, `handler.test.ts`; `delete-account/index.ts`, `invite-staff/index.ts`, `platform-invite-gym/index.ts`, `attendance-ingest/index.ts`, `mtdrb-mcp/index.ts` (beside their `console.error` lines / top-level catch)

**Produces:**
```ts
// _shared/report-error.ts
export type ErrorSink = (row: { function_name: string; message: string }) => Promise<unknown>;
export function errorMessage(error: unknown): string; // Error.message or String(error), trimmed to 500 chars
export async function reportError(sink: ErrorSink | null, functionName: string, error: unknown): Promise<void>; // never throws
export function supabaseErrorSink(client: { from(t: string): { insert(r: unknown): PromiseLike<unknown> } }): ErrorSink;

// _shared/billing-plan.ts
export type BillingPlan = { plan: "gym" | "trainer_pro" | "tracking" | null; billing_period: "month" | "year" };
export function planForProduct(productId: string | null | undefined): BillingPlan;
// /gym/i → gym; /track/i → tracking; /pro/i → trainer_pro; else null. period "year" when /annual|year|yearly|12m|1y/i (same test as isAnnualProduct), else "month".

// apple-subscription-sync: SyncDeps gains
recordEvent?: (row: Record<string, unknown>) => Promise<void>;
export function billingEventRow(event: Record<string, unknown>): Record<string, unknown> | null;
// null when id or type missing or type === "TEST"; maps RevenueCat fields to platform_billing_events columns,
// ms timestamps → ISO strings, country_code upper-cased and kept only if /^[A-Z]{2}$/, user_id = app_user_id when it is a UUID, plan/billing_period from planForProduct(product_id).
```
In `handleSync`'s webhook path, after the TEST check and before the user loop: `const row = billingEventRow(body.event); if (row && deps.recordEvent) { try { await deps.recordEvent(row) } catch (e) { deps.log("could not store the billing event", e) } }`. `index.ts` wires `recordEvent` to `service.rpc("platform_record_billing_event", { p_event: row })` (throw on `error`) and `log` additionally calls `reportError`.

- [ ] **Step 1: Failing tests**: `planForProduct` for `mtdrb_gym_month`, `mtdrb_go_pro_annual`, `mtdrb_go_pro_month`, `mtdrb_tracking_annual`, `""`; `errorMessage` trims; `reportError` swallows a throwing sink; `billingEventRow` maps a full RENEWAL (fields from the RevenueCat docs: `id`, `type`, `environment`, `app_user_id`, `product_id`, `price`, `tax_percentage`, `commission_percentage`, `country_code`, `event_timestamp_ms`, `purchased_at_ms`, `expiration_at_ms`, `original_transaction_id`, `cancel_reason`) and returns null for TEST; `handleSync` calls `recordEvent` once per webhook, not on the app path, and still returns its normal status when `recordEvent` throws.
- [ ] **Step 2: Run** `npx vitest run supabase/functions` → FAIL.
- [ ] **Step 3: Implement**; wire `reportError` in the five other functions with a service-role client they already create (or create one from `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`).
- [ ] **Step 4: Run** `npx vitest run supabase/functions` → PASS.

### Task 6: `platform-alerts` Edge Function

**Files:** Create `supabase/functions/platform-alerts/{handler.ts,index.ts,handler.test.ts}`; modify `supabase/config.toml` (new block with a comment and `verify_jwt = false`).

**Produces:** `handleAlerts(req: { method: string; cronSecret: string | null }, deps: AlertDeps): Promise<HttpResponse>` with
```ts
type AlertDeps = {
  secret: string | null; resendKey: string | null; from: string; consoleUrl: string;
  requiredSecrets: Record<string, boolean>;          // name → is set
  fetchSite: (url: string) => Promise<{ ok: boolean; status: number | null; ms: number; error?: string }>;
  db: {
    saveCheck(name: "site" | "setup", ok: boolean, detail: unknown): Promise<void>; // also bumps/resets consecutive_failures
    addSiteCheck(ok: boolean): Promise<void>;
    snapshot(): Promise<void>;
    todayItems(): Promise<TodayItems>;               // platform_today_items()
    ownerEmails(): Promise<string[]>;
    sentSince(kind: "urgent" | "morning", key: string | null, since: Date): Promise<boolean>; // ok = true rows only
    logAlert(row: { kind: string; item_key: string | null; subject: string; ok: boolean; error: string | null }): Promise<void>;
    purge(now: Date): Promise<void>;
  };
  sendEmail(to: string[], subject: string, html: string): Promise<void>; // Resend POST https://api.resend.com/emails
  now(): Date; log(message: string, detail?: unknown): void;
};
```
Behaviour exactly as the Needs you spec, steps 1-8. Use `sameSecret`-style constant-time comparison (copy from `apple-subscription-sync/handler.ts`). Email HTML escapes every interpolated value.

- [ ] **Step 1: Failing tests** (Vitest, all deps faked): 401 wrong secret, 503 no secret, 405 GET; urgent item emailed once, not again within 24 h, again after; morning at 03:59 UTC no, 04:00 yes, not twice the same day, sent with zero items ("Nothing needs you"); Resend throwing logs `ok:false` and the next run retries; no Resend key → no `sendEmail`, checks and snapshot still called; site saved not-ok when either address fails; HTML-escapes a title containing `<script>`.
- [ ] **Step 2: Run** `npx vitest run supabase/functions/platform-alerts` → FAIL. **Step 3: Implement** handler and `index.ts` (service client; `fetchSite` with `AbortSignal.timeout(10000)` and `redirect: "follow"`). **Step 4:** → PASS.

### Task 7: Web foundation (types, API, maths, mocks, nav, routes)

**Files:** Modify `src/types/platformAdmin.ts`, `src/api/platformAdmin.ts`, `src/mocks/platformAdminMock.ts`, `src/mocks/platformAdminMock.test.ts`, `src/pages/superadmin/SuperAdminLayout.tsx`, `src/App.tsx:51-56,340-356`. Create `src/utils/platformMetrics.ts`, `src/utils/platformMetrics.test.ts`, `src/components/superadmin/{StatTile,Card,RangePicker,StatusIcon}.tsx`.

**Produces:**
- Types `PlatformMoney`, `PlatformGrowth`, `PlatformToday`, `TodayItem`, `PlanCounts` (`Record<PlanKey, number>`), `PlanKey`, `RangeDays = 7 | 30 | 90 | 365`, matching Tasks 2-4 JSON exactly.
- API: `fetchMoney(days: RangeDays)`, `fetchGrowth(days)`, `fetchToday()`, `saveCost(input: {id?: string; name: string; amount: number; period: "month"|"year"}): Promise<string>`, `deleteCost(id)`, `hideTodayItem(key)`, `unhideTodayItem(key)`; each via `call()` + `expectObject` with the top-level keys.
- `platformMetrics.ts`: `PRICES` (from runtimeConfig), `monthlyValue(plan: PlanKey): number`, `mrr(counts: Partial<PlanCounts>): number` (cents-rounded), `arr(mrr)`, `weeklyMrr(snapshots): {weekStart: string; mrr: number; byPlan: PlanCounts-valued}[]` (last snapshot of each ISO week), `mrrAgo(snapshots, days): number | null`, `movementTotals(movements, from?: string): {gained: number; cameBack: number; lost: number; net: number; counts: {gained,cameBack,lost}}`, `costsMonthly(costs): number`, `percentChange(now, before): number | null`, `formatMoney(n)`.
- Shared components: `StatTile({label, value, hint, to?, delta?})`, `Card({title, hint?, action?, children})`, `RangePicker({value, onChange})` (radio-group of buttons, `aria-pressed`), `StatusIcon({status: "good"|"warning"|"critical", label})`.
- Mock: `platform_money`, `platform_growth`, `platform_today`, `platform_save_cost`, `platform_delete_cost`, `platform_hide_today_item`, `platform_unhide_today_item` in `mockPlatformRpc`, returning internally consistent sample data shaped like the mockup (e.g. plans 18/0/64/41/230, a year of snapshots, the five items).
- Nav: Dashboard (`end`), Needs you (with a count badge from `fetchToday` items; hidden on error), Money, Growth and usage, Businesses, Customers. Routes: index → Dashboard, `needs-you`, `money`, `growth`, `overview` → `<Navigate to="/superadmin" replace />`; existing routes unchanged. Delete `Overview.tsx`, its test, and `GymsByCountryCard` only once Tasks 8-11 no longer need them (do it in Task 11).

- [ ] Steps: failing `platformMetrics.test.ts` (mrr of 18/0/64/41/230 = 1813.95; arr; weeklyMrr picks each week's last snapshot; mrrAgo null with no history; movementTotals net; costsMonthly with a yearly 99 → 8.25) → implement → pass; mock tests for each new RPC; update layout and routes; `npm run validate` passes (Overview still present).

### Task 8: Dashboard page

**Files:** Create `src/pages/superadmin/Dashboard.tsx`, `src/pages/superadmin/__tests__/Dashboard.test.tsx`, `src/components/superadmin/MetricCharts.tsx`.

**Consumes:** Task 7 API, maths and components. **Produces:** `MetricCharts.tsx` exports `MrrLine({points})`, `StackedPlanArea({weeks})`, `DailyStackedBars({days, keys})`, `GainLossBars({weeks})` (Recharts `ResponsiveContainer`, tooltips, `role="img"` wrapper with an `aria-label` summary), used again in Tasks 9-10.

Layout and copy follow the mockup's Dashboard screen: header with RangePicker; Needs you strip (count, first three items, link); six StatTiles; MRR line + "MRR this month" (`movementTotals(movements, <the date 30 days ago>)`), at-risk lines from `turning_off`/`past_due` valued with `mrr()`; new accounts per day (bars), business funnel (bars from `business_funnel` gym + trainer), health summary from `today.health`. Loads `fetchMoney(range)`, `fetchGrowth(range)`, `fetchToday()` in parallel with `useRemoteData`; each section shows its own error with "Try again" without blanking the others; "No history yet" when there are no snapshots.

- [ ] Steps: failing tests (renders MRR $1,813.95 from mocked money; shows "No history yet" with empty snapshots; range change refetches with 90; a failed growth fetch shows its error while MRR still shows) → implement → pass.

### Task 9: Money page

**Files:** Create `src/pages/superadmin/Money.tsx`, its test, `src/components/superadmin/CostForm.tsx` (modal using the existing modal component pattern from `GrantAccessModal.tsx`).

Sections per the mockup's Money screen: tiles (MRR, ARR, proceeds, profit = proceeds − costsMonthly × days/30, revenue per paying business, MRR lost % = lost value ÷ `mrrAgo`), MRR by plan (StackedPlanArea) with legend, where the money went (billed, commission, tax, proceeds, costs, profit), gained and lost (GainLossBars, weekly values via `monthlyValue`), coming up (renewals valued at list price per period: yearly renewals at the yearly price), by plan table, by country table (MRR via `mrr()` per row), latest App Store activity table ("Test" badge for sandbox), running costs table with Add / Edit / Delete (confirm before delete; success and error toasts via `i18n.t("toasts.…")`, new keys in both locales), and the "Where these come from" note.

- [ ] Steps: failing tests (profit maths; costs add calls `saveCost` and refreshes; delete asks to confirm; sandbox row shows "Test") → implement → pass.

### Task 10: Growth and usage page

**Files:** Create `src/pages/superadmin/Growth.tsx`, its test.

Sections per the mockup's Growth screen: tiles; new accounts per day (DailyStackedBars, keys customers/trainers/gyms, legend with totals); businesses by country table; business funnel table (gym, trainer, all, percentages of signed up) with the "biggest drop" line computed from the data; customer funnel bars; active people per week (MrrLine-style line); cohort table (cells shaded `#1757ac`/`#2370cd` white text, `#6aabf1`/`#9dc8f7` dark text, `—` for null); "What people did" table with change %.

- [ ] Steps: failing tests (funnel percentages; biggest drop names the right step; cohort null shows "—"; change % for 47 vs 52 is "−9.6%") → implement → pass.

### Task 11: Needs you page, remove Overview

**Files:** Create `src/pages/superadmin/NeedsYou.tsx`, its test. Delete `src/pages/superadmin/Overview.tsx`, `src/pages/superadmin/__tests__/Overview.test.tsx`, and `src/components/superadmin/GymsByCountryCard.tsx` if nothing imports it.

Sections per the mockup's Needs you screen: Urgent and Today groups with each item's action (`tenant_id` → link to `/superadmin/tenants/:id`; `user_id` → `/superadmin/customers/:id`; `function:` → the Supabase function logs URL `https://supabase.com/dashboard/project/dewplojbsxyytqixwfkb/functions/<name>/logs`; `stuck:` → "Email the admin" `mailto:` plus Give free access via the existing `GrantAccessModal`), Hide for 7 days, "N hidden · Show" with Unhide; "Is everything working?" panels (website with 30-day strip, sign-ups and purchases, setup, server functions table, alerts sent, not connected yet); recent changes (`AuditList`); empty state "Nothing needs you".

- [ ] Steps: failing tests (urgent before today; hide calls `hideTodayItem` and refreshes; Show lists hidden with Unhide; empty state) → implement → pass → delete Overview files → `npm run validate` passes.

### Task 12: End-to-end list, docs, full check

**Files:** Modify `e2e/pages.ts:20-27` (add `/superadmin/money`, `/superadmin/growth`, `/superadmin/needs-you`), `e2e/app.spec.ts:87-93` if it relies on Overview text, `DEPLOYMENT.md:1178-1443` (replace "What it shows" with the four pages, add "Alerts and history" with the going-live steps from the Needs you spec), `supabase/POST_DEPLOYMENT_CHECKLIST.md:330-472` (checks: snapshot row appears within an hour; a sandbox purchase shows in Latest App Store activity as Test; Needs you shows the alert check ran; morning email arrives).

- [ ] Steps: update the files; run `npm run validate` and `npm run build` → PASS; report anything that needs Postgres or Playwright as "runs in CI".

---

## Self-review notes

- Spec coverage: Dashboard (T8), Money incl. costs and events (T1, T2, T5, T9), Growth and usage (T3, T10), Needs you incl. items, hiding, health, emails, schedules, error log (T1, T4, T5, T6, T11), docs and e2e (T12). Prices only in the web (T7).
- Names checked across tasks: `platform_record_billing_event`, `platform_live_plan_counts`, `platform_active_people`, `platform_take_daily_snapshot`, `platform_money`, `platform_growth`, `platform_today_items`, `platform_today`, `platform_owner_emails`, `platform_save_cost`, `platform_delete_cost`, `platform_hide_today_item`, `platform_unhide_today_item`; plan keys `gym_month|gym_year|trainer_month|trainer_year|tracker`.
- This plan gives contracts and test cases rather than every line of code: the implementer reads the named neighbouring files and follows their patterns.
