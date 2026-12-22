-- Tests for 20270104090000_team_directory.sql: a business's staff see each other's names, and
-- nobody else does. Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/team_directory.test.sql
-- Everything runs in one transaction that is rolled back.

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO PUBLIC;
CREATE TABLE test.counter (n integer NOT NULL);
INSERT INTO test.counter VALUES (0);
GRANT ALL ON test.counter TO PUBLIC;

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

-- Alpha Gym: a1 admin (name), a2 front desk (full_name), a3 coach (no name), a4 on a custom
-- role that may do nothing. Bravo Gym: b1 admin. c1 is a customer.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev', '{"name": " Noor "}'),
  ('00000000-0000-0000-0000-0000000000a2', 'desk@alpha.dev', '{"full_name": "Ali Hasan"}'),
  ('00000000-0000-0000-0000-0000000000a3', 'coach@alpha.dev', '{"name": "  "}'),
  ('00000000-0000-0000-0000-0000000000a4', 'till@alpha.dev', NULL),
  ('00000000-0000-0000-0000-0000000000b1', 'admin@bravo.dev', '{"name": "Bravo"}'),
  ('00000000-0000-0000-0000-0000000000c1', 'c1@mail.dev', '{"name": "Customer"}');
INSERT INTO public.tenants (id, name) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Gym'), ('bbbbbbbb-0000-0000-0000-000000000001', 'Bravo Gym');
INSERT INTO public.tenant_roles (id, tenant_id, name, base_role, permissions) VALUES
  ('aa000000-0000-4000-8000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Nothing', 'employee', ARRAY[]::text[]);
INSERT INTO public.memberships (user_id, tenant_id, role, custom_role_id) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin', NULL),
  ('00000000-0000-0000-0000-0000000000a2', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee', NULL),
  ('00000000-0000-0000-0000-0000000000a3', 'aaaaaaaa-0000-0000-0000-000000000001', 'trainer', NULL),
  ('00000000-0000-0000-0000-0000000000a4', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee', 'aa000000-0000-4000-8000-000000000001'),
  ('00000000-0000-0000-0000-0000000000b1', 'bbbbbbbb-0000-0000-0000-000000000001', 'admin', NULL);

SELECT test.become('00000000-0000-0000-0000-0000000000a3');
SELECT test.ok((SELECT string_agg(p ->> 'name', ',' ORDER BY n) FROM jsonb_array_elements(public.team_directory()) WITH ORDINALITY AS e(p, n)) = 'Ali Hasan,coach,Noor,till',
  'a coach sees their own team by name, in order');
SELECT test.ok(public.team_directory()::text NOT LIKE '%@%', 'and nobody''s email address');
SELECT test.ok(public.team_directory() -> 0 = '{"name": "Ali Hasan", "role": "employee", "user_id": "00000000-0000-0000-0000-0000000000a2"}'::jsonb, 'with the login a task is given to');
INSERT INTO public.tasks (tenant_id, title, assigned_to) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Clean the mats', '00000000-0000-0000-0000-0000000000a2');
SELECT test.ok((SELECT count(*) FROM public.tasks WHERE assigned_to = '00000000-0000-0000-0000-0000000000a2') = 1, 'which a task then accepts');

SELECT test.become('00000000-0000-0000-0000-0000000000a4');
SELECT test.ok(jsonb_array_length(public.team_directory()) = 4, 'a custom role sees it too: every role can work with tasks');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok(jsonb_array_length(public.team_directory()) = 1 AND public.team_directory()::text NOT LIKE '%Noor%', 'another business sees only itself');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err('SELECT public.team_directory()', '42501', 'Only staff', 'a customer sees no team');
SELECT test.become_anon();
SELECT test.expect_err('SELECT public.team_directory()', '42501', NULL, 'nor does anyone signed out');
RESET ROLE;

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
