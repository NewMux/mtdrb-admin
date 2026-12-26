-- Sets counted in time and distance (20270128090000): a bike has minutes and kilometres, a plank has
-- seconds, and neither has reps to add up or a weight to beat. Run like every other file here
-- (scripts/run-sql-tests.sh).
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

-- --------------------------------------------------------------------------
-- Fixtures
--   Delta PT (trainer, entitled): admin d1; members c1 (linked), c2 (linked), U (not linked)
--   Alpha Gym (entitled): admin a1; member c1 (linked)
--   Bravo Gym (entitled): admin b1
--   Cobalt Gym (not entitled): admin x1; member c2 (linked)
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000b1', 'admin@bravo.dev'),
  ('00000000-0000-0000-0000-0000000000d1', 'delta@coach.dev'),
  ('00000000-0000-0000-0000-0000000000e1', 'x@cobalt.dev'),
  ('00000000-0000-0000-0000-0000000000c1', 'c1@mail.dev'),
  ('00000000-0000-0000-0000-0000000000c2', 'c2@mail.dev'),
  ('00000000-0000-0000-0000-0000000000c3', 'c3@mail.dev');

-- Everyone here has bought the tracking unlock (20261218090000; tested in tracking_unlock.test.sql).
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id)
SELECT id, 'tracking', 'active', 'test' FROM auth.users;

INSERT INTO public.tenants (id, name, kind) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Alpha Gym', 'gym'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Bravo Gym', 'gym'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Cobalt Gym', 'gym'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Delta PT', 'trainer');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin'),
  ('00000000-0000-0000-0000-0000000000b1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'admin'),
  ('00000000-0000-0000-0000-0000000000e1', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'admin'),
  ('00000000-0000-0000-0000-0000000000d1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'admin');
SELECT test.as_service();
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'active', 'pro', 89, 'USD', 'paddle', 'sub_a', now() + interval '20 days'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'active', 'pro', 89, 'USD', 'paddle', 'sub_b', now() + interval '20 days'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'active', 'pro', 30, 'USD', 'apple', 'rc_d', now() + interval '20 days');

INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, user_id) VALUES
  ('22222222-0000-0000-0000-0000000000d1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'C', 'One',   'c1@mail.dev', 'PT', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000c1'),
  ('22222222-0000-0000-0000-0000000000d2', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'C', 'Two',   'c2@mail.dev', 'PT', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000c2'),
  ('22222222-0000-0000-0000-0000000000d3', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'U', 'Nolink', 'u@mail.dev', 'PT', current_date, 'active', 'active', NULL),
  ('22222222-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'C', 'One',   'c1@mail.dev', 'Monthly', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000c1'),
  ('22222222-0000-0000-0000-0000000000e2', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'C', 'Two',   'c2@mail.dev', 'Monthly', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000c2');
RESET ROLE;

-- A trainer-tier custom role in Delta without members.manage, and c2 without the tracker.
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000d2', 'limited@coach.dev');
INSERT INTO public.tenant_roles (id, tenant_id, name, base_role, permissions)
VALUES ('99999999-0000-4000-8000-000000000001', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Viewer', 'trainer', '{}');
INSERT INTO public.memberships (user_id, tenant_id, role, custom_role_id)
VALUES ('00000000-0000-0000-0000-0000000000d2', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'trainer', '99999999-0000-4000-8000-000000000001');
DELETE FROM public.app_entitlements WHERE user_id = '00000000-0000-0000-0000-0000000000c2';


CREATE FUNCTION test.save(p_sets jsonb) RETURNS uuid LANGUAGE sql AS $$ SELECT public.portal_workout_save(NULL, current_date, 'Mixed', p_sets) $$;
CREATE FUNCTION test.saved() RETURNS jsonb LANGUAGE sql AS $$
  SELECT x -> 'sets' FROM jsonb_array_elements(public.portal_fitness_day(current_date) -> 'workouts') AS x WHERE x ->> 'title' = 'Mixed' $$;
CREATE FUNCTION test.plan(p_exercise jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_array(jsonb_build_object('weeks', 1, 'days', jsonb_build_array(jsonb_build_object('exercises', jsonb_build_array(p_exercise))))) $$;

-- ==========================================================================
-- 1. Saving and reading
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
INSERT INTO test.ids VALUES ('w', test.save('[
  {"exercise": "Assault Bike", "reps": 10, "seconds": 750, "distance_m": 6200},
  {"exercise": "Rowing Machine", "distance_m": 500},
  {"exercise": "Plank", "seconds": 45},
  {"exercise": "Farmer''s Carry", "seconds": 40, "weight_kg": 24},
  {"exercise": "Back Squat", "reps": 5, "weight_kg": 100, "seconds": null, "distance_m": null}]'));
SELECT test.ok((test.saved() #>> '{0,seconds}')::int = 750 AND (test.saved() #>> '{0,distance_m}')::int = 6200, 'a bike keeps its time and distance');
SELECT test.ok((SELECT bool_and((s ->> 'reps')::int = 1) FROM jsonb_array_elements(test.saved()) WITH ORDINALITY AS x(s, i) WHERE i < 5), 'a timed set is one effort, whatever reps were sent');
SELECT test.ok(test.saved() #>> '{1,seconds}' IS NULL AND (test.saved() #>> '{1,distance_m}')::int = 500, 'a distance alone is enough');
SELECT test.ok((test.saved() #>> '{4,reps}')::int = 5 AND test.saved() #>> '{4,seconds}' IS NULL, 'a squat is as it always was');
SELECT test.expect_err($q$SELECT test.save('[{"exercise": "Bike"}]')$q$, '22023', 'Reps are', 'a set needs reps, a time or a distance');
SELECT test.expect_err($q$SELECT test.save('[{"exercise": "Bike", "seconds": 0}]')$q$, '22023', 'Time is 1 second to 10 hours', 'a time is not nothing');
SELECT test.expect_err($q$SELECT test.save('[{"exercise": "Bike", "seconds": 36001}]')$q$, '22023', 'Time is 1 second to 10 hours', 'nor longer than ten hours');
SELECT test.expect_err($q$SELECT test.save('[{"exercise": "Bike", "seconds": "ten"}]')$q$, '22023', 'Time is 1 second to 10 hours', 'and it is a number');
SELECT test.expect_err($q$SELECT test.save('[{"exercise": "Bike", "distance_m": 500001}]')$q$, '22023', 'Distance is 1 metre to 500 km', 'a distance has a limit');
SELECT test.ok((public.portal_exercise_history('assault bike') #>> '{sessions,0,sets,0,seconds}')::int = 750, 'last time says how long');
SELECT test.ok(public.portal_export()::text LIKE '%"distance_m": 6200%', 'and so does the copy they download');

-- An older app that sends only reps still saves, and saving again replaces the times.
SELECT public.portal_workout_save(test.id('w'), current_date, 'Mixed', '[{"exercise": "Assault Bike", "reps": 10}]');
SELECT test.ok((test.saved() #>> '{0,reps}')::int = 10 AND test.saved() #>> '{0,seconds}' IS NULL, 'reps alone still work');

-- ==========================================================================
-- 2. The coach: a session for a client, the page sent to them, and the plan
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
INSERT INTO test.ids VALUES ('m', public.member_workout_save('22222222-0000-0000-0000-0000000000d1', NULL, current_date, 'Coach', '[{"exercise": "Treadmill Run", "seconds": 1200, "distance_m": 3000}]'));
SELECT test.ok(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date, current_date)::text LIKE '%"distance_m": 3000%', 'staff log and read them too');
RESET ROLE;
SELECT test.ok((SELECT count(*) FROM public.fitness_sets WHERE workout_id = test.id('m') AND seconds = 1200 AND distance_m = 3000 AND reps = 1) = 1, 'stored as sent');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
INSERT INTO test.ids VALUES ('p', public.programme_save(NULL, 'Engine', '', test.plan('{"name": "Assault Bike", "sets": 8, "reps_min": 1200, "reps_max": 1200, "unit": "seconds"}')));
SELECT test.ok(public.programme_get(test.id('p')) #>> '{blocks,0,days,0,exercises,0,unit}' = 'seconds', 'a plan can ask for seconds');
SELECT test.ok(jsonb_array_length(public.programme_get(test.id('p')) #> '{blocks,0,days,0,exercises}') = 1, 'the unit belongs to its exercise');
SELECT test.ok((public.programme_get(test.id('p')) #>> '{blocks,0,days,0,exercises,0,reps_min}')::int = 1200, 'more than a thousand of them');
INSERT INTO test.ids VALUES ('q', public.programme_save(NULL, 'Plain', '', test.plan('{"name": "Back Squat", "reps_min": 5, "unit": "reps"}')));
SELECT test.ok(public.programme_get(test.id('q')) #> '{blocks,0,days,0,exercises,0,unit}' IS NULL, 'reps need no saying');
SELECT test.expect_err($q$SELECT public.programme_save(NULL, 'X', '', test.plan('{"name": "A", "unit": "miles"}'))$q$, '22023', 'reps, seconds or metres', 'nothing else is a unit');
SELECT test.expect_err($q$SELECT public.programme_save(NULL, 'X', '', test.plan('{"name": "A", "reps_min": 1001}'))$q$, '22023', NULL, 'reps keep their limit');

RESET ROLE;
DO $$ BEGIN RAISE NOTICE 'ALL PASSED: % checks', (SELECT n FROM test.counter); END $$;
ROLLBACK;
