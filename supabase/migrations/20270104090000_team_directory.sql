-- The people of a business by name, for its own staff: who a task can be given to, and who
-- it was given to. Tasks point at logins (tasks.assigned_to references auth.users) and any
-- staff member can hand one out, but only admins could read the team (tenant_staff(), with
-- email addresses, invites and sign-in times). The Tasks screen asked a "profiles" table
-- that has never existed instead, so it showed ids for names.
--
-- Names only: someone who never gave one goes by the part of their email before the @,
-- never the address itself. Every tier may call it, custom roles included: they can all
-- work with tasks.

BEGIN;

CREATE OR REPLACE FUNCTION public.team_directory()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'trainer') THEN
    RAISE EXCEPTION 'Only staff can see the team' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('user_id', p.user_id, 'name', p.name, 'role', p.role) ORDER BY lower(p.name), p.user_id)
    FROM (
      SELECT m.user_id, m.role,
             COALESCE(NULLIF(btrim(COALESCE(u.raw_user_meta_data ->> 'name', u.raw_user_meta_data ->> 'full_name', '')), ''),
                      split_part(u.email, '@', 1)) AS name
      FROM public.memberships AS m
      JOIN auth.users AS u ON u.id = m.user_id
      WHERE m.tenant_id = v_tenant
    ) AS p
  ), '[]'::jsonb);
END;
$$;

COMMENT ON FUNCTION public.team_directory() IS
  'The caller''s colleagues by name (no email addresses), for giving out tasks. Any staff tier.';

REVOKE ALL ON FUNCTION public.team_directory() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.team_directory() TO authenticated;

COMMIT;
