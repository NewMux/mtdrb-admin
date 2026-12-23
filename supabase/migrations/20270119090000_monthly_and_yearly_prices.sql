-- MTDRB Go's prices of 23 December 2026: every plan is sold by the month or by the year
-- (the year costs less), and starts with 7 days free. See DEPLOYMENT.md, "Pricing and
-- billing" and "Owner console dashboard".
--
--   customer's tracker   4.99 a month   49.99 a year
--   MTDRB Go Pro        12.99 a month  129.99 a year
--   MTDRB Gym           24.99 a month  249.99 a year
--
-- The prices themselves live in App Store Connect and src/config/runtimeConfig.ts. What
-- changes here is what the database knows about a customer's tracker: until now it was
-- always a paid year.
--
--   1. app_entitlements says whether the tracker is monthly or yearly, whether it is
--      still the free trial, and when it ends if renewal is turned off. Existing rows are
--      yearly and paid, which is all that was ever sold.
--   2. The console counts the monthly tracker apart from the yearly one (tracker_month;
--      tracker stays the yearly one, its key since before there was a choice).
--   3. A free trial is nobody's revenue: it is left out of MRR, paying, the by-country
--      figures, renewals due and "bought the tracker", and counted on its own (trials).
--      A trial whose first payment failed has not paid either (platform_never_paid).
--   4. The customers list has a Free trial state, and says when a tracker ends instead of
--      renews once it is turned off.
--   5. The app learns what the customer's subscription is (portal_tracking_status), and
--      their own copy of their data says it too (portal_export).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. What the database keeps
-- ---------------------------------------------------------------------------
ALTER TABLE public.app_entitlements
  ADD COLUMN IF NOT EXISTS billing_period text NOT NULL DEFAULT 'year',
  ADD COLUMN IF NOT EXISTS is_trial boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cancel_at timestamptz;
ALTER TABLE public.app_entitlements DROP CONSTRAINT IF EXISTS app_entitlements_billing_period_check;
ALTER TABLE public.app_entitlements ADD CONSTRAINT app_entitlements_billing_period_check
  CHECK (billing_period IN ('month', 'year'));

COMMENT ON TABLE public.app_entitlements IS
  'App Store purchases a person holds (the personal-tracking subscription, monthly or yearly). Written only by apple-subscription-sync with the service role.';
COMMENT ON COLUMN public.app_entitlements.billing_period IS
  'month or year: how the subscription renews.';
COMMENT ON COLUMN public.app_entitlements.is_trial IS
  'The current period is Apple''s free trial: it opens the tracker and is never revenue. Stays true when the trial ends without a payment.';
COMMENT ON COLUMN public.app_entitlements.cancel_at IS
  'When it ends because renewal is turned off; NULL while it renews.';

ALTER TABLE public.platform_daily_metrics
  ADD COLUMN IF NOT EXISTS tracker_month integer NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.platform_daily_metrics.tracker_month IS 'Paid monthly personal trackers.';
COMMENT ON COLUMN public.platform_daily_metrics.tracker IS 'Paid yearly personal trackers.';

-- ---------------------------------------------------------------------------
-- 2. Internal helpers (service_role only)
-- ---------------------------------------------------------------------------

-- Whether an App Store subscription row has only ever been a free trial: running, lapsed,
-- or with its first payment failing (past_due, inside Apple's grace period). RevenueCat
-- keeps the period's type until a renewal is paid, and apple-subscription-sync stores it.
CREATE OR REPLACE FUNCTION public.platform_never_paid(p_subscription uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.platform_subscriptions AS ps
    WHERE ps.id = p_subscription
      AND ps.payment_provider = 'apple'
      AND ps.metadata ->> 'period_type' = 'trial'
  );
$$;

REVOKE ALL ON FUNCTION public.platform_never_paid(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_never_paid(uuid) TO service_role;

-- As in 20261226090000, with the customer's monthly tracker as tracker_month.
CREATE OR REPLACE FUNCTION public.platform_plan_key(p_plan text, p_period text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE p_plan
    WHEN 'gym' THEN CASE WHEN p_period = 'year' THEN 'gym_year' ELSE 'gym_month' END
    WHEN 'trainer_pro' THEN CASE WHEN p_period = 'year' THEN 'trainer_year' ELSE 'trainer_month' END
    WHEN 'tracking' THEN CASE WHEN p_period = 'month' THEN 'tracker_month' ELSE 'tracker' END
  END;
$$;

REVOKE ALL ON FUNCTION public.platform_plan_key(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_plan_key(text, text) TO service_role;

-- Live, real, paid App Store subscriptions now, by plan (20261226090000 has the rules).
-- New here: the monthly tracker, and no free trial of the tracker, nor a business whose
-- trial ended without a payment.
DROP FUNCTION IF EXISTS public.platform_live_plan_counts();

CREATE FUNCTION public.platform_live_plan_counts()
RETURNS TABLE (
  gym_month integer,
  gym_year integer,
  trainer_month integer,
  trainer_year integer,
  tracker_month integer,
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
      AND NOT public.platform_never_paid(f.sub_id)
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
    SELECT
      (count(*) FILTER (WHERE e.billing_period = 'month'))::integer AS m,
      (count(*) FILTER (WHERE e.billing_period = 'year'))::integer AS y
    FROM public.app_entitlements AS e
    WHERE e.entitlement = 'tracking'
      AND e.status = 'active'
      AND NOT e.sandbox
      AND NOT e.is_trial
      AND (e.expires_at IS NULL OR e.expires_at > now())
  )
  SELECT b.gm, b.gy, b.tm, b.ty, t.m, t.y, b.gm + b.gy + b.tm + b.ty, t.m + t.y
  FROM b CROSS JOIN t;
$$;

REVOKE ALL ON FUNCTION public.platform_live_plan_counts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_live_plan_counts() TO service_role;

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
    day, gym_month, gym_year, trainer_month, trainer_year, tracker_month, tracker,
    paying_businesses, paying_customers, active_people_7d, taken_at
  ) VALUES (
    (now() AT TIME ZONE 'UTC')::date,
    v_counts.gym_month, v_counts.gym_year, v_counts.trainer_month, v_counts.trainer_year, v_counts.tracker_month, v_counts.tracker,
    v_counts.paying_businesses, v_counts.paying_customers, v_active, now()
  )
  ON CONFLICT (day) DO UPDATE SET
    gym_month = EXCLUDED.gym_month,
    gym_year = EXCLUDED.gym_year,
    trainer_month = EXCLUDED.trainer_month,
    trainer_year = EXCLUDED.trainer_year,
    tracker_month = EXCLUDED.tracker_month,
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
-- 3. Money and growth
-- ---------------------------------------------------------------------------
-- platform_money as in 20261226090000, with tracker_month beside tracker everywhere, and:
--   * trials: free trials running now by plan (all six, zeros included), test purchases
--     left out; trials_turning_off: how many of them won't renew.
--   * renewals due leaves out a tracker whose renewal is turned off, as it always did for
--     a business.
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
      AND NOT public.platform_never_paid(facts.sub_id)
  ),
  -- free trials running now, real ones: never in plans, paying or MRR
  trying AS (
    SELECT facts.plan_key, facts.cancel_at
    FROM facts
    WHERE facts.access_state = 'trialing'
      AND facts.payment_provider = 'apple'
      AND NOT facts.is_test
    UNION ALL
    SELECT public.platform_plan_key('tracking', e.billing_period), e.cancel_at
    FROM public.app_entitlements AS e
    WHERE e.entitlement = 'tracking'
      AND e.status = 'active'
      AND NOT e.sandbox
      AND (e.expires_at IS NULL OR e.expires_at > now())
      AND e.is_trial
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
    FROM unnest(ARRAY['gym_month', 'gym_year', 'trainer_month', 'trainer_year', 'tracker_month', 'tracker']::text[]) AS k(plan_key)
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
    SELECT public.platform_plan_key('tracking', e.billing_period), e.user_id
    FROM public.app_entitlements AS e
    WHERE e.entitlement = 'tracking'
      AND e.status = 'active'
      AND NOT e.sandbox
      AND (e.expires_at IS NULL OR e.expires_at > now())
      AND NOT e.is_trial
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
      count(*) FILTER (WHERE pl.plan_key = 'tracker_month') AS tracker_month,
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
      'tracker_month', v_counts.tracker_month,
      'tracker', v_counts.tracker
    ),
    'paying', jsonb_build_object(
      'businesses', v_counts.paying_businesses,
      'customers', v_counts.paying_customers
    ),
    'trials', (
      SELECT jsonb_build_object(
        'gym_month', count(*) FILTER (WHERE tr.plan_key = 'gym_month'),
        'gym_year', count(*) FILTER (WHERE tr.plan_key = 'gym_year'),
        'trainer_month', count(*) FILTER (WHERE tr.plan_key = 'trainer_month'),
        'trainer_year', count(*) FILTER (WHERE tr.plan_key = 'trainer_year'),
        'tracker_month', count(*) FILTER (WHERE tr.plan_key = 'tracker_month'),
        'tracker', count(*) FILTER (WHERE tr.plan_key = 'tracker')
      )
      FROM trying AS tr
    ),
    'trials_turning_off', (SELECT count(*) FROM trying AS tr WHERE tr.cancel_at IS NOT NULL),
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
          'tracker_month', d.tracker_month,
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
          'tracker_month', c.tracker_month,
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
          'tracker_month', count(*) FILTER (WHERE r.plan_key = 'tracker_month'),
          'tracker', count(*) FILTER (WHERE r.plan_key = 'tracker')
        )
        FROM (
          SELECT l.plan_key
          FROM live AS l
          WHERE l.cancel_at IS NULL
            AND l.current_period_end > now()
            AND l.current_period_end <= now() + interval '30 days'
          UNION ALL
          SELECT public.platform_plan_key('tracking', e.billing_period)
          FROM public.app_entitlements AS e
          WHERE e.entitlement = 'tracking'
            AND e.status = 'active'
            AND NOT e.sandbox
            AND NOT e.is_trial
            AND e.cancel_at IS NULL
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
          'trial', COALESCE(x.period_type, '') = 'TRIAL',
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

-- As in 20261226090000, except that subscribed and bought_tracker mean paid for: a free
-- trial that has not become a payment is neither.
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
      COALESCE(f.payment_provider = 'apple' AND NOT f.is_test, false)
        AND NOT public.platform_never_paid(f.sub_id) AS subscribed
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
          WHERE e.user_id = c.user_id AND e.entitlement = 'tracking' AND NOT e.sandbox AND NOT e.is_trial
        )
        OR EXISTS (
          SELECT 1 FROM public.platform_billing_events AS be
          WHERE be.user_id = c.user_id
            AND be.environment = 'PRODUCTION'
            AND be.type IN ('INITIAL_PURCHASE', 'RENEWAL')
            AND be.plan = 'tracking'
            AND COALESCE(be.period_type, '') <> 'TRIAL'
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
-- 4. Customers
-- ---------------------------------------------------------------------------
-- One row of facts per customer (20261225090000), with the purchase's period, whether it
-- is a free trial, when it ends if turned off, and the state 'trial'.
DROP FUNCTION IF EXISTS public.platform_customer_facts();

CREATE FUNCTION public.platform_customer_facts()
RETURNS TABLE (
  user_id uuid,
  email text,
  created_at timestamptz,
  last_sign_in_at timestamptz,
  banned_until timestamptz,
  tracking_state text,
  purchase_status text,
  purchase_product_id text,
  purchase_sandbox boolean,
  purchase_purchased_at timestamptz,
  purchase_expires_at timestamptz,
  purchase_period text,
  purchase_trial boolean,
  purchase_cancel_at timestamptz,
  free_until timestamptz,
  free_active boolean,
  free_given_at timestamptz,
  links integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    u.id,
    u.email::text,
    u.created_at,
    u.last_sign_in_at,
    u.banned_until,
    CASE
      WHEN e.status = 'active' AND (e.expires_at IS NULL OR e.expires_at > now()) AND NOT e.sandbox THEN
        CASE WHEN e.is_trial THEN 'trial' ELSE 'subscribed' END
      WHEN e.status = 'active' AND (e.expires_at IS NULL OR e.expires_at > now()) THEN 'test'
      WHEN g.user_id IS NOT NULL AND (g.until IS NULL OR g.until > now()) THEN 'free'
      WHEN e.user_id IS NOT NULL OR g.user_id IS NOT NULL THEN 'lapsed'
      ELSE 'none'
    END,
    e.status,
    e.product_id,
    e.sandbox,
    e.purchased_at,
    e.expires_at,
    e.billing_period,
    e.is_trial,
    e.cancel_at,
    g.until,
    (g.user_id IS NOT NULL AND (g.until IS NULL OR g.until > now())),
    g.created_at,
    (SELECT count(*)::integer FROM public.members AS m WHERE m.user_id = u.id)
  FROM auth.users AS u
  LEFT JOIN public.app_entitlements AS e ON e.user_id = u.id AND e.entitlement = 'tracking'
  LEFT JOIN public.platform_tracking_grants AS g ON g.user_id = u.id
  WHERE u.deleted_at IS NULL
    AND NOT COALESCE(u.is_anonymous, false)
    AND NOT EXISTS (SELECT 1 FROM public.memberships AS ms WHERE ms.user_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM public.platform_admins AS pa WHERE pa.user_id = u.id);
$$;

REVOKE ALL ON FUNCTION public.platform_customer_facts() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.platform_list_customers(
  p_search text DEFAULT NULL,
  p_filter text DEFAULT 'all',
  p_sort text DEFAULT 'created_desc',
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '5s'
AS $$
DECLARE
  v_search text := NULLIF(lower(btrim(COALESCE(p_search, ''))), '');
  v_filter text := COALESCE(p_filter, 'all');
  v_sort text := COALESCE(p_sort, 'created_desc');
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_result jsonb;
BEGIN
  PERFORM public.require_platform_admin();

  IF v_search IS NOT NULL AND length(v_search) > 100 THEN
    RAISE EXCEPTION 'Search text is too long' USING ERRCODE = '22023';
  END IF;
  IF v_filter NOT IN ('all', 'subscribed', 'trial', 'free', 'test', 'lapsed', 'none', 'banned') THEN
    RAISE EXCEPTION 'Unknown filter' USING ERRCODE = '22023';
  END IF;
  IF v_sort NOT IN ('created_desc', 'created_asc', 'email_asc', 'last_sign_in_desc') THEN
    RAISE EXCEPTION 'Unknown sort' USING ERRCODE = '22023';
  END IF;

  WITH c AS (
    SELECT * FROM public.platform_customer_facts()
  ),
  f AS (
    SELECT c.*
    FROM c
    WHERE (v_search IS NULL OR strpos(lower(COALESCE(c.email, '')), v_search) > 0)
      AND (
        v_filter = 'all'
        OR (v_filter = 'banned' AND c.banned_until > now())
        OR c.tracking_state = v_filter
      )
  ),
  ranked AS (
    SELECT
      f.*,
      row_number() OVER (
        ORDER BY
          CASE WHEN v_sort = 'created_desc' THEN f.created_at END DESC NULLS LAST,
          CASE WHEN v_sort = 'created_asc' THEN f.created_at END ASC NULLS LAST,
          CASE WHEN v_sort = 'email_asc' THEN lower(f.email) END ASC NULLS LAST,
          CASE WHEN v_sort = 'last_sign_in_desc' THEN f.last_sign_in_at END DESC NULLS LAST,
          f.user_id
      ) AS ord
    FROM f
  ),
  page AS (
    SELECT * FROM ranked ORDER BY ord LIMIT v_limit OFFSET v_offset
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM f),
    -- Every customer, whatever the search, for the filter chips.
    'counts', (
      SELECT jsonb_build_object(
        'all', count(*),
        'subscribed', count(*) FILTER (WHERE c.tracking_state = 'subscribed'),
        'trial', count(*) FILTER (WHERE c.tracking_state = 'trial'),
        'free', count(*) FILTER (WHERE c.tracking_state = 'free'),
        'test', count(*) FILTER (WHERE c.tracking_state = 'test'),
        'lapsed', count(*) FILTER (WHERE c.tracking_state = 'lapsed'),
        'none', count(*) FILTER (WHERE c.tracking_state = 'none'),
        'banned', count(*) FILTER (WHERE c.banned_until > now())
      )
      FROM c
    ),
    'rows', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'user_id', p.user_id,
          'email', p.email,
          'created_at', p.created_at,
          'last_sign_in_at', p.last_sign_in_at,
          'banned', COALESCE(p.banned_until > now(), false),
          'tracking', jsonb_build_object(
            'state', p.tracking_state,
            'expires_at', p.purchase_expires_at,
            'cancel_at', p.purchase_cancel_at,
            'free_until', p.free_until,
            'free_active', p.free_active
          ),
          'links', p.links
        )
        ORDER BY p.ord
      )
      FROM page AS p
    ), '[]'::jsonb)
  )
  INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.platform_list_customers(text, text, text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_list_customers(text, text, text, integer, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.platform_customer_detail(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_c record;
BEGIN
  PERFORM public.require_platform_admin();

  SELECT * INTO v_c FROM public.platform_customer_facts() AS c WHERE c.user_id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer not found' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object(
    'customer', jsonb_build_object(
      'user_id', v_c.user_id,
      'email', v_c.email,
      'created_at', v_c.created_at,
      'last_sign_in_at', v_c.last_sign_in_at,
      'banned', COALESCE(v_c.banned_until > now(), false),
      'email_confirmed', EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = p_user_id AND u.email_confirmed_at IS NOT NULL),
      'mfa_factors', (SELECT count(*) FROM auth.mfa_factors AS f WHERE f.user_id = p_user_id AND f.status = 'verified')
    ),
    'tracking', jsonb_build_object(
      'state', v_c.tracking_state,
      'purchase', CASE WHEN v_c.purchase_status IS NULL THEN NULL ELSE jsonb_build_object(
        'status', v_c.purchase_status,
        'product_id', v_c.purchase_product_id,
        'sandbox', v_c.purchase_sandbox,
        'purchased_at', v_c.purchase_purchased_at,
        'expires_at', v_c.purchase_expires_at,
        'billing_period', v_c.purchase_period,
        'is_trial', v_c.purchase_trial,
        'cancel_at', v_c.purchase_cancel_at
      ) END,
      'free_access', CASE WHEN v_c.free_given_at IS NULL THEN NULL ELSE jsonb_build_object(
        'until', v_c.free_until,
        'active', v_c.free_active,
        'given_at', v_c.free_given_at
      ) END
    ),
    -- The gyms and coaches this customer is a member or client of.
    'links', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'tenant_id', t.id,
          'name', t.name,
          'kind', CASE WHEN t.kind = 'trainer' THEN 'trainer' ELSE 'gym' END,
          'member_status', m.status
        )
        ORDER BY t.name
      )
      FROM public.members AS m
      JOIN public.tenants AS t ON t.id = m.tenant_id
      WHERE m.user_id = p_user_id
    ), '[]'::jsonb),
    -- Counts only: never a community's name, posts or members.
    'communities', jsonb_build_object(
      'owner', (SELECT count(*) FROM public.community_members AS cm WHERE cm.user_id = p_user_id AND cm.role = 'owner'),
      'admin', (SELECT count(*) FROM public.community_members AS cm WHERE cm.user_id = p_user_id AND cm.role = 'admin'),
      'member', (SELECT count(*) FROM public.community_members AS cm WHERE cm.user_id = p_user_id AND cm.role = 'member')
    ),
    'audit', COALESCE((
      SELECT jsonb_agg(z ORDER BY z.created_at DESC, z.id DESC)
      FROM (
        SELECT l.id, l.created_at, l.actor_email, l.action, l.tenant_id, l.tenant_name, l.details
        FROM public.platform_audit_log AS l
        WHERE l.details ->> 'user_id' = p_user_id::text
        ORDER BY l.created_at DESC, l.id DESC
        LIMIT 20
      ) AS z
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.platform_customer_detail(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_customer_detail(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. The customer's own side
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.portal_tracking_status(p_today date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_via text := public.fitness_tracking_via(v_user);
BEGIN
  IF p_today IS NULL OR p_today < current_date - 1 OR p_today > current_date + 1 THEN
    RAISE EXCEPTION 'Use today''s date' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object(
    'unlocked', v_via IS NOT NULL,
    -- Apps that know only 'purchase' and 'business' show the owner's free access
    -- like a purchase: unlocked, nothing to buy.
    'via', CASE WHEN v_via = 'complimentary' THEN 'purchase' ELSE v_via END,
    'free_access', COALESCE(v_via = 'complimentary', false),
    'free_access_until', CASE WHEN v_via = 'complimentary' THEN
      (SELECT g.until FROM public.platform_tracking_grants AS g WHERE g.user_id = v_user) END,
    -- Their own App Store subscription: a month or a year, whether it is still the free
    -- trial, when this period ends, and whether it goes on after that.
    'subscription', CASE WHEN v_via = 'purchase' THEN
      (SELECT jsonb_build_object('period', e.billing_period, 'trial', e.is_trial,
                                 'until', e.expires_at, 'renews', e.cancel_at IS NULL)
       FROM public.app_entitlements AS e WHERE e.user_id = v_user AND e.entitlement = 'tracking') END,
    'checked_in_today', EXISTS (SELECT 1 FROM public.fitness_checkins AS c WHERE c.user_id = v_user AND c.day = p_today),
    'checked_in_yesterday', EXISTS (SELECT 1 FROM public.fitness_checkins AS c WHERE c.user_id = v_user AND c.day = p_today - 1)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.portal_tracking_status(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_tracking_status(date) TO authenticated;

CREATE OR REPLACE FUNCTION public.portal_export()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_account jsonb;
  v_fitness jsonb;
  v_businesses jsonb;
  v_communities jsonb;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'email', u.email,
    'name', COALESCE(u.raw_user_meta_data ->> 'name', u.raw_user_meta_data ->> 'full_name'),
    'created_at', u.created_at,
    'personal_tracking', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('status', e.status, 'product', e.product_id, 'store', e.store,
                                          'purchased_at', e.purchased_at, 'expires_at', e.expires_at,
                                          'billing_period', e.billing_period, 'free_trial', e.is_trial,
                                          'cancel_at', e.cancel_at))
      FROM public.app_entitlements AS e WHERE e.user_id = v_user), '[]'::jsonb),
    'free_tracking', (SELECT jsonb_build_object('since', g.created_at, 'until', g.until)
                      FROM public.platform_tracking_grants AS g WHERE g.user_id = v_user)
  ) INTO v_account
  FROM auth.users AS u WHERE u.id = v_user;

  v_fitness := jsonb_build_object(
    'profile', (SELECT to_jsonb(p) - 'user_id' FROM public.fitness_profiles AS p WHERE p.user_id = v_user),
    'goal', (SELECT to_jsonb(g) - 'user_id' FROM public.fitness_goals AS g WHERE g.user_id = v_user),
    'goal_history', COALESCE((SELECT jsonb_agg(to_jsonb(h) - 'user_id' - 'id' ORDER BY h.created_at)
      FROM public.fitness_goal_history AS h WHERE h.user_id = v_user), '[]'::jsonb),
    'weekly_goals', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.week_start)
      FROM public.fitness_goal_weeks AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'weekly_check_ins', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.week_start)
      FROM public.fitness_checkin_weeks AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'daily_check_ins', COALESCE((SELECT jsonb_agg(to_jsonb(c) - 'user_id' ORDER BY c.day)
      FROM public.fitness_checkins AS c WHERE c.user_id = v_user), '[]'::jsonb),
    'weights', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.day)
      FROM public.fitness_weights AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'measurements', COALESCE((SELECT jsonb_agg(to_jsonb(m) - 'user_id' ORDER BY m.day)
      FROM public.fitness_measurements AS m WHERE m.user_id = v_user), '[]'::jsonb),
    'water', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.day)
      FROM public.fitness_water AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'food', COALESCE((SELECT jsonb_agg(to_jsonb(f) - 'user_id' - 'id' ORDER BY f.eaten_on, f.created_at)
      FROM public.fitness_food AS f WHERE f.user_id = v_user), '[]'::jsonb),
    'saved_meals', COALESCE((SELECT jsonb_agg(to_jsonb(m) - 'user_id' - 'id' ORDER BY m.created_at)
      FROM public.fitness_meals AS m WHERE m.user_id = v_user), '[]'::jsonb),
    -- Their own workouts, and the sessions a gym or coach logged for them.
    'workouts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'day', w.performed_on, 'title', w.title, 'notes', w.notes, 'duration_min', w.duration_min,
        'calories_burned', w.calories_burned, 'logged_by', w.business, 'created_at', w.created_at,
        'sets', COALESCE((SELECT jsonb_agg(jsonb_build_object('exercise', s.exercise, 'reps', s.reps, 'weight_kg', s.weight_kg,
                                                     'rpe', s.rpe, 'warmup', s.warmup, 'note', s.note, 'swapped_from', s.swapped_from) ORDER BY s.position)
                          FROM public.fitness_sets AS s WHERE s.workout_id = w.id), '[]'::jsonb)
      ) ORDER BY w.performed_on, w.created_at)
      FROM (
        SELECT x.id, x.performed_on, x.title, x.notes, x.duration_min, x.calories_burned, x.created_at, NULL::text AS business
        FROM public.fitness_workouts AS x WHERE x.user_id = v_user
        UNION ALL
        SELECT x.id, x.performed_on, x.title, x.notes, x.duration_min, x.calories_burned, x.created_at, t.name
        FROM public.fitness_workouts AS x
        JOIN public.members AS m ON m.id = x.member_id AND m.user_id = v_user
        JOIN public.tenants AS t ON t.id = m.tenant_id
      ) AS w), '[]'::jsonb),
    'badges', COALESCE((SELECT jsonb_agg(to_jsonb(b) - 'user_id' ORDER BY b.earned_at, b.badge)
      FROM public.fitness_badges AS b WHERE b.user_id = v_user), '[]'::jsonb)
  );

  v_businesses := jsonb_build_object(
    'memberships', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'business', t.name, 'kind', t.kind,
        'first_name', m.first_name, 'last_name', m.last_name, 'email', m.email, 'phone', m.phone,
        'plan', public.member_plan_name(m), 'membership_status', m.membership_status,
        'join_date', m.join_date, 'expiry_date', m.expiry_date,
        'cancelled_from', m.cancel_at, 'frozen_from', m.freeze_from, 'frozen_until', m.freeze_until,
        -- What happened to the membership; staff notes stay with the business, as elsewhere.
        'history', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('event', h.event, 'on', h.effective_on, 'until', h.until_on, 'days', h.days,
                                              'reason', h.reason, 'recorded_at', h.created_at) ORDER BY h.created_at)
          FROM public.member_status_history AS h WHERE h.member_id = m.id), '[]'::jsonb),
        'reminders_on', m.reminders_ok,
        'messages', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('title', d.title, 'message', d.body, 'sent_at', d.sent_at,
                                              'sent_by', CASE d.channel WHEN 'staff' THEN 'whatsapp' ELSE d.channel END) ORDER BY d.sent_at)
          FROM public.automation_deliveries AS d WHERE d.member_id = m.id AND d.status IN ('sent', 'done')), '[]'::jsonb),
        'coach', (SELECT concat_ws(' ', tr.first_name, tr.last_name) FROM public.trainers AS tr WHERE tr.id = m.trainer_id),
        'log_shared_since', (SELECT s.created_at FROM public.fitness_shares AS s WHERE s.member_id = m.id AND s.user_id = v_user),
        'bookings', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('class', c.name, 'starts_at', c.start_time, 'status', b.status,
                                              'checked_in_at', b.check_in_time, 'checked_out_at', b.check_out_time,
                                              'cancelled_late', COALESCE(b.status = 'cancelled' AND b.metadata ->> 'late_cancel' = 'true', false))
                           ORDER BY COALESCE(c.start_time, b.check_in_time, b.created_at))
          FROM public.class_bookings AS b LEFT JOIN public.classes AS c ON c.id = b.class_id
          WHERE b.member_id = m.id), '[]'::jsonb),
        'waitlists', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('class', c.name, 'starts_at', c.start_time, 'status', w.status, 'joined_at', w.created_at)
                           ORDER BY w.created_at)
          FROM public.class_waitlist AS w LEFT JOIN public.classes AS c ON c.id = w.class_id
          WHERE w.member_id = m.id), '[]'::jsonb),
        'visits', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('at', a.occurred_at, 'direction', a.direction, 'method', a.method, 'status', a.status)
                           ORDER BY a.occurred_at)
          FROM public.attendance_events AS a WHERE a.member_id = m.id), '[]'::jsonb),
        'invoices', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'number', i.metadata ->> 'invoice_number', 'type', i.type, 'status', i.status,
            'issued', COALESCE(i.issue_date, i.created_at::date), 'due_date', i.due_date, 'paid_date', i.paid_date,
            'total', COALESCE(i.total, i.amount), 'paid_amount', COALESCE(i.paid_amount, 0), 'currency', i.currency)
            ORDER BY COALESCE(i.issue_date, i.created_at::date), i.created_at)
          FROM public.invoices AS i WHERE i.member_id = m.id AND i.status <> 'draft'), '[]'::jsonb),
        'purchases', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'number', s.sale_number, 'bought_at', s.created_at, 'status', s.status, 'total', s.total, 'currency', s.currency,
            'payment_method', s.payment_method,
            'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('product', i.product_name, 'quantity', i.quantity,
                                                                   'returned', i.returned_quantity, 'total', i.line_total) ORDER BY i.product_name, i.id)
                               FROM public.pos_sale_items AS i WHERE i.sale_id = s.id), '[]'::jsonb)
          ) ORDER BY s.created_at)
          FROM public.pos_sales AS s WHERE s.member_id = m.id), '[]'::jsonb),
        'goals', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'goal_type', g.goal_type, 'start_weight_kg', g.start_weight_kg, 'target_weight_kg', g.target_weight_kg,
            'target_date', g.target_date, 'weekly_sessions_target', g.weekly_sessions_target, 'notes', g.notes,
            'status', g.status, 'started_on', g.started_on, 'ended_on', g.ended_on) ORDER BY g.started_on, g.created_at)
          FROM public.member_main_goals AS g WHERE g.member_id = m.id), '[]'::jsonb),
        'measurements', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('day', x.measured_on, 'what', x.what, 'value', x.value, 'unit', x.unit,
                                              'source', r.source, 'note', r.note) ORDER BY x.measured_on, x.what)
          FROM public.client_measurements(m.id) AS x LEFT JOIN public.member_measurements AS r ON r.id = x.id), '[]'::jsonb),
        -- The client file (20261228090000): what the customer can see or filled in. The
        -- coach's notes, injury log and photos are the business's own records.
        'targets', (SELECT COALESCE(jsonb_agg(g - 'id'), '[]'::jsonb) FROM jsonb_array_elements(public.client_goals_json(m.id)) AS g),
        'questionnaire', (SELECT jsonb_build_object('answers', f.parq, 'detail', f.parq_detail, 'answered_at', f.parq_at, 'cleared_on', f.parq_cleared_on)
                          FROM public.member_files AS f WHERE f.member_id = m.id AND f.parq IS NOT NULL),
        'waiver', (SELECT jsonb_build_object('text', f.waiver_text, 'signed_as', f.waiver_name, 'signed_at', f.waiver_at)
                   FROM public.member_files AS f WHERE f.member_id = m.id AND f.waiver_at IS NOT NULL),
        'programmes', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'name', p.name, 'description', p.description, 'plan', p.blocks, 'starts_on', pa.starts_on, 'ended_at', pa.ended_at,
            'sessions_done', COALESCE((SELECT jsonb_agg(jsonb_build_object('day', d.done_on, 'session', d.day_name) ORDER BY d.position)
                                       FROM public.programme_completions AS d WHERE d.assignment_id = pa.id), '[]'::jsonb)
          ) ORDER BY pa.starts_on, pa.created_at)
          FROM public.programme_assignments AS pa JOIN public.programmes AS p ON p.id = pa.programme_id
          WHERE pa.member_id = m.id), '[]'::jsonb),
        'enquiry', (SELECT jsonb_build_object('first_name', l.first_name, 'last_name', l.last_name, 'phone', l.phone, 'email', l.email,
                                              'heard_from', l.source, 'asked_at', l.created_at)
                    FROM public.leads AS l WHERE l.member_id = m.id ORDER BY l.created_at LIMIT 1),
        'promo_codes', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('code', c.code, 'amount_off', u.amount_off, 'used_at', u.used_at) ORDER BY u.used_at)
          FROM public.promo_code_uses AS u JOIN public.promo_codes AS c ON c.id = u.promo_code_id WHERE u.member_id = m.id), '[]'::jsonb),
        'requests', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('kind', r.kind, 'note', r.note, 'promo_code', r.promo_code, 'status', r.status,
                                              'freeze_from', r.freeze_from, 'freeze_until', r.freeze_until,
                                              'response', r.response_note, 'created_at', r.created_at, 'resolved_at', r.resolved_at)
                           ORDER BY r.created_at)
          FROM public.membership_requests AS r WHERE r.member_id = m.id AND r.user_id = v_user), '[]'::jsonb)
      ) ORDER BY t.name, m.id)
      FROM public.members AS m JOIN public.tenants AS t ON t.id = m.tenant_id
      WHERE m.user_id = v_user), '[]'::jsonb),
    'join_requests', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'business', t.name, 'first_name', j.first_name, 'last_name', j.last_name, 'email', j.email, 'phone', j.phone,
        'message', j.message, 'promo_code', j.promo_code, 'status', j.status, 'response', j.response_note,
        'created_at', j.created_at, 'resolved_at', j.resolved_at) ORDER BY j.created_at)
      FROM public.join_requests AS j JOIN public.tenants AS t ON t.id = j.tenant_id
      WHERE j.user_id = v_user), '[]'::jsonb),
    'ratings', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('business', t.name, 'stars', r.rating, 'updated_at', r.updated_at) ORDER BY r.created_at)
      FROM public.marketplace_ratings AS r JOIN public.tenants AS t ON t.id = r.tenant_id
      WHERE r.user_id = v_user), '[]'::jsonb)
  );

  v_communities := jsonb_build_object(
    'communities', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'role', m.role, 'joined_at', m.joined_at) ORDER BY m.joined_at)
      FROM public.community_members AS m JOIN public.communities AS c ON c.id = m.community_id
      WHERE m.user_id = v_user), '[]'::jsonb),
    'posts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'community', c.name, 'kind', p.kind, 'title', p.title, 'body', p.body, 'starts_at', p.starts_at,
        'ends_at', p.ends_at, 'location', p.location, 'created_at', p.created_at) ORDER BY p.created_at)
      FROM public.community_posts AS p JOIN public.communities AS c ON c.id = p.community_id
      WHERE p.author_id = v_user), '[]'::jsonb),
    'reactions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'post', p.title, 'reaction', r.emoji, 'created_at', r.created_at) ORDER BY r.created_at)
      FROM public.community_reactions AS r
      JOIN public.community_posts AS p ON p.id = r.post_id JOIN public.communities AS c ON c.id = p.community_id
      WHERE r.user_id = v_user), '[]'::jsonb),
    'events', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'event', p.title, 'starts_at', p.starts_at,
                                          'answer', r.status, 'created_at', r.created_at) ORDER BY r.created_at)
      FROM public.community_rsvps AS r
      JOIN public.community_posts AS p ON p.id = r.post_id JOIN public.communities AS c ON c.id = p.community_id
      WHERE r.user_id = v_user), '[]'::jsonb),
    'challenges', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'challenge', ch.title, 'starts_on', ch.starts_on,
                                          'ends_on', ch.ends_on, 'name_shown', e.show_name, 'joined_at', e.joined_at) ORDER BY e.joined_at)
      FROM public.community_challenge_entries AS e
      JOIN public.community_challenges AS ch ON ch.id = e.challenge_id JOIN public.communities AS c ON c.id = ch.community_id
      WHERE e.user_id = v_user), '[]'::jsonb),
    'reports', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('reason', r.reason, 'note', r.note, 'created_at', r.created_at) ORDER BY r.created_at)
      FROM public.community_reports AS r WHERE r.reporter_id = v_user), '[]'::jsonb)
  );

  RETURN jsonb_build_object(
    'exported_at', now(),
    'account', v_account,
    'fitness', v_fitness,
    'businesses', v_businesses,
    'community', v_communities
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.portal_export() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_export() TO authenticated;

COMMIT;
