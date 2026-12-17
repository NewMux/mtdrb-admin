-- The owner console's "grant access" refusal for a business that pays through the
-- App Store. Gyms now buy their plan in MTDRB Go too, so the message no longer says
-- "this trainer": it names whoever subscribed, the only person Apple lets cancel.
-- Nothing else in platform_grant_access changes (this is its 20261211090000 body),
-- and CREATE OR REPLACE keeps its grants: platform admins only, through
-- require_platform_admin(), never anon or authenticated directly.

BEGIN;

CREATE OR REPLACE FUNCTION public.platform_grant_access(
  p_tenant_id uuid,
  p_plan_tier text,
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
  v_name text;
  v_before public.platform_subscriptions;
  v_after public.platform_subscriptions;
  v_had_row boolean;
BEGIN
  PERFORM public.require_platform_admin();

  IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'A reason of 3 to 500 characters is required' USING ERRCODE = '22023';
  END IF;
  IF p_plan_tier IS NULL OR p_plan_tier NOT IN ('starter', 'pro', 'enterprise', 'demo') THEN
    RAISE EXCEPTION 'Unknown plan tier' USING ERRCODE = '22023';
  END IF;
  IF p_until IS NOT NULL AND (p_until <= now() OR p_until > now() + interval '5 years') THEN
    RAISE EXCEPTION 'The end date must be in the future and within 5 years (leave it empty for no expiry)'
      USING ERRCODE = '22023';
  END IF;

  SELECT t.name INTO v_name FROM public.tenants AS t WHERE t.id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tenant not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_before
  FROM public.platform_subscriptions AS ps
  WHERE ps.tenant_id = p_tenant_id
  FOR UPDATE;
  v_had_row := FOUND;

  IF v_had_row
     AND v_before.payment_provider IN ('paddle', 'apple')
     AND public.platform_access_state(true, v_before.status, v_before.payment_provider,
                                      v_before.trial_end, v_before.current_period_end, v_before.grace_until)
         IN ('paid', 'trialing', 'past_due') THEN
    RAISE EXCEPTION '%', CASE WHEN v_before.payment_provider = 'apple'
      THEN 'This business pays through the App Store. Only the person who subscribed can cancel it, in their Apple ID settings.'
      ELSE 'This gym is billed through Paddle. Change or cancel its subscription in Paddle instead.' END
      USING ERRCODE = '55000';
  END IF;

  PERFORM set_config('app.platform_admin_write', 'on', true);

  INSERT INTO public.platform_subscriptions AS ps (
    tenant_id, status, plan_tier, amount, trial_end, current_period_end,
    payment_provider, payment_reference
  )
  VALUES (p_tenant_id, 'active', p_plan_tier, 0, NULL, p_until, 'manual', NULL)
  ON CONFLICT (tenant_id) DO UPDATE SET
    status = 'active',
    plan_tier = EXCLUDED.plan_tier,
    amount = 0,
    trial_end = NULL,
    current_period_end = EXCLUDED.current_period_end,
    payment_provider = 'manual',
    payment_reference = NULL
  RETURNING ps.* INTO v_after;

  PERFORM set_config('app.platform_admin_write', 'off', true);

  PERFORM public.platform_write_audit(
    'grant_access', p_tenant_id, v_name,
    jsonb_build_object(
      'reason', v_reason,
      'before', CASE WHEN v_had_row THEN public.platform_subscription_snapshot(v_before) END,
      'after', public.platform_subscription_snapshot(v_after)
    )
  );

  RETURN jsonb_build_object(
    'tenant_id', p_tenant_id,
    'access_state', public.platform_access_state(true, v_after.status, v_after.payment_provider,
                                                 v_after.trial_end, v_after.current_period_end)
  );
END;
$$;

COMMIT;
