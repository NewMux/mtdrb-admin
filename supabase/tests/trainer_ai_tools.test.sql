-- Tests for 20270114090000_trainer_ai_tools.sql (ChatGPT and Claude for personal trainers).
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/trainer_ai_tools.test.sql
-- Everything runs in one transaction that is rolled back.

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO PUBLIC;
CREATE TABLE test.counter (n integer NOT NULL);
INSERT INTO test.counter VALUES (0);
GRANT ALL ON test.counter TO PUBLIC;
CREATE TABLE test.ids (k text PRIMARY KEY, id uuid);
GRANT ALL ON test.ids TO PUBLIC;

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

CREATE FUNCTION test.as_service() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
END;
$$;

CREATE FUNCTION test.id(p_k text) RETURNS uuid
LANGUAGE sql AS $$ SELECT id FROM test.ids WHERE k = p_k $$;

-- The same person through an AI app: Supabase Auth adds client_id to that token.
CREATE FUNCTION test.become_app(p_user uuid, p_client text DEFAULT 'app-1') RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM test.become(p_user);
  PERFORM set_config('request.jwt.claims', (current_setting('request.jwt.claims')::jsonb || jsonb_build_object('client_id', p_client))::text, true);
END;
$$;

-- --------------------------------------------------------------------------
-- Fixtures
--   Delta PT (trainer, Pro): admin d1; clients Sara Hiddenname, Omar, Lina; one gone quiet
--   Echo PT (trainer, no plan): admin e1.   Alpha Gym (Pro): admin a1, coach a2
--   c1: a customer (Sara's login).          o1: the platform owner
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000a2', 'coach@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000d1', 'delta@coach.dev'),
  ('00000000-0000-0000-0000-0000000000e1', 'echo@coach.dev'),
  ('00000000-0000-0000-0000-0000000000f1', 'owner@mtdrb.dev'),
  ('00000000-0000-0000-0000-0000000000c1', 'sara@mail.dev');
INSERT INTO public.platform_admins (user_id) VALUES ('00000000-0000-0000-0000-0000000000f1');
INSERT INTO public.tenants (id, name, kind) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Alpha Gym', 'gym'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Delta PT', 'trainer'),
  ('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'Echo PT', 'trainer');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin'),
  ('00000000-0000-0000-0000-0000000000a2', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'trainer'),
  ('00000000-0000-0000-0000-0000000000d1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'admin'),
  ('00000000-0000-0000-0000-0000000000e1', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', 'admin');
SELECT test.as_service();
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'active', 'pro', 25, 'USD', 'apple', 'rc_a', now() + interval '20 days'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'active', 'pro', 10, 'USD', 'apple', 'rc_d', now() + interval '20 days');
INSERT INTO public.gym_settings (tenant_id, currency, vat_enabled, vat_rate, metadata)
VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'BHD', false, 0, '{"general": {"timezone": "Asia/Bahrain"}}')
ON CONFLICT (tenant_id) DO UPDATE SET metadata = EXCLUDED.metadata;
INSERT INTO public.trainers (id, tenant_id, first_name, last_name, email, status, specialties, hourly_rate)
VALUES ('33333333-0000-0000-0000-0000000000d1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Dana', 'Coach', 'delta@coach.dev', 'active', '{}', 0);
INSERT INTO public.plans (id, tenant_id, name, price, duration, metadata)
VALUES ('44444444-0000-0000-0000-0000000000d1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Ten sessions', 200, 90, '{"sessions_included": 10}');
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, phone, membership_type, join_date, status, membership_status, user_id, plan_id, expiry_date, metadata) VALUES
  ('22222222-0000-0000-0000-0000000000d1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Sara Noor', 'Hiddenname', 'sara@mail.dev', '+97333330001', 'PT', current_date - 60, 'active', 'active',
   '00000000-0000-0000-0000-0000000000c1', '44444444-0000-0000-0000-0000000000d1', current_date + 40, jsonb_build_object('plan_start', (current_date - 50)::text, 'notes', 'Hiddenname owes money')),
  ('22222222-0000-0000-0000-0000000000d2', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Omar', 'Hiddenname', 'omar@mail.dev', '+97333330002', 'PT', current_date - 90, 'active', 'active', NULL, NULL, current_date + 5, '{}'),
  ('22222222-0000-0000-0000-0000000000d3', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Lina', 'Hiddenname', 'lina@mail.dev', '+97333330003', 'PT', current_date - 90, 'active', 'active', NULL, NULL, NULL, '{}'),
  ('22222222-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Alia', 'Hiddenname', 'alia@mail.dev', '+97333330004', 'Monthly', current_date - 90, 'active', 'active', NULL, NULL, NULL, '{}');
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity, status) VALUES
  ('55555555-0000-0000-0000-000000000001', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Strength', '33333333-0000-0000-0000-0000000000d1', now() - interval '3 days', now() - interval '3 days' + interval '1 hour', 2, 'completed'),
  ('55555555-0000-0000-0000-000000000002', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Old', '33333333-0000-0000-0000-0000000000d1', now() - interval '30 days', now() - interval '30 days' + interval '1 hour', 2, 'completed'),
  ('55555555-0000-0000-0000-000000000003', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Next', '33333333-0000-0000-0000-0000000000d1', now() + interval '2 days', now() + interval '2 days' + interval '1 hour', 2, 'scheduled');
INSERT INTO public.class_bookings (tenant_id, class_id, member_id, status) VALUES
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '55555555-0000-0000-0000-000000000001', '22222222-0000-0000-0000-0000000000d1', 'completed'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '55555555-0000-0000-0000-000000000002', '22222222-0000-0000-0000-0000000000d1', 'checked_in'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '55555555-0000-0000-0000-000000000002', '22222222-0000-0000-0000-0000000000d3', 'completed'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '55555555-0000-0000-0000-000000000003', '22222222-0000-0000-0000-0000000000d1', 'booked'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '55555555-0000-0000-0000-000000000003', '22222222-0000-0000-0000-0000000000d2', 'cancelled');
INSERT INTO public.member_injuries (tenant_id, member_id, area, detail, severity, avoid, resolved_on) VALUES
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '22222222-0000-0000-0000-0000000000d1', 'Left knee', 'Hiddenname told me in private', 'moderate', '{Jumps}', NULL),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '22222222-0000-0000-0000-0000000000d1', 'Shoulder', '', 'mild', '{}', current_date - 3);
INSERT INTO public.member_main_goals (tenant_id, member_id, goal_type, weekly_sessions_target, start_weight_kg, target_weight_kg, notes, status, started_on)
VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '22222222-0000-0000-0000-0000000000d1', 'get_stronger', 3, 71, 71, 'Hiddenname private', 'active', current_date - 10);
-- Sara's own log, which she shares with her coach.
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id) VALUES ('00000000-0000-0000-0000-0000000000c1', 'tracking', 'active', 'test');
RESET ROLE;
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_workout_save(NULL, current_date, 'Secret own workout', '[{"exercise": "Curl", "reps": 10}]');
SELECT public.portal_fitness_share('22222222-0000-0000-0000-0000000000d1', true);

RESET ROLE;
CREATE FUNCTION test.doc() RETURNS jsonb LANGUAGE sql AS $$
  SELECT '[{"name": "Base", "weeks": 2, "days": [
      {"name": "Day A", "exercises": [{"name": "Back Squat", "sets": 4, "reps_min": 5, "reps_max": 8, "weight_kg": 80}]},
      {"name": "Day B", "exercises": [{"name": "Bench Press"}]}]}]'::jsonb $$;
CREATE FUNCTION test.sets(p_reps int DEFAULT 8) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_array(jsonb_build_object('exercise', 'Back Squat', 'reps', p_reps, 'weight_kg', 80)) $$;
CREATE FUNCTION test.sara() RETURNS jsonb LANGUAGE sql AS $$ SELECT public.coach_ai_client('22222222-0000-0000-0000-0000000000d1') $$;

-- ==========================================================================
-- 1. Who is who, and who may allow an app
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(public.my_ai_account() = '{"kind": "customer"}', 'a customer');
SELECT test.expect_err($q$SELECT public.trainer_ai_allow('app-1')$q$, '42501', 'personal trainers', 'a customer allows nothing about clients');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok(public.my_ai_account() = '{"kind": "staff"}', 'a gym''s admin is staff');
SELECT test.expect_err($q$SELECT public.trainer_ai_allow('app-1')$q$, '42501', 'personal trainers', 'and may not');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok(public.my_ai_account() = '{"kind": "staff"}', 'so is a gym''s coach');
SELECT test.become('00000000-0000-0000-0000-0000000000f1');
SELECT test.ok(public.my_ai_account() = '{"kind": "owner"}', 'the platform owner');
SELECT test.become('00000000-0000-0000-0000-0000000000e1');
SELECT test.ok(public.my_ai_account() ->> 'kind' = 'trainer' AND public.my_ai_account() ->> 'active' = 'false', 'a trainer without a plan');
SELECT test.expect_err($q$SELECT public.trainer_ai_allow('app-1')$q$, '42501', 'subscription', 'needs one');
SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.my_ai_account()$q$, '42501', NULL, 'signed-out people cannot ask');
SELECT test.expect_err($q$SELECT public.coach_ai_overview()$q$, '42501', NULL, 'or read');

SELECT test.become_app('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(public.my_ai_account() ->> 'allowed' = 'false', 'an app allowed before has nothing yet');
SELECT test.expect_err($q$SELECT public.coach_ai_overview()$q$, '42501', 'connect it again', 'so it is told to connect again');
SELECT test.expect_err($q$SELECT public.trainer_ai_allow('app-1')$q$, '42501', 'personal trainers', 'an app cannot allow itself');
SELECT test.expect_err($q$SELECT public.trainer_ai_settings_save(true)$q$, '42501', 'personal trainers', 'or turn injuries on');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.expect_err($q$SELECT public.trainer_ai_allow(' ')$q$, '22023', 'Unknown app', 'an app has an id');
SELECT public.trainer_ai_allow('app-1');
SELECT public.trainer_ai_allow('app-1');
SELECT test.expect_err($q$SELECT public.coach_ai_overview()$q$, '42501', 'own AI app', 'the tools are for the app, not the person');
SELECT test.expect_err($q$SELECT * FROM public.trainer_ai_apps$q$, '42501', NULL, 'the table is closed');
SELECT test.become_app('00000000-0000-0000-0000-0000000000d1', 'app-2');
SELECT test.expect_err($q$SELECT public.coach_ai_overview()$q$, '42501', 'connect it again', 'another app is not let in with it');

-- ==========================================================================
-- 2. An AI app's token opens nothing else of the business
-- ==========================================================================
-- Every table the trainer's own session can read shows the app nothing of the business.
RESET ROLE;
CREATE TABLE test.seen (who text, tbl text, n bigint);
GRANT ALL ON test.seen TO PUBLIC;
CREATE FUNCTION test.look(p_who text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record; v_n bigint;
BEGIN
  FOR r IN SELECT c.oid::regclass AS t FROM pg_class AS c JOIN pg_attribute AS a ON a.attrelid = c.oid AND a.attname = 'tenant_id'
           WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'v') AND has_table_privilege('authenticated', c.oid, 'SELECT') LOOP
    EXECUTE format('SELECT count(*) FROM %s', r.t) INTO v_n;
    INSERT INTO test.seen VALUES (p_who, r.t::text, v_n);
  END LOOP;
  SELECT count(*) INTO v_n FROM public.tenants;
  INSERT INTO test.seen VALUES (p_who, 'tenants', v_n);
END;
$$;
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
INSERT INTO public.notifications (tenant_id, type, title, message)
VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'info', 'Hi', 'Hiddenname');
SELECT test.look('trainer');
SELECT test.become_app('00000000-0000-0000-0000-0000000000d1');
SELECT test.look('app');
SELECT test.ok((SELECT count(*) FROM test.seen WHERE who = 'trainer' AND n > 0) >= 8, 'the trainer reads their own tables');
SELECT test.ok((SELECT count(*) FROM test.seen WHERE who = 'trainer' AND n > 0 AND tbl IN ('members', 'notifications', 'platform_subscriptions', 'memberships')) = 4, 'these four among them');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM test.seen WHERE who = 'app' AND n > 0),
  'the app reads none: ' || COALESCE((SELECT string_agg(tbl, ', ') FROM test.seen WHERE who = 'app' AND n > 0), ''));
UPDATE public.members SET first_name = 'Changed';
SELECT test.expect_err($q$INSERT INTO public.tasks (tenant_id, title) VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'X')$q$, '42501', NULL, 'or writes');
SELECT test.ok(NOT public.has_tenant_role('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'trainer') AND NOT public.has_permission('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'members.manage')
  AND public.get_user_tenant_id() IS NULL, 'it has no role');
SELECT test.expect_err($q$SELECT public.member_file('22222222-0000-0000-0000-0000000000d1')$q$, '42501', NULL, 'not the client file');
SELECT test.expect_err($q$SELECT public.programme_assign(gen_random_uuid(), '22222222-0000-0000-0000-0000000000d1', current_date)$q$, '42501', NULL, 'not assigning');
SELECT test.expect_err($q$SELECT public.business_insights()$q$, '42501', NULL, 'not the insights with full names');
SELECT test.expect_err($q$SELECT public.business_insights_of('dddddddd-dddd-4ddd-8ddd-dddddddddddd')$q$, '42501', 'permission denied', 'the shared parts are closed');
SELECT test.expect_err($q$SELECT public.programme_write('dddddddd-dddd-4ddd-8ddd-dddddddddddd', NULL, 'X', '', test.doc(), false, NULL)$q$, '42501', 'permission denied', 'all of them');
SELECT test.ok(public.my_staff_access() IS NOT NULL, 'an older connector still sees staff, and refuses them');

-- Nothing it can call gives a surname, an email or a phone number.
RESET ROLE;
CREATE FUNCTION test.leaks(p_member uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE r record; v_out text; v_found text := ''; v_calls int := 0;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS f, p.proname, p.pronargs - p.pronargdefaults AS needs, p.proargtypes[0]::regtype AS first_type
           FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' AND p.prorettype <> 'trigger'::regtype
             AND has_function_privilege('authenticated', p.oid, 'EXECUTE') LOOP
    CONTINUE WHEN r.needs > 1 OR (r.needs = 1 AND r.first_type <> 'uuid'::regtype);
    BEGIN
      EXECUTE format('SELECT string_agg(x::text, '' '') FROM public.%I(%s) AS x', r.proname, CASE WHEN r.needs = 1 THEN quote_literal(p_member) || '::uuid' ELSE '' END) INTO v_out;
      v_calls := v_calls + 1;
      IF v_out ~* 'Hiddenname|(omar|lina|alia)@|9733333|Secret own|in private' THEN v_found := v_found || r.proname || ' '; END IF;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END LOOP;
  IF v_calls < 40 THEN RETURN 'only ' || v_calls || ' calls'; END IF;
  RETURN v_found;
END;
$$;
SAVEPOINT leaks;
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(x LIKE '%business\_insights %' AND x LIKE '%get\_member\_full\_name %', 'the trainer''s own session does see full names') FROM test.leaks('22222222-0000-0000-0000-0000000000d2') AS x;
SELECT test.become_app('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(test.leaks('22222222-0000-0000-0000-0000000000d2') = '', 'no function leaks: ' || test.leaks('22222222-0000-0000-0000-0000000000d2'));
ROLLBACK TO leaks;

-- It cannot open a business either, for a customer or a trainer.
SELECT test.become_app('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err($q$SELECT public.create_trainer_workspace('Me')$q$, '42501', 'AI app can''t do that', 'no business through an app');
SELECT test.ok(jsonb_array_length(public.portal_fitness_day(current_date) -> 'workouts') = 1, 'a customer''s app still reads their own log');
SELECT test.expect_err($q$SELECT public.coach_ai_clients()$q$, '42501', 'personal trainer', 'and nobody''s clients');
SELECT test.become_app('00000000-0000-0000-0000-0000000000a1');
SELECT test.expect_err($q$SELECT public.coach_ai_clients()$q$, '42501', 'personal trainer', 'nor does a gym''s app');
SELECT test.ok((SELECT count(*) FROM public.members) = 0, 'which reads no members');
SELECT test.become_app('00000000-0000-0000-0000-0000000000f1');
SELECT test.ok(public.platform_admin_status() = 'mfa_required', 'the owner''s console stays shut to an app');

-- ==========================================================================
-- 3. Reading
-- ==========================================================================
SELECT test.become_app('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(jsonb_array_length(public.coach_ai_clients()) = 3, 'their clients');
SELECT test.ok((SELECT array_agg(x ->> 'first_name') FROM jsonb_array_elements(public.coach_ai_clients()) AS x) = ARRAY['Lina', 'Omar', 'Sara'], 'by first name, and nothing after it');
SELECT test.ok(jsonb_array_length(public.coach_ai_clients('sara noor hidden')) = 1, 'a full name finds them');
SELECT test.ok(jsonb_array_length(public.coach_ai_clients('nobody')) = 0, 'or nobody');
SELECT test.ok(test.sara() #>> '{package,name}' = 'Ten sessions' AND (test.sara() #>> '{package,sessions_left}')::int = 8, 'ten sessions, two done');
SELECT test.ok(test.sara() ->> 'last_session' IS NOT NULL AND test.sara() ->> 'next_session' LIKE '____-__-__ __:__', 'last and next session');
SELECT test.ok(test.sara() -> 'goal' = jsonb_build_object('type', 'get_stronger', 'sessions_a_week', 3, 'target_date', NULL), 'the goal without weights or notes');
SELECT test.ok(jsonb_typeof(test.sara() -> 'injuries') = 'null', 'injuries stay off until the trainer says so');
SELECT test.ok(test.sara() -> 'recent_sessions' = '[]', 'the client''s own log is not the coach''s, even when shared');
SELECT test.ok(test.sara()::text !~* 'hiddenname|noor|mail\.dev|9733', 'a first name is all there is');
SELECT test.expect_err($q$SELECT public.coach_ai_client('22222222-0000-0000-0000-0000000000a1')$q$, 'P0002', 'Client not found', 'only their own clients');

SELECT test.ok(public.coach_ai_overview() ->> 'business' = 'Delta PT' AND (public.coach_ai_overview() ->> 'active_clients')::int = 3, 'the overview');
SELECT test.ok(public.coach_ai_overview() #>> '{quiet,0,first_name}' = 'Lina' AND public.coach_ai_overview() #>> '{quiet,0,name}' IS NULL, 'who has gone quiet');
SELECT test.ok(public.coach_ai_overview() #>> '{ending,0,first_name}' = 'Omar', 'whose package is ending');
SELECT test.ok(jsonb_array_length(public.coach_ai_schedule(current_date - 5, current_date + 5) -> 'sessions') = 2, 'the schedule');
SELECT test.ok((SELECT count(*) FROM jsonb_path_query(public.coach_ai_schedule(current_date - 5, current_date + 5), '$.sessions[*].clients[*]')) = 2, 'without cancelled bookings');
SELECT test.ok(public.coach_ai_schedule() ->> 'time_zone' = 'Asia/Bahrain', 'on the business''s clock');
SELECT test.expect_err($q$SELECT public.coach_ai_schedule(current_date, current_date + 60)$q$, '22023', 'a month at a time', 'a month at most');

SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(public.trainer_ai_settings() = '{"injuries": false, "apps": ["app-1"]}', 'off, with the app they allowed');
SELECT test.ok(public.trainer_ai_settings_save(true) ->> 'injuries' = 'true', 'the trainer turns injuries on');
SELECT test.expect_err($q$SELECT public.trainer_ai_settings_save(NULL)$q$, '22023', 'on or off', 'one or the other');
SELECT test.become_app('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(jsonb_array_length(test.sara() -> 'injuries') = 1 AND test.sara() #>> '{injuries,0,area}' = 'Left knee' AND test.sara() #>> '{injuries,0,avoid,0}' = 'Jumps', 'open ones only');
SELECT test.ok(test.sara()::text !~* 'in private', 'never the trainer''s own words about it');

-- ==========================================================================
-- 4. Drafts: the AI writes, the trainer approves
-- ==========================================================================
INSERT INTO test.ids VALUES ('d', (public.coach_ai_programme_draft(NULL, 'Strength for Sara', '', test.doc(), '22222222-0000-0000-0000-0000000000d1') ->> 'programme_id')::uuid);
SELECT test.ok(public.coach_ai_programme(test.id('d')) ->> 'draft' = 'true' AND public.coach_ai_programme(test.id('d')) #>> '{written_for,first_name}' = 'Sara', 'a draft for Sara');
SELECT test.expect_err($q$SELECT public.coach_ai_programme_draft(NULL, 'X', '', test.doc(), '22222222-0000-0000-0000-0000000000a1')$q$, 'P0002', 'Client not found', 'only for their own client');
SELECT test.expect_err($q$SELECT public.coach_ai_programme_draft(NULL, 'X', '', '[]')$q$, '22023', '1 to 12 blocks', 'checked like any programme');
SELECT test.ok(public.coach_ai_programme_draft(test.id('d'), 'Strength 2', '', test.doc()) ->> 'name' = 'Strength 2', 'it can change its draft');
SELECT test.ok(public.coach_ai_programme(test.id('d')) #>> '{written_for,first_name}' = 'Sara', 'which is still for Sara');
SELECT test.ok((public.coach_ai_overview() ->> 'drafts_waiting')::int = 1, 'and waits for the trainer');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(public.programme_list() #>> '{0,draft}' = 'true' AND public.programme_list() #>> '{0,draft_for}' = 'Sara Noor Hiddenname', 'the trainer sees it is a draft');
SELECT test.ok(public.programme_get(test.id('d')) #>> '{draft_for,member_id}' = '22222222-0000-0000-0000-0000000000d1', 'and for whom');
SELECT test.expect_err($q$SELECT public.programme_assign(test.id('d'), '22222222-0000-0000-0000-0000000000d1', current_date)$q$, '55000', 'save it first', 'nobody is put on a draft');
SELECT public.programme_save(test.id('d'), 'Strength', '', test.doc());
SELECT test.ok(public.programme_get(test.id('d')) ->> 'draft' = 'false' AND public.programme_get(test.id('d')) -> 'draft_for' = 'null', 'saving approves it');
SELECT test.ok(public.programme_assign(test.id('d'), '22222222-0000-0000-0000-0000000000d1', current_date) IS NOT NULL, 'then it can be given');
SELECT test.become_app('00000000-0000-0000-0000-0000000000d1');
SELECT test.expect_err($q$SELECT public.coach_ai_programme_draft(test.id('d'), 'Mine now', '', test.doc())$q$, 'P0002', 'only be changed in MTDRB Go', 'an approved one is out of the app''s hands');
SELECT test.ok(jsonb_array_length(public.coach_ai_programmes()) = 1, 'it can still read it');
RESET ROLE;
INSERT INTO public.programmes (tenant_id, name, blocks, draft) SELECT 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'D' || g, test.doc(), true FROM generate_series(1, 30) AS g;
SELECT test.become_app('00000000-0000-0000-0000-0000000000d1');
SELECT test.expect_err($q$SELECT public.coach_ai_programme_draft(NULL, 'X', '', test.doc())$q$, '54000', '30 drafts', 'no flood of drafts');

-- ==========================================================================
-- 5. Logging a session
-- ==========================================================================
SELECT test.ok((test.sara() #>> '{programme,next,position}')::int = 0 AND test.sara() #>> '{programme,next,day,name}' = 'Day A', 'what is next on the programme');
INSERT INTO test.ids VALUES ('w', (public.coach_ai_session_save('22222222-0000-0000-0000-0000000000d1', NULL, current_date, 'Day A', test.sets(), 45, 0) ->> 'session_id')::uuid);
SELECT test.ok(test.sara() #>> '{recent_sessions,0,sets,0,exercise}' = 'Back Squat' AND (test.sara() #>> '{programme,sessions_done}')::int = 1, 'saved, and marked done');
SELECT test.expect_err($q$SELECT public.coach_ai_session_save('22222222-0000-0000-0000-0000000000d1', NULL, current_date, 'Day A', test.sets(), 45, 0)$q$, '23505', 'saved already', 'asking twice saves once');
SELECT test.ok(jsonb_array_length(test.sara() -> 'recent_sessions') = 1, 'one session');
SELECT public.coach_ai_session_save('22222222-0000-0000-0000-0000000000d1', test.id('w'), current_date, 'Day A', test.sets(6));
SELECT test.ok((test.sara() #>> '{recent_sessions,0,sets,0,reps}')::int = 6 AND jsonb_array_length(test.sara() -> 'recent_sessions') = 1, 'a correction replaces it');
SELECT test.expect_err($q$SELECT public.coach_ai_session_save('22222222-0000-0000-0000-0000000000d2', test.id('w'), current_date, 'Day A', test.sets(6))$q$, 'P0002', 'Session not found', 'not another client''s');
SELECT test.expect_err($q$SELECT public.coach_ai_session_save('22222222-0000-0000-0000-0000000000d2', NULL, current_date, 'Day A', test.sets(), NULL, 0)$q$, 'P0002', 'not on a programme', 'no programme, nothing to mark');
SELECT test.ok(jsonb_array_length(public.coach_ai_client('22222222-0000-0000-0000-0000000000d2') -> 'recent_sessions') = 0, 'and nothing half saved');
SELECT test.expect_err($q$SELECT public.coach_ai_session_save('22222222-0000-0000-0000-0000000000d1', NULL, current_date + 9, 'Day A', test.sets())$q$, '22023', 'future', 'not in the future');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT public.member_workout_save('22222222-0000-0000-0000-0000000000d1', test.id('w'), current_date, 'Day A', test.sets(6), 'My own note');
SELECT test.become_app('00000000-0000-0000-0000-0000000000d1');
SELECT test.expect_err($q$SELECT public.coach_ai_session_save('22222222-0000-0000-0000-0000000000d1', test.id('w'), current_date, 'Day A', test.sets(5))$q$, '55000', 'your own notes', 'the trainer''s notes are never written over');
SELECT test.ok(test.sara()::text !~ 'My own note', 'or read');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(public.portal_fitness_day(current_date) -> 'workouts') AS x WHERE x ->> 'title' = 'Day A'), 'the client sees it like any coached session');

-- ==========================================================================
-- 6. Pausing, ending, disconnecting
-- ==========================================================================
RESET ROLE;
UPDATE public.platform_switches SET enabled = false WHERE key = 'ai_connector';
SELECT test.become_app('00000000-0000-0000-0000-0000000000d1');
SELECT test.expect_err($q$SELECT public.coach_ai_clients()$q$, 'P0001', 'paused', 'the owner''s switch stops it');
RESET ROLE;
UPDATE public.platform_switches SET enabled = true WHERE key = 'ai_connector';
SELECT test.as_service();
UPDATE public.platform_subscriptions SET status = 'cancelled' WHERE tenant_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
SELECT test.become_app('00000000-0000-0000-0000-0000000000d1');
SELECT test.expect_err($q$SELECT public.coach_ai_clients()$q$, '42501', 'subscription', 'so does the end of the plan');
SELECT test.as_service();
UPDATE public.platform_subscriptions SET status = 'active' WHERE tenant_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT public.trainer_ai_remove('app-1');
SELECT test.become_app('00000000-0000-0000-0000-0000000000d1');
SELECT test.expect_err($q$SELECT public.coach_ai_clients()$q$, '42501', 'connect it again', 'and disconnecting');
-- Two-step sign-in: allowing an app takes the code too.
SELECT test.as_service();
UPDATE public.gym_settings SET require_staff_mfa = true WHERE tenant_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
INSERT INTO auth.mfa_factors (user_id, friendly_name, factor_type, status) VALUES ('00000000-0000-0000-0000-0000000000d1', 'Phone', 'totp', 'verified');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.expect_err($q$SELECT public.trainer_ai_allow('app-1')$q$, '42501', 'personal trainers', 'not with a password alone');

-- A business with no time zone saved is on Riyadh time.
RESET ROLE;
SELECT test.ok(public.tenant_timezone('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee') = 'Asia/Riyadh', 'never UTC');

DO $$ BEGIN RAISE NOTICE 'ALL PASSED: % checks', (SELECT n FROM test.counter); END $$;
ROLLBACK;
