-- Platform owner: invite a personal trainer (owner console → Businesses → Invite a trainer).
-- ============================================================================
-- The trainer twin of platform_provision_gym (20261021170000). The
-- platform-invite-gym Edge Function sends the Supabase Auth invitation (which
-- creates the unconfirmed account), then calls this RPC with the CALLER'S OWN
-- JWT, so the authorisation, the "pending invitation" rule and the audit rows
-- stay here in Postgres, like every other platform_* RPC.
--
-- What it does, atomically (any failure rolls the whole thing back, and the
-- Edge Function then deletes the invited account again):
--   1. checks the account is a PENDING INVITATION: invited, never signed in,
--      belongs to no business, is not the caller and not a platform admin, so
--      it can never be pointed at someone's existing account;
--   2. creates the trainer's business the way create_trainer_workspace() does
--      when a trainer signs up (kind 'trainer', its settings with the country's
--      currency and time zone, and a trainers row for the trainer themself),
--      in one of the six Gulf countries the sign-up offers;
--   3. gives free access through platform_grant_access() (which writes its own
--      'grant_access' audit row), then writes a 'create_trainer' row.

BEGIN;

ALTER TABLE public.platform_audit_log DROP CONSTRAINT IF EXISTS platform_audit_log_action_check;
ALTER TABLE public.platform_audit_log ADD CONSTRAINT platform_audit_log_action_check
  CHECK (action IN (
    'grant_access', 'revoke_access', 'note',
    'suspend_gym', 'unsuspend_gym', 'delete_gym',
    'ban_user', 'unban_user', 'reset_mfa', 'change_role', 'delete_user',
    'create_gym',
    'self_delete_gym', 'self_delete_user',
    'create_trainer'
  ));

CREATE OR REPLACE FUNCTION public.platform_provision_trainer(
  p_user_id uuid,
  p_name text,
  p_country text,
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
  v_name text := btrim(COALESCE(p_name, ''));
  v_country text := upper(btrim(COALESCE(p_country, '')));
  v_currency text;
  v_timezone text;
  v_first text;
  v_last text;
  v_email text;
  v_tenant uuid;
BEGIN
  PERFORM public.require_platform_admin();

  IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'A reason of 3 to 500 characters is required' USING ERRCODE = '22023';
  END IF;
  IF length(v_name) < 1 OR length(v_name) > 120 THEN
    RAISE EXCEPTION 'A name of 1 to 120 characters is required' USING ERRCODE = '22023';
  END IF;

  -- The six Gulf countries a trainer can sign up in, with their currency and
  -- time zone (TRAINER_COUNTRIES and src/config/regions.ts on the web; the app
  -- offers the same six).
  SELECT c.currency, c.timezone INTO v_currency, v_timezone
  FROM (VALUES
    ('BH', 'BHD', 'Asia/Bahrain'),
    ('KW', 'KWD', 'Asia/Kuwait'),
    ('OM', 'OMR', 'Asia/Muscat'),
    ('QA', 'QAR', 'Asia/Qatar'),
    ('SA', 'SAR', 'Asia/Riyadh'),
    ('AE', 'AED', 'Asia/Dubai')
  ) AS c(code, currency, timezone)
  WHERE c.code = v_country;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Choose Bahrain, Kuwait, Oman, Qatar, Saudi Arabia or the United Arab Emirates'
      USING ERRCODE = '22023';
  END IF;

  -- Not found / the caller / a platform admin.
  v_email := public.platform_assert_manageable_user(p_user_id);

  IF NOT EXISTS (
    SELECT 1 FROM auth.users AS u
    WHERE u.id = p_user_id AND u.invited_at IS NOT NULL AND u.last_sign_in_at IS NULL
  ) THEN
    RAISE EXCEPTION 'This account is not a pending invitation' USING ERRCODE = '55000';
  END IF;

  IF EXISTS (SELECT 1 FROM public.memberships AS m WHERE m.user_id = p_user_id) THEN
    RAISE EXCEPTION 'This user already belongs to a business' USING ERRCODE = '55000';
  END IF;

  v_first := split_part(v_name, ' ', 1);
  v_last := btrim(substr(v_name, length(v_first) + 1));

  INSERT INTO public.tenants (name, kind, has_trainers, has_classes, has_plans, metadata)
  VALUES (v_name, 'trainer', true, true, true, jsonb_build_object('created_from', 'owner_console'))
  RETURNING id INTO v_tenant;

  INSERT INTO public.memberships (user_id, tenant_id, role)
  VALUES (p_user_id, v_tenant, 'admin');

  INSERT INTO public.gym_settings (tenant_id, currency, vat_enabled, vat_rate, metadata)
  VALUES (
    v_tenant,
    v_currency,
    false,
    0,
    jsonb_build_object('general', jsonb_build_object(
      'gym_name', v_name,
      'country', v_country,
      'timezone', v_timezone
    ))
  )
  ON CONFLICT (tenant_id) DO NOTHING;

  INSERT INTO public.trainers (tenant_id, first_name, last_name, email, status, specialties, hourly_rate, metadata)
  VALUES (v_tenant, v_first, COALESCE(NULLIF(v_last, ''), ''), COALESCE(v_email, ''), 'active', '{}', 0,
          jsonb_build_object('user_id', p_user_id, 'is_owner', true));

  -- Validates the tier and end date, writes the subscription and its own audit row.
  PERFORM public.platform_grant_access(v_tenant, p_plan_tier, p_until, v_reason);

  PERFORM public.platform_write_audit(
    'create_trainer', v_tenant, v_name,
    jsonb_build_object(
      'reason', v_reason,
      'admin_email', v_email,
      'plan_tier', p_plan_tier,
      'until', p_until,
      'country', v_country
    )
  );

  RETURN jsonb_build_object('tenant_id', v_tenant, 'user_id', p_user_id, 'admin_email', v_email);
END;
$$;

REVOKE ALL ON FUNCTION public.platform_provision_trainer(uuid, text, text, text, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_provision_trainer(uuid, text, text, text, timestamptz, text) TO authenticated;

COMMIT;
