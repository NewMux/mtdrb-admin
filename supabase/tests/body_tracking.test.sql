-- Tests for 20261230090000_body_tracking.sql: weigh-ins and the smoothed
-- trend, goal progress, measurements with the US Navy estimate, water, the
-- week summary and the weekly check-in, the tracking gate on the new entries,
-- the shared view for staff, and that none of it earns XP.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/body_tracking.test.sql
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

-- The internal helpers, for checks made while signed in.
CREATE FUNCTION test.navy(p_sex text, p_h numeric, p_waist numeric, p_neck numeric, p_hips numeric)
RETURNS numeric LANGUAGE sql SECURITY DEFINER AS $$ SELECT public.fitness_navy_body_fat(p_sex, p_h, p_waist, p_neck, p_hips) $$;
CREATE FUNCTION test.adaptive(p_sex text, p_w numeric, p_tdee numeric, p_goal text, p_rate numeric, p_maint boolean)
RETURNS integer LANGUAGE sql SECURITY DEFINER AS $$ SELECT public.fitness_adaptive_calories(p_sex, p_w, p_tdee, p_goal, p_rate, p_maint) $$;

-- The last finished week (Monday to Sunday).
CREATE FUNCTION test.ws() RETURNS date LANGUAGE sql AS $$ SELECT date_trunc('week', current_date)::date - 7 $$;

-- --------------------------------------------------------------------------
-- Fixtures
--   c1: customer with personal tracking; linked to Delta PT (trainer, entitled)
--   c2: customer without personal tracking
--   c3: customer whose tracking will lapse
--   d1: Delta PT's admin
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'c1@mail.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000c2', 'c2@mail.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000c3', 'c3@mail.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000d1', 'delta@coach.dev', '{}');
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'tracking', 'active', 'test'),
  ('00000000-0000-0000-0000-0000000000c3', 'tracking', 'active', 'test');
INSERT INTO public.tenants (id, name, kind) VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Delta PT', 'trainer');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'admin');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end)
VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'active', 'pro', 30, 'USD', 'apple', 'rc_d', now() + interval '20 days');
SELECT set_config('request.jwt.claims', '', true);
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, user_id) VALUES
  ('22222222-0000-0000-0000-0000000000d1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'C', 'One', 'c1@mail.dev', 'PT', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000c1');

-- ==========================================================================
-- 1. Weigh-ins and the trend
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT public.portal_weight_log(current_date - 2, 80);
SELECT test.ok((public.portal_weight_trend(current_date - 10, current_date) ->> 'trend_kg')::numeric = 80
           AND (public.portal_weight_trend(current_date - 10, current_date) ->> 'weigh_ins')::integer = 1, 'the first weigh-in is the trend');
SELECT test.put('w', public.portal_weight_log(current_date, 82, 20));
-- Day -1 counts as 81 (the line between): 80 + 0.1 x 1 = 80.1, then 80.1 + 0.1 x 1.9 = 80.29.
SELECT test.ok((test.v('w') ->> 'trend_kg')::numeric = 80.29, 'the trend smooths with alpha 0.1 over a filled-in gap');
SELECT test.ok(test.v('w') -> 'latest' ->> 'weight_kg' = '82.00' AND (test.v('w') -> 'latest' ->> 'body_fat_pct')::numeric = 20,
               'the latest weigh-in comes with it');
SELECT test.ok(jsonb_array_length(public.portal_weight_trend(current_date - 10, current_date) -> 'entries') = 2
           AND jsonb_array_length(public.portal_weight_trend(current_date - 10, current_date) -> 'trend') = 3
           AND (public.portal_weight_trend(current_date - 10, current_date) -> 'trend' -> 1 ->> 'trend_kg')::numeric = 80.1,
               'the trend line has every day, the entries only the weigh-ins');
SELECT test.ok(jsonb_array_length(public.portal_weight_trend(current_date - 1, current_date) -> 'entries') = 1, 'and the range is respected');
SELECT public.portal_weight_log(current_date, 81.5);
SELECT test.ok((SELECT count(*) FROM jsonb_array_elements(public.portal_weight_trend(current_date - 10, current_date) -> 'entries')) = 2
           AND public.portal_weight_trend(current_date - 10, current_date) -> 'latest' ->> 'weight_kg' = '81.50'
           AND public.portal_weight_trend(current_date - 10, current_date) -> 'latest' ->> 'body_fat_pct' IS NULL,
               'logging a day again corrects it (one weigh-in a day)');
SELECT test.ok((public.portal_fitness_day(current_date) -> 'weight' ->> 'weight_kg')::numeric = 81.5
           AND public.portal_fitness_day(current_date - 1) -> 'weight' = 'null'::jsonb, 'the day view has its weigh-in');
SELECT test.ok((SELECT (d ->> 'weight_kg')::numeric FROM jsonb_array_elements(public.portal_fitness_range(current_date - 2, current_date) -> 'days') AS d
                WHERE d ->> 'day' = (current_date - 2)::text) = 80, 'and the range view');
SELECT test.expect_err($q$SELECT public.portal_weight_log(current_date, 29)$q$, '22023', 'Weight is 30 to 300 kg', 'a weight under 30 kg is refused');
SELECT test.expect_err($q$SELECT public.portal_weight_log(current_date, NULL)$q$, '22023', 'Weight is 30 to 300 kg', 'a weigh-in needs a weight');
SELECT test.expect_err($q$SELECT public.portal_weight_log(current_date, 80, 90)$q$, '22023', 'Body fat is 3 to 70%', 'body fat is bounded');
SELECT test.expect_err($q$SELECT public.portal_weight_log(current_date + 3, 80)$q$, '22023', NULL, 'a weigh-in cannot be in the future');
SELECT test.expect_err($q$SELECT public.portal_weight_trend(current_date - 800, current_date)$q$, '22023', 'at most 730 days', 'the trend is at most two years at a time');
SELECT public.portal_weight_delete(current_date);
SELECT test.ok((public.portal_weight_trend(current_date - 10, current_date) ->> 'weigh_ins')::integer = 1, 'a weigh-in can be deleted');
SELECT test.expect_err($q$SELECT public.portal_weight_delete(current_date)$q$, 'P0002', 'no weigh-in', 'deleting a day without one says so');

-- Two years of daily weigh-ins come back quickly (the trend is one pass).
RESET ROLE;
INSERT INTO public.fitness_weights (user_id, day, weight_kg)
SELECT '00000000-0000-0000-0000-0000000000c3', current_date - 3 - n, 80 + sin(n / 10.0)
FROM generate_series(0, 727) AS n;
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
DO $$
DECLARE t0 timestamptz := clock_timestamp();
BEGIN
  PERFORM public.portal_weight_trend(current_date - 729, current_date);
  PERFORM public.portal_progress(current_date);
  PERFORM test.ok(clock_timestamp() - t0 < interval '2 seconds', 'two years of weigh-ins load well under the 8 s timeout');
END;
$$;
RESET ROLE;
DELETE FROM public.fitness_weights WHERE user_id = '00000000-0000-0000-0000-0000000000c3' AND day < current_date - 2;

-- ==========================================================================
-- 2. Goal progress (c1: man, 30, 180 cm, 90 kg, losing to 80 kg)
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_fitness_profile_save('male', (current_date - interval '30 years 2 months')::date, 180, 90, 'moderate',
                                          'intermediate', 4, 60, ARRAY['full_gym'], 'gym', 'metric', false);
SELECT public.portal_goal_set('lose_weight', 80, 0.5);
SELECT test.put('g0', public.portal_progress(current_date) -> 'goal');
SELECT test.ok(test.v('g0') ->> 'goal_type' = 'lose_weight' AND (test.v('g0') ->> 'start_weight_kg')::numeric = 90
           AND (test.v('g0') ->> 'current_kg')::numeric = 90 AND test.v('g0') ->> 'current_source' = 'profile'
           AND (test.v('g0') ->> 'target_weight_kg')::numeric = 80, 'portal_progress has a goal block, from the profile before any weigh-in');
SELECT test.ok((test.v('g0') ->> 'percent')::integer = 0 AND (test.v('g0') ->> 'planned_rate_kg')::numeric = -0.5
           AND test.v('g0') ->> 'status' = 'not_enough_data' AND test.v('g0') ->> 'projected_date' IS NULL,
               'with no trend yet: 0%, the planned pace, and not enough data');
SELECT test.ok(public.portal_fitness_profile() -> 'progress' ->> 'goal_type' = 'lose_weight', 'the profile carries the progress too');

-- Five weeks of weigh-ins ending last Sunday, 90 kg falling 0.1 kg a day, and
-- 2,400 kcal eaten on 26 of the last 28 days.
RESET ROLE;
INSERT INTO public.fitness_weights (user_id, day, weight_kg)
SELECT '00000000-0000-0000-0000-0000000000c1', test.ws() + 6 - n, 86.6 + 0.1 * n
FROM generate_series(0, 34) AS n;
INSERT INTO public.fitness_food (user_id, eaten_on, meal, name, calories, protein_g, carbs_g, fat_g)
SELECT '00000000-0000-0000-0000-0000000000c1', test.ws() + 6 - n, 'lunch', 'Plate', 2400, 150, 250, 80
FROM generate_series(0, 27) AS n WHERE n NOT IN (10, 20);
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.put('g1', public.portal_progress(current_date) -> 'goal');
SELECT test.ok(test.v('g1') ->> 'current_source' = 'trend' AND (test.v('g1') ->> 'current_kg')::numeric > 86.6
           AND (test.v('g1') ->> 'current_kg')::numeric < 90, 'after weigh-ins the current weight is the trend (it lags the scale)');
SELECT test.ok((test.v('g1') ->> 'actual_rate_kg')::numeric < -0.4 AND (test.v('g1') ->> 'actual_rate_kg')::numeric > -0.8,
               'the actual pace is the trend''s over 28 days');
SELECT test.ok(test.v('g1') ->> 'status' IN ('on_track', 'ahead', 'behind') AND test.v('g1') ->> 'projected_date' IS NOT NULL
           AND (test.v('g1') ->> 'projected_date')::date > current_date
           AND (test.v('g1') ->> 'percent')::integer BETWEEN 1 AND 99, 'moving towards the target: a status, a percent and a projected date');
SELECT test.ok((test.v('g1') ->> 'change_kg')::numeric < 0
           AND (test.v('g1') ->> 'remaining_kg')::numeric = 80 - (test.v('g1') ->> 'current_kg')::numeric, 'change and remaining add up');
SELECT test.ok(abs((public.portal_fitness_profile() ->> 'latest_weight_kg')::numeric - (test.v('g1') ->> 'current_kg')::numeric) < 0.5,
               'the profile''s latest weight is the trend');
-- A weigh-in moves the profile to the trend, and auto targets follow it past 1 kg.
SELECT public.portal_weight_log(test.ws() + 6, 86.6);
SELECT test.ok((public.portal_fitness_profile() -> 'profile' ->> 'weight_kg')::numeric < 89
           AND EXISTS (SELECT 1 FROM jsonb_array_elements(public.portal_goal_history()) AS h WHERE h ->> 'end_reason' = 'recomputed'),
               'a weigh-in brings the profile''s weight and the auto targets along');

-- Moving away and reaching the target.
RESET ROLE;
CREATE TEMP TABLE c1_weights AS SELECT * FROM public.fitness_weights WHERE user_id = '00000000-0000-0000-0000-0000000000c1';
UPDATE public.fitness_weights SET weight_kg = 90 + (90 - weight_kg) WHERE user_id = '00000000-0000-0000-0000-0000000000c1';
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(public.portal_progress(current_date) -> 'goal' ->> 'status' = 'moving_away'
           AND public.portal_progress(current_date) -> 'goal' ->> 'projected_date' IS NULL
           AND (public.portal_progress(current_date) -> 'goal' ->> 'percent')::integer = 0, 'gaining on a loss goal: moving away, no date, 0%');
RESET ROLE;
UPDATE public.fitness_weights SET weight_kg = 79 WHERE user_id = '00000000-0000-0000-0000-0000000000c1';
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(public.portal_progress(current_date) -> 'goal' ->> 'status' = 'reached'
           AND (public.portal_progress(current_date) -> 'goal' ->> 'percent')::integer = 100, 'at or past the target: reached, 100%');
RESET ROLE;
DELETE FROM public.fitness_weights WHERE user_id = '00000000-0000-0000-0000-0000000000c1';
INSERT INTO public.fitness_weights SELECT * FROM c1_weights;
UPDATE public.fitness_profiles SET weight_kg = 90 WHERE user_id = '00000000-0000-0000-0000-0000000000c1';

-- ==========================================================================
-- 3. Measurements
-- ==========================================================================
SELECT test.ok(test.navy('male', 180, 90, 40, NULL) = 18.4, 'US Navy estimate for men (neck and waist)');
SELECT test.ok(test.navy('female', 165, 80, 34, 100) = 31.4, 'and for women (with hips)');
SELECT test.ok(test.navy('female', 165, 80, 34, NULL) IS NULL AND test.navy('male', NULL, 90, 40, NULL) IS NULL
           AND test.navy('male', 180, 38, 40, NULL) IS NULL, 'none without the hips (women), the height, or a waist over the neck');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.put('m', public.portal_measurements_save(current_date - 20, p_waist_cm => 94, p_neck_cm => 40, p_chest_cm => 104));
SELECT test.ok((test.v('m') ->> 'waist_cm')::numeric = 94 AND (test.v('m') ->> 'navy_body_fat_pct')::numeric > 15,
               'saving measurements returns them with the estimate from the profile''s height');
SELECT public.portal_measurements_save(current_date - 6, p_waist_cm => 91.5, p_neck_cm => 40, p_arm_cm => 36);
SELECT test.ok(jsonb_array_length(public.portal_measurements_list(current_date - 30, current_date) -> 'entries') = 2
           AND public.portal_measurements_list(current_date - 30, current_date) -> 'entries' -> 0 ->> 'day' = (current_date - 6)::text,
               'the list is newest first');
SELECT test.ok((public.portal_measurements_list(current_date - 30, current_date) -> 'changes' ->> 'waist_cm')::numeric = -2.5
           AND (public.portal_measurements_list(current_date - 30, current_date) -> 'changes' ->> 'navy_body_fat_pct')::numeric < 0
           AND NOT (public.portal_measurements_list(current_date - 30, current_date) -> 'changes' ? 'arm_cm'),
               'changes from the first to the latest, only for fields measured twice');
SELECT public.portal_measurements_save(current_date - 6, p_waist_cm => 92);
SELECT test.ok(public.portal_measurements_list(current_date - 7, current_date) -> 'entries' -> 0 ->> 'neck_cm' IS NULL
           AND (public.portal_measurements_list(current_date - 7, current_date) -> 'entries' -> 0 ->> 'waist_cm')::numeric = 92,
               'saving a day again replaces that day''s measurements');
SELECT test.expect_err($q$SELECT public.portal_measurements_save(current_date)$q$, '22023', 'at least one', 'an empty save is refused');
SELECT test.expect_err($q$SELECT public.portal_measurements_save(current_date, p_waist_cm => 20)$q$, '22023', 'Waist is 40 to 250', 'a waist is bounded');
SELECT test.expect_err($q$SELECT public.portal_measurements_save(current_date, p_neck_cm => 100)$q$, '22023', 'Neck is 20 to 80', 'and a neck');
SELECT test.expect_err($q$SELECT public.portal_measurements_list(current_date - 800, current_date)$q$, '22023', 'at most 730 days', 'the list is at most two years');
SELECT public.portal_measurements_delete(current_date - 20);
SELECT test.ok(jsonb_array_length(public.portal_measurements_list(current_date - 30, current_date) -> 'entries') = 1, 'a day''s measurements can be deleted');
SELECT test.expect_err($q$SELECT public.portal_measurements_delete(current_date - 20)$q$, 'P0002', NULL, 'deleting nothing says so');

-- ==========================================================================
-- 4. Water
-- ==========================================================================
SELECT test.ok((public.portal_fitness_day(current_date) ->> 'water_target_ml')::integer = (public.portal_fitness_profile() -> 'goal' ->> 'water_target_ml')::integer
           AND (public.portal_fitness_day(current_date) ->> 'water_ml')::integer = 0, 'the day shows the water target and none drunk yet');
SELECT test.ok((public.portal_water_add(current_date, 250) ->> 'ml')::integer = 250, 'a glass adds 250 ml');
SELECT test.ok((public.portal_water_add(current_date, 500) ->> 'ml')::integer = 750
           AND (public.portal_water_add(current_date, -1000) ->> 'ml')::integer = 0, 'adding and taking away, never under 0');
SELECT test.ok((public.portal_water_add(current_date, 5000) ->> 'ml')::integer = 5000
           AND (public.portal_water_add(current_date, 5000) ->> 'ml')::integer = 10000
           AND (public.portal_water_add(current_date, 5000) ->> 'ml')::integer = 10000, 'and never over 10 litres');
SELECT test.ok((public.portal_water_add(current_date - 1, -250) ->> 'ml')::integer = 0
           AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.portal_fitness_range(current_date - 1, current_date - 1) -> 'days') AS d
                           WHERE (d ->> 'water_ml')::integer <> 0), 'taking water from an empty day does nothing');
SELECT test.expect_err($q$SELECT public.portal_water_add(current_date, 0)$q$, '22023', 'up to 5000 ml', 'an amount of 0 is refused');
SELECT test.expect_err($q$SELECT public.portal_water_add(current_date, 6000)$q$, '22023', 'up to 5000 ml', 'and more than 5 litres at once');
SELECT test.ok((SELECT (d ->> 'water_ml')::integer FROM jsonb_array_elements(public.portal_fitness_range(current_date, current_date) -> 'days') AS d) = 10000
           AND (public.portal_fitness_range(current_date, current_date) ->> 'water_target_ml')::integer > 0, 'the range view has water and its target');

-- Water logged as food counts too. What that day already held stays: on a Monday or a Tuesday
-- it belongs to the last finished week, which the week summary below counts.
SELECT test.put('food_before', public.portal_fitness_day(current_date - 2) -> 'food');
SELECT public.portal_food_save(NULL, current_date - 2, 'breakfast', 'Water', '[{"name":"Water","amount":600,"unit":"ml","kcal":0,"protein_g":0,"carbs_g":0,"fat_g":0}]');
SELECT test.ok((public.portal_fitness_day(current_date - 2) ->> 'water_ml')::integer = 600
           AND (public.portal_fitness_day(current_date - 2) ->> 'water_food_ml')::integer = 600, 'a glass logged as food is water');
SELECT test.ok((public.portal_water_add(current_date - 2, 250) ->> 'ml')::integer = 850
           AND (public.portal_water_add(current_date - 2, -1000) ->> 'ml')::integer = 600, 'with the buttons'' water added to it; they take back only their own');
SELECT public.portal_food_save(NULL, current_date - 2, 'lunch', 'ماء', '[{"name":"ماء","amount":250,"unit":"ml","kcal":0}]');
SELECT public.portal_food_save(NULL, current_date - 2, 'lunch', 'Bottle', '[{"name":"Mineral water, sparkling","amount":500,"unit":"ml","kcal":0}]');
SELECT public.portal_food_save(NULL, current_date - 2, 'lunch', 'Not water', x.i) FROM (VALUES
  ('[{"name":"Coconut water","amount":330,"unit":"ml","kcal":18}]'::jsonb), ('[{"name":"Watermelon","amount":100,"unit":"g","kcal":30}]'),
  ('[{"name":"ماء ورد","amount":10,"unit":"ml","kcal":0}]'), ('[{"name":"Diet cola","amount":330,"unit":"ml","kcal":0}]'),
  ('[{"name":"Water","amount":300,"unit":"ml","kcal":0},{"name":"Whey","amount":30,"unit":"g","kcal":380}]')) AS x(i);
SELECT public.portal_food_add(current_date - 2, 'snack', 'Water', 0);
SELECT test.ok((public.portal_fitness_day(current_date - 2) ->> 'water_ml')::integer = 1350, 'Arabic and bottled water count; other drinks, recipes and entries with no amount do not');
SELECT test.ok((SELECT (d ->> 'water_ml')::integer FROM jsonb_array_elements(public.portal_fitness_range(current_date - 2, current_date - 2) -> 'days') AS d) = 1350
           AND (public.portal_week_summary(current_date - 2) -> 'water' ->> 'days_logged')::integer >= 1, 'the range and the week say the same');
SELECT public.portal_food_delete((f ->> 'id')::uuid) FROM jsonb_array_elements(public.portal_fitness_day(current_date - 2) -> 'food') AS f
 WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(test.v('food_before')) AS b WHERE b ->> 'id' = f ->> 'id');
SELECT test.ok((public.portal_fitness_day(current_date - 2) ->> 'water_ml')::integer = 0, 'and deleting the entries takes the water back');
-- Without a chosen target: 35 ml per kg of the profile's weight.
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT public.portal_fitness_profile_save('female', (current_date - interval '25 years')::date, 165, 60, 'light');
SELECT test.ok((public.portal_fitness_day(current_date) ->> 'water_target_ml')::integer = 2100, 'with no goal the water target is 35 ml per kg');

-- ==========================================================================
-- 5. The week summary and the weekly check-in (c1, last week)
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
-- Manual targets, so the numbers are known.
SELECT public.portal_goal_set('lose_weight', 80, 0.5, 'manual', 2500, 160, 250, 80);
SELECT test.put('s', public.portal_week_summary(test.ws() + 3));
SELECT test.ok((test.v('s') ->> 'week_start')::date = test.ws() AND (test.v('s') ->> 'week_end')::date = test.ws() + 6
           AND (test.v('s') ->> 'complete')::boolean, 'any day of the week gives the Monday-to-Sunday week');
SELECT test.ok((test.v('s') -> 'food' ->> 'days_logged')::integer = 7 AND (test.v('s') -> 'food' ->> 'avg_calories')::integer = 2400
           AND (test.v('s') -> 'food' ->> 'avg_protein_g')::numeric = 150 AND (test.v('s') -> 'food' ->> 'days_within_10pct')::integer = 7,
               'food: days logged, averages and days near the target');
SELECT test.ok((test.v('s') -> 'targets' ->> 'calorie_target')::integer = 2500 AND (test.v('s') -> 'weight' ->> 'weigh_ins')::integer = 7
           AND (test.v('s') -> 'weight' ->> 'change_kg')::numeric < 0, 'targets and the trend''s change over the week');
SELECT test.ok(test.v('s') -> 'workouts' ->> 'logged' = '0' AND (test.v('s') -> 'workouts' ->> 'training_days')::integer = 4, 'workouts against the training days');
SELECT test.ok(test.v('s') -> 'checkin' IS NOT NULL AND (test.v('s') -> 'checkin' ->> 'available')::boolean
           AND NOT (test.v('s') -> 'checkin' ->> 'decided')::boolean, 'a finished week with enough data has a check-in');
-- Energy out = average intake - trend change x 7700 / days.
SELECT test.ok((test.v('s') -> 'checkin' ->> 'estimated_tdee')::integer
               = (round((2400 - (test.v('s') -> 'checkin' -> 'estimate' ->> 'trend_change_kg')::numeric * 7700 / 27) / 10) * 10)::integer
           AND (test.v('s') -> 'checkin' -> 'estimate' ->> 'window_days')::integer = 28
           AND (test.v('s') -> 'checkin' -> 'estimate' ->> 'food_days')::integer = 26
           AND (test.v('s') -> 'checkin' ->> 'estimated_tdee')::integer > 2400, 'the expenditure estimate comes from intake and the trend');
SELECT test.ok((test.v('s') -> 'checkin' ->> 'suggested_calories')::integer
               = test.adaptive('male', (public.portal_fitness_profile() -> 'profile' ->> 'weight_kg')::numeric,
                               (test.v('s') -> 'checkin' ->> 'estimated_tdee')::numeric, 'lose_weight', 0.5, false)
           AND (test.v('s') -> 'checkin' ->> 'current_calories')::integer = 2500
           AND (test.v('s') -> 'checkin' ->> 'protein_g')::integer > 0 AND (test.v('s') -> 'checkin' ->> 'carbs_g')::integer > 0,
               'the suggestion is the planned pace from the measured expenditure, with macros');
SELECT test.ok(test.adaptive('male', 90, 2800, 'lose_weight', 0.5, false) = 2250
           AND test.adaptive('female', 60, 1500, 'lose_weight', 1, false) = 1200
           AND test.adaptive('male', 70, 2600, 'gain_muscle', NULL, false) = 2790
           AND test.adaptive('male', 70, 2600, 'lose_weight', NULL, true) = 2600, 'the suggestion keeps the safe limits and maintenance-only');
-- This week is not finished, and weeks without enough food are not estimated.
SELECT test.ok(public.portal_week_summary(current_date) -> 'checkin' = 'null'::jsonb
           AND NOT (public.portal_week_summary(current_date) ->> 'complete')::boolean, 'the current week has no check-in yet');
SELECT test.ok(public.portal_week_summary(test.ws() - 35) -> 'checkin' ->> 'reason' = 'not_enough_food_days', 'too few food days: no estimate, and why');
SELECT test.expect_err($q$SELECT public.portal_week_summary(current_date + 9)$q$, '22023', NULL, 'a week that has not started is refused');

-- On a Sunday a phone ahead of the server may already be in Monday, so the week that cannot be
-- answered is the one tomorrow is in.
SELECT test.expect_err($q$SELECT public.portal_week_checkin_decide(date_trunc('week', current_date + 1)::date, true)$q$, '22023', 'last two finished weeks', 'the current week cannot be answered');
SELECT test.expect_err($q$SELECT public.portal_week_checkin_decide(test.ws() - 35, true)$q$, '22023', 'last two finished weeks', 'nor an old one');
SELECT test.put('d', public.portal_week_checkin_decide(test.ws(), true));
SELECT test.ok((test.v('d') -> 'checkin' ->> 'decided')::boolean AND (test.v('d') -> 'checkin' ->> 'accepted')::boolean,
               'accepting records the answer');
SELECT test.ok((public.portal_fitness_profile() -> 'goal' ->> 'calorie_target')::integer = (test.v('s') -> 'checkin' ->> 'suggested_calories')::integer
           AND (public.portal_fitness_profile() -> 'goal' ->> 'protein_target_g')::integer = (test.v('s') -> 'checkin' ->> 'protein_g')::integer
           AND public.portal_fitness_profile() -> 'goal' ->> 'goal_type' = 'lose_weight'
           AND (public.portal_fitness_profile() -> 'goal' ->> 'target_weight_kg')::numeric = 80, 'and sets the suggested targets, keeping the goal');
SELECT test.ok((SELECT h ->> 'end_reason' FROM jsonb_array_elements(public.portal_goal_history()) AS h WHERE h ->> 'ended_on' IS NOT NULL LIMIT 1) = 'checkin',
               'the goal history says the check-in changed it');
SELECT test.expect_err($q$SELECT public.portal_week_checkin_decide(test.ws(), false)$q$, '22023', 'already answered', 'a week is answered once');
SELECT test.ok((public.portal_week_summary(test.ws()) -> 'checkin' ->> 'current_calories')::integer = 2500, 'the answer keeps what the target was');
-- From 'auto' targets, the week before: the water target worked out from the
-- weight keeps following it, while one the person chose stays.
SELECT public.portal_goal_set('lose_weight', 80, 0.5);
SELECT test.ok((public.portal_fitness_profile() -> 'goal' ->> 'water_target_ml') IS NOT NULL
           AND public.portal_fitness_profile() -> 'goal' ->> 'targets_mode' = 'auto', 'auto targets carry a worked-out water target');
SELECT public.portal_week_checkin_decide(test.ws() - 7, true);
SELECT test.ok(public.portal_fitness_profile() -> 'goal' ->> 'targets_mode' = 'manual'
           AND public.portal_fitness_profile() -> 'goal' ->> 'water_target_ml' IS NULL
           AND (public.portal_fitness_day(current_date) ->> 'water_target_ml')::integer
               = least(6000, greatest(1000, round(35 * (public.portal_fitness_profile() -> 'profile' ->> 'weight_kg')::numeric / 50) * 50)),
               'accepting a check-in leaves the water target following the weight');
RESET ROLE;
DELETE FROM public.fitness_checkin_weeks WHERE user_id = '00000000-0000-0000-0000-0000000000c1' AND week_start = test.ws() - 7;
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_goal_set('lose_weight', 80, 0.5, 'auto', p_water_target_ml => 3300);
SELECT public.portal_week_checkin_decide(test.ws() - 7, true);
SELECT test.ok((public.portal_fitness_profile() -> 'goal' ->> 'water_target_ml')::integer = 3300, 'but a water target the person chose stays');

-- Declining keeps the targets (c3 with a week of data).
RESET ROLE;
INSERT INTO public.fitness_weights (user_id, day, weight_kg)
SELECT '00000000-0000-0000-0000-0000000000c3', test.ws() + 6 - n, 60 + 0.02 * n FROM generate_series(0, 30) AS n
ON CONFLICT DO NOTHING;
INSERT INTO public.fitness_food (user_id, eaten_on, meal, name, calories)
SELECT '00000000-0000-0000-0000-0000000000c3', test.ws() + 6 - n, 'dinner', 'Plate', 1900 FROM generate_series(0, 27) AS n;
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT public.portal_goal_set('maintain');
SELECT test.put('c3', public.portal_fitness_profile() -> 'goal');
SELECT public.portal_week_checkin_decide(test.ws(), false);
SELECT test.ok(public.portal_fitness_profile() -> 'goal' ->> 'calorie_target' = test.v('c3') ->> 'calorie_target'
           AND NOT (public.portal_week_summary(test.ws()) -> 'checkin' ->> 'accepted')::boolean, 'declining keeps the targets and is remembered');

-- ==========================================================================
-- 6. No XP, no badge for any of it
-- ==========================================================================
RESET ROLE;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.fitness_badges WHERE user_id = '00000000-0000-0000-0000-0000000000c3'), 'c3 has no badge');
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
-- c3 also logged food, which earns XP as before; take it away and only the
-- body log, water, measurements and the check-in answer are left.
RESET ROLE;
DELETE FROM public.fitness_food WHERE user_id = '00000000-0000-0000-0000-0000000000c3';
DELETE FROM public.fitness_badges WHERE user_id = '00000000-0000-0000-0000-0000000000c3';
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT public.portal_water_add(current_date, 2000);
SELECT public.portal_measurements_save(current_date, p_waist_cm => 70);
SELECT test.ok((public.portal_progress(current_date) ->> 'xp')::integer = 0
           AND jsonb_array_length(public.portal_progress(current_date) -> 'badges') = 0,
               'weigh-ins, water, measurements and a check-in earn no XP and no badge');

-- ==========================================================================
-- 7. The tracking gate
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err($q$SELECT public.portal_weight_log(current_date, 70)$q$, '42501', 'personal tracker', 'a weigh-in needs personal tracking');
SELECT test.expect_err($q$SELECT public.portal_measurements_save(current_date, p_waist_cm => 80)$q$, '42501', 'personal tracker', 'so do measurements');
SELECT test.expect_err($q$SELECT public.portal_water_add(current_date, 250)$q$, '42501', 'personal tracker', 'and water');
SELECT test.ok(jsonb_array_length(public.portal_weight_trend(current_date - 30, current_date) -> 'entries') = 0
           AND public.portal_week_summary(test.ws()) ->> 'week_start' IS NOT NULL
           AND public.portal_measurements_list(current_date - 30, current_date) IS NOT NULL, 'reading stays free');
SELECT test.expect_err($q$SELECT public.portal_week_checkin_decide(test.ws(), true)$q$, 'P0002', 'no suggestion', 'a week without a suggestion cannot be answered');
SELECT public.portal_fitness_profile_save('male', (current_date - interval '40 years')::date, 175, 85, 'light');
SELECT test.ok((public.portal_goal_set('lose_weight', 78) -> 'goal' ->> 'start_weight_kg')::numeric = 85,
               'set-up stays free: the start weight comes from the profile');

-- c3's tracking lapses: corrections and deletions stay free, new days do not.
RESET ROLE;
UPDATE public.app_entitlements SET status = 'revoked' WHERE user_id = '00000000-0000-0000-0000-0000000000c3';
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT public.portal_weight_log(current_date - 2, 79.5);
SELECT test.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(public.portal_weight_trend(current_date - 3, current_date) -> 'entries') AS e
                       WHERE (e ->> 'weight_kg')::numeric = 79.5), 'a lapsed subscriber can still correct a weigh-in');
SELECT test.expect_err($q$SELECT public.portal_weight_log(current_date, 79)$q$, '42501', NULL, 'but not add a new day');
SELECT test.ok((public.portal_water_add(current_date, -500) ->> 'ml')::integer = 1500, 'water already logged can be corrected');
SELECT test.expect_err($q$SELECT public.portal_water_add(current_date - 1, 250)$q$, '42501', NULL, 'but a new day is gated');
SELECT test.ok((public.portal_measurements_save(current_date, p_waist_cm => 69) ->> 'waist_cm')::numeric = 69, 'a measurement day can be corrected');
SELECT public.portal_measurements_delete(current_date);
SELECT test.ok(jsonb_array_length(public.portal_measurements_list(current_date - 1, current_date) -> 'entries') = 0, 'and deleted');

-- ==========================================================================
-- 8. Staff see it only while shared
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 30, current_date) -> 'weights' = '[]'::jsonb
           AND public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 30, current_date) -> 'measurements' = '[]'::jsonb
           AND public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 30, current_date) -> 'weight' = 'null'::jsonb
           AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 30, current_date) -> 'days') AS d
                           WHERE (d ->> 'water_ml')::integer > 0 OR d ->> 'weight_kg' IS NOT NULL), 'not shared: no weigh-ins, measurements or water');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_fitness_share('22222222-0000-0000-0000-0000000000d1', true);
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(jsonb_array_length(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 30, current_date) -> 'weights') > 0
           AND jsonb_array_length(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 30, current_date) -> 'measurements') = 1
           AND (public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 30, current_date) -> 'weight' ->> 'trend_kg') IS NOT NULL,
               'shared: weigh-ins with the trend, and measurements');
SELECT test.expect_err($q$SELECT * FROM public.fitness_weights$q$, '42501', NULL, 'staff cannot read the weights table');

-- ==========================================================================
-- 9. Privileges and closure
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err($q$SELECT * FROM public.fitness_measurements$q$, '42501', NULL, 'the browser cannot read measurements');
SELECT test.expect_err($q$SELECT * FROM public.fitness_water$q$, '42501', NULL, 'nor water');
SELECT test.expect_err($q$SELECT * FROM public.fitness_checkin_weeks$q$, '42501', NULL, 'nor check-ins');
SELECT test.expect_err($q$INSERT INTO public.fitness_weights (user_id, day, weight_kg) VALUES ('00000000-0000-0000-0000-0000000000c2', current_date, 70)$q$, '42501', NULL, 'nor write weights directly');
SELECT test.expect_err($q$SELECT public.fitness_expenditure('00000000-0000-0000-0000-0000000000c1', current_date)$q$, '42501', NULL, 'nor call the estimate for someone else');
SELECT test.expect_err($q$SELECT public.fitness_weight_days('00000000-0000-0000-0000-0000000000c1')$q$, '42501', NULL, 'nor read another''s trend');
SELECT test.ok(jsonb_array_length(public.portal_weight_trend(current_date - 60, current_date) -> 'entries') = 0, 'another customer sees none of c1''s weigh-ins');
SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.portal_weight_trend(current_date - 7, current_date)$q$, '42501', NULL, 'signed-out people get nothing');
SELECT test.expect_err($q$SELECT public.portal_week_summary(current_date)$q$, '42501', NULL, 'nor a week summary');
RESET ROLE;
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('portal_weight_log', 'portal_weight_delete', 'portal_weight_trend', 'portal_measurements_save',
                      'portal_measurements_delete', 'portal_measurements_list', 'portal_water_add', 'portal_week_summary',
                      'portal_week_checkin_decide')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE'))
), 'the new portal functions are for signed-in people only');
SELECT test.ok((SELECT count(*) FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
                AND p.proname IN ('portal_weight_log', 'portal_weight_delete', 'portal_measurements_save', 'portal_measurements_delete',
                                  'portal_water_add', 'portal_week_checkin_decide') AND p.provolatile = 'v') = 6
           AND (SELECT count(*) FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
                AND p.proname IN ('portal_weight_trend', 'portal_measurements_list', 'portal_week_summary') AND p.provolatile = 's') = 3,
               'writers are VOLATILE and readers STABLE');
SELECT test.ok((SELECT bool_and(c.relrowsecurity) FROM pg_class AS c
                WHERE c.relnamespace = 'public'::regnamespace
                  AND c.relname IN ('fitness_weights', 'fitness_measurements', 'fitness_water', 'fitness_checkin_weeks')), 'row level security is on');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename IN ('fitness_weights', 'fitness_measurements', 'fitness_water', 'fitness_checkin_weeks')),
               'and the tables have no policies');
SELECT test.ok((SELECT count(*) FROM pg_trigger AS t
                WHERE t.tgrelid IN ('public.fitness_weights'::regclass, 'public.fitness_measurements'::regclass, 'public.fitness_water'::regclass)
                  AND t.tgfoid = 'public.fitness_tracking_gate()'::regprocedure) = 3
           AND NOT EXISTS (SELECT 1 FROM pg_trigger AS t WHERE t.tgrelid = 'public.fitness_checkin_weeks'::regclass
                           AND t.tgfoid = 'public.fitness_tracking_gate()'::regprocedure),
               'weigh-ins, measurements and water have the gate; the check-in answer does not');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'fitness_xp_facts'
    AND (pg_get_functiondef(p.oid) LIKE '%fitness_weights%' OR pg_get_functiondef(p.oid) LIKE '%fitness_water%'
         OR pg_get_functiondef(p.oid) LIKE '%fitness_measurements%' OR pg_get_functiondef(p.oid) LIKE '%fitness_checkin_weeks%')
), 'XP is never worked out from the body log');

DELETE FROM auth.users WHERE id = '00000000-0000-0000-0000-0000000000c1';
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.fitness_weights WHERE user_id = '00000000-0000-0000-0000-0000000000c1')
           AND NOT EXISTS (SELECT 1 FROM public.fitness_measurements WHERE user_id = '00000000-0000-0000-0000-0000000000c1')
           AND NOT EXISTS (SELECT 1 FROM public.fitness_water WHERE user_id = '00000000-0000-0000-0000-0000000000c1')
           AND NOT EXISTS (SELECT 1 FROM public.fitness_checkin_weeks WHERE user_id = '00000000-0000-0000-0000-0000000000c1'),
               'deleting the account deletes the weigh-ins, measurements, water and check-ins');
SELECT test.ok(EXISTS (SELECT 1 FROM public.fitness_checkin_weeks WHERE user_id = '00000000-0000-0000-0000-0000000000c3'), 'and leaves other people''s alone');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
