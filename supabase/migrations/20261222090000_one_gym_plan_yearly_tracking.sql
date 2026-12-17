-- MTDRB Go pricing, second version (decided 17 December 2026).
--
--   * Gyms: one plan with everything, 24.99 a month in the App Store, with no
--     charge per location. A gym's App Store subscription (payment_provider =
--     'apple') therefore has no location limit: tenant_location_limit() returns
--     NULL for it, as it already did for manual grants and enterprise gyms.
--     apple-subscription-sync writes such a row as plan_tier 'pro' with
--     extra_locations 0, so analytics are included too. Legacy Paddle
--     subscriptions keep the terms they were sold on (one included location plus
--     the extra locations Paddle bills), and a new gym that has not subscribed
--     still has its one location until it does.
--   * Customers: personal tracking becomes a yearly auto-renewing subscription
--     (19.99 a year) instead of a one-time unlock. app_entitlements gains
--     expires_at, the end of the paid year (or of Apple's billing grace period),
--     and the unlock counts only until then. apple-subscription-sync still
--     rewrites the row on every renewal, cancellation, expiry and refund; the
--     date means a lapsed year locks new entries even if a webhook never
--     arrives. A NULL expires_at is a purchase that does not expire (the old
--     one-time unlock, bought only in the sandbox before this change).
--     Reading, correcting and deleting one's own entries stays free, as before.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. No location limit for an App Store plan
-- ---------------------------------------------------------------------------
-- Same body as 20261023090000_new_gyms_need_a_subscription.sql, plus 'apple'
-- in the no-limit branch.
CREATE OR REPLACE FUNCTION public.tenant_location_limit(p_tenant_id uuid)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_sub public.platform_subscriptions;
BEGIN
  SELECT * INTO v_sub
  FROM public.platform_subscriptions
  WHERE tenant_id = p_tenant_id;

  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.legacy_unbilled_tenants WHERE tenant_id = p_tenant_id)
       OR NOT EXISTS (SELECT 1 FROM public.tenants WHERE id = p_tenant_id) THEN
      RETURN NULL; -- legacy gym not tracked by billing (or no such gym): no limit
    END IF;
    RETURN 1; -- new gym that has not subscribed: the one included location
  END IF;

  -- The App Store plan includes every location; manual grants and enterprise
  -- or demo gyms were never limited.
  IF v_sub.payment_provider IN ('apple', 'manual') OR v_sub.plan_tier IN ('enterprise', 'demo') THEN
    RETURN NULL;
  END IF;

  RETURN 1 + v_sub.extra_locations;
END;
$$;

REVOKE ALL ON FUNCTION public.tenant_location_limit(uuid) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Personal tracking runs to the end of the paid year
-- ---------------------------------------------------------------------------
ALTER TABLE public.app_entitlements
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

COMMENT ON COLUMN public.app_entitlements.expires_at IS
  'End of the paid period (or of Apple''s billing grace period) for a subscription; NULL for a purchase that does not expire. Written only by apple-subscription-sync.';
COMMENT ON TABLE public.app_entitlements IS
  'App Store purchases a person holds (the yearly personal-tracking subscription). Written only by apple-subscription-sync with the service role.';

-- Same as 20261218090000_tracking_unlock_and_checkins.sql, plus the expiry.
-- 'purchase' (an active tracking subscription), 'business' (staff of a business
-- with an active plan) or NULL (locked).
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
  END;
$$;

REVOKE ALL ON FUNCTION public.fitness_tracking_via(uuid) FROM PUBLIC, anon, authenticated;

-- The message people (and the AI connector) see when the tracker is locked.
CREATE OR REPLACE FUNCTION public.fitness_tracking_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.user_id IS NOT NULL AND public.fitness_tracking_via(NEW.user_id) IS NULL THEN
    RAISE EXCEPTION 'Logging your own workouts and food is part of MTDRB Go''s personal tracker subscription'
      USING ERRCODE = '42501', HINT = 'tracking_locked';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fitness_tracking_gate() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. App Store gym rows written before this change (TestFlight / sandbox only:
--    the app was not on sale yet) become the one plan with everything, as the
--    next sync would write them. The billing guard on platform_subscriptions
--    lets only the service role write, so act as it for this one statement.
-- ---------------------------------------------------------------------------
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.platform_subscriptions
SET plan_tier = 'pro', extra_locations = 0
WHERE payment_provider = 'apple' AND (plan_tier <> 'pro' OR extra_locations <> 0);
SELECT set_config('request.jwt.claims', '', true);

COMMIT;
