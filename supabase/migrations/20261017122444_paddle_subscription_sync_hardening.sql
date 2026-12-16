-- Applied to the live database on 17 October 2026 (version 20261017122444) but
-- never committed; recovered from supabase_migrations.schema_migrations so the
-- repository builds the same database as live. Later migrations replace its
-- is_tenant_entitled() and enforce_platform_subscription_self_service().

ALTER TABLE public.platform_subscriptions
  ALTER COLUMN amount TYPE NUMERIC(12, 3);

ALTER TABLE public.platform_subscriptions
  ADD COLUMN IF NOT EXISTS provider_event_at TIMESTAMPTZ;

COMMENT ON COLUMN public.platform_subscriptions.provider_event_at IS
  'occurred_at of the newest payment-provider webhook event applied to this row. Older or repeated events are ignored.';

COMMENT ON COLUMN public.platform_subscriptions.payment_provider IS
  'Which payment provider payment_reference belongs to: ''paddle'' for rows the Paddle webhook manages; anything else (e.g. ''manual'') is a grant made by hand.';

CREATE OR REPLACE FUNCTION public.record_paddle_subscription_event(
  p_tenant_id uuid,
  p_subscription_id text,
  p_occurred_at timestamptz,
  p_status text,
  p_paddle_status text,
  p_plan_tier text,
  p_amount numeric,
  p_currency text,
  p_current_period_end timestamptz,
  p_trial_end timestamptz,
  p_scheduled_change jsonb
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_existing public.platform_subscriptions%ROWTYPE;
  v_metadata jsonb;
BEGIN
  IF p_tenant_id IS NULL OR p_subscription_id IS NULL OR p_occurred_at IS NULL THEN
    RAISE EXCEPTION 'tenant, subscription id and occurred_at are required';
  END IF;

  SELECT * INTO v_existing
  FROM public.platform_subscriptions
  WHERE tenant_id = p_tenant_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.payment_provider = 'paddle'
       AND v_existing.payment_reference IS NOT NULL
       AND v_existing.payment_reference <> p_subscription_id THEN
      IF p_status NOT IN ('active', 'trialing') THEN
        RETURN 'ignored_other_subscription';
      END IF;
    ELSIF v_existing.provider_event_at IS NOT NULL
          AND p_occurred_at <= v_existing.provider_event_at THEN
      RETURN 'stale';
    END IF;

    v_metadata := COALESCE(v_existing.metadata, '{}'::jsonb);
  ELSE
    v_metadata := '{}'::jsonb;
  END IF;

  v_metadata := v_metadata || jsonb_build_object(
    'paddle_subscription_id', p_subscription_id,
    'paddle_status', p_paddle_status,
    'paddle_scheduled_change', p_scheduled_change
  );

  INSERT INTO public.platform_subscriptions AS s (
    tenant_id, status, plan_tier, amount, currency, trial_end,
    current_period_end, payment_provider, payment_reference,
    provider_event_at, metadata, updated_at
  )
  VALUES (
    p_tenant_id,
    p_status,
    COALESCE(p_plan_tier, 'starter'),
    COALESCE(p_amount, 0),
    COALESCE(p_currency, 'USD'),
    p_trial_end,
    p_current_period_end,
    'paddle',
    p_subscription_id,
    p_occurred_at,
    v_metadata,
    now()
  )
  ON CONFLICT (tenant_id) DO UPDATE SET
    status = EXCLUDED.status,
    plan_tier = COALESCE(p_plan_tier, s.plan_tier),
    amount = COALESCE(p_amount, s.amount),
    currency = COALESCE(p_currency, s.currency),
    trial_end = EXCLUDED.trial_end,
    current_period_end = EXCLUDED.current_period_end,
    payment_provider = 'paddle',
    payment_reference = EXCLUDED.payment_reference,
    provider_event_at = EXCLUDED.provider_event_at,
    metadata = EXCLUDED.metadata,
    updated_at = now();

  RETURN 'applied';
END;
$$;

REVOKE ALL ON FUNCTION public.record_paddle_subscription_event(
  uuid, text, timestamptz, text, text, text, numeric, text, timestamptz, timestamptz, jsonb
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_paddle_subscription_event(
  uuid, text, timestamptz, text, text, text, numeric, text, timestamptz, timestamptz, jsonb
) TO service_role;

CREATE OR REPLACE FUNCTION public.is_tenant_entitled(p_tenant_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
STABLE
AS $$
DECLARE
  v_status text;
  v_trial_end timestamptz;
  v_current_period_end timestamptz;
  v_payment_provider text;
BEGIN
  SELECT status, trial_end, current_period_end, payment_provider
    INTO v_status, v_trial_end, v_current_period_end, v_payment_provider
  FROM public.platform_subscriptions
  WHERE tenant_id = p_tenant_id;

  IF NOT FOUND THEN
    RETURN true;
  END IF;

  IF v_status = 'active' THEN
    IF v_current_period_end IS NULL THEN
      RETURN v_payment_provider IS DISTINCT FROM 'paddle';
    END IF;
    RETURN v_current_period_end + interval '2 days' > now();
  END IF;

  IF v_status = 'trialing' THEN
    RETURN v_trial_end IS NOT NULL AND v_trial_end > now();
  END IF;

  IF v_status = 'cancelled' THEN
    RETURN v_current_period_end IS NOT NULL AND v_current_period_end > now();
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.is_tenant_entitled(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_tenant_entitled(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.enforce_platform_subscription_self_service()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.role() = 'service_role' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RAISE EXCEPTION 'Self-service subscription creation is not available. Please complete checkout.';
  END IF;

  RAISE EXCEPTION 'Subscription changes must go through billing.';
END;
$$;
