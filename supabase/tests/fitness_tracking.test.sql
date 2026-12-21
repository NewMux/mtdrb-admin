-- Tests for 20261213090000_fitness_tracking.sql (rep and calorie tracking) and
-- 20261213100000_food_barcodes.sql (barcodes on food entries).
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/fitness_tracking.test.sql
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

-- ==========================================================================
-- 1. Food and the calorie target
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
INSERT INTO test.ids VALUES ('oats', public.portal_food_add(current_date, 'breakfast', '  Oats with banana  ', 420, 14, 70, 8));
INSERT INTO test.ids VALUES ('chicken', public.portal_food_add(current_date, 'lunch', 'Chicken rice', 650, 45.26, NULL, NULL));
SELECT public.portal_food_add(current_date - 1, 'dinner', 'Salmon', 520);
SELECT public.portal_fitness_goal_set(1900, 140);

SELECT test.ok((SELECT jsonb_array_length(public.portal_fitness_day(current_date) -> 'food')) = 2, 'a day lists its food');
SELECT test.ok((SELECT (public.portal_fitness_day(current_date) -> 'food' -> 0 ->> 'name')) = 'Oats with banana', 'names are trimmed, in the order eaten');
SELECT test.ok((SELECT (public.portal_fitness_day(current_date) -> 'food' -> 1 ->> 'protein_g')::numeric) = 45.3, 'grams are kept to one decimal');
SELECT test.ok((SELECT (public.portal_fitness_day(current_date) ->> 'calorie_target')::integer) = 1900, 'the target comes back with the day');
SELECT test.ok((SELECT (d ->> 'calories')::integer FROM jsonb_array_elements(public.portal_fitness_range(current_date - 1, current_date) -> 'days') AS d WHERE (d ->> 'day')::date = current_date) = 1070, 'the range adds up a day');
SELECT test.ok((SELECT jsonb_array_length(public.portal_fitness_range(current_date - 6, current_date) -> 'days')) = 7, 'the range has one row per day, empty days included');

SELECT test.expect_err($q$SELECT public.portal_food_add(current_date, 'brunch', 'Eggs', 300)$q$, '22023', 'breakfast, lunch', 'meals are breakfast, lunch, dinner or snack');
SELECT test.expect_err($q$SELECT public.portal_food_add(current_date, 'snack', '   ', 100)$q$, '22023', 'Name what you ate', 'food needs a name');
SELECT test.expect_err($q$SELECT public.portal_food_add(current_date, 'snack', 'Cake', 5001)$q$, '22023', '0 to 5000', 'calories are capped');
SELECT test.expect_err($q$SELECT public.portal_food_add(current_date, 'snack', 'Cake', -1)$q$, '22023', '0 to 5000', 'and not negative');
SELECT test.expect_err($q$SELECT public.portal_food_add(current_date, 'snack', 'Shake', 200, 501)$q$, '22023', 'Protein, carbs and fat', 'macros are capped');
SELECT test.expect_err($q$SELECT public.portal_food_add(current_date + 5, 'snack', 'Later', 100)$q$, '22023', 'not in the future', 'no logging days ahead');
SELECT test.expect_err($q$SELECT public.portal_fitness_goal_set(500)$q$, '22023', '800 to 6000', 'a target is realistic');
SELECT test.expect_err($q$SELECT public.portal_fitness_range(current_date - 100, current_date)$q$, '22023', '93 days', 'a range is at most 93 days');
SELECT public.portal_fitness_goal_set(NULL);
SELECT test.ok((SELECT public.portal_fitness_day(current_date) ->> 'calorie_target') IS NULL, 'a target can be cleared');
SELECT public.portal_fitness_goal_set(1900, 140);

-- Another customer sees and changes none of it.
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok((SELECT jsonb_array_length(public.portal_fitness_day(current_date) -> 'food')) = 0, 'another customer sees none of it');
SELECT test.ok((SELECT public.portal_fitness_day(current_date) ->> 'calorie_target') IS NULL, 'nor the target');
SELECT test.expect_err(format($q$SELECT public.portal_food_delete(%L)$q$, test.id('oats')), 'P0002', 'not found', 'nor deletes it');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_food_delete(test.id('chicken'));
SELECT test.ok((SELECT jsonb_array_length(public.portal_fitness_day(current_date) -> 'food')) = 1, 'the owner deletes an entry');
SELECT public.portal_food_add(current_date, 'lunch', 'Chicken rice', 650, 45, 80, 12);

-- ==========================================================================
-- 1b. Barcodes: the person's own memory of a scanned product
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT test.ok(public.portal_food_barcode('6281007012345') IS NULL, 'an unknown barcode returns nothing');
SELECT public.portal_food_add(current_date - 2, 'breakfast', 'Laban up', 120, 6, 9, 6, '6281007012345');
SELECT public.portal_food_add(current_date - 1, 'snack', 'Greek yoghurt', 150, 15, 8, 6, ' 6281007012345 ');
SELECT public.portal_food_add(current_date, 'snack', 'Apple', 80);
SELECT test.ok((SELECT public.portal_food_barcode('6281007012345') ->> 'name') = 'Greek yoghurt', 'a barcode returns what was logged last time');
SELECT test.ok((SELECT (public.portal_food_barcode('6281007012345') ->> 'calories')::integer) = 150
           AND (SELECT (public.portal_food_barcode('6281007012345') ->> 'last_eaten')::date) = current_date - 1, 'with its numbers and date');
SELECT test.expect_err($q$SELECT public.portal_food_add(current_date, 'snack', 'Bar', 200, NULL, NULL, NULL, '12AB')$q$, '22023', '8 to 14 digits', 'a barcode is digits only');
SELECT test.expect_err($q$SELECT public.portal_food_barcode('123')$q$, '22023', '8 to 14 digits', 'and the lookup checks it too');
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok(public.portal_food_barcode('6281007012345') IS NULL, 'another person''s scans are not shared');
SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.portal_food_barcode('6281007012345')$q$, '42501', NULL, 'signed-out people cannot look one up');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');

-- ==========================================================================
-- 2. Own workouts and sets
-- ==========================================================================
INSERT INTO test.ids VALUES ('push', public.portal_workout_save(NULL, current_date, '  Push day ', '[
  {"exercise": " Bench press ", "reps": 8, "weight_kg": 60},
  {"exercise": "Bench press", "reps": 8, "weight_kg": 62.5},
  {"exercise": "Push-up", "reps": 20, "weight_kg": null},
  {"exercise": "Dips", "reps": 10}
]'::jsonb, 'Felt strong', 55, 320));

SELECT test.ok((SELECT w ->> 'title' = 'Push day' AND jsonb_array_length(w -> 'sets') = 4 AND (w ->> 'editable')::boolean AND w ->> 'source' = ''
                FROM jsonb_array_elements(public.portal_fitness_day(current_date) -> 'workouts') AS w), 'a workout is saved with its sets, in order');
SELECT test.ok((SELECT (w -> 'sets' -> 0 ->> 'exercise') = 'Bench press' AND (w -> 'sets' -> 1 ->> 'weight_kg')::numeric = 62.5 AND (w -> 'sets' -> 2 -> 'weight_kg') = 'null'::jsonb
                FROM jsonb_array_elements(public.portal_fitness_day(current_date) -> 'workouts') AS w), 'exercise names are trimmed; bodyweight sets have no weight');
SELECT test.ok((SELECT (d ->> 'workouts')::integer = 1 AND (d ->> 'sets')::integer = 4 AND (d ->> 'burned')::integer = 320
                FROM jsonb_array_elements(public.portal_fitness_range(current_date, current_date) -> 'days') AS d), 'the day totals count workouts, sets and calories burned');

SELECT public.portal_workout_save(test.id('push'), current_date, 'Push day', '[{"exercise": "Bench press", "reps": 5, "weight_kg": 70}]'::jsonb);
SELECT test.ok((SELECT jsonb_array_length(w -> 'sets') = 1 AND w ->> 'notes' = '' AND w -> 'calories_burned' = 'null'::jsonb
                FROM jsonb_array_elements(public.portal_fitness_day(current_date) -> 'workouts') AS w), 'saving again replaces the sets and details');

SELECT test.expect_err($q$SELECT public.portal_workout_save(NULL, current_date, 'Empty', '[]'::jsonb)$q$, '22023', 'at least one set', 'a workout needs a set');
SELECT test.expect_err($q$SELECT public.portal_workout_save(NULL, current_date, 'x', '[{"exercise": "", "reps": 5}]'::jsonb)$q$, '22023', 'exercise name', 'a set needs an exercise');
SELECT test.expect_err($q$SELECT public.portal_workout_save(NULL, current_date, 'x', '[{"exercise": "Squat", "reps": 0}]'::jsonb)$q$, '22023', 'Reps are', 'reps start at 1');
SELECT test.expect_err($q$SELECT public.portal_workout_save(NULL, current_date, 'x', '[{"exercise": "Squat", "reps": 5.5}]'::jsonb)$q$, '22023', 'Reps are', 'reps are whole');
SELECT test.expect_err($q$SELECT public.portal_workout_save(NULL, current_date, 'x', '[{"exercise": "Squat", "reps": "5"}]'::jsonb)$q$, '22023', 'Reps are', 'reps are numbers');
SELECT test.expect_err($q$SELECT public.portal_workout_save(NULL, current_date, 'x', '[{"exercise": "Squat", "reps": 5, "weight_kg": 1200}]'::jsonb)$q$, '22023', '0 to 1000 kg', 'weight is capped');
SELECT test.expect_err($q$SELECT public.portal_workout_save(NULL, current_date, 'x', '[{"exercise": "Squat", "reps": 5, "weight_kg": "heavy"}]'::jsonb)$q$, '22023', '0 to 1000 kg', 'weight is a number');
SELECT test.expect_err(format($q$SELECT public.portal_workout_save(NULL, current_date, 'x', %L::jsonb)$q$, (SELECT jsonb_agg(jsonb_build_object('exercise', 'Row', 'reps', 10)) FROM generate_series(1, 101))), '22023', 'up to 100 sets', 'at most 100 sets');
SELECT test.expect_err($q$SELECT public.portal_workout_save(NULL, current_date, 'x', '[{"exercise": "Run", "reps": 1}]'::jsonb, NULL, 0)$q$, '22023', 'Duration', 'a duration is at least a minute');
SELECT test.expect_err($q$SELECT public.portal_workout_save(NULL, current_date, repeat('x', 61), '[{"exercise": "Run", "reps": 1}]'::jsonb)$q$, '22023', '60 characters', 'workout names are short');
SELECT test.ok((SELECT jsonb_array_length(public.portal_fitness_day(current_date) -> 'workouts')) = 1, 'a refused save changes nothing');

INSERT INTO test.ids VALUES ('legs-old', public.portal_workout_save(NULL, current_date - 10, 'Legs', '[{"exercise": "Back squat", "reps": 5, "weight_kg": 90}, {"exercise": "Back squat", "reps": 5, "weight_kg": 95}]'::jsonb));
SELECT public.portal_workout_save(NULL, current_date - 3, 'Legs', '[{"exercise": "back squat", "reps": 3, "weight_kg": 100}, {"exercise": "Lunge", "reps": 12, "weight_kg": 20}]'::jsonb);

SELECT test.ok((SELECT (public.portal_exercise_history('Back Squat') -> 'best' ->> 'weight_kg')::numeric) = 100, 'history finds the best set, whatever the case');
SELECT test.ok((SELECT jsonb_array_length(public.portal_exercise_history('back squat') -> 'sessions')) = 2, 'and each session');
SELECT test.ok((SELECT (public.portal_exercise_history('back squat') -> 'sessions' -> 0 ->> 'day')::date) = current_date - 3, 'newest first');
SELECT test.ok((SELECT public.portal_fitness_recents() -> 'exercises' ->> 0) = 'Bench press', 'recent exercises, newest first');
SELECT test.ok((SELECT jsonb_array_length(public.portal_fitness_recents() -> 'exercises')) = 3, 'each exercise once, whatever the case');
SELECT test.ok((SELECT jsonb_array_length(public.portal_fitness_recents() -> 'foods')) = 3
            AND (SELECT public.portal_fitness_recents() -> 'foods' -> 0 ->> 'name') = 'Chicken rice', 'recent foods, each once, newest first');

SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err(format($q$SELECT public.portal_workout_save(%L, current_date, 'Mine now', '[{"exercise": "Run", "reps": 1}]'::jsonb)$q$, test.id('push')), 'P0002', 'not found', 'another customer cannot overwrite a workout');
SELECT test.expect_err(format($q$SELECT public.portal_workout_delete(%L)$q$, test.id('push')), 'P0002', 'not found', 'nor delete it');
SELECT test.ok((SELECT jsonb_array_length(public.portal_fitness_recents() -> 'exercises')) = 0, 'nor sees its exercises');
SELECT test.ok((SELECT public.portal_exercise_history('bench press') -> 'best') = 'null'::jsonb, 'nor its history');

-- ==========================================================================
-- 3. Sharing with a trainer
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok((SELECT (public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 13, current_date) ->> 'shared')::boolean) = false, 'before sharing, the trainer sees it is not shared');
SELECT test.ok((SELECT jsonb_array_length(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 13, current_date) -> 'food')) = 0, 'and no food');
SELECT test.ok((SELECT jsonb_array_length(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 13, current_date) -> 'workouts')) = 0, 'and none of the client''s own workouts');
SELECT test.ok((SELECT public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 13, current_date) ->> 'calorie_target') IS NULL, 'nor the target');
SELECT test.ok((SELECT bool_and((d ->> 'calories')::integer = 0) FROM jsonb_array_elements(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 13, current_date) -> 'days') AS d), 'nor calories in the day totals');

SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err($q$SELECT public.portal_fitness_share('22222222-0000-0000-0000-0000000000d1', true)$q$, 'P0002', 'not found', 'only the member can share their log');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(public.portal_fitness_share('22222222-0000-0000-0000-0000000000d1', true), 'the client shares with their trainer');
SELECT test.ok((SELECT public.portal_fitness_day(current_date) -> 'shared_member_ids') = '["22222222-0000-0000-0000-0000000000d1"]'::jsonb, 'the day says who sees it');

SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok((SELECT (public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 13, current_date) ->> 'shared')::boolean), 'now it is shared');
SELECT test.ok((SELECT jsonb_array_length(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 13, current_date) -> 'food')) = 3, 'the trainer sees the food in range');
SELECT test.ok((SELECT jsonb_array_length(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 13, current_date) -> 'workouts')) = 3, 'and the client''s own workouts');
SELECT test.ok((SELECT bool_and(NOT (w ->> 'editable')::boolean) FROM jsonb_array_elements(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 13, current_date) -> 'workouts') AS w), 'read-only');
SELECT test.ok((SELECT (public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 13, current_date) ->> 'calorie_target')::integer) = 1900, 'and the target');
SELECT test.expect_err(format($q$SELECT public.member_workout_save('22222222-0000-0000-0000-0000000000d1', %L, current_date, 'Edited', '[{"exercise": "Run", "reps": 1}]'::jsonb)$q$, test.id('push')), 'P0002', 'not found', 'a trainer cannot edit the client''s own workout');
SELECT test.expect_err(format($q$SELECT public.member_workout_delete(%L)$q$, test.id('push')), 'P0002', 'not found', 'nor delete it');

-- The share is per membership: Alpha Gym still sees nothing.
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok((SELECT (public.member_fitness('22222222-0000-0000-0000-0000000000a1', current_date - 13, current_date) ->> 'shared')::boolean) = false, 'another membership of the same client stays private');
SELECT test.expect_err($q$SELECT public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 13, current_date)$q$, 'P0002', 'Member not found', 'another business cannot read the trainer''s member');

-- ==========================================================================
-- 4. Sessions the trainer logs
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
INSERT INTO test.ids VALUES ('coached', public.member_workout_save('22222222-0000-0000-0000-0000000000d2', NULL, current_date, '1:1 Strength', '[
  {"exercise": "Deadlift", "reps": 5, "weight_kg": 120}, {"exercise": "Deadlift", "reps": 5, "weight_kg": 130}
]'::jsonb, 'Good bracing', 60));
SELECT public.member_workout_save('22222222-0000-0000-0000-0000000000d3', NULL, current_date, 'Intro', '[{"exercise": "Goblet squat", "reps": 10, "weight_kg": 16}]'::jsonb);

SELECT test.ok((SELECT jsonb_array_length(public.member_fitness('22222222-0000-0000-0000-0000000000d2', current_date - 6, current_date) -> 'workouts')) = 1, 'the trainer sees the session they logged');
SELECT test.ok((SELECT (w ->> 'editable')::boolean AND w ->> 'source' = 'Delta PT' FROM jsonb_array_elements(public.member_fitness('22222222-0000-0000-0000-0000000000d2', current_date - 6, current_date) -> 'workouts') AS w), 'and can edit it');
SELECT test.ok((SELECT (public.member_fitness('22222222-0000-0000-0000-0000000000d2', current_date - 6, current_date) ->> 'shared')::boolean) = false, 'logging a session does not open the client''s own log');
SELECT test.ok((SELECT (public.member_fitness('22222222-0000-0000-0000-0000000000d3', current_date - 6, current_date) ->> 'linked')::boolean) = false
           AND (SELECT jsonb_array_length(public.member_fitness('22222222-0000-0000-0000-0000000000d3', current_date - 6, current_date) -> 'workouts')) = 1, 'a member without the app can still have sessions logged');
SELECT test.ok((SELECT public.member_fitness('22222222-0000-0000-0000-0000000000d2', current_date - 6, current_date) -> 'recent_exercises') ? 'Goblet squat', 'exercise suggestions come from the business''s sessions');

SELECT public.member_workout_save('22222222-0000-0000-0000-0000000000d2', test.id('coached'), current_date, '1:1 Strength', '[{"exercise": "Deadlift", "reps": 3, "weight_kg": 140}]'::jsonb);
SELECT test.ok((SELECT jsonb_array_length(w -> 'sets') FROM jsonb_array_elements(public.member_fitness('22222222-0000-0000-0000-0000000000d2', current_date - 6, current_date) -> 'workouts') AS w) = 1, 'the trainer edits the session');
SELECT test.expect_err(format($q$SELECT public.member_workout_save('22222222-0000-0000-0000-0000000000d3', %L, current_date, 'Moved', '[{"exercise": "Run", "reps": 1}]'::jsonb)$q$, test.id('coached')), 'P0002', 'not found', 'a session cannot be moved to another member');

-- The client sees it, read-only, labelled with the business.
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok((SELECT w ->> 'source' = 'Delta PT' AND NOT (w ->> 'editable')::boolean AND w ->> 'title' = '1:1 Strength'
                FROM jsonb_array_elements(public.portal_fitness_day(current_date) -> 'workouts') AS w), 'the client sees the session from their trainer');
SELECT test.ok((SELECT (public.portal_exercise_history('deadlift') -> 'best' ->> 'weight_kg')::numeric) = 140, 'and it counts in their history');
SELECT test.expect_err(format($q$SELECT public.portal_workout_delete(%L)$q$, test.id('coached')), 'P0002', 'not found', 'but cannot delete it');
SELECT test.expect_err(format($q$SELECT public.portal_workout_save(%L, current_date, 'x', '[{"exercise": "Run", "reps": 1}]'::jsonb)$q$, test.id('coached')), 'P0002', 'not found', 'or change it');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((SELECT count(*) FROM jsonb_array_elements(public.portal_fitness_day(current_date) -> 'workouts') AS w WHERE w ->> 'source' <> '') = 0, 'other clients do not see it');

-- Other businesses are refused.
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.expect_err($q$SELECT public.member_workout_save('22222222-0000-0000-0000-0000000000d2', NULL, current_date, 'x', '[{"exercise": "Run", "reps": 1}]'::jsonb)$q$, 'P0002', 'Member not found', 'another business cannot log for the member');
SELECT test.expect_err(format($q$SELECT public.member_workout_delete(%L)$q$, test.id('coached')), 'P0002', 'not found', 'nor delete the session');
SELECT test.become('00000000-0000-0000-0000-0000000000e1');
SELECT test.expect_err($q$SELECT public.member_workout_save('22222222-0000-0000-0000-0000000000e2', NULL, current_date, 'x', '[{"exercise": "Run", "reps": 1}]'::jsonb)$q$, '42501', 'subscription', 'a business without a subscription cannot log sessions');
SELECT test.ok((SELECT jsonb_array_length(public.member_fitness('22222222-0000-0000-0000-0000000000e2', current_date - 6, current_date) -> 'workouts')) = 0, 'but can still read the log');

-- Customers without staff access cannot use the staff functions.
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT test.expect_err($q$SELECT public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date, current_date)$q$, '42501', 'manage members', 'a customer cannot read a member''s log');
SELECT test.expect_err($q$SELECT public.member_workout_delete('00000000-0000-0000-0000-00000000dead')$q$, '42501', 'manage members', 'or delete sessions');

-- ==========================================================================
-- 5. Unlinking ends the share; the trainer's own sessions stay with the business
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_fitness_share('22222222-0000-0000-0000-0000000000d1', false);
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok((SELECT (public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 13, current_date) ->> 'shared')::boolean) = false, 'the client can stop sharing');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_fitness_share('22222222-0000-0000-0000-0000000000d1', true);
SELECT public.portal_unlink('22222222-0000-0000-0000-0000000000d1');
RESET ROLE;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.fitness_shares WHERE member_id = '22222222-0000-0000-0000-0000000000d1'), 'unlinking the membership removes the share');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok((SELECT (public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 13, current_date) ->> 'shared')::boolean) = false, 'and the trainer no longer sees the log');

SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT public.portal_unlink('22222222-0000-0000-0000-0000000000d2');
SELECT test.ok((SELECT jsonb_array_length(public.portal_fitness_day(current_date) -> 'workouts')) = 0, 'after unlinking, the trainer''s sessions leave the client''s app');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok((SELECT jsonb_array_length(public.member_fitness('22222222-0000-0000-0000-0000000000d2', current_date - 6, current_date) -> 'workouts')) = 1, 'but stay with the business');
SELECT public.member_workout_delete(test.id('coached'));
SELECT test.ok((SELECT jsonb_array_length(public.member_fitness('22222222-0000-0000-0000-0000000000d2', current_date - 6, current_date) -> 'workouts')) = 0, 'the trainer deletes a session');

-- Deleting an account removes its log.
RESET ROLE;
DELETE FROM auth.users WHERE id = '00000000-0000-0000-0000-0000000000c1';
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.fitness_food WHERE user_id = '00000000-0000-0000-0000-0000000000c1')
           AND NOT EXISTS (SELECT 1 FROM public.fitness_goals)
           AND NOT EXISTS (SELECT 1 FROM public.fitness_workouts WHERE user_id IS NOT NULL), 'deleting the account deletes the food, target and own workouts');
SELECT test.ok((SELECT count(*) FROM public.fitness_food WHERE user_id = '00000000-0000-0000-0000-0000000000c3') = 3, 'and leaves other people''s log alone');

-- ==========================================================================
-- 6. Privileges
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err($q$SELECT * FROM public.fitness_food$q$, '42501', NULL, 'the browser cannot read the food table');
SELECT test.expect_err($q$SELECT * FROM public.fitness_workouts$q$, '42501', NULL, 'nor the workouts');
SELECT test.expect_err($q$INSERT INTO public.fitness_shares (member_id, user_id) VALUES ('22222222-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000c2')$q$, '42501', NULL, 'nor write a share directly');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.expect_err($q$SELECT * FROM public.fitness_sets$q$, '42501', NULL, 'staff cannot read the tables directly either');

SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.portal_fitness_day(current_date)$q$, '42501', NULL, 'signed-out people get nothing');

RESET ROLE;
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace
    AND (p.proname LIKE 'fitness\_%' OR p.proname = 'members_fitness_share_cleanup')
    AND (has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE'))
), 'the fitness_* helpers are internal');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace
    AND (p.proname LIKE 'portal\_fitness%' OR p.proname LIKE 'portal\_food%' OR p.proname LIKE 'portal\_workout%'
         OR p.proname LIKE 'portal\_goal%' OR p.proname LIKE 'portal\_weight%' OR p.proname LIKE 'portal\_measurements%'
         OR p.proname LIKE 'portal\_water%' OR p.proname LIKE 'portal\_week%'
         OR p.proname = 'portal_exercise_history' OR p.proname LIKE 'member\_fitness%' OR p.proname LIKE 'member\_workout%')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE'))
), 'the portal and member functions are for signed-in people only');
SELECT test.ok((SELECT bool_and(c.relrowsecurity) FROM pg_class AS c
                WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('fitness_workouts', 'fitness_sets', 'fitness_food', 'fitness_goals', 'fitness_shares',
                                                                                    'fitness_profiles', 'fitness_goal_history',
                                                                                    'fitness_weights', 'fitness_measurements', 'fitness_water',
                                                                                    'fitness_checkin_weeks')), 'row level security is on for every fitness table');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
