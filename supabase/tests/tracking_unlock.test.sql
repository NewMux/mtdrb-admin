-- Tests for 20261218090000_tracking_unlock_and_checkins.sql: personal tracking
-- behind the tracking purchase (now a yearly subscription: see app_store_pricing.test.sql), the free check-in, and gym visits counting.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/tracking_unlock.test.sql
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

-- The hint the app reads to open the unlock screen.
CREATE FUNCTION test.hint_of(p_sql text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  v_hint text;
BEGIN
  EXECUTE p_sql;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
  RETURN v_hint;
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

CREATE FUNCTION test.status(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM test.become(p_user);
  RETURN public.portal_tracking_status(current_date);
END;
$$;

-- --------------------------------------------------------------------------
-- Fixtures
--   p1 bought the unlock; f1 is free; f2 is free and a member of Alpha Gym
--   (attendance) and Delta PT (a trainer who logs sessions).
--   Alpha Gym (entitled): admin a1. Bravo Gym (lapsed): admin b1.
--   Delta PT (entitled): admin d1.
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000b1', 'admin@bravo.dev'),
  ('00000000-0000-0000-0000-0000000000d1', 'coach@delta.dev'),
  ('00000000-0000-0000-0000-0000000000c1', 'p1@mail.dev'),
  ('00000000-0000-0000-0000-0000000000f1', 'f1@mail.dev'),
  ('00000000-0000-0000-0000-0000000000f2', 'f2@mail.dev');

INSERT INTO public.tenants (id, name, kind) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Alpha Gym', 'gym'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Bravo Gym', 'gym'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Delta PT', 'trainer');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin'),
  ('00000000-0000-0000-0000-0000000000b1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'admin'),
  ('00000000-0000-0000-0000-0000000000d1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'admin');
INSERT INTO public.gym_settings (tenant_id, currency, metadata) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'AED', '{"general":{"timezone":"Asia/Dubai","country":"AE"}}');
SELECT test.as_service();
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end, extra_locations) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'active', 'starter', 24.99, 'USD', 'apple', 'revenuecat:a1', now() + interval '20 days', 2),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'expired', 'pro', 24.99, 'USD', 'apple', 'revenuecat:b1', now() - interval '2 days', 0),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'active', 'pro', 9.99, 'USD', 'apple', 'revenuecat:d1', now() + interval '20 days', 0);
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id, purchased_at) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'tracking', 'active', 'mtdrb_tracking_lifetime', now());
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, user_id) VALUES
  ('22222222-0000-0000-0000-0000000000a2', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'F', 'Two', 'f2@mail.dev', 'Monthly', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000f2'),
  ('22222222-0000-0000-0000-0000000000d2', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'F', 'Two', 'f2@mail.dev', 'PT', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000f2');
RESET ROLE;

-- ==========================================================================
-- 1. Who has personal tracking
-- ==========================================================================
SELECT test.ok((test.status('00000000-0000-0000-0000-0000000000c1') ->> 'via') = 'purchase', 'a buyer has it through the purchase');
SELECT test.ok((test.status('00000000-0000-0000-0000-0000000000a1') ->> 'via') = 'business', 'staff of a gym with an active plan have it with the plan');
SELECT test.ok((test.status('00000000-0000-0000-0000-0000000000d1') ->> 'via') = 'business', 'so does a personal trainer with an active plan');
SELECT test.ok((test.status('00000000-0000-0000-0000-0000000000b1') ->> 'unlocked')::boolean = false, 'staff of a lapsed gym do not');
SELECT test.ok((test.status('00000000-0000-0000-0000-0000000000f1') ->> 'unlocked')::boolean = false
               AND test.status('00000000-0000-0000-0000-0000000000f1') -> 'via' = 'null'::jsonb, 'a free customer does not');
SELECT test.ok((test.status('00000000-0000-0000-0000-0000000000f2') ->> 'unlocked')::boolean = false, 'being a gym member is not the unlock either');

-- ==========================================================================
-- 2. Free customers can't log, but can read
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000f1');
SELECT test.expect_err($q$SELECT public.portal_workout_save(NULL, current_date, 'Push', '[{"exercise": "Bench press", "reps": 5, "weight_kg": 60}]'::jsonb)$q$,
                       '42501', 'personal tracker', 'a free customer cannot log a workout');
SELECT test.expect_err($q$SELECT public.portal_food_add(current_date, 'lunch', 'Machboos', 650)$q$, '42501', 'personal tracker', 'nor food');
SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date, 'lunch', 'Rice', '[{"name": "Rice", "amount": 150, "kcal": 130}]'::jsonb)$q$,
                       '42501', 'personal tracker', 'nor food from ingredients');
SELECT test.expect_err($q$SELECT public.portal_meal_save(NULL, 'Machboos', 4, '[{"name": "Rice", "amount": 600, "kcal": 130}]'::jsonb)$q$,
                       '42501', 'personal tracker', 'nor save a meal');
SELECT test.ok(test.hint_of($q$SELECT public.portal_food_add(current_date, 'lunch', 'Machboos', 650)$q$) = 'tracking_locked',
               'the refusal carries the hint the app opens the unlock screen on');
SELECT test.ok(jsonb_array_length(public.portal_fitness_day(current_date) -> 'food') = 0, 'reading the day still works');
SELECT test.ok(public.portal_exercise_history('Bench press') IS NOT NULL, 'and exercise history');
SELECT test.ok(public.portal_progress(current_date) IS NOT NULL, 'and progress');

-- ==========================================================================
-- 3. The buyer logs; a refund stops new entries but keeps the old ones open
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
INSERT INTO test.ids VALUES ('push', public.portal_workout_save(NULL, current_date, 'Push', '[{"exercise": "Bench press", "reps": 5, "weight_kg": 60}]'::jsonb));
INSERT INTO test.ids VALUES ('lunch', public.portal_food_add(current_date, 'lunch', 'Machboos', 650));
INSERT INTO test.ids VALUES ('snack', public.portal_food_add(current_date, 'snack', 'Dates', 140));
SELECT test.ok(jsonb_array_length(public.portal_fitness_day(current_date) -> 'food') = 2, 'a buyer logs food');

SELECT test.as_service();
UPDATE public.app_entitlements SET status = 'revoked', updated_at = now() WHERE user_id = '00000000-0000-0000-0000-0000000000c1';
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err($q$SELECT public.portal_food_add(current_date, 'dinner', 'Soup', 200)$q$, '42501', 'personal tracker', 'after a refund nothing new is logged');
SELECT public.portal_workout_save(test.id('push'), current_date, 'Push (edited)', '[{"exercise": "Bench press", "reps": 6, "weight_kg": 60}]'::jsonb);
SELECT test.ok((SELECT w ->> 'title' FROM jsonb_array_elements(public.portal_fitness_day(current_date) -> 'workouts') AS w) = 'Push (edited)',
               'but an existing entry can still be corrected');
SELECT public.portal_food_delete(test.id('snack'));
SELECT test.ok(jsonb_array_length(public.portal_fitness_day(current_date) -> 'food') = 1, 'and deleted');

-- ==========================================================================
-- 4. A trainer's sessions for a free client are the trainer's
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT public.member_workout_save('22222222-0000-0000-0000-0000000000d2', NULL, current_date - 2, '1:1 Strength',
  '[{"exercise": "Deadlift", "reps": 5, "weight_kg": 100}]'::jsonb);
SELECT test.become('00000000-0000-0000-0000-0000000000f2');
SELECT test.ok(jsonb_array_length(public.portal_fitness_day(current_date - 2) -> 'workouts') = 1,
               'a trainer logs a session for a free client, who sees it');

-- ==========================================================================
-- 5. The free check-in
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000f1');
SELECT public.portal_checkin(current_date);
SELECT public.portal_checkin(current_date);
SELECT test.ok((public.portal_tracking_status(current_date) ->> 'checked_in_today')::boolean, 'a free customer checks in');
SELECT test.ok((SELECT count(*) FROM public.portal_progress(current_date) AS p) = 1
               AND (public.portal_progress(current_date) ->> 'week_workouts')::integer = 1, 'twice the same day is one workout');
SELECT test.ok(public.portal_progress(current_date) -> 'week_days' = jsonb_build_array(jsonb_build_object('day', current_date, 'workouts', 1)),
               'and the day is ticked off, though nothing was logged');
SELECT test.ok((public.portal_progress(current_date) ->> 'streak')::integer = 1, 'it starts a streak');
SELECT test.ok((public.portal_progress(current_date) -> 'season' ->> 'xp')::integer = 30, 'and earns a day and a workout (10 + 20 XP)');
SELECT public.portal_checkin(current_date - 1);
SELECT test.ok((public.portal_tracking_status(current_date) ->> 'checked_in_yesterday')::boolean
               AND (public.portal_progress(current_date) ->> 'streak')::integer = 2, 'a late tap for yesterday counts');
SELECT test.expect_err($q$SELECT public.portal_checkin(current_date - 5)$q$, '22023', 'today or yesterday', 'not for last week');
SELECT test.expect_err($q$SELECT public.portal_checkin(current_date + 3)$q$, '22023', 'today or yesterday', 'nor for the future');
SELECT public.portal_checkin_undo(current_date - 1);
SELECT test.ok((public.portal_progress(current_date) ->> 'streak')::integer = 1, 'undoing a check-in takes it back');

-- A check-in on a day with a logged workout adds nothing.
SELECT test.as_service();
UPDATE public.app_entitlements SET status = 'active' WHERE user_id = '00000000-0000-0000-0000-0000000000c1';
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_checkin(current_date);
SELECT test.ok((public.portal_progress(current_date) ->> 'week_workouts')::integer = 1, 'a check-in on a day with a logged workout adds nothing');

-- ==========================================================================
-- 6. Gym visits count
-- ==========================================================================
-- f2 visited Alpha Gym three days ago (twice: in and out) and was refused once a day earlier.
RESET ROLE;
INSERT INTO public.attendance_events (tenant_id, member_id, external_event_id, occurred_at, direction, status) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-0000-0000-0000-0000000000a2', 'e1', ((current_date - 3) + time '18:00') AT TIME ZONE 'Asia/Dubai', 'check_in', 'accepted'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-0000-0000-0000-0000000000a2', 'e2', ((current_date - 3) + time '19:30') AT TIME ZONE 'Asia/Dubai', 'check_out', 'accepted'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-0000-0000-0000-0000000000a2', 'e3', ((current_date - 4) + time '18:00') AT TIME ZONE 'Asia/Dubai', 'check_in', 'rejected'),
  -- 00:30 in Dubai is still the evening before in UTC: the gym's own date counts.
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-0000-0000-0000-0000000000a2', 'e4', ((current_date - 5) + time '00:30') AT TIME ZONE 'Asia/Dubai', 'access', 'accepted');
SELECT test.ok(public.fitness_workout_count('00000000-0000-0000-0000-0000000000f2', current_date - 3, current_date - 3) = 1, 'a gym visit is a workout that day');
SELECT test.ok(public.fitness_workout_count('00000000-0000-0000-0000-0000000000f2', current_date - 4, current_date - 4) = 0, 'a refused one is not');
SELECT test.ok(public.fitness_workout_count('00000000-0000-0000-0000-0000000000f2', current_date - 5, current_date - 5) = 1, 'the visit''s date is the gym''s own');
SELECT test.ok(public.fitness_workout_count('00000000-0000-0000-0000-0000000000f2', current_date - 6, current_date) = 3,
               'visits and the trainer''s session add up');

-- ==========================================================================
-- 7. Challenges count check-ins and visits
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000f2');
SELECT public.portal_checkin(current_date);
RESET ROLE;
SELECT test.ok(public.community_challenge_progress('workouts', current_date - 6, current_date, '00000000-0000-0000-0000-0000000000f2') = 4,
               'a free member''s challenge count includes check-ins, visits and coached sessions');
SELECT test.ok(public.community_challenge_progress('active_days', current_date - 6, current_date, '00000000-0000-0000-0000-0000000000f2') = 4,
               'and so does an active-days challenge');

-- ==========================================================================
-- 8. Closed tables and functions
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000f1');
SELECT test.expect_err($q$SELECT * FROM public.app_entitlements$q$, '42501', NULL, 'the purchases table is closed');
SELECT test.expect_err($q$INSERT INTO public.app_entitlements (user_id, entitlement, status) VALUES (auth.uid(), 'tracking', 'active')$q$,
                       '42501', NULL, 'no one can grant themselves the unlock');
SELECT test.expect_err($q$SELECT * FROM public.fitness_checkins$q$, '42501', NULL, 'check-ins are read through the functions only');
SELECT test.expect_err($q$SELECT public.fitness_tracking_via(auth.uid())$q$, '42501', NULL, 'the internal check is not callable');
SELECT test.expect_err($q$SELECT * FROM public.fitness_workout_days(auth.uid(), current_date - 1, current_date)$q$, '42501', NULL, 'nor the day counts');
SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.portal_checkin(current_date)$q$, '42501', NULL, 'anonymous visitors cannot check in');
SELECT test.expect_err($q$SELECT public.portal_tracking_status(current_date)$q$, '42501', NULL, 'nor read the status');
RESET ROLE;

-- Every new table and function is closed to anon.
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p JOIN pg_namespace AS n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.proname IN ('fitness_tracking_via', 'fitness_tracking_gate', 'fitness_workout_days', 'portal_checkin', 'portal_checkin_undo', 'portal_tracking_status')
    AND has_function_privilege('anon', p.oid, 'EXECUTE')
), 'no new function is callable by anon');

DO $$
DECLARE
  v_n integer;
BEGIN
  SELECT n INTO v_n FROM test.counter;
  RAISE NOTICE 'ALL PASSED: % checks', v_n;
END;
$$;

ROLLBACK;
