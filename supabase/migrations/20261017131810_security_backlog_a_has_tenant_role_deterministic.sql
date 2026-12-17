-- Applied to the live database on 17 October 2026 (version 20261017131810) but
-- never committed; recovered from supabase_migrations.schema_migrations so the
-- repository builds the same database as live.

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

  RETURN COALESCE(v_role_rank, 0) >= v_required_rank;
END;
$$;

REVOKE ALL ON FUNCTION public.has_tenant_role(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_tenant_role(uuid, text) TO authenticated;
