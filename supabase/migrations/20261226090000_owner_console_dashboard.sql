-- Owner console: Dashboard, Money, Growth and usage, Needs you.
-- ============================================================================
-- Specs: docs/superpowers/specs/2026-12-19-owner-console-dashboard-design.md and
-- docs/superpowers/specs/2026-12-19-owner-console-needs-you-design.md.
--
-- The console showed only the current state of the database: it kept no
-- history and told no one when something broke. This adds:
--   * platform_billing_events: every RevenueCat webhook event that
--     apple-subscription-sync accepts, stored through
--     platform_record_billing_event() (one row per event id, so a retried
--     webhook is stored once; never the raw body). No tenant_id on purpose:
--     money history outlives a deleted business, and every tenant_id table must
--     be deleted with its business.
--   * platform_daily_metrics: one row per UTC day of live plan counts, paying
--     businesses and customers, and people active in the last 7 days
--     (platform_take_daily_snapshot(), hourly). Trends and "30 days ago" read it.
--   * platform_costs: the running costs the owner keeps, for profit
--     (platform_save_cost / platform_delete_cost, audited).
--   * Needs you: platform_function_errors (the Edge Functions' error log),
--     platform_health_checks and platform_site_checks (written by the
--     platform-alerts Edge Function), platform_today_hidden ("Hide for 7 days",
--     audited) and platform_alert_log (the emails sent).
--   * platform_money(p_days), platform_growth(p_days), platform_today(): one
--     JSON object per page. They return counts and US-dollar event amounts;
--     every dollar value built from counts (MRR, ARR) is worked out in the page
--     from src/config/runtimeConfig.ts, the only place prices live.
--   * platform_today_items() and platform_owner_emails(): the same items for
--     the platform-alerts Edge Function, which has no owner session (and so
--     cannot pass require_platform_admin()).
--   * Schedules, only where pg_cron and pg_net exist (not in the local SQL
--     tests): the snapshot every hour and platform-alerts every 15 minutes.
--
-- Every new table has RLS on, no policies, and is revoked from anon and
-- authenticated. Owner RPCs start with require_platform_admin(); internal
-- functions are executable by service_role only.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

-- App Store events as RevenueCat describes them. price is in US dollars and
-- negative for a refund; tax_percentage and commission_percentage are
-- RevenueCat's estimates, as fractions of the price.
CREATE TABLE IF NOT EXISTS public.platform_billing_events (
  event_id text PRIMARY KEY CHECK (char_length(event_id) BETWEEN 1 AND 200),
  type text NOT NULL,
  environment text NOT NULL CHECK (environment IN ('PRODUCTION', 'SANDBOX')),
  -- RevenueCat's app_user_id when it is a Supabase user id
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  -- worked out from product_id by apple-subscription-sync
  plan text CHECK (plan IN ('gym', 'trainer_pro', 'tracking')),
  billing_period text CHECK (billing_period IN ('month', 'year')),
  original_transaction_id text,
  product_id text,
  new_product_id text,
  store text,
  country_code text CHECK (country_code ~ '^[A-Z]{2}$'),
  currency text,
  price numeric(12, 4),
  price_in_purchased_currency numeric(14, 4),
  tax_percentage numeric(6, 5),
  commission_percentage numeric(6, 5),
  cancel_reason text,
  expiration_reason text,
  period_type text,
  purchased_at timestamptz,
  expiration_at timestamptz,
  event_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_billing_events_event_at ON public.platform_billing_events (event_at DESC);
CREATE INDEX IF NOT EXISTS platform_billing_events_transaction ON public.platform_billing_events (original_transaction_id, event_at);
CREATE INDEX IF NOT EXISTS platform_billing_events_user ON public.platform_billing_events (user_id);
-- "no App Store event in the last hour" (sync:failing) and "events in 24 hours"
CREATE INDEX IF NOT EXISTS platform_billing_events_received_at ON public.platform_billing_events (received_at DESC);

CREATE TABLE IF NOT EXISTS public.platform_daily_metrics (
  day date PRIMARY KEY,
  gym_month integer NOT NULL DEFAULT 0,
  gym_year integer NOT NULL DEFAULT 0,
  trainer_month integer NOT NULL DEFAULT 0,
  trainer_year integer NOT NULL DEFAULT 0,
  tracker integer NOT NULL DEFAULT 0,
  paying_businesses integer NOT NULL DEFAULT 0,
  paying_customers integer NOT NULL DEFAULT 0,
  active_people_7d integer NOT NULL DEFAULT 0,
  taken_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.platform_costs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  amount numeric(12, 2) NOT NULL CHECK (amount >= 0),
  period text NOT NULL CHECK (period IN ('month', 'year')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Written by _shared/report-error.ts in the live Edge Functions (service role):
-- the function's name and the error's message, never a body, header or token.
-- The alert job deletes rows older than 30 days.
CREATE TABLE IF NOT EXISTS public.platform_function_errors (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  function_name text NOT NULL CHECK (char_length(function_name) BETWEEN 1 AND 64),
  message text NOT NULL CHECK (char_length(message) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_function_errors_name_time ON public.platform_function_errors (function_name, created_at DESC);
CREATE INDEX IF NOT EXISTS platform_function_errors_time ON public.platform_function_errors (created_at);

-- The latest site and setup check, written by platform-alerts. detail is
-- {"addresses": [{"url", "ok", "status", "ms", "error"}]} for the site and
-- {"missing": ["RESEND_API_KEY", ...]} for the setup (secret names only).
CREATE TABLE IF NOT EXISTS public.platform_health_checks (
  check_name text PRIMARY KEY CHECK (check_name IN ('site', 'setup')),
  ok boolean NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  checked_at timestamptz NOT NULL DEFAULT now()
);

-- Every site check, kept 35 days, for the 30-day strip.
CREATE TABLE IF NOT EXISTS public.platform_site_checks (
  checked_at timestamptz PRIMARY KEY,
  ok boolean NOT NULL
);

-- "Hide for 7 days" on a Needs you item.
CREATE TABLE IF NOT EXISTS public.platform_today_hidden (
  item_key text PRIMARY KEY CHECK (char_length(item_key) BETWEEN 1 AND 200),
  hidden_until timestamptz NOT NULL,
  hidden_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  hidden_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS platform_today_hidden_hidden_by ON public.platform_today_hidden (hidden_by);

-- Every alert email platform-alerts tried to send. Only ok rows count as sent,
-- so a failed send is tried again on the next run. Kept 90 days.
CREATE TABLE IF NOT EXISTS public.platform_alert_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('urgent', 'morning')),
  -- NULL for the morning email
  item_key text CHECK (item_key IS NULL OR char_length(item_key) <= 200),
  subject text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  ok boolean NOT NULL,
  error text CHECK (error IS NULL OR char_length(error) <= 500)
);
CREATE INDEX IF NOT EXISTS platform_alert_log_kind_key_time ON public.platform_alert_log (kind, item_key, sent_at DESC);
CREATE INDEX IF NOT EXISTS platform_alert_log_time ON public.platform_alert_log (sent_at DESC);

ALTER TABLE public.platform_billing_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_daily_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_costs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_function_errors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_health_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_site_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_today_hidden ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_alert_log ENABLE ROW LEVEL SECURITY;

-- Supabase's default privileges grant to anon and authenticated directly:
-- revoke by name.
REVOKE ALL ON TABLE public.platform_billing_events, public.platform_daily_metrics, public.platform_costs,
  public.platform_function_errors, public.platform_health_checks, public.platform_site_checks,
  public.platform_today_hidden, public.platform_alert_log
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.platform_function_errors_id_seq, public.platform_alert_log_id_seq
  FROM PUBLIC, anon, authenticated;

-- The Edge Functions write these directly with the service role (report-error,
-- platform-alerts' checks, alert log and clean-up).
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.platform_function_errors, public.platform_health_checks,
  public.platform_site_checks, public.platform_alert_log TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.platform_function_errors_id_seq, public.platform_alert_log_id_seq TO service_role;

COMMENT ON TABLE public.platform_billing_events IS
  'RevenueCat webhook events apple-subscription-sync accepted, one row per event id. Written only by platform_record_billing_event; read by platform_money.';
COMMENT ON TABLE public.platform_daily_metrics IS
  'One row per UTC day of live plan counts and active people (platform_take_daily_snapshot). History for the owner console.';
COMMENT ON TABLE public.platform_costs IS
  'Running costs the platform owner keeps (platform_save_cost / platform_delete_cost).';
COMMENT ON TABLE public.platform_function_errors IS
  'Errors the live Edge Functions caught (name and message only). Read by platform_today_items / platform_today.';
COMMENT ON TABLE public.platform_health_checks IS
  'The latest site and setup checks, written by the platform-alerts Edge Function.';
COMMENT ON TABLE public.platform_site_checks IS
  'Every site check (kept 35 days), written by the platform-alerts Edge Function.';
COMMENT ON TABLE public.platform_today_hidden IS
  'Needs you items the owner hid for 7 days (platform_hide_today_item / platform_unhide_today_item).';
COMMENT ON TABLE public.platform_alert_log IS
  'Alert emails the platform-alerts Edge Function tried to send; only ok rows count as sent.';

-- ---------------------------------------------------------------------------
-- 2. Audit actions: costs and hiding
-- ---------------------------------------------------------------------------
ALTER TABLE public.platform_audit_log DROP CONSTRAINT IF EXISTS platform_audit_log_action_check;
ALTER TABLE public.platform_audit_log ADD CONSTRAINT platform_audit_log_action_check
  CHECK (action IN (
    'grant_access', 'revoke_access', 'note',
    'suspend_gym', 'unsuspend_gym', 'delete_gym',
    'ban_user', 'unban_user', 'reset_mfa', 'change_role', 'delete_user',
    'create_gym',
    'self_delete_gym', 'self_delete_user',
    'create_trainer',
    'grant_tracking', 'revoke_tracking',
    'save_cost', 'delete_cost', 'hide_item', 'unhide_item'
  ));

-- ---------------------------------------------------------------------------
-- 3. Internal helpers (service_role only)
-- ---------------------------------------------------------------------------

-- The plan key the console uses everywhere: gym_month, gym_year, trainer_month,
-- trainer_year, tracker. A missing period counts as monthly, as in
-- platform_tenant_facts().
CREATE OR REPLACE FUNCTION public.platform_plan_key(p_plan text, p_period text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE p_plan
    WHEN 'gym' THEN CASE WHEN p_period = 'year' THEN 'gym_year' ELSE 'gym_month' END
    WHEN 'trainer_pro' THEN CASE WHEN p_period = 'year' THEN 'trainer_year' ELSE 'trainer_month' END
    WHEN 'tracking' THEN 'tracker'
  END;
$$;

REVOKE ALL ON FUNCTION public.platform_plan_key(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_plan_key(text, text) TO service_role;

-- apple-subscription-sync's insert. Keys are named like the columns; the
-- timestamps are ISO strings. A repeated event_id is ignored (RevenueCat
-- retries webhooks): returns true only when a row was stored. A user_id that
-- is not a Supabase account is stored as NULL, and so is a country code that
-- is not two letters.
CREATE OR REPLACE FUNCTION public.platform_record_billing_event(p_event jsonb)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_text text := btrim(COALESCE(p_event ->> 'user_id', ''));
  v_country text := upper(btrim(COALESCE(p_event ->> 'country_code', '')));
  v_user uuid;
  v_stored integer;
BEGIN
  IF p_event IS NULL OR jsonb_typeof(p_event) <> 'object' THEN
    RAISE EXCEPTION 'An event object is required' USING ERRCODE = '22023';
  END IF;

  IF v_user_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_user := v_user_text::uuid;
    IF NOT EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = v_user) THEN
      v_user := NULL;
    END IF;
  END IF;

  INSERT INTO public.platform_billing_events (
    event_id, type, environment, user_id, plan, billing_period,
    original_transaction_id, product_id, new_product_id, store, country_code, currency,
    price, price_in_purchased_currency, tax_percentage, commission_percentage,
    cancel_reason, expiration_reason, period_type, purchased_at, expiration_at, event_at
  ) VALUES (
    p_event ->> 'event_id',
    p_event ->> 'type',
    upper(p_event ->> 'environment'),
    v_user,
    CASE WHEN p_event ->> 'plan' IN ('gym', 'trainer_pro', 'tracking') THEN p_event ->> 'plan' END,
    CASE WHEN p_event ->> 'billing_period' IN ('month', 'year') THEN p_event ->> 'billing_period' END,
    NULLIF(p_event ->> 'original_transaction_id', ''),
    NULLIF(p_event ->> 'product_id', ''),
    NULLIF(p_event ->> 'new_product_id', ''),
    NULLIF(p_event ->> 'store', ''),
    CASE WHEN v_country ~ '^[A-Z]{2}$' THEN v_country END,
    NULLIF(p_event ->> 'currency', ''),
    NULLIF(p_event ->> 'price', '')::numeric,
    NULLIF(p_event ->> 'price_in_purchased_currency', '')::numeric,
    NULLIF(p_event ->> 'tax_percentage', '')::numeric,
    NULLIF(p_event ->> 'commission_percentage', '')::numeric,
    NULLIF(p_event ->> 'cancel_reason', ''),
    NULLIF(p_event ->> 'expiration_reason', ''),
    NULLIF(p_event ->> 'period_type', ''),
    NULLIF(p_event ->> 'purchased_at', '')::timestamptz,
    NULLIF(p_event ->> 'expiration_at', '')::timestamptz,
    COALESCE(NULLIF(p_event ->> 'event_at', '')::timestamptz, now())
  )
  ON CONFLICT (event_id) DO NOTHING;

  GET DIAGNOSTICS v_stored = ROW_COUNT;
  RETURN v_stored = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.platform_record_billing_event(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_record_billing_event(jsonb) TO service_role;

-- Live, real App Store subscriptions now, by plan: what MRR, ARR, paying, the
-- snapshots and Needs you's headline count. A business row is live when its
-- access state is paid or past_due (past_due still counts, shown as at risk),
-- it is an App Store row and not a sandbox purchase; a free trial is not paying
-- yet, so 'trialing' never counts. A tracker is an active, non-sandbox
-- entitlement whose year has not ended. Free access never counts.
CREATE OR REPLACE FUNCTION public.platform_live_plan_counts()
RETURNS TABLE (
  gym_month integer,
  gym_year integer,
  trainer_month integer,
  trainer_year integer,
  tracker integer,
  paying_businesses integer,
  paying_customers integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH apple AS (
    SELECT f.app_plan, f.billing_period
    FROM public.platform_tenant_facts() AS f
    WHERE f.access_state IN ('paid', 'past_due')
      AND f.payment_provider = 'apple'
      AND NOT f.is_test
  ),
  b AS (
    SELECT
      (count(*) FILTER (WHERE apple.app_plan = 'gym' AND apple.billing_period = 'month'))::integer AS gm,
      (count(*) FILTER (WHERE apple.app_plan = 'gym' AND apple.billing_period = 'year'))::integer AS gy,
      (count(*) FILTER (WHERE apple.app_plan = 'trainer_pro' AND apple.billing_period = 'month'))::integer AS tm,
      (count(*) FILTER (WHERE apple.app_plan = 'trainer_pro' AND apple.billing_period = 'year'))::integer AS ty
    FROM apple
  ),
  t AS (
    SELECT count(*)::integer AS n
    FROM public.app_entitlements AS e
    WHERE e.entitlement = 'tracking'
      AND e.status = 'active'
      AND NOT e.sandbox
      AND (e.expires_at IS NULL OR e.expires_at > now())
  )
  SELECT b.gm, b.gy, b.tm, b.ty, t.n, b.gm + b.gy + b.tm + b.ty, t.n
  FROM b CROSS JOIN t;
$$;

REVOKE ALL ON FUNCTION public.platform_live_plan_counts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_live_plan_counts() TO service_role;

-- Who was active in [p_from, p_to), and when: a workout, meal or daily
-- check-in logged by the account, or a session booking checked in or completed
-- for a member linked to the account (by the session's start). Badges, RSVPs
-- and gym door events do not make a person active. platform_active_people()
-- and platform_growth() both read this, so they agree.
CREATE OR REPLACE FUNCTION public.platform_activity(p_from timestamptz, p_to timestamptz)
RETURNS TABLE (user_id uuid, active_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT w.user_id, w.created_at
  FROM public.fitness_workouts AS w
  WHERE w.user_id IS NOT NULL AND w.created_at >= p_from AND w.created_at < p_to
  UNION ALL
  SELECT fd.user_id, fd.created_at
  FROM public.fitness_food AS fd
  WHERE fd.created_at >= p_from AND fd.created_at < p_to
  UNION ALL
  SELECT ck.user_id, ck.created_at
  FROM public.fitness_checkins AS ck
  WHERE ck.created_at >= p_from AND ck.created_at < p_to
  UNION ALL
  SELECT m.user_id, cl.start_time
  FROM public.class_bookings AS cb
  JOIN public.classes AS cl ON cl.id = cb.class_id
  JOIN public.members AS m ON m.id = cb.member_id
  WHERE cb.status IN ('checked_in', 'completed')
    AND m.user_id IS NOT NULL
    AND cl.start_time >= p_from AND cl.start_time < p_to;
$$;

REVOKE ALL ON FUNCTION public.platform_activity(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_activity(timestamptz, timestamptz) TO service_role;

-- How many different people were active in [p_from, p_to).
CREATE OR REPLACE FUNCTION public.platform_active_people(p_from timestamptz, p_to timestamptz)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT count(DISTINCT a.user_id)::integer
  FROM public.platform_activity(p_from, p_to) AS a;
$$;

REVOKE ALL ON FUNCTION public.platform_active_people(timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_active_people(timestamptz, timestamptz) TO service_role;

-- Today's row (UTC) of the history, replaced each time it runs.
CREATE OR REPLACE FUNCTION public.platform_take_daily_snapshot()
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_counts record;
  v_active integer;
BEGIN
  SELECT * INTO v_counts FROM public.platform_live_plan_counts();
  v_active := public.platform_active_people(now() - interval '7 days', now());

  INSERT INTO public.platform_daily_metrics AS d (
    day, gym_month, gym_year, trainer_month, trainer_year, tracker,
    paying_businesses, paying_customers, active_people_7d, taken_at
  ) VALUES (
    (now() AT TIME ZONE 'UTC')::date,
    v_counts.gym_month, v_counts.gym_year, v_counts.trainer_month, v_counts.trainer_year, v_counts.tracker,
    v_counts.paying_businesses, v_counts.paying_customers, v_active, now()
  )
  ON CONFLICT (day) DO UPDATE SET
    gym_month = EXCLUDED.gym_month,
    gym_year = EXCLUDED.gym_year,
    trainer_month = EXCLUDED.trainer_month,
    trainer_year = EXCLUDED.trainer_year,
    tracker = EXCLUDED.tracker,
    paying_businesses = EXCLUDED.paying_businesses,
    paying_customers = EXCLUDED.paying_customers,
    active_people_7d = EXCLUDED.active_people_7d,
    taken_at = EXCLUDED.taken_at;
END;
$$;

REVOKE ALL ON FUNCTION public.platform_take_daily_snapshot() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_take_daily_snapshot() TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Owner writes: running costs, hiding Needs you items
-- ---------------------------------------------------------------------------

-- p_id NULL adds a cost; otherwise it changes that one.
CREATE OR REPLACE FUNCTION public.platform_save_cost(p_id uuid, p_name text, p_amount numeric, p_period text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name text := btrim(COALESCE(p_name, ''));
  v_amount numeric := round(p_amount, 2);
  v_id uuid;
BEGIN
  PERFORM public.require_platform_admin();

  IF char_length(v_name) < 1 OR char_length(v_name) > 80 THEN
    RAISE EXCEPTION 'A name of 1 to 80 characters is required' USING ERRCODE = '22023';
  END IF;
  -- NaN and Infinity sort above every number, so the upper bound refuses them.
  IF v_amount IS NULL OR v_amount < 0 OR v_amount > 9999999999.99 THEN
    RAISE EXCEPTION 'The amount must be a number of 0 or more' USING ERRCODE = '22023';
  END IF;
  IF p_period IS NULL OR p_period NOT IN ('month', 'year') THEN
    RAISE EXCEPTION 'The period must be month or year' USING ERRCODE = '22023';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.platform_costs (name, amount, period)
    VALUES (v_name, v_amount, p_period)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.platform_costs AS c
    SET name = v_name, amount = v_amount, period = p_period, updated_at = now()
    WHERE c.id = p_id
    RETURNING c.id INTO v_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cost not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  PERFORM public.platform_write_audit(
    'save_cost', NULL, NULL,
    jsonb_build_object('id', v_id, 'created', p_id IS NULL, 'name', v_name, 'amount', v_amount, 'period', p_period)
  );

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.platform_save_cost(uuid, text, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_save_cost(uuid, text, numeric, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.platform_delete_cost(p_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.platform_costs;
BEGIN
  PERFORM public.require_platform_admin();

  DELETE FROM public.platform_costs AS c WHERE c.id = p_id RETURNING c.* INTO v_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cost not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM public.platform_write_audit(
    'delete_cost', NULL, NULL,
    jsonb_build_object('id', v_row.id, 'name', v_row.name, 'amount', v_row.amount, 'period', v_row.period)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.platform_delete_cost(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_delete_cost(uuid) TO authenticated;

-- A key must start with a known prefix (see platform_today_items()).
CREATE OR REPLACE FUNCTION public.platform_hide_today_item(p_key text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_until timestamptz := now() + interval '7 days';
BEGIN
  PERFORM public.require_platform_admin();

  IF p_key IS NULL
     OR p_key !~ '^(function|reports|site|email|sync|payment|ending|ending-tracker|stuck|setup):[A-Za-z0-9_.:-]{1,180}$' THEN
    RAISE EXCEPTION 'Unknown item' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.platform_today_hidden AS h (item_key, hidden_until, hidden_by, hidden_at)
  VALUES (p_key, v_until, (SELECT auth.uid()), now())
  ON CONFLICT (item_key) DO UPDATE SET
    hidden_until = EXCLUDED.hidden_until,
    hidden_by = EXCLUDED.hidden_by,
    hidden_at = EXCLUDED.hidden_at;

  PERFORM public.platform_write_audit('hide_item', NULL, NULL, jsonb_build_object('key', p_key, 'hidden_until', v_until));
END;
$$;

REVOKE ALL ON FUNCTION public.platform_hide_today_item(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_hide_today_item(text) TO authenticated;

-- Unhiding an item that is not hidden does nothing (and writes no audit row).
CREATE OR REPLACE FUNCTION public.platform_unhide_today_item(p_key text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.require_platform_admin();

  IF p_key IS NULL
     OR p_key !~ '^(function|reports|site|email|sync|payment|ending|ending-tracker|stuck|setup):[A-Za-z0-9_.:-]{1,180}$' THEN
    RAISE EXCEPTION 'Unknown item' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.platform_today_hidden AS h WHERE h.item_key = p_key;
  IF FOUND THEN
    PERFORM public.platform_write_audit('unhide_item', NULL, NULL, jsonb_build_object('key', p_key));
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.platform_unhide_today_item(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_unhide_today_item(text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Money
-- ---------------------------------------------------------------------------
-- p_days is 7, 30, 90 or 365. Only PRODUCTION events count toward money.
--   * A refund is a CANCELLATION with cancel_reason CUSTOMER_SUPPORT, valued
--     -abs(price) whatever the sign RevenueCat sent. REFUND_REVERSED undoes a
--     refund: valued +abs(price), it is not a sale.
--   * Money events are refunds, REFUND_REVERSED and the events that charge:
--     INITIAL_PURCHASE, RENEWAL and NON_RENEWING_PURCHASE. Any price on another
--     event (an expiry, a product change, a billing issue) is not a charge and
--     is left out, so nothing is counted twice.
--   * billed = the charges (refunds and reversals apart); refunds_amount =
--     refunds and reversals together (negative, or positive when a refund from
--     before the window was reversed in it); refunds_count = refunds less
--     reversals, never below 0; commission and tax = value x percentage over
--     every money event (a refund gives them back, a reversal takes them
--     again); proceeds = value x (1 - tax - commission), so proceeds = billed +
--     refunds_amount - commission - tax.
--   * movements by ISO week (UTC) and plan. A free trial is never MRR, so:
--     gained = an INITIAL_PURCHASE that is not a trial start (period_type
--     TRIAL), or a trial converting to paid: a RENEWAL whose previous
--     INITIAL_PURCHASE, RENEWAL or EXPIRATION of the same
--     original_transaction_id is a trial start (a cancellation, billing issue
--     or product change in between does not hide it); came back = a RENEWAL
--     whose previous stored event of the same original_transaction_id is an
--     EXPIRATION; lost = an EXPIRATION that is not a trial's. PRODUCT_CHANGE is
--     neither. The first week starts before the window, and holds only the
--     window's events.
--   * recent: the same three per plan (all five, zeros included), counted by
--     event time over the last least(p_days, 30) days: Dashboard's "MRR this
--     month" (or "this week"), which whole weeks cannot give.
--   * Live business subscriptions (plans, past_due, turning_off, by_country,
--     coming_up renewals) are paid or past_due, never a free trial.
--   * by_country: live subscriptions now, placed by the country of the
--     subscriber's latest production event ('unknown' without one).
CREATE OR REPLACE FUNCTION public.platform_money(p_days integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '5s'
AS $$
DECLARE
  v_from timestamptz;
  v_recent_days integer;
  v_recent_from timestamptz;
  v_today date := (now() AT TIME ZONE 'UTC')::date;
  v_counts record;
  v_result jsonb;
BEGIN
  PERFORM public.require_platform_admin();

  IF p_days IS NULL OR p_days NOT IN (7, 30, 90, 365) THEN
    RAISE EXCEPTION 'Choose 7, 30, 90 or 365 days' USING ERRCODE = '22023';
  END IF;
  v_from := now() - make_interval(days => p_days);
  v_recent_days := LEAST(p_days, 30);
  v_recent_from := now() - make_interval(days => v_recent_days);

  SELECT * INTO v_counts FROM public.platform_live_plan_counts();

  WITH facts AS (
    SELECT f.*, public.platform_plan_key(f.app_plan, f.billing_period) AS plan_key
    FROM public.platform_tenant_facts() AS f
  ),
  live AS (
    SELECT facts.*
    FROM facts
    WHERE facts.access_state IN ('paid', 'past_due')
      AND facts.payment_provider = 'apple'
      AND NOT facts.is_test
  ),
  ev AS (
    SELECT
      e.*,
      public.platform_plan_key(e.plan, e.billing_period) AS plan_key,
      COALESCE(e.type = 'CANCELLATION' AND e.cancel_reason = 'CUSTOMER_SUPPORT', false) AS is_refund,
      COALESCE(e.type = 'REFUND_REVERSED', false) AS is_reversal,
      CASE
        WHEN e.type = 'CANCELLATION' AND e.cancel_reason = 'CUSTOMER_SUPPORT' THEN -abs(e.price)
        WHEN e.type = 'REFUND_REVERSED' THEN abs(e.price)
        WHEN e.type IN ('INITIAL_PURCHASE', 'RENEWAL', 'NON_RENEWING_PURCHASE') THEN e.price
      END AS signed_price
    FROM public.platform_billing_events AS e
  ),
  paid_events AS (
    SELECT ev.*
    FROM ev
    WHERE ev.environment = 'PRODUCTION'
      AND ev.signed_price IS NOT NULL
      AND ev.event_at >= v_from
  ),
  -- Each production event with the one before it of the same purchase
  -- (original_transaction_id): any event (previous_type, for came back), and
  -- the previous INITIAL_PURCHASE, RENEWAL or EXPIRATION (previous_life_*, for
  -- a trial's conversion, so a cancellation, billing issue or product change
  -- in between does not hide it).
  prod AS (
    SELECT
      ev.event_at,
      ev.type,
      ev.plan_key,
      ev.period_type,
      CASE WHEN ev.original_transaction_id IS NOT NULL THEN lag(ev.type) OVER purchase END AS previous_type,
      CASE WHEN ev.original_transaction_id IS NOT NULL THEN lag(ev.type) OVER life END AS previous_life_type,
      CASE WHEN ev.original_transaction_id IS NOT NULL THEN lag(ev.period_type) OVER life END AS previous_life_period_type
    FROM ev
    WHERE ev.environment = 'PRODUCTION'
    WINDOW
      purchase AS (PARTITION BY ev.original_transaction_id ORDER BY ev.event_at, ev.received_at, ev.event_id),
      life AS (
        PARTITION BY ev.original_transaction_id, ev.type IN ('INITIAL_PURCHASE', 'RENEWAL', 'EXPIRATION')
        ORDER BY ev.event_at, ev.received_at, ev.event_id
      )
  ),
  -- The window's movements. A free trial is never MRR: its start is not
  -- gained and its lapse is not lost; its conversion to paid is gained.
  moving AS (
    SELECT x.event_at, x.plan_key, x.movement
    FROM (
      SELECT
        p.event_at,
        p.plan_key,
        CASE
          WHEN p.type = 'RENEWAL' AND p.previous_type = 'EXPIRATION' THEN 'came_back'
          WHEN p.type IN ('INITIAL_PURCHASE', 'EXPIRATION') AND COALESCE(p.period_type, '') = 'TRIAL' THEN NULL
          WHEN p.type = 'INITIAL_PURCHASE' THEN 'gained'
          WHEN p.type = 'RENEWAL' AND p.previous_life_type = 'INITIAL_PURCHASE'
            AND p.previous_life_period_type = 'TRIAL' THEN 'gained'
          WHEN p.type = 'EXPIRATION' THEN 'lost'
        END AS movement
      FROM prod AS p
      WHERE p.event_at >= v_from
        AND p.plan_key IS NOT NULL
    ) AS x
    WHERE x.movement IS NOT NULL
  ),
  moves AS (
    SELECT
      date_trunc('week', mv.event_at AT TIME ZONE 'UTC')::date AS week_start,
      mv.plan_key,
      count(*) FILTER (WHERE mv.movement = 'gained') AS gained,
      count(*) FILTER (WHERE mv.movement = 'came_back') AS came_back,
      count(*) FILTER (WHERE mv.movement = 'lost') AS lost
    FROM moving AS mv
    GROUP BY 1, 2
  ),
  -- every plan, zeros included, over the last v_recent_days days (inside the window)
  recent_moves AS (
    SELECT
      k.plan_key,
      count(*) FILTER (WHERE mv.movement = 'gained') AS gained,
      count(*) FILTER (WHERE mv.movement = 'came_back') AS came_back,
      count(*) FILTER (WHERE mv.movement = 'lost') AS lost
    FROM unnest(ARRAY['gym_month', 'gym_year', 'trainer_month', 'trainer_year', 'tracker']::text[]) AS k(plan_key)
    LEFT JOIN moving AS mv ON mv.plan_key = k.plan_key AND mv.event_at >= v_recent_from
    GROUP BY k.plan_key
  ),
  holders AS (
    SELECT
      l.plan_key,
      CASE WHEN l.payment_reference ~* '^revenuecat:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN substr(l.payment_reference, 12)::uuid
      END AS user_id
    FROM live AS l
    UNION ALL
    SELECT 'tracker'::text, e.user_id
    FROM public.app_entitlements AS e
    WHERE e.entitlement = 'tracking'
      AND e.status = 'active'
      AND NOT e.sandbox
      AND (e.expires_at IS NULL OR e.expires_at > now())
  ),
  placed AS (
    SELECT
      h.plan_key,
      COALESCE((
        SELECT be.country_code
        FROM public.platform_billing_events AS be
        WHERE be.user_id = h.user_id
          AND be.environment = 'PRODUCTION'
          AND be.country_code IS NOT NULL
        ORDER BY be.event_at DESC, be.received_at DESC
        LIMIT 1
      ), 'unknown') AS country_code
    FROM holders AS h
  ),
  countries AS (
    SELECT
      pl.country_code,
      count(*) FILTER (WHERE pl.plan_key = 'gym_month') AS gym_month,
      count(*) FILTER (WHERE pl.plan_key = 'gym_year') AS gym_year,
      count(*) FILTER (WHERE pl.plan_key = 'trainer_month') AS trainer_month,
      count(*) FILTER (WHERE pl.plan_key = 'trainer_year') AS trainer_year,
      count(*) FILTER (WHERE pl.plan_key = 'tracker') AS tracker,
      count(*) AS total
    FROM placed AS pl
    GROUP BY pl.country_code
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'days', p_days,
    'plans', jsonb_build_object(
      'gym_month', v_counts.gym_month,
      'gym_year', v_counts.gym_year,
      'trainer_month', v_counts.trainer_month,
      'trainer_year', v_counts.trainer_year,
      'tracker', v_counts.tracker
    ),
    'paying', jsonb_build_object(
      'businesses', v_counts.paying_businesses,
      'customers', v_counts.paying_customers
    ),
    'past_due', (
      SELECT jsonb_build_object(
        'gym_month', count(*) FILTER (WHERE l.plan_key = 'gym_month'),
        'gym_year', count(*) FILTER (WHERE l.plan_key = 'gym_year'),
        'trainer_month', count(*) FILTER (WHERE l.plan_key = 'trainer_month'),
        'trainer_year', count(*) FILTER (WHERE l.plan_key = 'trainer_year')
      )
      FROM live AS l
      WHERE l.access_state = 'past_due'
    ),
    'turning_off', (
      SELECT jsonb_build_object(
        'gym_month', count(*) FILTER (WHERE l.plan_key = 'gym_month'),
        'gym_year', count(*) FILTER (WHERE l.plan_key = 'gym_year'),
        'trainer_month', count(*) FILTER (WHERE l.plan_key = 'trainer_month'),
        'trainer_year', count(*) FILTER (WHERE l.plan_key = 'trainer_year')
      )
      FROM live AS l
      WHERE l.cancel_at IS NOT NULL
    ),
    'snapshots', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'day', d.day,
          'gym_month', d.gym_month,
          'gym_year', d.gym_year,
          'trainer_month', d.trainer_month,
          'trainer_year', d.trainer_year,
          'tracker', d.tracker,
          'paying_businesses', d.paying_businesses,
          'paying_customers', d.paying_customers,
          'active_people_7d', d.active_people_7d
        )
        ORDER BY d.day
      )
      FROM public.platform_daily_metrics AS d
      WHERE d.day >= v_today - p_days
    ), '[]'::jsonb),
    'movements', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'week_start', m.week_start,
          'plan_key', m.plan_key,
          'gained', m.gained,
          'came_back', m.came_back,
          'lost', m.lost
        )
        ORDER BY m.week_start, m.plan_key
      )
      FROM moves AS m
    ), '[]'::jsonb),
    'recent', jsonb_build_object(
      'days', v_recent_days,
      'by_plan', (
        SELECT jsonb_object_agg(
          rm.plan_key,
          jsonb_build_object('gained', rm.gained, 'came_back', rm.came_back, 'lost', rm.lost)
        )
        FROM recent_moves AS rm
      )
    ),
    'totals', (
      SELECT jsonb_build_object(
        'billed', round(COALESCE(sum(pe.signed_price) FILTER (WHERE NOT pe.is_refund AND NOT pe.is_reversal), 0), 2),
        'commission', round(COALESCE(sum(pe.signed_price * COALESCE(pe.commission_percentage, 0)), 0), 2),
        'tax', round(COALESCE(sum(pe.signed_price * COALESCE(pe.tax_percentage, 0)), 0), 2),
        'proceeds', round(COALESCE(sum(
          pe.signed_price * (1 - COALESCE(pe.tax_percentage, 0) - COALESCE(pe.commission_percentage, 0))
        ), 0), 2),
        'refunds_count', GREATEST(count(*) FILTER (WHERE pe.is_refund) - count(*) FILTER (WHERE pe.is_reversal), 0),
        'refunds_amount', round(COALESCE(sum(pe.signed_price) FILTER (WHERE pe.is_refund OR pe.is_reversal), 0), 2)
      )
      FROM paid_events AS pe
    ),
    'by_country', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'country_code', c.country_code,
          'gym_month', c.gym_month,
          'gym_year', c.gym_year,
          'trainer_month', c.trainer_month,
          'trainer_year', c.trainer_year,
          'tracker', c.tracker
        )
        ORDER BY c.country_code = 'unknown', c.total DESC, c.country_code
      )
      FROM countries AS c
    ), '[]'::jsonb),
    'coming_up', jsonb_build_object(
      'renewals', (
        SELECT jsonb_build_object(
          'gym_month', count(*) FILTER (WHERE r.plan_key = 'gym_month'),
          'gym_year', count(*) FILTER (WHERE r.plan_key = 'gym_year'),
          'trainer_month', count(*) FILTER (WHERE r.plan_key = 'trainer_month'),
          'trainer_year', count(*) FILTER (WHERE r.plan_key = 'trainer_year'),
          'tracker', count(*) FILTER (WHERE r.plan_key = 'tracker')
        )
        FROM (
          SELECT l.plan_key
          FROM live AS l
          WHERE l.cancel_at IS NULL
            AND l.current_period_end > now()
            AND l.current_period_end <= now() + interval '30 days'
          UNION ALL
          SELECT 'tracker'::text
          FROM public.app_entitlements AS e
          WHERE e.entitlement = 'tracking'
            AND e.status = 'active'
            AND NOT e.sandbox
            AND e.expires_at > now()
            AND e.expires_at <= now() + interval '30 days'
        ) AS r
      ),
      'free_ending', (
        SELECT count(*)
        FROM facts AS f
        WHERE f.access_state = 'complimentary'
          AND f.ends_at IS NOT NULL
          AND f.ends_at <= now() + interval '30 days'
      )
    ),
    'recent_events', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'event_id', x.event_id,
          'event_at', x.event_at,
          'type', x.type,
          'environment', x.environment,
          'plan_key', x.plan_key,
          'country_code', x.country_code,
          'price', round(x.signed_price, 2),
          'proceeds', round(x.signed_price * (1 - COALESCE(x.tax_percentage, 0) - COALESCE(x.commission_percentage, 0)), 2),
          'cancel_reason', x.cancel_reason,
          'who_kind', COALESCE(x.who_kind, 'customer'),
          'who_name', x.who_name,
          'tenant_id', x.who_tenant_id,
          'user_id', x.user_id
        )
        ORDER BY x.event_at DESC, x.event_id DESC
      )
      FROM (
        SELECT ev.*, adm.kind AS who_kind, adm.name AS who_name, adm.id AS who_tenant_id
        FROM ev
        LEFT JOIN LATERAL (
          SELECT t.id, t.name, CASE WHEN t.kind = 'trainer' THEN 'trainer' ELSE 'gym' END AS kind
          FROM public.memberships AS m
          JOIN public.tenants AS t ON t.id = m.tenant_id
          WHERE m.user_id = ev.user_id AND m.role = 'admin'
          ORDER BY m.created_at ASC, m.id ASC
          LIMIT 1
        ) AS adm ON true
        ORDER BY ev.event_at DESC, ev.event_id DESC
        LIMIT 20
      ) AS x
    ), '[]'::jsonb),
    'costs', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object('id', c.id, 'name', c.name, 'amount', c.amount, 'period', c.period)
        ORDER BY lower(c.name), c.id
      )
      FROM public.platform_costs AS c
    ), '[]'::jsonb)
  )
  INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.platform_money(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_money(integer) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Growth and usage
-- ---------------------------------------------------------------------------
-- p_days is 7, 30, 90 or 365.
--   * signups_daily: the last p_days UTC days (today included), zeros too:
--     customers (platform_customer_facts()'s definition) and businesses by
--     kind. previous_total: the same three over the p_days days before.
--   * by_country and the business funnel: businesses created in the window.
--     Subscribed = an App Store subscription row that is not a sandbox
--     purchase. The funnel's steps are counted independently.
--     median_days_to_subscribe: per business, its admins' earliest PRODUCTION
--     charge for a business plan (gym or trainer_pro; an INITIAL_PURCHASE or
--     RENEWAL with a price, so a free trial's start is not it and its paid
--     renewal is) less tenants.created_at, in days (one decimal); businesses
--     without one are left out, NULL with none. Not the subscription row's
--     created_at: free access or a test purchase makes that row first.
--   * customer funnel: customers created in the window.
--   * active_weekly: each ISO week (UTC) the window touches, at least the last
--     4; cohorts: the last 8 ISO weeks of new customers, weeks[n] the share
--     (whole percent) active in the n-th week from their sign-up week (n = 0
--     is the sign-up week itself), NULL while that week has not ended.
--   * activity and active_people_7d: [the last 7 days, the 7 before].
CREATE OR REPLACE FUNCTION public.platform_growth(p_days integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '5s'
AS $$
DECLARE
  v_from timestamptz;
  v_today date := (now() AT TIME ZONE 'UTC')::date;
  -- Monday of this ISO week (UTC)
  v_week date := date_trunc('week', now() AT TIME ZONE 'UTC')::date;
  v_first_day date;
  v_weeks_from date;
  v_cohorts_from date;
  v_activity_from timestamptz;
  v_result jsonb;
BEGIN
  PERFORM public.require_platform_admin();

  IF p_days IS NULL OR p_days NOT IN (7, 30, 90, 365) THEN
    RAISE EXCEPTION 'Choose 7, 30, 90 or 365 days' USING ERRCODE = '22023';
  END IF;

  v_from := now() - make_interval(days => p_days);
  v_first_day := v_today - (p_days - 1);
  v_weeks_from := LEAST(date_trunc('week', v_from AT TIME ZONE 'UTC')::date, v_week - 21);
  v_cohorts_from := v_week - 49;
  -- one read of the activity for the weeks, the cohorts and the last 14 days
  v_activity_from := LEAST(v_weeks_from, v_cohorts_from)::timestamp AT TIME ZONE 'UTC';

  WITH cust AS (
    SELECT c.user_id, c.created_at, c.links
    FROM public.platform_customer_facts() AS c
  ),
  biz AS (
    SELECT
      f.id,
      f.kind,
      f.created_at,
      f.country,
      COALESCE(f.payment_provider = 'apple' AND NOT f.is_test, false) AS subscribed
    FROM public.platform_tenant_facts() AS f
  ),
  daily AS (
    SELECT (x.created_at AT TIME ZONE 'UTC')::date AS day, x.what, count(*) AS n
    FROM (
      SELECT cust.created_at, 'customers'::text AS what FROM cust
      UNION ALL
      SELECT biz.created_at, CASE WHEN biz.kind = 'trainer' THEN 'trainers' ELSE 'gyms' END FROM biz
    ) AS x
    WHERE x.created_at >= (v_first_day - p_days)::timestamp AT TIME ZONE 'UTC'
    GROUP BY 1, 2
  ),
  day_list AS (
    SELECT v_first_day + g AS day
    FROM generate_series(0, p_days - 1) AS g
  ),
  new_biz AS (
    SELECT
      b.kind,
      b.subscribed,
      b.created_at,
      COALESCE(b.country, 'unknown') AS country,
      EXISTS (
        SELECT 1
        FROM public.memberships AS m
        JOIN auth.users AS u ON u.id = m.user_id
        WHERE m.tenant_id = b.id AND m.role = 'admin' AND u.email_confirmed_at IS NOT NULL
      ) AS confirmed,
      EXISTS (SELECT 1 FROM public.members AS mb WHERE mb.tenant_id = b.id) AS first_member,
      -- when the business first paid: its admins' earliest real App Store
      -- charge for a business plan. A free trial's start costs nothing, so a
      -- business that began with one counts from its first paid renewal; an
      -- admin's own tracker is not the business subscribing. (Not the
      -- subscription row's created_at: free access or a test purchase makes
      -- that row first.)
      (
        SELECT min(be.event_at)
        FROM public.memberships AS m
        JOIN public.platform_billing_events AS be ON be.user_id = m.user_id
        WHERE m.tenant_id = b.id
          AND m.role = 'admin'
          AND be.environment = 'PRODUCTION'
          AND be.type IN ('INITIAL_PURCHASE', 'RENEWAL')
          AND be.plan IN ('gym', 'trainer_pro')
          AND COALESCE(be.period_type, '') <> 'TRIAL'
          AND be.price > 0
      ) AS first_paid_at
    FROM biz AS b
    WHERE b.created_at >= v_from
  ),
  new_cust AS (
    SELECT
      c.user_id,
      u.email_confirmed_at IS NOT NULL AS confirmed,
      (
        EXISTS (
          SELECT 1 FROM public.fitness_workouts AS w
          WHERE w.user_id = c.user_id AND w.created_at >= c.created_at AND w.created_at < c.created_at + interval '7 days'
        )
        OR EXISTS (
          SELECT 1 FROM public.fitness_food AS fd
          WHERE fd.user_id = c.user_id AND fd.created_at >= c.created_at AND fd.created_at < c.created_at + interval '7 days'
        )
        OR EXISTS (
          SELECT 1 FROM public.fitness_checkins AS ck
          WHERE ck.user_id = c.user_id AND ck.created_at >= c.created_at AND ck.created_at < c.created_at + interval '7 days'
        )
      ) AS active_week1,
      COALESCE(c.links > 0, false) AS linked,
      (
        EXISTS (
          SELECT 1 FROM public.app_entitlements AS e
          WHERE e.user_id = c.user_id AND e.entitlement = 'tracking' AND NOT e.sandbox
        )
        OR EXISTS (
          SELECT 1 FROM public.platform_billing_events AS be
          WHERE be.user_id = c.user_id
            AND be.environment = 'PRODUCTION'
            AND be.type = 'INITIAL_PURCHASE'
            AND be.plan = 'tracking'
        )
      ) AS bought_tracker
    FROM cust AS c
    JOIN auth.users AS u ON u.id = c.user_id
    WHERE c.created_at >= v_from
  ),
  act AS (
    SELECT a.user_id, a.active_at
    FROM public.platform_activity(v_activity_from, now()) AS a
  ),
  week_list AS (
    SELECT v_weeks_from + 7 * g AS week_start
    FROM generate_series(0, (v_week - v_weeks_from) / 7) AS g
  ),
  cohort_people AS (
    SELECT date_trunc('week', c.created_at AT TIME ZONE 'UTC')::date AS week_start, c.user_id
    FROM cust AS c
    WHERE c.created_at >= v_cohorts_from::timestamp AT TIME ZONE 'UTC'
  ),
  cohort_cells AS (
    SELECT
      cw.week_start,
      n.n,
      (SELECT count(*) FROM cohort_people AS cp WHERE cp.week_start = cw.week_start) AS people,
      (
        SELECT count(DISTINCT cp.user_id)
        FROM cohort_people AS cp
        JOIN act AS a ON a.user_id = cp.user_id
        WHERE cp.week_start = cw.week_start
          AND a.active_at >= (cw.week_start + 7 * n.n)::timestamp AT TIME ZONE 'UTC'
          AND a.active_at < (cw.week_start + 7 * (n.n + 1))::timestamp AT TIME ZONE 'UTC'
      ) AS active,
      ((cw.week_start + 7 * (n.n + 1))::timestamp AT TIME ZONE 'UTC') <= now() AS ended
    FROM (
      SELECT v_cohorts_from + 7 * g AS week_start
      FROM generate_series(0, 7) AS g
    ) AS cw
    CROSS JOIN generate_series(0, 7) AS n(n)
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'days', p_days,
    'signups_daily', (
      SELECT jsonb_agg(
        jsonb_build_object(
          'day', dl.day,
          'customers', COALESCE((SELECT d.n FROM daily AS d WHERE d.day = dl.day AND d.what = 'customers'), 0),
          'trainers', COALESCE((SELECT d.n FROM daily AS d WHERE d.day = dl.day AND d.what = 'trainers'), 0),
          'gyms', COALESCE((SELECT d.n FROM daily AS d WHERE d.day = dl.day AND d.what = 'gyms'), 0)
        )
        ORDER BY dl.day
      )
      FROM day_list AS dl
    ),
    'previous_total', (SELECT COALESCE(sum(d.n), 0) FROM daily AS d WHERE d.day < v_first_day),
    'by_country', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object('country', x.country, 'businesses', x.businesses, 'subscribed', x.subscribed)
        ORDER BY x.country = 'unknown', x.businesses DESC, x.country
      )
      FROM (
        SELECT nb.country, count(*) AS businesses, count(*) FILTER (WHERE nb.subscribed) AS subscribed
        FROM new_biz AS nb
        GROUP BY nb.country
      ) AS x
    ), '[]'::jsonb),
    'business_funnel', jsonb_build_object(
      'gym', (
        SELECT jsonb_build_object(
          'signed_up', count(*),
          'confirmed', count(*) FILTER (WHERE nb.confirmed),
          'first_member', count(*) FILTER (WHERE nb.first_member),
          'subscribed', count(*) FILTER (WHERE nb.subscribed)
        )
        FROM new_biz AS nb
        WHERE nb.kind = 'gym'
      ),
      'trainer', (
        SELECT jsonb_build_object(
          'signed_up', count(*),
          'confirmed', count(*) FILTER (WHERE nb.confirmed),
          'first_member', count(*) FILTER (WHERE nb.first_member),
          'subscribed', count(*) FILTER (WHERE nb.subscribed)
        )
        FROM new_biz AS nb
        WHERE nb.kind = 'trainer'
      ),
      'median_days_to_subscribe', (
        SELECT round((percentile_cont(0.5) WITHIN GROUP (
          ORDER BY (GREATEST(extract(epoch FROM nb.first_paid_at - nb.created_at), 0) / 86400.0)::double precision
        ))::numeric, 1)
        FROM new_biz AS nb
        WHERE nb.first_paid_at IS NOT NULL
      )
    ),
    'customer_funnel', (
      SELECT jsonb_build_object(
        'signed_up', count(*),
        'confirmed', count(*) FILTER (WHERE nc.confirmed),
        'active_week1', count(*) FILTER (WHERE nc.active_week1),
        'linked', count(*) FILTER (WHERE nc.linked),
        'bought_tracker', count(*) FILTER (WHERE nc.bought_tracker)
      )
      FROM new_cust AS nc
    ),
    'active_weekly', (
      SELECT jsonb_agg(
        jsonb_build_object(
          'week_start', wl.week_start,
          'people', (
            SELECT count(DISTINCT a.user_id)
            FROM act AS a
            WHERE a.active_at >= wl.week_start::timestamp AT TIME ZONE 'UTC'
              AND a.active_at < (wl.week_start + 7)::timestamp AT TIME ZONE 'UTC'
          )
        )
        ORDER BY wl.week_start
      )
      FROM week_list AS wl
    ),
    'cohorts', (
      SELECT jsonb_agg(
        jsonb_build_object('week_start', x.week_start, 'people', x.people, 'weeks', x.weeks)
        ORDER BY x.week_start
      )
      FROM (
        SELECT
          cc.week_start,
          max(cc.people) AS people,
          jsonb_agg(
            CASE WHEN cc.ended AND cc.people > 0 THEN round(100.0 * cc.active / cc.people)::integer END
            ORDER BY cc.n
          ) AS weeks
        FROM cohort_cells AS cc
        GROUP BY cc.week_start
      ) AS x
    ),
    'activity', jsonb_build_object(
      'workouts', (
        SELECT jsonb_build_array(
          count(*) FILTER (WHERE w.created_at >= now() - interval '7 days'),
          count(*) FILTER (WHERE w.created_at < now() - interval '7 days')
        )
        FROM public.fitness_workouts AS w
        WHERE w.created_at >= now() - interval '14 days' AND w.created_at < now()
      ),
      'meals', (
        SELECT jsonb_build_array(
          count(*) FILTER (WHERE fd.created_at >= now() - interval '7 days'),
          count(*) FILTER (WHERE fd.created_at < now() - interval '7 days')
        )
        FROM public.fitness_food AS fd
        WHERE fd.created_at >= now() - interval '14 days' AND fd.created_at < now()
      ),
      'checkins', (
        SELECT jsonb_build_array(
          count(*) FILTER (WHERE ck.created_at >= now() - interval '7 days'),
          count(*) FILTER (WHERE ck.created_at < now() - interval '7 days')
        )
        FROM public.fitness_checkins AS ck
        WHERE ck.created_at >= now() - interval '14 days' AND ck.created_at < now()
      ),
      'badges', (
        SELECT jsonb_build_array(
          count(*) FILTER (WHERE bg.earned_at >= now() - interval '7 days'),
          count(*) FILTER (WHERE bg.earned_at < now() - interval '7 days')
        )
        FROM public.fitness_badges AS bg
        WHERE bg.earned_at >= now() - interval '14 days' AND bg.earned_at < now()
      ),
      'sessions_booked', (
        SELECT jsonb_build_array(
          count(*) FILTER (WHERE cb.created_at >= now() - interval '7 days'),
          count(*) FILTER (WHERE cb.created_at < now() - interval '7 days')
        )
        FROM public.class_bookings AS cb
        WHERE cb.created_at >= now() - interval '14 days' AND cb.created_at < now()
      ),
      'sessions_held', (
        SELECT jsonb_build_array(
          count(*) FILTER (WHERE cl.start_time >= now() - interval '7 days'),
          count(*) FILTER (WHERE cl.start_time < now() - interval '7 days')
        )
        FROM public.class_bookings AS cb
        JOIN public.classes AS cl ON cl.id = cb.class_id
        WHERE cb.status IN ('checked_in', 'completed')
          AND cl.start_time >= now() - interval '14 days' AND cl.start_time < now()
      ),
      'no_shows', (
        SELECT jsonb_build_array(
          count(*) FILTER (WHERE cl.start_time >= now() - interval '7 days'),
          count(*) FILTER (WHERE cl.start_time < now() - interval '7 days')
        )
        FROM public.class_bookings AS cb
        JOIN public.classes AS cl ON cl.id = cb.class_id
        WHERE cb.status = 'no_show'
          AND cl.start_time >= now() - interval '14 days' AND cl.start_time < now()
      ),
      'gym_visits', (
        SELECT jsonb_build_array(
          count(*) FILTER (WHERE ae.occurred_at >= now() - interval '7 days'),
          count(*) FILTER (WHERE ae.occurred_at < now() - interval '7 days')
        )
        FROM public.attendance_events AS ae
        WHERE ae.direction = 'check_in'
          AND ae.status = 'accepted'
          AND ae.occurred_at >= now() - interval '14 days' AND ae.occurred_at < now()
      ),
      'community_events', (
        SELECT jsonb_build_array(
          count(*) FILTER (WHERE cp.starts_at >= now() - interval '7 days'),
          count(*) FILTER (WHERE cp.starts_at < now() - interval '7 days')
        )
        FROM public.community_posts AS cp
        WHERE cp.kind = 'event'
          AND cp.cancelled_at IS NULL
          AND cp.starts_at >= now() - interval '14 days' AND cp.starts_at < now()
      ),
      'event_signups', (
        SELECT jsonb_build_array(
          count(*) FILTER (WHERE rv.created_at >= now() - interval '7 days'),
          count(*) FILTER (WHERE rv.created_at < now() - interval '7 days')
        )
        FROM public.community_rsvps AS rv
        WHERE rv.created_at >= now() - interval '14 days' AND rv.created_at < now()
      )
    ),
    'active_people_7d', jsonb_build_array(
      (SELECT count(DISTINCT a.user_id) FROM act AS a WHERE a.active_at >= now() - interval '7 days'),
      (SELECT count(DISTINCT a.user_id) FROM act AS a
       WHERE a.active_at >= now() - interval '14 days' AND a.active_at < now() - interval '7 days')
    )
  )
  INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.platform_growth(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_growth(integer) TO authenticated;

-- ---------------------------------------------------------------------------
-- 7. Needs you
-- ---------------------------------------------------------------------------
-- Every open item, worked out live from the data (an item goes away by itself
-- once its cause is gone). Keys:
--   urgent: function:<name> (an error in the last 60 minutes),
--           reports:<community id> (a report open 20 hours or more),
--           site:down (the last 2 site checks failed),
--           email:unconfirmed (3+ email sign-ups between 24 hours and 1 hour
--             ago, not invited, anonymous or deleted, none confirmed),
--           sync:failing (an apple-subscription-sync error and no App Store
--             event stored in the last 60 minutes);
--   today:  payment:<tenant id> (past_due, not a test purchase),
--           ending:<tenant id> / ending-tracker:<user id> (free access or a
--             free tracker from the console ending within 3 days),
--           stuck:<tenant id> (signed up 3+ days ago, still no plan),
--           setup:<SECRET> (a required secret is not set),
--           setup:alert-job (no check recorded in the last 60 minutes).
-- Items hidden until a future time are left out and listed in "hidden". Urgent
-- first, then the oldest "since" (when the item started needing the owner).
-- Internal: the platform-alerts Edge Function calls it with the service role;
-- the console reads it through platform_today().
CREATE OR REPLACE FUNCTION public.platform_today_items()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '5s'
AS $$
DECLARE
  v_result jsonb;
BEGIN
  WITH facts AS (
    SELECT * FROM public.platform_tenant_facts()
  ),
  all_items AS (
    -- function:<name>
    SELECT
      'function:' || fe.function_name AS item_key,
      'urgent'::text AS urgency,
      'function'::text AS kind,
      fe.function_name || ' is failing' AS title,
      count(*) || CASE WHEN count(*) = 1 THEN ' error' ELSE ' errors' END || ' in the last hour. Latest: '
        || COALESCE((
          SELECT left(x.message, 200)
          FROM public.platform_function_errors AS x
          WHERE x.function_name = fe.function_name
          ORDER BY x.created_at DESC, x.id DESC
          LIMIT 1
        ), '') AS detail,
      min(fe.created_at) AS since,
      NULL::uuid AS tenant_id,
      NULL::uuid AS user_id,
      NULL::text AS email
    FROM public.platform_function_errors AS fe
    WHERE fe.created_at > now() - interval '60 minutes'
    GROUP BY fe.function_name

    UNION ALL
    -- reports:<community id>: the community's name, its owner's email, how
    -- many reports, the oldest one's age and reason; never the post or who
    -- reported it.
    SELECT
      'reports:' || c.id,
      'urgent',
      'reports',
      'Community report open ' || r.hours || ' hours: ' || left(c.name, 60),
      r.open_reports || CASE WHEN r.open_reports = 1 THEN ' open report' ELSE ' open reports' END
        || ', the oldest ' || r.hours || ' hours old (' || r.oldest_reason || ')',
      r.oldest_at,
      NULL::uuid,
      c.owner_id,
      u.email::text
    FROM (
      SELECT
        cr.community_id,
        count(*) AS open_reports,
        min(cr.created_at) AS oldest_at,
        floor(extract(epoch FROM now() - min(cr.created_at)) / 3600)::integer AS hours,
        (array_agg(cr.reason ORDER BY cr.created_at, cr.id))[1] AS oldest_reason
      FROM public.community_reports AS cr
      WHERE cr.resolved_at IS NULL
      GROUP BY cr.community_id
      HAVING min(cr.created_at) <= now() - interval '20 hours'
    ) AS r
    JOIN public.communities AS c ON c.id = r.community_id
    LEFT JOIN auth.users AS u ON u.id = c.owner_id

    UNION ALL
    -- site:down
    SELECT
      'site:down',
      'urgent',
      'site',
      'The website is not answering',
      'The last ' || h.consecutive_failures || ' checks of mtdrb.net failed',
      COALESCE((
        SELECT min(sc.checked_at)
        FROM public.platform_site_checks AS sc
        WHERE NOT sc.ok
          AND sc.checked_at > COALESCE(
            (SELECT max(good.checked_at) FROM public.platform_site_checks AS good WHERE good.ok),
            '-infinity'::timestamptz
          )
      ), h.checked_at),
      NULL::uuid,
      NULL::uuid,
      NULL::text
    FROM public.platform_health_checks AS h
    WHERE h.check_name = 'site' AND NOT h.ok AND h.consecutive_failures >= 2

    UNION ALL
    -- email:unconfirmed: a symptom (check SMTP), not a delivery report
    SELECT
      'email:unconfirmed',
      'urgent',
      'email',
      'Sign-up emails may not be arriving',
      s.n || ' people signed up with an email address between 24 hours and 1 hour ago and none has confirmed it. Check the email (SMTP) settings.',
      s.first_at,
      NULL::uuid,
      NULL::uuid,
      NULL::text
    FROM (
      SELECT count(*) AS n, count(u.email_confirmed_at) AS confirmed, min(u.created_at) AS first_at
      FROM auth.users AS u
      WHERE u.created_at >= now() - interval '24 hours'
        AND u.created_at < now() - interval '1 hour'
        AND u.invited_at IS NULL
        AND u.deleted_at IS NULL
        AND NOT COALESCE(u.is_anonymous, false)
        AND u.raw_app_meta_data ->> 'provider' = 'email'
    ) AS s
    WHERE s.n >= 3 AND s.confirmed = 0

    UNION ALL
    -- sync:failing
    SELECT
      'sync:failing',
      'urgent',
      'sync',
      'App Store purchases are not syncing',
      'apple-subscription-sync recorded an error and no App Store event arrived in the last hour',
      (
        SELECT min(fe.created_at)
        FROM public.platform_function_errors AS fe
        WHERE fe.function_name = 'apple-subscription-sync' AND fe.created_at > now() - interval '60 minutes'
      ),
      NULL::uuid,
      NULL::uuid,
      NULL::text
    WHERE EXISTS (
        SELECT 1 FROM public.platform_function_errors AS fe
        WHERE fe.function_name = 'apple-subscription-sync' AND fe.created_at > now() - interval '60 minutes'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.platform_billing_events AS be
        WHERE be.received_at > now() - interval '60 minutes'
      )

    UNION ALL
    -- payment:<tenant id>: never for a test purchase
    SELECT
      'payment:' || f.id,
      'today',
      'payment',
      'Payment failing: ' || left(f.name, 80),
      CASE WHEN f.grace_until IS NOT NULL
        THEN 'The renewal payment failed; access continues until '
          || to_char(f.grace_until AT TIME ZONE 'UTC', 'DD Mon YYYY') || ' while it is retried'
        ELSE 'The renewal payment failed'
      END,
      COALESCE(f.current_period_end, f.created_at),
      f.id,
      NULL::uuid,
      f.admin_email
    FROM facts AS f
    WHERE f.access_state = 'past_due' AND NOT f.is_test

    UNION ALL
    -- ending:<tenant id>: the owner's free access
    SELECT
      'ending:' || f.id,
      'today',
      'ending',
      'Free access ends soon: ' || left(f.name, 80),
      'Free access ends on ' || to_char(f.ends_at AT TIME ZONE 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC',
      f.ends_at - interval '3 days',
      f.id,
      NULL::uuid,
      f.admin_email
    FROM facts AS f
    WHERE f.access_state = 'complimentary'
      AND f.ends_at IS NOT NULL
      AND f.ends_at <= now() + interval '3 days'

    UNION ALL
    -- ending-tracker:<user id>: the owner's free personal tracker
    SELECT
      'ending-tracker:' || g.user_id,
      'today',
      'ending-tracker',
      'Free tracker ends soon: ' || COALESCE(u.email::text, 'a customer'),
      'Free personal tracker access ends on ' || to_char(g.until AT TIME ZONE 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC',
      g.until - interval '3 days',
      NULL::uuid,
      g.user_id,
      u.email::text
    FROM public.platform_tracking_grants AS g
    LEFT JOIN auth.users AS u ON u.id = g.user_id
    WHERE g.until IS NOT NULL
      AND g.until > now()
      AND g.until <= now() + interval '3 days'

    UNION ALL
    -- stuck:<tenant id>
    SELECT
      'stuck:' || f.id,
      'today',
      'stuck',
      left(f.name, 80) || ' has not subscribed',
      'Signed up ' || floor(extract(epoch FROM now() - f.created_at) / 86400)::integer || ' days ago and has no plan yet',
      f.created_at + interval '3 days',
      f.id,
      NULL::uuid,
      f.admin_email
    FROM facts AS f
    WHERE f.access_state = 'awaiting_activation'
      AND f.created_at <= now() - interval '3 days'

    UNION ALL
    -- setup:<SECRET>: the names the setup check found missing (never a value)
    SELECT
      'setup:' || m.secret_name,
      'today',
      'setup',
      m.secret_name || ' is not set',
      'Add it in Supabase: Edge Functions, Secrets',
      h.checked_at,
      NULL::uuid,
      NULL::uuid,
      NULL::text
    FROM public.platform_health_checks AS h
    CROSS JOIN LATERAL jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(h.detail -> 'missing') = 'array' THEN h.detail -> 'missing' ELSE '[]'::jsonb END
    ) AS m(secret_name)
    WHERE h.check_name = 'setup' AND m.secret_name ~ '^[A-Z0-9_]{1,64}$'

    UNION ALL
    -- setup:alert-job
    SELECT
      'setup:alert-job',
      'today',
      'setup',
      'The alert check is not running',
      CASE WHEN j.last_at IS NULL
        THEN 'No check has been recorded yet'
        ELSE 'No check has been recorded since ' || to_char(j.last_at AT TIME ZONE 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC'
      END,
      j.last_at + interval '60 minutes',
      NULL::uuid,
      NULL::uuid,
      NULL::text
    FROM (SELECT max(h.checked_at) AS last_at FROM public.platform_health_checks AS h) AS j
    WHERE j.last_at IS NULL OR j.last_at <= now() - interval '60 minutes'
  ),
  hidden_keys AS (
    SELECT hd.item_key, hd.hidden_until
    FROM public.platform_today_hidden AS hd
    WHERE hd.hidden_until > now()
  ),
  shown AS (
    SELECT ai.*
    FROM all_items AS ai
    WHERE NOT EXISTS (SELECT 1 FROM hidden_keys AS hk WHERE hk.item_key = ai.item_key)
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'headline', jsonb_build_object(
      'new_accounts_24h',
        (SELECT count(*) FROM public.platform_customer_facts() AS c WHERE c.created_at >= now() - interval '24 hours')
        + (SELECT count(*) FROM public.tenants AS t WHERE t.created_at >= now() - interval '24 hours'),
      'paying', (SELECT lc.paying_businesses FROM public.platform_live_plan_counts() AS lc),
      'open_items', (SELECT count(*) FROM shown)
    ),
    'items', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'key', s.item_key,
          'urgency', s.urgency,
          'kind', s.kind,
          'title', s.title,
          'detail', s.detail,
          'since', s.since,
          'tenant_id', s.tenant_id,
          'user_id', s.user_id,
          'email', s.email
        )
        ORDER BY (s.urgency = 'urgent') DESC, s.since ASC NULLS LAST, s.item_key
      )
      FROM shown AS s
    ), '[]'::jsonb),
    'hidden', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object('key', ai.item_key, 'title', ai.title, 'hidden_until', hk.hidden_until)
        ORDER BY hk.hidden_until, ai.item_key
      )
      FROM all_items AS ai
      JOIN hidden_keys AS hk ON hk.item_key = ai.item_key
    ), '[]'::jsonb),
    'job', jsonb_build_object(
      'last_check_at', (SELECT max(hc.checked_at) FROM public.platform_health_checks AS hc),
      'last_morning_at', (SELECT max(al.sent_at) FROM public.platform_alert_log AS al WHERE al.kind = 'morning' AND al.ok)
    )
  )
  INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.platform_today_items() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_today_items() TO service_role;

-- Where the alert emails go: every platform owner's account email.
CREATE OR REPLACE FUNCTION public.platform_owner_emails()
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(array_agg(DISTINCT u.email::text ORDER BY u.email::text), ARRAY[]::text[])
  FROM public.platform_admins AS pa
  JOIN auth.users AS u ON u.id = pa.user_id
  WHERE u.email IS NOT NULL
    AND btrim(u.email) <> ''
    AND u.deleted_at IS NULL;
$$;

REVOKE ALL ON FUNCTION public.platform_owner_emails() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_owner_emails() TO service_role;

-- The Needs you page: the items, plus "Is everything working?".
CREATE OR REPLACE FUNCTION public.platform_today()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '5s'
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'UTC')::date;
  v_health jsonb;
BEGIN
  PERFORM public.require_platform_admin();

  SELECT jsonb_build_object(
    'site', COALESCE((
      SELECT jsonb_build_object(
        'ok', h.ok,
        'consecutive_failures', h.consecutive_failures,
        'checked_at', h.checked_at,
        'detail', h.detail
      )
      FROM public.platform_health_checks AS h
      WHERE h.check_name = 'site'
    ), jsonb_build_object(
      'ok', NULL::boolean, 'consecutive_failures', 0, 'checked_at', NULL::timestamptz, 'detail', NULL::jsonb
    )),
    -- the last 30 UTC days, oldest first, days without a check included
    'site_days', (
      SELECT jsonb_agg(
        jsonb_build_object('day', x.day, 'checks', x.checks, 'failed', x.failed)
        ORDER BY x.day
      )
      FROM (
        SELECT
          dl.day,
          count(sc.checked_at) AS checks,
          count(sc.checked_at) FILTER (WHERE NOT sc.ok) AS failed
        FROM (SELECT v_today - g AS day FROM generate_series(0, 29) AS g) AS dl
        LEFT JOIN public.platform_site_checks AS sc
          ON sc.checked_at >= dl.day::timestamp AT TIME ZONE 'UTC'
         AND sc.checked_at < (dl.day + 1)::timestamp AT TIME ZONE 'UTC'
        GROUP BY dl.day
      ) AS x
    ),
    'setup', COALESCE((
      SELECT jsonb_build_object(
        'ok', h.ok,
        'missing', CASE WHEN jsonb_typeof(h.detail -> 'missing') = 'array' THEN h.detail -> 'missing' ELSE '[]'::jsonb END,
        'checked_at', h.checked_at
      )
      FROM public.platform_health_checks AS h
      WHERE h.check_name = 'setup'
    ), jsonb_build_object('ok', NULL::boolean, 'missing', '[]'::jsonb, 'checked_at', NULL::timestamptz)),
    -- every function with an error in 7 days, plus the six live functions
    'functions', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'name', x.function_name,
          'errors_24h', x.errors_24h,
          'errors_7d', x.errors_7d,
          'last_error_at', x.last_error_at,
          'last_message', x.last_message
        )
        ORDER BY x.errors_24h DESC, x.errors_7d DESC, x.function_name
      )
      FROM (
        SELECT
          n.function_name,
          (SELECT count(*) FROM public.platform_function_errors AS e
           WHERE e.function_name = n.function_name AND e.created_at > now() - interval '24 hours') AS errors_24h,
          (SELECT count(*) FROM public.platform_function_errors AS e
           WHERE e.function_name = n.function_name AND e.created_at > now() - interval '7 days') AS errors_7d,
          (SELECT max(e.created_at) FROM public.platform_function_errors AS e
           WHERE e.function_name = n.function_name) AS last_error_at,
          (SELECT left(e.message, 200) FROM public.platform_function_errors AS e
           WHERE e.function_name = n.function_name
           ORDER BY e.created_at DESC, e.id DESC
           LIMIT 1) AS last_message
        FROM (
          SELECT DISTINCT e.function_name
          FROM public.platform_function_errors AS e
          WHERE e.created_at > now() - interval '7 days'
          UNION
          SELECT unnest(ARRAY[
            'apple-subscription-sync', 'delete-account', 'invite-staff',
            'platform-invite-gym', 'attendance-ingest', 'mtdrb-mcp'
          ]::text[])
        ) AS n
      ) AS x
    ), '[]'::jsonb),
    -- email sign-ups (as email:unconfirmed counts them) between 24 hours and 1
    -- hour ago: someone who signed up in the last hour still has time to
    -- confirm, so they are not counted yet
    'signup_emails', (
      SELECT jsonb_build_object(
        'signed_up_24h', count(*),
        'confirmed_within_hour', count(*) FILTER (
          WHERE u.email_confirmed_at IS NOT NULL AND u.email_confirmed_at <= u.created_at + interval '1 hour'
        )
      )
      FROM auth.users AS u
      WHERE u.created_at >= now() - interval '24 hours'
        AND u.created_at < now() - interval '1 hour'
        AND u.invited_at IS NULL
        AND u.deleted_at IS NULL
        AND NOT COALESCE(u.is_anonymous, false)
        AND u.raw_app_meta_data ->> 'provider' = 'email'
    ),
    'billing', jsonb_build_object(
      'events_24h', (SELECT count(*) FROM public.platform_billing_events AS be WHERE be.received_at > now() - interval '24 hours'),
      'last_event_at', (SELECT max(be.received_at) FROM public.platform_billing_events AS be),
      'sync_errors_7d', (
        SELECT count(*) FROM public.platform_function_errors AS fe
        WHERE fe.function_name = 'apple-subscription-sync' AND fe.created_at > now() - interval '7 days'
      )
    ),
    'alerts_sent', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object('sent_at', a.sent_at, 'kind', a.kind, 'subject', a.subject, 'ok', a.ok)
        ORDER BY a.sent_at DESC, a.id DESC
      )
      FROM (
        SELECT al.id, al.sent_at, al.kind, al.subject, al.ok
        FROM public.platform_alert_log AS al
        ORDER BY al.sent_at DESC, al.id DESC
        LIMIT 10
      ) AS a
    ), '[]'::jsonb),
    'recent_changes', COALESCE((
      SELECT jsonb_agg(z ORDER BY z.created_at DESC, z.id DESC)
      FROM (
        SELECT l.id, l.created_at, l.actor_email, l.action, l.tenant_id, l.tenant_name, l.details
        FROM public.platform_audit_log AS l
        ORDER BY l.created_at DESC, l.id DESC
        LIMIT 10
      ) AS z
    ), '[]'::jsonb)
  )
  INTO v_health;

  RETURN public.platform_today_items() || jsonb_build_object('health', v_health);
END;
$$;

REVOKE ALL ON FUNCTION public.platform_today() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_today() TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. Schedules (only where pg_cron and pg_net exist: never in the local SQL
--    tests). Each job is unscheduled first, so this can run twice.
--    platform-alerts refuses the call without the Vault secret
--    platform_alerts_cron_secret (the same value as the Edge Function secret
--    PLATFORM_ALERTS_CRON_SECRET); Needs you then shows setup:alert-job.
-- ---------------------------------------------------------------------------
DO $do$
BEGIN
  IF (SELECT count(DISTINCT ae.name) FROM pg_available_extensions AS ae WHERE ae.name IN ('pg_cron', 'pg_net')) < 2 THEN
    RAISE NOTICE 'pg_cron or pg_net is not available here: the owner console schedules were not set up';
    RETURN;
  END IF;

  CREATE EXTENSION IF NOT EXISTS pg_cron;
  CREATE EXTENSION IF NOT EXISTS pg_net;

  PERFORM cron.unschedule(j.jobid)
  FROM cron.job AS j
  WHERE j.jobname IN ('platform-daily-snapshot', 'platform-alerts');

  PERFORM cron.schedule(
    'platform-daily-snapshot',
    '7 * * * *',
    'select public.platform_take_daily_snapshot()'
  );

  PERFORM cron.schedule(
    'platform-alerts',
    '*/15 * * * *',
    $job$
    select net.http_post(
      url := 'https://dewplojbsxyytqixwfkb.supabase.co/functions/v1/platform-alerts',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'platform_alerts_cron_secret'), '')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000
    )
    $job$
  );
END
$do$;

COMMIT;
