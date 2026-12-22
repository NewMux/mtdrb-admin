-- Two-step sign-in for a business's staff. Settings -> Security had a switch that was
-- saved and enforced nowhere.
--
-- gym_settings.require_staff_mfa turns it on. It is a new column and starts off for
-- everyone: the old metadata.security.two_factor_auth said "not yet enforced", so turning
-- it into a lock would shut out teams who were told it did nothing. A column, not a key in
-- metadata, because the dashboard saves metadata as a whole and a stale tab would undo it.
--
--   * The dashboard asks everyone on the team for a code before it opens
--     (my_staff_access() -> mfa_required).
--   * The database refuses the admin tier to a session without the second step:
--     has_tenant_role(<business>, 'admin') is false, and every admin-only policy and
--     staff_* / attendance_* function goes through it. Settings, the team and its roles,
--     membership plans, branches, the listing and devices all stay closed to someone who has
--     only an admin's password, whichever app they use. The admin still has what an
--     employee has.
--   * The switch itself is changed by an admin whose session has the second step, so
--     nobody can turn it on without a working authenticator, or off with a password alone.
--
-- A lost phone: the platform owner resets it (platform_reset_user_mfa).

BEGIN;

ALTER TABLE public.gym_settings ADD COLUMN IF NOT EXISTS require_staff_mfa boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.gym_settings.require_staff_mfa IS
  'Staff need an authenticator code: the dashboard asks everyone, and has_tenant_role(..., ''admin'') needs it. Changed by staff_mfa_set() only.';

-- Whether this session passed the second step. The factor is looked up as well as the
-- token's claim, so a token from before the authenticator was reset does not count.
CREATE OR REPLACE FUNCTION public.session_has_mfa()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT COALESCE((SELECT auth.jwt()) ->> 'aal', '') = 'aal2'
     AND EXISTS (SELECT 1 FROM auth.mfa_factors AS f
                 WHERE f.user_id = (SELECT auth.uid()) AND f.status = 'verified');
$$;

CREATE OR REPLACE FUNCTION public.tenant_mfa_ok(p_tenant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT NOT EXISTS (SELECT 1 FROM public.gym_settings AS gs
                     WHERE gs.tenant_id = p_tenant_id AND gs.require_staff_mfa)
      OR public.session_has_mfa();
$$;

-- Same as in 20261017131810, plus the last condition.
CREATE OR REPLACE FUNCTION public.has_tenant_role(
  p_tenant_id uuid,
  p_required_role text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_required_rank integer;
  v_role_rank integer;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR p_tenant_id IS NULL THEN
    RETURN false;
  END IF;

  v_required_rank := CASE p_required_role
    WHEN 'trainer' THEN 1
    WHEN 'employee' THEN 2
    WHEN 'admin' THEN 3
    ELSE 99
  END;

  SELECT max(
    CASE m.role
      WHEN 'trainer' THEN 1
      WHEN 'employee' THEN 2
      WHEN 'admin' THEN 3
      ELSE 0
    END
  )
  INTO v_role_rank
  FROM public.memberships AS m
  WHERE m.user_id = (SELECT auth.uid())
    AND m.tenant_id = p_tenant_id;

  IF COALESCE(v_role_rank, 0) < v_required_rank THEN
    RETURN false;
  END IF;
  RETURN p_required_role <> 'admin' OR public.tenant_mfa_ok(p_tenant_id);
END;
$$;

-- Same as in 20261026090000_custom_roles.sql, plus mfa_required: this business asks for
-- the second step and this session has not passed it.
CREATE OR REPLACE FUNCTION public.my_staff_access()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
  v_m public.memberships;
  v_role public.tenant_roles;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR v_tenant IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_m FROM public.memberships AS m
  WHERE m.user_id = (SELECT auth.uid()) AND m.tenant_id = v_tenant LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF v_m.custom_role_id IS NOT NULL THEN
    SELECT * INTO v_role FROM public.tenant_roles AS r WHERE r.id = v_m.custom_role_id;
  END IF;
  RETURN jsonb_build_object(
    'role', v_m.role,
    'custom_role_id', v_m.custom_role_id,
    'custom_role_name', v_role.name,
    'permissions', CASE WHEN v_m.custom_role_id IS NULL THEN NULL ELSE to_jsonb(COALESCE(v_role.permissions, '{}'::text[])) END,
    'mfa_required', NOT public.tenant_mfa_ok(v_tenant)
  );
END;
$$;

-- Turns the rule on or off. Both need an admin who has passed the second step.
CREATE OR REPLACE FUNCTION public.staff_mfa_set(p_required boolean)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'admin') THEN
    RAISE EXCEPTION 'Only an admin can change this' USING ERRCODE = '42501';
  END IF;
  IF p_required IS NULL THEN
    RAISE EXCEPTION 'Choose on or off' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.gym_settings (tenant_id, require_staff_mfa) VALUES (v_tenant, p_required)
  ON CONFLICT (tenant_id) DO UPDATE SET require_staff_mfa = EXCLUDED.require_staff_mfa;
  RETURN p_required;
END;
$$;

-- An admin may write gym_settings directly, so the rule that the switch needs the second
-- step is on the table too. The service role and the platform's own functions, which have
-- no signed-in person or act for the owner, never change it.
CREATE OR REPLACE FUNCTION public.gym_settings_mfa_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  IF NEW.require_staff_mfa IS DISTINCT FROM (CASE WHEN TG_OP = 'UPDATE' THEN OLD.require_staff_mfa ELSE false END)
     AND (SELECT auth.uid()) IS NOT NULL AND NOT public.session_has_mfa() THEN
    RAISE EXCEPTION 'Set up two-step sign-in for yourself first' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS gym_settings_mfa_guard ON public.gym_settings;
CREATE TRIGGER gym_settings_mfa_guard
  BEFORE INSERT OR UPDATE OF require_staff_mfa ON public.gym_settings
  FOR EACH ROW EXECUTE FUNCTION public.gym_settings_mfa_guard();

REVOKE ALL ON FUNCTION public.session_has_mfa() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tenant_mfa_ok(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.gym_settings_mfa_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.staff_mfa_set(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_mfa_set(boolean) TO authenticated;

COMMIT;
