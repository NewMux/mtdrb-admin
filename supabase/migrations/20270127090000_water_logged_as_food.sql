-- Water logged as food counts as water.
--
-- "Add food", Log by chat and the AI connector can all log a glass of water as food (0 kcal, in ml).
-- It showed under its meal, but the day's water stayed at 0, because that was only what the water
-- buttons had added (fitness_water).
--
-- Now a day's water is both, worked out by fitness_water_days() from the entries themselves, so
-- changing or deleting the entry changes the water too and nothing is counted twice. An entry counts
-- when it is only water: a soup or a shake made with water does not.
--
-- CREATE OR REPLACE keeps who may call each of the functions below. Tests: body_tracking.test.sql.

-- Plain, mineral or sparkling water by its name and its 0 kcal. The words are split on spaces and
-- punctuation rather than by \m and \M, which depend on the database's locale for Arabic.
CREATE FUNCTION public.fitness_is_water(p_name text, p_kcal numeric)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT COALESCE(p_kcal = 0 AND x.words && ARRAY['water', 'ماء', 'الماء', 'مياه', 'المياه', 'ماي', 'مويه', 'موية', 'ميه', 'مية']
                  AND NOT x.words && ARRAY['rose', 'blossom', 'ورد', 'الورد', 'زهر', 'الزهر'], false)
  FROM (SELECT string_to_array(translate(lower(COALESCE(p_name, '')), '.,،()-/&', '        '), ' ') AS words) AS x;
$$;

-- Each day with water: what the water buttons added, what was logged as food, and both together.
CREATE FUNCTION public.fitness_water_days(p_user uuid, p_from date, p_to date)
RETURNS TABLE (day date, own_ml integer, food_ml integer, ml integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT x.day, sum(x.own)::integer, round(sum(x.food))::integer, round(sum(x.own + x.food))::integer
  FROM (
    SELECT w.day, w.ml::numeric AS own, 0::numeric AS food
    FROM public.fitness_water AS w WHERE w.user_id = p_user AND w.day BETWEEN p_from AND p_to
    UNION ALL
    SELECT f.eaten_on, 0, i.ml
    FROM public.fitness_food AS f
    CROSS JOIN LATERAL (
      SELECT sum((e ->> 'amount')::numeric) AS ml, bool_and(public.fitness_is_water(e ->> 'name', (e ->> 'kcal')::numeric)) AS only_water
      FROM jsonb_array_elements(f.ingredients) AS e
    ) AS i
    WHERE f.user_id = p_user AND f.eaten_on BETWEEN p_from AND p_to AND f.calories = 0 AND i.only_water
  ) AS x
  GROUP BY x.day;
$$;

REVOKE ALL ON FUNCTION public.fitness_is_water(text, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_water_days(uuid, date, date) FROM PUBLIC, anon, authenticated;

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
    SELECT x.day, x.ml FROM public.fitness_water_days(p_user, p_from, p_to) AS x
    WHERE p_with_own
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
      FROM public.fitness_water_days(v_user, v_ws, v_we) AS w WHERE w.ml > 0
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
    'water_ml', COALESCE((SELECT w.ml FROM public.fitness_water_days(v_user, p_day, p_day) AS w), 0),
    -- The part logged as food, which only changing or deleting that entry takes back.
    'water_food_ml', COALESCE((SELECT w.food_ml FROM public.fitness_water_days(v_user, p_day, p_day) AS w), 0),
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
      BEGIN
        INSERT INTO public.fitness_water (user_id, day, ml) VALUES (v_user, p_day, least(10000, p_delta_ml))
        RETURNING ml INTO v_ml;
      EXCEPTION WHEN unique_violation THEN
        -- Two quick taps on a new day: the second adds to the first.
        UPDATE public.fitness_water AS w
        SET ml = least(10000, greatest(0, w.ml + p_delta_ml)), updated_at = now()
        WHERE w.user_id = v_user AND w.day = p_day
        RETURNING w.ml INTO v_ml;
      END;
    ELSE
      v_ml := 0;
    END IF;
  END IF;
  -- The day's total, with the water logged as food.
  SELECT w.ml INTO v_ml FROM public.fitness_water_days(v_user, p_day, p_day) AS w;
  RETURN jsonb_build_object('day', p_day, 'ml', COALESCE(v_ml, 0), 'target_ml', public.fitness_water_target(v_user));
END;
$$;
