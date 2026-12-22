-- public.rate_limits kept one row per key for ever, and get_lockout_threshold(), which
-- anyone can call before signing in, made a new key out of whatever email it was given:
-- a script could grow the table without end, and every address typed into the sign-in
-- form stayed in it.
--
-- 1. The sign-in lookup counts by a short hash of the email: at most 65,536 rows
--    however many addresses are tried, and no address is stored. Two emails can share
--    a count. All that costs, for ten minutes, is the default answer (5 attempts), the
--    one an unknown email gets too, so the answer still never says whether an account
--    exists. Counting only emails that have an account would be smaller still, but the
--    time it takes would tell the two apart.
--
-- 2. prune_rate_limits() deletes counters whose window started over two days ago. The
--    longest window any caller uses is one day, so a counter still in force is never
--    removed. pg_cron runs it every hour where it is available.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_lockout_threshold(p_email text)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_email text := lower(COALESCE(p_email, ''));
BEGIN
  IF NOT public.check_rate_limit('lockout_threshold:' || substr(md5(v_email), 1, 4), 20, 600) THEN
    RETURN 5;
  END IF;

  RETURN COALESCE(
    (
      SELECT (gs.metadata -> 'security' ->> 'lockout_threshold')::integer
      FROM auth.users AS u
      JOIN public.memberships AS m ON m.user_id = u.id
      JOIN public.gym_settings AS gs ON gs.tenant_id = m.tenant_id
      WHERE lower(u.email) = v_email
      ORDER BY m.created_at ASC
      LIMIT 1
    ),
    5
  );
END;
$$;

-- The counters kept so far for that lookup hold addresses in full.
DELETE FROM public.rate_limits AS r WHERE r.key LIKE 'lockout\_threshold:%';

CREATE INDEX IF NOT EXISTS rate_limits_window_start_idx ON public.rate_limits (window_start);

CREATE OR REPLACE FUNCTION public.prune_rate_limits()
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_removed integer;
BEGIN
  DELETE FROM public.rate_limits AS r WHERE r.window_start < now() - interval '2 days';
  GET DIAGNOSTICS v_removed = ROW_COUNT;
  RETURN v_removed;
END;
$$;

COMMENT ON FUNCTION public.prune_rate_limits() IS
  'Deletes rate-limit counters over two days old (the longest window is one day). Run hourly by pg_cron.';

REVOKE ALL ON FUNCTION public.prune_rate_limits() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_rate_limits() TO service_role;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions AS ae WHERE ae.name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron is not available here: old rate-limit counters are not pruned on a schedule';
    RETURN;
  END IF;
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.unschedule(j.jobid) FROM cron.job AS j WHERE j.jobname = 'prune-rate-limits';
  PERFORM cron.schedule('prune-rate-limits', '23 * * * *', 'select public.prune_rate_limits()');
END
$do$;

COMMIT;
