-- Owner console: customers (MTDRB Go accounts that run no business).
-- ============================================================================
-- The console listed only businesses. Customers have one plan, the yearly
-- personal tracker, which they buy in MTDRB Go; apple-subscription-sync is the
-- only writer of that purchase (app_entitlements), and nothing here touches it.
--
-- What this adds:
--   * platform_tracking_grants: the owner's free personal tracker access, for
--     exceptions (a partner, an App Review demo account, a support case). Owner
--     state of its own, written only by platform_grant_tracking /
--     platform_revoke_tracking, never mixed into app_entitlements.
--   * fitness_tracking_via() counts it, as a third source after a purchase and a
--     business plan: 'complimentary'. The fitness_tracking_gate trigger, the app,
--     Log by chat and the AI connector all ask through it, so they meet it alike.
--   * portal_tracking_status() reports it. Apps that know only 'purchase' and
--     'business' see free access as 'purchase' (unlocked, like a subscriber);
--     'free_access' and 'free_access_until' say what it really is.
--   * platform_list_customers / platform_customer_detail: account-level facts only
--     (email, sign-in, the tracker's state and dates, the businesses they belong
--     to, community counts), never their food or workout log.
--   * platform_grant_tracking / platform_revoke_tracking, audited. A live App
--     Store purchase is never overridden: only the subscriber can cancel it.
-- Banning, unbanning and resetting MFA reuse platform_ban_user,
-- platform_unban_user and platform_reset_user_mfa, which already work for any
-- account that is not a platform admin.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. The owner's free tracker access
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.platform_tracking_grants (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  -- NULL: no end date, until the owner ends it.
  until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.platform_tracking_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.platform_tracking_grants FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.platform_tracking_grants IS
  'Free personal tracker access given by the platform owner. Written only by platform_grant_tracking and platform_revoke_tracking; never an App Store purchase (those are app_entitlements).';

ALTER TABLE public.platform_audit_log DROP CONSTRAINT IF EXISTS platform_audit_log_action_check;
ALTER TABLE public.platform_audit_log ADD CONSTRAINT platform_audit_log_action_check
  CHECK (action IN (
    'grant_access', 'revoke_access', 'note',
    'suspend_gym', 'unsuspend_gym', 'delete_gym',
    'ban_user', 'unban_user', 'reset_mfa', 'change_role', 'delete_user',
    'create_gym',
    'self_delete_gym', 'self_delete_user',
    'create_trainer',
    'grant_tracking', 'revoke_tracking'
  ));

-- ---------------------------------------------------------------------------
-- 2. Where personal tracking comes from: a purchase, a business plan, or the
--    owner's free access
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fitness_tracking_via(p_user uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.app_entitlements AS e
                 WHERE e.user_id = p_user AND e.entitlement = 'tracking' AND e.status = 'active'
                   AND (e.expires_at IS NULL OR e.expires_at > now())) THEN 'purchase'
    WHEN EXISTS (SELECT 1 FROM public.memberships AS m
                 WHERE m.user_id = p_user AND public.is_tenant_entitled(m.tenant_id)) THEN 'business'
    WHEN EXISTS (SELECT 1 FROM public.platform_tracking_grants AS g
                 WHERE g.user_id = p_user AND (g.until IS NULL OR g.until > now())) THEN 'complimentary'
  END;
$$;

REVOKE ALL ON FUNCTION public.fitness_tracking_via(uuid) FROM PUBLIC, anon, authenticated;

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
    'checked_in_today', EXISTS (SELECT 1 FROM public.fitness_checkins AS c WHERE c.user_id = v_user AND c.day = p_today),
    'checked_in_yesterday', EXISTS (SELECT 1 FROM public.fitness_checkins AS c WHERE c.user_id = v_user AND c.day = p_today - 1)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. One row of facts per customer: an account that is not deleted or
--    anonymous, belongs to no business and is not a platform admin (the same
--    definition as the overview's customer count)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.platform_customer_facts()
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
      WHEN e.status = 'active' AND (e.expires_at IS NULL OR e.expires_at > now()) AND NOT e.sandbox THEN 'subscribed'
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

-- ---------------------------------------------------------------------------
-- 4. The customers list
-- ---------------------------------------------------------------------------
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
  IF v_filter NOT IN ('all', 'subscribed', 'free', 'test', 'lapsed', 'none', 'banned') THEN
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

-- ---------------------------------------------------------------------------
-- 5. One customer
-- ---------------------------------------------------------------------------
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
      'mfa_factors', (SELECT count(*) FROM auth.mfa_factors AS f WHERE f.user_id = p_user_id AND f.status = 'verified')
    ),
    'tracking', jsonb_build_object(
      'state', v_c.tracking_state,
      'purchase', CASE WHEN v_c.purchase_status IS NULL THEN NULL ELSE jsonb_build_object(
        'status', v_c.purchase_status,
        'product_id', v_c.purchase_product_id,
        'sandbox', v_c.purchase_sandbox,
        'purchased_at', v_c.purchase_purchased_at,
        'expires_at', v_c.purchase_expires_at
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
-- 6. Give and end free tracker access
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.platform_grant_tracking(
  p_user_id uuid,
  p_until timestamptz,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_email text;
  v_before timestamptz;
  v_had boolean;
BEGIN
  PERFORM public.require_platform_admin();

  IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'A reason of 3 to 500 characters is required' USING ERRCODE = '22023';
  END IF;
  IF p_until IS NOT NULL AND (p_until <= now() OR p_until > now() + interval '5 years') THEN
    RAISE EXCEPTION 'The end date must be in the future and within 5 years (leave it empty for no end date)'
      USING ERRCODE = '22023';
  END IF;

  -- Not found / the caller / a platform admin.
  v_email := public.platform_assert_manageable_user(p_user_id);

  IF EXISTS (SELECT 1 FROM public.memberships AS m WHERE m.user_id = p_user_id) THEN
    RAISE EXCEPTION 'This account belongs to a business: its personal tracker comes with the business''s plan'
      USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.app_entitlements AS e
             WHERE e.user_id = p_user_id AND e.entitlement = 'tracking' AND e.status = 'active'
               AND (e.expires_at IS NULL OR e.expires_at > now())) THEN
    RAISE EXCEPTION 'This customer pays for the personal tracker through the App Store. Only they can cancel it, in their Apple ID settings.'
      USING ERRCODE = '55000';
  END IF;

  SELECT g.until INTO v_before FROM public.platform_tracking_grants AS g WHERE g.user_id = p_user_id FOR UPDATE;
  v_had := FOUND;

  INSERT INTO public.platform_tracking_grants AS g (user_id, until)
  VALUES (p_user_id, p_until)
  ON CONFLICT (user_id) DO UPDATE SET until = EXCLUDED.until, updated_at = now();

  PERFORM public.platform_write_audit(
    'grant_tracking', NULL, NULL,
    jsonb_build_object(
      'reason', v_reason,
      'user_id', p_user_id,
      'email', v_email,
      'until', p_until,
      'had_free_access', v_had,
      'before_until', CASE WHEN v_had THEN v_before END
    )
  );

  RETURN jsonb_build_object('user_id', p_user_id, 'until', p_until);
END;
$$;

REVOKE ALL ON FUNCTION public.platform_grant_tracking(uuid, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_grant_tracking(uuid, timestamptz, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.platform_revoke_tracking(p_user_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_email text;
  v_until timestamptz;
BEGIN
  PERFORM public.require_platform_admin();

  IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'A reason of 3 to 500 characters is required' USING ERRCODE = '22023';
  END IF;

  v_email := public.platform_assert_manageable_user(p_user_id);

  DELETE FROM public.platform_tracking_grants AS g WHERE g.user_id = p_user_id RETURNING g.until INTO v_until;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This customer has no free tracker access to end' USING ERRCODE = '55000';
  END IF;

  PERFORM public.platform_write_audit(
    'revoke_tracking', NULL, NULL,
    jsonb_build_object('reason', v_reason, 'user_id', p_user_id, 'email', v_email, 'until', v_until)
  );

  RETURN jsonb_build_object('user_id', p_user_id, 'revoked', true);
END;
$$;

REVOKE ALL ON FUNCTION public.platform_revoke_tracking(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_revoke_tracking(uuid, text) TO authenticated;

COMMIT;
