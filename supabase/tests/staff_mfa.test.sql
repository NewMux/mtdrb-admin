-- Tests for 20270108090000_staff_mfa.sql: two-step sign-in for staff.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/staff_mfa.test.sql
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

CREATE FUNCTION test.become_mfa(p_user uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM test.become(p_user);
  PERFORM set_config('request.jwt.claims', (current_setting('request.jwt.claims')::jsonb || '{"aal":"aal2"}')::text, true);
END;
$$;

-- Alpha: admin a1 (authenticator), admin a2 (none), employee a3. Bravo: admin b1, rule off.
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000a2', 'admin2@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000a3', 'desk@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000b1', 'admin@bravo.dev'),
  ('00000000-0000-0000-0000-0000000000c1', 'customer@mail.dev');
INSERT INTO auth.mfa_factors (user_id, friendly_name, factor_type, status) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'phone', 'totp', 'verified'),
  ('00000000-0000-0000-0000-0000000000a2', 'phone', 'totp', 'unverified');
INSERT INTO public.tenants (id, name) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Gym'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'Bravo Gym');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000a2', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000a3', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  ('00000000-0000-0000-0000-0000000000b1', 'aaaaaaaa-0000-0000-0000-000000000002', 'admin');
-- The old switch, which was saved and never enforced.
INSERT INTO public.gym_settings (tenant_id, currency, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'BHD', '{"security":{"two_factor_auth":true}}'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'BHD', '{}');

-- 1. Off for everyone to begin with, the old preference included
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok((public.my_staff_access() ->> 'mfa_required') = 'false', 'the old saved preference locks nobody out');
SELECT test.ok(public.has_tenant_role('aaaaaaaa-0000-0000-0000-000000000001', 'admin'), 'an admin is an admin');

-- 2. Turning it on takes an admin who has passed the second step
SELECT test.expect_err('SELECT public.staff_mfa_set(true)', '42501', 'two-step', 'not with a password alone');
SELECT test.expect_err($q$UPDATE public.gym_settings SET require_staff_mfa = true$q$, '42501', 'two-step', 'nor by writing the table');
SELECT test.become_mfa('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_err('SELECT public.staff_mfa_set(true)', '42501', 'two-step', 'nor when the authenticator was never confirmed');
SELECT test.become_mfa('00000000-0000-0000-0000-0000000000a3');
SELECT test.expect_err('SELECT public.staff_mfa_set(true)', '42501', 'Only an admin', 'nor by an employee');
SELECT test.become_mfa('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err('SELECT public.staff_mfa_set(true)', '42501', 'Only an admin', 'nor by a customer');
SELECT test.become_anon();
SELECT test.expect_err('SELECT public.staff_mfa_set(true)', '42501', NULL, 'nor signed out');
SELECT test.become_mfa('00000000-0000-0000-0000-0000000000a1');
SELECT test.expect_err('SELECT public.staff_mfa_set(NULL)', '22023', 'on or off', 'a missing answer is refused');
SELECT test.ok(public.staff_mfa_set(true), 'an admin with an authenticator turns it on');

-- 3. What it does
SELECT test.ok((public.my_staff_access() ->> 'mfa_required') = 'false', 'their own session is fine');
SELECT test.ok(public.has_tenant_role('aaaaaaaa-0000-0000-0000-000000000001', 'admin'), 'and still an admin''s');
WITH done AS (UPDATE public.gym_settings SET vat_rate = 7 RETURNING 1)
SELECT test.ok((SELECT count(*) = 1 FROM done), 'settings save');

SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok((public.my_staff_access() ->> 'mfa_required') = 'true', 'the same person with a password only is asked for a code');
SELECT test.ok(NOT public.has_tenant_role('aaaaaaaa-0000-0000-0000-000000000001', 'admin'), 'and has no admin access');
SELECT test.ok(public.has_tenant_role('aaaaaaaa-0000-0000-0000-000000000001', 'employee'), 'only an employee''s');
WITH done AS (UPDATE public.gym_settings SET vat_rate = 9 RETURNING 1)
SELECT test.ok((SELECT count(*) = 0 FROM done), 'settings do not save');
SELECT test.expect_err($q$SELECT public.staff_role_save(NULL, 'Night desk', 'employee', '{}')$q$, '42501', NULL, 'the team is closed');
SELECT test.expect_err('SELECT public.staff_mfa_set(false)', '42501', 'Only an admin', 'and it cannot be turned off');

SELECT test.become('00000000-0000-0000-0000-0000000000a3');
SELECT test.ok((public.my_staff_access() ->> 'mfa_required') = 'true', 'an employee is asked too');
SELECT test.ok(public.has_tenant_role('aaaaaaaa-0000-0000-0000-000000000001', 'employee'), 'their work is not blocked in the app');

SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok((public.my_staff_access() ->> 'mfa_required') = 'false'
               AND public.has_tenant_role('aaaaaaaa-0000-0000-0000-000000000002', 'admin'), 'another gym is not affected');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(public.my_staff_access() IS NULL, 'nor is a customer');

-- 4. A reset authenticator: the old token's claim is not enough
RESET ROLE;
DELETE FROM auth.mfa_factors WHERE user_id = '00000000-0000-0000-0000-0000000000a1';
SELECT test.become_mfa('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok(NOT public.has_tenant_role('aaaaaaaa-0000-0000-0000-000000000001', 'admin'), 'a session from before the reset is refused');
RESET ROLE;
INSERT INTO auth.mfa_factors (user_id, friendly_name, factor_type, status) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'new phone', 'totp', 'verified');

-- 5. Off again
SELECT test.become_mfa('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok(NOT public.staff_mfa_set(false), 'turned off');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok(public.has_tenant_role('aaaaaaaa-0000-0000-0000-000000000001', 'admin'), 'everyone is back to a password');
SELECT test.expect_err('SELECT public.tenant_mfa_ok(NULL)', '42501', NULL, 'the helpers are not for the browser');
SELECT test.expect_err('SELECT public.session_has_mfa()', '42501', NULL, 'neither of them');
RESET ROLE;

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
