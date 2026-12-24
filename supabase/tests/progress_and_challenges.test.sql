-- Tests for 20261216090000_progress_and_challenges.sql (MTDRB Go streaks,
-- weekly goal, records, XP, badges and community challenges).
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/progress_and_challenges.test.sql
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

CREATE FUNCTION test.v(p_k text) RETURNS jsonb
LANGUAGE sql AS $$ SELECT v FROM test.vals WHERE k = p_k $$;

-- A Monday ten weeks back: fixed weekdays for the streak and record checks.
CREATE FUNCTION test.m() RETURNS date
LANGUAGE sql AS $$ SELECT date_trunc('week', current_date - 70)::date $$;

-- Logs made directly, entered on the day itself (or p_late days after it).
CREATE FUNCTION test.food(p_user uuid, p_day date, p_late integer DEFAULT 0) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.fitness_food (user_id, eaten_on, meal, name, calories, created_at)
  VALUES (p_user, p_day, 'lunch', 'Rice', 500, p_day + time '12:00' + make_interval(days => p_late));
$$;

CREATE FUNCTION test.workout(p_user uuid, p_day date, p_late integer DEFAULT 0) RETURNS uuid
LANGUAGE sql AS $$
  INSERT INTO public.fitness_workouts (user_id, logged_by, performed_on, created_at)
  VALUES (p_user, p_user, p_day, p_day + time '12:00' + make_interval(days => p_late))
  RETURNING id;
$$;

CREATE FUNCTION test.lift(p_workout uuid, p_position integer, p_exercise text, p_reps integer, p_kg numeric) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.fitness_sets (workout_id, position, exercise, reps, weight_kg) VALUES (p_workout, p_position, p_exercise, p_reps, p_kg);
$$;

CREATE FUNCTION test.challenge(p_community uuid, p_title text) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT c FROM jsonb_array_elements(public.community_challenge_list(p_community)) AS c WHERE c ->> 'title' = p_title
$$;

-- --------------------------------------------------------------------------
-- Fixtures: owner o1; customers c1, c2; streak and record people d1..d3;
-- outsider x9. Delta PT (a trainer) has c1 as a linked client.
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'o1@mail.dev', '{"first_name":"Omar","last_name":"Haddad"}'),
  ('00000000-0000-0000-0000-0000000000c1', 'c1@mail.dev', '{"first_name":"Lina","last_name":"Farouk"}'),
  ('00000000-0000-0000-0000-0000000000c2', 'c2@mail.dev', '{"first_name":"Sara","last_name":"Nasser"}'),
  ('00000000-0000-0000-0000-0000000000d1', 'd1@mail.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000d2', 'd2@mail.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000d3', 'd3@mail.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000e9', 'x9@mail.dev', '{"first_name":"Xavier"}'),
  ('00000000-0000-0000-0000-0000000000e1', 'e1@mail.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000f1', 'coach@delta.dev', '{}');

-- Everyone here has bought the tracking unlock (20261218090000; tested in tracking_unlock.test.sql).
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id)
SELECT id, 'tracking', 'active', 'test' FROM auth.users;

INSERT INTO public.tenants (id, name, kind) VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Delta PT', 'trainer');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000f1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'admin');
SELECT test.as_service();
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, user_id) VALUES
  ('22222222-0000-0000-0000-0000000000c1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Lina', 'Farouk', 'c1@mail.dev', 'PT', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000c1');
RESET ROLE;

-- ==========================================================================
-- 1. Streaks: one rest day a week, today does not count against you
-- ==========================================================================
-- d1: every day of week W (Mon..Sun) and Mon..Wed of the next week.
SELECT test.food('00000000-0000-0000-0000-0000000000d1', test.m() + i) FROM generate_series(0, 9) AS i;
SELECT test.ok(public.fitness_streak('00000000-0000-0000-0000-0000000000d1', test.m() + 10) = 10, 'ten days in a row, today (Thursday) still empty');
SELECT test.ok(public.fitness_streak('00000000-0000-0000-0000-0000000000d1', test.m() + 9) = 10, 'today counts once logged');
DELETE FROM public.fitness_food WHERE user_id = '00000000-0000-0000-0000-0000000000d1' AND eaten_on = test.m() + 8;
SELECT test.ok(public.fitness_streak('00000000-0000-0000-0000-0000000000d1', test.m() + 10) = 9, 'one missed day in a week is a rest day');
DELETE FROM public.fitness_food WHERE user_id = '00000000-0000-0000-0000-0000000000d1' AND eaten_on = test.m() + 7;
SELECT test.ok(public.fitness_streak('00000000-0000-0000-0000-0000000000d1', test.m() + 10) = 1, 'a second missed day in the same week ends it');
SELECT test.ok(public.fitness_streak('00000000-0000-0000-0000-0000000000d1', test.m() + 7) = 7, 'an empty today before a full week keeps the week');
SELECT test.ok(public.fitness_streak('00000000-0000-0000-0000-0000000000d1', test.m() - 20) = 0, 'no log, no streak');

-- d2: Mon..Sat of W, then Tue and Wed: the rest days fall in different weeks.
SELECT test.food('00000000-0000-0000-0000-0000000000d2', test.m() + i) FROM generate_series(0, 5) AS i;
SELECT test.food('00000000-0000-0000-0000-0000000000d2', test.m() + 8);
SELECT test.food('00000000-0000-0000-0000-0000000000d2', test.m() + 9);
SELECT test.ok(public.fitness_streak('00000000-0000-0000-0000-0000000000d2', test.m() + 10) = 8, 'a rest day in each of two weeks keeps the streak');
SELECT test.food('00000000-0000-0000-0000-0000000000d2', test.m() + 7, 30);
SELECT test.ok(public.fitness_streak('00000000-0000-0000-0000-0000000000d2', test.m() + 10) = 8, 'a day logged a month late does not count');
SELECT test.food('00000000-0000-0000-0000-0000000000d2', test.m() + 7, 7);
SELECT test.ok(public.fitness_streak('00000000-0000-0000-0000-0000000000d2', test.m() + 10) = 9, 'a day logged within 7 days does');

-- ==========================================================================
-- 2. Personal records and XP (d3)
-- ==========================================================================
SELECT test.lift(test.workout('00000000-0000-0000-0000-0000000000d3', test.m()), 1, 'Bench', 5, 60);
SELECT test.lift(test.workout('00000000-0000-0000-0000-0000000000d3', test.m() + 2), 1, 'bench ', 3, 70);
SELECT test.lift(test.workout('00000000-0000-0000-0000-0000000000d3', test.m() + 4), 1, 'Bench', 8, 65);
SELECT test.lift(test.workout('00000000-0000-0000-0000-0000000000d3', test.m() + 7), 1, 'BENCH', 5, 70);
INSERT INTO test.ids VALUES ('d3w9', test.workout('00000000-0000-0000-0000-0000000000d3', test.m() + 9));
SELECT test.lift(test.id('d3w9'), 1, 'Bench', 3, 80);
SELECT test.lift(test.id('d3w9'), 2, 'Bench', 5, 80);
SELECT test.lift(test.workout('00000000-0000-0000-0000-0000000000d3', test.m() + 11), 1, 'Squat', 5, 100);
SELECT test.lift(test.workout('00000000-0000-0000-0000-0000000000d3', test.m() + 14, 30), 1, 'Bench', 1, 90);
SELECT test.lift(test.workout('00000000-0000-0000-0000-0000000000d3', test.m() + 16), 1, 'Bench', 2, 85);
SELECT test.workout('00000000-0000-0000-0000-0000000000d3', test.m() + 18) FROM generate_series(1, 3);

SELECT test.ok((SELECT count(*) FROM public.fitness_prs('00000000-0000-0000-0000-0000000000d3')) = 2,
               'records: beating every earlier day, not the first time, not a tie, not a late log, not under a late log');
SELECT test.ok(EXISTS (SELECT 1 FROM public.fitness_prs('00000000-0000-0000-0000-0000000000d3') AS p
                       WHERE p.day = test.m() + 2 AND p.weight_kg = 70 AND p.reps = 3), 'exercise names match whatever the case and spaces');
SELECT test.ok(EXISTS (SELECT 1 FROM public.fitness_prs('00000000-0000-0000-0000-0000000000d3') AS p
                       WHERE p.day = test.m() + 9 AND p.weight_kg = 80 AND p.reps = 5 AND p.exercise = 'Bench'), 'a record keeps its best set at that weight');

INSERT INTO test.vals VALUES ('d3xp', public.fitness_xp('00000000-0000-0000-0000-0000000000d3', test.m(), test.m() + 20));
SELECT test.ok((test.v('d3xp') ->> 'days')::integer = 8, 'XP counts days logged in time');
SELECT test.ok((test.v('d3xp') ->> 'workouts')::integer = 9, 'and workouts, two a day at most');
SELECT test.ok((test.v('d3xp') ->> 'prs')::integer = 2, 'and records');
SELECT test.ok((test.v('d3xp') ->> 'total')::integer = 8 * 10 + 9 * 20 + 2 * 30, 'XP adds up');
SELECT test.ok((public.fitness_xp('00000000-0000-0000-0000-0000000000d3', test.m(), test.m() + 6) ->> 'total')::integer = 3 * 10 + 3 * 20 + 1 * 30,
               'XP can be counted for a week');

-- ==========================================================================
-- 3. The weekly goal and portal_progress (c1)
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
INSERT INTO test.vals VALUES ('p0', public.portal_progress(current_date));
SELECT test.ok((test.v('p0') ->> 'streak')::integer = 0 AND (test.v('p0') ->> 'xp')::integer = 0
               AND jsonb_array_length(test.v('p0') -> 'badges') = 0 AND jsonb_array_length(test.v('p0') -> 'new_badges') = 0,
               'a new customer starts at zero');
SELECT test.ok(test.v('p0') ->> 'weekly_goal' IS NULL, 'with no weekly goal');
SELECT test.expect_err($$SELECT public.portal_progress(current_date + 3)$$, '22023', 'today', 'the phone''s date must be about today');
SELECT test.expect_err($$SELECT public.portal_progress(NULL)$$, '22023', 'today', 'and given');
SELECT test.expect_err($$SELECT public.portal_weekly_goal_set(0)$$, '22023', '1 to 14', 'a goal is at least one workout');
SELECT test.expect_err($$SELECT public.portal_weekly_goal_set(15)$$, '22023', '1 to 14', 'and at most 14');
SELECT public.portal_weekly_goal_set(2);
SELECT test.ok((public.portal_progress(current_date) ->> 'weekly_goal')::integer = 2, 'the goal is kept');

-- One own workout and one the coach logged with the linked membership.
RESET ROLE;
SELECT test.workout('00000000-0000-0000-0000-0000000000c1', current_date);
INSERT INTO public.fitness_workouts (tenant_id, member_id, logged_by, performed_on) VALUES
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '22222222-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000f1', current_date);

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
INSERT INTO test.vals VALUES ('p1', public.portal_progress(current_date));
SELECT test.ok((test.v('p1') ->> 'week_workouts')::integer = 2, 'a workout the coach logged with you counts too');
SELECT test.ok(test.v('p1') -> 'week_days' = jsonb_build_array(jsonb_build_object('day', current_date, 'workouts', 2)),
               'and the days of the week say where the number comes from');
SELECT test.ok((test.v('p1') ->> 'goal_met_now')::boolean, 'meeting the weekly goal is reported once');
SELECT test.ok(test.v('p1') -> 'new_badges' = '["first_workout", "weekly_goal"]'::jsonb, 'and the badges it earned');
SELECT test.ok((test.v('p1') ->> 'xp')::integer = 10 + 2 * 20 + 50, 'XP: the day, two workouts and the goal');
SELECT test.ok((test.v('p1') ->> 'xp_week')::integer = 100, 'all of it this week');
SELECT test.ok((test.v('p1') ->> 'streak')::integer >= 1 AND (test.v('p1') ->> 'total_workouts')::integer = 2, 'today starts a streak');
INSERT INTO test.vals VALUES ('p2', public.portal_progress(current_date));
SELECT test.ok(NOT (test.v('p2') ->> 'goal_met_now')::boolean AND jsonb_array_length(test.v('p2') -> 'new_badges') = 0,
               'nothing is new the second time');
SELECT test.ok(jsonb_array_length(test.v('p2') -> 'badges') = 2, 'earned badges are listed');

SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok((public.portal_progress(current_date) ->> 'xp')::integer = 0
           AND (public.portal_progress(current_date) ->> 'week_workouts')::integer = 0
           AND public.portal_progress(current_date) -> 'week_days' = '[]'::jsonb, 'another customer sees none of it');

-- Deleting a log takes its XP away; a week's goal, once met, stays met.
RESET ROLE;
DELETE FROM public.fitness_workouts WHERE user_id = '00000000-0000-0000-0000-0000000000c1';
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((public.portal_progress(current_date) ->> 'xp')::integer = 10 + 20 + 50, 'a deleted workout takes its XP with it');

-- Last week: two workouts on its Wednesday meet the goal of 2.
RESET ROLE;
SELECT test.workout('00000000-0000-0000-0000-0000000000c1', date_trunc('week', current_date)::date - 5) FROM generate_series(1, 2);
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
INSERT INTO test.vals VALUES ('p3', public.portal_progress(current_date));
SELECT test.ok((test.v('p3') -> 'last_week' ->> 'workouts')::integer = 2 AND (test.v('p3') -> 'last_week' ->> 'active_days')::integer = 1,
               'last week''s recap counts its workouts and days');
SELECT test.ok((test.v('p3') -> 'last_week' ->> 'goal_met')::boolean, 'and records its goal as met');
SELECT test.ok((test.v('p3') -> 'last_week' ->> 'xp')::integer = 10 + 40 + 50, 'with its XP');
SELECT test.ok((test.v('p3') ->> 'xp')::integer = 80 + 100, 'which adds to the total');
SELECT test.ok((test.v('p3') -> 'last_week' ->> 'from')::date = date_trunc('week', current_date)::date - 7, 'last week is Monday to Sunday');

-- ==========================================================================
-- 4. Events count once attended (one a day)
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
INSERT INTO test.ids VALUES ('club', public.community_create('Corniche Runners', 'Saturday long runs', 'Manama', 'BH', false));
INSERT INTO test.ids VALUES ('run1', public.community_post_save(NULL, test.id('club'), 'event', 'Saturday run', 'Meet at the gate', now() + interval '1 hour', NULL, 'Corniche', 20));
INSERT INTO test.ids VALUES ('run2', public.community_post_save(NULL, test.id('club'), 'event', 'Cool-down walk', 'After the run', now() + interval '2 hours', NULL, 'Corniche', NULL));
RESET ROLE;
INSERT INTO test.vals VALUES ('code', to_jsonb((SELECT join_code FROM public.communities WHERE id = test.id('club'))));
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.community_join_with_code(test.v('code') #>> '{}');
SELECT public.community_rsvp(test.id('run1'), true);
SELECT public.community_rsvp(test.id('run2'), true);
SELECT test.ok((public.portal_progress(current_date) ->> 'xp')::integer = 180, 'an event counts only once it has happened');
RESET ROLE;
UPDATE public.community_posts SET starts_at = now() - interval '90 minutes' WHERE id IN (test.id('run1'), test.id('run2'));
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
INSERT INTO test.vals VALUES ('p4', public.portal_progress(current_date));
SELECT test.ok(test.v('p4') -> 'new_badges' = '["first_event"]'::jsonb, 'going to an event earns a badge');
SELECT test.ok((test.v('p4') ->> 'xp')::integer = 180 + 40, 'two events on one day count once');

-- ==========================================================================
-- 5. Challenges
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT public.community_join_with_code(test.v('code') #>> '{}');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err(format($$SELECT public.community_challenge_save(NULL, %L, 'Move more', 'workouts', 2, current_date, current_date + 7)$$, test.id('club')),
                       '42501', 'admins', 'a member cannot set a challenge');

SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.expect_err(format($$SELECT public.community_challenge_save(NULL, %L, 'X', 'workouts', 2, current_date, current_date + 7)$$, test.id('club')), '22023', '2 to 80', 'a challenge needs a name');
SELECT test.expect_err(format($$SELECT public.community_challenge_save(NULL, %L, 'Heavy', 'kg', 2, current_date, current_date + 7)$$, test.id('club')), '22023', 'workouts or active days', 'it counts workouts or active days');
SELECT test.expect_err(format($$SELECT public.community_challenge_save(NULL, %L, 'Zero', 'workouts', 0, current_date, current_date + 7)$$, test.id('club')), '22023', '1 to 1000', 'a target is at least 1');
SELECT test.expect_err(format($$SELECT public.community_challenge_save(NULL, %L, 'Backwards', 'workouts', 2, current_date, current_date - 1)$$, test.id('club')), '22023', 'end date after', 'it ends after it starts');
SELECT test.expect_err(format($$SELECT public.community_challenge_save(NULL, %L, 'Forever', 'workouts', 2, current_date, current_date + 100)$$, test.id('club')), '22023', '3 months', 'and lasts 3 months at most');
SELECT test.expect_err(format($$SELECT public.community_challenge_save(NULL, %L, 'Every day', 'active_days', 9, current_date, current_date + 6)$$, test.id('club')), '22023', 'more days than', 'a day target fits the dates');
SELECT test.expect_err(format($$SELECT public.community_challenge_save(NULL, %L, 'Too late', 'workouts', 2, current_date - 9, current_date - 2)$$, test.id('club')), '22023', 'has not passed', 'a new challenge has not ended');
INSERT INTO test.ids VALUES ('dec', public.community_challenge_save(NULL, test.id('club'), '  December workouts ', 'workouts', 2, current_date - 3, current_date + 10));

SELECT test.become('00000000-0000-0000-0000-0000000000e9');
SELECT test.expect_err(format('SELECT public.community_challenge_list(%L)', test.id('club')), 'P0002', 'not found', 'an outsider cannot see a private community''s challenges');
SELECT test.expect_err(format('SELECT public.community_challenge_join(%L, true)', test.id('dec')), '42501', 'Join the community', 'or join them');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.community_challenge_join(test.id('dec'), true);
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT public.community_challenge_join(test.id('dec'));
RESET ROLE;
SELECT test.workout('00000000-0000-0000-0000-0000000000c2', current_date) FROM generate_series(1, 2);

SELECT test.become('00000000-0000-0000-0000-0000000000c2');
INSERT INTO test.vals VALUES ('ch1', test.challenge(test.id('club'), 'December workouts'));
SELECT test.ok((test.v('ch1') ->> 'participants')::integer = 2 AND (test.v('ch1') ->> 'joined')::boolean, 'names are trimmed and both are in');
SELECT test.ok((test.v('ch1') ->> 'my_progress')::integer = 2 AND (test.v('ch1') ->> 'my_rank')::integer = 1, 'my count and place');
SELECT test.ok((test.v('ch1') ->> 'finishers')::integer = 1, 'reaching the target finishes it');
SELECT test.ok(test.v('ch1') -> 'leaderboard' -> 0 = '{"rank": 1, "name": null, "progress": 2, "is_me": true}'::jsonb,
               'a hidden name stays hidden, even on top');
SELECT test.ok(test.v('ch1') -> 'leaderboard' -> 1 = '{"rank": 2, "name": "Lina F.", "progress": 1, "is_me": false}'::jsonb,
               'a shown name shows, with the coach''s workout counted');
SELECT test.ok(NOT (test.v('ch1') ->> 'show_name')::boolean, 'my choice comes back');

SELECT test.become('00000000-0000-0000-0000-0000000000a1');
INSERT INTO test.vals VALUES ('ch2', test.challenge(test.id('club'), 'December workouts'));
SELECT test.ok(NOT (test.v('ch2') ->> 'joined')::boolean AND test.v('ch2') ->> 'my_rank' IS NULL, 'the owner is not in it until they join');
SELECT test.ok(test.v('ch2') -> 'leaderboard' -> 0 ->> 'name' IS NULL, 'and sees no hidden name either');

SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT public.community_challenge_join(test.id('dec'), true);
SELECT test.ok(test.challenge(test.id('club'), 'December workouts') -> 'leaderboard' -> 0 ->> 'name' = 'Sara N.', 'a name can be shown later');
INSERT INTO test.vals VALUES ('p5', public.portal_progress(current_date));
SELECT test.ok(test.v('p5') -> 'new_badges' ? 'first_challenge', 'finishing a challenge earns a badge');
SELECT test.ok((test.v('p5') ->> 'xp')::integer = 10 + 40 + 100, 'and 100 XP');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.community_challenge_leave(test.id('dec'));
SELECT test.ok((test.challenge(test.id('club'), 'December workouts') ->> 'participants')::integer = 1
           AND NOT (test.challenge(test.id('club'), 'December workouts') ->> 'joined')::boolean, 'leaving a challenge takes you off it');
SELECT public.community_challenge_join(test.id('dec'), true);

-- A second finished challenge in the same week adds no more XP.
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
INSERT INTO test.ids VALUES ('quick', public.community_challenge_save(NULL, test.id('club'), 'Quick one', 'active_days', 1, current_date - 1, current_date + 10));
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT public.community_challenge_join(test.id('quick'));
RESET ROLE;
SELECT test.ok((public.fitness_xp('00000000-0000-0000-0000-0000000000c2', DATE '2000-01-01', DATE '2999-12-31') ->> 'challenges')::integer = 1,
               'challenges ending the same week count once');

-- Ended challenges cannot be joined; they stay listed for 30 days.
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
INSERT INTO test.ids VALUES ('old', public.community_challenge_save(NULL, test.id('club'), 'November days', 'active_days', 5, current_date, current_date + 6));
RESET ROLE;
UPDATE public.community_challenges SET starts_on = current_date - 20, ends_on = current_date - 10 WHERE id = test.id('old');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err(format('SELECT public.community_challenge_join(%L)', test.id('old')), '55000', 'ended', 'an ended challenge cannot be joined');
SELECT test.ok((public.community_challenge_list(test.id('club')) -> -1 ->> 'title') = 'November days', 'ended challenges come last');

-- Editing and deleting.
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT public.community_challenge_save(test.id('dec'), test.id('club'), 'December sessions', 'workouts', 3, current_date - 3, current_date + 10);
SELECT test.ok((test.challenge(test.id('club'), 'December sessions') ->> 'finishers')::integer = 0, 'a raised target is not finished yet');
SELECT test.expect_err(format($$SELECT public.community_challenge_save(%L, %L, 'Elsewhere', 'workouts', 3, current_date, current_date + 3)$$, gen_random_uuid(), test.id('club')),
                       'P0002', 'not found', 'only an existing challenge can be edited');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err(format('SELECT public.community_challenge_delete(%L)', test.id('quick')), '42501', 'admins', 'a member cannot delete a challenge');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.expect_err(format('SELECT public.community_challenge_delete(%L)', gen_random_uuid()), 'P0002', 'not found', 'a missing challenge is not found');
SELECT public.community_challenge_delete(test.id('quick'));
SELECT test.ok(test.challenge(test.id('club'), 'Quick one') IS NULL, 'an admin can delete a challenge');

-- Leaving or being removed from the community takes you out of its challenges.
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.community_leave(test.id('club'));
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT public.community_remove_member(test.id('club'), '00000000-0000-0000-0000-0000000000c2');
RESET ROLE;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.community_challenge_entries
                           WHERE user_id IN ('00000000-0000-0000-0000-0000000000c1', '00000000-0000-0000-0000-0000000000c2')),
               'leaving or removal clears your challenge entries');

-- ==========================================================================
-- 6. Seasons: calendar quarters, with the past ones that had any XP
-- ==========================================================================
-- e1: one workout today, two on one day of last season, one two seasons back.
SELECT test.workout('00000000-0000-0000-0000-0000000000e1', current_date);
SELECT test.workout('00000000-0000-0000-0000-0000000000e1', date_trunc('quarter', current_date)::date - 10) FROM generate_series(1, 2);
SELECT test.workout('00000000-0000-0000-0000-0000000000e1', date_trunc('quarter', current_date)::date - 100);
SELECT test.become('00000000-0000-0000-0000-0000000000e1');
INSERT INTO test.vals VALUES ('s0', public.portal_progress(current_date));
SELECT test.ok((test.v('s0') -> 'season' ->> 'from')::date = date_trunc('quarter', current_date)::date
           AND (test.v('s0') -> 'season' ->> 'to')::date = (date_trunc('quarter', current_date) + interval '3 months' - interval '1 day')::date,
               'this season is this quarter');
SELECT test.ok((test.v('s0') -> 'season' ->> 'xp')::integer = 30, 'its XP counts only this quarter');
SELECT test.ok((test.v('s0') ->> 'xp')::integer = 30 + 50 + 30, 'lifetime XP counts everything');
SELECT test.ok(jsonb_array_length(test.v('s0') -> 'past_seasons') = 2, 'past seasons with no XP are left out');
SELECT test.ok((test.v('s0') -> 'past_seasons' -> 0 ->> 'from')::date = (date_trunc('quarter', current_date) - interval '3 months')::date
           AND (test.v('s0') -> 'past_seasons' -> 0 ->> 'to')::date = date_trunc('quarter', current_date)::date - 1
           AND (test.v('s0') -> 'past_seasons' -> 0 ->> 'xp')::integer = 50, 'last season comes first, with its own XP');
SELECT test.ok((test.v('s0') -> 'past_seasons' -> 1 ->> 'xp')::integer = 30, 'then the one before');

-- ==========================================================================
-- 7. Closed to the browser
-- ==========================================================================
SELECT test.become_anon();
SELECT test.expect_err($$SELECT public.portal_progress(current_date)$$, '42501', NULL, 'anon cannot read progress');
SELECT test.expect_err(format('SELECT public.community_challenge_list(%L)', test.id('club')), '42501', NULL, 'or challenges');
RESET ROLE;
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('portal_progress', 'portal_weekly_goal_set', 'community_challenge_save', 'community_challenge_delete',
                      'community_challenge_join', 'community_challenge_leave', 'community_challenge_list',
                      'fitness_active_days', 'fitness_workout_count', 'fitness_streak', 'fitness_prs', 'fitness_xp',
                      'community_challenge_progress', 'community_members_challenge_cleanup')
    AND has_function_privilege('anon', p.oid, 'EXECUTE')
), 'anon can run none of the new functions');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('fitness_active_days', 'fitness_workout_count', 'fitness_streak', 'fitness_prs', 'fitness_xp',
                      'community_challenge_progress', 'community_members_challenge_cleanup')
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
), 'the helpers are internal');
SELECT test.ok(NOT has_table_privilege('authenticated', 'public.fitness_badges', 'SELECT')
           AND NOT has_table_privilege('authenticated', 'public.fitness_goal_weeks', 'INSERT')
           AND NOT has_table_privilege('authenticated', 'public.community_challenges', 'SELECT')
           AND NOT has_table_privilege('anon', 'public.community_challenge_entries', 'SELECT'), 'the tables are closed to the browser');
SELECT test.ok((SELECT bool_and(c.relrowsecurity) FROM pg_class AS c
                WHERE c.relnamespace = 'public'::regnamespace
                  AND c.relname IN ('fitness_badges', 'fitness_goal_weeks', 'community_challenges', 'community_challenge_entries')),
               'row level security is on for every new table');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
