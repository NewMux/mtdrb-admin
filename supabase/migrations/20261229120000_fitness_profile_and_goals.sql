-- Customer fitness profile, goals and the targets the server works out.
--
-- Until now MTDRB Go knew nothing about the person: their goal was a calorie
-- and protein number typed in by hand (portal_fitness_goal_set). This adds:
--
--   * fitness_profiles: sex, birth date, height, weight given at set-up,
--     activity level, training experience, days a week, session length,
--     equipment, where they train, units, pregnant or nursing. Read and saved
--     with portal_fitness_profile() / portal_fitness_profile_save(). The first
--     save is the end of onboarding (onboarded_at, mirrored into the account's
--     user metadata, where older app builds look).
--   * Goal types on fitness_goals (lose_weight, gain_muscle, maintain, recomp,
--     get_stronger, endurance, general_fitness) with a target weight, a weekly
--     pace, the start weight and date, carbs / fat / water / steps targets and
--     targets_mode: 'auto' (worked out here) or 'manual' (the person's own).
--   * fitness_targets(): the calculator. Mifflin-St Jeor BMR times an activity
--     factor, then the goal's adjustment inside safe limits (see the function),
--     and protein / fat / carbs rules. It returns the whole breakdown so the
--     apps can explain the numbers. IMMUTABLE, internal.
--   * portal_goal_preview() (writes nothing; for onboarding and the goal
--     editor), portal_goal_set() (writes the goal and its history) and
--     portal_goal_history(). Every goal change appends a version to
--     fitness_goal_history.
--   * Carbs and fat per day in fitness_days (so portal_fitness_range and
--     member_fitness have them), every target in portal_fitness_day /
--     portal_fitness_range, and portal_fitness_weeks(): weekly averages for up
--     to 53 weeks, for trend screens past the 93-day day view.
--
-- Rules kept:
--   * Set-up is free: none of this is a personal entry, so the tracking gate
--     (fitness_tracking_gate) is not on these tables.
--   * Nothing here earns XP, a badge or a streak; a deficit, a lower target or
--     weight lost is never rewarded.
--   * Every table is closed (RLS on, no policies, no grants); the person reaches
--     their own rows only through portal_* on auth.uid(). Staff see none of it
--     here (member_fitness gains only the carbs and fat targets, while shared).
--   * Values are stored as English enums; the apps translate the labels.
--   * The targets are estimates from general formulas, not medical advice: the
--     apps show a disclaimer with them (DEPLOYMENT.md has the wording).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.fitness_profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  sex text CHECK (sex IN ('female', 'male')),
  birth_date date,
  height_cm numeric(4, 1) CHECK (height_cm BETWEEN 100 AND 250),
  -- The weight given at set-up or the last profile edit, in kg.
  weight_kg numeric(5, 2) CHECK (weight_kg BETWEEN 30 AND 300),
  activity_level text CHECK (activity_level IN ('sedentary', 'light', 'moderate', 'active', 'very_active')),
  experience text CHECK (experience IN ('beginner', 'intermediate', 'advanced')),
  training_days smallint CHECK (training_days BETWEEN 1 AND 7),
  session_minutes smallint CHECK (session_minutes BETWEEN 15 AND 180),
  equipment text[] NOT NULL DEFAULT '{}'
    CHECK (equipment <@ ARRAY['full_gym', 'dumbbells', 'barbell', 'machines', 'bands', 'bodyweight']::text[]),
  location text CHECK (location IN ('gym', 'home', 'outdoors', 'mixed')),
  -- Only how the apps show numbers; everything is stored metric.
  units text NOT NULL DEFAULT 'metric' CHECK (units IN ('metric', 'imperial')),
  pregnant_or_nursing boolean NOT NULL DEFAULT false,
  onboarded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.fitness_goals
  ADD COLUMN IF NOT EXISTS goal_type text
    CHECK (goal_type IN ('lose_weight', 'gain_muscle', 'maintain', 'recomp', 'get_stronger', 'endurance', 'general_fitness')),
  ADD COLUMN IF NOT EXISTS target_weight_kg numeric(5, 2) CHECK (target_weight_kg BETWEEN 30 AND 300),
  ADD COLUMN IF NOT EXISTS weekly_rate_kg numeric(4, 2) CHECK (weekly_rate_kg BETWEEN 0 AND 2),
  ADD COLUMN IF NOT EXISTS start_weight_kg numeric(5, 2) CHECK (start_weight_kg BETWEEN 30 AND 300),
  ADD COLUMN IF NOT EXISTS started_on date,
  ADD COLUMN IF NOT EXISTS carbs_target_g smallint CHECK (carbs_target_g BETWEEN 0 AND 1500),
  ADD COLUMN IF NOT EXISTS fat_target_g smallint CHECK (fat_target_g BETWEEN 0 AND 500),
  ADD COLUMN IF NOT EXISTS water_target_ml smallint CHECK (water_target_ml BETWEEN 500 AND 8000),
  ADD COLUMN IF NOT EXISTS steps_target integer CHECK (steps_target BETWEEN 1000 AND 50000),
  -- Existing rows hold numbers people typed in, so they are 'manual'.
  ADD COLUMN IF NOT EXISTS targets_mode text NOT NULL DEFAULT 'manual' CHECK (targets_mode IN ('auto', 'manual')),
  -- The weight 'auto' targets were last worked out at (fitness_goal_refresh).
  ADD COLUMN IF NOT EXISTS targets_weight_kg numeric(5, 2) CHECK (targets_weight_kg BETWEEN 30 AND 300);

-- Every version of the goal, newest last. The open one (ended_on NULL) matches
-- fitness_goals; a change closes it and adds the next.
CREATE TABLE IF NOT EXISTS public.fitness_goal_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  goal_type text,
  target_weight_kg numeric(5, 2),
  weekly_rate_kg numeric(4, 2),
  start_weight_kg numeric(5, 2),
  targets_mode text NOT NULL,
  calorie_target smallint,
  protein_target_g smallint,
  carbs_target_g smallint,
  fat_target_g smallint,
  water_target_ml smallint,
  steps_target integer,
  started_on date,
  ended_on date,
  -- changed: the person set a new goal or targets; recomputed: 'auto' targets
  -- followed a new weight or profile.
  end_reason text CHECK (end_reason IN ('changed', 'recomputed')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS fitness_goal_history_user ON public.fitness_goal_history (user_id, created_at DESC);

-- Targets typed in before this migration are the first version of the history,
-- so the first change does not lose them; they started when last set.
UPDATE public.fitness_goals AS g SET started_on = g.updated_at::date
WHERE g.started_on IS NULL AND (g.calorie_target IS NOT NULL OR g.protein_target_g IS NOT NULL);
INSERT INTO public.fitness_goal_history (user_id, targets_mode, calorie_target, protein_target_g, started_on, created_at)
SELECT g.user_id, 'manual', g.calorie_target, g.protein_target_g, g.updated_at::date, g.updated_at
FROM public.fitness_goals AS g
WHERE (g.calorie_target IS NOT NULL OR g.protein_target_g IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM public.fitness_goal_history AS h WHERE h.user_id = g.user_id);

ALTER TABLE public.fitness_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fitness_goal_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.fitness_profiles, public.fitness_goal_history FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The calculator (pure; no one can call it directly)
-- ---------------------------------------------------------------------------

-- Daily targets for a goal. Returns NULL when sex, age, height, weight or
-- activity is missing. Otherwise a breakdown:
--   allowed / reason: false with 'underweight' (BMI under 18.5 cannot pick
--     lose_weight), 'target_below_healthy_bmi' (a loss target under BMI 18.5),
--     'target_not_below' / 'target_not_above' (a lose / gain target on the
--     wrong side of today's weight). The numbers are then maintenance.
--   maintenance_only / maintenance_reason: 'under_18' or 'pregnant_or_nursing'
--     get maintenance calories whatever the goal (no deficit, no surplus).
--   bmi, bmr, activity_factor, tdee, adjustment (kcal a day, negative for a
--     deficit), requested_rate_kg, weekly_rate_kg (what the targets deliver),
--     rate_capped, deficit_capped, surplus_capped, floor_applied,
--     calories, protein_g, carbs_g, fat_g, protein_per_kg, protein_basis_kg,
--     water_ml, weeks_to_target.
-- Rules (DEPLOYMENT.md, "Goals and targets"):
--   BMR (Mifflin-St Jeor) = 10 kg + 6.25 cm - 5 age + 5 (men) / - 161 (women);
--   TDEE = BMR x 1.2 / 1.375 / 1.55 / 1.725 / 1.9 by activity.
--   Lose: 7700 kcal per kg, so a day's deficit is rate x 1100; the rate is at
--     most 1 kg and 1% of body weight a week (default 0.5 kg), the deficit at
--     most 25% of TDEE, and calories never under 1200 (women) / 1500 (men), or
--     under TDEE when that is lower still.
--   Gain muscle: 0.25% to 0.5% of body weight a week (default 0.25%), a
--     surplus of at most 500 kcal.
--   Recomp: TDEE - 10%, with the same floor. Other goals: TDEE.
--   Protein per kg: lose 2.0, recomp 2.2, gain and strength 1.8, maintain and
--     general fitness 1.6, endurance 1.4; over BMI 30 it is per kg of the
--     target weight (or the weight at BMI 25 without one), not today's weight.
--   Fat: the larger of 0.8 g per kg (same basis) and 20% of calories.
--   Carbs: the rest. Water: 35 ml per kg.
CREATE OR REPLACE FUNCTION public.fitness_targets(
  p_sex text,
  p_age integer,
  p_height_cm numeric,
  p_weight_kg numeric,
  p_activity text,
  p_goal text,
  p_rate_kg numeric,
  p_pregnant_or_nursing boolean,
  p_target_weight_kg numeric
)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_h numeric := p_height_cm / 100.0;
  v_bmi numeric;
  v_bmr numeric;
  v_factor numeric;
  v_tdee numeric;
  v_floor numeric;
  v_allowed boolean := true;
  v_reason text;
  v_maint_reason text;
  v_rate numeric := 0;
  v_rate_capped boolean := false;
  v_deficit_capped boolean := false;
  v_surplus_capped boolean := false;
  v_floor_applied boolean := false;
  v_adjust numeric := 0;
  v_cal numeric;
  v_per_kg numeric;
  v_basis numeric;
  v_protein numeric;
  v_fat numeric;
  v_carbs numeric;
  v_goal text := COALESCE(p_goal, 'maintain');
  v_weeks numeric;
BEGIN
  IF p_sex IS NULL OR p_age IS NULL OR p_height_cm IS NULL OR p_weight_kg IS NULL OR p_activity IS NULL THEN
    RETURN NULL;
  END IF;

  v_bmi := p_weight_kg / (v_h * v_h);
  v_bmr := 10 * p_weight_kg + 6.25 * p_height_cm - 5 * p_age + CASE WHEN p_sex = 'male' THEN 5 ELSE -161 END;
  v_factor := CASE p_activity
    WHEN 'sedentary' THEN 1.2 WHEN 'light' THEN 1.375 WHEN 'moderate' THEN 1.55
    WHEN 'active' THEN 1.725 WHEN 'very_active' THEN 1.9 ELSE 1.2 END;
  v_tdee := v_bmr * v_factor;
  v_floor := CASE WHEN p_sex = 'male' THEN 1500 ELSE 1200 END;

  -- Who may not have a deficit or a surplus, and which goals are refused.
  IF p_age < 18 THEN
    v_maint_reason := 'under_18';
  ELSIF p_sex = 'female' AND COALESCE(p_pregnant_or_nursing, false) THEN
    v_maint_reason := 'pregnant_or_nursing';
  END IF;
  IF v_goal = 'lose_weight' THEN
    IF v_bmi < 18.5 THEN
      v_allowed := false; v_reason := 'underweight';
    ELSIF p_target_weight_kg IS NOT NULL AND p_target_weight_kg >= p_weight_kg THEN
      v_allowed := false; v_reason := 'target_not_below';
    ELSIF p_target_weight_kg IS NOT NULL AND p_target_weight_kg / (v_h * v_h) < 18.5 THEN
      v_allowed := false; v_reason := 'target_below_healthy_bmi';
    END IF;
  ELSIF v_goal = 'gain_muscle' AND p_target_weight_kg IS NOT NULL AND p_target_weight_kg <= p_weight_kg THEN
    v_allowed := false; v_reason := 'target_not_above';
  END IF;

  IF v_allowed AND v_maint_reason IS NULL THEN
    IF v_goal = 'lose_weight' THEN
      v_rate := COALESCE(p_rate_kg, 0.5);
      IF v_rate > least(1.0, 0.01 * p_weight_kg) THEN
        v_rate := least(1.0, 0.01 * p_weight_kg);
        v_rate_capped := true;
      END IF;
      v_adjust := -(v_rate * 1100);
      IF -v_adjust > 0.25 * v_tdee THEN
        v_adjust := -(0.25 * v_tdee);
        v_deficit_capped := true;
      END IF;
    ELSIF v_goal = 'gain_muscle' THEN
      v_rate := COALESCE(p_rate_kg, 0.0025 * p_weight_kg);
      IF v_rate < 0.0025 * p_weight_kg THEN
        v_rate := 0.0025 * p_weight_kg; v_rate_capped := true;
      ELSIF v_rate > 0.005 * p_weight_kg THEN
        v_rate := 0.005 * p_weight_kg; v_rate_capped := true;
      END IF;
      v_adjust := v_rate * 1100;
      IF v_adjust > 500 THEN
        v_adjust := 500; v_surplus_capped := true;
      END IF;
    ELSIF v_goal = 'recomp' THEN
      v_adjust := -(0.10 * v_tdee);
    END IF;
  END IF;

  v_cal := v_tdee + v_adjust;
  IF v_adjust < 0 AND v_cal < least(v_floor, v_tdee) THEN
    v_cal := least(v_floor, v_tdee);
    v_floor_applied := true;
  END IF;
  v_cal := least(6000, greatest(800, round(v_cal / 10) * 10));
  -- Against the TDEE shown; maintenance stays 0 rather than a rounding step.
  IF v_adjust <> 0 THEN
    v_adjust := v_cal - round(v_tdee);
  END IF;
  -- What the targets actually deliver, after the caps and the floor.
  IF v_goal IN ('lose_weight', 'gain_muscle') AND v_allowed AND v_maint_reason IS NULL THEN
    v_rate := round(abs(v_cal - v_tdee) / 1100, 2);
  ELSE
    v_rate := 0;
  END IF;

  v_per_kg := CASE v_goal
    WHEN 'lose_weight' THEN 2.0 WHEN 'recomp' THEN 2.2 WHEN 'gain_muscle' THEN 1.8
    WHEN 'get_stronger' THEN 1.8 WHEN 'endurance' THEN 1.4 ELSE 1.6 END;
  v_basis := p_weight_kg;
  IF v_bmi > 30 THEN
    v_basis := CASE WHEN p_target_weight_kg IS NOT NULL AND p_target_weight_kg < p_weight_kg
                    THEN p_target_weight_kg ELSE round(25 * v_h * v_h, 1) END;
  END IF;
  v_protein := least(500, round(v_per_kg * v_basis));
  v_fat := round(greatest(0.8 * v_basis, 0.20 * v_cal / 9));
  v_carbs := greatest(0, round((v_cal - 4 * v_protein - 9 * v_fat) / 4));

  IF p_target_weight_kg IS NOT NULL AND v_rate > 0 AND v_goal IN ('lose_weight', 'gain_muscle') THEN
    v_weeks := ceil(abs(p_weight_kg - p_target_weight_kg) / v_rate);
  END IF;

  RETURN jsonb_build_object(
    'allowed', v_allowed,
    'reason', v_reason,
    'maintenance_only', v_maint_reason IS NOT NULL,
    'maintenance_reason', v_maint_reason,
    'bmi', round(v_bmi, 1),
    'bmr', round(v_bmr)::integer,
    'activity_factor', v_factor,
    'tdee', round(v_tdee)::integer,
    'adjustment', v_adjust::integer,
    'requested_rate_kg', p_rate_kg,
    'weekly_rate_kg', v_rate,
    'rate_capped', v_rate_capped,
    'deficit_capped', v_deficit_capped,
    'surplus_capped', v_surplus_capped,
    'floor_applied', v_floor_applied,
    'calories', v_cal::integer,
    'protein_g', v_protein::integer,
    'carbs_g', v_carbs::integer,
    'fat_g', v_fat::integer,
    'protein_per_kg', v_per_kg,
    'protein_basis_kg', v_basis,
    'water_ml', least(6000, greatest(1000, round(35 * p_weight_kg / 50) * 50))::integer,
    'weeks_to_target', v_weeks::integer
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Internal helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fitness_age(p_birth_date date)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN p_birth_date IS NULL THEN NULL
              ELSE date_part('year', age(current_date, p_birth_date))::integer END;
$$;

-- Checks profile values (NULL is always fine: a field can be left out).
CREATE OR REPLACE FUNCTION public.fitness_check_profile(
  p_sex text, p_birth_date date, p_height_cm numeric, p_weight_kg numeric, p_activity_level text,
  p_experience text, p_training_days integer, p_session_minutes integer, p_equipment text[],
  p_location text, p_units text
)
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_age integer := public.fitness_age(p_birth_date);
BEGIN
  IF p_sex IS NOT NULL AND p_sex NOT IN ('female', 'male') THEN
    RAISE EXCEPTION 'Pick female or male' USING ERRCODE = '22023';
  END IF;
  IF p_birth_date IS NOT NULL AND (p_birth_date > current_date OR v_age < 13) THEN
    RAISE EXCEPTION 'MTDRB Go is for people aged 13 and over' USING ERRCODE = '22023';
  END IF;
  IF v_age > 100 THEN
    RAISE EXCEPTION 'Check the birth date' USING ERRCODE = '22023';
  END IF;
  IF p_height_cm IS NOT NULL AND (p_height_cm < 100 OR p_height_cm > 250) THEN
    RAISE EXCEPTION 'Height is 100 to 250 cm' USING ERRCODE = '22023';
  END IF;
  IF p_weight_kg IS NOT NULL AND (p_weight_kg < 30 OR p_weight_kg > 300) THEN
    RAISE EXCEPTION 'Weight is 30 to 300 kg' USING ERRCODE = '22023';
  END IF;
  IF p_activity_level IS NOT NULL AND p_activity_level NOT IN ('sedentary', 'light', 'moderate', 'active', 'very_active') THEN
    RAISE EXCEPTION 'Pick an activity level' USING ERRCODE = '22023';
  END IF;
  IF p_experience IS NOT NULL AND p_experience NOT IN ('beginner', 'intermediate', 'advanced') THEN
    RAISE EXCEPTION 'Pick beginner, intermediate or advanced' USING ERRCODE = '22023';
  END IF;
  IF p_training_days IS NOT NULL AND (p_training_days < 1 OR p_training_days > 7) THEN
    RAISE EXCEPTION 'Training days are 1 to 7 a week' USING ERRCODE = '22023';
  END IF;
  IF p_session_minutes IS NOT NULL AND (p_session_minutes < 15 OR p_session_minutes > 180) THEN
    RAISE EXCEPTION 'A session is 15 to 180 minutes' USING ERRCODE = '22023';
  END IF;
  IF p_equipment IS NOT NULL AND (
       NOT (p_equipment <@ ARRAY['full_gym', 'dumbbells', 'barbell', 'machines', 'bands', 'bodyweight']::text[])
       OR array_position(p_equipment, NULL) IS NOT NULL
       OR cardinality(p_equipment) <> (SELECT count(DISTINCT e) FROM unnest(p_equipment) AS e)) THEN
    RAISE EXCEPTION 'Pick equipment from the list, each once' USING ERRCODE = '22023';
  END IF;
  IF p_location IS NOT NULL AND p_location NOT IN ('gym', 'home', 'outdoors', 'mixed') THEN
    RAISE EXCEPTION 'Pick gym, home, outdoors or mixed' USING ERRCODE = '22023';
  END IF;
  IF p_units IS NOT NULL AND p_units NOT IN ('metric', 'imperial') THEN
    RAISE EXCEPTION 'Units are metric or imperial' USING ERRCODE = '22023';
  END IF;
END;
$$;

-- Checks a goal's choices (the calculator decides whether it is allowed).
CREATE OR REPLACE FUNCTION public.fitness_check_goal(p_goal_type text, p_target_weight_kg numeric, p_weekly_rate_kg numeric)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
  IF p_goal_type IS NULL OR p_goal_type NOT IN ('lose_weight', 'gain_muscle', 'maintain', 'recomp', 'get_stronger', 'endurance', 'general_fitness') THEN
    RAISE EXCEPTION 'Pick a goal' USING ERRCODE = '22023';
  END IF;
  IF p_target_weight_kg IS NOT NULL AND (p_target_weight_kg < 30 OR p_target_weight_kg > 300) THEN
    RAISE EXCEPTION 'A target weight is 30 to 300 kg' USING ERRCODE = '22023';
  END IF;
  IF p_weekly_rate_kg IS NOT NULL AND (p_weekly_rate_kg <= 0 OR p_weekly_rate_kg > 2) THEN
    RAISE EXCEPTION 'A weekly pace is more than 0 and at most 2 kg' USING ERRCODE = '22023';
  END IF;
END;
$$;

-- The refusal for a calculator reason, in words.
CREATE OR REPLACE FUNCTION public.fitness_goal_refusal(p_reason text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE p_reason
    WHEN 'underweight' THEN 'With a BMI under 18.5, losing weight is not offered; pick another goal'
    WHEN 'target_below_healthy_bmi' THEN 'Pick a target weight with a BMI of at least 18.5'
    WHEN 'target_not_below' THEN 'To lose weight, pick a target below your current weight'
    WHEN 'target_not_above' THEN 'To gain muscle, pick a target above your current weight'
    ELSE 'This goal is not available' END;
$$;

-- The calculator for a person's saved profile (NULL if it is incomplete).
CREATE OR REPLACE FUNCTION public.fitness_profile_targets(
  p_profile public.fitness_profiles, p_goal_type text, p_weekly_rate_kg numeric, p_target_weight_kg numeric
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT public.fitness_targets(p_profile.sex, public.fitness_age(p_profile.birth_date), p_profile.height_cm,
                                p_profile.weight_kg, p_profile.activity_level, p_goal_type, p_weekly_rate_kg,
                                p_profile.pregnant_or_nursing, p_target_weight_kg);
$$;

-- What the profile still needs before targets can be worked out.
CREATE OR REPLACE FUNCTION public.fitness_profile_missing(p_profile public.fitness_profiles)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_agg(x.f ORDER BY x.n), '[]'::jsonb)
  FROM (VALUES
    (1, 'sex', p_profile.sex IS NULL),
    (2, 'birth_date', p_profile.birth_date IS NULL),
    (3, 'height_cm', p_profile.height_cm IS NULL),
    (4, 'weight_kg', p_profile.weight_kg IS NULL),
    (5, 'activity_level', p_profile.activity_level IS NULL)
  ) AS x (n, f, missing)
  WHERE x.missing;
$$;

-- Writes a person's goal and keeps the history: when anything but the weekly
-- workout goal changed, the open version is closed with p_reason and the new
-- one added. weekly_workouts is left as it is (portal_weekly_goal_set owns it).
CREATE OR REPLACE FUNCTION public.fitness_goal_write(p_user uuid, p_goal public.fitness_goals, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_open public.fitness_goal_history;
BEGIN
  INSERT INTO public.fitness_goals (
    user_id, calorie_target, protein_target_g, goal_type, target_weight_kg, weekly_rate_kg, start_weight_kg,
    started_on, carbs_target_g, fat_target_g, water_target_ml, steps_target, targets_mode, targets_weight_kg, updated_at
  ) VALUES (
    p_user, p_goal.calorie_target, p_goal.protein_target_g, p_goal.goal_type, p_goal.target_weight_kg,
    p_goal.weekly_rate_kg, p_goal.start_weight_kg, p_goal.started_on, p_goal.carbs_target_g, p_goal.fat_target_g,
    p_goal.water_target_ml, p_goal.steps_target, COALESCE(p_goal.targets_mode, 'manual'), p_goal.targets_weight_kg, now()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    calorie_target = EXCLUDED.calorie_target,
    protein_target_g = EXCLUDED.protein_target_g,
    goal_type = EXCLUDED.goal_type,
    target_weight_kg = EXCLUDED.target_weight_kg,
    weekly_rate_kg = EXCLUDED.weekly_rate_kg,
    start_weight_kg = EXCLUDED.start_weight_kg,
    started_on = EXCLUDED.started_on,
    carbs_target_g = EXCLUDED.carbs_target_g,
    fat_target_g = EXCLUDED.fat_target_g,
    water_target_ml = EXCLUDED.water_target_ml,
    steps_target = EXCLUDED.steps_target,
    targets_mode = EXCLUDED.targets_mode,
    targets_weight_kg = EXCLUDED.targets_weight_kg,
    updated_at = now();

  SELECT * INTO v_open FROM public.fitness_goal_history AS h
  WHERE h.user_id = p_user AND h.ended_on IS NULL
  ORDER BY h.created_at DESC LIMIT 1;

  IF v_open.id IS NOT NULL AND (
       v_open.goal_type, v_open.target_weight_kg, v_open.weekly_rate_kg, v_open.start_weight_kg, v_open.targets_mode,
       v_open.calorie_target, v_open.protein_target_g, v_open.carbs_target_g, v_open.fat_target_g,
       v_open.water_target_ml, v_open.steps_target, v_open.started_on
     ) IS NOT DISTINCT FROM (
       p_goal.goal_type, p_goal.target_weight_kg, p_goal.weekly_rate_kg, p_goal.start_weight_kg,
       COALESCE(p_goal.targets_mode, 'manual'), p_goal.calorie_target, p_goal.protein_target_g, p_goal.carbs_target_g,
       p_goal.fat_target_g, p_goal.water_target_ml, p_goal.steps_target, p_goal.started_on
     ) THEN
    RETURN;
  END IF;

  UPDATE public.fitness_goal_history AS h SET ended_on = current_date, end_reason = p_reason
  WHERE h.user_id = p_user AND h.ended_on IS NULL;
  INSERT INTO public.fitness_goal_history (
    user_id, goal_type, target_weight_kg, weekly_rate_kg, start_weight_kg, targets_mode, calorie_target,
    protein_target_g, carbs_target_g, fat_target_g, water_target_ml, steps_target, started_on
  ) VALUES (
    p_user, p_goal.goal_type, p_goal.target_weight_kg, p_goal.weekly_rate_kg, p_goal.start_weight_kg,
    COALESCE(p_goal.targets_mode, 'manual'), p_goal.calorie_target, p_goal.protein_target_g, p_goal.carbs_target_g,
    p_goal.fat_target_g, p_goal.water_target_ml, p_goal.steps_target, p_goal.started_on
  );
END;
$$;

-- Works 'auto' targets out again for a new weight (NULL: the profile's). With
-- p_force false it does so only when the weight moved more than 1 kg from the
-- one they were worked out at (for a weigh-in log). Leaves the goal alone when
-- it is 'manual', the profile is incomplete or the goal is no longer allowed
-- (the apps then ask the person to review it). True if the targets changed.
CREATE OR REPLACE FUNCTION public.fitness_goal_refresh(p_user uuid, p_weight_kg numeric, p_force boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_goal public.fitness_goals;
  v_profile public.fitness_profiles;
  v_t jsonb;
  v_water smallint;
BEGIN
  SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = p_user;
  IF v_goal.user_id IS NULL OR v_goal.targets_mode <> 'auto' OR v_goal.goal_type IS NULL THEN
    RETURN false;
  END IF;
  SELECT * INTO v_profile FROM public.fitness_profiles AS p WHERE p.user_id = p_user;
  IF v_profile.user_id IS NULL THEN
    RETURN false;
  END IF;
  v_profile.weight_kg := COALESCE(p_weight_kg, v_profile.weight_kg);
  IF NOT p_force AND v_goal.targets_weight_kg IS NOT NULL AND abs(v_profile.weight_kg - v_goal.targets_weight_kg) <= 1 THEN
    RETURN false;
  END IF;
  v_t := public.fitness_profile_targets(v_profile, v_goal.goal_type, v_goal.weekly_rate_kg, v_goal.target_weight_kg);
  IF v_t IS NULL OR NOT (v_t ->> 'allowed')::boolean THEN
    RETURN false;
  END IF;
  -- A water target the person chose (anything but the 35 ml per kg worked out
  -- at the last weight) stays theirs.
  IF v_goal.water_target_ml IS NULL OR v_goal.targets_weight_kg IS NULL
     OR v_goal.water_target_ml = least(6000, greatest(1000, round(35 * v_goal.targets_weight_kg / 50) * 50)) THEN
    v_water := (v_t ->> 'water_ml')::smallint;
  ELSE
    v_water := v_goal.water_target_ml;
  END IF;
  IF (v_goal.calorie_target, v_goal.protein_target_g, v_goal.carbs_target_g, v_goal.fat_target_g, v_goal.water_target_ml)
     IS NOT DISTINCT FROM ((v_t ->> 'calories')::smallint, (v_t ->> 'protein_g')::smallint, (v_t ->> 'carbs_g')::smallint,
                           (v_t ->> 'fat_g')::smallint, v_water) THEN
    UPDATE public.fitness_goals AS g SET targets_weight_kg = v_profile.weight_kg WHERE g.user_id = p_user;
    RETURN false;
  END IF;
  v_goal.calorie_target := (v_t ->> 'calories')::smallint;
  v_goal.protein_target_g := (v_t ->> 'protein_g')::smallint;
  v_goal.carbs_target_g := (v_t ->> 'carbs_g')::smallint;
  v_goal.fat_target_g := (v_t ->> 'fat_g')::smallint;
  v_goal.water_target_ml := v_water;
  v_goal.targets_weight_kg := v_profile.weight_kg;
  PERFORM public.fitness_goal_write(p_user, v_goal, 'recomputed');
  RETURN true;
END;
$$;

-- The goal as the apps read it.
CREATE OR REPLACE FUNCTION public.fitness_goal_json(p_goal public.fitness_goals)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN p_goal.user_id IS NULL THEN NULL ELSE jsonb_build_object(
    'goal_type', p_goal.goal_type,
    'target_weight_kg', p_goal.target_weight_kg,
    'weekly_rate_kg', p_goal.weekly_rate_kg,
    'start_weight_kg', p_goal.start_weight_kg,
    'started_on', p_goal.started_on,
    'targets_mode', p_goal.targets_mode,
    'calorie_target', p_goal.calorie_target,
    'protein_target_g', p_goal.protein_target_g,
    'carbs_target_g', p_goal.carbs_target_g,
    'fat_target_g', p_goal.fat_target_g,
    'water_target_ml', p_goal.water_target_ml,
    'steps_target', p_goal.steps_target,
    'weekly_workouts', p_goal.weekly_workouts,
    'updated_at', p_goal.updated_at
  ) END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Per-day totals now carry carbs and fat
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fitness_days(p_user uuid, p_member_ids uuid[], p_from date, p_to date, p_with_own boolean)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH days AS (
    SELECT d::date AS day FROM generate_series(p_from, p_to, interval '1 day') AS d
  ),
  food AS (
    SELECT f.eaten_on AS day, sum(f.calories)::integer AS calories, sum(f.protein_g) AS protein_g,
           sum(f.carbs_g) AS carbs_g, sum(f.fat_g) AS fat_g, count(*)::integer AS entries
    FROM public.fitness_food AS f
    WHERE p_with_own AND f.user_id = p_user AND f.eaten_on BETWEEN p_from AND p_to
    GROUP BY f.eaten_on
  ),
  work AS (
    SELECT w.performed_on AS day, count(*)::integer AS workouts, COALESCE(sum(w.calories_burned), 0)::integer AS burned,
           COALESCE(sum(sc.n), 0)::integer AS sets
    FROM public.fitness_workouts AS w
    LEFT JOIN LATERAL (SELECT count(*) AS n FROM public.fitness_sets AS s WHERE s.workout_id = w.id) AS sc ON true
    WHERE w.performed_on BETWEEN p_from AND p_to
      AND ((p_with_own AND w.user_id = p_user) OR w.member_id = ANY (COALESCE(p_member_ids, '{}')))
    GROUP BY w.performed_on
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'day', d.day,
    'calories', COALESCE(food.calories, 0),
    'protein_g', COALESCE(food.protein_g, 0),
    'carbs_g', COALESCE(food.carbs_g, 0),
    'fat_g', COALESCE(food.fat_g, 0),
    'food_entries', COALESCE(food.entries, 0),
    'workouts', COALESCE(work.workouts, 0),
    'sets', COALESCE(work.sets, 0),
    'burned', COALESCE(work.burned, 0)
  ) ORDER BY d.day), '[]'::jsonb)
  FROM days AS d
  LEFT JOIN food ON food.day = d.day
  LEFT JOIN work ON work.day = d.day;
$$;

-- ---------------------------------------------------------------------------
-- 5. The customer's functions
-- ---------------------------------------------------------------------------

-- The profile (with age, never needing the birth date to be worked out again),
-- what is still missing for targets, the goal and its current breakdown.
CREATE OR REPLACE FUNCTION public.portal_fitness_profile()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_profile public.fitness_profiles;
  v_goal public.fitness_goals;
BEGIN
  SELECT * INTO v_profile FROM public.fitness_profiles AS p WHERE p.user_id = v_user;
  SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_user;
  RETURN jsonb_build_object(
    'onboarded', v_profile.onboarded_at IS NOT NULL,
    'profile', CASE WHEN v_profile.user_id IS NULL THEN NULL ELSE jsonb_build_object(
      'sex', v_profile.sex,
      'birth_date', v_profile.birth_date,
      'age', public.fitness_age(v_profile.birth_date),
      'height_cm', v_profile.height_cm,
      'weight_kg', v_profile.weight_kg,
      'activity_level', v_profile.activity_level,
      'experience', v_profile.experience,
      'training_days', v_profile.training_days,
      'session_minutes', v_profile.session_minutes,
      'equipment', to_jsonb(v_profile.equipment),
      'location', v_profile.location,
      'units', v_profile.units,
      'pregnant_or_nursing', v_profile.pregnant_or_nursing,
      'onboarded_at', v_profile.onboarded_at,
      'updated_at', v_profile.updated_at
    ) END,
    -- Until a weigh-in log exists this is the weight given in the profile.
    'latest_weight_kg', v_profile.weight_kg,
    'missing', public.fitness_profile_missing(v_profile),
    'goal', public.fitness_goal_json(v_goal),
    'targets', CASE WHEN v_profile.user_id IS NOT NULL AND v_goal.goal_type IS NOT NULL
                    THEN public.fitness_profile_targets(v_profile, v_goal.goal_type, v_goal.weekly_rate_kg, v_goal.target_weight_kg) END
  );
END;
$$;

-- Saves the whole profile (a NULL leaves that field empty). The first save
-- finishes onboarding. 'auto' targets follow the new profile.
CREATE OR REPLACE FUNCTION public.portal_fitness_profile_save(
  p_sex text DEFAULT NULL,
  p_birth_date date DEFAULT NULL,
  p_height_cm numeric DEFAULT NULL,
  p_weight_kg numeric DEFAULT NULL,
  p_activity_level text DEFAULT NULL,
  p_experience text DEFAULT NULL,
  p_training_days integer DEFAULT NULL,
  p_session_minutes integer DEFAULT NULL,
  p_equipment text[] DEFAULT NULL,
  p_location text DEFAULT NULL,
  p_units text DEFAULT NULL,
  p_pregnant_or_nursing boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  PERFORM public.fitness_check_profile(p_sex, p_birth_date, p_height_cm, p_weight_kg, p_activity_level,
                                       p_experience, p_training_days, p_session_minutes, p_equipment, p_location, p_units);
  PERFORM public.fitness_rate_limit(v_user::text);

  INSERT INTO public.fitness_profiles AS p (
    user_id, sex, birth_date, height_cm, weight_kg, activity_level, experience, training_days, session_minutes,
    equipment, location, units, pregnant_or_nursing, onboarded_at, updated_at
  ) VALUES (
    v_user, p_sex, p_birth_date, round(p_height_cm, 1), round(p_weight_kg, 2), p_activity_level, p_experience,
    p_training_days, p_session_minutes, COALESCE(p_equipment, '{}'), p_location, COALESCE(p_units, 'metric'),
    COALESCE(p_sex = 'female', false) AND COALESCE(p_pregnant_or_nursing, false), now(), now()
  )
  ON CONFLICT (user_id) DO UPDATE SET
    sex = EXCLUDED.sex,
    birth_date = EXCLUDED.birth_date,
    height_cm = EXCLUDED.height_cm,
    weight_kg = EXCLUDED.weight_kg,
    activity_level = EXCLUDED.activity_level,
    experience = EXCLUDED.experience,
    training_days = EXCLUDED.training_days,
    session_minutes = EXCLUDED.session_minutes,
    equipment = EXCLUDED.equipment,
    location = EXCLUDED.location,
    units = EXCLUDED.units,
    pregnant_or_nursing = EXCLUDED.pregnant_or_nursing,
    onboarded_at = COALESCE(p.onboarded_at, EXCLUDED.onboarded_at),
    updated_at = now();

  -- Older app builds decide whether to show their first-run setup from the
  -- account's metadata, so finishing it here counts there too.
  UPDATE auth.users AS u
  SET raw_user_meta_data = COALESCE(u.raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('onboarded_at', now())
  WHERE u.id = v_user AND NOT (COALESCE(u.raw_user_meta_data, '{}'::jsonb) ? 'onboarded_at');

  PERFORM public.fitness_goal_refresh(v_user, NULL, true);
  RETURN public.portal_fitness_profile();
END;
$$;

-- What a goal would give, without saving anything (onboarding's "Your plan" and
-- the goal editor). Profile values passed here are used instead of the saved
-- ones, so onboarding can preview before saving. Returns the calculator's
-- breakdown plus complete / missing and the projected date, or complete false
-- and what is missing.
CREATE OR REPLACE FUNCTION public.portal_goal_preview(
  p_goal_type text,
  p_target_weight_kg numeric DEFAULT NULL,
  p_weekly_rate_kg numeric DEFAULT NULL,
  p_sex text DEFAULT NULL,
  p_birth_date date DEFAULT NULL,
  p_height_cm numeric DEFAULT NULL,
  p_weight_kg numeric DEFAULT NULL,
  p_activity_level text DEFAULT NULL,
  p_pregnant_or_nursing boolean DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_profile public.fitness_profiles;
  v_t jsonb;
  -- As portal_goal_set: a target and a pace belong only to losing or gaining.
  v_target numeric := CASE WHEN p_goal_type IN ('lose_weight', 'gain_muscle') THEN round(p_target_weight_kg, 2) END;
  v_rate numeric := CASE WHEN p_goal_type IN ('lose_weight', 'gain_muscle') THEN round(p_weekly_rate_kg, 2) END;
BEGIN
  PERFORM public.fitness_check_goal(p_goal_type, p_target_weight_kg, p_weekly_rate_kg);
  PERFORM public.fitness_check_profile(p_sex, p_birth_date, p_height_cm, p_weight_kg, p_activity_level,
                                       NULL, NULL, NULL, NULL, NULL, NULL);
  SELECT * INTO v_profile FROM public.fitness_profiles AS p WHERE p.user_id = v_user;
  v_profile.sex := COALESCE(p_sex, v_profile.sex);
  v_profile.birth_date := COALESCE(p_birth_date, v_profile.birth_date);
  v_profile.height_cm := COALESCE(p_height_cm, v_profile.height_cm);
  v_profile.weight_kg := COALESCE(p_weight_kg, v_profile.weight_kg);
  v_profile.activity_level := COALESCE(p_activity_level, v_profile.activity_level);
  v_profile.pregnant_or_nursing := COALESCE(v_profile.sex = 'female', false)
    AND COALESCE(p_pregnant_or_nursing, v_profile.pregnant_or_nursing, false);

  v_t := public.fitness_profile_targets(v_profile, p_goal_type, v_rate, v_target);
  IF v_t IS NULL THEN
    RETURN jsonb_build_object('complete', false, 'missing', public.fitness_profile_missing(v_profile), 'goal_type', p_goal_type);
  END IF;
  RETURN v_t || jsonb_build_object(
    'complete', true,
    'missing', '[]'::jsonb,
    'goal_type', p_goal_type,
    'target_weight_kg', v_target,
    'projected_date', CASE WHEN v_t ->> 'weeks_to_target' IS NOT NULL
                           THEN current_date + 7 * (v_t ->> 'weeks_to_target')::integer END
  );
END;
$$;

-- Sets the goal. 'auto' works the targets out from the profile (which must be
-- complete) and refuses a goal the calculator does not allow; 'manual' keeps
-- the person's own calorie / macro numbers. A new goal type or target weight
-- starts the goal again from today's weight; a new pace or new numbers keep
-- its start. Water and steps targets are optional either way (an 'auto' water
-- target is 35 ml per kg unless one is given). Returns portal_fitness_profile().
CREATE OR REPLACE FUNCTION public.portal_goal_set(
  p_goal_type text,
  p_target_weight_kg numeric DEFAULT NULL,
  p_weekly_rate_kg numeric DEFAULT NULL,
  p_mode text DEFAULT 'auto',
  p_calorie_target integer DEFAULT NULL,
  p_protein_target_g integer DEFAULT NULL,
  p_carbs_target_g integer DEFAULT NULL,
  p_fat_target_g integer DEFAULT NULL,
  p_water_target_ml integer DEFAULT NULL,
  p_steps_target integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_profile public.fitness_profiles;
  v_old public.fitness_goals;
  v_goal public.fitness_goals;
  v_t jsonb;
  v_target numeric := CASE WHEN p_goal_type IN ('lose_weight', 'gain_muscle') THEN round(p_target_weight_kg, 2) END;
  v_rate numeric := CASE WHEN p_goal_type IN ('lose_weight', 'gain_muscle') THEN round(p_weekly_rate_kg, 2) END;
BEGIN
  PERFORM public.fitness_check_goal(p_goal_type, p_target_weight_kg, p_weekly_rate_kg);
  IF p_mode IS NULL OR p_mode NOT IN ('auto', 'manual') THEN
    RAISE EXCEPTION 'Targets are auto or manual' USING ERRCODE = '22023';
  END IF;
  IF p_calorie_target IS NOT NULL AND (p_calorie_target < 800 OR p_calorie_target > 6000) THEN
    RAISE EXCEPTION 'A daily target is 800 to 6000 calories' USING ERRCODE = '22023';
  END IF;
  IF (p_protein_target_g IS NOT NULL AND (p_protein_target_g < 0 OR p_protein_target_g > 500))
     OR (p_fat_target_g IS NOT NULL AND (p_fat_target_g < 0 OR p_fat_target_g > 500))
     OR (p_carbs_target_g IS NOT NULL AND (p_carbs_target_g < 0 OR p_carbs_target_g > 1500)) THEN
    RAISE EXCEPTION 'Protein and fat targets are 0 to 500 g, carbs 0 to 1500 g' USING ERRCODE = '22023';
  END IF;
  IF p_water_target_ml IS NOT NULL AND (p_water_target_ml < 500 OR p_water_target_ml > 8000) THEN
    RAISE EXCEPTION 'A water target is 500 to 8000 ml' USING ERRCODE = '22023';
  END IF;
  IF p_steps_target IS NOT NULL AND (p_steps_target < 1000 OR p_steps_target > 50000) THEN
    RAISE EXCEPTION 'A steps target is 1000 to 50000' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_profile FROM public.fitness_profiles AS p WHERE p.user_id = v_user;
  SELECT * INTO v_old FROM public.fitness_goals AS g WHERE g.user_id = v_user;

  v_goal := v_old;
  v_goal.user_id := v_user;
  v_goal.goal_type := p_goal_type;
  v_goal.target_weight_kg := v_target;
  v_goal.targets_mode := p_mode;
  v_goal.steps_target := p_steps_target;

  IF p_mode = 'auto' THEN
    v_t := public.fitness_profile_targets(v_profile, p_goal_type, v_rate, v_target);
    IF v_t IS NULL THEN
      RAISE EXCEPTION 'Add your sex, birth date, height, weight and activity level first, or set your own targets'
        USING ERRCODE = '22023';
    END IF;
    IF NOT (v_t ->> 'allowed')::boolean THEN
      RAISE EXCEPTION '%', public.fitness_goal_refusal(v_t ->> 'reason') USING ERRCODE = '22023';
    END IF;
    v_goal.calorie_target := (v_t ->> 'calories')::smallint;
    v_goal.protein_target_g := (v_t ->> 'protein_g')::smallint;
    v_goal.carbs_target_g := (v_t ->> 'carbs_g')::smallint;
    v_goal.fat_target_g := (v_t ->> 'fat_g')::smallint;
    v_goal.water_target_ml := COALESCE(p_water_target_ml, (v_t ->> 'water_ml')::integer)::smallint;
    -- The pace asked for (NULL: the default). The calculator applies the safe
    -- limits every time it runs, and its weekly_rate_kg is what the targets
    -- deliver today. Storing the capped or maintenance-only figure would lose
    -- the person's choice: a 17-year-old's 0 would keep them at maintenance
    -- after they turn 18, and 0 is not a pace portal_goal_set accepts back.
    v_goal.weekly_rate_kg := v_rate;
    v_goal.targets_weight_kg := v_profile.weight_kg;
  ELSE
    -- The calculator still refuses an unsafe choice when it can judge it.
    v_t := public.fitness_profile_targets(v_profile, p_goal_type, v_rate, v_target);
    IF v_t IS NOT NULL AND NOT (v_t ->> 'allowed')::boolean THEN
      RAISE EXCEPTION '%', public.fitness_goal_refusal(v_t ->> 'reason') USING ERRCODE = '22023';
    END IF;
    v_goal.calorie_target := p_calorie_target;
    v_goal.protein_target_g := p_protein_target_g;
    v_goal.carbs_target_g := p_carbs_target_g;
    v_goal.fat_target_g := p_fat_target_g;
    v_goal.water_target_ml := p_water_target_ml;
    v_goal.weekly_rate_kg := v_rate;
    v_goal.targets_weight_kg := NULL;
  END IF;

  IF v_old.user_id IS NULL OR v_old.started_on IS NULL
     OR v_old.goal_type IS DISTINCT FROM p_goal_type OR v_old.target_weight_kg IS DISTINCT FROM v_target THEN
    v_goal.started_on := current_date;
    v_goal.start_weight_kg := v_profile.weight_kg;
  END IF;

  PERFORM public.fitness_rate_limit(v_user::text);
  PERFORM public.fitness_goal_write(v_user, v_goal, 'changed');
  RETURN public.portal_fitness_profile();
END;
$$;

-- The goal's versions, newest first (up to 100).
CREATE OR REPLACE FUNCTION public.portal_goal_history()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'goal_type', h.goal_type, 'target_weight_kg', h.target_weight_kg, 'weekly_rate_kg', h.weekly_rate_kg,
      'start_weight_kg', h.start_weight_kg, 'targets_mode', h.targets_mode, 'calorie_target', h.calorie_target,
      'protein_target_g', h.protein_target_g, 'carbs_target_g', h.carbs_target_g, 'fat_target_g', h.fat_target_g,
      'water_target_ml', h.water_target_ml, 'steps_target', h.steps_target, 'started_on', h.started_on,
      'ended_on', h.ended_on, 'end_reason', h.end_reason, 'set_at', h.created_at
    ) ORDER BY h.created_at DESC)
    FROM (
      SELECT * FROM public.fitness_goal_history AS x WHERE x.user_id = v_user
      ORDER BY x.created_at DESC LIMIT 100
    ) AS h
  ), '[]'::jsonb);
END;
$$;

-- Typing a calorie / protein target by hand (the original goal screen) still
-- works: it makes the targets 'manual' and keeps the rest of the goal.
CREATE OR REPLACE FUNCTION public.portal_fitness_goal_set(p_calorie_target integer, p_protein_target_g integer DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_goal public.fitness_goals;
BEGIN
  IF p_calorie_target IS NOT NULL AND (p_calorie_target < 800 OR p_calorie_target > 6000) THEN
    RAISE EXCEPTION 'A daily target is 800 to 6000 calories' USING ERRCODE = '22023';
  END IF;
  IF p_protein_target_g IS NOT NULL AND (p_protein_target_g < 0 OR p_protein_target_g > 500) THEN
    RAISE EXCEPTION 'A protein target is 0 to 500 g' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);
  SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_user;
  v_goal.user_id := v_user;
  v_goal.calorie_target := p_calorie_target;
  v_goal.protein_target_g := p_protein_target_g;
  v_goal.targets_mode := 'manual';
  v_goal.targets_weight_kg := NULL;
  PERFORM public.fitness_goal_write(v_user, v_goal, 'changed');
END;
$$;

-- One day: as before, plus every target and the goal type.
CREATE OR REPLACE FUNCTION public.portal_fitness_day(p_day date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_goal public.fitness_goals;
BEGIN
  PERFORM public.fitness_check_day(p_day);
  SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_user;
  RETURN jsonb_build_object(
    'day', p_day,
    'calorie_target', v_goal.calorie_target,
    'protein_target_g', v_goal.protein_target_g,
    'carbs_target_g', v_goal.carbs_target_g,
    'fat_target_g', v_goal.fat_target_g,
    'water_target_ml', v_goal.water_target_ml,
    'goal_type', v_goal.goal_type,
    'food', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id, 'meal', f.meal, 'name', f.name, 'calories', f.calories,
        'protein_g', f.protein_g, 'carbs_g', f.carbs_g, 'fat_g', f.fat_g,
        'ingredients', f.ingredients
      ) ORDER BY f.created_at, f.id)
      FROM public.fitness_food AS f WHERE f.user_id = v_user AND f.eaten_on = p_day
    ), '[]'::jsonb),
    'workouts', COALESCE((
      SELECT jsonb_agg(x.j ORDER BY x.created_at, x.id)
      FROM (
        SELECT public.fitness_workout_json(w, '', true) AS j, w.created_at, w.id
        FROM public.fitness_workouts AS w WHERE w.user_id = v_user AND w.performed_on = p_day
        UNION ALL
        SELECT public.fitness_workout_json(w, t.name, false), w.created_at, w.id
        FROM public.fitness_workouts AS w
        JOIN public.members AS m ON m.id = w.member_id AND m.user_id = v_user
        JOIN public.tenants AS t ON t.id = w.tenant_id
        WHERE w.performed_on = p_day
      ) AS x
    ), '[]'::jsonb),
    'shared_member_ids', COALESCE((
      SELECT jsonb_agg(s.member_id ORDER BY s.created_at)
      FROM public.fitness_shares AS s
      JOIN public.members AS m ON m.id = s.member_id AND m.user_id = s.user_id
      WHERE s.user_id = v_user
    ), '[]'::jsonb)
  );
END;
$$;

-- Totals per day for up to 93 days, now with every target.
CREATE OR REPLACE FUNCTION public.portal_fitness_range(p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_goal public.fitness_goals;
BEGIN
  PERFORM public.fitness_check_range(p_from, p_to);
  SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_user;
  RETURN jsonb_build_object(
    'calorie_target', v_goal.calorie_target,
    'protein_target_g', v_goal.protein_target_g,
    'carbs_target_g', v_goal.carbs_target_g,
    'fat_target_g', v_goal.fat_target_g,
    'days', public.fitness_days(
      v_user,
      ARRAY(SELECT m.id FROM public.members AS m WHERE m.user_id = v_user),
      p_from, p_to, true)
  );
END;
$$;

-- Weekly averages for trend screens: Monday-to-Sunday weeks from p_from's week
-- to p_to's, at most 53. Food figures are averages over the days with food
-- logged (an empty day is not a day of eating nothing); workouts, sets and
-- burned are the week's totals, own and coached.
CREATE OR REPLACE FUNCTION public.portal_fitness_weeks(p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_from date := date_trunc('week', p_from)::date;
  v_to date := date_trunc('week', p_to)::date + 6;
  v_goal public.fitness_goals;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR (v_to - v_from + 1) / 7 > 53 THEN
    RAISE EXCEPTION 'Ask for at most 53 weeks at a time' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_user;
  RETURN jsonb_build_object(
    'calorie_target', v_goal.calorie_target,
    'protein_target_g', v_goal.protein_target_g,
    'carbs_target_g', v_goal.carbs_target_g,
    'fat_target_g', v_goal.fat_target_g,
    'weeks', (
      WITH weeks AS (
        SELECT w::date AS week FROM generate_series(v_from, v_to, interval '7 days') AS w
      ),
      food_days AS (
        SELECT date_trunc('week', f.eaten_on)::date AS week, f.eaten_on,
               sum(f.calories) AS calories, sum(f.protein_g) AS protein_g,
               sum(f.carbs_g) AS carbs_g, sum(f.fat_g) AS fat_g
        FROM public.fitness_food AS f
        WHERE f.user_id = v_user AND f.eaten_on BETWEEN v_from AND v_to
        GROUP BY f.eaten_on
      ),
      food AS (
        SELECT fd.week, count(*)::integer AS days, round(avg(fd.calories))::integer AS calories,
               round(avg(COALESCE(fd.protein_g, 0)), 1) AS protein_g, round(avg(COALESCE(fd.carbs_g, 0)), 1) AS carbs_g,
               round(avg(COALESCE(fd.fat_g, 0)), 1) AS fat_g
        FROM food_days AS fd GROUP BY fd.week
      ),
      work AS (
        SELECT date_trunc('week', w.performed_on)::date AS week, count(*)::integer AS workouts,
               COALESCE(sum(w.calories_burned), 0)::integer AS burned, COALESCE(sum(sc.n), 0)::integer AS sets
        FROM public.fitness_workouts AS w
        LEFT JOIN LATERAL (SELECT count(*) AS n FROM public.fitness_sets AS s WHERE s.workout_id = w.id) AS sc ON true
        WHERE w.performed_on BETWEEN v_from AND v_to
          AND (w.user_id = v_user OR w.member_id IN (SELECT m.id FROM public.members AS m WHERE m.user_id = v_user))
        GROUP BY 1
      )
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'week', wk.week,
        'food_days', COALESCE(food.days, 0),
        'avg_calories', food.calories,
        'avg_protein_g', food.protein_g,
        'avg_carbs_g', food.carbs_g,
        'avg_fat_g', food.fat_g,
        'workouts', COALESCE(work.workouts, 0),
        'sets', COALESCE(work.sets, 0),
        'burned', COALESCE(work.burned, 0)
      ) ORDER BY wk.week), '[]'::jsonb)
      FROM weeks AS wk
      LEFT JOIN food ON food.week = wk.week
      LEFT JOIN work ON work.week = wk.week
    )
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. The trainer's view of a shared log gains the carbs and fat targets
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.member_fitness(p_member_id uuid, p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
  v_tenant_name text;
  v_shared boolean;
  v_goal public.fitness_goals;
BEGIN
  PERFORM public.fitness_check_range(p_from, p_to);
  SELECT t.name INTO v_tenant_name FROM public.tenants AS t WHERE t.id = v_member.tenant_id;
  v_shared := v_member.user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.fitness_shares AS s WHERE s.member_id = v_member.id AND s.user_id = v_member.user_id
  );
  IF v_shared THEN
    SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_member.user_id;
  END IF;

  RETURN jsonb_build_object(
    'member_id', v_member.id,
    'linked', v_member.user_id IS NOT NULL,
    'shared', v_shared,
    'calorie_target', v_goal.calorie_target,
    'protein_target_g', v_goal.protein_target_g,
    'carbs_target_g', v_goal.carbs_target_g,
    'fat_target_g', v_goal.fat_target_g,
    'days', public.fitness_days(v_member.user_id, ARRAY[v_member.id], p_from, p_to, v_shared),
    'workouts', COALESCE((
      SELECT jsonb_agg(x.j ORDER BY x.performed_on DESC, x.created_at DESC)
      FROM (
        SELECT public.fitness_workout_json(w, v_tenant_name, true) AS j, w.performed_on, w.created_at
        FROM public.fitness_workouts AS w
        WHERE w.member_id = v_member.id AND w.tenant_id = v_member.tenant_id AND w.performed_on BETWEEN p_from AND p_to
        UNION ALL
        SELECT public.fitness_workout_json(w, '', false), w.performed_on, w.created_at
        FROM public.fitness_workouts AS w
        WHERE v_shared AND w.user_id = v_member.user_id AND w.performed_on BETWEEN p_from AND p_to
      ) AS x
    ), '[]'::jsonb),
    'food', CASE WHEN v_shared THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id, 'day', f.eaten_on, 'meal', f.meal, 'name', f.name, 'calories', f.calories,
        'protein_g', f.protein_g, 'carbs_g', f.carbs_g, 'fat_g', f.fat_g
      ) ORDER BY f.eaten_on DESC, f.created_at)
      FROM public.fitness_food AS f
      WHERE f.user_id = v_member.user_id AND f.eaten_on BETWEEN p_from AND p_to
    ), '[]'::jsonb) ELSE '[]'::jsonb END,
    'recent_exercises', COALESCE((
      SELECT jsonb_agg(x.exercise ORDER BY x.last_used DESC)
      FROM (
        SELECT * FROM (
          SELECT DISTINCT ON (lower(s.exercise)) s.exercise, w.performed_on AS last_used
          FROM public.fitness_sets AS s
          JOIN public.fitness_workouts AS w ON w.id = s.workout_id
          WHERE w.tenant_id = v_member.tenant_id
          ORDER BY lower(s.exercise), w.performed_on DESC, w.created_at DESC
        ) AS e
        ORDER BY e.last_used DESC
        LIMIT 40
      ) AS x
    ), '[]'::jsonb)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.fitness_targets(text, integer, numeric, numeric, text, text, numeric, boolean, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_age(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_check_profile(text, date, numeric, numeric, text, text, integer, integer, text[], text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_check_goal(text, numeric, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_goal_refusal(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_profile_targets(public.fitness_profiles, text, numeric, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_profile_missing(public.fitness_profiles) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_goal_write(uuid, public.fitness_goals, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_goal_refresh(uuid, numeric, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_goal_json(public.fitness_goals) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_days(uuid, uuid[], date, date, boolean) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.portal_fitness_profile() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_fitness_profile_save(text, date, numeric, numeric, text, text, integer, integer, text[], text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_goal_preview(text, numeric, numeric, text, date, numeric, numeric, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_goal_set(text, numeric, numeric, text, integer, integer, integer, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_goal_history() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_fitness_goal_set(integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_fitness_day(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_fitness_range(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_fitness_weeks(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_fitness(uuid, date, date) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.portal_fitness_profile() TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_fitness_profile_save(text, date, numeric, numeric, text, text, integer, integer, text[], text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_goal_preview(text, numeric, numeric, text, date, numeric, numeric, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_goal_set(text, numeric, numeric, text, integer, integer, integer, integer, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_goal_history() TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_fitness_goal_set(integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_fitness_day(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_fitness_range(date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_fitness_weeks(date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_fitness(uuid, date, date) TO authenticated;

COMMIT;
