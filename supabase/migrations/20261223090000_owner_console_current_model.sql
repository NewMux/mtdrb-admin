-- The owner console (/superadmin) for MTDRB as it is now (December 2026).
--
-- The console was built when every business was a gym that signed up on the web
-- and waited for the owner to activate it, or paid through Paddle. Now:
--   * businesses are gyms and personal trainers (tenants.kind);
--   * they pay in MTDRB Go through the App Store: platform_subscriptions rows with
--     payment_provider 'apple', written by apple-subscription-sync, whose metadata
--     carries the plan ('gym' | 'trainer_pro'), the billing period ('month' |
--     'year') and whether it was bought in Apple's sandbox (TestFlight, App
--     Review). Paddle is only for the gyms it billed before; the owner's free
--     access is 'manual';
--   * customers are MTDRB Go accounts with no business. They may hold the yearly
--     personal tracker subscription (app_entitlements), and communities belong
--     to them.
-- This migration gives the console's functions those facts. Every change is
-- additive: the old keys and arguments still work.
--
-- * platform_tenant_facts(): one row per business: platform_tenant_base() plus
--   its kind and country, for an App Store plan its plan, billing period and
--   whether it is a test purchase, and when access ends unless someone acts (a
--   grant's end date, or a subscription whose renewal was turned off). Internal
--   helper: revoked from every client role, like platform_tenant_base().
-- * platform_overview(): gyms and trainers, App Store subscriptions by plan (test
--   purchases apart), live legacy Paddle subscriptions, MTDRB Go customers and
--   their tracker subscriptions, and communities with open reports - counts
--   only, never names or content. "Ending soon" now means access that will end:
--   a grant running out, or a subscription set not to renew, not every monthly
--   renewal.
-- * platform_list_tenants(): a p_kind filter ('gym' | 'trainer'), and each row's
--   kind and plan facts. Its ending_soon filter matches the overview's.
-- * platform_tenant_detail(): the business's kind and the plan facts.
-- * platform_gyms_by_country(): each country's gyms and trainers apart; 'paid'
--   counts real paying businesses, not sandbox purchases.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. One row of facts per business
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.platform_tenant_facts()
RETURNS TABLE (
  id uuid,
  name text,
  created_at timestamptz,
  kind text,
  sub_id uuid,
  status text,
  plan_tier text,
  payment_provider text,
  payment_reference text,
  amount numeric,
  currency text,
  trial_end timestamptz,
  current_period_end timestamptz,
  access_state text,
  admin_email text,
  admin_last_sign_in timestamptz,
  country text,
  is_test boolean,
  app_plan text,
  billing_period text,
  cancel_at timestamptz,
  grace_until timestamptz,
  extra_locations integer,
  ends_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    b.id,
    b.name,
    b.created_at,
    CASE WHEN t.kind = 'trainer' THEN 'trainer' ELSE 'gym' END,
    b.sub_id,
    b.status,
    b.plan_tier,
    b.payment_provider,
    b.payment_reference,
    b.amount,
    b.currency,
    b.trial_end,
    b.current_period_end,
    b.access_state,
    b.admin_email,
    b.admin_last_sign_in,
    c.country,
    -- bought in Apple's sandbox (TestFlight, App Review): no real money
    COALESCE(b.payment_provider = 'apple' AND ps.metadata ->> 'sandbox' = 'true', false),
    CASE WHEN b.payment_provider = 'apple' THEN
      CASE
        WHEN ps.metadata ->> 'plan' IN ('gym', 'trainer_pro') THEN ps.metadata ->> 'plan'
        WHEN t.kind = 'trainer' THEN 'trainer_pro'
        ELSE 'gym'
      END
    END,
    CASE WHEN b.payment_provider = 'apple' THEN
      CASE WHEN ps.metadata ->> 'billing_period' = 'year' THEN 'year' ELSE 'month' END
    END,
    ps.cancel_at,
    ps.grace_until,
    ps.extra_locations,
    -- when access ends unless someone acts
    CASE
      WHEN b.sub_id IS NULL THEN NULL
      WHEN b.payment_provider = 'manual' THEN b.current_period_end
      WHEN ps.cancel_at IS NOT NULL THEN ps.cancel_at
    END
  FROM public.platform_tenant_base() AS b
  JOIN public.tenants AS t ON t.id = b.id
  LEFT JOIN public.platform_subscriptions AS ps ON ps.id = b.sub_id
  LEFT JOIN LATERAL (
    SELECT CASE
      WHEN upper(btrim(gs.metadata -> 'general' ->> 'country')) ~ '^[A-Z]{2}$'
        THEN upper(btrim(gs.metadata -> 'general' ->> 'country'))
    END AS country
    FROM public.gym_settings AS gs
    WHERE gs.tenant_id = b.id
    LIMIT 1
  ) AS c ON true;
$$;

REVOKE ALL ON FUNCTION public.platform_tenant_facts() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Overview
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.platform_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.require_platform_admin();

  RETURN (
    WITH f AS (SELECT * FROM public.platform_tenant_facts()),
    live AS (
      SELECT * FROM f WHERE f.access_state IN ('paid', 'trialing', 'past_due')
    ),
    apple AS (
      SELECT * FROM live WHERE live.payment_provider = 'apple'
    ),
    customers AS (
      SELECT
        u.created_at,
        EXISTS (SELECT 1 FROM public.members AS m WHERE m.user_id = u.id) AS linked
      FROM auth.users AS u
      WHERE u.deleted_at IS NULL
        AND NOT COALESCE(u.is_anonymous, false)
        AND NOT EXISTS (SELECT 1 FROM public.memberships AS ms WHERE ms.user_id = u.id)
        AND NOT EXISTS (SELECT 1 FROM public.platform_admins AS pa WHERE pa.user_id = u.id)
    ),
    tracking AS (
      SELECT
        COALESCE(e.sandbox, false) AS is_test,
        (e.status = 'active' AND (e.expires_at IS NULL OR e.expires_at > now())) AS held
      FROM public.app_entitlements AS e
      WHERE e.entitlement = 'tracking'
    )
    SELECT jsonb_build_object(
      'generated_at', now(),
      'totals', jsonb_build_object(
        'tenants', (SELECT count(*) FROM f),
        'gyms', (SELECT count(*) FROM f WHERE f.kind = 'gym'),
        'trainers', (SELECT count(*) FROM f WHERE f.kind = 'trainer'),
        'new_7d', (SELECT count(*) FROM f WHERE f.created_at >= now() - interval '7 days'),
        'new_30d', (SELECT count(*) FROM f WHERE f.created_at >= now() - interval '30 days')
      ),
      'by_state', jsonb_build_object(
        'awaiting_activation', (SELECT count(*) FROM f WHERE f.access_state = 'awaiting_activation'),
        'paid', (SELECT count(*) FROM f WHERE f.access_state = 'paid'),
        'complimentary', (SELECT count(*) FROM f WHERE f.access_state = 'complimentary'),
        'trialing', (SELECT count(*) FROM f WHERE f.access_state = 'trialing'),
        'past_due', (SELECT count(*) FROM f WHERE f.access_state = 'past_due'),
        'inactive', (SELECT count(*) FROM f WHERE f.access_state = 'inactive')
      ),
      'no_expiry_comps', (
        SELECT count(*) FROM f
        WHERE f.access_state = 'complimentary' AND f.current_period_end IS NULL
      ),
      -- live App Store subscriptions, real ones by plan; test purchases apart
      'app_store', jsonb_build_object(
        'gym_month', (SELECT count(*) FROM apple WHERE NOT apple.is_test AND apple.app_plan = 'gym' AND apple.billing_period = 'month'),
        'gym_year', (SELECT count(*) FROM apple WHERE NOT apple.is_test AND apple.app_plan = 'gym' AND apple.billing_period = 'year'),
        'trainer_month', (SELECT count(*) FROM apple WHERE NOT apple.is_test AND apple.app_plan = 'trainer_pro' AND apple.billing_period = 'month'),
        'trainer_year', (SELECT count(*) FROM apple WHERE NOT apple.is_test AND apple.app_plan = 'trainer_pro' AND apple.billing_period = 'year'),
        'payment_issue', (SELECT count(*) FROM apple WHERE NOT apple.is_test AND apple.access_state = 'past_due'),
        'turning_off', (SELECT count(*) FROM apple WHERE NOT apple.is_test AND apple.cancel_at IS NOT NULL),
        'test', (SELECT count(*) FROM apple WHERE apple.is_test)
      ),
      'paddle_live', (SELECT count(*) FROM live WHERE live.payment_provider = 'paddle'),
      'customers', (
        SELECT jsonb_build_object(
          'accounts', count(*),
          'new_7d', count(*) FILTER (WHERE customers.created_at >= now() - interval '7 days'),
          'new_30d', count(*) FILTER (WHERE customers.created_at >= now() - interval '30 days'),
          'linked', count(*) FILTER (WHERE customers.linked)
        )
        FROM customers
      ),
      'tracking', (
        SELECT jsonb_build_object(
          'active', count(*) FILTER (WHERE tracking.held AND NOT tracking.is_test),
          'test', count(*) FILTER (WHERE tracking.held AND tracking.is_test),
          'lapsed', count(*) FILTER (WHERE NOT tracking.held)
        )
        FROM tracking
      ),
      'communities', jsonb_build_object(
        'total', (SELECT count(*) FROM public.communities),
        'open_reports', (SELECT count(*) FROM public.community_reports AS cr WHERE cr.resolved_at IS NULL),
        'oldest_open_report_at', (SELECT min(cr.created_at) FROM public.community_reports AS cr WHERE cr.resolved_at IS NULL)
      ),
      'awaiting_activation', COALESCE((
        SELECT jsonb_agg(x ORDER BY x.created_at DESC)
        FROM (
          SELECT
            f.id, f.name, f.kind, f.created_at, f.admin_email, f.admin_last_sign_in,
            (SELECT count(*) FROM public.members AS m WHERE m.tenant_id = f.id) AS members
          FROM f
          WHERE f.access_state = 'awaiting_activation'
          ORDER BY f.created_at DESC
          LIMIT 10
        ) AS x
      ), '[]'::jsonb),
      'ending_soon', COALESCE((
        SELECT jsonb_agg(y ORDER BY y.ends_at ASC)
        FROM (
          SELECT
            f.id, f.name, f.kind, f.plan_tier, f.payment_provider, f.access_state,
            f.app_plan, f.billing_period, f.is_test, f.current_period_end, f.ends_at
          FROM f
          WHERE f.access_state IN ('paid', 'complimentary', 'trialing', 'past_due')
            AND f.ends_at IS NOT NULL
            AND f.ends_at <= now() + interval '14 days'
          ORDER BY f.ends_at ASC
          LIMIT 10
        ) AS y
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
  );
END;
$$;

REVOKE ALL ON FUNCTION public.platform_overview() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_overview() TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Businesses list: a type filter, and each row's kind and plan facts
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.platform_list_tenants(text, text, text, integer, integer, text);

CREATE FUNCTION public.platform_list_tenants(
  p_search text DEFAULT NULL,
  p_filter text DEFAULT 'all',
  p_sort text DEFAULT 'created_desc',
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0,
  p_country text DEFAULT NULL,
  p_kind text DEFAULT NULL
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
  -- NULL/blank = every country, 'none' = businesses with no country yet, else an ISO code
  v_country text := NULLIF(upper(btrim(COALESCE(p_country, ''))), '');
  -- NULL/blank = both, else 'gym' or 'trainer'
  v_kind text := NULLIF(lower(btrim(COALESCE(p_kind, ''))), '');
  v_result jsonb;
BEGIN
  PERFORM public.require_platform_admin();

  IF v_search IS NOT NULL AND length(v_search) > 100 THEN
    RAISE EXCEPTION 'Search text is too long' USING ERRCODE = '22023';
  END IF;
  IF v_filter NOT IN ('all', 'awaiting_activation', 'paid', 'complimentary', 'trialing', 'past_due', 'inactive', 'ending_soon', 'suspended') THEN
    RAISE EXCEPTION 'Unknown filter' USING ERRCODE = '22023';
  END IF;
  IF v_country IS NOT NULL AND v_country <> 'NONE' AND v_country !~ '^[A-Z]{2}$' THEN
    RAISE EXCEPTION 'Unknown country' USING ERRCODE = '22023';
  END IF;
  IF v_kind IS NOT NULL AND v_kind NOT IN ('gym', 'trainer') THEN
    RAISE EXCEPTION 'Unknown business type' USING ERRCODE = '22023';
  END IF;
  IF v_sort NOT IN ('created_desc', 'created_asc', 'name_asc', 'period_end_asc') THEN
    RAISE EXCEPTION 'Unknown sort' USING ERRCODE = '22023';
  END IF;

  WITH f AS (
    SELECT facts.*
    FROM public.platform_tenant_facts() AS facts
    WHERE (
        v_country IS NULL
        OR (v_country = 'NONE' AND facts.country IS NULL)
        OR facts.country = v_country
      )
      AND (v_kind IS NULL OR facts.kind = v_kind)
      AND (
        v_search IS NULL
        OR strpos(lower(facts.name), v_search) > 0
        OR strpos(lower(COALESCE(facts.admin_email, '')), v_search) > 0
      )
      AND (
        v_filter = 'all'
        OR (v_filter = 'ending_soon'
            AND facts.access_state IN ('paid', 'complimentary', 'trialing', 'past_due')
            AND facts.ends_at IS NOT NULL
            AND facts.ends_at <= now() + interval '14 days')
        OR (v_filter = 'suspended'
            AND EXISTS (SELECT 1 FROM public.platform_suspensions AS s WHERE s.tenant_id = facts.id))
        OR facts.access_state = v_filter
      )
  ),
  ranked AS (
    SELECT
      f.*,
      row_number() OVER (
        ORDER BY
          CASE WHEN v_sort = 'created_desc' THEN f.created_at END DESC NULLS LAST,
          CASE WHEN v_sort = 'created_asc' THEN f.created_at END ASC NULLS LAST,
          CASE WHEN v_sort = 'name_asc' THEN lower(f.name) END ASC NULLS LAST,
          CASE WHEN v_sort = 'period_end_asc' THEN f.current_period_end END ASC NULLS LAST,
          f.id
      ) AS ord
    FROM f
  ),
  page AS (
    SELECT * FROM ranked ORDER BY ord LIMIT v_limit OFFSET v_offset
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM f),
    'rows', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'name', p.name,
          'kind', p.kind,
          'created_at', p.created_at,
          'admin_email', p.admin_email,
          'admin_last_sign_in', p.admin_last_sign_in,
          'access_state', p.access_state,
          'country', p.country,
          'suspended', EXISTS (SELECT 1 FROM public.platform_suspensions AS s WHERE s.tenant_id = p.id),
          'subscription', CASE WHEN p.sub_id IS NULL THEN NULL ELSE jsonb_build_object(
            'status', p.status,
            'plan_tier', p.plan_tier,
            'payment_provider', p.payment_provider,
            'trial_end', p.trial_end,
            'current_period_end', p.current_period_end,
            'app_plan', p.app_plan,
            'billing_period', p.billing_period,
            'is_test', p.is_test,
            'cancel_at', p.cancel_at,
            'ends_at', p.ends_at
          ) END,
          'members', (SELECT count(*) FROM public.members AS m WHERE m.tenant_id = p.id),
          'trainers', (SELECT count(*) FROM public.trainers AS tr WHERE tr.tenant_id = p.id),
          'branches', (SELECT count(*) FROM public.branches AS br WHERE br.tenant_id = p.id),
          'classes', (SELECT count(*) FROM public.classes AS c WHERE c.tenant_id = p.id)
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

REVOKE ALL ON FUNCTION public.platform_list_tenants(text, text, text, integer, integer, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_list_tenants(text, text, text, integer, integer, text, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. One business: its kind and the plan facts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.platform_tenant_detail(p_tenant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_f record;
BEGIN
  PERFORM public.require_platform_admin();

  SELECT * INTO v_f FROM public.platform_tenant_facts() AS facts WHERE facts.id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tenant not found' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object(
    'tenant', jsonb_build_object('id', v_f.id, 'name', v_f.name, 'created_at', v_f.created_at, 'kind', v_f.kind),
    'access_state', v_f.access_state,
    'suspension', (
      SELECT jsonb_build_object('suspended_at', s.suspended_at, 'reason', s.reason)
      FROM public.platform_suspensions AS s WHERE s.tenant_id = p_tenant_id
    ),
    'subscription', CASE WHEN v_f.sub_id IS NULL THEN NULL ELSE jsonb_build_object(
      'status', v_f.status,
      'plan_tier', v_f.plan_tier,
      'payment_provider', v_f.payment_provider,
      'payment_reference', v_f.payment_reference,
      'amount', v_f.amount,
      'currency', v_f.currency,
      'trial_end', v_f.trial_end,
      'current_period_end', v_f.current_period_end,
      'app_plan', v_f.app_plan,
      'billing_period', v_f.billing_period,
      'is_test', v_f.is_test,
      'cancel_at', v_f.cancel_at,
      'grace_until', v_f.grace_until,
      'extra_locations', v_f.extra_locations,
      'ends_at', v_f.ends_at,
      'product_id', (
        SELECT ps.metadata ->> 'product_id'
        FROM public.platform_subscriptions AS ps
        WHERE ps.id = v_f.sub_id AND ps.payment_provider = 'apple'
      )
    ) END,
    'staff', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'user_id', u.id,
          'email', u.email::text,
          'role', m.role,
          'joined_at', m.created_at,
          'last_sign_in_at', u.last_sign_in_at,
          'banned', (u.banned_until IS NOT NULL AND u.banned_until > now()),
          'is_platform_admin', EXISTS (SELECT 1 FROM public.platform_admins AS pa WHERE pa.user_id = u.id)
        )
        ORDER BY m.created_at ASC, m.id ASC
      )
      FROM public.memberships AS m
      JOIN auth.users AS u ON u.id = m.user_id
      WHERE m.tenant_id = p_tenant_id
    ), '[]'::jsonb),
    'usage', jsonb_build_object(
      'members', (SELECT count(*) FROM public.members AS m WHERE m.tenant_id = p_tenant_id),
      'active_members', (SELECT count(*) FROM public.members AS m WHERE m.tenant_id = p_tenant_id AND m.status = 'active'),
      'trainers', (SELECT count(*) FROM public.trainers AS tr WHERE tr.tenant_id = p_tenant_id),
      'branches', (SELECT count(*) FROM public.branches AS br WHERE br.tenant_id = p_tenant_id),
      'classes', (SELECT count(*) FROM public.classes AS c WHERE c.tenant_id = p_tenant_id),
      'last_activity_at', (SELECT max(a.created_at) FROM public.activities AS a WHERE a.tenant_id = p_tenant_id)
    ),
    'audit', COALESCE((
      SELECT jsonb_agg(z ORDER BY z.created_at DESC, z.id DESC)
      FROM (
        SELECT l.id, l.created_at, l.actor_email, l.action, l.tenant_id, l.tenant_name, l.details
        FROM public.platform_audit_log AS l
        WHERE l.tenant_id = p_tenant_id
        ORDER BY l.created_at DESC, l.id DESC
        LIMIT 20
      ) AS z
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.platform_tenant_detail(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_tenant_detail(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. By country: gyms and trainers apart; 'paid' leaves out sandbox purchases
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.platform_gyms_by_country()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.require_platform_admin();

  RETURN (
    WITH g AS (
      SELECT
        f.id,
        f.kind,
        f.country,
        f.access_state,
        f.is_test,
        (SELECT count(*) FROM public.members AS m WHERE m.tenant_id = f.id) AS members
      FROM public.platform_tenant_facts() AS f
    ),
    r AS (
      SELECT
        country,
        count(*) AS businesses,
        count(*) FILTER (WHERE kind = 'gym') AS gyms,
        count(*) FILTER (WHERE kind = 'trainer') AS trainers,
        count(*) FILTER (WHERE access_state = 'paid' AND NOT is_test) AS paid,
        count(*) FILTER (WHERE access_state = 'trialing') AS trialing,
        sum(members) AS members
      FROM g
      GROUP BY country
    )
    SELECT jsonb_build_object(
      'generated_at', now(),
      'total', (SELECT count(*) FROM g),
      'gyms', (SELECT count(*) FROM g WHERE g.kind = 'gym'),
      'trainers', (SELECT count(*) FROM g WHERE g.kind = 'trainer'),
      'countries', (SELECT count(*) FROM r WHERE country IS NOT NULL),
      'rows', COALESCE((
        SELECT jsonb_agg(
          jsonb_build_object(
            'country', r.country, 'businesses', r.businesses, 'gyms', r.gyms,
            'trainers', r.trainers, 'paid', r.paid, 'trialing', r.trialing,
            'members', r.members
          )
          ORDER BY r.country IS NULL, r.businesses DESC, r.country
        )
        FROM r
      ), '[]'::jsonb)
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.platform_gyms_by_country() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_gyms_by_country() TO authenticated;

COMMIT;
