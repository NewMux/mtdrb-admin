-- Tests for 20261227090000_progress_performance.sql: portal_progress() reads the
-- log once and stays fast for someone with two years of logs, with the same
-- numbers as before; and a gym's time zone is checked without listing every zone.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/progress_performance.test.sql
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

CREATE FUNCTION test.v(p_k text) RETURNS jsonb
LANGUAGE sql AS $$ SELECT v FROM test.vals WHERE k = p_k $$;

-- Calls of each function so far in this transaction (track_functions is on below).
CREATE FUNCTION test.calls(p_name text) RETURNS bigint
LANGUAGE sql AS $$
  SELECT COALESCE(sum(s.calls), 0) FROM pg_stat_xact_user_functions AS s
  WHERE s.schemaname = 'public' AND s.funcname = p_name
$$;

-- ==========================================================================
-- 1. A gym's time zone: exactly the names Postgres lists, checked cheaply
-- ==========================================================================
SELECT test.ok(public.fitness_time_zone('Asia/Dubai') = 'Asia/Dubai', 'a real time zone is kept');
SELECT test.ok(public.fitness_time_zone('America/Argentina/Buenos_Aires') = 'America/Argentina/Buenos_Aires'
           AND public.fitness_time_zone('UTC') = 'UTC' AND public.fitness_time_zone('EST5EDT') = 'EST5EDT', 'whatever its shape');
SELECT test.ok(public.fitness_time_zone(NULL) = 'Asia/Riyadh' AND public.fitness_time_zone('') = 'Asia/Riyadh', 'none set falls back to Riyadh');
SELECT test.ok(public.fitness_time_zone('Mars/Base') = 'Asia/Riyadh' AND public.fitness_time_zone('asia/dubai') = 'Asia/Riyadh'
           AND public.fitness_time_zone(' Asia/Dubai') = 'Asia/Riyadh', 'an unknown or misspelt name falls back too');
SELECT test.ok(public.fitness_time_zone('UTC+3') = 'Asia/Riyadh' AND public.fitness_time_zone('GST') = 'Asia/Riyadh'
           AND public.fitness_time_zone('GMT0') = 'Asia/Riyadh', 'as do POSIX rules and abbreviations, which the zone list does not hold');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names AS z WHERE public.fitness_time_zone(z.name) <> z.name),
               'every listed zone is accepted');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_abbrevs AS a
                           WHERE NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names AS z WHERE z.name = a.abbrev)
                             AND public.fitness_time_zone(a.abbrev) <> 'Asia/Riyadh'),
               'and no abbreviation that is not also a listed zone');
SET LOCAL TimeZone = 'Asia/Bahrain';
SELECT public.fitness_time_zone('Pacific/Auckland');
SELECT public.fitness_time_zone('nonsense');
SELECT test.ok(current_setting('TimeZone') = 'Asia/Bahrain', 'checking a zone leaves the session''s own time zone alone');

-- ==========================================================================
-- 2. Two years of logs: a beginner who sets a record every session
-- ==========================================================================
-- p1 trains Monday, Tuesday, Thursday and Saturday (15 sets, every weight up
-- each session, so every exercise sets a record every session), visits the gym
-- on Wednesdays and Fridays, and logs four meals a day.
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000b1', 'p1@mail.dev'),
  ('00000000-0000-0000-0000-0000000000b2', 'p2@mail.dev');
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id)
SELECT id, 'tracking', 'active', 'test' FROM auth.users;
INSERT INTO public.tenants (id, name) VALUES ('bbbbbbbb-0000-4000-8000-000000000001', 'Perf Gym');
INSERT INTO public.gym_settings (tenant_id, currency, metadata)
VALUES ('bbbbbbbb-0000-4000-8000-000000000001', 'AED', '{"general": {"timezone": "Asia/Dubai"}}');
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, user_id)
VALUES ('bbbbbbbb-0000-4000-8000-0000000000e1', 'bbbbbbbb-0000-4000-8000-000000000001', 'Perf', 'One', 'p1@mail.dev', 'Std',
        current_date - 800, 'active', 'active', '00000000-0000-0000-0000-0000000000b1');

INSERT INTO public.fitness_workouts (user_id, logged_by, performed_on, title, created_at)
SELECT '00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000b1', d::date, 'Session', d::date + time '18:00'
FROM generate_series(current_date - 730, current_date, interval '1 day') AS d
WHERE extract(isodow FROM d) IN (1, 2, 4, 6);
INSERT INTO public.fitness_sets (workout_id, position, exercise, reps, weight_kg)
SELECT w.id, p, (ARRAY['Bench press', 'Squat', 'Deadlift', 'Row', 'Overhead press'])[1 + (p % 5)], 8,
       40 + (w.performed_on - (current_date - 730)) * 0.1 + p
FROM public.fitness_workouts AS w, generate_series(1, 15) AS p
WHERE w.user_id = '00000000-0000-0000-0000-0000000000b1';
INSERT INTO public.fitness_food (user_id, eaten_on, meal, name, calories, created_at)
SELECT '00000000-0000-0000-0000-0000000000b1', d::date, m, 'Meal', 500, d::date + time '12:00'
FROM generate_series(current_date - 730, current_date, interval '1 day') AS d,
     unnest(ARRAY['breakfast', 'lunch', 'dinner', 'snack']) AS m;
INSERT INTO public.attendance_events (tenant_id, member_id, occurred_at, status, direction, method, external_event_id)
SELECT 'bbbbbbbb-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-0000000000e1', (d::date + time '07:00') AT TIME ZONE 'Asia/Dubai',
       'accepted', 'check_in', 'staff', 'perf-' || d::date
FROM generate_series(current_date - 730, current_date, interval '1 day') AS d
WHERE extract(isodow FROM d) IN (3, 5);
INSERT INTO public.fitness_goals (user_id, weekly_workouts) VALUES ('00000000-0000-0000-0000-0000000000b1', 4);

-- What the log above holds.
INSERT INTO test.vals
SELECT 'expect', jsonb_build_object(
  'sessions', count(*) FILTER (WHERE extract(isodow FROM d) IN (1, 2, 4, 6)),
  'visits', count(*) FILTER (WHERE extract(isodow FROM d) IN (3, 5)),
  'days', count(*))
FROM generate_series(current_date - 730, current_date, interval '1 day') AS d;
SELECT test.ok((SELECT count(*) FROM public.fitness_sets AS s JOIN public.fitness_workouts AS w ON w.id = s.workout_id
                WHERE w.user_id = '00000000-0000-0000-0000-0000000000b1') > 4500, 'two years of sets to read');

-- Count every call from here on.
SET LOCAL track_functions = 'all';
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
INSERT INTO test.vals VALUES ('started', to_jsonb(clock_timestamp()));
INSERT INTO test.vals VALUES ('p', public.portal_progress(current_date));
INSERT INTO test.vals VALUES ('took', to_jsonb(extract(epoch FROM clock_timestamp() - (test.v('started') #>> '{}')::timestamptz)));
RESET ROLE;

SELECT test.ok((test.v('took') #>> '{}')::numeric < 3,
               format('two years of logs load well inside the 8 s timeout (took %s s)', round((test.v('took') #>> '{}')::numeric, 2)));
SELECT test.ok(test.calls('fitness_prs') = 1, 'records are worked out once (they were 14 times)');
SELECT test.ok(test.calls('fitness_workout_days') = 1, 'workout days are read once (they were 27 times)');
SELECT test.ok(test.calls('fitness_xp_facts') = 1 AND test.calls('fitness_xp') = 0, 'the history is read once and every XP range tallied from it');
SELECT test.ok(test.calls('fitness_xp_tally') = 12, 'twelve tallies: lifetime, this week, the season, 8 past seasons and last week');
SELECT test.ok(test.calls('fitness_time_zone') <= 1, 'and the gym''s time zone is checked once');

-- Same numbers as the rules give.
SELECT test.ok((test.v('p') -> 'xp_parts' ->> 'days')::integer = (test.v('expect') ->> 'days')::integer, 'every day with food counts');
SELECT test.ok((test.v('p') -> 'xp_parts' ->> 'workouts')::integer
               = (test.v('expect') ->> 'sessions')::integer + (test.v('expect') ->> 'visits')::integer,
               'every session and every gym visit counts as a workout');
SELECT test.ok((test.v('p') -> 'xp_parts' ->> 'prs')::integer = 3 * ((test.v('expect') ->> 'sessions')::integer - 1),
               'records: five a session after the first, three a day at most');
SELECT test.ok((test.v('p') ->> 'total_workouts')::integer = (test.v('expect') ->> 'sessions')::integer + (test.v('expect') ->> 'visits')::integer,
               'the workout total matches');
SELECT test.ok((test.v('p') ->> 'streak')::integer = 401, 'every day is logged, so the streak runs as far back as it looks');
SELECT test.ok(jsonb_array_length(test.v('p') -> 'recent_prs') > 0
           AND (SELECT bool_and((e ->> 'day')::date >= current_date - 13) FROM jsonb_array_elements(test.v('p') -> 'recent_prs') AS e),
               'recent records are the last two weeks''');
SELECT test.ok(test.v('p') -> 'recent_prs' -> 0 ->> 'day' >= test.v('p') -> 'recent_prs' -> -1 ->> 'day', 'newest first');
SELECT test.ok(test.v('p') -> 'new_badges' ?& ARRAY['first_workout', 'workouts_100', 'first_pr', 'streak_30', 'food_week'], 'and the badges are awarded');

-- Each XP range matches fitness_xp() over that range.
SELECT test.ok((test.v('p') ->> 'xp')::integer = (public.fitness_xp('00000000-0000-0000-0000-0000000000b1', DATE '2000-01-01', DATE '2999-12-31') ->> 'total')::integer,
               'lifetime XP matches');
SELECT test.ok((test.v('p') ->> 'xp_week')::integer
               = (public.fitness_xp('00000000-0000-0000-0000-0000000000b1', date_trunc('week', current_date)::date, DATE '2999-12-31') ->> 'total')::integer,
               'this week''s XP matches');
SELECT test.ok((test.v('p') -> 'season' ->> 'xp')::integer
               = (public.fitness_xp('00000000-0000-0000-0000-0000000000b1', (test.v('p') -> 'season' ->> 'from')::date, (test.v('p') -> 'season' ->> 'to')::date) ->> 'total')::integer,
               'the season''s XP matches');
SELECT test.ok(jsonb_array_length(test.v('p') -> 'past_seasons') = 8
           AND (SELECT bool_and((s ->> 'xp')::integer = (public.fitness_xp('00000000-0000-0000-0000-0000000000b1', (s ->> 'from')::date, (s ->> 'to')::date) ->> 'total')::integer)
                FROM jsonb_array_elements(test.v('p') -> 'past_seasons') AS s),
               'and each of the eight past seasons');
SELECT test.ok((test.v('p') -> 'last_week' ->> 'xp')::integer
               = (public.fitness_xp('00000000-0000-0000-0000-0000000000b1', (test.v('p') -> 'last_week' ->> 'from')::date, (test.v('p') -> 'last_week' ->> 'to')::date) ->> 'total')::integer
           AND (test.v('p') -> 'last_week' ->> 'workouts')::integer = 6 AND (test.v('p') -> 'last_week' ->> 'active_days')::integer = 7
           AND (test.v('p') -> 'last_week' ->> 'prs')::integer = 20 AND (test.v('p') -> 'last_week' ->> 'goal_met')::boolean,
               'last week: six workouts, seven days, twenty records and the goal met');
SELECT test.ok(public.fitness_streak('00000000-0000-0000-0000-0000000000b1', current_date) = (test.v('p') ->> 'streak')::integer,
               'the streak helper agrees');

-- Someone with nothing logged still gets an answer.
SELECT test.become('00000000-0000-0000-0000-0000000000b2');
INSERT INTO test.vals VALUES ('empty', public.portal_progress(current_date));
SELECT test.ok((test.v('empty') ->> 'xp')::integer = 0 AND (test.v('empty') ->> 'streak')::integer = 0
           AND test.v('empty') -> 'past_seasons' = '[]'::jsonb AND test.v('empty') -> 'recent_prs' = '[]'::jsonb
           AND (test.v('empty') -> 'last_week' ->> 'goal_met')::boolean = false, 'an empty log is all zeros');
RESET ROLE;

-- ==========================================================================
-- 3. The helpers stay internal
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.expect_err($q$SELECT * FROM public.fitness_xp_facts(auth.uid(), current_date - 7, current_date)$q$, '42501', NULL, 'the facts are not callable');
SELECT test.expect_err($q$SELECT public.fitness_time_zone('Asia/Dubai')$q$, '42501', NULL, 'nor the zone check');
RESET ROLE;
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('fitness_time_zone', 'fitness_streak_count', 'fitness_xp_facts', 'fitness_xp_tally')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
), 'no browser role can run the new helpers');
SELECT test.ok(has_function_privilege('authenticated', 'public.portal_progress(date)', 'EXECUTE')
           AND NOT has_function_privilege('anon', 'public.portal_progress(date)', 'EXECUTE'), 'portal_progress stays for signed-in people only');
SELECT test.ok((SELECT provolatile = 'v' FROM pg_proc WHERE oid = 'public.portal_progress(date)'::regprocedure),
               'portal_progress stays VOLATILE (it records goal weeks and badges)');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
