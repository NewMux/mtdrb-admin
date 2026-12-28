-- Tests for 20270124090000_apple_health.sql: what a watch or a band recorded (steps, energy,
-- workouts, weigh-ins), what counts, stopping and deleting it, that a business sees it only
-- while the log is shared, and that an AI app never gets any of it.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/apple_health.test.sql
-- Everything runs in one transaction that is rolled back.

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO PUBLIC;
CREATE TABLE test.counter (n integer NOT NULL);
INSERT INTO test.counter VALUES (0);
GRANT ALL ON test.counter TO PUBLIC;
CREATE TABLE test.vals (k text PRIMARY KEY, v jsonb);
GRANT ALL ON test.vals TO PUBLIC;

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

-- The same person through an AI app: Supabase Auth adds client_id to that token.
CREATE FUNCTION test.become_app(p_user uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM test.become(p_user);
  PERFORM set_config('request.jwt.claims', (current_setting('request.jwt.claims')::jsonb || '{"client_id": "app-1"}')::text, true);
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

CREATE FUNCTION test.put(p_k text, p_v jsonb) RETURNS void
LANGUAGE sql AS $$ INSERT INTO test.vals VALUES (p_k, p_v) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v $$;
CREATE FUNCTION test.v(p_k text) RETURNS jsonb
LANGUAGE sql AS $$ SELECT v FROM test.vals WHERE k = p_k $$;

-- What the phone sends for one workout, one day and one weigh-in.
CREATE FUNCTION test.w(p_id text, p_day date, p_kind text, p_minutes integer, p_calories integer DEFAULT NULL, p_source text DEFAULT 'Apple Watch', p_metres integer DEFAULT NULL)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('id', 'hk-' || p_id || '-0000', 'day', p_day, 'kind', p_kind, 'source', p_source,
    'started_at', p_day::timestamp AT TIME ZONE 'UTC' + interval '7 hours', 'duration_min', p_minutes, 'calories', p_calories, 'distance_m', p_metres) $$;
CREATE FUNCTION test.d(p_day date, p_steps integer, p_kcal integer DEFAULT NULL) RETURNS jsonb
LANGUAGE sql AS $$ SELECT jsonb_build_object('day', p_day, 'steps', p_steps, 'active_kcal', p_kcal) $$;
CREATE FUNCTION test.kg(p_day date, p_kg numeric) RETURNS jsonb
LANGUAGE sql AS $$ SELECT jsonb_build_object('day', p_day, 'weight_kg', p_kg) $$;
-- An update for the last p_back days.
CREATE FUNCTION test.sync(p_days jsonb, p_workouts jsonb, p_weights jsonb, p_connect boolean DEFAULT false, p_back integer DEFAULT 30) RETURNS jsonb
LANGUAGE sql AS $$ SELECT public.portal_health_sync(current_date - p_back, current_date, p_days, p_workouts, p_weights, p_connect) $$;
-- One day of the range the charts read.
CREATE FUNCTION test.day(p_day date) RETURNS jsonb
LANGUAGE sql AS $$ SELECT d FROM jsonb_array_elements(public.portal_fitness_range(p_day, p_day) -> 'days') AS d $$;
-- The day and the charts agree: what was logged, plus what the day says Apple Health adds.
CREATE FUNCTION test.adds_up() RETURNS boolean
LANGUAGE sql AS $$
  SELECT bool_and(
    jsonb_array_length(x.d -> 'workouts') + COALESCE((x.d -> 'health' ->> 'adds_workouts')::integer, 0) = (x.r ->> 'workouts')::integer
    AND (SELECT COALESCE(sum((w ->> 'calories_burned')::integer), 0) FROM jsonb_array_elements(x.d -> 'workouts') AS w)
        + COALESCE((x.d -> 'health' ->> 'adds_kcal')::integer, 0) = (x.r ->> 'burned')::integer)
  FROM (SELECT public.portal_fitness_day(current_date - n) AS d, test.day(current_date - n) AS r FROM generate_series(0, 21) AS n) AS x $$;

-- --------------------------------------------------------------------------
-- Fixtures
--   c1: customer with personal tracking; a client of Delta PT, a member of Alpha Gym
--   c2: customer without personal tracking
--   d1: Delta PT's admin     a1: Alpha Gym's admin
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'c1@mail.dev'),
  ('00000000-0000-0000-0000-0000000000c2', 'c2@mail.dev'),
  ('00000000-0000-0000-0000-0000000000d1', 'delta@coach.dev'),
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev');
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'tracking', 'active', 'test');
INSERT INTO public.tenants (id, name, kind) VALUES
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Delta PT', 'trainer'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Alpha Gym', 'gym');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'admin'),
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end) VALUES
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'active', 'pro', 13, 'USD', 'apple', 'rc_d', now() + interval '20 days'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'active', 'pro', 25, 'USD', 'apple', 'rc_a', now() + interval '20 days');
SELECT set_config('request.jwt.claims', '', true);
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, user_id) VALUES
  ('22222222-0000-0000-0000-0000000000d1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Noor', 'K', 'c1@mail.dev', 'PT', current_date - 60, 'active', 'active', '00000000-0000-0000-0000-0000000000c1'),
  ('22222222-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Noor', 'K', 'c1@mail.dev', 'Monthly', current_date - 60, 'active', 'active', '00000000-0000-0000-0000-0000000000c1');
INSERT INTO public.member_main_goals (tenant_id, member_id, goal_type, weekly_sessions_target, status, started_on)
VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '22222222-0000-0000-0000-0000000000d1', 'get_stronger', 3, 'active', current_date - 40);

-- ==========================================================================
-- 1. Connecting
-- ==========================================================================
SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.portal_health_status()$q$, '42501', NULL, 'signed-out people cannot ask');
SELECT test.expect_err($q$SELECT public.portal_health_sync(current_date, current_date, '[]', '[]', '[]', true)$q$, '42501', NULL, 'or connect');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(public.portal_health_status() = '{"connected": false, "connected_at": null, "synced_at": null, "days": 0, "workouts": 0, "weigh_ins": 0, "weights_locked": false}'::jsonb,
               'nothing is connected at first');
SELECT test.ok(public.portal_fitness_day(current_date) -> 'health' = 'null'::jsonb, 'and a day says nothing about it');
SELECT test.ok(test.sync(jsonb_build_array(test.d(current_date, 5000)), '[]', '[]') ->> 'connected' = 'false', 'a phone nobody connected changes nothing');
RESET ROLE;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.fitness_health_links) AND NOT EXISTS (SELECT 1 FROM public.fitness_health_days), 'and leaves nothing behind');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.put('s', test.sync(
  jsonb_build_array(test.d(current_date, 8200, 410), test.d(current_date - 1, 12000, 640), test.d(current_date - 2, NULL, NULL), test.d(current_date - 40, 999, 1), test.d(current_date - 3, -5, 90000)),
  jsonb_build_array(test.w('run1', current_date - 1, 'run', 32, 310, 'Apple Watch', 5200)),
  '[]', true));
SELECT test.ok((test.v('s') ->> 'connected')::boolean AND (test.v('s') ->> 'days')::integer = 2 AND (test.v('s') ->> 'workouts')::integer = 1
           AND test.v('s') ->> 'synced_at' IS NOT NULL, 'connecting brings in the days and the workouts it read');
SELECT test.put('d', public.portal_fitness_day(current_date - 1) -> 'health');
SELECT test.ok((test.v('d') ->> 'connected')::boolean AND (test.v('d') ->> 'steps')::integer = 12000 AND (test.v('d') ->> 'active_kcal')::integer = 640, 'a day has its steps and active energy');
SELECT test.ok(jsonb_array_length(test.v('d') -> 'workouts') = 1 AND test.v('d') -> 'workouts' -> 0 ->> 'kind' = 'run'
           AND test.v('d') -> 'workouts' -> 0 ->> 'source' = 'Apple Watch' AND (test.v('d') -> 'workouts' -> 0 ->> 'duration_min')::integer = 32
           AND (test.v('d') -> 'workouts' -> 0 ->> 'calories')::integer = 310 AND (test.v('d') -> 'workouts' -> 0 ->> 'distance_m')::integer = 5200
           AND test.v('d') -> 'workouts' -> 0 ->> 'same_session' = 'false', 'and the workout');
SELECT test.ok((public.portal_fitness_day(current_date - 5) -> 'health' ->> 'connected')::boolean AND public.portal_fitness_day(current_date - 5) -> 'health' ->> 'steps' IS NULL,
               'a day without anything is empty, not zero');
SELECT test.ok((test.day(current_date - 1) ->> 'steps')::integer = 12000 AND (test.day(current_date - 1) ->> 'active_kcal')::integer = 640
           AND (test.day(current_date - 1) ->> 'workouts')::integer = 1 AND (test.day(current_date - 1) ->> 'burned')::integer = 310 AND (test.day(current_date - 1) ->> 'sets')::integer = 0,
               'the charts count it: one workout and its calories');

-- A figure that is missing keeps what was there; a new one replaces it.
SELECT test.sync(jsonb_build_array(test.d(current_date, 9100), test.d(current_date - 1, NULL, 655)), '[]', '[]');
SELECT test.ok((test.day(current_date) ->> 'steps')::integer = 9100 AND (test.day(current_date) ->> 'active_kcal')::integer = 410
           AND (test.day(current_date - 1) ->> 'steps')::integer = 12000 AND (test.day(current_date - 1) ->> 'active_kcal')::integer = 655, 'an update changes only what it read');
SELECT test.ok((public.portal_health_status() ->> 'workouts')::integer = 1, 'no workout read deletes none: reading may be switched off');

-- What it will not take.
SELECT test.expect_err($q$SELECT public.portal_health_sync(current_date - 100, current_date, '[]', '[]', '[]')$q$, '22023', 'at most 93 days', 'three months at a time');
SELECT test.expect_err($q$SELECT public.portal_health_sync(current_date, current_date + 5, '[]', '[]', '[]')$q$, '22023', 'not in the future', 'and nothing from the future');
SELECT test.expect_err($q$SELECT public.portal_health_sync(current_date, current_date, '{}', '[]', '[]')$q$, '22023', 'as lists', 'lists only');
SELECT test.expect_err($q$SELECT public.portal_health_sync(current_date, current_date, '[]', (SELECT jsonb_agg(test.w(n::text || 'x', current_date, 'run', 20)) FROM generate_series(1, 501) AS n), '[]')$q$,
                       '54000', 'more than one update', 'five hundred workouts at once');
SELECT test.sync('[]', jsonb_build_array(
  test.w('run1', current_date - 1, 'run', 32, 310, 'Apple Watch', 5200), test.w('bad1', current_date - 1, 'Run Fast', 20), test.w('bad2', current_date - 1, 'run', 0),
  test.w('bad3', current_date - 50, 'run', 20), test.w('bad4', current_date - 3, 'run', 20) || jsonb_build_object('started_at', now() - interval '20 days'),
  test.w('row1', current_date - 4, 'row', 20, 99999), test.w('row1', current_date - 4, 'row', 25, 200)), '[]');
SELECT test.ok((public.portal_health_status() ->> 'workouts')::integer = 2, 'a workout it cannot use is left out, and the same one twice is one');
RESET ROLE;
SELECT test.ok((SELECT count(*) = 1 FROM public.fitness_health_workouts WHERE kind = 'row' AND (calories IS NULL OR calories = 200)), 'without a figure that cannot be true');

-- ==========================================================================
-- 2. What counts
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.sync('[]', jsonb_build_array(
  -- Today: a ride and a swim, one workout. Yesterday's run. Two days ago: gym work that was logged as well.
  test.w('ride', current_date, 'cycle', 45, 400), test.w('swim', current_date, 'swim', 30, 250),
  test.w('run1', current_date - 1, 'run', 32, 310, 'Apple Watch', 5200),
  test.w('gym1', current_date - 2, 'strength', 60, 280),
  -- Three days ago: a stroll and a short jog. Four: a proper walk.
  test.w('stroll', current_date - 3, 'walk', 20, 60), test.w('jog', current_date - 3, 'run', 9, 90),
  test.w('walk', current_date - 4, 'walk', 45, 180, 'Fitbit'),
  -- Too long ago for a streak or XP, still shown.
  test.w('old', current_date - 20, 'run', 40, 380)), '[]');
SELECT test.ok((test.day(current_date) ->> 'workouts')::integer = 1 AND (test.day(current_date) ->> 'burned')::integer = 650, 'two in a day count as one workout, with the calories of both');
SELECT test.ok((test.day(current_date - 3) ->> 'workouts')::integer = 0 AND (test.day(current_date - 3) ->> 'burned')::integer = 150
           AND jsonb_array_length(public.portal_fitness_day(current_date - 3) -> 'health' -> 'workouts') = 2, 'a stroll and nine minutes are shown, not counted');
SELECT test.ok((SELECT jsonb_object_agg(w ->> 'kind', w -> 'counts') FROM jsonb_array_elements(public.portal_fitness_day(current_date - 3) -> 'health' -> 'workouts') AS w) = '{"walk": false, "run": false}'
           AND public.portal_fitness_day(current_date - 4) -> 'health' -> 'workouts' -> 0 ->> 'counts' = 'true', 'and each says so');
SELECT test.ok(test.adds_up() AND (public.portal_fitness_day(current_date) -> 'health' ->> 'adds_workouts')::integer = 1, 'the day adds up to what the charts show');
SELECT test.ok((test.day(current_date - 4) ->> 'workouts')::integer = 1, 'a walk counts from half an hour');
SELECT test.ok((test.day(current_date - 2) ->> 'workouts')::integer = 1 AND (test.day(current_date - 2) ->> 'burned')::integer = 280, 'gym work nobody logged counts');

RESET ROLE;
CREATE FUNCTION test.counted() RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$
  SELECT COALESCE(jsonb_object_agg(current_date - d.day, d.workouts), '{}') FROM public.fitness_workout_days('00000000-0000-0000-0000-0000000000c1', current_date - 60, current_date) AS d $$;
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(test.counted() = '{"0": 1, "1": 1, "2": 1, "4": 1}', 'streaks, goals and challenges count the same days, and none older than a week when it came in');
SELECT test.put('p', public.portal_progress(current_date));
SELECT test.ok((test.v('p') ->> 'streak')::integer = 4 AND (test.v('p') ->> 'total_workouts')::integer = 4 AND (test.v('p') ->> 'health_left_out') = 'false', 'the streak runs over them (one rest day a week is allowed)');
SELECT test.ok((test.day(current_date - 20) ->> 'workouts')::integer = 1, 'the old one is in the history');

-- The same session, logged set by set.
SELECT public.portal_workout_save(NULL, current_date - 2, 'Legs', '[{"exercise": "Back Squat", "reps": 5, "weight_kg": 80}]');
SELECT test.ok((test.day(current_date - 2) ->> 'workouts')::integer = 1 AND (test.day(current_date - 2) ->> 'burned')::integer = 280
           AND (test.counted() ->> '2')::integer = 1, 'logging the sets does not make it two workouts, and the watch''s calories stay');
SELECT test.ok(public.portal_fitness_day(current_date - 2) -> 'health' -> 'workouts' -> 0 ->> 'same_session' = 'true', 'it says so');
SELECT public.portal_workout_save((public.portal_fitness_day(current_date - 2) -> 'workouts' -> 0 ->> 'id')::uuid, current_date - 2, 'Legs', '[{"exercise": "Back Squat", "reps": 5, "weight_kg": 80}]', NULL, 60, 300);
SELECT test.ok((test.day(current_date - 2) ->> 'burned')::integer = 300, 'calories typed for it are used instead');
SELECT test.ok(test.adds_up(), 'the day adds up with a session that was logged as well');
-- A lift and a run on one day are two; a run on the treadmill that was logged is one.
SELECT public.portal_workout_save(NULL, current_date - 1, 'Push', '[{"exercise": "Bench Press", "reps": 5, "weight_kg": 60}]');
SELECT test.ok((test.day(current_date - 1) ->> 'workouts')::integer = 2 AND (test.counted() ->> '1')::integer = 2, 'a lift and a run are two');
SELECT public.portal_workout_save((public.portal_fitness_day(current_date - 1) -> 'workouts' -> 0 ->> 'id')::uuid, current_date - 1, 'Cardio', '[{"exercise": "Treadmill Run", "reps": 32}]');
SELECT test.ok((test.day(current_date - 1) ->> 'workouts')::integer = 1 AND (test.counted() ->> '1')::integer = 1
           AND public.portal_fitness_day(current_date - 1) -> 'health' -> 'workouts' -> 0 ->> 'same_session' = 'true', 'the treadmill run that was logged is the watch''s run');
SELECT test.ok(test.adds_up(), 'and with a run that was');
RESET ROLE;
-- Each machine by its name in the app's list, and never another one.
CREATE FUNCTION test.watch_calls(p_exercise text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_id uuid; v_kinds text;
BEGIN
  INSERT INTO public.fitness_workouts (user_id, performed_on) VALUES ('00000000-0000-0000-0000-0000000000c1', current_date - 3) RETURNING id INTO v_id;
  INSERT INTO public.fitness_sets (workout_id, position, exercise, reps, seconds) VALUES (v_id, 1, p_exercise, 1, 1200);
  SELECT string_agg(k, ',' ORDER BY k) INTO v_kinds
  FROM unnest(ARRAY['run', 'walk', 'row', 'cycle', 'elliptical', 'stairs', 'cardio', 'swim', 'yoga']) AS k WHERE public.fitness_health_same(k, v_id);
  DELETE FROM public.fitness_workouts WHERE id = v_id;
  RETURN COALESCE(v_kinds, 'nothing');
END;
$$;
SELECT test.ok(test.watch_calls(v.exercise) = v.kinds, v.exercise || ' is what the watch calls ' || v.kinds)
FROM (VALUES ('Indoor Walking', 'walk'), ('Incline Walking', 'walk'), ('Treadmill Run', 'run,walk'), ('Rowing Machine', 'row'), ('Assault Bike', 'cycle'),
             ('Stationary Bike', 'cycle'), ('Recumbent Bike', 'cycle'), ('Spin Bike', 'cycle'), ('Elliptical', 'elliptical'), ('Stair Climber', 'stairs'),
             ('Jump Rope', 'cardio'), ('Ski Erg', 'cardio'), ('Walking Lunge', 'nothing'), ('Bench Press', 'nothing')) AS v(exercise, kinds);
SELECT test.ok(public.fitness_health_counts('walk', 30) AND NOT public.fitness_health_counts('walk', 29) AND public.fitness_health_counts('run', 10) AND NOT public.fitness_health_counts('yoga', 9),
               'ten minutes, and thirty for a walk');

-- A log written late does not take the day away that the watch brought in on time.
UPDATE public.fitness_workouts SET created_at = now() + interval '9 days' WHERE title = 'Legs';
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((test.counted() ->> '2')::integer = 1, 'the watch''s day stays when the sets are written up late');
RESET ROLE;
UPDATE public.fitness_workouts SET created_at = now() WHERE title = 'Legs';

-- Weeks.
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_goal_set('general_fitness', NULL, NULL, 'manual', NULL, NULL, NULL, NULL, NULL, 10000);
SELECT test.ok((public.portal_fitness_day(current_date) ->> 'steps_target')::integer = 10000, 'a day has the steps target');
SELECT test.ok((SELECT sum((w ->> 'workouts')::integer) FROM jsonb_array_elements(public.portal_fitness_weeks(current_date - 28, current_date) -> 'weeks') AS w)
             = (SELECT sum((d ->> 'workouts')::integer) FROM jsonb_array_elements(public.portal_fitness_range(date_trunc('week', current_date - 28)::date, current_date) -> 'days') AS d)
           AND (SELECT sum((w ->> 'burned')::integer) FROM jsonb_array_elements(public.portal_fitness_weeks(current_date - 28, current_date) -> 'weeks') AS w)
             = (SELECT sum((d ->> 'burned')::integer) FROM jsonb_array_elements(public.portal_fitness_range(date_trunc('week', current_date - 28)::date, current_date) -> 'days') AS d),
               'the weeks add up to the days');
RESET ROLE;
DELETE FROM public.fitness_health_days;
INSERT INTO public.fitness_health_days (user_id, day, steps)
SELECT '00000000-0000-0000-0000-0000000000c1', date_trunc('week', current_date)::date - 7 + n, 8000 + 1000 * n FROM generate_series(0, 4) AS n;
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(public.portal_week_summary(date_trunc('week', current_date)::date - 7) -> 'steps' = '{"days": 5, "avg": 10000, "target": 10000, "days_at_target": 3}'::jsonb, 'a week has its steps');
SELECT test.ok(public.portal_week_summary(date_trunc('week', current_date)::date - 70) -> 'steps' = 'null'::jsonb, 'or none');

-- ==========================================================================
-- 3. Taking things out
-- ==========================================================================
-- Deleted in Apple Health: gone here too, inside the days that were read.
SELECT test.sync('[]', jsonb_build_array(test.w('ride', current_date, 'cycle', 50, 420), test.w('swim', current_date, 'swim', 30, 250), test.w('run1', current_date - 1, 'run', 32, 310, 'Apple Watch', 5200)), '[]', false, 10);
SELECT test.ok((public.portal_health_status() ->> 'workouts')::integer = 4 AND jsonb_array_length(public.portal_fitness_day(current_date - 4) -> 'health' -> 'workouts') = 0
           AND jsonb_array_length(public.portal_fitness_day(current_date - 20) -> 'health' -> 'workouts') = 1, 'what was deleted there goes, what was not read stays');
SELECT test.ok((test.day(current_date) ->> 'burned')::integer = 670, 'and a correction there is one here');
-- Removed here: it is not brought back.
SELECT test.put('ride', (SELECT w FROM jsonb_array_elements(public.portal_fitness_day(current_date) -> 'health' -> 'workouts') AS w WHERE w ->> 'kind' = 'cycle'));
SELECT public.portal_health_workout_remove((test.v('ride') ->> 'id')::uuid);
SELECT test.sync('[]', jsonb_build_array(test.w('ride', current_date, 'cycle', 50, 420), test.w('swim', current_date, 'swim', 30, 250), test.w('run1', current_date - 1, 'run', 32, 310, 'Apple Watch', 5200)), '[]', false, 10);
SELECT test.ok(jsonb_array_length(public.portal_fitness_day(current_date) -> 'health' -> 'workouts') = 1 AND (test.day(current_date) ->> 'burned')::integer = 250, 'a workout removed here stays away');
SELECT test.expect_err(format('SELECT public.portal_health_workout_remove(%L)', test.v('ride') ->> 'id'), 'P0002', 'Workout not found', 'and cannot be removed twice');
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err(format('SELECT public.portal_health_workout_remove(%L)', test.v('d') -> 'workouts' -> 0 ->> 'id'), 'P0002', 'Workout not found', 'nor by anybody else');

-- ==========================================================================
-- 4. Weigh-ins
-- ==========================================================================
-- Without the personal tracker: everything but the weight.
SELECT test.put('s', test.sync(jsonb_build_array(test.d(current_date, 4000)), jsonb_build_array(test.w('c2run', current_date, 'run', 25, 200)), jsonb_build_array(test.kg(current_date, 70)), true));
SELECT test.ok((test.v('s') ->> 'weights_locked')::boolean AND (test.v('s') ->> 'weigh_ins')::integer = 0 AND (test.v('s') ->> 'days')::integer = 1 AND (test.v('s') ->> 'workouts')::integer = 1,
               'steps and workouts are free, weigh-ins are part of the tracker');
SELECT test.ok((public.portal_progress(current_date) ->> 'streak')::integer = 1 AND (public.portal_progress(current_date) ->> 'total_workouts')::integer = 1, 'so a watch keeps a free streak going');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_fitness_profile_save('female', (current_date - interval '30 years 2 months')::date, 170, 80, 'moderate',
                                          'intermediate', 4, 60, ARRAY['full_gym'], 'gym', 'metric', false);
SELECT public.portal_goal_set('lose_weight', 70, 0.5);
SELECT public.portal_weight_log(current_date - 9, 80);
SELECT test.put('s', test.sync('[]', '[]', jsonb_build_array(test.kg(current_date - 9, 60), test.kg(current_date - 5, 79), test.kg(current_date - 3, 78.456), test.kg(current_date - 3, 99), test.kg(current_date - 1, 20), test.kg(current_date - 80, 90))));
SELECT test.ok((test.v('s') ->> 'weigh_ins')::integer = 2 AND NOT (test.v('s') ->> 'weights_locked')::boolean, 'one weigh-in a day comes in, and only a possible one');
SELECT test.put('t', public.portal_weight_trend(current_date - 30, current_date));
SELECT test.ok(jsonb_array_length(test.v('t') -> 'entries') = 3 AND (test.v('t') -> 'entries' -> 0 ->> 'weight_kg')::numeric = 80 AND test.v('t') -> 'entries' -> 0 ->> 'source' = 'manual'
           AND (test.v('t') -> 'entries' -> 2 ->> 'weight_kg')::numeric = 78.46 AND test.v('t') -> 'entries' -> 2 ->> 'source' = 'health', 'a typed one is never replaced, and each says where it is from');
SELECT test.ok(public.portal_fitness_day(current_date - 3) -> 'weight' ->> 'source' = 'health', 'so does the day');
SELECT test.ok((public.portal_fitness_profile() -> 'profile' ->> 'weight_kg')::numeric = (test.v('t') ->> 'trend_kg')::numeric AND (test.v('t') ->> 'trend_kg')::numeric < 80, 'the profile follows the trend');
-- Corrected, deleted, typed over.
SELECT test.sync('[]', '[]', jsonb_build_array(test.kg(current_date - 5, 79.5)));
SELECT test.ok((SELECT jsonb_agg(e -> 'weight_kg') FROM jsonb_array_elements(public.portal_weight_trend(current_date - 30, current_date) -> 'entries') AS e) = '[80.00, 79.50]', 'a correction and a deletion there come along');
SELECT test.sync('[]', '[]', '[]');
SELECT test.ok((public.portal_health_status() ->> 'weigh_ins')::integer = 1, 'nothing read deletes nothing');
SELECT public.portal_weight_log(current_date - 5, 79);
SELECT test.sync('[]', '[]', jsonb_build_array(test.kg(current_date - 5, 79.5), test.kg(current_date - 2, 78)));
SELECT test.ok(public.portal_fitness_day(current_date - 5) -> 'weight' ->> 'source' = 'manual' AND (public.portal_fitness_day(current_date - 5) -> 'weight' ->> 'weight_kg')::numeric = 79, 'typing over one makes it theirs');
-- Deleting a typed one lets Apple Health's show; deleting Apple Health's hides the day.
SELECT public.portal_weight_delete(current_date - 5);
SELECT test.sync('[]', '[]', jsonb_build_array(test.kg(current_date - 5, 79.5), test.kg(current_date - 2, 78)));
SELECT test.ok(public.portal_fitness_day(current_date - 5) -> 'weight' ->> 'source' = 'health', 'the watch''s shows once the typed one is gone');
SELECT public.portal_weight_delete(current_date - 5);
SELECT test.sync('[]', '[]', jsonb_build_array(test.kg(current_date - 5, 79.5), test.kg(current_date - 2, 78)));
SELECT test.ok(public.portal_fitness_day(current_date - 5) -> 'weight' = 'null'::jsonb, 'and a weigh-in deleted here is not brought back');

-- ==========================================================================
-- 5. An AI app gets none of it
-- ==========================================================================
-- Two weigh-ins typed (9 and 8 days ago) and one from the watch, far below them.
SELECT public.portal_weight_log(current_date - 8, 80);
SELECT test.sync(jsonb_build_array(test.d(current_date, 7777, 432)), jsonb_build_array(test.w('swim', current_date, 'swim', 30, 250), test.w('run1', current_date - 1, 'run', 32, 310, 'Apple Watch', 5200)), jsonb_build_array(test.kg(current_date - 2, 61.23)), false, 10);
SELECT public.portal_goal_set('lose_weight', 60, 0.5);
SELECT test.put('own_profile', public.portal_fitness_profile());
SELECT test.put('own_goal_kg', to_jsonb((SELECT max((h ->> 'start_weight_kg')::numeric) FROM jsonb_array_elements(public.portal_goal_history()) AS h)));
SELECT test.ok((test.v('own_profile') -> 'goal' ->> 'start_weight_kg')::numeric < 79.9, 'the goal starts at a weight that came from Apple Health');

SELECT test.become_app('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err($q$SELECT public.portal_health_status()$q$, '42501', 'MTDRB Go app', 'an AI app cannot ask what came in');
SELECT test.expect_err($q$SELECT public.portal_health_sync(current_date, current_date, '[]', '[]', '[]', true)$q$, '42501', 'MTDRB Go app', 'or send any');
SELECT test.expect_err($q$SELECT public.portal_health_disconnect(true)$q$, '42501', 'MTDRB Go app', 'or delete it');
SELECT test.expect_err($q$SELECT public.portal_health_workout_remove(gen_random_uuid())$q$, '42501', 'MTDRB Go app', 'or a workout of it');
SELECT test.expect_err($q$SELECT public.portal_export()$q$, '42501', NULL, 'or take the copy of everything');
SELECT test.put('ai', jsonb_build_object(
  'day', public.portal_fitness_day(current_date), 'yesterday', public.portal_fitness_day(current_date - 1), 'weighed', public.portal_fitness_day(current_date - 2),
  'range', public.portal_fitness_range(current_date - 20, current_date), 'weeks', public.portal_fitness_weeks(current_date - 20, current_date),
  'summary', public.portal_week_summary(current_date), 'trend', public.portal_weight_trend(current_date - 30, current_date),
  'progress', public.portal_progress(current_date), 'profile', public.portal_fitness_profile(), 'history', public.portal_goal_history(),
  'preview', public.portal_goal_preview('lose_weight', 60, 0.5), 'goals', public.portal_member_goals(), 'tracking', public.portal_tracking_status(current_date)));
SELECT test.ok(test.v('ai')::text NOT LIKE '%7777%' AND test.v('ai')::text NOT LIKE '%61.2%' AND test.v('ai')::text NOT LIKE '%swim%' AND test.v('ai')::text NOT LIKE '%Apple Watch%', 'no steps, weigh-in or workout in anything it can read');
SELECT test.ok(test.v('ai') -> 'day' -> 'health' = 'null'::jsonb AND test.v('ai') -> 'weighed' -> 'weight' = 'null'::jsonb, 'not on the day');
SELECT test.ok((SELECT sum((d ->> 'workouts')::integer) = 2 AND count(*) FILTER (WHERE d ->> 'steps' IS NOT NULL OR d ->> 'active_kcal' IS NOT NULL) = 0
                       AND count(*) FILTER (WHERE d ->> 'weight_kg' IS NOT NULL) = 2 FROM jsonb_array_elements(test.v('ai') -> 'range' -> 'days') AS d), 'not in the charts: the two logged sessions and the two typed weigh-ins');
SELECT test.ok(jsonb_array_length(test.v('ai') -> 'trend' -> 'entries') = 2 AND (test.v('ai') -> 'trend' ->> 'trend_kg')::numeric = 80 AND (test.v('ai') -> 'trend' ->> 'weigh_ins')::integer = 2, 'the trend is the typed one');
SELECT test.ok((test.v('ai') -> 'profile' -> 'profile' ->> 'weight_kg')::numeric = 80 AND (test.v('ai') -> 'profile' ->> 'latest_weight_kg')::numeric = 80
           AND (test.v('ai') -> 'profile' -> 'goal' ->> 'start_weight_kg')::numeric = 80 AND (test.v('ai') -> 'profile' -> 'progress' ->> 'current_kg')::numeric = 80
           AND (test.v('ai') -> 'progress' -> 'goal' ->> 'start_weight_kg')::numeric = 80, 'and so are the profile''s weight and the goal''s');
SELECT test.ok((SELECT count(*) = 0 FROM jsonb_array_elements(test.v('ai') -> 'history') AS h WHERE (h ->> 'start_weight_kg')::numeric <> 80), 'in the history too');
SELECT test.ok(NOT test.v('ai') -> 'profile' -> 'targets' ?| ARRAY['bmi', 'bmr', 'protein_basis_kg'] AND NOT test.v('ai') -> 'preview' ?| ARRAY['bmi', 'bmr', 'protein_basis_kg']
           AND test.v('ai') -> 'preview' ->> 'tdee' IS NOT NULL AND test.v('own_profile') -> 'targets' ? 'bmi', 'the calculator''s answer leaves out what gives the weight away');
SELECT test.ok((test.v('ai') -> 'progress' ->> 'week_workouts')::integer <= 2 AND test.v('ai') -> 'summary' -> 'steps' = 'null'::jsonb, 'the week has no steps');
SELECT test.ok((test.v('ai') -> 'day' ->> 'health_left_out')::boolean AND (test.v('ai') -> 'progress' ->> 'health_left_out')::boolean AND (test.v('ai') -> 'trend' ->> 'health_left_out')::boolean
           AND (test.v('ai') -> 'summary' ->> 'health_left_out')::boolean AND (test.v('ai') -> 'profile' ->> 'health_left_out')::boolean
           AND NOT (test.v('own_profile') ->> 'health_left_out')::boolean, 'and each answer says something was left out');
SELECT test.expect_err($q$SELECT public.portal_weight_delete(current_date - 2)$q$, 'P0002', 'no weigh-in', 'it cannot delete a weigh-in it cannot see');
SELECT public.portal_weight_log(current_date - 7, 80);
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((public.portal_fitness_profile() -> 'profile' ->> 'weight_kg')::numeric < 79.9, 'a weigh-in it types still counts the watch''s for the person''s own targets');
SELECT test.ok(NOT (public.portal_fitness_day(current_date) ->> 'health_left_out')::boolean, 'the person has nothing left out');
SELECT test.become_app('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(NOT (public.portal_fitness_day(current_date) ->> 'health_left_out')::boolean, 'nor does an app hear of it when nothing was connected');

-- ==========================================================================
-- 6. A business sees it only while the log is shared
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.put('m', public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 6, current_date));
SELECT test.ok(test.v('m') -> 'health' = 'null'::jsonb AND test.v('m')::text NOT LIKE '%7777%' AND test.v('m')::text NOT LIKE '%swim%'
           AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(test.v('m') -> 'days') AS d WHERE (d ->> 'workouts')::integer > 0), 'a log that is not shared shows no steps and no workout');
SELECT test.ok((SELECT sum((w ->> 'sessions')::integer) = 0 FROM jsonb_array_elements(public.member_progress('22222222-0000-0000-0000-0000000000d1') -> 'weeks') AS w), 'nor a session towards the goal the coach set');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_fitness_share('22222222-0000-0000-0000-0000000000d1', true);
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.put('m', public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 6, current_date));
SELECT test.ok(jsonb_array_length(test.v('m') -> 'health' -> 'workouts') = 2 AND test.v('m') -> 'health' -> 'workouts' -> 0 ->> 'kind' = 'swim'
           AND (SELECT (d ->> 'steps')::integer = 7777 AND (d ->> 'workouts')::integer = 1 FROM jsonb_array_elements(test.v('m') -> 'days') AS d WHERE d ->> 'day' = current_date::text), 'a shared one does');
SELECT test.ok((SELECT sum((w ->> 'sessions')::integer) = 4 FROM jsonb_array_elements(public.member_progress('22222222-0000-0000-0000-0000000000d1') -> 'weeks') AS w), 'and the days towards the coach''s goal: two logged, two from the watch');
SELECT test.expect_err($q$SELECT public.member_fitness('22222222-0000-0000-0000-0000000000a1', current_date - 6, current_date)$q$, 'P0002', NULL, 'another business''s member stays theirs');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.put('g', public.member_fitness('22222222-0000-0000-0000-0000000000a1', current_date - 6, current_date));
SELECT test.ok(test.v('g') -> 'health' = 'null'::jsonb AND test.v('g')::text NOT LIKE '%7777%', 'sharing with the coach does not share with the gym');
-- A session at the gym is no "same session" to the coach: it would tell them about it.
SELECT public.member_workout_save('22222222-0000-0000-0000-0000000000a1', NULL, current_date, 'Gym floor', '[{"exercise": "Leg Press", "reps": 10, "weight_kg": 100}]');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.sync('[]', jsonb_build_array(test.w('swim', current_date, 'swim', 30, 250), test.w('run1', current_date - 1, 'run', 32, 310), test.w('gym2', current_date, 'strength', 50, 200)), '[]', false, 10);
SELECT test.ok((SELECT w ->> 'same_session' = 'true' FROM jsonb_array_elements(public.portal_fitness_day(current_date) -> 'health' -> 'workouts') AS w WHERE w ->> 'kind' = 'strength'), 'their own view knows it is the gym''s session');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok((SELECT w ->> 'same_session' = 'false' FROM jsonb_array_elements(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date, current_date) -> 'health' -> 'workouts') AS w WHERE w ->> 'kind' = 'strength'), 'the coach''s does not');
-- A page the coach sends, and the coach's own AI app.
SELECT test.put('share', to_jsonb(public.share_month('22222222-0000-0000-0000-0000000000d1', current_date, 'en', 'Well done', true)));
RESET ROLE;
SELECT test.ok((SELECT count(*) > 0 AND count(*) FILTER (WHERE s.payload::text LIKE '%swim%' OR s.payload::text LIKE '%7777%' OR (s.payload ->> 'workouts')::integer > 0) = 0 FROM public.share_links AS s), 'a shared page has none of it');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT public.trainer_ai_allow('app-1');
SELECT test.become_app('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(public.coach_ai_client('22222222-0000-0000-0000-0000000000d1')::text NOT LIKE '%swim%' AND public.coach_ai_client('22222222-0000-0000-0000-0000000000d1')::text NOT LIKE '%7777%', 'nor does the coach''s AI app');
SELECT test.expect_err($q$SELECT public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date, current_date)$q$, '42501', NULL, 'which cannot open the log at all');

-- ==========================================================================
-- 7. An invited friend's active days
-- ==========================================================================
RESET ROLE;
SELECT test.ok(public.friend_active_days('00000000-0000-0000-0000-0000000000c2', now() - interval '30 days') = 1, 'a watch workout is a day of getting under way');
INSERT INTO public.fitness_health_workouts (user_id, health_id, day, kind, started_at, duration_min)
SELECT '00000000-0000-0000-0000-0000000000c2', 'bulk-' || lpad(n::text, 6, '0'), current_date - n, 'run', now() - n * interval '1 day', 30 FROM generate_series(1, 20) AS n;
SELECT test.ok(public.friend_active_days('00000000-0000-0000-0000-0000000000c2', now() - interval '30 days') = 1, 'three weeks of them brought in at once are one day');

-- ==========================================================================
-- 8. Stopping, and deleting everything
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_health_workout_remove((SELECT (w ->> 'id')::uuid FROM jsonb_array_elements(public.portal_fitness_day(current_date) -> 'health' -> 'workouts') AS w WHERE w ->> 'kind' = 'strength'));
SELECT test.put('x', public.portal_export() -> 'apple_health');
SELECT test.ok(jsonb_array_length(test.v('x') -> 'workouts') >= 4 AND jsonb_array_length(test.v('x') -> 'days') >= 5 AND test.v('x') -> 'connection' ->> 'connected_at' IS NOT NULL
           AND test.v('x')::text NOT LIKE '%c1@mail%' AND EXISTS (SELECT 1 FROM jsonb_array_elements(test.v('x') -> 'workouts') AS w WHERE w ->> 'hidden_at' IS NOT NULL), 'their copy has everything that was kept, removed ones too');
SELECT test.ok((public.portal_health_disconnect() ->> 'connected') = 'false' AND (public.portal_health_status() ->> 'workouts')::integer > 0, 'stopping keeps what came in');
SELECT test.ok((public.portal_fitness_day(current_date) -> 'health' ->> 'connected') = 'false' AND (public.portal_fitness_day(current_date) -> 'health' ->> 'steps')::integer = 7777, 'and still shows it');
SELECT test.ok((test.sync(jsonb_build_array(test.d(current_date, 9999)), '[]', '[]') ->> 'connected') = 'false' AND (test.day(current_date) ->> 'steps')::integer = 7777, 'another phone does not start it again');
SELECT test.become_app('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((public.portal_fitness_day(current_date) ->> 'health_left_out')::boolean AND (public.portal_fitness_profile() -> 'profile' ->> 'weight_kg')::numeric = 80, 'an AI app still gets none of it');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((test.sync(jsonb_build_array(test.d(current_date, 9999)), '[]', '[]', true) ->> 'connected') = 'true' AND (test.day(current_date) ->> 'steps')::integer = 9999, 'connecting again does');
SELECT test.put('s', public.portal_health_disconnect(true));
SELECT test.ok(test.v('s') ->> 'connected' = 'false' AND (test.v('s') ->> 'days')::integer = 0 AND (test.v('s') ->> 'workouts')::integer = 0 AND (test.v('s') ->> 'weigh_ins')::integer = 0, 'deleting it deletes all of it');
SELECT test.ok((public.portal_fitness_profile() -> 'profile' ->> 'weight_kg')::numeric = 80 AND jsonb_array_length(public.portal_weight_trend(current_date - 30, current_date) -> 'entries') = 3, 'the typed weigh-ins stay, and the profile goes back to them');
SELECT test.become_app('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((public.portal_fitness_profile() -> 'goal' ->> 'start_weight_kg')::numeric = 80, 'the goal''s start weight came from Apple Health, so an AI app never gets it');
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT public.portal_health_disconnect(true);
RESET ROLE;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.fitness_health_links WHERE user_id = '00000000-0000-0000-0000-0000000000c2')
           AND NOT EXISTS (SELECT 1 FROM public.fitness_health_workouts WHERE user_id = '00000000-0000-0000-0000-0000000000c2'), 'without a weigh-in not even the line stays');

-- ==========================================================================
-- 9. Doors
-- ==========================================================================
SELECT test.ok((SELECT bool_and(c.relrowsecurity) AND count(*) = 3 FROM pg_class AS c WHERE c.relnamespace = 'public'::regnamespace
                  AND c.relname IN ('fitness_health_links', 'fitness_health_days', 'fitness_health_workouts'))
           AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename LIKE 'fitness_health_%'), 'the tables are closed');
SELECT test.ok((SELECT array_agg(p.proname::text ORDER BY p.proname) FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
                  AND (p.proname LIKE '%health%' OR p.proname IN ('fitness_weighed', 'fitness_weight_series', 'fitness_weight_days', 'fitness_weight_known', 'fitness_targets_shown'))
                  AND has_function_privilege('authenticated', p.oid, 'EXECUTE'))
             = ARRAY['portal_health_disconnect', 'portal_health_status', 'portal_health_sync', 'portal_health_workout_remove'], 'a signed-in person can call these four');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
                  AND (p.proname LIKE '%health%' OR p.proname LIKE 'fitness_weigh%') AND has_function_privilege('anon', p.oid, 'EXECUTE')), 'and a signed-out one none');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err($q$SELECT * FROM public.fitness_health_workouts$q$, '42501', NULL, 'no reading the table');
SELECT test.expect_err($q$INSERT INTO public.fitness_health_days (user_id, day, steps) VALUES ('00000000-0000-0000-0000-0000000000c1', current_date, 1)$q$, '42501', NULL, 'or writing to it');
RESET ROLE;
SELECT test.ok((SELECT bool_and(pg_get_functiondef(p.oid) NOT LIKE '%fitness_health_%') FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
                  AND (p.proname LIKE 'marketplace_%' OR p.proname LIKE 'share_%' OR p.proname LIKE 'coach_ai_%' OR p.proname LIKE 'community_%' OR p.proname LIKE 'public_%')), 'nothing public, shared or for a coach''s AI app reads it');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.sync(jsonb_build_array(test.d(current_date, 1)), jsonb_build_array(test.w('last', current_date, 'run', 20)), '[]', true);
RESET ROLE;
DELETE FROM auth.users WHERE id = '00000000-0000-0000-0000-0000000000c1';
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.fitness_health_links) AND NOT EXISTS (SELECT 1 FROM public.fitness_health_days) AND NOT EXISTS (SELECT 1 FROM public.fitness_health_workouts), 'deleting the account deletes it');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
