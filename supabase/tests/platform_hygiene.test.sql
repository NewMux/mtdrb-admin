-- Tests for 20270105090000_rate_limit_retention.sql, 20270106090000_alert_job_address.sql
-- and 20270107090000_one_time_zone_fallback.sql: what the database keeps, calls and assumes
-- about time.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/platform_hygiene.test.sql
-- Everything runs in one transaction that is rolled back.

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO PUBLIC;
CREATE TABLE test.counter (n integer NOT NULL);
INSERT INTO test.counter VALUES (0);
GRANT ALL ON test.counter TO PUBLIC;
CREATE TABLE test.vars (k text PRIMARY KEY, v text);
GRANT ALL ON test.vars TO PUBLIC;

CREATE FUNCTION test.ok(p_cond boolean, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'TEST FAILED: %', p_label; END IF;
  UPDATE test.counter SET n = n + 1;
END;
$$;

CREATE FUNCTION test.expect_err(p_sql text, p_state text, p_msg text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION 'TEST FAILED: % (expected error %, got none)', p_label, p_state;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'TEST FAILED:%' THEN RAISE; END IF;
  IF SQLSTATE <> p_state OR (p_msg IS NOT NULL AND position(p_msg IN SQLERRM) = 0) THEN
    RAISE EXCEPTION 'TEST FAILED: % (expected % "%", got % "%")', p_label, p_state, p_msg, SQLSTATE, SQLERRM;
  END IF;
  UPDATE test.counter SET n = n + 1;
END;
$$;

CREATE FUNCTION test.become(p_user uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'role', 'authenticated', 'aal', 'aal1',
    'email', (SELECT email FROM auth.users WHERE id = p_user)
  )::text, true);
  SET LOCAL ROLE authenticated;
END;
$$;

CREATE FUNCTION test.become_anon() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
END;
$$;

-- Billing rows are written by the service role only (paddle-webhook / console).
CREATE FUNCTION test.as_service() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
END;
$$;

CREATE FUNCTION test.set(p_k text, p_v text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO test.vars VALUES (p_k, p_v) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v
$$;
CREATE FUNCTION test.get(p_k text) RETURNS text LANGUAGE sql AS $$ SELECT v FROM test.vars WHERE k = p_k $$;

-- --------------------------------------------------------------------------
-- 1. Rate-limit counters do not pile up
-- --------------------------------------------------------------------------
DO $$
BEGIN
  PERFORM public.get_lockout_threshold('someone' || n || '@mail.dev') FROM generate_series(1, 300) AS n;
END
$$;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.rate_limits WHERE key LIKE '%@%'), 'no email address is kept');
SELECT test.ok((SELECT count(*) > 0 AND bool_and(key ~ '^lockout_threshold:[0-9a-f]{4}$') FROM public.rate_limits),
               'the sign-in lookup counts in at most 65,536 rows');

SELECT test.become_anon();
SELECT public.get_lockout_threshold('busy@mail.dev') FROM generate_series(1, 25);
RESET ROLE;
SELECT test.ok((SELECT count >= 20 FROM public.rate_limits WHERE key = 'lockout_threshold:' || substr(md5('busy@mail.dev'), 1, 4)),
               'and still limits each address');

DELETE FROM public.rate_limits;
INSERT INTO public.rate_limits (key, window_start, count) VALUES
  ('old', now() - interval '3 days', 4),
  ('a-day-long-window', now() - interval '23 hours', 4),
  ('current', now(), 1);
SELECT test.ok(public.prune_rate_limits() = 1, 'one old counter goes');
SELECT test.ok((SELECT array_agg(key ORDER BY key) = ARRAY['a-day-long-window', 'current'] FROM public.rate_limits),
               'a counter still in force stays');
SELECT test.become_anon();
SELECT test.expect_err('SELECT public.prune_rate_limits()', '42501', NULL, 'the browser cannot clear its own limits');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT test.expect_err('SELECT public.prune_rate_limits()', '42501', NULL, 'nor can someone signed in');
RESET ROLE;

-- --------------------------------------------------------------------------
-- 2. The alert job calls this project's own address, or nothing
-- --------------------------------------------------------------------------
-- Stand-ins for Vault and pg_net, which plain Postgres does not have.
CREATE SCHEMA vault;
CREATE TABLE vault.decrypted_secrets (name text PRIMARY KEY, decrypted_secret text);
CREATE SCHEMA net;
CREATE TABLE net.calls (url text, headers jsonb, body jsonb);
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}',
                              timeout_milliseconds integer DEFAULT 5000)
RETURNS bigint LANGUAGE sql AS $$ INSERT INTO net.calls VALUES ($1, $4, $2); SELECT 1::bigint $$;

SELECT test.ok(NOT public.platform_call_alert_job(), 'with no address set the job does nothing');
INSERT INTO vault.decrypted_secrets VALUES ('platform_alerts_url', 'not a web address');
SELECT test.ok(NOT public.platform_call_alert_job(), 'nor with something that is not an address');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM net.calls), 'no request was made');
UPDATE vault.decrypted_secrets SET decrypted_secret = 'https://staging.test/functions/v1/platform-alerts';
INSERT INTO vault.decrypted_secrets VALUES ('platform_alerts_cron_secret', 'sesame');
SELECT test.ok(public.platform_call_alert_job(), 'with an address it calls');
SELECT test.ok((SELECT count(*) = 1 AND bool_and(url = 'https://staging.test/functions/v1/platform-alerts'
                                                 AND headers ->> 'x-cron-secret' = 'sesame') FROM net.calls),
               'that address, with the shared secret');
SELECT test.ok(NOT has_function_privilege(r, 'public.platform_call_alert_job()', 'EXECUTE'), r || ' cannot run the job')
FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r;
-- The last definition of the job is the one that runs: no address in it.
SELECT test.ok(NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prosrc ~ 'https?://[a-z0-9]+\.supabase\.co'),
               'no function names a Supabase project');

-- --------------------------------------------------------------------------
-- 3. One time zone for a business that has none saved
-- --------------------------------------------------------------------------
INSERT INTO public.tenants (id, name) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'No zone'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'Made-up zone'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'Dubai'),
  ('aaaaaaaa-0000-0000-0000-000000000004', 'No settings'),
  ('aaaaaaaa-0000-0000-0000-000000000005', 'UTC on purpose');
INSERT INTO public.gym_settings (tenant_id, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '{}'),
  ('aaaaaaaa-0000-0000-0000-000000000002', '{"general":{"timezone":"Mars/Olympus"}}'),
  ('aaaaaaaa-0000-0000-0000-000000000003', '{"general":{"timezone":"Asia/Dubai"}}'),
  ('aaaaaaaa-0000-0000-0000-000000000005', '{"general":{"timezone":"UTC"}}');

-- 22:30 UTC is already tomorrow in the Gulf.
SELECT test.ok(public.attendance_local_date(t.id, '2026-03-10 22:30+00') = CASE t.name WHEN 'UTC on purpose' THEN DATE '2026-03-10' ELSE DATE '2026-03-11' END,
               t.name || ': booking and check-in use the right day')
FROM public.tenants AS t;
SELECT test.ok(public.attendance_local_date(t.id, now()) = public.member_goals_today(t.id), t.name || ': bookings and goals agree on today')
FROM public.tenants AS t;
SELECT test.ok(public.attendance_local_date('aaaaaaaa-0000-0000-0000-000000000003', '2026-03-10 20:30+00') = DATE '2026-03-11',
               'a saved zone is used');

-- The row estimates decide whether Postgres folds a CTE used once into the join, so ask
-- the source: both functions keep their zone worked out once.
SELECT test.ok((SELECT prosrc ~ 'zones AS MATERIALIZED' FROM pg_proc WHERE proname = 'fitness_workout_days'), 'fitness_workout_days checks a zone once');
SELECT test.ok((SELECT prosrc ~ 'zone AS MATERIALIZED' FROM pg_proc WHERE proname = 'member_goals_session_days'), 'member_goals_session_days too');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
