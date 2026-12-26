-- Sports in the log (20270129090000): a workout with one timed set, which sport it was and the
-- score. Run like every other file here (scripts/run-sql-tests.sh).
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


CREATE FUNCTION test.w(p_title text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT x FROM jsonb_array_elements(public.portal_fitness_day(current_date) -> 'workouts') AS x WHERE x ->> 'title' = p_title $$;
CREATE FUNCTION test.sport(p_key text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT x FROM jsonb_array_elements(public.portal_sports(current_date)) AS x WHERE x ->> 'sport' = p_key $$;

-- ==========================================================================
-- 1. Saving and reading one's own
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
INSERT INTO test.ids VALUES ('padel', public.portal_sport_save(NULL, current_date, 'padel', 90, p_effort => 7, p_score => ' 6-4 6-3 ', p_notes => 'With Ali'));
SELECT test.ok(test.w('Padel') ->> 'sport' = 'padel' AND test.w('Padel') ->> 'score' = '6-4 6-3', 'a match keeps its sport and score');
SELECT test.ok((test.w('Padel') #>> '{sets,0,seconds}')::int = 5400 AND (test.w('Padel') #>> '{sets,0,reps}')::int = 1 AND (test.w('Padel') #>> '{sets,0,rpe}')::numeric = 7
  AND test.w('Padel') #>> '{sets,0,exercise}' = 'Padel' AND (test.w('Padel') ->> 'duration_min')::int = 90, 'an app that knows no sports reads it as one timed set');
SELECT test.ok(test.w('Padel') ->> 'notes' = 'With Ali', 'with its note');
SELECT public.portal_sport_save(NULL, current_date, 'swim', 40, p_distance_m => 1600);
SELECT test.ok((test.w('Swimming') #>> '{sets,0,distance_m}')::int = 1600, 'a swim keeps its distance');
SELECT public.portal_sport_save(NULL, current_date, 'other', 30, p_name => 'Fencing', p_score => '15-12', p_distance_m => 100);
SELECT test.ok(test.w('Fencing') ->> 'sport' = 'other', 'anything else goes under the name it was typed with');

SELECT test.expect_err($q$SELECT public.portal_sport_save(NULL, current_date, 'chess', 30)$q$, '22023', 'Pick a sport', 'a sport is one on the list');
SELECT test.expect_err($q$SELECT public.portal_sport_save(NULL, current_date, NULL, 30)$q$, '22023', 'Pick a sport', 'or none at all');
SELECT test.expect_err($q$SELECT public.portal_sport_save(NULL, current_date, 'other', 30, p_name => ' ')$q$, '22023', 'Name the sport', 'another sport has a name');
SELECT test.expect_err($q$SELECT public.portal_sport_save(NULL, current_date, 'football', NULL)$q$, '22023', '1 minute to 10 hours', 'it takes time');
SELECT test.expect_err($q$SELECT public.portal_sport_save(NULL, current_date, 'football', 601)$q$, '22023', '1 minute to 10 hours', 'and not more than there is');
SELECT test.expect_err($q$SELECT public.portal_sport_save(NULL, current_date, 'football', 60, p_distance_m => 9000)$q$, '22023', 'no distance', 'football is not a distance');
SELECT test.expect_err($q$SELECT public.portal_sport_save(NULL, current_date, 'swim', 60, p_score => '3-0')$q$, '22023', 'no score', 'a swim has no score');
SELECT test.expect_err($q$SELECT public.portal_sport_save(NULL, current_date, 'swim', 60, p_distance_m => 0)$q$, '22023', 'Distance is 1 metre', 'nothing is no distance');
SELECT test.expect_err($q$SELECT public.portal_sport_save(NULL, current_date, 'padel', 60, p_effort => 11)$q$, '22023', 'Effort is 1 to 10', 'effort has its limits');
SELECT test.expect_err($q$SELECT public.portal_sport_save(NULL, current_date, 'padel', 60, p_score => repeat('6-4 ', 11))$q$, '22023', 'under 40', 'a score is short');
SELECT test.expect_err($q$SELECT public.portal_sport_save(NULL, current_date + 5, 'padel', 60)$q$, '22023', NULL, 'and played already');

-- ==========================================================================
-- 2. Changing it
-- ==========================================================================
SELECT public.portal_sport_save(test.id('padel'), current_date, 'tennis', 60);
SELECT test.ok(test.w('Tennis') ->> 'sport' = 'tennis' AND test.w('Tennis') ->> 'score' = '' AND test.w('Padel') IS NULL, 'it can turn out to be another sport');
SELECT public.portal_workout_save(test.id('padel'), current_date, 'Tennis', '[{"exercise": "Tennis", "seconds": 3000}]');
SELECT test.ok(test.w('Tennis') ->> 'sport' = 'tennis', 'an older app that changes the time leaves the sport');
SELECT public.portal_workout_save(test.id('padel'), current_date, 'Gym', '[{"exercise": "Back Squat", "reps": 5}]');
SELECT test.ok(test.w('Gym') -> 'sport' = 'null'::jsonb, 'made into a gym session, it is one');
SELECT public.portal_workout_delete(test.id('padel'));

-- ==========================================================================
-- 3. The totals
-- ==========================================================================
SELECT public.portal_sport_save(NULL, date_trunc('month', current_date)::date - 3, 'swim', 60, p_distance_m => 2000);
SELECT public.portal_sport_save(NULL, current_date, 'swim', 10, p_distance_m => 500);
SELECT test.ok((test.sport('swim') ->> 'month_sessions')::int = 2 AND (test.sport('swim') ->> 'month_minutes')::int = 50 AND (test.sport('swim') ->> 'month_distance_m')::int = 2100, 'this month');
SELECT test.ok((test.sport('swim') ->> 'sessions')::int = 3 AND (test.sport('swim') ->> 'minutes')::int = 110 AND (test.sport('swim') ->> 'longest_m')::int = 2000, 'and ever');
SELECT test.ok((test.sport('swim') ->> 'fastest_seconds')::int = 1500 AND (test.sport('swim') ->> 'fastest_m')::int = 1000, 'the best kilometre is from a swim at least that long');
SELECT test.ok(test.sport('other') ->> 'name' = 'Fencing' AND test.sport('other') -> 'fastest_m' = 'null'::jsonb, 'their own sport by its name');
SELECT test.ok((SELECT count(*) FROM jsonb_array_elements(public.portal_sports(current_date))) = 2, 'only what they played');
SELECT test.ok(public.portal_export()::text LIKE '%"sport": "swim"%' AND public.portal_export()::text LIKE '%"score": "15-12"%', 'and the copy they download has it');

-- ==========================================================================
-- 4. It counts as a workout, and once with the watch that recorded it
-- ==========================================================================
RESET ROLE;
SELECT test.ok((SELECT sum(workouts) FROM public.fitness_workout_days('00000000-0000-0000-0000-0000000000c1', current_date, current_date)) = 3, 'three sports, three workouts');
DELETE FROM public.fitness_workouts WHERE user_id = '00000000-0000-0000-0000-0000000000c1';
INSERT INTO public.fitness_health_workouts (user_id, health_id, day, kind, started_at, duration_min) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'watch-tennis-1', current_date, 'tennis', now() - interval '2 hours', 88);
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
INSERT INTO test.ids VALUES ('p2', public.portal_sport_save(NULL, current_date, 'padel', 90));
RESET ROLE;
SELECT test.ok((SELECT sum(workouts) FROM public.fitness_workout_days('00000000-0000-0000-0000-0000000000c1', current_date, current_date)) = 1, 'padel the watch called tennis is one session');
UPDATE public.fitness_health_workouts SET kind = 'strength' WHERE health_id = 'watch-tennis-1';
SELECT test.ok((SELECT sum(workouts) FROM public.fitness_workout_days('00000000-0000-0000-0000-0000000000c1', current_date, current_date)) = 2, 'the gym on the same day is another');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.fitness_prs('00000000-0000-0000-0000-0000000000c1')), 'a sport is never a record');
SELECT test.ok((SELECT count(*) = count(DISTINCT key) AND bool_and(name <> '' OR key = 'other') FROM public.fitness_sports()), 'each sport once, with a name');

-- ==========================================================================
-- 5. A coach's, and who may
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
INSERT INTO test.ids VALUES ('m', public.member_sport_save('22222222-0000-0000-0000-0000000000d1', NULL, current_date, 'boxing', 45, p_effort => 9));
SELECT test.ok(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date, current_date)::text LIKE '%"sport": "boxing"%', 'a coach logs one for a client');
SELECT test.expect_err($q$SELECT public.member_sport_save('22222222-0000-0000-0000-0000000000a1', NULL, current_date, 'boxing', 45)$q$, 'P0002', NULL, 'never for another business''s member');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((test.sport('boxing') ->> 'sessions')::int = 1, 'the client sees it in their totals');
SELECT test.expect_err(format('SELECT public.portal_sport_save(%L, current_date, ''boxing'', 60)', test.id('m')), 'P0002', 'Workout not found', 'and cannot change it');
SELECT test.expect_err($q$SELECT public.member_sport_save('22222222-0000-0000-0000-0000000000d1', NULL, current_date, 'boxing', 45)$q$, '42501', NULL, 'a customer logs for nobody');
SELECT test.become('00000000-0000-0000-0000-0000000000d2');
SELECT test.expect_err($q$SELECT public.member_sport_save('22222222-0000-0000-0000-0000000000d1', NULL, current_date, 'boxing', 45)$q$, '42501', NULL, 'nor does a role without members.manage');
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err($q$SELECT public.portal_sport_save(NULL, current_date, 'padel', 60)$q$, '42501', NULL, 'without the tracker, a sport is not logged');
SELECT test.ok(public.portal_sports(current_date) = '[]'::jsonb, 'reading stays free');
SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.portal_sports(current_date)$q$, '42501', NULL, 'nobody signed out');
SELECT test.expect_err($q$SELECT public.portal_sport_save(NULL, current_date, 'padel', 60)$q$, '42501', NULL, 'at all');

RESET ROLE;
DO $$ BEGIN RAISE NOTICE 'ALL PASSED: % checks', (SELECT n FROM test.counter); END $$;
ROLLBACK;
