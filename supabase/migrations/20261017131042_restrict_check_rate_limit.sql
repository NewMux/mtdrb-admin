-- Applied to the live database on 17 October 2026 (version 20261017131042) but
-- never committed; recovered from supabase_migrations.schema_migrations so the
-- repository builds the same database as live.

REVOKE ALL ON FUNCTION public.check_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, integer, integer) TO service_role;
