-- Tests for 20270117090000_platform_feature_use.sql: which parts of the product people use,
-- and which businesses with a plan have gone quiet.
-- Same setup as the other platform tests (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/platform_feature_use.test.sql
--
-- Who is who (the last characters of the ids):
--   users    a1 the owner, b1..b6 the admins of the businesses, c1 and c2 customers,
--            c3 a customer who did nothing.
--   tenants  01 a busy gym, 02 a gym nobody ever used, 03 a gym where only automatic
--            invoices and messages still go out, 04 a busy trainer, 05 a trainer bought in
--            the sandbox, 06 a gym whose plan ended, 07 a gym that joined yesterday.

\set ON_ERROR_STOP on
BEGIN;
SET LOCAL timezone = 'UTC';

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

CREATE FUNCTION test.become(p_user uuid, p_aal text, p_session uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'role', 'authenticated', 'aal', p_aal, 'session_id', p_session,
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

CREATE FUNCTION test.become_service() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  SET LOCAL ROLE service_role;
END;
$$;

CREATE FUNCTION test.owner() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM test.become('00000000-0000-0000-0000-0000000000a1', 'aal2', '11111111-1111-1111-1111-111111111111');
END;
$$;

CREATE TEMP TABLE res (k text PRIMARY KEY, j jsonb NOT NULL);
GRANT ALL ON res TO PUBLIC;
CREATE FUNCTION test.feature(p_run text, p_key text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT f FROM res, jsonb_array_elements(res.j -> 'features') AS f WHERE res.k = p_run AND f ->> 'key' = p_key
$$;
CREATE FUNCTION test.customers(p_run text, p_key text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT f FROM res, jsonb_array_elements(res.j -> 'customer_features') AS f WHERE res.k = p_run AND f ->> 'key' = p_key
$$;

-- --------------------------------------------------------------------------
-- Fixtures
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, created_at)
SELECT ('00000000-0000-0000-0000-0000000000' || x.n)::uuid, x.n || '@test.dev', now() - interval '100 days'
FROM unnest(ARRAY['a1', 'b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7', 'c1', 'c2', 'c3']) AS x (n);
INSERT INTO auth.sessions (id, user_id, aal, created_at) VALUES
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000a1', 'aal2', now());
INSERT INTO auth.mfa_factors (id, user_id, status, factor_type) VALUES
  (gen_random_uuid(), '00000000-0000-0000-0000-0000000000a1', 'verified', 'totp');
INSERT INTO public.platform_admins (user_id) VALUES ('00000000-0000-0000-0000-0000000000a1');

INSERT INTO public.tenants (id, name, kind, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Busy Gym',       'gym',     now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'Never Used',     'gym',     now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'Left Running',   'gym',     now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000004', 'Busy Coach',     'trainer', now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000005', 'Sandbox Coach',  'trainer', now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000006', 'Lapsed Gym',     'gym',     now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000007', 'Joined Now',     'gym',     now() - interval '1 day');
INSERT INTO public.memberships (user_id, tenant_id, role)
SELECT ('00000000-0000-0000-0000-0000000000b' || n)::uuid, ('aaaaaaaa-0000-0000-0000-00000000000' || n)::uuid, 'admin'
FROM generate_series(1, 7) AS n;

SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions
  (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end, metadata, created_at)
SELECT ('aaaaaaaa-0000-0000-0000-00000000000' || n)::uuid, CASE WHEN n = 6 THEN 'expired' ELSE 'active' END, 'pro', 24.99, 'USD', 'apple',
       'revenuecat:00000000-0000-0000-0000-0000000000b' || n, now() + CASE WHEN n = 6 THEN interval '-20 days' ELSE interval '20 days' END,
       jsonb_build_object('source', 'revenuecat', 'plan', CASE WHEN n IN (4, 5) THEN 'trainer_pro' ELSE 'gym' END,
                          'billing_period', 'month', 'sandbox', n = 5), now() - interval '90 days'
FROM generate_series(1, 7) AS n;
SELECT set_config('request.jwt.claims', '', true);

INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, user_id, created_at)
SELECT ('11111111-0000-0000-0000-00000000000' || n)::uuid, ('aaaaaaaa-0000-0000-0000-00000000000' || n)::uuid, 'Secret', 'Person', 'member' || n || '@test.dev',
       'basic', current_date - 80, CASE WHEN n = 1 THEN '00000000-0000-0000-0000-0000000000c1'::uuid END, now() - interval '80 days'
FROM unnest(ARRAY[1, 3, 4, 5, 6]) AS n;

-- The busy gym: 2 plans sold this week, one 60 days ago, a cancelled sale; a visit and a check-out.
INSERT INTO public.invoices (tenant_id, member_id, type, status, issue_date, due_date, amount, total, paid_amount, vat_total, currency, metadata, created_at)
SELECT 'aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'membership', x.status, current_date, current_date, 10, 10, 0, 0, 'BHD',
       jsonb_build_object('source', x.source), now() - x.ago
FROM (VALUES ('paid', 'membership_plan', interval '1 day'), ('paid', 'membership_plan', interval '2 days'), ('paid', 'membership_plan', interval '60 days'),
             ('cancelled', 'membership_plan', interval '1 day'), ('paid', 'manual', interval '1 day')) AS x (status, source, ago);
INSERT INTO public.attendance_events (tenant_id, member_id, external_event_id, occurred_at, direction, status) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'v1', now() - interval '1 day', 'check_in',  'accepted'),
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'v2', now() - interval '1 day', 'check_out', 'accepted'),
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'v3', now() - interval '1 day', 'check_in',  'rejected');
INSERT INTO public.leads (tenant_id, first_name, phone, source) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Asked', '+973 3300 0000', 'instagram');

-- Left running: only what MTDRB makes on its own in the last 14 days; somebody added a member 80 days ago.
INSERT INTO public.invoices (tenant_id, member_id, type, status, issue_date, due_date, amount, total, paid_amount, vat_total, currency, metadata, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000003', 'membership', 'pending', current_date, current_date, 10, 10, 0, 0, 'BHD',
   '{"source": "recurring"}', now() - interval '1 day');
INSERT INTO public.automation_deliveries (tenant_id, member_id, kind, period_key, channel, status, language, title, body, sent_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000003', 'renewal', 'k1', 'email', 'sent', 'en', 'T', 'B', now() - interval '1 day');

-- The coach logged a session for a client; the sandbox coach and the lapsed gym did things too.
INSERT INTO public.fitness_workouts (tenant_id, member_id, logged_by, performed_on, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000004', '11111111-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000b4', current_date, now() - interval '1 day'),
  ('aaaaaaaa-0000-0000-0000-000000000005', '11111111-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000b5', current_date, now() - interval '1 day');
INSERT INTO public.leads (tenant_id, first_name, phone, source) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000006', 'Asked', '+973 3300 0001', 'instagram');

-- Customers: c1 logs meals and water, c2 a workout 20 days ago; the coach's own workout is not a customer's.
INSERT INTO public.platform_tracking_grants (user_id, until) VALUES
  ('00000000-0000-0000-0000-0000000000c1', NULL), ('00000000-0000-0000-0000-0000000000c2', NULL);
INSERT INTO public.fitness_food (user_id, eaten_on, meal, name, calories, created_at) VALUES
  ('00000000-0000-0000-0000-0000000000c1', current_date, 'lunch', 'Secret rice', 300, now() - interval '1 day'),
  ('00000000-0000-0000-0000-0000000000c1', current_date, 'dinner', 'Secret soup', 200, now() - interval '1 day');
INSERT INTO public.fitness_water (user_id, day, ml) VALUES ('00000000-0000-0000-0000-0000000000c1', current_date, 500);
INSERT INTO public.fitness_workouts (user_id, logged_by, performed_on, created_at) VALUES
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000c2', current_date - 20, now() - interval '20 days'),
  ('00000000-0000-0000-0000-0000000000b4', '00000000-0000-0000-0000-0000000000b4', current_date, now());

-- --------------------------------------------------------------------------
-- 1. Who may read it
-- --------------------------------------------------------------------------
SELECT test.ok(NOT has_function_privilege('anon', 'public.platform_feature_use(integer)', 'EXECUTE'), 'anon has no access');
SELECT test.become('00000000-0000-0000-0000-0000000000b1', 'aal2', gen_random_uuid());
SELECT test.expect_err('SELECT public.platform_feature_use(30)', '42501', NULL, 'a gym''s admin is refused');
SELECT test.become('00000000-0000-0000-0000-0000000000a1', 'aal1', '11111111-1111-1111-1111-111111111111');
SELECT test.expect_err('SELECT public.platform_feature_use(30)', '42501', NULL, 'the owner without the second step is refused');
SELECT test.become('00000000-0000-0000-0000-0000000000a1', 'aal2', '11111111-1111-1111-1111-111111111111');
SELECT test.expect_err('SELECT public.platform_feature_use(31)', '22023', '7, 30, 90 or 365', '31 days is not a range');
SELECT test.expect_err('SELECT public.platform_feature_use(NULL)', '22023', '7, 30, 90 or 365', 'a range is needed');
INSERT INTO res VALUES ('7', public.platform_feature_use(7)), ('30', public.platform_feature_use(30)), ('90', public.platform_feature_use(90));
RESET ROLE;

-- --------------------------------------------------------------------------
-- 2. Businesses
-- --------------------------------------------------------------------------
SELECT test.ok((SELECT j -> 'businesses' FROM res WHERE k = '30') = '{"gyms": 4, "trainers": 1}'::jsonb,
               'only businesses with a plan now, and not the sandbox one');
SELECT test.ok((SELECT jsonb_array_length(j -> 'features') = 23 AND jsonb_array_length(j -> 'customer_features') = 15 FROM res WHERE k = '7'),
               'every part is listed, used or not');
SELECT test.ok(test.feature('30', 'plan_sales') = '{"key": "plan_sales", "now": false, "gyms": 1, "trainers": 0, "uses": 2}'::jsonb,
               'plans sold: not the cancelled one, not an ordinary invoice');
SELECT test.ok(test.feature('90', 'plan_sales') ->> 'uses' = '3', 'a longer range counts the older sale');
SELECT test.ok(test.feature('30', 'check_ins') ->> 'uses' = '1', 'one visit: a check-out and a refused one do not count');
SELECT test.ok(test.feature('30', 'leads') = '{"key": "leads", "now": false, "gyms": 1, "trainers": 0, "uses": 1}'::jsonb,
               'the lapsed gym''s lead is left out');
SELECT test.ok(test.feature('30', 'coached_sessions') = '{"key": "coached_sessions", "now": false, "gyms": 0, "trainers": 1, "uses": 1}'::jsonb,
               'the sandbox coach''s session and the coach''s own workout are left out');
SELECT test.ok(test.feature('30', 'messages') ->> 'gyms' = '1', 'messages sent for a gym');
SELECT test.ok(test.feature('7', 'app_members') = '{"key": "app_members", "now": true, "gyms": 1, "trainers": 0, "uses": 1}'::jsonb,
               'members with the app: as it is now, whatever the range');
SELECT test.ok(test.feature('30', 'shop') = '{"key": "shop", "now": false, "gyms": 0, "trainers": 0, "uses": 0}'::jsonb, 'nobody uses the shop: zeros');

-- --------------------------------------------------------------------------
-- 3. Customers
-- --------------------------------------------------------------------------
SELECT test.ok((SELECT j ->> 'customers' FROM res WHERE k = '30') = '2' AND (SELECT j ->> 'customers' FROM res WHERE k = '7') = '1',
               'customers who did something in the range');
SELECT test.ok(test.customers('30', 'meals') = '{"key": "meals", "now": false, "people": 1, "uses": 2}'::jsonb, 'one person, two meals');
SELECT test.ok(test.customers('30', 'workouts') = '{"key": "workouts", "now": false, "people": 1, "uses": 1}'::jsonb,
               'a customer''s workout; the coach''s own is not a customer''s');
SELECT test.ok(test.customers('7', 'workouts') ->> 'people' = '0', 'not in the last 7 days');

-- --------------------------------------------------------------------------
-- 4. Gone quiet
-- --------------------------------------------------------------------------
SELECT test.ok((SELECT jsonb_path_query_array(j, '$.quiet[*].name') = '["Never Used", "Left Running"]'::jsonb AND j ->> 'quiet_total' = '2' FROM res WHERE k = '30'),
               'never used first, then the one where only automatic things happen; not the new one, the lapsed one or the sandbox one');
SELECT test.ok((SELECT j -> 'quiet' -> 0 -> 'last_used' = 'null'::jsonb
                       AND (j -> 'quiet' -> 1 ->> 'last_used')::timestamptz = now() - interval '80 days' FROM res WHERE k = '30'),
               'when somebody last did something');
SELECT test.ok((SELECT j -> 'quiet' FROM res WHERE k = '7') = (SELECT j -> 'quiet' FROM res WHERE k = '90'), 'the same whatever the range');

-- --------------------------------------------------------------------------
-- 5. Counts only
-- --------------------------------------------------------------------------
SELECT test.ok(NOT EXISTS (SELECT 1 FROM res WHERE j::text ~ 'Secret|@test|3300'), 'no member, customer, meal, email or phone number');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
