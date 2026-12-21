-- Body tracking and goal progress: weight trend, measurements, water and the
-- weekly check-in.
--
-- 20261229090000_fitness_profile_and_goals.sql gave a customer a goal (lose
-- weight, gain muscle, ...) with a target weight and pace, but nothing recorded
-- the body, so no goal could be followed. This adds:
--
--   * fitness_weights: one weigh-in a day. portal_weight_log / _delete /
--     _trend. The trend is an exponentially smoothed average (alpha 0.1, with
--     missing days filled in on a straight line between weigh-ins), as in
--     MacroFactor, Happy Scale and Libra: one salty dinner does not move it.
--     From it: the weekly rate over 14 and 28 days, the change since the goal
--     started, how far along the target is and a projected date.
--   * fitness_measurements: waist, hips, chest, neck, arm, thigh and a body-fat
--     reading per day, with a US Navy body-fat estimate worked out from the
--     neck, waist (and hips for women) and the profile's height.
--   * fitness_water: millilitres a day (portal_water_add), against a target of
--     35 ml per kg unless the person chose one.
--   * A 'goal' block in portal_progress, portal_week_summary (the week in
--     numbers) and the weekly check-in: an expenditure estimate from what was
--     eaten and how the trend moved (MacroFactor-style), a suggested calorie
--     target for the planned pace, and portal_week_checkin_decide to accept or
--     decline it (fitness_checkin_weeks).
--
-- Rules kept:
--   * Weigh-ins, measurements and water are personal entries: a new one meets
--     the tracking gate (fitness_tracking_gate), so the app, Log by chat and
--     the AI connector meet it alike. Reading, correcting an existing day and
--     deleting stay free (the writers update an existing row before they ever
--     insert, so a correction never reaches the gate). The check-in decision is
--     set-up, like the goal, and is not gated.
--   * Nothing here earns XP, a badge or a streak. Calorie adherence and weight
--     change are shown, never rewarded: fitness_xp_facts does not read these
--     tables.
--   * Every table is closed (RLS on, no policies, no grants); the person reaches
--     their own rows only through portal_* on auth.uid(). Staff see weights and
--     measurements only through member_fitness while the log is shared.
--   * Estimates are labelled as estimates; the apps show the not-medical-advice
--     disclaimer with them (DEPLOYMENT.md has the wording).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

-- The same 30-300 kg as the profile and the goal, so a weigh-in can always
-- become the profile's weight.
CREATE TABLE IF NOT EXISTS public.fitness_weights (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day date NOT NULL,
  weight_kg numeric(5, 2) NOT NULL CHECK (weight_kg BETWEEN 30 AND 300),
  body_fat_pct numeric(4, 1) CHECK (body_fat_pct BETWEEN 3 AND 70),
  -- 'health' is kept for a later Apple Health import; the apps write 'manual'.
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'health')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS public.fitness_measurements (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day date NOT NULL,
  waist_cm numeric(4, 1) CHECK (waist_cm BETWEEN 40 AND 250),
  hips_cm numeric(4, 1) CHECK (hips_cm BETWEEN 50 AND 250),
  chest_cm numeric(4, 1) CHECK (chest_cm BETWEEN 50 AND 250),
  neck_cm numeric(4, 1) CHECK (neck_cm BETWEEN 20 AND 80),
  arm_cm numeric(4, 1) CHECK (arm_cm BETWEEN 15 AND 80),
  thigh_cm numeric(4, 1) CHECK (thigh_cm BETWEEN 25 AND 120),
  body_fat_pct numeric(4, 1) CHECK (body_fat_pct BETWEEN 3 AND 70),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day),
  CHECK (num_nonnulls(waist_cm, hips_cm, chest_cm, neck_cm, arm_cm, thigh_cm, body_fat_pct) > 0)
);

CREATE TABLE IF NOT EXISTS public.fitness_water (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day date NOT NULL,
  ml integer NOT NULL CHECK (ml BETWEEN 0 AND 10000),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);

-- One answer per finished week: what was estimated and suggested, and whether
-- the person took it. Written only by portal_week_checkin_decide.
CREATE TABLE IF NOT EXISTS public.fitness_checkin_weeks (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  week_start date NOT NULL CHECK (extract(isodow FROM week_start) = 1),
  estimated_tdee smallint NOT NULL,
  suggested_calories smallint NOT NULL,
  previous_calories smallint,
  accepted boolean NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, week_start)
);

ALTER TABLE public.fitness_weights ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fitness_measurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fitness_water ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fitness_checkin_weeks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.fitness_weights, public.fitness_measurements, public.fitness_water,
  public.fitness_checkin_weeks FROM PUBLIC, anon, authenticated;

-- New personal entries need the tracking unlock (the check-in answer does not).
DROP TRIGGER IF EXISTS fitness_weights_tracking_gate ON public.fitness_weights;
CREATE TRIGGER fitness_weights_tracking_gate
  BEFORE INSERT ON public.fitness_weights
  FOR EACH ROW EXECUTE FUNCTION public.fitness_tracking_gate();
DROP TRIGGER IF EXISTS fitness_measurements_tracking_gate ON public.fitness_measurements;
CREATE TRIGGER fitness_measurements_tracking_gate
  BEFORE INSERT ON public.fitness_measurements
  FOR EACH ROW EXECUTE FUNCTION public.fitness_tracking_gate();
DROP TRIGGER IF EXISTS fitness_water_tracking_gate ON public.fitness_water;
CREATE TRIGGER fitness_water_tracking_gate
  BEFORE INSERT ON public.fitness_water
  FOR EACH ROW EXECUTE FUNCTION public.fitness_tracking_gate();

-- A goal version can now end because the person took a check-in suggestion.
ALTER TABLE public.fitness_goal_history DROP CONSTRAINT IF EXISTS fitness_goal_history_end_reason_check;
ALTER TABLE public.fitness_goal_history ADD CONSTRAINT fitness_goal_history_end_reason_check
  CHECK (end_reason IN ('changed', 'recomputed', 'checkin'));

-- ---------------------------------------------------------------------------
-- 2. Weight trend (internal)
-- ---------------------------------------------------------------------------

-- Every day from the first weigh-in to the last, with the weigh-in (NULL on a
-- day without one) and the smoothed trend. A day without a weigh-in counts as
-- the straight line between its neighbours, so a gap neither freezes the trend
-- nor lets one weigh-in after a gap jump it. One pass, a few ms for years.
CREATE OR REPLACE FUNCTION public.fitness_weight_days(p_user uuid)
RETURNS TABLE (day date, weight_kg numeric, body_fat_pct numeric, trend_kg numeric)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r record;
  v_prev_day date;
  v_prev_w numeric;
  v_trend numeric;
  v_gap integer;
  i integer;
BEGIN
  FOR r IN SELECT w.day, w.weight_kg, w.body_fat_pct FROM public.fitness_weights AS w
           WHERE w.user_id = p_user ORDER BY w.day LOOP
    IF v_prev_day IS NULL THEN
      v_trend := r.weight_kg;
    ELSE
      v_gap := r.day - v_prev_day;
      FOR i IN 1 .. v_gap - 1 LOOP
        v_trend := v_trend + 0.1 * (v_prev_w + (r.weight_kg - v_prev_w) * i / v_gap - v_trend);
        day := v_prev_day + i; weight_kg := NULL; body_fat_pct := NULL; trend_kg := round(v_trend, 2);
        RETURN NEXT;
      END LOOP;
      v_trend := v_trend + 0.1 * (r.weight_kg - v_trend);
    END IF;
    day := r.day; weight_kg := r.weight_kg; body_fat_pct := r.body_fat_pct; trend_kg := round(v_trend, 2);
    RETURN NEXT;
    v_prev_day := r.day;
    v_prev_w := r.weight_kg;
  END LOOP;
END;
$$;

-- The latest weigh-in, the trend at it and the weekly rate (kg a week,
-- negative when losing) over the 14 and 28 days before it.
CREATE OR REPLACE FUNCTION public.fitness_weight_status(p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_days date[];
  v_trends numeric[];
  v_n integer;
  v_last public.fitness_weights;
  v_r14 numeric;
  v_r28 numeric;
BEGIN
  SELECT array_agg(d.day ORDER BY d.day), array_agg(d.trend_kg ORDER BY d.day)
  INTO v_days, v_trends
  FROM public.fitness_weight_days(p_user) AS d;
  v_n := COALESCE(cardinality(v_days), 0);
  IF v_n = 0 THEN
    RETURN jsonb_build_object('latest', NULL, 'trend_kg', NULL, 'rate_14d_kg', NULL, 'rate_28d_kg', NULL, 'weigh_ins', 0);
  END IF;
  SELECT * INTO v_last FROM public.fitness_weights AS w WHERE w.user_id = p_user ORDER BY w.day DESC LIMIT 1;
  -- The days are consecutive, so the trend 14 days back is 14 places back.
  IF v_n > 14 THEN v_r14 := round((v_trends[v_n] - v_trends[v_n - 14]) / 2, 2); END IF;
  IF v_n > 28 THEN v_r28 := round((v_trends[v_n] - v_trends[v_n - 28]) / 4, 2); END IF;
  RETURN jsonb_build_object(
    'latest', jsonb_build_object('day', v_last.day, 'weight_kg', v_last.weight_kg, 'body_fat_pct', v_last.body_fat_pct),
    'trend_kg', v_trends[v_n],
    'rate_14d_kg', v_r14,
    'rate_28d_kg', v_r28,
    'weigh_ins', (SELECT count(*) FROM public.fitness_weights AS w WHERE w.user_id = p_user)
  );
END;
$$;

-- A weigh-in moves the profile's weight to the trend (what targets are worked
-- out from, and where a new goal starts) and lets 'auto' targets follow it once
-- it has moved more than 1 kg (fitness_goal_refresh). The profile's updated_at
-- stays the last time the person edited it.
CREATE OR REPLACE FUNCTION public.fitness_weight_sync(p_user uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_trend numeric;
BEGIN
  SELECT d.trend_kg INTO v_trend FROM public.fitness_weight_days(p_user) AS d ORDER BY d.day DESC LIMIT 1;
  IF v_trend IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.fitness_profiles AS p SET weight_kg = round(v_trend, 2)
  WHERE p.user_id = p_user AND p.weight_kg IS DISTINCT FROM round(v_trend, 2);
  PERFORM public.fitness_goal_refresh(p_user, NULL, false);
END;
$$;

-- How the goal is going, for portal_progress, the weight screens and the week
-- summary. NULL without a goal type. Weights in kg, rates in kg a week
-- (negative when losing):
--   current_kg (the trend, or the profile's weight before any weigh-in;
--   current_source 'trend' / 'profile'), start_weight_kg, target_weight_kg,
--   change_kg, remaining_kg, percent (0-100 of the way from start to target),
--   planned_rate_kg (what today's targets deliver), actual_rate_kg (28 days,
--   else 14), projected_date (NULL when not moving towards the target), and
--   status: reached, on_track, ahead, behind, moving_away, steady, drifting or
--   not_enough_data (NULL for goals that are not about weight).
-- It describes; nothing here is a reward.
CREATE OR REPLACE FUNCTION public.fitness_goal_progress(p_user uuid, p_today date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_goal public.fitness_goals;
  v_profile public.fitness_profiles;
  v_w jsonb := public.fitness_weight_status(p_user);
  v_t jsonb;
  v_current numeric;
  v_source text;
  v_actual numeric;
  v_planned numeric;
  v_remaining numeric;
  v_percent numeric;
  v_projected date;
  v_status text;
  v_weeks numeric;
BEGIN
  SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = p_user;
  IF v_goal.goal_type IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_profile FROM public.fitness_profiles AS p WHERE p.user_id = p_user;

  v_current := (v_w ->> 'trend_kg')::numeric;
  v_source := CASE WHEN v_current IS NOT NULL THEN 'trend' END;
  IF v_current IS NULL AND v_profile.weight_kg IS NOT NULL THEN
    v_current := v_profile.weight_kg; v_source := 'profile';
  END IF;
  v_actual := COALESCE((v_w ->> 'rate_28d_kg')::numeric, (v_w ->> 'rate_14d_kg')::numeric);

  IF v_goal.goal_type IN ('lose_weight', 'gain_muscle') THEN
    v_t := public.fitness_profile_targets(v_profile, v_goal.goal_type, v_goal.weekly_rate_kg, v_goal.target_weight_kg);
    v_planned := COALESCE((v_t ->> 'weekly_rate_kg')::numeric, v_goal.weekly_rate_kg,
                          CASE WHEN v_goal.goal_type = 'lose_weight' THEN 0.5 END);
    IF v_goal.goal_type = 'lose_weight' THEN v_planned := -v_planned; END IF;
  ELSIF v_goal.goal_type IN ('maintain', 'recomp') THEN
    v_planned := 0;
  END IF;

  IF v_goal.target_weight_kg IS NOT NULL AND v_current IS NOT NULL THEN
    v_remaining := v_goal.target_weight_kg - v_current;
    IF v_goal.start_weight_kg IS NOT NULL AND v_goal.start_weight_kg <> v_goal.target_weight_kg THEN
      v_percent := least(100, greatest(0, round(100 * (v_goal.start_weight_kg - v_current)
                                                / (v_goal.start_weight_kg - v_goal.target_weight_kg))));
    END IF;
    IF v_actual IS NOT NULL AND abs(v_actual) >= 0.05 AND sign(v_actual) = sign(v_remaining) THEN
      v_weeks := abs(v_remaining) / abs(v_actual);
      IF v_weeks <= 260 THEN
        v_projected := p_today + ceil(v_weeks * 7)::integer;
      END IF;
    END IF;
  END IF;

  IF v_goal.goal_type IN ('lose_weight', 'gain_muscle') THEN
    IF v_remaining IS NOT NULL AND ((v_goal.goal_type = 'lose_weight' AND v_remaining >= 0)
                                    OR (v_goal.goal_type = 'gain_muscle' AND v_remaining <= 0)) THEN
      v_status := 'reached';
    ELSIF v_actual IS NULL THEN
      v_status := 'not_enough_data';
    ELSIF (v_goal.goal_type = 'lose_weight' AND v_actual >= 0.05) OR (v_goal.goal_type = 'gain_muscle' AND v_actual <= -0.05) THEN
      v_status := 'moving_away';
    ELSIF v_planned IS NULL OR v_planned = 0 THEN
      -- Maintenance only (under 18, pregnant or nursing): no pace to keep.
      v_status := CASE WHEN abs(v_actual) <= 0.25 THEN 'steady' ELSE 'drifting' END;
    ELSIF abs(v_actual) > 1.25 * abs(v_planned) THEN
      v_status := 'ahead';
    ELSIF abs(v_actual) >= 0.75 * abs(v_planned) THEN
      v_status := 'on_track';
    ELSE
      v_status := 'behind';
    END IF;
  ELSIF v_goal.goal_type IN ('maintain', 'recomp') THEN
    v_status := CASE WHEN v_actual IS NULL THEN 'not_enough_data'
                     WHEN abs(v_actual) <= 0.25 THEN 'steady' ELSE 'drifting' END;
  END IF;

  RETURN jsonb_build_object(
    'goal_type', v_goal.goal_type,
    'started_on', v_goal.started_on,
    'start_weight_kg', v_goal.start_weight_kg,
    'current_kg', v_current,
    'current_source', v_source,
    'target_weight_kg', v_goal.target_weight_kg,
    'change_kg', CASE WHEN v_goal.start_weight_kg IS NOT NULL AND v_current IS NOT NULL
                      THEN v_current - v_goal.start_weight_kg END,
    'remaining_kg', v_remaining,
    'percent', v_percent::integer,
    'planned_rate_kg', v_planned,
    'actual_rate_kg', v_actual,
    'projected_date', v_projected,
    'status', v_status,
    'latest_weigh_in', v_w -> 'latest'
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Measurements, water and the expenditure estimate (internal)
-- ---------------------------------------------------------------------------

-- US Navy body-fat estimate (Hodgdon and Beckett), in %. Men: neck and waist;
-- women: neck, waist and hips; both need the height. NULL when something is
-- missing or the result is outside 2-75%.
CREATE OR REPLACE FUNCTION public.fitness_navy_body_fat(
  p_sex text, p_height_cm numeric, p_waist_cm numeric, p_neck_cm numeric, p_hips_cm numeric
)
RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v numeric;
BEGIN
  IF p_height_cm IS NULL OR p_waist_cm IS NULL OR p_neck_cm IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_sex = 'male' AND p_waist_cm > p_neck_cm THEN
    v := 495 / (1.0324 - 0.19077 * log(p_waist_cm - p_neck_cm) + 0.15456 * log(p_height_cm)) - 450;
  ELSIF p_sex = 'female' AND p_hips_cm IS NOT NULL AND p_waist_cm + p_hips_cm > p_neck_cm THEN
    v := 495 / (1.29579 - 0.35004 * log(p_waist_cm + p_hips_cm - p_neck_cm) + 0.22100 * log(p_height_cm)) - 450;
  END IF;
  IF v IS NULL OR v < 2 OR v > 75 THEN
    RETURN NULL;
  END IF;
  RETURN round(v, 1);
END;
$$;

CREATE OR REPLACE FUNCTION public.fitness_measurement_json(p_row public.fitness_measurements, p_sex text, p_height_cm numeric)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'day', p_row.day,
    'waist_cm', p_row.waist_cm,
    'hips_cm', p_row.hips_cm,
    'chest_cm', p_row.chest_cm,
    'neck_cm', p_row.neck_cm,
    'arm_cm', p_row.arm_cm,
    'thigh_cm', p_row.thigh_cm,
    'body_fat_pct', p_row.body_fat_pct,
    'navy_body_fat_pct', public.fitness_navy_body_fat(p_sex, p_height_cm, p_row.waist_cm, p_row.neck_cm, p_row.hips_cm)
  );
$$;

-- The day's water target: the person's own, else 35 ml per kg of the profile's
-- weight (in 50 ml steps, 1-6 litres), else none.
CREATE OR REPLACE FUNCTION public.fitness_water_target(p_user uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT g.water_target_ml::integer FROM public.fitness_goals AS g WHERE g.user_id = p_user),
    (SELECT least(6000, greatest(1000, round(35 * p.weight_kg / 50) * 50))::integer
     FROM public.fitness_profiles AS p WHERE p.user_id = p_user AND p.weight_kg IS NOT NULL)
  );
$$;

-- What the person's body actually used a day, worked out from the log
-- (MacroFactor-style): over the 28 days to p_end (else 21), with food logged on
-- at least 70% of them and at least two weigh-ins a week, energy out = average
-- intake on logged days - trend change x 7,700 kcal per kg / days. An empty day
-- is not a day of eating nothing, so it is left out of the average rather than
-- counted as 0. Returns the estimate and what it came from, or
-- estimated_tdee NULL and a reason: not_enough_food_days, not_enough_weigh_ins
-- or implausible (outside 1,000-6,000 kcal, usually food left unlogged).
CREATE OR REPLACE FUNCTION public.fitness_expenditure(p_user uuid, p_end date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_window integer;
  v_from date;
  v_food_days integer;
  v_intake numeric;
  v_first date;
  v_last date;
  v_t0 numeric;
  v_t1 numeric;
  v_end date;
  v_weigh_ins integer;
  v_tdee numeric;
  v_reason text;
BEGIN
  SELECT min(d.day), max(d.day) INTO v_first, v_last FROM public.fitness_weight_days(p_user) AS d;
  FOREACH v_window IN ARRAY ARRAY[28, 21] LOOP
    v_from := p_end - v_window + 1;
    SELECT count(*), avg(x.kcal) INTO v_food_days, v_intake
    FROM (
      SELECT sum(f.calories) AS kcal FROM public.fitness_food AS f
      WHERE f.user_id = p_user AND f.eaten_on BETWEEN v_from AND p_end
      GROUP BY f.eaten_on
    ) AS x;
    IF v_food_days < ceil(0.7 * v_window) THEN
      v_reason := COALESCE(v_reason, 'not_enough_food_days');
      CONTINUE;
    END IF;
    -- The trend from the window's first day to its last weigh-in (at most 3
    -- days before its end).
    v_end := least(p_end, v_last);
    SELECT count(*) INTO v_weigh_ins FROM public.fitness_weights AS w
    WHERE w.user_id = p_user AND w.day BETWEEN v_from AND p_end;
    IF v_first IS NULL OR v_first > v_from OR v_end < p_end - 3 OR v_weigh_ins < 2 * v_window / 7 THEN
      v_reason := 'not_enough_weigh_ins';
      CONTINUE;
    END IF;
    SELECT d.trend_kg INTO v_t0 FROM public.fitness_weight_days(p_user) AS d WHERE d.day = v_from;
    SELECT d.trend_kg INTO v_t1 FROM public.fitness_weight_days(p_user) AS d WHERE d.day = v_end;
    v_tdee := v_intake - (v_t1 - v_t0) * 7700 / greatest(1, v_end - v_from);
    IF v_tdee < 1000 OR v_tdee > 6000 THEN
      v_reason := 'implausible';
      CONTINUE;
    END IF;
    RETURN jsonb_build_object(
      'estimated_tdee', (round(v_tdee / 10) * 10)::integer,
      'from', v_from,
      'to', p_end,
      'window_days', v_window,
      'food_days', v_food_days,
      'avg_intake', round(v_intake)::integer,
      'trend_change_kg', round(v_t1 - v_t0, 2),
      'weigh_ins', v_weigh_ins,
      'reason', NULL
    );
  END LOOP;
  RETURN jsonb_build_object('estimated_tdee', NULL, 'reason', v_reason);
END;
$$;

-- A day's calories for a goal from a measured expenditure, with the same safe
-- limits as fitness_targets: losing at the asked pace (0.5 kg by default, at
-- most 1 kg and 1% of body weight a week), a deficit of at most 25%, never
-- under 1,200 / 1,500 kcal (or the expenditure when lower); gaining 0.25-0.5%
-- of body weight a week, at most +500 kcal; recomposition -10%; otherwise the
-- expenditure. p_maintenance (under 18, pregnant or nursing, or a goal the
-- calculator no longer allows) keeps it at the expenditure.
CREATE OR REPLACE FUNCTION public.fitness_adaptive_calories(
  p_sex text, p_weight_kg numeric, p_tdee numeric, p_goal text, p_rate_kg numeric, p_maintenance boolean
)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_rate numeric;
  v_adjust numeric := 0;
  v_cal numeric;
BEGIN
  IF NOT COALESCE(p_maintenance, false) THEN
    IF p_goal = 'lose_weight' THEN
      v_rate := least(COALESCE(p_rate_kg, 0.5), 1.0, 0.01 * p_weight_kg);
      v_adjust := -least(v_rate * 1100, 0.25 * p_tdee);
    ELSIF p_goal = 'gain_muscle' THEN
      v_rate := least(greatest(COALESCE(p_rate_kg, 0.0025 * p_weight_kg), 0.0025 * p_weight_kg), 0.005 * p_weight_kg);
      v_adjust := least(v_rate * 1100, 500);
    ELSIF p_goal = 'recomp' THEN
      v_adjust := -0.10 * p_tdee;
    END IF;
  END IF;
  v_cal := p_tdee + v_adjust;
  IF v_adjust < 0 THEN
    v_cal := greatest(v_cal, least(CASE WHEN p_sex = 'male' THEN 1500 ELSE 1200 END, p_tdee));
  END IF;
  RETURN least(6000, greatest(800, round(v_cal / 10) * 10))::integer;
END;
$$;

-- The check-in for a finished week (Monday p_week_start): the answer given, or
-- what would be suggested now. available false with a reason when there is
-- nothing to suggest (no_goal, profile_incomplete, or the estimate's reason).
CREATE OR REPLACE FUNCTION public.fitness_week_checkin(p_user uuid, p_week_start date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_done public.fitness_checkin_weeks;
  v_goal public.fitness_goals;
  v_profile public.fitness_profiles;
  v_t jsonb;
  v_e jsonb;
  v_cal integer;
  v_protein integer;
  v_fat integer;
  v_basis numeric;
BEGIN
  SELECT * INTO v_done FROM public.fitness_checkin_weeks AS c WHERE c.user_id = p_user AND c.week_start = p_week_start;
  IF v_done.user_id IS NOT NULL THEN
    RETURN jsonb_build_object(
      'week_start', p_week_start, 'available', true, 'decided', true, 'accepted', v_done.accepted,
      'decided_at', v_done.decided_at, 'estimated_tdee', v_done.estimated_tdee,
      'suggested_calories', v_done.suggested_calories, 'current_calories', v_done.previous_calories
    );
  END IF;
  SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = p_user;
  IF v_goal.goal_type IS NULL THEN
    RETURN jsonb_build_object('week_start', p_week_start, 'available', false, 'decided', false, 'reason', 'no_goal');
  END IF;
  SELECT * INTO v_profile FROM public.fitness_profiles AS p WHERE p.user_id = p_user;
  v_t := public.fitness_profile_targets(v_profile, v_goal.goal_type, v_goal.weekly_rate_kg, v_goal.target_weight_kg);
  IF v_t IS NULL THEN
    RETURN jsonb_build_object('week_start', p_week_start, 'available', false, 'decided', false, 'reason', 'profile_incomplete');
  END IF;
  v_e := public.fitness_expenditure(p_user, p_week_start + 6);
  IF v_e ->> 'estimated_tdee' IS NULL THEN
    RETURN jsonb_build_object('week_start', p_week_start, 'available', false, 'decided', false,
                              'reason', v_e ->> 'reason', 'formula_tdee', (v_t ->> 'tdee')::integer);
  END IF;

  v_cal := public.fitness_adaptive_calories(
    v_profile.sex, v_profile.weight_kg, (v_e ->> 'estimated_tdee')::numeric, v_goal.goal_type, v_goal.weekly_rate_kg,
    (v_t ->> 'maintenance_only')::boolean OR NOT (v_t ->> 'allowed')::boolean);
  -- Protein keeps the goal's rule; fat at least 0.8 g per kg and 20% of
  -- calories; carbs the rest (as fitness_targets).
  v_basis := (v_t ->> 'protein_basis_kg')::numeric;
  v_protein := (v_t ->> 'protein_g')::integer;
  v_fat := round(greatest(0.8 * v_basis, 0.20 * v_cal / 9))::integer;

  RETURN jsonb_build_object(
    'week_start', p_week_start,
    'available', true,
    'decided', false,
    'estimated_tdee', (v_e ->> 'estimated_tdee')::integer,
    'formula_tdee', (v_t ->> 'tdee')::integer,
    'suggested_calories', v_cal,
    'current_calories', v_goal.calorie_target,
    'change', v_cal - v_goal.calorie_target,
    -- Under 50 kcal is not worth a change; the apps say the targets fit.
    'suggest_change', v_goal.calorie_target IS NULL OR abs(v_cal - v_goal.calorie_target) >= 50,
    'protein_g', v_protein,
    'fat_g', v_fat,
    'carbs_g', greatest(0, round((v_cal - 4 * v_protein - 9 * v_fat) / 4.0))::integer,
    'estimate', v_e
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Per-day totals carry water and the weigh-in (own log only)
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
  ),
  water AS (
    SELECT x.day, x.ml FROM public.fitness_water AS x
    WHERE p_with_own AND x.user_id = p_user AND x.day BETWEEN p_from AND p_to
  ),
  weights AS (
    SELECT x.day, x.weight_kg FROM public.fitness_weights AS x
    WHERE p_with_own AND x.user_id = p_user AND x.day BETWEEN p_from AND p_to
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
    'burned', COALESCE(work.burned, 0),
    'water_ml', COALESCE(water.ml, 0),
    'weight_kg', weights.weight_kg
  ) ORDER BY d.day), '[]'::jsonb)
  FROM days AS d
  LEFT JOIN food ON food.day = d.day
  LEFT JOIN work ON work.day = d.day
  LEFT JOIN water ON water.day = d.day
  LEFT JOIN weights ON weights.day = d.day;
$$;

-- ---------------------------------------------------------------------------
-- 5. The customer's functions
-- ---------------------------------------------------------------------------

-- Logs (or corrects) the day's weigh-in. A day that already has one is
-- corrected in place, which stays free; a new day needs the tracking unlock.
-- Returns the weight status and goal progress.
CREATE OR REPLACE FUNCTION public.portal_weight_log(p_day date, p_weight_kg numeric, p_body_fat_pct numeric DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  PERFORM public.fitness_check_day(p_day);
  IF p_weight_kg IS NULL OR p_weight_kg < 30 OR p_weight_kg > 300 THEN
    RAISE EXCEPTION 'Weight is 30 to 300 kg' USING ERRCODE = '22023';
  END IF;
  IF p_body_fat_pct IS NOT NULL AND (p_body_fat_pct < 3 OR p_body_fat_pct > 70) THEN
    RAISE EXCEPTION 'Body fat is 3 to 70%%' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);

  UPDATE public.fitness_weights AS w
  SET weight_kg = round(p_weight_kg, 2), body_fat_pct = round(p_body_fat_pct, 1), source = 'manual', updated_at = now()
  WHERE w.user_id = v_user AND w.day = p_day;
  IF NOT FOUND THEN
    INSERT INTO public.fitness_weights (user_id, day, weight_kg, body_fat_pct)
    VALUES (v_user, p_day, round(p_weight_kg, 2), round(p_body_fat_pct, 1));
  END IF;

  PERFORM public.fitness_weight_sync(v_user);
  RETURN public.fitness_weight_status(v_user) || jsonb_build_object('goal', public.fitness_goal_progress(v_user, current_date));
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_weight_delete(p_day date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  PERFORM public.fitness_check_day(p_day);
  PERFORM public.fitness_rate_limit(v_user::text);
  DELETE FROM public.fitness_weights AS w WHERE w.user_id = v_user AND w.day = p_day;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'There is no weigh-in on that day' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.fitness_weight_sync(v_user);
  RETURN public.fitness_weight_status(v_user) || jsonb_build_object('goal', public.fitness_goal_progress(v_user, current_date));
END;
$$;

-- Weigh-ins from p_from to p_to (at most 730 days), each with the trend on its
-- day, the trend for every day in between (for the chart's line), the latest
-- status and the goal's progress.
CREATE OR REPLACE FUNCTION public.portal_weight_trend(p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_to - p_from > 729 THEN
    RAISE EXCEPTION 'Ask for at most 730 days at a time' USING ERRCODE = '22023';
  END IF;
  RETURN public.fitness_weight_status(v_user) || jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'entries', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('day', d.day, 'weight_kg', d.weight_kg, 'body_fat_pct', d.body_fat_pct,
                                          'trend_kg', d.trend_kg) ORDER BY d.day)
      FROM public.fitness_weight_days(v_user) AS d
      WHERE d.day BETWEEN p_from AND p_to AND d.weight_kg IS NOT NULL
    ), '[]'::jsonb),
    'trend', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('day', d.day, 'trend_kg', d.trend_kg) ORDER BY d.day)
      FROM public.fitness_weight_days(v_user) AS d
      WHERE d.day BETWEEN p_from AND p_to
    ), '[]'::jsonb),
    'goal', public.fitness_goal_progress(v_user, current_date)
  );
END;
$$;

-- Saves the day's measurements (replacing that day's; a NULL leaves a field
-- empty). As with weigh-ins, correcting a day is free and a new day is gated.
CREATE OR REPLACE FUNCTION public.portal_measurements_save(
  p_day date,
  p_waist_cm numeric DEFAULT NULL,
  p_hips_cm numeric DEFAULT NULL,
  p_chest_cm numeric DEFAULT NULL,
  p_neck_cm numeric DEFAULT NULL,
  p_arm_cm numeric DEFAULT NULL,
  p_thigh_cm numeric DEFAULT NULL,
  p_body_fat_pct numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_row public.fitness_measurements;
  v_profile public.fitness_profiles;
BEGIN
  PERFORM public.fitness_check_day(p_day);
  IF num_nonnulls(p_waist_cm, p_hips_cm, p_chest_cm, p_neck_cm, p_arm_cm, p_thigh_cm, p_body_fat_pct) = 0 THEN
    RAISE EXCEPTION 'Enter at least one measurement' USING ERRCODE = '22023';
  END IF;
  IF (p_waist_cm IS NOT NULL AND (p_waist_cm < 40 OR p_waist_cm > 250))
     OR (p_hips_cm IS NOT NULL AND (p_hips_cm < 50 OR p_hips_cm > 250))
     OR (p_chest_cm IS NOT NULL AND (p_chest_cm < 50 OR p_chest_cm > 250)) THEN
    RAISE EXCEPTION 'Waist is 40 to 250 cm, hips and chest 50 to 250 cm' USING ERRCODE = '22023';
  END IF;
  IF (p_neck_cm IS NOT NULL AND (p_neck_cm < 20 OR p_neck_cm > 80))
     OR (p_arm_cm IS NOT NULL AND (p_arm_cm < 15 OR p_arm_cm > 80))
     OR (p_thigh_cm IS NOT NULL AND (p_thigh_cm < 25 OR p_thigh_cm > 120)) THEN
    RAISE EXCEPTION 'Neck is 20 to 80 cm, arm 15 to 80 cm, thigh 25 to 120 cm' USING ERRCODE = '22023';
  END IF;
  IF p_body_fat_pct IS NOT NULL AND (p_body_fat_pct < 3 OR p_body_fat_pct > 70) THEN
    RAISE EXCEPTION 'Body fat is 3 to 70%%' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);

  UPDATE public.fitness_measurements AS m
  SET waist_cm = round(p_waist_cm, 1), hips_cm = round(p_hips_cm, 1), chest_cm = round(p_chest_cm, 1),
      neck_cm = round(p_neck_cm, 1), arm_cm = round(p_arm_cm, 1), thigh_cm = round(p_thigh_cm, 1),
      body_fat_pct = round(p_body_fat_pct, 1), updated_at = now()
  WHERE m.user_id = v_user AND m.day = p_day
  RETURNING * INTO v_row;
  IF v_row.user_id IS NULL THEN
    INSERT INTO public.fitness_measurements (user_id, day, waist_cm, hips_cm, chest_cm, neck_cm, arm_cm, thigh_cm, body_fat_pct)
    VALUES (v_user, p_day, round(p_waist_cm, 1), round(p_hips_cm, 1), round(p_chest_cm, 1), round(p_neck_cm, 1),
            round(p_arm_cm, 1), round(p_thigh_cm, 1), round(p_body_fat_pct, 1))
    RETURNING * INTO v_row;
  END IF;
  SELECT * INTO v_profile FROM public.fitness_profiles AS p WHERE p.user_id = v_user;
  RETURN public.fitness_measurement_json(v_row, v_profile.sex, v_profile.height_cm);
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_measurements_delete(p_day date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  PERFORM public.fitness_check_day(p_day);
  PERFORM public.fitness_rate_limit(v_user::text);
  DELETE FROM public.fitness_measurements AS m WHERE m.user_id = v_user AND m.day = p_day;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'There are no measurements on that day' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- Measurements from p_from to p_to (at most 730 days), newest first, each with
-- the US Navy estimate, plus the change of each field from the first to the
-- latest entry in the range.
CREATE OR REPLACE FUNCTION public.portal_measurements_list(p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_profile public.fitness_profiles;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_to - p_from > 729 THEN
    RAISE EXCEPTION 'Ask for at most 730 days at a time' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_profile FROM public.fitness_profiles AS p WHERE p.user_id = v_user;
  RETURN jsonb_build_object(
    'entries', COALESCE((
      SELECT jsonb_agg(public.fitness_measurement_json(m, v_profile.sex, v_profile.height_cm) ORDER BY m.day DESC)
      FROM public.fitness_measurements AS m
      WHERE m.user_id = v_user AND m.day BETWEEN p_from AND p_to
    ), '[]'::jsonb),
    'changes', public.fitness_measurement_changes(v_user, p_from, p_to, v_profile.sex, v_profile.height_cm)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- (helper used above and by the week summary)
-- ---------------------------------------------------------------------------

-- Each field's change from its first to its latest value between p_from and
-- p_to (only fields measured at least twice), with the US Navy estimate's too.
CREATE OR REPLACE FUNCTION public.fitness_measurement_changes(
  p_user uuid, p_from date, p_to date, p_sex text, p_height_cm numeric
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH v AS (
    SELECT m.day, x.field, x.value
    FROM public.fitness_measurements AS m
    CROSS JOIN LATERAL (VALUES
      ('waist_cm', m.waist_cm), ('hips_cm', m.hips_cm), ('chest_cm', m.chest_cm), ('neck_cm', m.neck_cm),
      ('arm_cm', m.arm_cm), ('thigh_cm', m.thigh_cm), ('body_fat_pct', m.body_fat_pct),
      ('navy_body_fat_pct', public.fitness_navy_body_fat(p_sex, p_height_cm, m.waist_cm, m.neck_cm, m.hips_cm))
    ) AS x (field, value)
    WHERE m.user_id = p_user AND m.day BETWEEN p_from AND p_to AND x.value IS NOT NULL
  ),
  ends AS (
    SELECT v.field,
           (array_agg(v.value ORDER BY v.day))[1] AS first_value,
           (array_agg(v.value ORDER BY v.day DESC))[1] AS last_value,
           count(*) AS n
    FROM v GROUP BY v.field
  )
  SELECT COALESCE(jsonb_object_agg(e.field, e.last_value - e.first_value) FILTER (WHERE e.n > 1), '{}'::jsonb)
  FROM ends AS e;
$$;

-- Adds (or with a negative amount takes away) water for a day, kept within
-- 0-10,000 ml. Adding to a day that has none yet is a new entry (gated);
-- changing a day that has some is a correction (free). Returns the day's total
-- and target.
CREATE OR REPLACE FUNCTION public.portal_water_add(p_day date, p_delta_ml integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_ml integer;
BEGIN
  PERFORM public.fitness_check_day(p_day);
  IF p_delta_ml IS NULL OR p_delta_ml = 0 OR p_delta_ml < -5000 OR p_delta_ml > 5000 THEN
    RAISE EXCEPTION 'Add or remove up to 5000 ml at a time' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);
  UPDATE public.fitness_water AS w
  SET ml = least(10000, greatest(0, w.ml + p_delta_ml)), updated_at = now()
  WHERE w.user_id = v_user AND w.day = p_day
  RETURNING w.ml INTO v_ml;
  IF v_ml IS NULL THEN
    IF p_delta_ml > 0 THEN
      INSERT INTO public.fitness_water (user_id, day, ml) VALUES (v_user, p_day, least(10000, p_delta_ml))
      RETURNING ml INTO v_ml;
    ELSE
      v_ml := 0;
    END IF;
  END IF;
  RETURN jsonb_build_object('day', p_day, 'ml', v_ml, 'target_ml', public.fitness_water_target(v_user));
END;
$$;

-- One week (Monday to Sunday, the week holding p_week_start) in numbers, for
-- the weekly review: food against the targets (averages over the days with
-- food logged; days within 10% of the calorie target are shown, never
-- rewarded), workouts against the weekly goal and the profile's training days,
-- the trend's change, measurement changes, water, records, and for a finished
-- week the check-in (fitness_week_checkin).
CREATE OR REPLACE FUNCTION public.portal_week_summary(p_week_start date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_ws date;
  v_we date;
  v_goal public.fitness_goals;
  v_profile public.fitness_profiles;
  v_food jsonb;
  v_t0 numeric;
  v_t1 numeric;
BEGIN
  IF p_week_start IS NULL OR p_week_start < DATE '2000-01-03' OR p_week_start > current_date + 1 THEN
    RAISE EXCEPTION 'Pick a week that has started' USING ERRCODE = '22023';
  END IF;
  v_ws := date_trunc('week', p_week_start)::date;
  v_we := v_ws + 6;
  SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_user;
  SELECT * INTO v_profile FROM public.fitness_profiles AS p WHERE p.user_id = v_user;

  SELECT jsonb_build_object(
    'days_logged', count(*),
    'avg_calories', round(avg(x.calories))::integer,
    'avg_protein_g', round(avg(x.protein_g), 1),
    'avg_carbs_g', round(avg(x.carbs_g), 1),
    'avg_fat_g', round(avg(x.fat_g), 1),
    'days_within_10pct', CASE WHEN v_goal.calorie_target IS NOT NULL
      THEN count(*) FILTER (WHERE abs(x.calories - v_goal.calorie_target) <= 0.1 * v_goal.calorie_target) END
  ) INTO v_food
  FROM (
    SELECT sum(f.calories) AS calories, COALESCE(sum(f.protein_g), 0) AS protein_g,
           COALESCE(sum(f.carbs_g), 0) AS carbs_g, COALESCE(sum(f.fat_g), 0) AS fat_g
    FROM public.fitness_food AS f
    WHERE f.user_id = v_user AND f.eaten_on BETWEEN v_ws AND v_we
    GROUP BY f.eaten_on
  ) AS x;

  -- The trend going into the week and at its last weigh-in.
  SELECT d.trend_kg INTO v_t0 FROM public.fitness_weight_days(v_user) AS d
  WHERE d.day <= v_ws - 1 ORDER BY d.day DESC LIMIT 1;
  SELECT d.trend_kg INTO v_t1 FROM public.fitness_weight_days(v_user) AS d
  WHERE d.day <= v_we AND d.weight_kg IS NOT NULL ORDER BY d.day DESC LIMIT 1;

  RETURN jsonb_build_object(
    'week_start', v_ws,
    'week_end', v_we,
    'complete', v_we < current_date,
    'targets', jsonb_build_object(
      'calorie_target', v_goal.calorie_target, 'protein_target_g', v_goal.protein_target_g,
      'carbs_target_g', v_goal.carbs_target_g, 'fat_target_g', v_goal.fat_target_g,
      'water_target_ml', public.fitness_water_target(v_user)
    ),
    'food', v_food,
    'workouts', jsonb_build_object(
      'logged', (SELECT count(*) FROM public.fitness_workouts AS w
                 WHERE w.performed_on BETWEEN v_ws AND v_we
                   AND (w.user_id = v_user OR w.member_id IN (SELECT m.id FROM public.members AS m WHERE m.user_id = v_user))),
      -- Days with a workout, a check-in or a gym visit (as progress counts them).
      'active_days', (SELECT count(DISTINCT d.day) FROM public.fitness_workout_days(v_user, v_ws, v_we) AS d),
      'weekly_goal', v_goal.weekly_workouts,
      'training_days', v_profile.training_days
    ),
    'weight', jsonb_build_object(
      'weigh_ins', (SELECT count(*) FROM public.fitness_weights AS w WHERE w.user_id = v_user AND w.day BETWEEN v_ws AND v_we),
      'trend_start_kg', v_t0,
      'trend_end_kg', v_t1,
      'change_kg', v_t1 - v_t0
    ),
    'measurements', public.fitness_measurement_changes(
      v_user,
      COALESCE((SELECT max(m.day) FROM public.fitness_measurements AS m WHERE m.user_id = v_user AND m.day < v_ws), v_ws),
      v_we, v_profile.sex, v_profile.height_cm),
    'water', (
      SELECT jsonb_build_object('days_logged', count(*), 'avg_ml', round(avg(w.ml))::integer,
                                'days_at_target', count(*) FILTER (WHERE w.ml >= public.fitness_water_target(v_user)))
      FROM public.fitness_water AS w WHERE w.user_id = v_user AND w.day BETWEEN v_ws AND v_we AND w.ml > 0
    ),
    'prs', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('exercise', p.exercise, 'day', p.day, 'weight_kg', p.weight_kg, 'reps', p.reps)
                       ORDER BY p.day, p.exercise)
      FROM public.fitness_prs(v_user) AS p WHERE p.day BETWEEN v_ws AND v_we
    ), '[]'::jsonb),
    'goal', public.fitness_goal_progress(v_user, least(current_date, v_we)),
    'checkin', CASE WHEN v_we < current_date THEN public.fitness_week_checkin(v_user, v_ws) END
  );
END;
$$;

-- Answers a finished week's check-in (one of the last two weeks), once.
-- Accepting sets the suggested calories and macros as the person's targets
-- (targets_mode 'manual', so a later weigh-in does not put the formula's back;
-- the next check-in keeps adjusting them); declining keeps the targets. Either
-- way the answer is kept. Returns portal_week_summary for the week.
CREATE OR REPLACE FUNCTION public.portal_week_checkin_decide(p_week_start date, p_accept boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_ws date;
  v_c jsonb;
  v_goal public.fitness_goals;
BEGIN
  IF p_week_start IS NULL OR p_accept IS NULL THEN
    RAISE EXCEPTION 'Pick a week and accept or decline' USING ERRCODE = '22023';
  END IF;
  v_ws := date_trunc('week', p_week_start)::date;
  -- current_date + 1: the phone's Monday can be ahead of the server's.
  IF v_ws + 7 > current_date + 1 OR v_ws < date_trunc('week', current_date)::date - 14 THEN
    RAISE EXCEPTION 'Check in on one of the last two finished weeks' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fitness_checkin_weeks AS c WHERE c.user_id = v_user AND c.week_start = v_ws) THEN
    RAISE EXCEPTION 'This week''s check-in is already answered' USING ERRCODE = '22023';
  END IF;
  v_c := public.fitness_week_checkin(v_user, v_ws);
  IF NOT (v_c ->> 'available')::boolean THEN
    RAISE EXCEPTION 'There is no suggestion for this week' USING ERRCODE = 'P0002', HINT = v_c ->> 'reason';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);

  INSERT INTO public.fitness_checkin_weeks (user_id, week_start, estimated_tdee, suggested_calories, previous_calories, accepted)
  VALUES (v_user, v_ws, (v_c ->> 'estimated_tdee')::smallint, (v_c ->> 'suggested_calories')::smallint,
          (v_c ->> 'current_calories')::smallint, p_accept);

  IF p_accept THEN
    SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_user;
    v_goal.calorie_target := (v_c ->> 'suggested_calories')::smallint;
    v_goal.protein_target_g := (v_c ->> 'protein_g')::smallint;
    v_goal.carbs_target_g := (v_c ->> 'carbs_g')::smallint;
    v_goal.fat_target_g := (v_c ->> 'fat_g')::smallint;
    v_goal.targets_mode := 'manual';
    v_goal.targets_weight_kg := NULL;
    PERFORM public.fitness_goal_write(v_user, v_goal, 'checkin');
  END IF;
  RETURN public.portal_week_summary(v_ws);
END;
$$;

-- portal_fitness_profile: the latest weight is now the trend (the profile
-- follows weigh-ins), and it also says what the log holds.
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
    -- The weight trend once there are weigh-ins, else the profile's.
    'latest_weight_kg', COALESCE((public.fitness_weight_status(v_user) ->> 'trend_kg')::numeric, v_profile.weight_kg),
    'missing', public.fitness_profile_missing(v_profile),
    'goal', public.fitness_goal_json(v_goal),
    'targets', CASE WHEN v_profile.user_id IS NOT NULL AND v_goal.goal_type IS NOT NULL
                    THEN public.fitness_profile_targets(v_profile, v_goal.goal_type, v_goal.weekly_rate_kg, v_goal.target_weight_kg) END,
    'progress', public.fitness_goal_progress(v_user, current_date)
  );
END;
$$;

-- One day: as before, plus the water drunk, the day's weigh-in and the water
-- target (the person's own or 35 ml per kg).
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
    'water_target_ml', public.fitness_water_target(v_user),
    'goal_type', v_goal.goal_type,
    'water_ml', COALESCE((SELECT w.ml FROM public.fitness_water AS w WHERE w.user_id = v_user AND w.day = p_day), 0),
    'weight', (SELECT jsonb_build_object('weight_kg', d.weight_kg, 'body_fat_pct', d.body_fat_pct, 'trend_kg', d.trend_kg)
               FROM public.fitness_weight_days(v_user) AS d
               WHERE d.day = p_day AND d.weight_kg IS NOT NULL),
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

-- Totals per day for up to 93 days (now with water and weigh-ins) and every
-- target.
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
    'water_target_ml', public.fitness_water_target(v_user),
    'days', public.fitness_days(
      v_user,
      ARRAY(SELECT m.id FROM public.members AS m WHERE m.user_id = v_user),
      p_from, p_to, true)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Progress gains the goal block
-- ---------------------------------------------------------------------------

-- As in 20261227090000_progress_performance.sql, plus 'goal'
-- (fitness_goal_progress). The goal block only describes; XP and badges are
-- unchanged and still come from the log alone.
CREATE OR REPLACE FUNCTION public.portal_progress(p_today date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_today date := p_today;
  v_week_start date;
  v_last_start date;
  v_season_start date;
  v_season_end date;
  v_goal smallint;
  v_streak integer;
  v_week_workouts integer;
  v_last_workouts integer;
  v_total integer;
  v_goal_now boolean := false;
  v_rows integer;
  v_xp jsonb;
  v_new text[];
  f record;
  v_goal_weeks date[];
BEGIN
  IF v_today IS NULL OR v_today < current_date - 1 OR v_today > current_date + 1 THEN
    RAISE EXCEPTION 'Use today''s date' USING ERRCODE = '22023';
  END IF;
  v_week_start := date_trunc('week', v_today)::date;
  v_last_start := v_week_start - 7;
  v_season_start := date_trunc('quarter', v_today)::date;
  v_season_end := (v_season_start + interval '3 months' - interval '1 day')::date;
  SELECT g.weekly_workouts INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_user;

  -- The whole history, once.
  SELECT * INTO f FROM public.fitness_xp_facts(v_user, DATE '2000-01-01', DATE '2999-12-31');

  SELECT COALESCE(sum(w.n) FILTER (WHERE w.d BETWEEN v_week_start AND v_today), 0)::integer,
         COALESCE(sum(w.n) FILTER (WHERE w.d BETWEEN v_last_start AND v_week_start - 1), 0)::integer,
         COALESCE(sum(w.n) FILTER (WHERE w.d <= v_today), 0)::integer
  INTO v_week_workouts, v_last_workouts, v_total
  FROM unnest(f.workout_days, f.workout_counts) AS w(d, n);
  v_streak := public.fitness_streak_count(
    ARRAY(SELECT a.d FROM unnest(f.active_days) AS a(d) WHERE a.d BETWEEN v_today - 400 AND v_today), v_today);

  IF v_goal IS NOT NULL AND v_last_workouts >= v_goal THEN
    INSERT INTO public.fitness_goal_weeks (user_id, week_start, goal) VALUES (v_user, v_last_start, v_goal)
    ON CONFLICT (user_id, week_start) DO NOTHING;
  END IF;
  IF v_goal IS NOT NULL AND v_week_workouts >= v_goal THEN
    INSERT INTO public.fitness_goal_weeks (user_id, week_start, goal) VALUES (v_user, v_week_start, v_goal)
    ON CONFLICT (user_id, week_start) DO NOTHING;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_goal_now := v_rows > 0;
  END IF;
  -- Read again: the weeks just recorded count too.
  v_goal_weeks := ARRAY(SELECT g.week_start FROM public.fitness_goal_weeks AS g WHERE g.user_id = v_user ORDER BY 1);

  v_xp := public.fitness_xp_tally(f.active_days, f.workout_days, f.workout_counts, f.pr_days,
                                  v_goal_weeks, f.event_days, f.challenge_ends, DATE '2000-01-01', DATE '2999-12-31');

  WITH earned AS (
    SELECT x.badge FROM (VALUES
      ('first_workout', v_total >= 1),
      ('workouts_10', v_total >= 10),
      ('workouts_50', v_total >= 50),
      ('workouts_100', v_total >= 100),
      ('first_pr', (v_xp ->> 'prs')::integer > 0),
      ('streak_7', v_streak >= 7),
      ('streak_30', v_streak >= 30),
      ('weekly_goal', (v_xp ->> 'goals')::integer > 0),
      ('first_event', (v_xp ->> 'events')::integer > 0),
      ('food_week', cardinality(f.food_days) >= 7),
      ('first_challenge', (v_xp ->> 'challenges')::integer > 0)
    ) AS x(badge, ok)
    WHERE x.ok
  ), inserted AS (
    INSERT INTO public.fitness_badges (user_id, badge)
    SELECT v_user, e.badge FROM earned AS e
    ON CONFLICT (user_id, badge) DO NOTHING
    RETURNING badge
  )
  SELECT array_agg(i.badge ORDER BY i.badge) INTO v_new FROM inserted AS i;

  RETURN jsonb_build_object(
    'today', v_today,
    'streak', v_streak,
    'weekly_goal', v_goal,
    'week_workouts', v_week_workouts,
    'week_active_days', (SELECT count(*) FROM unnest(f.active_days) AS a(d) WHERE a.d BETWEEN v_week_start AND v_today),
    'goal_met_now', v_goal_now,
    'total_workouts', v_total,
    'xp', (v_xp ->> 'total')::integer,
    'xp_parts', v_xp - 'total',
    'xp_week', (public.fitness_xp_tally(f.active_days, f.workout_days, f.workout_counts, f.pr_days, v_goal_weeks,
                                        f.event_days, f.challenge_ends, v_week_start, DATE '2999-12-31') ->> 'total')::integer,
    'season', jsonb_build_object(
      'from', v_season_start,
      'to', v_season_end,
      'xp', (public.fitness_xp_tally(f.active_days, f.workout_days, f.workout_counts, f.pr_days, v_goal_weeks,
                                     f.event_days, f.challenge_ends, v_season_start, v_season_end) ->> 'total')::integer
    ),
    'past_seasons', COALESCE((
      -- MATERIALIZED: each season is tallied once, not again for the filter.
      WITH q AS MATERIALIZED (
        SELECT b.from_day, b.to_day,
               (public.fitness_xp_tally(f.active_days, f.workout_days, f.workout_counts, f.pr_days, v_goal_weeks,
                                        f.event_days, f.challenge_ends, b.from_day, b.to_day) ->> 'total')::integer AS xp
        FROM (
          SELECT (v_season_start - make_interval(months => 3 * n))::date AS from_day,
                 (v_season_start - make_interval(months => 3 * (n - 1)) - interval '1 day')::date AS to_day
          FROM generate_series(1, 8) AS n
        ) AS b
      )
      SELECT jsonb_agg(jsonb_build_object('from', q.from_day, 'to', q.to_day, 'xp', q.xp) ORDER BY q.from_day DESC)
      FROM q
      WHERE q.xp > 0
    ), '[]'::jsonb),
    'recent_prs', COALESCE((
      SELECT jsonb_agg(p.e ORDER BY (p.e ->> 'day')::date DESC, p.e ->> 'exercise')
      FROM jsonb_array_elements(f.prs) AS p(e) WHERE (p.e ->> 'day')::date >= v_today - 13
    ), '[]'::jsonb),
    'last_week', jsonb_build_object(
      'from', v_last_start,
      'to', v_week_start - 1,
      'workouts', v_last_workouts,
      'active_days', (SELECT count(*) FROM unnest(f.active_days) AS a(d) WHERE a.d BETWEEN v_last_start AND v_week_start - 1),
      'prs', (SELECT count(*) FROM unnest(f.pr_days) AS p(d) WHERE p.d BETWEEN v_last_start AND v_week_start - 1),
      'events', (SELECT count(*) FROM unnest(f.event_days) AS e(d) WHERE e.d BETWEEN v_last_start AND v_week_start - 1),
      'goal_met', v_last_start = ANY (v_goal_weeks),
      'xp', (public.fitness_xp_tally(f.active_days, f.workout_days, f.workout_counts, f.pr_days, v_goal_weeks,
                                     f.event_days, f.challenge_ends, v_last_start, v_week_start - 1) ->> 'total')::integer
    ),
    'badges', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('badge', b.badge, 'earned_at', b.earned_at) ORDER BY b.earned_at, b.badge)
      FROM public.fitness_badges AS b WHERE b.user_id = v_user
    ), '[]'::jsonb),
    'new_badges', to_jsonb(COALESCE(v_new, '{}'::text[])),
    'goal', public.fitness_goal_progress(v_user, v_today)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. The trainer's view of a shared log gains weigh-ins and measurements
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
  v_profile public.fitness_profiles;
BEGIN
  PERFORM public.fitness_check_range(p_from, p_to);
  SELECT t.name INTO v_tenant_name FROM public.tenants AS t WHERE t.id = v_member.tenant_id;
  v_shared := v_member.user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.fitness_shares AS s WHERE s.member_id = v_member.id AND s.user_id = v_member.user_id
  );
  IF v_shared THEN
    SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_member.user_id;
    SELECT * INTO v_profile FROM public.fitness_profiles AS p WHERE p.user_id = v_member.user_id;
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
    -- Weigh-ins (with the trend) and measurements, only while shared.
    'weights', CASE WHEN v_shared THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object('day', d.day, 'weight_kg', d.weight_kg, 'body_fat_pct', d.body_fat_pct,
                                          'trend_kg', d.trend_kg) ORDER BY d.day)
      FROM public.fitness_weight_days(v_member.user_id) AS d
      WHERE d.day BETWEEN p_from AND p_to AND d.weight_kg IS NOT NULL
    ), '[]'::jsonb) ELSE '[]'::jsonb END,
    'weight', CASE WHEN v_shared THEN public.fitness_weight_status(v_member.user_id) END,
    'measurements', CASE WHEN v_shared THEN COALESCE((
      SELECT jsonb_agg(public.fitness_measurement_json(m, v_profile.sex, v_profile.height_cm) ORDER BY m.day DESC)
      FROM public.fitness_measurements AS m
      WHERE m.user_id = v_member.user_id AND m.day BETWEEN p_from AND p_to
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
-- 8. Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.fitness_weight_days(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_weight_status(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_weight_sync(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_goal_progress(uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_navy_body_fat(text, numeric, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_measurement_json(public.fitness_measurements, text, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_measurement_changes(uuid, date, date, text, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_water_target(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_expenditure(uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_adaptive_calories(text, numeric, numeric, text, numeric, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_week_checkin(uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_days(uuid, uuid[], date, date, boolean) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.portal_weight_log(date, numeric, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_weight_delete(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_weight_trend(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_measurements_save(date, numeric, numeric, numeric, numeric, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_measurements_delete(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_measurements_list(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_water_add(date, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_week_summary(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_week_checkin_decide(date, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_fitness_profile() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_fitness_day(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_fitness_range(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_progress(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_fitness(uuid, date, date) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.portal_weight_log(date, numeric, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_weight_delete(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_weight_trend(date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_measurements_save(date, numeric, numeric, numeric, numeric, numeric, numeric, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_measurements_delete(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_measurements_list(date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_water_add(date, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_week_summary(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_week_checkin_decide(date, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_fitness_profile() TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_fitness_day(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_fitness_range(date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_progress(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_fitness(uuid, date, date) TO authenticated;

COMMIT;
