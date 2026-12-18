# Owner console: Needs you (alerts and health)

19 December 2026. Companion to `2026-12-19-owner-console-dashboard-design.md`, which says what the
page shows (its item table is the full list). This document is how the items, the error log, the
checks and the emails work.

## Item rules

- Each item has a stable **key** (`function:<name>`, `reports:<community id>`, `site:down`,
  `email:unconfirmed`, `sync:failing`, `payment:<tenant id>`, `ending:<tenant id>`,
  `ending-tracker:<user id>`, `stuck:<tenant id>`, `setup:<secret>`, `setup:alert-job`), used to
  hide it and to avoid emailing it twice.
- An item disappears by itself once its cause is gone.
- **Hide for 7 days** stores the key until 7 days from now; a hidden item is left off the page and
  out of every email, and comes back after 7 days if its cause is still there. Hiding and unhiding
  are written to `platform_audit_log`.
- Access states come from `platform_tenant_facts()`, so Needs you, Dashboard and Businesses agree.
  Test purchases never make a `payment:` item.
- `reports:` items show the community's name, its owner's account email, how many reports, the
  oldest one's age and reason; never the post or who reported it.
- `email:unconfirmed` counts `auth.users` created between 24 hours and 1 hour ago with
  `invited_at` null and `raw_app_meta_data->>'provider' = 'email'`; it shows when there are at
  least 3 and none has `email_confirmed_at`. It is a symptom ("check SMTP"), not a delivery report.
- The required secrets for `setup:<secret>` are `RESEND_API_KEY`, `REVENUECAT_SECRET_API_KEY` and
  `REVENUECAT_WEBHOOK_AUTH`; the alert job reports only whether each is set, never a value.
  `setup:alert-job` shows when no site or setup check has been recorded in the last 60 minutes.

## Emails

Both are sent through Resend, from `ALERTS_FROM` if set, otherwise `MTDRB Alerts
<alerts@mtdrb.net>`, to the account email of every row in `platform_admins`. Plain HTML in
English, no secrets.

- **Urgent email.** Each run, the urgent items that are open, not hidden, and not successfully
  emailed in the last 24 hours go out in one email. Subject: `MTDRB: <n> urgent – <first item's
  title>`. An item still open the next day is emailed again.
- **Morning email.** Once a day, on the first run at or after 04:00 UTC (07:00 in Bahrain): new
  accounts in the last 24 hours, businesses paying now (not test purchases), items open, then every
  open item that isn't hidden, grouped Urgent and Today, with links to the console. With nothing
  open it still goes out, saying "Nothing needs you", so a missing morning email means alerts are
  broken.

## Database (in the same migration as the dashboard)

Each table has RLS on, no policies, and is revoked from `anon` and `authenticated`.

- `platform_function_errors`: `id` (identity), `function_name` (≤ 64 characters), `message`
  (≤ 500), `created_at`; index `(function_name, created_at desc)`. Rows older than 30 days are
  deleted by the alert job.
- `platform_health_checks`: `check_name` (primary key, `site` or `setup`), `ok`, `detail` (jsonb:
  each address with its status and response time, or the missing secret names),
  `consecutive_failures`, `checked_at`. Each run also appends the site result to
  `platform_site_checks` (`checked_at`, `ok`; kept 35 days) so the page can show the last 30 days.
- `platform_today_hidden`: `item_key` (primary key, ≤ 200 characters), `hidden_until`,
  `hidden_by` (references `auth.users`, set null on delete, indexed), `hidden_at`.
- `platform_alert_log`: `id`, `kind` (`urgent` or `morning`), `item_key` (null for the morning
  email), `subject`, `sent_at`, `ok`, `error` (≤ 500); index `(kind, item_key, sent_at desc)`.
  Rows older than 90 days are deleted by the alert job.

Functions:

- `platform_today_items()`: internal, SECURITY DEFINER, STABLE, `service_role` only. Every open
  item, hidden ones left out, plus `hidden` (key, title, hidden until), `job` (last check, last
  morning email) and `headline` (`new_accounts_24h`, `paying`, `open_items`). It exists separately
  because `require_platform_admin()` needs a signed-in owner with an aal2 session, and the alert
  job has neither.
- `platform_owner_emails()`: internal, `service_role` only.
- `platform_today()`: owner RPC. `require_platform_admin()`, then the items plus the health panels
  (checks, the last 30 days of site checks, errors per function for 24 hours and 7 days with the
  last error, sign-up confirmations, App Store events in 24 hours and the last one, the last 10
  alerts sent, the last 10 console changes).
- `platform_hide_today_item(p_key)`, `platform_unhide_today_item(p_key)`: owner RPCs, VOLATILE;
  the key must start with a known prefix and be at most 200 characters.

**Schedule**: inside a `DO` block that runs only where `pg_cron` and `pg_net` exist (the local SQL
tests have neither), `create extension if not exists` for both, then a job every 15 minutes that
POSTs to `https://dewplojbsxyytqixwfkb.supabase.co/functions/v1/platform-alerts` with an
`x-cron-secret` header read from Vault (`platform_alerts_cron_secret`). Without the Vault secret
the call is refused, and Needs you shows `setup:alert-job` within the hour.

## Edge Functions

**`_shared/report-error.ts`**: `reportError(functionName, error)` inserts the name and the error's
message (first 500 characters) into `platform_function_errors` with the service role. It never
throws and never records request bodies, headers or tokens. It is called next to the existing
`console.error` lines in `apple-subscription-sync`, `delete-account`, `invite-staff`,
`platform-invite-gym`, `attendance-ingest` and `mtdrb-mcp`. The retired `paddle-*` functions are
left alone.

**`platform-alerts`** (`handler.ts` with injected dependencies, `index.ts`, `handler.test.ts` run
by Vitest, like `platform-invite-gym`):

- `verify_jwt = false` in `supabase/config.toml`, with a comment: pg_cron sends no user session.
  POST only. `x-cron-secret` is compared with `PLATFORM_ALERTS_CRON_SECRET` in constant time: 401
  if wrong, 503 if the secret isn't set.
- Each run:
  1. **Site check**: GET `https://mtdrb.net` and `https://www.mtdrb.net`, following redirects,
     10-second timeout; OK when every final status is below 400. Updates the `site` row and its
     `consecutive_failures`, and appends to `platform_site_checks`.
  2. **Setup check**: which required secrets are set (names only).
  3. `platform_take_daily_snapshot()`.
  4. Reads `platform_today_items()` and `platform_owner_emails()`.
  5. **Urgent email**, then one `platform_alert_log` row per item.
  6. **Morning email** if one is due, then its log row.
  7. Deletes old error, alert-log and site-check rows.
  8. Returns a short JSON summary (counts only).
- Without `RESEND_API_KEY` it still runs the checks and the snapshot and sends nothing; Needs you
  shows `setup:RESEND_API_KEY`.
- If Resend refuses or times out, the log row has `ok = false` and the error. Only `ok = true` rows
  count as sent, so the next run tries again.

## Tests

- **SQL**: each item at and just short of its threshold (19 vs 20 hours, 2 vs 3 sign-ups, 2 vs 3
  days, 1 vs 2 failed checks); test purchases make no `payment:` item; hidden items come back after
  `hidden_until`; hide and unhide write the audit log and refuse a malformed key; owner RPCs refuse
  non-owners and non-aal2 sessions; internal functions refuse `authenticated`.
- **Vitest** (`platform-alerts/handler.test.ts`, with fetch, clock and database injected): wrong or
  missing secret; urgent dedupe within 24 hours and a re-send after; the morning email once a day
  and only from 04:00 UTC; a Resend failure retried; no Resend key means no send but checks still
  recorded; the two-in-a-row site rule. And `reportError` never throws.

## Going live (owner)

1. **Resend**: add and verify `mtdrb.net` (DNS records in Namecheap) and create an API key. The
   same setup gives Supabase its SMTP for sign-up emails.
2. Make the cron value in Terminal (`openssl rand -hex 32`) and keep it in a password manager.
3. **Supabase → Edge Functions → Secrets**: `RESEND_API_KEY` and `PLATFORM_ALERTS_CRON_SECRET`.
4. **Supabase → Vault** (the Vault screen, not the SQL editor): a secret named
   `platform_alerts_cron_secret` with the same cron value.
5. Deploy: `supabase db push`, the updated functions and `platform-alerts`, then merge to `main`.
6. Check: within 15 minutes Needs you shows the check ran; the next morning's email arrives at 07:00.
