-- Tests for 20261229090000_fitness_profile_and_goals.sql: the customer's fitness
-- profile, goal types, the targets calculator, goal history, carbs and fat in
-- the day / range views and weekly averages.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/fitness_profile_goals.test.sql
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

CREATE FUNCTION test.v(p_k text) RETURNS jsonb
LANGUAGE sql AS $$ SELECT v FROM test.vals WHERE k = p_k $$;

-- A shorthand for the calculator. It is internal, so this runs as the test's
-- owner (SECURITY DEFINER) and checks can compare with it while signed in.
CREATE FUNCTION test.t(p_sex text, p_age integer, p_h numeric, p_w numeric, p_act text, p_goal text,
                       p_rate numeric DEFAULT NULL, p_preg boolean DEFAULT false, p_target numeric DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER AS $$
  SELECT public.fitness_targets(p_sex, p_age, p_h, p_w, p_act, p_goal, p_rate, p_preg, p_target)
$$;

-- --------------------------------------------------------------------------
-- Fixtures
--   c1: customer with personal tracking; linked to Delta PT (trainer, entitled)
--   c2: customer without personal tracking
--   c3: another customer
--   d1: Delta PT's admin
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'c1@mail.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000c2', 'c2@mail.dev', '{"onboarded_at": "2026-01-01T00:00:00Z", "full_name": "C Two"}'),
  ('00000000-0000-0000-0000-0000000000c3', 'c3@mail.dev', NULL),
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
-- 1. The calculator
-- ==========================================================================
-- Man, 30, 180 cm, 80 kg, moderately active: BMR 10*80 + 6.25*180 - 5*30 + 5 = 1780; TDEE 1780 * 1.55 = 2759.
SELECT test.ok((test.t('male', 30, 180, 80, 'moderate', 'maintain') ->> 'bmr')::integer = 1780, 'BMR is Mifflin-St Jeor (men +5)');
SELECT test.ok((test.t('female', 30, 180, 80, 'moderate', 'maintain') ->> 'bmr')::integer = 1614, 'and women -161');
SELECT test.ok((test.t('male', 30, 180, 80, 'moderate', 'maintain') ->> 'tdee')::integer = 2759
           AND (test.t('male', 30, 180, 80, 'sedentary', 'maintain') ->> 'tdee')::integer = 2136
           AND (test.t('male', 30, 180, 80, 'very_active', 'maintain') ->> 'tdee')::integer = 3382, 'TDEE is BMR times the activity factor');
SELECT test.ok((test.t('male', 30, 180, 80, 'moderate', 'maintain') ->> 'calories')::integer = 2760
           AND (test.t('male', 30, 180, 80, 'moderate', 'maintain') ->> 'adjustment')::integer = 0, 'maintenance is the TDEE, to the nearest 10 kcal');
SELECT test.ok((test.t('male', 30, 180, 80, 'moderate', 'maintain') ->> 'bmi')::numeric = 24.7, 'BMI comes with it');
-- Lose: 0.5 kg a week by default = 550 kcal a day.
SELECT test.ok((test.t('male', 30, 180, 80, 'moderate', 'lose_weight') ->> 'calories')::integer = 2210
           AND (test.t('male', 30, 180, 80, 'moderate', 'lose_weight') ->> 'weekly_rate_kg')::numeric = 0.5, 'losing defaults to 0.5 kg a week');
SELECT test.ok((test.t('male', 30, 180, 80, 'moderate', 'lose_weight', 1.5) ->> 'rate_capped')::boolean
           AND (test.t('male', 30, 180, 80, 'moderate', 'lose_weight', 1.5) ->> 'weekly_rate_kg')::numeric <= 0.8, 'the pace is capped at 1% of body weight');
SELECT test.ok((test.t('male', 30, 200, 150, 'moderate', 'lose_weight', 2) ->> 'weekly_rate_kg')::numeric <= 1.0, 'and at 1 kg a week');
SELECT test.ok((test.t('male', 30, 180, 80, 'sedentary', 'lose_weight', 0.8) ->> 'deficit_capped')::boolean
           AND (test.t('male', 30, 180, 80, 'sedentary', 'lose_weight', 0.8) ->> 'calories')::integer >= 0.75 * 2136 - 5, 'the deficit is at most 25% of TDEE (to the nearest 10 kcal)');
SELECT test.ok((test.t('female', 30, 165, 60, 'sedentary', 'lose_weight', 1.0) ->> 'calories')::integer = 1200
           AND (test.t('female', 30, 165, 60, 'sedentary', 'lose_weight', 1.0) ->> 'floor_applied')::boolean, 'women never go under 1200 kcal');
SELECT test.ok((test.t('female', 30, 165, 60, 'sedentary', 'lose_weight', 1.0) ->> 'weekly_rate_kg')::numeric = 0.35, 'and the pace shown is what the floor allows');
SELECT test.ok((test.t('male', 60, 160, 60, 'sedentary', 'lose_weight', 0.6) ->> 'calories')::integer >= 1500 - 400
           AND ((test.t('male', 60, 160, 60, 'sedentary', 'lose_weight', 0.6) ->> 'calories')::integer >= 1500
                OR (test.t('male', 60, 160, 60, 'sedentary', 'lose_weight', 0.6) ->> 'calories')::integer
                   >= (test.t('male', 60, 160, 60, 'sedentary', 'maintain') ->> 'calories')::integer - 10), 'men never go under 1500 kcal (or their TDEE)');
SELECT test.ok((test.t('female', 70, 150, 45, 'sedentary', 'lose_weight', 0.4) ->> 'calories')::integer
             = (test.t('female', 70, 150, 45, 'sedentary', 'maintain') ->> 'calories')::integer, 'when TDEE is under the floor, losing means maintenance, never more');
-- Gain: 0.25% to 0.5% of body weight a week, surplus at most 500 kcal.
SELECT test.ok((test.t('male', 30, 180, 80, 'moderate', 'gain_muscle') ->> 'weekly_rate_kg')::numeric = 0.2
           AND (test.t('male', 30, 180, 80, 'moderate', 'gain_muscle') ->> 'calories')::integer = 2980, 'gaining defaults to 0.25% of body weight a week');
SELECT test.ok((test.t('male', 30, 180, 80, 'moderate', 'gain_muscle', 0.05) ->> 'weekly_rate_kg')::numeric = 0.2
           AND (test.t('male', 30, 180, 80, 'moderate', 'gain_muscle', 1) ->> 'weekly_rate_kg')::numeric = 0.4
           AND (test.t('male', 30, 180, 80, 'moderate', 'gain_muscle', 1) ->> 'rate_capped')::boolean, 'a gain pace is kept within 0.25-0.5%');
SELECT test.ok((test.t('male', 30, 200, 150, 'moderate', 'gain_muscle', 0.75) ->> 'adjustment')::integer <= 505
           AND (test.t('male', 30, 200, 150, 'moderate', 'gain_muscle', 0.75) ->> 'surplus_capped')::boolean, 'a surplus is at most 500 kcal');
SELECT test.ok((test.t('male', 30, 180, 80, 'moderate', 'recomp') ->> 'calories')::integer = 2480, 'recomposition is TDEE - 10%');
SELECT test.ok((test.t('male', 30, 180, 80, 'moderate', 'get_stronger') ->> 'calories')::integer = 2760
           AND (test.t('male', 30, 180, 80, 'moderate', 'endurance') ->> 'calories')::integer = 2760
           AND (test.t('male', 30, 180, 80, 'moderate', 'general_fitness') ->> 'calories')::integer = 2760, 'the other goals eat at maintenance');
-- Macros.
SELECT test.ok((test.t('male', 30, 180, 80, 'moderate', 'lose_weight') ->> 'protein_g')::integer = 160
           AND (test.t('male', 30, 180, 80, 'moderate', 'recomp') ->> 'protein_g')::integer = 176
           AND (test.t('male', 30, 180, 80, 'moderate', 'gain_muscle') ->> 'protein_g')::integer = 144
           AND (test.t('male', 30, 180, 80, 'moderate', 'get_stronger') ->> 'protein_g')::integer = 144
           AND (test.t('male', 30, 180, 80, 'moderate', 'maintain') ->> 'protein_g')::integer = 128
           AND (test.t('male', 30, 180, 80, 'moderate', 'endurance') ->> 'protein_g')::integer = 112, 'protein per kg follows the goal');
SELECT test.ok((test.t('male', 40, 175, 120, 'light', 'lose_weight', 1, false, 90) ->> 'protein_basis_kg')::numeric = 90
           AND (test.t('male', 40, 175, 120, 'light', 'lose_weight', 1, false, 90) ->> 'protein_g')::integer = 180, 'over BMI 30, protein is per kg of the target weight');
SELECT test.ok((test.t('male', 40, 175, 120, 'light', 'lose_weight') ->> 'protein_basis_kg')::numeric = 76.6, 'or of the weight at BMI 25 without a target');
SELECT test.ok((SELECT (x ->> 'fat_g')::integer = greatest(round(0.8 * 80), round(0.2 * (x ->> 'calories')::integer / 9))
                FROM test.t('male', 30, 180, 80, 'moderate', 'maintain') AS x), 'fat is the larger of 0.8 g/kg and 20% of calories');
SELECT test.ok((SELECT abs(4 * (x ->> 'protein_g')::integer + 4 * (x ->> 'carbs_g')::integer + 9 * (x ->> 'fat_g')::integer
                           - (x ->> 'calories')::integer) <= 10
                FROM test.t('male', 30, 180, 80, 'moderate', 'recomp') AS x), 'carbs take the rest, so the macros add up to the calories');
SELECT test.ok((test.t('male', 30, 180, 80, 'moderate', 'maintain') ->> 'water_ml')::integer = 2800, 'water is 35 ml per kg');
-- Who gets maintenance only, and what is refused.
SELECT test.ok((test.t('male', 16, 175, 70, 'active', 'lose_weight', 0.5) ->> 'maintenance_reason') = 'under_18'
           AND (test.t('male', 16, 175, 70, 'active', 'lose_weight', 0.5) ->> 'calories')::integer
             = (test.t('male', 16, 175, 70, 'active', 'maintain') ->> 'calories')::integer
           AND (test.t('male', 16, 175, 70, 'active', 'gain_muscle') ->> 'calories')::integer
             = (test.t('male', 16, 175, 70, 'active', 'maintain') ->> 'calories')::integer, 'under 18: no deficit and no surplus');
SELECT test.ok((test.t('female', 30, 165, 70, 'light', 'lose_weight', 0.5, true) ->> 'maintenance_reason') = 'pregnant_or_nursing'
           AND (test.t('female', 30, 165, 70, 'light', 'lose_weight', 0.5, true) ->> 'adjustment')::integer = 0, 'pregnant or nursing: maintenance');
SELECT test.ok((test.t('male', 30, 180, 80, 'moderate', 'lose_weight', 0.5, true) ->> 'maintenance_only')::boolean = false, 'the pregnancy flag only counts for women');
SELECT test.ok((test.t('female', 30, 165, 48, 'sedentary', 'lose_weight') ->> 'allowed')::boolean = false
           AND (test.t('female', 30, 165, 48, 'sedentary', 'lose_weight') ->> 'reason') = 'underweight'
           AND (test.t('female', 30, 165, 48, 'sedentary', 'lose_weight') ->> 'adjustment')::integer = 0, 'under BMI 18.5, losing weight is refused (numbers stay at maintenance)');
SELECT test.ok((test.t('female', 30, 165, 48, 'sedentary', 'gain_muscle') ->> 'allowed')::boolean, 'but gaining is fine');
SELECT test.ok((test.t('female', 30, 165, 60, 'light', 'lose_weight', 0.5, false, 48) ->> 'reason') = 'target_below_healthy_bmi', 'a loss target under BMI 18.5 is refused');
SELECT test.ok((test.t('female', 30, 165, 60, 'light', 'lose_weight', 0.5, false, 65) ->> 'reason') = 'target_not_below', 'a loss target must be below today''s weight');
SELECT test.ok((test.t('female', 30, 165, 60, 'light', 'gain_muscle', NULL, false, 58) ->> 'reason') = 'target_not_above', 'a gain target must be above it');
SELECT test.ok((test.t('male', 30, 180, 80, 'moderate', 'lose_weight', 0.5, false, 75) ->> 'weeks_to_target')::integer = 10, 'weeks to the target at the pace the targets deliver');
SELECT test.ok(test.t(NULL, 30, 180, 80, 'moderate', 'maintain') IS NULL AND test.t('male', 30, 180, NULL, 'moderate', 'maintain') IS NULL, 'nothing without the profile''s basics');
SELECT test.ok(NOT EXISTS (
  SELECT 1
  FROM unnest(ARRAY['female', 'male']) AS sx,
       generate_series(13, 100, 29) AS age,
       generate_series(100, 250, 50) AS h,
       generate_series(30, 300, 45) AS w,
       unnest(ARRAY['sedentary', 'very_active']) AS act,
       unnest(ARRAY['lose_weight', 'gain_muscle', 'maintain', 'recomp', 'endurance']) AS g,
       unnest(ARRAY[0.1, 2.0]) AS r,
       LATERAL (SELECT public.fitness_targets(sx, age, h, w, act, g, r, false, NULL) AS x) AS t
  WHERE (t.x ->> 'calories')::integer NOT BETWEEN 800 AND 6000
     OR (t.x ->> 'protein_g')::integer NOT BETWEEN 0 AND 500
     OR (t.x ->> 'fat_g')::integer NOT BETWEEN 0 AND 500
     OR (t.x ->> 'carbs_g')::integer NOT BETWEEN 0 AND 1500
     OR (t.x ->> 'water_ml')::integer NOT BETWEEN 500 AND 8000
), 'every result fits what fitness_goals can store, across the whole input range');

-- ==========================================================================
-- 2. The profile
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
INSERT INTO test.vals VALUES ('p0', public.portal_fitness_profile());
SELECT test.ok((test.v('p0') ->> 'onboarded')::boolean = false AND test.v('p0') -> 'profile' = 'null'::jsonb
           AND jsonb_array_length(test.v('p0') -> 'missing') = 5 AND test.v('p0') -> 'goal' = 'null'::jsonb, 'a new customer has no profile yet');

SELECT test.expect_err($q$SELECT public.portal_fitness_profile_save(p_sex => 'other')$q$, '22023', 'female or male', 'sex is female or male');
SELECT test.expect_err(format($q$SELECT public.portal_fitness_profile_save(p_birth_date => %L)$q$, current_date - interval '12 years'), '22023', '13 and over', 'people under 13 are refused');
SELECT test.expect_err(format($q$SELECT public.portal_fitness_profile_save(p_birth_date => %L)$q$, current_date + 1), '22023', '13 and over', 'a birth date is in the past');
SELECT test.expect_err($q$SELECT public.portal_fitness_profile_save(p_birth_date => '1900-01-01')$q$, '22023', 'birth date', 'and at most 100 years ago');
SELECT test.expect_err($q$SELECT public.portal_fitness_profile_save(p_height_cm => 90)$q$, '22023', '100 to 250 cm', 'height is checked');
SELECT test.expect_err($q$SELECT public.portal_fitness_profile_save(p_weight_kg => 301)$q$, '22023', '30 to 300 kg', 'weight is checked');
SELECT test.expect_err($q$SELECT public.portal_fitness_profile_save(p_activity_level => 'couch')$q$, '22023', 'activity level', 'activity is from the list');
SELECT test.expect_err($q$SELECT public.portal_fitness_profile_save(p_experience => 'pro')$q$, '22023', 'beginner', 'experience is from the list');
SELECT test.expect_err($q$SELECT public.portal_fitness_profile_save(p_training_days => 8)$q$, '22023', '1 to 7', 'training days are 1 to 7');
SELECT test.expect_err($q$SELECT public.portal_fitness_profile_save(p_session_minutes => 10)$q$, '22023', '15 to 180', 'sessions are 15 to 180 minutes');
SELECT test.expect_err($q$SELECT public.portal_fitness_profile_save(p_equipment => ARRAY['kettlebell'])$q$, '22023', 'equipment', 'equipment is from the list');
SELECT test.expect_err($q$SELECT public.portal_fitness_profile_save(p_equipment => ARRAY['bands', 'bands'])$q$, '22023', 'each once', 'each once');
SELECT test.expect_err($q$SELECT public.portal_fitness_profile_save(p_location => 'office')$q$, '22023', 'gym, home', 'location is from the list');
SELECT test.expect_err($q$SELECT public.portal_fitness_profile_save(p_units => 'stone')$q$, '22023', 'metric or imperial', 'units are metric or imperial');
RESET ROLE;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.fitness_profiles), 'a refused save stores nothing');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
INSERT INTO test.vals VALUES ('p1', public.portal_fitness_profile_save(
  p_sex => 'male', p_birth_date => (current_date - interval '30 years')::date, p_height_cm => 180, p_weight_kg => 80.456,
  p_activity_level => 'moderate', p_experience => 'beginner', p_training_days => 3, p_session_minutes => 45,
  p_equipment => ARRAY['dumbbells', 'bodyweight'], p_location => 'home', p_units => 'imperial', p_pregnant_or_nursing => true));
SELECT test.ok((test.v('p1') ->> 'onboarded')::boolean AND (test.v('p1') -> 'profile' ->> 'age')::integer = 30
           AND (test.v('p1') -> 'profile' ->> 'weight_kg')::numeric = 80.46 AND test.v('p1') -> 'profile' -> 'equipment' = '["dumbbells", "bodyweight"]'::jsonb
           AND test.v('p1') -> 'profile' ->> 'units' = 'imperial' AND jsonb_array_length(test.v('p1') -> 'missing') = 0, 'the profile is saved and read back with the age');
SELECT test.ok((test.v('p1') -> 'profile' ->> 'pregnant_or_nursing')::boolean = false, 'pregnant or nursing is only kept for women');
SELECT test.ok((test.v('p1') ->> 'latest_weight_kg')::numeric = 80.46, 'the latest weight is the profile''s for now');
RESET ROLE;
SELECT test.ok((SELECT raw_user_meta_data ? 'onboarded_at' FROM auth.users WHERE id = '00000000-0000-0000-0000-0000000000c1'), 'the first save marks onboarding done in the account metadata too');
INSERT INTO test.vals VALUES ('ob1', (SELECT to_jsonb(onboarded_at) FROM public.fitness_profiles WHERE user_id = '00000000-0000-0000-0000-0000000000c1'));

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
INSERT INTO test.vals VALUES ('p2', public.portal_fitness_profile_save(
  p_sex => 'male', p_birth_date => (current_date - interval '30 years')::date, p_height_cm => 180, p_weight_kg => 80,
  p_activity_level => 'moderate'));
SELECT test.ok(test.v('p2') -> 'profile' ->> 'experience' IS NULL AND test.v('p2') -> 'profile' -> 'equipment' = '[]'::jsonb
           AND test.v('p2') -> 'profile' ->> 'units' = 'metric', 'a save replaces the whole profile (left-out fields are cleared)');
SELECT test.ok(to_jsonb((test.v('p2') -> 'profile' ->> 'onboarded_at')::timestamptz) = test.v('ob1'), 'onboarded_at keeps the first save''s time');

-- Someone who finished the app's older setup keeps their metadata as it was.
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT public.portal_fitness_profile_save(p_sex => 'female');
RESET ROLE;
SELECT test.ok((SELECT raw_user_meta_data FROM auth.users WHERE id = '00000000-0000-0000-0000-0000000000c2')
               = '{"onboarded_at": "2026-01-01T00:00:00Z", "full_name": "C Two"}'::jsonb, 'an existing onboarded_at and other metadata are left alone');
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT public.portal_fitness_profile_save(p_units => 'metric');
RESET ROLE;
SELECT test.ok((SELECT raw_user_meta_data ? 'onboarded_at' FROM auth.users WHERE id = '00000000-0000-0000-0000-0000000000c3'), 'metadata that was NULL gets it too');

-- ==========================================================================
-- 3. Preview writes nothing
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
INSERT INTO test.vals VALUES ('pv0', public.portal_goal_preview('lose_weight'));
SELECT test.ok((test.v('pv0') ->> 'complete')::boolean = false AND test.v('pv0') -> 'missing' = '["birth_date", "height_cm", "weight_kg", "activity_level"]'::jsonb,
               'an incomplete profile says what is missing');
INSERT INTO test.vals VALUES ('pv1', public.portal_goal_preview('lose_weight', 60, 0.5,
  p_birth_date => (current_date - interval '25 years')::date, p_height_cm => 165, p_weight_kg => 68, p_activity_level => 'light'));
SELECT test.ok((test.v('pv1') ->> 'complete')::boolean AND (test.v('pv1') ->> 'allowed')::boolean
           AND (test.v('pv1') ->> 'calories')::integer = (test.t('female', 25, 165, 68, 'light', 'lose_weight', 0.5, false, 60) ->> 'calories')::integer,
               'values passed to the preview stand in for the saved ones');
SELECT test.ok((test.v('pv1') ->> 'projected_date')::date = current_date + 7 * (test.v('pv1') ->> 'weeks_to_target')::integer, 'with a projected date');
INSERT INTO test.vals VALUES ('pv2', public.portal_goal_preview('lose_weight',
  p_birth_date => (current_date - interval '25 years')::date, p_height_cm => 170, p_weight_kg => 50, p_activity_level => 'light'));
SELECT test.ok((test.v('pv2') ->> 'allowed')::boolean = false AND test.v('pv2') ->> 'reason' = 'underweight', 'a refused goal is explained, not an error');
INSERT INTO test.vals VALUES ('pv3', public.portal_goal_preview('gain_muscle',
  p_birth_date => (current_date - interval '25 years')::date, p_height_cm => 165, p_weight_kg => 68, p_activity_level => 'light', p_pregnant_or_nursing => true));
SELECT test.ok(test.v('pv3') ->> 'maintenance_reason' = 'pregnant_or_nursing', 'pregnancy is taken from the preview too');
SELECT test.expect_err($q$SELECT public.portal_goal_preview('get_thin')$q$, '22023', 'Pick a goal', 'goals are from the list');
SELECT test.expect_err($q$SELECT public.portal_goal_preview('lose_weight', 20)$q$, '22023', '30 to 300 kg', 'target weights are checked');
SELECT test.expect_err($q$SELECT public.portal_goal_preview('lose_weight', NULL, 3)$q$, '22023', 'weekly pace', 'and paces');
SELECT test.expect_err($q$SELECT public.portal_goal_preview('maintain', p_height_cm => 300)$q$, '22023', '100 to 250 cm', 'and the profile values');
RESET ROLE;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.fitness_goals WHERE user_id = '00000000-0000-0000-0000-0000000000c2')
           AND NOT EXISTS (SELECT 1 FROM public.fitness_goal_history WHERE user_id = '00000000-0000-0000-0000-0000000000c2')
           AND (SELECT height_cm IS NULL FROM public.fitness_profiles WHERE user_id = '00000000-0000-0000-0000-0000000000c2'), 'previews store nothing');
SELECT test.ok((SELECT provolatile FROM pg_proc WHERE oid = 'public.portal_goal_preview(text, numeric, numeric, text, date, numeric, numeric, text, boolean)'::regprocedure) = 's'
           AND (SELECT provolatile FROM pg_proc WHERE oid = 'public.portal_fitness_profile()'::regprocedure) = 's'
           AND (SELECT provolatile FROM pg_proc WHERE oid = 'public.portal_goal_history()'::regprocedure) = 's'
           AND (SELECT provolatile FROM pg_proc WHERE oid = 'public.portal_goal_set(text, numeric, numeric, text, integer, integer, integer, integer, integer, integer)'::regprocedure) = 'v'
           AND (SELECT provolatile FROM pg_proc WHERE oid = 'public.portal_fitness_profile_save(text, date, numeric, numeric, text, text, integer, integer, text[], text, text, boolean)'::regprocedure) = 'v'
           AND (SELECT provolatile FROM pg_proc WHERE oid = 'public.fitness_targets(text, integer, numeric, numeric, text, text, numeric, boolean, numeric)'::regprocedure) = 'i',
               'readers are STABLE, writers VOLATILE and the calculator IMMUTABLE');

-- ==========================================================================
-- 4. Setting a goal
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err($q$SELECT public.portal_goal_set('lose_weight')$q$, '22023', 'or set your own targets', 'auto targets need the profile');
-- c2 has no personal tracking: set-up stays free.
SELECT public.portal_fitness_profile_save(p_sex => 'female', p_birth_date => (current_date - interval '25 years')::date,
  p_height_cm => 165, p_weight_kg => 68, p_activity_level => 'light');
INSERT INTO test.vals VALUES ('g1', public.portal_goal_set('lose_weight', 60, 0.5));
SELECT test.ok(test.v('g1') -> 'goal' ->> 'goal_type' = 'lose_weight' AND test.v('g1') -> 'goal' ->> 'targets_mode' = 'auto'
           AND (test.v('g1') -> 'goal' ->> 'calorie_target')::integer = (test.v('pv1') ->> 'calories')::integer
           AND (test.v('g1') -> 'goal' ->> 'protein_target_g')::integer = (test.v('pv1') ->> 'protein_g')::integer
           AND (test.v('g1') -> 'goal' ->> 'carbs_target_g')::integer = (test.v('pv1') ->> 'carbs_g')::integer
           AND (test.v('g1') -> 'goal' ->> 'fat_target_g')::integer = (test.v('pv1') ->> 'fat_g')::integer
           AND (test.v('g1') -> 'goal' ->> 'water_target_ml')::integer = 2400, 'set matches the preview (without a tracking subscription)');
SELECT test.ok((test.v('g1') -> 'goal' ->> 'start_weight_kg')::numeric = 68 AND (test.v('g1') -> 'goal' ->> 'started_on')::date = current_date
           AND (test.v('g1') -> 'goal' ->> 'target_weight_kg')::numeric = 60, 'the goal starts at today''s weight');
SELECT test.ok((test.v('g1') -> 'targets' ->> 'tdee')::integer > 0, 'the profile view carries the breakdown for the goal');
SELECT test.ok((public.portal_fitness_day(current_date) ->> 'carbs_target_g')::integer = (test.v('pv1') ->> 'carbs_g')::integer
           AND public.portal_fitness_day(current_date) ->> 'goal_type' = 'lose_weight'
           AND (public.portal_fitness_day(current_date) ->> 'water_target_ml')::integer = 2400, 'the day view has every target');
SELECT test.ok((public.portal_fitness_range(current_date - 6, current_date) ->> 'fat_target_g')::integer = (test.v('pv1') ->> 'fat_g')::integer
           AND (public.portal_fitness_range(current_date - 6, current_date) ->> 'protein_target_g')::integer = (test.v('pv1') ->> 'protein_g')::integer, 'and the range view');

-- A new pace keeps the start; a new goal starts again.
RESET ROLE;
UPDATE public.fitness_goals SET started_on = current_date - 20 WHERE user_id = '00000000-0000-0000-0000-0000000000c2';
UPDATE public.fitness_profiles SET weight_kg = 66 WHERE user_id = '00000000-0000-0000-0000-0000000000c2';
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
INSERT INTO test.vals VALUES ('g2', public.portal_goal_set('lose_weight', 60, 0.25));
SELECT test.ok((test.v('g2') -> 'goal' ->> 'started_on')::date = current_date - 20 AND (test.v('g2') -> 'goal' ->> 'start_weight_kg')::numeric = 68
           AND (test.v('g2') -> 'goal' ->> 'weekly_rate_kg')::numeric = 0.25, 'a new pace keeps the goal''s start');
INSERT INTO test.vals VALUES ('g3', public.portal_goal_set('gain_muscle'));
SELECT test.ok((test.v('g3') -> 'goal' ->> 'started_on')::date = current_date AND (test.v('g3') -> 'goal' ->> 'start_weight_kg')::numeric = 66
           AND test.v('g3') -> 'goal' ->> 'target_weight_kg' IS NULL, 'a new goal type starts again from today''s weight');
SELECT public.portal_goal_set('gain_muscle');
SELECT test.ok(jsonb_array_length(public.portal_goal_history()) = 3, 'every change is a version; the same goal again is not');
SELECT test.ok((SELECT bool_and((h ->> 'ended_on') IS NOT NULL AND h ->> 'end_reason' = 'changed') FROM jsonb_array_elements(public.portal_goal_history()) WITH ORDINALITY AS x(h, i) WHERE i > 1)
           AND public.portal_goal_history() -> 0 ->> 'ended_on' IS NULL
           AND public.portal_goal_history() -> 0 ->> 'goal_type' = 'gain_muscle'
           AND public.portal_goal_history() -> 2 ->> 'goal_type' = 'lose_weight', 'history: newest first, earlier versions closed');
SELECT public.portal_goal_set('maintain', 70, 0.5);
SELECT test.ok(public.portal_fitness_profile() -> 'goal' ->> 'target_weight_kg' IS NULL AND public.portal_fitness_profile() -> 'goal' ->> 'weekly_rate_kg' IS NULL,
               'a target weight and pace only belong to losing or gaining');

-- Refusals.
SELECT test.expect_err($q$SELECT public.portal_goal_set('lose_weight', 45)$q$, '22023', 'BMI of at least 18.5', 'a target under BMI 18.5 is refused');
SELECT test.expect_err($q$SELECT public.portal_goal_set('lose_weight', 70)$q$, '22023', 'below your current weight', 'a loss target above today is refused');
SELECT test.expect_err($q$SELECT public.portal_goal_set('gain_muscle', 60)$q$, '22023', 'above your current weight', 'a gain target below today is refused');
SELECT test.expect_err($q$SELECT public.portal_goal_set('maintain', p_mode => 'magic')$q$, '22023', 'auto or manual', 'modes are auto or manual');
SELECT test.expect_err($q$SELECT public.portal_goal_set('maintain', p_mode => 'manual', p_calorie_target => 700)$q$, '22023', '800 to 6000', 'manual calories are realistic');
SELECT test.expect_err($q$SELECT public.portal_goal_set('maintain', p_mode => 'manual', p_carbs_target_g => 2000)$q$, '22023', 'carbs 0 to 1500', 'manual macros are checked');
SELECT test.expect_err($q$SELECT public.portal_goal_set('maintain', p_water_target_ml => 100)$q$, '22023', '500 to 8000', 'water targets are checked');
SELECT test.expect_err($q$SELECT public.portal_goal_set('maintain', p_steps_target => 100)$q$, '22023', '1000 to 50000', 'steps targets are checked');
RESET ROLE;
UPDATE public.fitness_profiles SET weight_kg = 49, height_cm = 170 WHERE user_id = '00000000-0000-0000-0000-0000000000c2';
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err($q$SELECT public.portal_goal_set('lose_weight')$q$, '22023', 'BMI under 18.5', 'under BMI 18.5, losing weight is refused');
SELECT test.expect_err($q$SELECT public.portal_goal_set('lose_weight', p_mode => 'manual', p_calorie_target => 1300)$q$, '22023', 'BMI under 18.5', 'even with one''s own numbers');
SELECT test.ok(public.portal_fitness_profile() -> 'goal' ->> 'goal_type' = 'maintain', 'a refused goal changes nothing');

-- Manual targets, and the original target screen.
SELECT public.portal_goal_set('get_stronger', p_mode => 'manual', p_calorie_target => 2300, p_protein_target_g => 150,
                              p_carbs_target_g => 250, p_fat_target_g => 70, p_water_target_ml => 3000, p_steps_target => 9000);
SELECT test.ok((SELECT g ->> 'targets_mode' = 'manual' AND (g ->> 'calorie_target')::integer = 2300 AND (g ->> 'carbs_target_g')::integer = 250
                       AND (g ->> 'steps_target')::integer = 9000 AND (g ->> 'water_target_ml')::integer = 3000
                FROM (SELECT public.portal_fitness_profile() -> 'goal' AS g) AS x), 'manual targets are kept as given');
SELECT public.portal_goal_set('endurance', p_steps_target => 10000);
SELECT test.ok((public.portal_fitness_profile() -> 'goal' ->> 'targets_mode') = 'auto'
           AND (public.portal_fitness_profile() -> 'goal' ->> 'steps_target')::integer = 10000, 'auto targets take a steps target too');
SELECT public.portal_fitness_goal_set(1900, 120);
SELECT test.ok((SELECT g ->> 'targets_mode' = 'manual' AND g ->> 'goal_type' = 'endurance' AND (g ->> 'calorie_target')::integer = 1900
                       AND (g ->> 'protein_target_g')::integer = 120
                FROM (SELECT public.portal_fitness_profile() -> 'goal' AS g) AS x), 'typing a target by hand makes the targets manual and keeps the goal');
SELECT test.ok(public.portal_goal_history() -> 0 ->> 'targets_mode' = 'manual' AND (public.portal_goal_history() -> 0 ->> 'calorie_target')::integer = 1900,
               'and is a version in the history');
SELECT public.portal_weekly_goal_set(4);
SELECT test.ok((public.portal_fitness_profile() -> 'goal' ->> 'weekly_workouts')::integer = 4, 'the weekly workout goal sits with the goal');
SELECT public.portal_goal_set('maintain');
SELECT test.ok((public.portal_fitness_profile() -> 'goal' ->> 'weekly_workouts')::integer = 4, 'and setting a goal keeps it');
SELECT public.portal_fitness_goal_set(2000);

-- ==========================================================================
-- 5. Auto targets follow the profile
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_goal_set('lose_weight', 75);
INSERT INTO test.vals VALUES ('a1', public.portal_fitness_profile() -> 'goal');
SELECT public.portal_fitness_profile_save(p_sex => 'male', p_birth_date => (current_date - interval '30 years')::date,
  p_height_cm => 180, p_weight_kg => 80, p_activity_level => 'sedentary');
SELECT test.ok((public.portal_fitness_profile() -> 'goal' ->> 'calorie_target')::integer
               = (test.t('male', 30, 180, 80, 'sedentary', 'lose_weight', 0.5, false, 75) ->> 'calories')::integer
           AND (public.portal_fitness_profile() -> 'goal' ->> 'calorie_target')::integer < (test.v('a1') ->> 'calorie_target')::integer,
               'a new activity level works auto targets out again');
SELECT test.ok(public.portal_goal_history() -> 1 ->> 'end_reason' = 'recomputed'
           AND (public.portal_fitness_profile() -> 'goal' ->> 'started_on')::date = current_date, 'as a recomputed version, keeping the goal''s start');
RESET ROLE;
SELECT test.ok(NOT public.fitness_goal_refresh('00000000-0000-0000-0000-0000000000c1', 80.9, false), 'a weigh-in within 1 kg leaves the targets');
SELECT test.ok(public.fitness_goal_refresh('00000000-0000-0000-0000-0000000000c1', 78.5, false), 'more than 1 kg works them out again');
SELECT test.ok((SELECT targets_weight_kg FROM public.fitness_goals WHERE user_id = '00000000-0000-0000-0000-0000000000c1') = 78.5
           AND (SELECT protein_target_g FROM public.fitness_goals WHERE user_id = '00000000-0000-0000-0000-0000000000c1') = 157, 'for the new weight');
SELECT test.ok(NOT public.fitness_goal_refresh('00000000-0000-0000-0000-0000000000c2', 60, true), 'manual targets are never recomputed');
SELECT test.ok(NOT public.fitness_goal_refresh('00000000-0000-0000-0000-0000000000c3', 60, true), 'nor is a person without a goal');
SELECT test.ok((SELECT water_target_ml FROM public.fitness_goals WHERE user_id = '00000000-0000-0000-0000-0000000000c1') = 2750,
               'a worked-out water target follows the weight');

-- The goal keeps the pace asked for; the safe limits apply whenever targets are
-- worked out, so a 17-year-old's loss goal starts its deficit at 18, and the
-- stored pace is one portal_goal_set accepts back.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES ('00000000-0000-0000-0000-0000000000c4', 'c4@mail.dev', '{}');
SELECT test.become('00000000-0000-0000-0000-0000000000c4');
SELECT public.portal_fitness_profile_save(p_sex => 'female', p_birth_date => (current_date - interval '17 years 300 days')::date,
  p_height_cm => 165, p_weight_kg => 80, p_activity_level => 'light');
INSERT INTO test.vals VALUES ('m1', public.portal_goal_set('lose_weight', 65, 0.5, p_water_target_ml => 4000));
SELECT test.ok((test.v('m1') -> 'goal' ->> 'weekly_rate_kg')::numeric = 0.5
           AND (test.v('m1') -> 'targets' ->> 'weekly_rate_kg')::numeric = 0
           AND test.v('m1') -> 'targets' ->> 'maintenance_reason' = 'under_18'
           AND (test.v('m1') -> 'goal' ->> 'calorie_target')::integer
               = (test.t('female', 17, 165, 80, 'light', 'maintain') ->> 'calories')::integer,
               'under 18 the goal keeps the pace asked for while the targets stay at maintenance');
SELECT test.ok(public.portal_goal_set('lose_weight', 65, (test.v('m1') -> 'goal' ->> 'weekly_rate_kg')::numeric, p_water_target_ml => 4000)
                 -> 'goal' ->> 'goal_type' = 'lose_weight', 'the stored pace can be sent back unchanged');
INSERT INTO test.vals VALUES ('m2', public.portal_fitness_profile_save(p_sex => 'female', p_birth_date => (current_date - interval '18 years 10 days')::date,
  p_height_cm => 165, p_weight_kg => 80, p_activity_level => 'light'));
SELECT test.ok((test.v('m2') -> 'targets' ->> 'adjustment')::integer < 0
           AND (test.v('m2') -> 'goal' ->> 'calorie_target')::integer = (test.v('m2') -> 'targets' ->> 'calories')::integer
           AND (test.v('m2') -> 'goal' ->> 'calorie_target')::integer < (test.v('m1') -> 'goal' ->> 'calorie_target')::integer,
               'at 18 the loss goal gets its deficit');
SELECT test.ok((test.v('m2') -> 'goal' ->> 'water_target_ml')::integer = 4000, 'a water target the person chose survives a recompute');
SELECT test.ok(public.portal_goal_preview('maintain', 60, 0.5, p_weight_kg => 95) = public.portal_goal_preview('maintain', p_weight_kg => 95)
           AND public.portal_goal_preview('maintain', 60, 0.5, p_weight_kg => 95) ->> 'target_weight_kg' IS NULL,
               'a preview ignores a target and pace for a goal without them, as setting does');
RESET ROLE;

-- ==========================================================================
-- 6. Carbs and fat per day, weekly averages, the coach's view
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_food_add(current_date, 'lunch', 'Rice bowl', 600, 30, 80, 15);
SELECT public.portal_food_add(current_date, 'dinner', 'Fish', 400, 40, NULL, 20);
SELECT public.portal_food_add(current_date - 1, 'lunch', 'Salad', 300, 10, 20, 10);
SELECT test.ok((SELECT (d ->> 'carbs_g')::numeric = 80 AND (d ->> 'fat_g')::numeric = 35
                FROM jsonb_array_elements(public.portal_fitness_range(current_date - 1, current_date) -> 'days') AS d
                WHERE (d ->> 'day')::date = current_date), 'a day adds up carbs and fat');
SELECT public.portal_workout_save(NULL, current_date, 'Legs', '[{"exercise": "Squat", "reps": 5, "weight_kg": 80}, {"exercise": "Squat", "reps": 5, "weight_kg": 80}]'::jsonb);
INSERT INTO test.vals VALUES ('w', public.portal_fitness_weeks(current_date - 21, current_date));
SELECT test.ok(jsonb_array_length(test.v('w') -> 'weeks') = (date_trunc('week', current_date)::date - date_trunc('week', current_date - 21)::date) / 7 + 1
           AND (test.v('w') -> 'weeks' -> 0 ->> 'week')::date = date_trunc('week', current_date - 21)::date, 'weeks run Monday to Sunday, the first one first');
-- Today has 1000 kcal; yesterday 300, which is this week unless today is a Monday.
SELECT test.ok((SELECT (x ->> 'avg_calories')::integer = CASE WHEN extract(isodow FROM current_date) = 1 THEN 1000 ELSE 650 END
                       AND (x ->> 'food_days')::integer = CASE WHEN extract(isodow FROM current_date) = 1 THEN 1 ELSE 2 END
                       AND (x ->> 'workouts')::integer = 1 AND (x ->> 'sets')::integer = 2
                FROM jsonb_array_elements(test.v('w') -> 'weeks') AS x
                WHERE (x ->> 'week')::date = date_trunc('week', current_date)::date), 'a week averages the days with food and totals the workouts');
SELECT test.ok((SELECT (x ->> 'food_days')::integer = 0 AND x ->> 'avg_calories' IS NULL
                FROM jsonb_array_elements(test.v('w') -> 'weeks') AS x WHERE (x ->> 'week')::date = date_trunc('week', current_date - 21)::date), 'an empty week has no average, not 0');
SELECT test.ok((test.v('w') ->> 'carbs_target_g')::integer > 0, 'weeks carry the targets');
SELECT test.ok(jsonb_array_length(public.portal_fitness_weeks(current_date - 360, current_date) -> 'weeks') BETWEEN 52 AND 53, 'up to a year of weeks');
SELECT test.expect_err($q$SELECT public.portal_fitness_weeks(current_date - 400, current_date)$q$, '22023', '53 weeks', 'at most 53 weeks');
SELECT test.expect_err($q$SELECT public.portal_fitness_weeks(current_date, current_date - 1)$q$, '22023', '53 weeks', 'in order');

SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 6, current_date) ->> 'carbs_target_g' IS NULL
           AND (SELECT (d ->> 'carbs_g')::numeric = 0 FROM jsonb_array_elements(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 6, current_date) -> 'days') AS d
                WHERE (d ->> 'day')::date = current_date), 'a coach sees no targets or macros while the log is not shared');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_fitness_share('22222222-0000-0000-0000-0000000000d1', true);
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok((public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 6, current_date) ->> 'carbs_target_g')::integer > 0
           AND (public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 6, current_date) ->> 'fat_target_g')::integer > 0
           AND (SELECT (d ->> 'carbs_g')::numeric = 80 FROM jsonb_array_elements(public.member_fitness('22222222-0000-0000-0000-0000000000d1', current_date - 6, current_date) -> 'days') AS d
                WHERE (d ->> 'day')::date = current_date), 'and sees them once it is');

-- ==========================================================================
-- 7. No XP for any of it; privacy and privileges
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok((public.portal_progress(current_date) ->> 'xp')::integer = 0
           AND NOT EXISTS (SELECT 1 FROM public.portal_progress(current_date) AS p WHERE jsonb_array_length(COALESCE(p -> 'new_badges', '[]'::jsonb)) > 0),
               'a profile, goals and targets earn no XP and no badge');

SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT test.ok(public.portal_fitness_profile() -> 'goal' = 'null'::jsonb AND public.portal_fitness_profile() -> 'profile' ->> 'sex' IS NULL
           AND jsonb_array_length(public.portal_goal_history()) = 0, 'another customer sees none of it');
SELECT test.expect_err($q$SELECT * FROM public.fitness_profiles$q$, '42501', NULL, 'the browser cannot read the profile table');
SELECT test.expect_err($q$SELECT * FROM public.fitness_goal_history$q$, '42501', NULL, 'nor the goal history');
SELECT test.expect_err($q$SELECT public.fitness_targets('male', 30, 180, 80, 'moderate', 'maintain', NULL, false, NULL)$q$, '42501', NULL, 'nor call the calculator directly');
SELECT test.expect_err($q$SELECT public.fitness_goal_refresh('00000000-0000-0000-0000-0000000000c1', 60, true)$q$, '42501', NULL, 'nor the recompute helper');
SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.portal_fitness_profile()$q$, '42501', NULL, 'signed-out people get no profile');
SELECT test.expect_err($q$SELECT public.portal_goal_preview('maintain')$q$, '42501', NULL, 'nor a preview');
SELECT test.expect_err($q$SELECT public.portal_goal_set('maintain')$q$, '42501', NULL, 'nor set a goal');
RESET ROLE;
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('portal_fitness_profile', 'portal_fitness_profile_save', 'portal_goal_preview', 'portal_goal_set',
                      'portal_goal_history', 'portal_fitness_weeks')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE'))
), 'the new portal functions are for signed-in people only');
SELECT test.ok((SELECT bool_and(c.relrowsecurity) FROM pg_class AS c
                WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('fitness_profiles', 'fitness_goal_history')), 'row level security is on');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename IN ('fitness_profiles', 'fitness_goal_history')), 'and the tables have no policies');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_trigger AS t
  WHERE t.tgrelid IN ('public.fitness_profiles'::regclass, 'public.fitness_goals'::regclass, 'public.fitness_goal_history'::regclass)
    AND t.tgfoid = 'public.fitness_tracking_gate()'::regprocedure
), 'set-up stays outside the tracking gate');

DELETE FROM auth.users WHERE id = '00000000-0000-0000-0000-0000000000c2';
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.fitness_profiles WHERE user_id = '00000000-0000-0000-0000-0000000000c2')
           AND NOT EXISTS (SELECT 1 FROM public.fitness_goal_history WHERE user_id = '00000000-0000-0000-0000-0000000000c2')
           AND NOT EXISTS (SELECT 1 FROM public.fitness_goals WHERE user_id = '00000000-0000-0000-0000-0000000000c2'), 'deleting the account deletes the profile, goal and history');
SELECT test.ok(EXISTS (SELECT 1 FROM public.fitness_profiles WHERE user_id = '00000000-0000-0000-0000-0000000000c1'), 'and leaves other people''s alone');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
