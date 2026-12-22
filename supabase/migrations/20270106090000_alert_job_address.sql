-- The alert job (20261226090000_owner_console_dashboard.sql) posted to the production
-- project's platform-alerts function whatever database it ran in, so a Supabase branch,
-- a staging project or a self-hosted copy that applied the migrations called production
-- every 15 minutes.
--
-- The address is now a setting of the database the job runs in: the Vault secret
-- platform_alerts_url, next to platform_alerts_cron_secret (DEPLOYMENT.md, "Alerts").
-- Without it the job does nothing, and the console's Needs you page says the alert check
-- is not running.
--
-- The project where the job already works keeps working with nothing to do: when alert
-- checks have been recorded in this database, the address its job has been calling is
-- saved as the setting. A fresh database has recorded none, so it never takes over
-- production's address.

BEGIN;

CREATE OR REPLACE FUNCTION public.platform_call_alert_job()
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_url text;
BEGIN
  SELECT btrim(s.decrypted_secret) INTO v_url
  FROM vault.decrypted_secrets AS s WHERE s.name = 'platform_alerts_url';
  IF v_url IS NULL OR v_url !~ '^https?://[^[:space:]]+$' THEN
    RETURN false;
  END IF;
  PERFORM net.http_post(
    url := v_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', COALESCE((SELECT s.decrypted_secret FROM vault.decrypted_secrets AS s
                                 WHERE s.name = 'platform_alerts_cron_secret'), '')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  RETURN true;
END;
$$;

COMMENT ON FUNCTION public.platform_call_alert_job() IS
  'Calls this project''s platform-alerts function, at the address in the Vault secret platform_alerts_url. False when that is not set. Run by pg_cron only.';

-- Not for the browser, nor for the API's service role: only the database's owner runs it.
REVOKE ALL ON FUNCTION public.platform_call_alert_job() FROM PUBLIC, anon, authenticated, service_role;

DO $do$
DECLARE
  v_url text;
BEGIN
  IF (SELECT count(DISTINCT ae.name) FROM pg_available_extensions AS ae WHERE ae.name IN ('pg_cron', 'pg_net')) < 2 THEN
    RAISE NOTICE 'pg_cron or pg_net is not available here: the alert job was not set up';
    RETURN;
  END IF;
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  CREATE EXTENSION IF NOT EXISTS pg_net;

  -- The address of a job that has worked here (see the top).
  SELECT substring(j.command FROM $re$url\s*:=\s*'(https://[^']+)'$re$) INTO v_url
  FROM cron.job AS j WHERE j.jobname = 'platform-alerts' LIMIT 1;
  IF v_url IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.platform_health_checks)
     AND NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets AS s WHERE s.name = 'platform_alerts_url') THEN
    PERFORM vault.create_secret(v_url, 'platform_alerts_url', 'Where pg_cron calls the platform-alerts function');
  END IF;

  PERFORM cron.unschedule(j.jobid) FROM cron.job AS j WHERE j.jobname = 'platform-alerts';
  PERFORM cron.schedule('platform-alerts', '*/15 * * * *', 'select public.platform_call_alert_job()');
END
$do$;

COMMIT;
