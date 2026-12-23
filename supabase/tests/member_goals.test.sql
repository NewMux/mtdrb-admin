-- Tests for 20270101090000_member_goals.sql: staff-kept member goals and
-- measurements, their progress (weight and sessions), the history, the shared
-- view's profile summary and goal, the customer's read, the dashboard counts,
-- the intake mapping, permissions, isolation and the entitlement.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/member_goals.test.sql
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

CREATE FUNCTION test.rls_refused(p_sql text) RETURNS boolean
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN insufficient_privilege THEN
  RETURN true;
END;
$$;

-- --------------------------------------------------------------------------
-- Fixtures
--   Alpha Gym (entitled, time zone UTC): a1 admin, a2 employee with a custom
--     role without members.manage; members m1 (linked to customer c1),
--     m2 and m3 (intake goals in metadata, see section 9).
--   Bravo Gym (not entitled): b1 admin, member mb.
--   c1: customer linked to m1, with a fitness profile and their own goal.
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000a2', 'desk@alpha.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000b1', 'admin@bravo.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000c1', 'c1@mail.dev', '{}');
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'tracking', 'active', 'test');
INSERT INTO public.tenants (id, name) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Gym'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'Bravo Gym');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000a2', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  ('00000000-0000-0000-0000-0000000000b1', 'bbbbbbbb-0000-0000-0000-000000000001', 'admin');
INSERT INTO public.gym_settings (tenant_id, currency, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'BHD', '{"general": {"timezone": "UTC"}}'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'BHD', '{"general": {"timezone": "UTC"}}');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end)
VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'active', 'pro', 30, 'USD', 'apple', 'rc_a', now() + interval '20 days');
SELECT set_config('request.jwt.claims', '', true);
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, user_id, metadata) VALUES
  ('11111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'One', 'c1@mail.dev', 'basic', current_date - 100, 'active', 'active', '00000000-0000-0000-0000-0000000000c1', '{}'),
  ('11111111-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'Two', 'm2@a.dev', 'basic', current_date - 50, 'active', 'active', NULL, '{}'),
  ('11111111-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'Three', 'm3@a.dev', 'basic', current_date - 50, 'active', 'active', NULL, '{}'),
  ('22222222-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', 'B', 'One', 'mb@b.dev', 'basic', current_date, 'active', 'active', NULL, '{}');

-- A custom role on the employee tier without members.manage.
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
CREATE TEMP TABLE r_desk AS SELECT public.staff_role_save(NULL, 'Cashier', 'employee', ARRAY['pos.use']) AS r;
SELECT public.staff_set_role('00000000-0000-0000-0000-0000000000a2', 'employee', (SELECT (r->>'id')::uuid FROM r_desk));
RESET ROLE;

-- ==========================================================================
-- 1. Setting a goal: checks and safe limits
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.expect_err($q$SELECT public.member_main_goal_save('11111111-0000-0000-0000-000000000002', 'get_huge')$q$, '22023', 'Pick a goal', 'an unknown goal type is refused');
SELECT test.expect_err($q$SELECT public.member_main_goal_save('11111111-0000-0000-0000-000000000002', 'lose_weight', 20)$q$, '22023', '30 to 300', 'a target weight is 30-300 kg');
SELECT test.expect_err($q$SELECT public.member_main_goal_save('11111111-0000-0000-0000-000000000002', 'endurance', NULL, NULL, 20)$q$, '22023', '1 to 14', 'sessions a week is 1-14');
SELECT test.expect_err($q$SELECT public.member_main_goal_save('11111111-0000-0000-0000-000000000002', 'endurance', NULL, NULL, 3, repeat('x', 501))$q$, '22023', '500 characters', 'a note is bounded');
SELECT test.expect_err($q$SELECT public.member_main_goal_save('11111111-0000-0000-0000-000000000002', 'endurance', NULL, current_date)$q$, '22023', 'five years', 'a new target date is in the future');
SELECT test.expect_err($q$SELECT public.member_main_goal_save('11111111-0000-0000-0000-000000000002', 'lose_weight', 90, NULL, NULL, NULL, 85)$q$, '22023', 'below the starting weight', 'a loss target is below the start');
SELECT test.expect_err($q$SELECT public.member_main_goal_save('11111111-0000-0000-0000-000000000002', 'gain_muscle', 80, NULL, NULL, NULL, 85)$q$, '22023', 'above the starting weight', 'a gain target is above the start');
-- 10 kg in 4 weeks from 90 kg is 2.5 kg a week: refused (at most 0.9 kg, 1% of 90).
SELECT test.expect_err($q$SELECT public.member_main_goal_save('11111111-0000-0000-0000-000000000002', 'lose_weight', 80, current_date + 28, NULL, NULL, 90)$q$, '22023', 'at most 0.9 kg a week', 'an unsafe loss pace is refused');
SELECT test.expect_err($q$SELECT public.member_main_goal_save('11111111-0000-0000-0000-000000000002', 'gain_muscle', 80, current_date + 28, NULL, NULL, 70)$q$, '22023', 'at most 0.35 kg a week', 'an unsafe gain pace is refused');
SELECT test.expect_err($q$SELECT public.member_main_goal_save('99999999-0000-0000-0000-000000000009', 'endurance')$q$, 'P0002', 'Member not found', 'an unknown member');
SELECT test.expect_err($q$SELECT public.member_main_goal_save('22222222-0000-0000-0000-000000000001', 'endurance')$q$, 'P0002', 'Member not found', 'another business''s member is not found');

-- 10 kg in 20 weeks (0.5 kg a week) is fine.
SELECT test.put('g1', public.member_main_goal_save('11111111-0000-0000-0000-000000000002', 'lose_weight', 80, current_date + 140, 3, 'Cut for the summer', 90));
SELECT test.ok(test.v('g1') ->> 'goal_type' = 'lose_weight' AND test.v('g1') ->> 'status' = 'active'
           AND (test.v('g1') ->> 'start_weight_kg')::numeric = 90 AND (test.v('g1') ->> 'started_on')::date = current_date
           AND test.v('g1') ->> 'notes' = 'Cut for the summer', 'a safe weight-loss goal is saved');
SELECT test.ok(test.v('g1') -> 'progress' ->> 'kind' = 'weight' AND test.v('g1') -> 'progress' ->> 'status' = 'not_enough_data',
               'a new weight goal has no data yet');
-- The same type updates in place; the start weight stays when not given.
SELECT test.put('g1b', public.member_main_goal_save('11111111-0000-0000-0000-000000000002', 'lose_weight', 82, current_date + 140, 4));
SELECT test.ok(test.v('g1b') ->> 'id' = test.v('g1') ->> 'id' AND (test.v('g1b') ->> 'target_weight_kg')::numeric = 82
           AND (test.v('g1b') ->> 'start_weight_kg')::numeric = 90 AND test.v('g1b') ->> 'notes' = '', 'the same goal type is updated, not duplicated');
RESET ROLE;
SELECT test.ok((SELECT count(*) FROM public.member_main_goals WHERE member_id = '11111111-0000-0000-0000-000000000002') = 1, 'still one goal row');

-- ==========================================================================
-- 2. Progress of a weight goal
-- ==========================================================================
-- Started 70 days ago at 90 kg, target 80 kg in 140 days: halfway expects 50%.
UPDATE public.member_main_goals SET started_on = current_date - 70, target_date = current_date + 70, target_weight_kg = 80
WHERE member_id = '11111111-0000-0000-0000-000000000002';
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT public.member_body_check_save('11111111-0000-0000-0000-000000000002', current_date - 60, 89);
SELECT test.put('m', public.member_body_check_save('11111111-0000-0000-0000-000000000002', current_date, 85.5, 24, 34, 90, 'inbody', 'Morning'));
SELECT test.ok((test.v('m') ->> 'weight_kg')::numeric = 85.5 AND test.v('m') ->> 'source' = 'inbody' AND (test.v('m') ->> 'muscle_mass_kg')::numeric = 34,
               'a measurement is saved');
SELECT test.put('p', public.member_progress('11111111-0000-0000-0000-000000000002'));
-- (90 - 85.5) / (90 - 80) = 45%; expected 50%; 45 >= 40, so on track.
SELECT test.ok((test.v('p') -> 'goal' -> 'progress' ->> 'percent')::integer = 45
           AND (test.v('p') -> 'goal' -> 'progress' ->> 'expected_percent')::integer = 50
           AND test.v('p') -> 'goal' -> 'progress' ->> 'status' = 'on_track'
           AND (test.v('p') -> 'goal' -> 'progress' ->> 'change_kg')::numeric = -4.5
           AND (test.v('p') -> 'goal' -> 'progress' ->> 'remaining_kg')::numeric = -5.5, 'within 10 points of the line is on track');
-- 4.5 kg in 70 days = 0.45 kg a week; 5.5 kg to go is 13 weeks.
SELECT test.ok((test.v('p') -> 'goal' -> 'progress' ->> 'rate_kg_week')::numeric = -0.45
           AND (test.v('p') -> 'goal' -> 'progress' ->> 'projected_date')::date = current_date + 86, 'a rate and a projected date');
SELECT test.ok(jsonb_array_length(test.v('p') -> 'measurements') = 2 AND test.v('p') -> 'measurements' -> 0 ->> 'day' = current_date::text,
               'measurements come newest first');
-- Correcting the day replaces it.
SELECT public.member_body_check_save('11111111-0000-0000-0000-000000000002', current_date, 87.5);
SELECT test.put('p', public.member_progress('11111111-0000-0000-0000-000000000002'));
SELECT test.ok(jsonb_array_length(test.v('p') -> 'measurements') = 2 AND test.v('p') -> 'measurements' -> 0 ->> 'body_fat_pct' IS NULL
           AND test.v('p') -> 'goal' -> 'progress' ->> 'status' = 'behind', 'one measurement a day; 25% against 50% is behind');
SELECT public.member_body_check_save('11111111-0000-0000-0000-000000000002', current_date, 91);
SELECT test.ok(public.member_progress('11111111-0000-0000-0000-000000000002') -> 'goal' -> 'progress' ->> 'status' = 'moving_away', 'a kilo the wrong way is moving away');
SELECT public.member_body_check_save('11111111-0000-0000-0000-000000000002', current_date, 79.8);
SELECT test.ok(public.member_progress('11111111-0000-0000-0000-000000000002') -> 'goal' -> 'progress' ->> 'status' = 'reached'
           AND (public.member_progress('11111111-0000-0000-0000-000000000002') -> 'goal' -> 'progress' ->> 'percent')::integer = 100, 'past the target is reached');
SELECT test.expect_err($q$SELECT public.member_body_check_save('11111111-0000-0000-0000-000000000002', current_date)$q$, '22023', 'at least one', 'an empty measurement is refused');
SELECT test.expect_err($q$SELECT public.member_body_check_save('11111111-0000-0000-0000-000000000002', current_date, 80, 1)$q$, '22023', 'Body fat', 'body fat is bounded');
SELECT test.expect_err($q$SELECT public.member_body_check_save('11111111-0000-0000-0000-000000000002', current_date, 80, NULL, 90)$q$, '22023', 'less than the weight', 'muscle mass is under the weight');
SELECT test.expect_err($q$SELECT public.member_body_check_save('11111111-0000-0000-0000-000000000002', current_date + 5, 80)$q$, '22023', NULL, 'not in the future');
SELECT test.expect_err($q$SELECT public.member_body_check_save('11111111-0000-0000-0000-000000000002', current_date, 80, NULL, NULL, NULL, 'scale')$q$, '22023', 'Unknown source', 'a known source');
SELECT public.member_body_check_delete((test.v('m') ->> 'id')::uuid);
SELECT test.ok(jsonb_array_length(public.member_progress('11111111-0000-0000-0000-000000000002') -> 'measurements') = 1, 'a measurement can be deleted');
SELECT test.expect_err(format($q$SELECT public.member_body_check_delete(%L)$q$, test.v('m') ->> 'id'), 'P0002', 'not found', 'deleting it twice says so');
-- Without a start weight a new goal starts from the latest recent weigh-in.
SELECT public.member_body_check_save('11111111-0000-0000-0000-000000000003', current_date - 3, 70);
SELECT test.ok((public.member_main_goal_save('11111111-0000-0000-0000-000000000003', 'gain_muscle', 74) ->> 'start_weight_kg')::numeric = 70, 'the start comes from the latest weigh-in');

-- A goal under way: the pace is what is left from the latest weigh-in. m2 started at
-- 90 kg; at 84 kg, the last 4 kg in 6 weeks is safe (the whole 10 kg would not be).
SELECT public.member_body_check_save('11111111-0000-0000-0000-000000000002', current_date, 84);
SELECT test.ok((public.member_main_goal_save('11111111-0000-0000-0000-000000000002', 'lose_weight', 80, current_date + 42) ->> 'target_date')::date = current_date + 42,
               'a new date counts only what is left to lose');
SELECT public.member_body_check_save('11111111-0000-0000-0000-000000000002', current_date, 95);
SELECT test.expect_err($q$SELECT public.member_main_goal_save('11111111-0000-0000-0000-000000000002', 'lose_weight', 80, current_date + 84)$q$, '22023', 'at most 1.0 kg a week',
                       'and all of it, when they are heavier than at the start');

-- ==========================================================================
-- 3. Changing and ending goals keeps the history
-- ==========================================================================
SELECT test.put('g2', public.member_main_goal_save('11111111-0000-0000-0000-000000000002', 'get_stronger', NULL, NULL, 3));
SELECT test.put('p', public.member_progress('11111111-0000-0000-0000-000000000002'));
SELECT test.ok(test.v('p') -> 'goal' ->> 'goal_type' = 'get_stronger' AND jsonb_array_length(test.v('p') -> 'history') = 1
           AND test.v('p') -> 'history' -> 0 ->> 'status' = 'replaced' AND (test.v('p') -> 'history' -> 0 ->> 'ended_on')::date = current_date,
               'a new goal type replaces the old one, which stays in the history');
SELECT test.ok(test.v('p') -> 'history' -> 0 -> 'progress' = 'null'::jsonb, 'a replaced goal has no progress');
SELECT test.ok(public.member_main_goal_close('11111111-0000-0000-0000-000000000002', 'achieved') ->> 'status' = 'achieved', 'a goal can be marked achieved');
SELECT test.ok(public.member_progress('11111111-0000-0000-0000-000000000002') -> 'goal' = 'null'::jsonb
           AND jsonb_array_length(public.member_progress('11111111-0000-0000-0000-000000000002') -> 'history') = 2
           AND public.member_progress('11111111-0000-0000-0000-000000000002') -> 'history' -> 0 -> 'progress' ->> 'status' = 'reached',
               'then there is no active goal, and the achieved one reads reached');
-- An ended goal is read as of its last day: m2's loss goal, ended 30 days ago at 89 kg, ignores today's weigh-in.
RESET ROLE;
UPDATE public.member_main_goals SET status = 'achieved', ended_on = current_date - 30
WHERE member_id = '11111111-0000-0000-0000-000000000002' AND goal_type = 'lose_weight';
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok((SELECT (h -> 'progress' ->> 'current_kg')::numeric = 89
                FROM jsonb_array_elements(public.member_progress('11111111-0000-0000-0000-000000000002') -> 'history') AS h
                WHERE h ->> 'goal_type' = 'lose_weight'), 'a later weigh-in does not change an ended goal');
SELECT test.expect_err($q$SELECT public.member_main_goal_close('11111111-0000-0000-0000-000000000002', 'achieved')$q$, 'P0002', 'no active goal', 'nothing to close');
SELECT test.expect_err($q$SELECT public.member_main_goal_close('11111111-0000-0000-0000-000000000003', 'won')$q$, '22023', 'achieved or abandoned', 'a goal ends as achieved or abandoned');

-- ==========================================================================
-- 4. Sessions a week (coached sessions, door check-ins, a shared own log)
-- ==========================================================================
SELECT public.member_main_goal_save('11111111-0000-0000-0000-000000000001', 'endurance', NULL, NULL, 2);
RESET ROLE;
UPDATE public.member_main_goals SET started_on = current_date - 40 WHERE member_id = '11111111-0000-0000-0000-000000000001';
-- In each of the last four whole weeks: a coached session on Monday, a check-in on Wednesday.
INSERT INTO public.fitness_workouts (tenant_id, member_id, performed_on, title)
SELECT 'aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', date_trunc('week', current_date)::date - 7 * n, 'Coached'
FROM generate_series(1, 4) AS n;
INSERT INTO public.attendance_events (tenant_id, member_id, external_event_id, occurred_at, direction, status)
SELECT 'aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'e' || n,
       (date_trunc('week', current_date)::date - 7 * n + 2)::timestamp AT TIME ZONE 'UTC' + interval '18 hours', 'check_in', 'accepted'
FROM generate_series(1, 4) AS n;
-- The customer's own workouts on Fridays (private until shared).
INSERT INTO public.fitness_workouts (user_id, performed_on, title)
SELECT '00000000-0000-0000-0000-0000000000c1', date_trunc('week', current_date)::date - 7 * n + 4, 'Own run'
FROM generate_series(1, 4) AS n;
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.put('p', public.member_progress('11111111-0000-0000-0000-000000000001'));
SELECT test.ok(test.v('p') -> 'goal' -> 'progress' ->> 'kind' = 'sessions' AND (test.v('p') -> 'goal' -> 'progress' ->> 'average_sessions')::numeric = 2
           AND (test.v('p') -> 'goal' -> 'progress' ->> 'weeks_counted')::integer = 4
           AND test.v('p') -> 'goal' -> 'progress' ->> 'status' = 'on_track', 'two sessions a week against two is on track');
SELECT test.ok(jsonb_array_length(test.v('p') -> 'weeks') = 8 AND (test.v('p') -> 'weeks' -> 6 ->> 'sessions')::integer = 2
           AND (test.v('p') -> 'weeks' -> 7 ->> 'start')::date = date_trunc('week', current_date)::date, 'eight weeks of sessions, this week last');
SELECT test.ok(test.v('p') ->> 'linked' = 'true' AND test.v('p') ->> 'shared' = 'false', 'linked, not shared');
SELECT public.member_main_goal_save('11111111-0000-0000-0000-000000000001', 'endurance', NULL, NULL, 4);
SELECT test.ok(public.member_progress('11111111-0000-0000-0000-000000000001') -> 'goal' -> 'progress' ->> 'status' = 'behind', 'two against four is behind');
RESET ROLE;
INSERT INTO public.fitness_shares (member_id, user_id) VALUES ('11111111-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok((public.member_progress('11111111-0000-0000-0000-000000000001') -> 'goal' -> 'progress' ->> 'average_sessions')::numeric = 3
           AND public.member_progress('11111111-0000-0000-0000-000000000001') -> 'goal' -> 'progress' ->> 'status' = 'on_track',
               'once shared, the customer''s own workouts count too (3 of 4 is 75%)');

-- ==========================================================================
-- 5. The shared view gains the customer's own profile, goal and progress
-- ==========================================================================
RESET ROLE;
INSERT INTO public.fitness_profiles (user_id, sex, birth_date, height_cm, weight_kg, activity_level, pregnant_or_nursing, onboarded_at)
VALUES ('00000000-0000-0000-0000-0000000000c1', 'female', current_date - interval '30 years 2 days', 165, 70, 'moderate', true, now());
INSERT INTO public.fitness_goals (user_id, goal_type, target_weight_kg, weekly_rate_kg, start_weight_kg, started_on, calorie_target)
VALUES ('00000000-0000-0000-0000-0000000000c1', 'maintain', NULL, NULL, 70, current_date - 10, 2000);
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.put('f', public.member_fitness('11111111-0000-0000-0000-000000000001', current_date - 30, current_date));
SELECT test.ok((test.v('f') -> 'profile' ->> 'age')::integer = 30 AND test.v('f') -> 'profile' ->> 'sex' = 'female'
           AND NOT (test.v('f') -> 'profile' ? 'birth_date') AND NOT (test.v('f') -> 'profile' ? 'pregnant_or_nursing')
           AND test.v('f')::text NOT LIKE '%birth%', 'while shared: the age, never the birth date or pregnancy');
SELECT test.ok(test.v('f') -> 'goal' ->> 'goal_type' = 'maintain' AND (test.v('f') -> 'goal' ->> 'calorie_target')::integer = 2000
           AND test.v('f') -> 'goal_progress' ->> 'goal_type' = 'maintain', 'and the customer''s own goal with its progress');
-- Losing weight while pregnant: the plan is maintenance, and nothing staff read says so.
RESET ROLE;
UPDATE public.fitness_goals SET goal_type = 'lose_weight', target_weight_kg = 65, weekly_rate_kg = 0.5
WHERE user_id = '00000000-0000-0000-0000-0000000000c1';
INSERT INTO public.fitness_weights (user_id, day, weight_kg)
SELECT '00000000-0000-0000-0000-0000000000c1', current_date - 7 * n, 70 FROM generate_series(0, 5) AS n;
SELECT test.ok(public.fitness_goal_progress('00000000-0000-0000-0000-0000000000c1', current_date) ->> 'status' = 'steady'
           AND (public.fitness_goal_progress('00000000-0000-0000-0000-0000000000c1', current_date) ->> 'planned_rate_kg')::numeric = 0,
               'their own view reads as maintenance');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.put('f', public.member_fitness('11111111-0000-0000-0000-000000000001', current_date - 30, current_date));
SELECT test.ok(test.v('f') -> 'goal_progress' ->> 'goal_type' = 'lose_weight' AND test.v('f') -> 'goal_progress' -> 'status' = 'null'::jsonb
           AND NOT (test.v('f') -> 'goal_progress' ? 'planned_rate_kg'), 'the staff view does not give the maintenance plan away');
RESET ROLE;
DELETE FROM public.fitness_shares WHERE member_id = '11111111-0000-0000-0000-000000000001';
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.put('f', public.member_fitness('11111111-0000-0000-0000-000000000001', current_date - 30, current_date));
SELECT test.ok(test.v('f') -> 'profile' = 'null'::jsonb AND test.v('f') -> 'goal' = 'null'::jsonb AND test.v('f') -> 'goal_progress' = 'null'::jsonb
           AND test.v('f') ->> 'calorie_target' IS NULL, 'not shared: none of it');

-- ==========================================================================
-- 6. The customer reads what the business keeps for them
-- ==========================================================================
SELECT public.member_body_check_save('11111111-0000-0000-0000-000000000001', current_date - 1, 70.4, NULL, NULL, 80);
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.put('c', public.portal_member_goals());
SELECT test.ok(jsonb_array_length(test.v('c')) = 1 AND test.v('c') -> 0 ->> 'business' = 'Alpha Gym'
           AND test.v('c') -> 0 -> 'goal' ->> 'goal_type' = 'endurance' AND (test.v('c') -> 0 -> 'goal' ->> 'weekly_sessions_target')::integer = 4
           AND jsonb_array_length(test.v('c') -> 0 -> 'measurements') = 1 AND (test.v('c') -> 0 -> 'measurements' -> 0 ->> 'waist_cm')::numeric = 80,
               'the linked customer sees the goal and measurements');
SELECT test.ok(jsonb_array_length(test.v('c') -> 0 -> 'history') = 0 AND (test.v('c') -> 0 -> 'week' ->> 'start')::date = date_trunc('week', current_date)::date, 'with the history (none yet) and the week');
SELECT test.ok((SELECT count(*) FROM public.member_main_goals) = 0,
               'the customer cannot read the tables directly');
SELECT test.expect_err($q$SELECT public.member_progress('11111111-0000-0000-0000-000000000001')$q$, '42501', NULL, 'nor the staff function');
SELECT test.expect_err($q$SELECT public.member_main_goal_save('11111111-0000-0000-0000-000000000001', 'endurance')$q$, '42501', NULL, 'nor set a goal');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok(public.portal_member_goals() = '[]'::jsonb, 'someone with no linked membership gets nothing');
SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.portal_member_goals()$q$, '42501', NULL, 'signed out: nothing');

-- ==========================================================================
-- 7. Isolation, permissions, entitlement
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok((SELECT count(*) FROM public.member_main_goals) = 0, 'another business sees none of it');
SELECT test.expect_err($q$SELECT public.member_progress('11111111-0000-0000-0000-000000000002')$q$, 'P0002', 'Member not found', 'nor through the function');
SELECT test.expect_err($q$SELECT public.member_main_goal_save('22222222-0000-0000-0000-000000000001', 'endurance')$q$, '42501', 'active subscription', 'a business without a plan cannot write goals');
SELECT test.expect_err($q$SELECT public.member_body_check_save('22222222-0000-0000-0000-000000000001', current_date, 80)$q$, '42501', 'active subscription', 'nor measurements');
SELECT test.ok(public.member_progress('22222222-0000-0000-0000-000000000001') -> 'goal' = 'null'::jsonb, 'but can still read');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_err($q$SELECT public.member_progress('11111111-0000-0000-0000-000000000002')$q$, '42501', 'manage members', 'a role without members.manage cannot read progress');
SELECT test.ok((SELECT count(*) FROM public.member_main_goals) = 0, 'nor the table');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok(test.rls_refused($q$INSERT INTO public.member_main_goals (tenant_id, member_id, goal_type) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000002', 'sport')$q$)
           AND test.rls_refused($q$UPDATE public.member_measurements SET value = 50$q$)
           AND test.rls_refused($q$DELETE FROM public.member_main_goals$q$), 'the browser cannot write the tables, even as admin');

-- ==========================================================================
-- 8. The dashboard counts
-- ==========================================================================
SELECT test.put('s', public.member_main_goal_summary());
SELECT test.ok((test.v('s') ->> 'active_members')::integer = 3 AND (test.v('s') ->> 'with_goal')::integer = 2,
               'members with an active goal among the active members');
SELECT test.ok((SELECT (x ->> 'members')::integer FROM jsonb_array_elements(test.v('s') -> 'by_goal') AS x WHERE x ->> 'goal_type' = 'endurance') = 1
           AND (SELECT (x ->> 'behind')::integer FROM jsonb_array_elements(test.v('s') -> 'by_goal') AS x WHERE x ->> 'goal_type' = 'endurance') = 1
           AND (SELECT (x ->> 'not_enough_data')::integer FROM jsonb_array_elements(test.v('s') -> 'by_goal') AS x WHERE x ->> 'goal_type' = 'gain_muscle') = 1,
               'by goal, with how each reads');
RESET ROLE;
UPDATE public.members SET expiry_date = current_date - 5 WHERE id = '11111111-0000-0000-0000-000000000001';
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.put('s', public.member_main_goal_summary());
SELECT test.ok((test.v('s') ->> 'active_members')::integer = 2 AND (test.v('s') ->> 'with_goal')::integer = 1, 'someone whose plan has ended is not active, whatever the status says');
SELECT test.ok(test.v('s')::text NOT LIKE '%One%' AND test.v('s')::text NOT LIKE '%@%', 'counts only, no names');

-- ==========================================================================
-- 9. Intake goals from members.metadata
-- ==========================================================================
RESET ROLE;
CREATE FUNCTION test.intake(p jsonb) RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$ SELECT public.member_goals_from_intake(p) $$;
SELECT test.ok(test.intake('{"fitness_goal": "Weight Loss", "primary_goals": ["muscle_gain"], "weight": "92", "target_weight": 85, "workout_frequency_goal": 4}')
               = '{"goal_type": "lose_weight", "start_weight_kg": 92, "target_weight_kg": 85, "weekly_sessions_target": 4}'::jsonb,
               'the edited goal wins, with the intake weights and sessions');
SELECT test.ok(test.intake('{"primary_goals": ["yoga", "strength"]}') ->> 'goal_type' = 'get_stronger', 'otherwise the first intake goal that maps');
SELECT test.ok(test.intake('{"primary_goals": ["Muscle Gain"], "weight": 80, "target_weight": 75}') ->> 'target_weight_kg' IS NULL,
               'a target on the wrong side of the start is left out');
SELECT test.ok(test.intake('{"fitness_goal": "Athletic Performance", "weight": "eighty", "workout_frequency_goal": 30}')
               = '{"goal_type": "sport", "start_weight_kg": null, "target_weight_kg": null, "weekly_sessions_target": null}'::jsonb,
               'odd numbers are left out');
SELECT test.ok(test.intake('{"fitness_goal": "Stress Relief"}') ->> 'goal_type' = 'general_fitness'
           AND test.intake('{"fitness_goal": "Rehabilitation"}') ->> 'goal_type' = 'rehab', 'every Edit Member goal maps');
SELECT test.ok(test.intake('{"primary_goals": ["yoga"]}') IS NULL AND test.intake('[]') IS NULL AND test.intake(NULL) IS NULL, 'nothing to map: no goal');

SELECT test.ok(test.intake('{"primary_goals": ["strength"], "workout_frequency_goal": 3}') ->> 'weekly_sessions_target' IS NULL,
               'the form''s silent default of three sessions is not a goal anyone set');
SELECT test.ok(test.intake('{"goals": ["Weight Loss", "Strength"]}') ->> 'goal_type' = 'lose_weight', 'goals from a CSV import map too');

-- Members added by CSV import: their goal text becomes a first goal, once.
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, metadata) VALUES
  ('11111111-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-000000000001', 'Csv', 'One', 'csv1@example.test', 'Standard', current_date, 'active', '{"goals": ["Muscle Gain"]}'),
  ('11111111-0000-0000-0000-0000000000c2', 'aaaaaaaa-0000-0000-0000-000000000001', 'Csv', 'Two', 'csv2@example.test', 'Standard', current_date, 'active', '{"goals": ["yoga"]}');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok(public.member_main_goal_import(ARRAY['11111111-0000-0000-0000-0000000000c1', '11111111-0000-0000-0000-0000000000c2']::uuid[]) = 1, 'an imported goal is set; text that means nothing sets none');
SELECT test.ok((SELECT goal_type FROM public.member_main_goals WHERE member_id = '11111111-0000-0000-0000-0000000000c1') = 'gain_muscle', 'and is the member''s first goal');
SELECT test.ok(public.member_main_goal_import(ARRAY['11111111-0000-0000-0000-0000000000c1']::uuid[]) = 0, 'and only once');
SELECT test.ok((SELECT count(*) = 0 FROM public.member_main_goals WHERE member_id = '22222222-0000-0000-0000-000000000001'), 'nothing for another business');
RESET ROLE;

-- ==========================================================================
-- 10. Privileges
-- ==========================================================================
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'member\_goals\_%'
    AND (has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE'))
), 'the member_goals_* helpers are internal');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('member_progress', 'member_main_goal_save', 'member_main_goal_close', 'member_body_check_save',
                      'member_body_check_delete', 'member_main_goal_summary', 'member_main_goal_import', 'portal_member_goals')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE'))
) AND (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
       AND proname IN ('member_progress', 'member_main_goal_save', 'member_main_goal_close', 'member_body_check_save',
                       'member_body_check_delete', 'member_main_goal_summary', 'member_main_goal_import', 'portal_member_goals')) = 8,
  'the entry points are for signed-in people only');
SELECT test.ok(NOT has_table_privilege('anon', 'public.member_main_goals', 'SELECT')
           AND NOT has_table_privilege('authenticated', 'public.member_main_goals', 'INSERT, UPDATE, DELETE')
           AND has_table_privilege('authenticated', 'public.member_main_goals', 'SELECT')
           AND NOT has_table_privilege('authenticated', 'public.member_body_checks', 'SELECT, INSERT, UPDATE, DELETE')
           AND NOT has_table_privilege('anon', 'public.member_body_checks', 'SELECT'), 'the goals are read-only for the browser and the readings closed to it');

RESET ROLE;
CREATE FUNCTION test.check_on(p_day date) RETURNS jsonb LANGUAGE sql AS $$
  SELECT x FROM jsonb_array_elements(public.member_progress('11111111-0000-0000-0000-000000000002') -> 'measurements') AS x WHERE x ->> 'day' = p_day::text $$;
-- What a coach records in MTDRB Go (member_measurement_save, the client file) and what
-- is recorded here are one record.
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT public.member_body_check_save('11111111-0000-0000-0000-000000000002', current_date - 3, 90, 22.5, NULL, 95, 'inbody', 'morning');
SELECT test.ok((SELECT count(*) FROM jsonb_array_elements(public.member_file('11111111-0000-0000-0000-000000000002') -> 'measurements') AS x
                WHERE x ->> 'measured_on' = (current_date - 3)::text) = 3, 'the app sees the three readings');
SELECT public.member_measurement_save('11111111-0000-0000-0000-000000000002', current_date - 3, 'weight', 89.5, 'kg');
SELECT public.member_measurement_save('11111111-0000-0000-0000-000000000002', current_date - 3, 'Hips', 101, 'cm');
SELECT test.ok((test.check_on(current_date - 3) ->> 'weight_kg')::numeric = 89.5 AND test.check_on(current_date - 3) ->> 'source' = 'inbody'
               AND test.check_on(current_date - 3) ->> 'note' = 'morning', 'a weight corrected in the app shows here and keeps the day''s note');
SELECT public.member_measurement_save('11111111-0000-0000-0000-000000000002', current_date - 4, 'Hips', 102, 'cm');
SELECT test.ok(test.check_on(current_date - 4) IS NULL, 'a reading the goal screens do not use makes no empty day');
SELECT public.member_body_check_delete((test.check_on(current_date - 3) ->> 'id')::uuid);
SELECT test.ok(test.check_on(current_date - 3) IS NULL
               AND (SELECT string_agg(x ->> 'what', ',') FROM jsonb_array_elements(public.member_file('11111111-0000-0000-0000-000000000002') -> 'measurements') AS x
                    WHERE x ->> 'measured_on' = (current_date - 3)::text) = 'Hips', 'deleting the day here leaves its other readings');
SELECT test.ok((SELECT provolatile FROM pg_proc WHERE proname = 'member_main_goal_save') = 'v'
           AND (SELECT provolatile FROM pg_proc WHERE proname = 'member_body_check_save') = 'v'
           AND (SELECT provolatile FROM pg_proc WHERE proname = 'member_progress') = 's', 'writers are volatile, readers stable');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
