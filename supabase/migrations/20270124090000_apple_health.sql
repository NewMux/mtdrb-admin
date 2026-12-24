-- Apple Health: what an Apple Watch, a Fitbit, a Garmin or another band recorded.
--
-- MTDRB Go reads Apple Health on the phone (read only) once the person allows it, and
-- sends what this file keeps: steps and active energy a day, workouts, and the day's
-- weigh-in. Every brand that writes to Apple Health comes in the same way.
--
-- What is kept:
--   * fitness_health_links: that the person connected Apple Health, and when.
--   * fitness_health_days: steps and active energy, one row a day.
--   * fitness_health_workouts: the workouts a watch or a band recorded. They stay out of
--     fitness_workouts, which holds what was logged set by set, and reach the apps under a
--     key of their own ("health"), so an app that does not know them shows nothing odd.
--   * A weigh-in goes into fitness_weights with the source 'health', which was kept for it.
--
-- Rules:
--   * Steps, energy and workouts are free for everybody. A weigh-in is part of the personal
--     tracker, like one typed by hand (fitness_tracking_gate), and never replaces a typed one.
--   * However many workouts a watch recorded in a day, they count as one, from 10 minutes (a
--     walk from 30), brought in within the 7 days every entry has; not at all when they are
--     the session that was logged here as well (fitness_health_same). Steps and calories never
--     earn anything.
--   * Apple's rules: nothing read from Apple Health goes to a third party that does not serve
--     the person's fitness, and never for advertising. So an AI app (from_ai_app()) gets none
--     of it, here in the database: no steps, energy, workout or weigh-in, nor the weight in the
--     profile once it can come from one. A business sees it only while the person shares their
--     log with it, and it never reaches a shared page (share_*) or a marketplace_* function.
--   * Stopping is theirs, and so is deleting everything that came in. A workout or a weigh-in
--     they remove here is not brought back.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.fitness_health_links (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  connected_at timestamptz NOT NULL DEFAULT now(),
  synced_at timestamptz NOT NULL DEFAULT now(),
  -- When they stopped; empty while the app brings it in.
  ended_at timestamptz,
  -- The first weigh-in that came in. From then on the weight in the profile, and a goal's
  -- start weight, can come from Apple Health (fitness_weight_known).
  weighed_at timestamptz
);

CREATE TABLE IF NOT EXISTS public.fitness_health_days (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day date NOT NULL,
  steps integer CHECK (steps BETWEEN 0 AND 200000),
  active_kcal integer CHECK (active_kcal BETWEEN 0 AND 20000),
  -- The day's weigh-in was removed here: Apple Health still has it.
  weight_hidden boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS public.fitness_health_workouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- Apple Health's own id for it, so the same workout is never kept twice.
  health_id text NOT NULL CHECK (char_length(health_id) BETWEEN 8 AND 64),
  day date NOT NULL,
  -- run, cycle, strength, ...: the app keeps the list (mtdrb-go/lib/health.ts) and the words.
  kind text NOT NULL CHECK (kind ~ '^[a-z_]{2,30}$'),
  -- What recorded it: Apple Watch, Fitbit, Garmin Connect. Never the device's own name,
  -- which is usually the person's.
  source text NOT NULL DEFAULT '' CHECK (char_length(source) <= 60),
  started_at timestamptz NOT NULL,
  duration_min smallint NOT NULL CHECK (duration_min BETWEEN 1 AND 1440),
  calories integer CHECK (calories BETWEEN 0 AND 10000),
  distance_m integer CHECK (distance_m BETWEEN 0 AND 500000),
  imported_at timestamptz NOT NULL DEFAULT now(),
  -- They removed it here: it stays in Apple Health, and stays away here.
  hidden_at timestamptz,
  UNIQUE (user_id, health_id)
);
CREATE INDEX IF NOT EXISTS fitness_health_workouts_user_day ON public.fitness_health_workouts (user_id, day DESC);

ALTER TABLE public.fitness_health_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fitness_health_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fitness_health_workouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fitness_health_links, public.fitness_health_days, public.fitness_health_workouts FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. What counts, and what an AI app may know
-- ---------------------------------------------------------------------------

-- Long enough to be a workout. A walk to the shop is not one.
CREATE FUNCTION public.fitness_health_counts(p_kind text, p_minutes integer)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_minutes >= CASE WHEN p_kind = 'walk' THEN 30 ELSE 10 END;
$$;

-- Whether what a watch recorded is a session that was logged the same day: gym work is, and so
-- is a run, a row or a ride when the logged session has that machine in it.
CREATE FUNCTION public.fitness_health_same(p_kind text, p_workout uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_kind IN ('strength', 'core', 'hiit', 'cross', 'other')
    OR EXISTS (
      SELECT 1 FROM public.fitness_sets AS s
      WHERE s.workout_id = p_workout
        AND lower(btrim(s.exercise)) = CASE p_kind
          WHEN 'run' THEN 'treadmill run' WHEN 'walk' THEN 'treadmill run'
          WHEN 'row' THEN 'rowing machine' WHEN 'cycle' THEN 'assault bike' END
    );
$$;

-- An AI app is asking, and something is held back from it: the answers say so.
CREATE FUNCTION public.fitness_health_left_out(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.from_ai_app() AND EXISTS (SELECT 1 FROM public.fitness_health_links AS l WHERE l.user_id = p_user);
$$;

-- The weigh-ins the caller may know: an AI app gets the typed ones only.
CREATE FUNCTION public.fitness_weighed(p_user uuid)
RETURNS SETOF public.fitness_weights
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT w.* FROM public.fitness_weights AS w
  WHERE w.user_id = p_user AND (w.source <> 'health' OR NOT (SELECT public.from_ai_app()));
$$;

-- fitness_weight_days as it was, with or without the weigh-ins from Apple Health.
CREATE FUNCTION public.fitness_weight_series(p_user uuid, p_health boolean)
 RETURNS TABLE(day date, weight_kg numeric, body_fat_pct numeric, trend_kg numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  r record;
  v_prev_day date;
  v_prev_w numeric;
  v_trend numeric;
  v_gap integer;
  i integer;
BEGIN
  FOR r IN SELECT w.day, w.weight_kg, w.body_fat_pct FROM public.fitness_weights AS w
           WHERE w.user_id = p_user AND (p_health OR w.source <> 'health') ORDER BY w.day LOOP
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
$function$;

CREATE OR REPLACE FUNCTION public.fitness_weight_days(p_user uuid)
RETURNS TABLE (day date, weight_kg numeric, body_fat_pct numeric, trend_kg numeric)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.day, s.weight_kg, s.body_fat_pct, s.trend_kg
  FROM public.fitness_weight_series(p_user, NOT public.from_ai_app()) AS s;
$$;

-- A weight that follows the trend (the profile's, a goal's start weight), as the caller may
-- know it: once weigh-ins come from Apple Health, an AI app gets the typed ones' trend.
CREATE FUNCTION public.fitness_weight_known(p_user uuid, p_weight_kg numeric, p_on date DEFAULT NULL)
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN public.from_ai_app()
      AND EXISTS (SELECT 1 FROM public.fitness_health_links AS l WHERE l.user_id = p_user AND l.weighed_at IS NOT NULL)
    THEN (SELECT s.trend_kg FROM public.fitness_weight_series(p_user, false) AS s
          WHERE p_on IS NULL OR s.day <= p_on ORDER BY s.day DESC LIMIT 1)
    ELSE p_weight_kg END;
$$;

-- The calculator's answer without the figures that give the weight away.
CREATE FUNCTION public.fitness_targets_shown(p_targets jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN public.from_ai_app() THEN p_targets - ARRAY['bmi', 'bmr', 'protein_basis_kg'] ELSE p_targets END;
$$;

-- ---------------------------------------------------------------------------
-- 3. The workouts a watch recorded, beside the ones that were logged
-- ---------------------------------------------------------------------------

-- p_member_ids: the memberships whose logged sessions the reader can see. A business gets its
-- own member only, so a session at another gym never shows through this.
CREATE FUNCTION public.fitness_health_sessions(p_user uuid, p_member_ids uuid[], p_from date, p_to date)
RETURNS TABLE (id uuid, day date, kind text, source text, started_at timestamptz, duration_min integer,
               calories integer, distance_m integer, same_session boolean, typed_calories boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH logged AS (
    SELECT w.id, w.performed_on AS d, w.calories_burned
    FROM public.fitness_workouts AS w
    WHERE w.performed_on BETWEEN p_from AND p_to
      AND (w.user_id = p_user OR w.member_id = ANY (COALESCE(p_member_ids, '{}')))
  )
  SELECT h.id, h.day, h.kind, h.source, h.started_at, h.duration_min::integer, h.calories, h.distance_m,
         EXISTS (SELECT 1 FROM logged AS l WHERE l.d = h.day AND public.fitness_health_same(h.kind, l.id)),
         EXISTS (SELECT 1 FROM logged AS l WHERE l.d = h.day AND l.calories_burned IS NOT NULL)
  FROM public.fitness_health_workouts AS h
  WHERE h.user_id = p_user AND h.day BETWEEN p_from AND p_to AND h.hidden_at IS NULL
    AND NOT (SELECT public.from_ai_app());
$$;

-- What they add to a day: one workout at most, and the calories nobody typed.
CREATE FUNCTION public.fitness_health_extra(p_user uuid, p_member_ids uuid[], p_from date, p_to date)
RETURNS TABLE (day date, workouts integer, burned integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT x.day,
         COALESCE(bool_or(NOT x.same_session AND public.fitness_health_counts(x.kind, x.duration_min)), false)::integer,
         COALESCE(sum(x.calories) FILTER (WHERE NOT (x.same_session AND x.typed_calories)), 0)::integer
  FROM public.fitness_health_sessions(p_user, p_member_ids, p_from, p_to) AS x
  GROUP BY x.day;
$$;

CREATE FUNCTION public.fitness_health_json(p_user uuid, p_member_ids uuid[], p_from date, p_to date)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', x.id, 'day', x.day, 'kind', x.kind, 'source', x.source, 'started_at', x.started_at,
    'duration_min', x.duration_min, 'calories', x.calories, 'distance_m', x.distance_m,
    'same_session', x.same_session, 'counts', public.fitness_health_counts(x.kind, x.duration_min)
  ) ORDER BY x.day DESC, x.started_at, x.id), '[]'::jsonb)
  FROM public.fitness_health_sessions(p_user, p_member_ids, p_from, p_to) AS x;
$$;

-- One day for the person themselves; NULL when there is nothing from Apple Health to show.
-- adds_workouts and adds_kcal are what it adds to what was logged (fitness_health_extra), so
-- the apps add them up instead of working the rule out again.
CREATE FUNCTION public.fitness_health_day(p_user uuid, p_day date)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN NOT public.from_ai_app() THEN jsonb_build_object(
    'connected', l.ended_at IS NULL,
    'steps', d.steps,
    'active_kcal', d.active_kcal,
    'adds_workouts', COALESCE(e.workouts, 0),
    'adds_kcal', COALESCE(e.burned, 0),
    'workouts', public.fitness_health_json(p_user, mine.ids, p_day, p_day)
  ) END
  FROM public.fitness_health_links AS l
  CROSS JOIN LATERAL (SELECT ARRAY(SELECT m.id FROM public.members AS m WHERE m.user_id = p_user) AS ids) AS mine
  LEFT JOIN public.fitness_health_days AS d ON d.user_id = l.user_id AND d.day = p_day
  LEFT JOIN LATERAL public.fitness_health_extra(p_user, mine.ids, p_day, p_day) AS e ON true
  WHERE l.user_id = p_user;
$$;

-- For the person's own copy of everything kept about them.
CREATE FUNCTION public.fitness_health_export(p_user uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'connection', (SELECT to_jsonb(l) - 'user_id' FROM public.fitness_health_links AS l WHERE l.user_id = p_user),
    'days', COALESCE((SELECT jsonb_agg(to_jsonb(d) - 'user_id' ORDER BY d.day)
      FROM public.fitness_health_days AS d WHERE d.user_id = p_user), '[]'::jsonb),
    'workouts', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' - 'id' - 'health_id' ORDER BY w.started_at)
      FROM public.fitness_health_workouts AS w WHERE w.user_id = p_user), '[]'::jsonb));
$$;

-- ---------------------------------------------------------------------------
-- 4. The weight, for the calculator and the goal
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fitness_weight_sync(p_user uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_trend numeric;
BEGIN
  -- Every weigh-in, whoever is asking: the profile and the targets are the same for all.
  SELECT d.trend_kg INTO v_trend FROM public.fitness_weight_series(p_user, true) AS d ORDER BY d.day DESC LIMIT 1;
  IF v_trend IS NULL THEN
    RETURN;
  END IF;
  UPDATE public.fitness_profiles AS p SET weight_kg = round(v_trend, 2)
  WHERE p.user_id = p_user AND p.weight_kg IS DISTINCT FROM round(v_trend, 2);
  PERFORM public.fitness_goal_refresh(p_user, NULL, false);
END;
$function$;

CREATE OR REPLACE FUNCTION public.fitness_weight_status(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  SELECT * INTO v_last FROM public.fitness_weighed(p_user) AS w ORDER BY w.day DESC LIMIT 1;
  -- The days are consecutive, so the trend 14 days back is 14 places back.
  IF v_n > 14 THEN v_r14 := round((v_trends[v_n] - v_trends[v_n - 14]) / 2, 2); END IF;
  IF v_n > 28 THEN v_r28 := round((v_trends[v_n] - v_trends[v_n - 28]) / 4, 2); END IF;
  RETURN jsonb_build_object(
    'latest', jsonb_build_object('day', v_last.day, 'weight_kg', v_last.weight_kg, 'body_fat_pct', v_last.body_fat_pct),
    'trend_kg', v_trends[v_n],
    'rate_14d_kg', v_r14,
    'rate_28d_kg', v_r28,
    'weigh_ins', (SELECT count(*) FROM public.fitness_weighed(p_user) AS w)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fitness_expenditure(p_user uuid, p_end date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    SELECT count(*) INTO v_weigh_ins FROM public.fitness_weighed(p_user) AS w
    WHERE w.day BETWEEN v_from AND p_end;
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
$function$;

CREATE OR REPLACE FUNCTION public.fitness_goal_progress(p_user uuid, p_today date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_goal public.fitness_goals;
  v_profile public.fitness_profiles;
  v_w jsonb := public.fitness_weight_status(p_user);
  v_t jsonb;
  v_current numeric;
  v_typed numeric;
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
  v_goal.start_weight_kg := public.fitness_weight_known(p_user, v_goal.start_weight_kg, v_goal.started_on);
  v_typed := public.fitness_weight_known(p_user, v_profile.weight_kg);

  v_current := (v_w ->> 'trend_kg')::numeric;
  v_source := CASE WHEN v_current IS NOT NULL THEN 'trend' END;
  IF v_current IS NULL AND v_typed IS NOT NULL THEN
    v_current := v_typed; v_source := 'profile';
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
$function$;

CREATE OR REPLACE FUNCTION public.portal_fitness_profile()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := public.fitness_me();
  v_profile public.fitness_profiles;
  v_goal public.fitness_goals;
  v_weight numeric;
BEGIN
  SELECT * INTO v_profile FROM public.fitness_profiles AS p WHERE p.user_id = v_user;
  SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_user;
  v_weight := public.fitness_weight_known(v_user, v_profile.weight_kg);
  v_goal.start_weight_kg := public.fitness_weight_known(v_user, v_goal.start_weight_kg, v_goal.started_on);
  RETURN jsonb_build_object(
    'onboarded', v_profile.onboarded_at IS NOT NULL,
    'profile', CASE WHEN v_profile.user_id IS NULL THEN NULL ELSE jsonb_build_object(
      'sex', v_profile.sex,
      'birth_date', v_profile.birth_date,
      'age', public.fitness_age(v_profile.birth_date),
      'height_cm', v_profile.height_cm,
      'weight_kg', v_weight,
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
    'latest_weight_kg', COALESCE((public.fitness_weight_status(v_user) ->> 'trend_kg')::numeric, v_weight),
    'missing', public.fitness_profile_missing(v_profile),
    'goal', public.fitness_goal_json(v_goal),
    'targets', CASE WHEN v_profile.user_id IS NOT NULL AND v_goal.goal_type IS NOT NULL
                    THEN public.fitness_targets_shown(
                      public.fitness_profile_targets(v_profile, v_goal.goal_type, v_goal.weekly_rate_kg, v_goal.target_weight_kg)) END,
    'progress', public.fitness_goal_progress(v_user, current_date),
    'health_left_out', public.fitness_health_left_out(v_user)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.portal_goal_preview(p_goal_type text, p_target_weight_kg numeric DEFAULT NULL::numeric, p_weekly_rate_kg numeric DEFAULT NULL::numeric, p_sex text DEFAULT NULL::text, p_birth_date date DEFAULT NULL::date, p_height_cm numeric DEFAULT NULL::numeric, p_weight_kg numeric DEFAULT NULL::numeric, p_activity_level text DEFAULT NULL::text, p_pregnant_or_nursing boolean DEFAULT NULL::boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  RETURN public.fitness_targets_shown(v_t) || jsonb_build_object(
    'complete', true,
    'missing', '[]'::jsonb,
    'goal_type', p_goal_type,
    'target_weight_kg', v_target,
    'projected_date', CASE WHEN v_t ->> 'weeks_to_target' IS NOT NULL
                           THEN current_date + 7 * (v_t ->> 'weeks_to_target')::integer END
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.portal_goal_history()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'goal_type', h.goal_type, 'target_weight_kg', h.target_weight_kg, 'weekly_rate_kg', h.weekly_rate_kg,
      'start_weight_kg', public.fitness_weight_known(v_user, h.start_weight_kg, h.started_on), 'targets_mode', h.targets_mode, 'calorie_target', h.calorie_target,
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
$function$;

CREATE OR REPLACE FUNCTION public.portal_weight_delete(p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := public.fitness_me();
  v_source text;
BEGIN
  PERFORM public.fitness_check_day(p_day);
  PERFORM public.fitness_rate_limit(v_user::text);
  DELETE FROM public.fitness_weights AS w
  WHERE w.user_id = v_user AND w.day = p_day AND (w.source <> 'health' OR NOT public.from_ai_app())
  RETURNING w.source INTO v_source;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'There is no weigh-in on that day' USING ERRCODE = 'P0002';
  END IF;
  IF v_source = 'health' THEN
    -- It is still in Apple Health: the next update must not bring it back.
    INSERT INTO public.fitness_health_days (user_id, day, weight_hidden) VALUES (v_user, p_day, true)
    ON CONFLICT (user_id, day) DO UPDATE SET weight_hidden = true;
  END IF;
  PERFORM public.fitness_weight_sync(v_user);
  RETURN public.fitness_weight_status(v_user) || jsonb_build_object('goal', public.fitness_goal_progress(v_user, current_date));
END;
$function$;

CREATE OR REPLACE FUNCTION public.portal_weight_trend(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
                                          'trend_kg', d.trend_kg, 'source', w.source) ORDER BY d.day)
      FROM public.fitness_weight_days(v_user) AS d
      JOIN public.fitness_weights AS w ON w.user_id = v_user AND w.day = d.day
      WHERE d.day BETWEEN p_from AND p_to AND d.weight_kg IS NOT NULL
    ), '[]'::jsonb),
    'trend', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('day', d.day, 'trend_kg', d.trend_kg) ORDER BY d.day)
      FROM public.fitness_weight_days(v_user) AS d
      WHERE d.day BETWEEN p_from AND p_to
    ), '[]'::jsonb),
    'goal', public.fitness_goal_progress(v_user, current_date),
    'health_left_out', public.fitness_health_left_out(v_user)
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 5. Days, weeks, streaks and a coach's view
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fitness_workout_days(p_user uuid, p_from date, p_to date)
 RETURNS TABLE(day date, workouts integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH logged AS (
    SELECT w.performed_on AS d, count(*)::integer AS n
    FROM public.fitness_workouts AS w
    WHERE w.performed_on BETWEEN p_from AND p_to AND w.created_at::date <= w.performed_on + 7
      AND (w.user_id = p_user OR w.member_id IN (SELECT m.id FROM public.members AS m WHERE m.user_id = p_user))
    GROUP BY w.performed_on
  ),
  zones AS MATERIALIZED (
    -- Each linked gym's own time zone (a valid one), for the date of a visit.
    SELECT DISTINCT m.tenant_id,
           public.fitness_time_zone((SELECT gs.metadata #>> '{general,timezone}'
                                     FROM public.gym_settings AS gs WHERE gs.tenant_id = m.tenant_id)) AS tz
    FROM public.members AS m
    WHERE m.user_id = p_user
  ),
  marked AS (
    SELECT c.day AS d FROM public.fitness_checkins AS c
    WHERE c.user_id = p_user AND c.day BETWEEN p_from AND p_to
    UNION
    SELECT (a.occurred_at AT TIME ZONE z.tz)::date
    FROM public.attendance_events AS a
    JOIN public.members AS m ON m.id = a.member_id AND m.user_id = p_user
    JOIN zones AS z ON z.tenant_id = a.tenant_id
    WHERE a.status = 'accepted' AND a.direction IN ('check_in', 'access')
      AND a.occurred_at >= (p_from - 1)::timestamp AT TIME ZONE 'UTC'
      AND a.occurred_at < (p_to + 2)::timestamp AT TIME ZONE 'UTC'
  ),
  -- What a watch or a band recorded: one more workout on the day, however many there are,
  -- unless it is the session that was logged here as well.
  watched AS (
    SELECT DISTINCT h.day AS d FROM public.fitness_health_workouts AS h
    WHERE h.user_id = p_user AND h.day BETWEEN p_from AND p_to AND h.hidden_at IS NULL AND NOT (SELECT public.from_ai_app())
      AND public.fitness_health_counts(h.kind, h.duration_min) AND h.imported_at::date <= h.day + 7
      AND NOT EXISTS (
        SELECT 1 FROM public.fitness_workouts AS w
        WHERE w.performed_on = h.day AND w.created_at::date <= w.performed_on + 7
          AND (w.user_id = p_user OR w.member_id IN (SELECT m.id FROM public.members AS m WHERE m.user_id = p_user))
          AND public.fitness_health_same(h.kind, w.id)
      )
  ),
  counted AS (
    SELECT x.d, sum(x.n)::integer AS n
    FROM (SELECT l.d, l.n FROM logged AS l UNION ALL SELECT w.d, 1 FROM watched AS w) AS x
    GROUP BY x.d
  )
  SELECT c.d, c.n FROM counted AS c
  UNION ALL
  SELECT k.d, 1 FROM marked AS k
  WHERE k.d BETWEEN p_from AND p_to AND NOT EXISTS (SELECT 1 FROM counted AS c WHERE c.d = k.d);
$function$;

CREATE OR REPLACE FUNCTION public.friend_active_days(p_user uuid, p_from timestamp with time zone)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT count(DISTINCT (x.created_at AT TIME ZONE 'Asia/Riyadh')::date)::integer
  FROM (
    SELECT f.created_at FROM public.fitness_food AS f WHERE f.user_id = p_user
    UNION ALL SELECT w.created_at FROM public.fitness_workouts AS w WHERE w.user_id = p_user
    UNION ALL SELECT c.created_at FROM public.fitness_checkins AS c WHERE c.user_id = p_user
    -- A watch workout counts on the day it was brought in: ninety days of them at once are one day.
    UNION ALL SELECT h.imported_at FROM public.fitness_health_workouts AS h
              WHERE h.user_id = p_user AND h.hidden_at IS NULL AND public.fitness_health_counts(h.kind, h.duration_min)
  ) AS x
  WHERE x.created_at >= p_from;
$function$;

CREATE OR REPLACE FUNCTION public.member_goals_session_days(p_member members, p_from date, p_to date, p_with_own boolean)
 RETURNS SETOF date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  WITH zone AS MATERIALIZED (
    SELECT public.fitness_time_zone((SELECT gs.metadata #>> '{general,timezone}'
                                     FROM public.gym_settings AS gs WHERE gs.tenant_id = p_member.tenant_id)) AS tz
  )
  SELECT w.performed_on FROM public.fitness_workouts AS w
  WHERE w.member_id = p_member.id AND w.performed_on BETWEEN p_from AND p_to
  UNION
  SELECT w.performed_on FROM public.fitness_workouts AS w
  WHERE p_with_own AND p_member.user_id IS NOT NULL AND w.user_id = p_member.user_id
    AND w.performed_on BETWEEN p_from AND p_to
  UNION
  -- What their watch recorded, while they share their log.
  SELECT h.day FROM public.fitness_health_workouts AS h
  WHERE p_with_own AND p_member.user_id IS NOT NULL AND h.user_id = p_member.user_id AND h.hidden_at IS NULL
    AND h.day BETWEEN p_from AND p_to AND public.fitness_health_counts(h.kind, h.duration_min)
    AND NOT (SELECT public.from_ai_app())
  UNION
  SELECT d FROM (
    SELECT (a.occurred_at AT TIME ZONE z.tz)::date AS d
    FROM public.attendance_events AS a, zone AS z
    WHERE a.member_id = p_member.id AND a.tenant_id = p_member.tenant_id
      AND a.status = 'accepted' AND a.direction IN ('check_in', 'access')
      AND a.occurred_at >= (p_from - 1)::timestamp AT TIME ZONE 'UTC'
      AND a.occurred_at < (p_to + 2)::timestamp AT TIME ZONE 'UTC'
  ) AS v
  WHERE v.d BETWEEN p_from AND p_to;
$function$;

CREATE OR REPLACE FUNCTION public.fitness_days(p_user uuid, p_member_ids uuid[], p_from date, p_to date, p_with_own boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- From Apple Health: the workouts to add to the ones logged, the steps and the active energy.
  health AS (
    SELECT e.day, e.workouts, e.burned FROM public.fitness_health_extra(p_user, p_member_ids, p_from, p_to) AS e
    WHERE p_with_own
  ),
  moved AS (
    SELECT x.day, x.steps, x.active_kcal FROM public.fitness_health_days AS x
    WHERE p_with_own AND x.user_id = p_user AND x.day BETWEEN p_from AND p_to AND NOT (SELECT public.from_ai_app())
  ),
  water AS (
    SELECT x.day, x.ml FROM public.fitness_water AS x
    WHERE p_with_own AND x.user_id = p_user AND x.day BETWEEN p_from AND p_to
  ),
  weights AS (
    SELECT x.day, x.weight_kg FROM public.fitness_weighed(p_user) AS x
    WHERE p_with_own AND x.day BETWEEN p_from AND p_to
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'day', d.day,
    'calories', COALESCE(food.calories, 0),
    'protein_g', COALESCE(food.protein_g, 0),
    'carbs_g', COALESCE(food.carbs_g, 0),
    'fat_g', COALESCE(food.fat_g, 0),
    'food_entries', COALESCE(food.entries, 0),
    'workouts', COALESCE(work.workouts, 0) + COALESCE(health.workouts, 0),
    'sets', COALESCE(work.sets, 0),
    'burned', COALESCE(work.burned, 0) + COALESCE(health.burned, 0),
    'water_ml', COALESCE(water.ml, 0),
    'weight_kg', weights.weight_kg,
    'steps', moved.steps,
    'active_kcal', moved.active_kcal
  ) ORDER BY d.day), '[]'::jsonb)
  FROM days AS d
  LEFT JOIN food ON food.day = d.day
  LEFT JOIN work ON work.day = d.day
  LEFT JOIN health ON health.day = d.day
  LEFT JOIN moved ON moved.day = d.day
  LEFT JOIN water ON water.day = d.day
  LEFT JOIN weights ON weights.day = d.day;
$function$;

CREATE OR REPLACE FUNCTION public.portal_fitness_weeks(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      ),
      health AS (
        SELECT date_trunc('week', e.day)::date AS week, sum(e.workouts)::integer AS workouts, sum(e.burned)::integer AS burned
        FROM public.fitness_health_extra(v_user, ARRAY(SELECT m.id FROM public.members AS m WHERE m.user_id = v_user), v_from, v_to) AS e
        GROUP BY 1
      )
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'week', wk.week,
        'food_days', COALESCE(food.days, 0),
        'avg_calories', food.calories,
        'avg_protein_g', food.protein_g,
        'avg_carbs_g', food.carbs_g,
        'avg_fat_g', food.fat_g,
        'workouts', COALESCE(work.workouts, 0) + COALESCE(health.workouts, 0),
        'sets', COALESCE(work.sets, 0),
        'burned', COALESCE(work.burned, 0) + COALESCE(health.burned, 0)
      ) ORDER BY wk.week), '[]'::jsonb)
      FROM weeks AS wk
      LEFT JOIN food ON food.week = wk.week
      LEFT JOIN work ON work.week = wk.week
      LEFT JOIN health ON health.week = wk.week
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.portal_week_summary(p_week_start date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
                   AND (w.user_id = v_user OR w.member_id IN (SELECT m.id FROM public.members AS m WHERE m.user_id = v_user)))
                + (SELECT COALESCE(sum(e.workouts), 0)
                   FROM public.fitness_health_extra(v_user, ARRAY(SELECT m.id FROM public.members AS m WHERE m.user_id = v_user), v_ws, v_we) AS e),
      -- Days with a workout, a check-in or a gym visit (as progress counts them).
      'active_days', (SELECT count(DISTINCT d.day) FROM public.fitness_workout_days(v_user, v_ws, v_we) AS d),
      'weekly_goal', v_goal.weekly_workouts,
      'training_days', v_profile.training_days
    ),
    'weight', jsonb_build_object(
      'weigh_ins', (SELECT count(*) FROM public.fitness_weighed(v_user) AS w WHERE w.day BETWEEN v_ws AND v_we),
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
    -- From Apple Health, on the days it has them.
    'steps', (
      SELECT CASE WHEN count(*) > 0 THEN jsonb_build_object(
        'days', count(*), 'avg', round(avg(h.steps))::integer, 'target', v_goal.steps_target,
        'days_at_target', CASE WHEN v_goal.steps_target IS NOT NULL THEN count(*) FILTER (WHERE h.steps >= v_goal.steps_target) END) END
      FROM public.fitness_health_days AS h
      WHERE h.user_id = v_user AND h.day BETWEEN v_ws AND v_we AND h.steps IS NOT NULL AND NOT (SELECT public.from_ai_app())
    ),
    'health_left_out', public.fitness_health_left_out(v_user),
    'prs', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('exercise', p.exercise, 'day', p.day, 'weight_kg', p.weight_kg, 'reps', p.reps)
                       ORDER BY p.day, p.exercise)
      FROM public.fitness_prs(v_user) AS p WHERE p.day BETWEEN v_ws AND v_we
    ), '[]'::jsonb),
    'goal', public.fitness_goal_progress(v_user, least(current_date, v_we)),
    'checkin', CASE WHEN v_we < current_date THEN public.fitness_week_checkin(v_user, v_ws) END
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.portal_fitness_day(p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    'steps_target', v_goal.steps_target,
    'water_ml', COALESCE((SELECT w.ml FROM public.fitness_water AS w WHERE w.user_id = v_user AND w.day = p_day), 0),
    'weight', (SELECT jsonb_build_object('weight_kg', d.weight_kg, 'body_fat_pct', d.body_fat_pct, 'trend_kg', d.trend_kg,
                                          'source', (SELECT w.source FROM public.fitness_weights AS w WHERE w.user_id = v_user AND w.day = p_day))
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
    'health', public.fitness_health_day(v_user, p_day),
    'health_left_out', public.fitness_health_left_out(v_user),
    'shared_member_ids', COALESCE((
      SELECT jsonb_agg(s.member_id ORDER BY s.created_at)
      FROM public.fitness_shares AS s
      JOIN public.members AS m ON m.id = s.member_id AND m.user_id = s.user_id
      WHERE s.user_id = v_user
    ), '[]'::jsonb)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.portal_progress(p_today date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    -- The days behind those two counts, so that the ticks and the number cannot disagree.
    'week_days', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('day', a.d, 'workouts', COALESCE(w.n, 0)) ORDER BY a.d)
      FROM unnest(f.active_days) AS a(d)
      LEFT JOIN unnest(f.workout_days, f.workout_counts) AS w(d, n) ON w.d = a.d
      WHERE a.d BETWEEN v_week_start AND v_today
    ), '[]'::jsonb),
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
    'goal', public.fitness_goal_progress(v_user, v_today),
    'health_left_out', public.fitness_health_left_out(v_user)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.member_fitness(p_member_id uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
  v_tenant_name text;
  v_shared boolean;
  v_goal public.fitness_goals;
  v_profile public.fitness_profiles;
  v_goal_progress jsonb;
BEGIN
  PERFORM public.fitness_check_range(p_from, p_to);
  SELECT t.name INTO v_tenant_name FROM public.tenants AS t WHERE t.id = v_member.tenant_id;
  v_shared := public.member_goals_shared(v_member);
  IF v_shared THEN
    SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_member.user_id;
    SELECT * INTO v_profile FROM public.fitness_profiles AS p WHERE p.user_id = v_member.user_id;
    -- A planned pace of zero, or 'steady' / 'drifting', on a goal to lose or gain
    -- weight only happens under maintenance (under 18, pregnant or nursing), which
    -- would tell staff of a pregnancy. The planned pace is left out, and that status
    -- reads as none.
    v_goal_progress := public.fitness_goal_progress(v_member.user_id, current_date) - 'planned_rate_kg';
    IF v_goal.goal_type IN ('lose_weight', 'gain_muscle') AND v_goal_progress ->> 'status' IN ('steady', 'drifting') THEN
      v_goal_progress := v_goal_progress || '{"status": null}'::jsonb;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'member_id', v_member.id,
    'linked', v_member.user_id IS NOT NULL,
    'shared', v_shared,
    'calorie_target', v_goal.calorie_target,
    'protein_target_g', v_goal.protein_target_g,
    'carbs_target_g', v_goal.carbs_target_g,
    'fat_target_g', v_goal.fat_target_g,
    -- What the customer told the app about themselves: the age, never the
    -- birth date; nothing about pregnancy.
    'profile', CASE WHEN v_shared AND v_profile.user_id IS NOT NULL THEN jsonb_build_object(
      'sex', v_profile.sex,
      'age', public.fitness_age(v_profile.birth_date),
      'height_cm', v_profile.height_cm,
      'activity_level', v_profile.activity_level,
      'experience', v_profile.experience,
      'training_days', v_profile.training_days,
      'session_minutes', v_profile.session_minutes,
      'equipment', to_jsonb(v_profile.equipment),
      'location', v_profile.location
    ) END,
    'goal', CASE WHEN v_shared THEN public.fitness_goal_json(v_goal) END,
    'goal_progress', v_goal_progress,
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
    -- What their watch or band recorded, through Apple Health: part of the log they share.
    'health', CASE WHEN v_shared THEN jsonb_build_object(
      'steps_target', v_goal.steps_target,
      'workouts', public.fitness_health_json(v_member.user_id, ARRAY[v_member.id], p_from, p_to)
    ) END,
    'food', CASE WHEN v_shared THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id, 'day', f.eaten_on, 'meal', f.meal, 'name', f.name, 'calories', f.calories,
        'protein_g', f.protein_g, 'carbs_g', f.carbs_g, 'fat_g', f.fat_g
      ) ORDER BY f.eaten_on DESC, f.created_at)
      FROM public.fitness_food AS f
      WHERE f.user_id = v_member.user_id AND f.eaten_on BETWEEN p_from AND p_to
    ), '[]'::jsonb) ELSE '[]'::jsonb END,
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
$function$;

-- The person's own copy of everything. An AI app has the tools it was given, never this.
CREATE OR REPLACE FUNCTION public.portal_export()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_account jsonb;
  v_fitness jsonb;
  v_businesses jsonb;
  v_communities jsonb;
BEGIN
  IF v_user IS NULL OR public.from_ai_app() THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'email', u.email,
    'name', COALESCE(u.raw_user_meta_data ->> 'name', u.raw_user_meta_data ->> 'full_name'),
    'created_at', u.created_at,
    'personal_tracking', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('status', e.status, 'product', e.product_id, 'store', e.store,
                                          'purchased_at', e.purchased_at, 'expires_at', e.expires_at,
                                          'billing_period', e.billing_period, 'free_trial', e.is_trial,
                                          'cancel_at', e.cancel_at))
      FROM public.app_entitlements AS e WHERE e.user_id = v_user), '[]'::jsonb),
    'free_tracking', (SELECT jsonb_build_object('since', g.created_at, 'until', g.until)
                      FROM public.platform_tracking_grants AS g WHERE g.user_id = v_user)
  ) INTO v_account
  FROM auth.users AS u WHERE u.id = v_user;

  v_fitness := jsonb_build_object(
    'profile', (SELECT to_jsonb(p) - 'user_id' FROM public.fitness_profiles AS p WHERE p.user_id = v_user),
    'goal', (SELECT to_jsonb(g) - 'user_id' FROM public.fitness_goals AS g WHERE g.user_id = v_user),
    'goal_history', COALESCE((SELECT jsonb_agg(to_jsonb(h) - 'user_id' - 'id' ORDER BY h.created_at)
      FROM public.fitness_goal_history AS h WHERE h.user_id = v_user), '[]'::jsonb),
    'weekly_goals', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.week_start)
      FROM public.fitness_goal_weeks AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'weekly_check_ins', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.week_start)
      FROM public.fitness_checkin_weeks AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'daily_check_ins', COALESCE((SELECT jsonb_agg(to_jsonb(c) - 'user_id' ORDER BY c.day)
      FROM public.fitness_checkins AS c WHERE c.user_id = v_user), '[]'::jsonb),
    'weights', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.day)
      FROM public.fitness_weights AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'measurements', COALESCE((SELECT jsonb_agg(to_jsonb(m) - 'user_id' ORDER BY m.day)
      FROM public.fitness_measurements AS m WHERE m.user_id = v_user), '[]'::jsonb),
    'water', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.day)
      FROM public.fitness_water AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'food', COALESCE((SELECT jsonb_agg(to_jsonb(f) - 'user_id' - 'id' ORDER BY f.eaten_on, f.created_at)
      FROM public.fitness_food AS f WHERE f.user_id = v_user), '[]'::jsonb),
    'saved_meals', COALESCE((SELECT jsonb_agg(to_jsonb(m) - 'user_id' - 'id' ORDER BY m.created_at)
      FROM public.fitness_meals AS m WHERE m.user_id = v_user), '[]'::jsonb),
    -- Their own workouts, and the sessions a gym or coach logged for them.
    'workouts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'day', w.performed_on, 'title', w.title, 'notes', w.notes, 'duration_min', w.duration_min,
        'calories_burned', w.calories_burned, 'logged_by', w.business, 'created_at', w.created_at,
        'sets', COALESCE((SELECT jsonb_agg(jsonb_build_object('exercise', s.exercise, 'reps', s.reps, 'weight_kg', s.weight_kg,
                                                     'rpe', s.rpe, 'warmup', s.warmup, 'note', s.note, 'swapped_from', s.swapped_from) ORDER BY s.position)
                          FROM public.fitness_sets AS s WHERE s.workout_id = w.id), '[]'::jsonb)
      ) ORDER BY w.performed_on, w.created_at)
      FROM (
        SELECT x.id, x.performed_on, x.title, x.notes, x.duration_min, x.calories_burned, x.created_at, NULL::text AS business
        FROM public.fitness_workouts AS x WHERE x.user_id = v_user
        UNION ALL
        SELECT x.id, x.performed_on, x.title, x.notes, x.duration_min, x.calories_burned, x.created_at, t.name
        FROM public.fitness_workouts AS x
        JOIN public.members AS m ON m.id = x.member_id AND m.user_id = v_user
        JOIN public.tenants AS t ON t.id = m.tenant_id
      ) AS w), '[]'::jsonb),
    'badges', COALESCE((SELECT jsonb_agg(to_jsonb(b) - 'user_id' ORDER BY b.earned_at, b.badge)
      FROM public.fitness_badges AS b WHERE b.user_id = v_user), '[]'::jsonb)
  );

  v_businesses := jsonb_build_object(
    'memberships', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'business', t.name, 'kind', t.kind,
        'first_name', m.first_name, 'last_name', m.last_name, 'email', m.email, 'phone', m.phone,
        'plan', public.member_plan_name(m), 'membership_status', m.membership_status,
        'join_date', m.join_date, 'expiry_date', m.expiry_date,
        'cancelled_from', m.cancel_at, 'frozen_from', m.freeze_from, 'frozen_until', m.freeze_until,
        -- What happened to the membership; staff notes stay with the business, as elsewhere.
        'history', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('event', h.event, 'on', h.effective_on, 'until', h.until_on, 'days', h.days,
                                              'reason', h.reason, 'recorded_at', h.created_at) ORDER BY h.created_at)
          FROM public.member_status_history AS h WHERE h.member_id = m.id), '[]'::jsonb),
        'reminders_on', m.reminders_ok,
        'messages', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('title', d.title, 'message', d.body, 'sent_at', d.sent_at,
                                              'sent_by', CASE d.channel WHEN 'staff' THEN 'whatsapp' ELSE d.channel END) ORDER BY d.sent_at)
          FROM public.automation_deliveries AS d WHERE d.member_id = m.id AND d.status IN ('sent', 'done')), '[]'::jsonb),
        'coach', (SELECT concat_ws(' ', tr.first_name, tr.last_name) FROM public.trainers AS tr WHERE tr.id = m.trainer_id),
        'log_shared_since', (SELECT s.created_at FROM public.fitness_shares AS s WHERE s.member_id = m.id AND s.user_id = v_user),
        'bookings', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('class', c.name, 'starts_at', c.start_time, 'status', b.status,
                                              'checked_in_at', b.check_in_time, 'checked_out_at', b.check_out_time,
                                              'cancelled_late', COALESCE(b.status = 'cancelled' AND b.metadata ->> 'late_cancel' = 'true', false))
                           ORDER BY COALESCE(c.start_time, b.check_in_time, b.created_at))
          FROM public.class_bookings AS b LEFT JOIN public.classes AS c ON c.id = b.class_id
          WHERE b.member_id = m.id), '[]'::jsonb),
        'waitlists', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('class', c.name, 'starts_at', c.start_time, 'status', w.status, 'joined_at', w.created_at)
                           ORDER BY w.created_at)
          FROM public.class_waitlist AS w LEFT JOIN public.classes AS c ON c.id = w.class_id
          WHERE w.member_id = m.id), '[]'::jsonb),
        'visits', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('at', a.occurred_at, 'direction', a.direction, 'method', a.method, 'status', a.status)
                           ORDER BY a.occurred_at)
          FROM public.attendance_events AS a WHERE a.member_id = m.id), '[]'::jsonb),
        'invoices', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'number', i.metadata ->> 'invoice_number', 'type', i.type, 'status', i.status,
            'issued', COALESCE(i.issue_date, i.created_at::date), 'due_date', i.due_date, 'paid_date', i.paid_date,
            'total', COALESCE(i.total, i.amount), 'paid_amount', COALESCE(i.paid_amount, 0), 'currency', i.currency)
            ORDER BY COALESCE(i.issue_date, i.created_at::date), i.created_at)
          FROM public.invoices AS i WHERE i.member_id = m.id AND i.status <> 'draft'), '[]'::jsonb),
        'purchases', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'number', s.sale_number, 'bought_at', s.created_at, 'status', s.status, 'total', s.total, 'currency', s.currency,
            'payment_method', s.payment_method,
            'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('product', i.product_name, 'quantity', i.quantity,
                                                                   'returned', i.returned_quantity, 'total', i.line_total) ORDER BY i.product_name, i.id)
                               FROM public.pos_sale_items AS i WHERE i.sale_id = s.id), '[]'::jsonb)
          ) ORDER BY s.created_at)
          FROM public.pos_sales AS s WHERE s.member_id = m.id), '[]'::jsonb),
        'goals', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'goal_type', g.goal_type, 'start_weight_kg', g.start_weight_kg, 'target_weight_kg', g.target_weight_kg,
            'target_date', g.target_date, 'weekly_sessions_target', g.weekly_sessions_target, 'notes', g.notes,
            'status', g.status, 'started_on', g.started_on, 'ended_on', g.ended_on) ORDER BY g.started_on, g.created_at)
          FROM public.member_main_goals AS g WHERE g.member_id = m.id), '[]'::jsonb),
        'measurements', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('day', x.measured_on, 'what', x.what, 'value', x.value, 'unit', x.unit,
                                              'source', r.source, 'note', r.note) ORDER BY x.measured_on, x.what)
          FROM public.client_measurements(m.id) AS x LEFT JOIN public.member_measurements AS r ON r.id = x.id), '[]'::jsonb),
        -- The client file (20261228090000): what the customer can see or filled in. The
        -- coach's notes, injury log and photos are the business's own records.
        'targets', (SELECT COALESCE(jsonb_agg(g - 'id'), '[]'::jsonb) FROM jsonb_array_elements(public.client_goals_json(m.id)) AS g),
        'questionnaire', (SELECT jsonb_build_object('answers', f.parq, 'detail', f.parq_detail, 'answered_at', f.parq_at, 'cleared_on', f.parq_cleared_on)
                          FROM public.member_files AS f WHERE f.member_id = m.id AND f.parq IS NOT NULL),
        'waiver', (SELECT jsonb_build_object('text', f.waiver_text, 'signed_as', f.waiver_name, 'signed_at', f.waiver_at)
                   FROM public.member_files AS f WHERE f.member_id = m.id AND f.waiver_at IS NOT NULL),
        'programmes', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'name', p.name, 'description', p.description, 'plan', p.blocks, 'starts_on', pa.starts_on, 'ended_at', pa.ended_at,
            'sessions_done', COALESCE((SELECT jsonb_agg(jsonb_build_object('day', d.done_on, 'session', d.day_name) ORDER BY d.position)
                                       FROM public.programme_completions AS d WHERE d.assignment_id = pa.id), '[]'::jsonb)
          ) ORDER BY pa.starts_on, pa.created_at)
          FROM public.programme_assignments AS pa JOIN public.programmes AS p ON p.id = pa.programme_id
          WHERE pa.member_id = m.id), '[]'::jsonb),
        'enquiry', (SELECT jsonb_build_object('first_name', l.first_name, 'last_name', l.last_name, 'phone', l.phone, 'email', l.email,
                                              'heard_from', l.source, 'asked_at', l.created_at)
                    FROM public.leads AS l WHERE l.member_id = m.id ORDER BY l.created_at LIMIT 1),
        'promo_codes', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('code', c.code, 'amount_off', u.amount_off, 'used_at', u.used_at) ORDER BY u.used_at)
          FROM public.promo_code_uses AS u JOIN public.promo_codes AS c ON c.id = u.promo_code_id WHERE u.member_id = m.id), '[]'::jsonb),
        'requests', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('kind', r.kind, 'note', r.note, 'promo_code', r.promo_code, 'status', r.status,
                                              'freeze_from', r.freeze_from, 'freeze_until', r.freeze_until,
                                              'response', r.response_note, 'created_at', r.created_at, 'resolved_at', r.resolved_at)
                           ORDER BY r.created_at)
          FROM public.membership_requests AS r WHERE r.member_id = m.id AND r.user_id = v_user), '[]'::jsonb)
      ) ORDER BY t.name, m.id)
      FROM public.members AS m JOIN public.tenants AS t ON t.id = m.tenant_id
      WHERE m.user_id = v_user), '[]'::jsonb),
    'join_requests', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'business', t.name, 'first_name', j.first_name, 'last_name', j.last_name, 'email', j.email, 'phone', j.phone,
        'message', j.message, 'promo_code', j.promo_code, 'status', j.status, 'response', j.response_note,
        'created_at', j.created_at, 'resolved_at', j.resolved_at) ORDER BY j.created_at)
      FROM public.join_requests AS j JOIN public.tenants AS t ON t.id = j.tenant_id
      WHERE j.user_id = v_user), '[]'::jsonb),
    'ratings', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('business', t.name, 'stars', r.rating, 'updated_at', r.updated_at) ORDER BY r.created_at)
      FROM public.marketplace_ratings AS r JOIN public.tenants AS t ON t.id = r.tenant_id
      WHERE r.user_id = v_user), '[]'::jsonb)
  );

  v_communities := jsonb_build_object(
    'communities', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'role', m.role, 'joined_at', m.joined_at) ORDER BY m.joined_at)
      FROM public.community_members AS m JOIN public.communities AS c ON c.id = m.community_id
      WHERE m.user_id = v_user), '[]'::jsonb),
    'posts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'community', c.name, 'kind', p.kind, 'title', p.title, 'body', p.body, 'starts_at', p.starts_at,
        'ends_at', p.ends_at, 'location', p.location, 'created_at', p.created_at) ORDER BY p.created_at)
      FROM public.community_posts AS p JOIN public.communities AS c ON c.id = p.community_id
      WHERE p.author_id = v_user), '[]'::jsonb),
    'reactions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'post', p.title, 'reaction', r.emoji, 'created_at', r.created_at) ORDER BY r.created_at)
      FROM public.community_reactions AS r
      JOIN public.community_posts AS p ON p.id = r.post_id JOIN public.communities AS c ON c.id = p.community_id
      WHERE r.user_id = v_user), '[]'::jsonb),
    'events', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'event', p.title, 'starts_at', p.starts_at,
                                          'answer', r.status, 'created_at', r.created_at) ORDER BY r.created_at)
      FROM public.community_rsvps AS r
      JOIN public.community_posts AS p ON p.id = r.post_id JOIN public.communities AS c ON c.id = p.community_id
      WHERE r.user_id = v_user), '[]'::jsonb),
    'challenges', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'challenge', ch.title, 'starts_on', ch.starts_on,
                                          'ends_on', ch.ends_on, 'name_shown', e.show_name, 'joined_at', e.joined_at) ORDER BY e.joined_at)
      FROM public.community_challenge_entries AS e
      JOIN public.community_challenges AS ch ON ch.id = e.challenge_id JOIN public.communities AS c ON c.id = ch.community_id
      WHERE e.user_id = v_user), '[]'::jsonb),
    'reports', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('reason', r.reason, 'note', r.note, 'created_at', r.created_at) ORDER BY r.created_at)
      FROM public.community_reports AS r WHERE r.reporter_id = v_user), '[]'::jsonb)
  );

  RETURN jsonb_build_object(
    'exported_at', now(),
    'account', v_account,
    'fitness', v_fitness,
    'businesses', v_businesses,
    'community', v_communities
  ) || public.portal_export_more(v_user);
END;
$function$;

CREATE OR REPLACE FUNCTION public.portal_export_more(p_user uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'apple_health', public.fitness_health_export(p_user),
    'notifications', jsonb_build_object(
      'phones', COALESCE((SELECT jsonb_agg(jsonb_build_object('language', d.language, 'time_zone', d.timezone, 'app_version', d.app_version,
                                                              'added_at', d.created_at, 'last_seen_at', d.seen_at) ORDER BY d.created_at)
                          FROM public.push_devices AS d WHERE d.user_id = p_user), '[]'::jsonb),
      'switched_off', COALESCE((SELECT to_jsonb(s.muted) FROM public.push_preferences AS s WHERE s.user_id = p_user), '[]'::jsonb),
      'received', COALESCE((SELECT jsonb_agg(jsonb_build_object('title', n.title_en, 'text', n.body_en, 'at', n.created_at, 'read_at', n.read_at,
                                                                'sent_to_phone', n.push = 'sent') ORDER BY n.created_at)
                            FROM public.notices_of(p_user) AS n), '[]'::jsonb)),
    'page_enquiries', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('business', t.name, 'message', l.message, 'plan', p.name, 'class', c.name, 'came_from', l.source, 'asked_at', l.created_at) ORDER BY l.created_at)
      FROM public.leads AS l
      JOIN public.members AS m ON m.id = l.member_id AND m.user_id = p_user
      JOIN public.tenants AS t ON t.id = l.tenant_id
      LEFT JOIN public.plans AS p ON p.id = l.plan_id
      LEFT JOIN public.classes AS c ON c.id = l.class_id
      WHERE l.from_page), '[]'::jsonb),
    'friend_invites', jsonb_build_object(
      'your_code', (SELECT c.code FROM public.friend_codes AS c WHERE c.user_id = p_user),
      'came_from_a_friend_at', (SELECT i.joined_at FROM public.friend_invites AS i WHERE i.friend_id = p_user),
      'friends_joined', COALESCE((SELECT jsonb_agg(jsonb_build_object('joined_at', i.joined_at, 'under_way_at', i.active_at) ORDER BY i.joined_at)
                                  FROM public.friend_invites AS i WHERE i.inviter_id = p_user), '[]'::jsonb),
      'free_days', COALESCE((SELECT jsonb_agg(jsonb_build_object('for', d.reason, 'days', d.days, 'earned_at', d.earned_at, 'starts_at', d.starts_at, 'ends_at', d.ends_at) ORDER BY d.earned_at)
                             FROM public.friend_days AS d WHERE d.user_id = p_user), '[]'::jsonb)));
$function$;

-- ---------------------------------------------------------------------------
-- 6. What the app calls
-- ---------------------------------------------------------------------------

-- Whether Apple Health is connected and what came in.
CREATE FUNCTION public.portal_health_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_link public.fitness_health_links;
BEGIN
  IF public.from_ai_app() THEN
    RAISE EXCEPTION 'Apple Health is only read by the MTDRB Go app' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_link FROM public.fitness_health_links AS l WHERE l.user_id = v_user;
  RETURN jsonb_build_object(
    'connected', v_link.user_id IS NOT NULL AND v_link.ended_at IS NULL,
    'connected_at', v_link.connected_at,
    'synced_at', v_link.synced_at,
    'days', (SELECT count(*) FROM public.fitness_health_days AS d
             WHERE d.user_id = v_user AND (d.steps IS NOT NULL OR d.active_kcal IS NOT NULL)),
    'workouts', (SELECT count(*) FROM public.fitness_health_workouts AS w WHERE w.user_id = v_user AND w.hidden_at IS NULL),
    'weigh_ins', (SELECT count(*) FROM public.fitness_weights AS w WHERE w.user_id = v_user AND w.source = 'health'),
    -- Weigh-ins are part of the personal tracker; the rest is free.
    'weights_locked', public.fitness_tracking_via(v_user) IS NULL
  );
END;
$$;

-- What the phone read, for the days from p_from to p_to. Called when the app is opened and
-- when somebody connects (p_connect); a phone that asks after they stopped on another one
-- changes nothing, and learns from the answer that it should stop as well.
--   p_days      [{day, steps, active_kcal}]
--   p_workouts  [{id, day, kind, source, started_at, duration_min, calories, distance_m}]
--   p_weights   [{day, weight_kg}]
-- A figure that is missing keeps what was there. A workout or a weigh-in that is missing was
-- deleted in Apple Health and goes here too, but only when the phone read some: with reading
-- switched off, Apple Health looks empty.
CREATE FUNCTION public.portal_health_sync(
  p_from date, p_to date, p_days jsonb, p_workouts jsonb, p_weights jsonb, p_connect boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_ids text[];
  v_days date[];
  v_kg numeric[];
  v_rows integer;
  v_weighed boolean := false;
BEGIN
  IF public.from_ai_app() THEN
    RAISE EXCEPTION 'Apple Health is only read by the MTDRB Go app' USING ERRCODE = '42501';
  END IF;
  PERFORM public.fitness_check_range(p_from, p_to);
  PERFORM public.fitness_check_day(p_to);
  p_days := COALESCE(p_days, '[]'::jsonb);
  p_workouts := COALESCE(p_workouts, '[]'::jsonb);
  p_weights := COALESCE(p_weights, '[]'::jsonb);
  IF jsonb_typeof(p_days) <> 'array' OR jsonb_typeof(p_workouts) <> 'array' OR jsonb_typeof(p_weights) <> 'array' THEN
    RAISE EXCEPTION 'Send the days, the workouts and the weigh-ins as lists' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_days) > 93 OR jsonb_array_length(p_weights) > 93 OR jsonb_array_length(p_workouts) > 500 THEN
    RAISE EXCEPTION 'That is more than one update can hold' USING ERRCODE = '54000';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);
  -- Two updates at once (the app opened on a phone and an iPad) take turns.
  PERFORM pg_advisory_xact_lock(hashtextextended('fitness_health:' || v_user::text, 0));

  IF COALESCE(p_connect, false) THEN
    INSERT INTO public.fitness_health_links AS l (user_id) VALUES (v_user)
    ON CONFLICT (user_id) DO UPDATE SET
      connected_at = CASE WHEN l.ended_at IS NULL THEN l.connected_at ELSE now() END, ended_at = NULL, synced_at = now();
  ELSE
    UPDATE public.fitness_health_links AS l SET synced_at = now() WHERE l.user_id = v_user AND l.ended_at IS NULL;
    IF NOT FOUND THEN
      RETURN public.portal_health_status();
    END IF;
  END IF;

  INSERT INTO public.fitness_health_days AS d (user_id, day, steps, active_kcal)
  SELECT v_user, g.day, g.steps, g.active_kcal
  FROM (
    SELECT x.day,
           max(x.steps) FILTER (WHERE x.steps BETWEEN 0 AND 200000) AS steps,
           max(x.active_kcal) FILTER (WHERE x.active_kcal BETWEEN 0 AND 20000) AS active_kcal
    FROM jsonb_to_recordset(p_days) AS x(day date, steps integer, active_kcal integer)
    WHERE x.day BETWEEN p_from AND p_to
    GROUP BY x.day
  ) AS g
  WHERE g.steps IS NOT NULL OR g.active_kcal IS NOT NULL
  ON CONFLICT (user_id, day) DO UPDATE SET
    steps = COALESCE(EXCLUDED.steps, d.steps), active_kcal = COALESCE(EXCLUDED.active_kcal, d.active_kcal), updated_at = now()
  WHERE (COALESCE(EXCLUDED.steps, d.steps), COALESCE(EXCLUDED.active_kcal, d.active_kcal)) IS DISTINCT FROM (d.steps, d.active_kcal);

  WITH given AS (
    SELECT DISTINCT ON (x.id) x.id, x.day, x.kind, left(btrim(COALESCE(x.source, '')), 60) AS source, x.started_at, x.duration_min,
           CASE WHEN x.calories BETWEEN 0 AND 10000 THEN x.calories END AS calories,
           CASE WHEN x.distance_m BETWEEN 0 AND 500000 THEN x.distance_m END AS distance_m
    FROM jsonb_to_recordset(p_workouts)
      AS x(id text, day date, kind text, source text, started_at timestamptz, duration_min integer, calories integer, distance_m integer)
    WHERE char_length(x.id) BETWEEN 8 AND 64 AND x.day BETWEEN p_from AND p_to AND x.kind ~ '^[a-z_]{2,30}$'
      AND x.duration_min BETWEEN 1 AND 1440 AND abs((x.started_at AT TIME ZONE 'UTC')::date - x.day) <= 1
    ORDER BY x.id
  ), written AS (
    INSERT INTO public.fitness_health_workouts AS h (user_id, health_id, day, kind, source, started_at, duration_min, calories, distance_m)
    SELECT v_user, r.id, r.day, r.kind, r.source, r.started_at, r.duration_min::smallint, r.calories, r.distance_m FROM given AS r
    ON CONFLICT (user_id, health_id) DO UPDATE SET
      day = EXCLUDED.day, kind = EXCLUDED.kind, source = EXCLUDED.source, started_at = EXCLUDED.started_at,
      duration_min = EXCLUDED.duration_min, calories = EXCLUDED.calories, distance_m = EXCLUDED.distance_m
    WHERE (h.day, h.kind, h.source, h.started_at, h.duration_min, h.calories, h.distance_m)
      IS DISTINCT FROM (EXCLUDED.day, EXCLUDED.kind, EXCLUDED.source, EXCLUDED.started_at, EXCLUDED.duration_min, EXCLUDED.calories, EXCLUDED.distance_m)
  )
  SELECT array_agg(r.id) INTO v_ids FROM given AS r;
  IF cardinality(v_ids) > 0 THEN
    DELETE FROM public.fitness_health_workouts AS h
    WHERE h.user_id = v_user AND h.day BETWEEN p_from AND p_to AND h.health_id <> ALL (v_ids);
  END IF;

  SELECT array_agg(x.day ORDER BY x.day), array_agg(x.kg ORDER BY x.day) INTO v_days, v_kg
  FROM (
    SELECT DISTINCT ON (w.day) w.day, round(w.weight_kg, 2) AS kg
    FROM jsonb_to_recordset(p_weights) AS w(day date, weight_kg numeric)
    WHERE w.day BETWEEN p_from AND p_to AND w.weight_kg BETWEEN 30 AND 300
    ORDER BY w.day
  ) AS x;
  IF cardinality(v_days) > 0 THEN
    UPDATE public.fitness_weights AS w SET weight_kg = x.kg, updated_at = now()
    FROM unnest(v_days, v_kg) AS x(day, kg)
    WHERE w.user_id = v_user AND w.day = x.day AND w.source = 'health' AND w.weight_kg <> x.kg;
    v_weighed := FOUND;
    DELETE FROM public.fitness_weights AS w
    WHERE w.user_id = v_user AND w.source = 'health' AND w.day BETWEEN p_from AND p_to AND w.day <> ALL (v_days);
    v_weighed := v_weighed OR FOUND;
    IF public.fitness_tracking_via(v_user) IS NOT NULL THEN
      INSERT INTO public.fitness_weights (user_id, day, weight_kg, source)
      SELECT v_user, x.day, x.kg, 'health' FROM unnest(v_days, v_kg) AS x(day, kg)
      WHERE NOT EXISTS (SELECT 1 FROM public.fitness_weights AS w WHERE w.user_id = v_user AND w.day = x.day)
        AND NOT EXISTS (SELECT 1 FROM public.fitness_health_days AS h WHERE h.user_id = v_user AND h.day = x.day AND h.weight_hidden)
      ON CONFLICT (user_id, day) DO NOTHING;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows > 0 THEN
        v_weighed := true;
        UPDATE public.fitness_health_links AS l SET weighed_at = now() WHERE l.user_id = v_user AND l.weighed_at IS NULL;
      END IF;
    END IF;
  END IF;
  IF v_weighed THEN
    PERFORM public.fitness_weight_sync(v_user);
  END IF;
  RETURN public.portal_health_status();
END;
$$;

-- Stop, and with p_forget delete everything that came in. Their goal and targets stay as they
-- are; the profile's weight goes back to the typed weigh-ins' trend, if there are any.
CREATE FUNCTION public.portal_health_disconnect(p_forget boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  IF public.from_ai_app() THEN
    RAISE EXCEPTION 'Apple Health is only read by the MTDRB Go app' USING ERRCODE = '42501';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);
  PERFORM pg_advisory_xact_lock(hashtextextended('fitness_health:' || v_user::text, 0));
  IF COALESCE(p_forget, false) THEN
    DELETE FROM public.fitness_health_workouts AS w WHERE w.user_id = v_user;
    DELETE FROM public.fitness_health_days AS d WHERE d.user_id = v_user;
    DELETE FROM public.fitness_weights AS w WHERE w.user_id = v_user AND w.source = 'health';
    IF FOUND THEN
      PERFORM public.fitness_weight_sync(v_user);
    END IF;
    -- After a weigh-in the line stays, with its dates only: the profile's weight can still be one.
    DELETE FROM public.fitness_health_links AS l WHERE l.user_id = v_user AND l.weighed_at IS NULL;
  END IF;
  UPDATE public.fitness_health_links AS l SET ended_at = now() WHERE l.user_id = v_user AND l.ended_at IS NULL;
  RETURN public.portal_health_status();
END;
$$;

-- Take one workout out of MTDRB Go. It stays in Apple Health, and is not brought in again.
CREATE FUNCTION public.portal_health_workout_remove(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  IF public.from_ai_app() THEN
    RAISE EXCEPTION 'Apple Health is only read by the MTDRB Go app' USING ERRCODE = '42501';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);
  UPDATE public.fitness_health_workouts AS w SET hidden_at = now()
  WHERE w.id = p_id AND w.user_id = v_user AND w.hidden_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workout not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Who may call what
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.fitness_health_counts(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_health_same(text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_health_left_out(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_weighed(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_weight_series(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_weight_days(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_weight_known(uuid, numeric, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_targets_shown(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_health_sessions(uuid, uuid[], date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_health_extra(uuid, uuid[], date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_health_json(uuid, uuid[], date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_health_day(uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_health_export(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_health_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_health_sync(date, date, jsonb, jsonb, jsonb, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_health_disconnect(boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_health_workout_remove(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_health_status() TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_health_sync(date, date, jsonb, jsonb, jsonb, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_health_disconnect(boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_health_workout_remove(uuid) TO authenticated;

COMMIT;
