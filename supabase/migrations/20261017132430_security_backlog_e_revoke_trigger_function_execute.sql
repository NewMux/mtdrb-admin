-- Applied to the live database on 17 October 2026 (version 20261017132430) but
-- never committed; recovered from supabase_migrations.schema_migrations so the
-- repository builds the same database as live.

DO $$
DECLARE
  v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public.update_updated_at_column()',
    'public.update_tasks_updated_at()',
    'public.update_notifications_updated_at()',
    'public.update_platform_subscriptions_updated_at()',
    'public.update_pos_updated_at()'
  ] LOOP
    IF to_regprocedure(v_fn) IS NOT NULL THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_fn);
    END IF;
  END LOOP;
END;
$$;
