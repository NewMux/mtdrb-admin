-- Body tracking review fixes (20261230090000_body_tracking.sql).
--
--   * Two requests adding the same new day at once (two quick taps on +250 ml,
--     or the app and the AI connector together) both found no row and both
--     inserted, so one failed with a duplicate-key error and the glass was
--     lost. portal_weight_log, portal_measurements_save and portal_water_add
--     now treat that as the correction it is (the row is still created through
--     the gated INSERT; only the loser of the race turns into an UPDATE).
--   * portal_week_checkin_decide answered twice at the same moment raised a
--     duplicate-key error; it now says the week is already answered.
--   * Accepting a check-in switched targets to 'manual' and froze the water
--     target that 'auto' had worked out from the weight at the time; it now
--     keeps following the weight (35 ml per kg) unless the person chose it.

BEGIN;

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
    BEGIN
      INSERT INTO public.fitness_weights (user_id, day, weight_kg, body_fat_pct)
      VALUES (v_user, p_day, round(p_weight_kg, 2), round(p_body_fat_pct, 1));
    EXCEPTION WHEN unique_violation THEN
      -- Another request added the day meanwhile: this one corrects it.
      UPDATE public.fitness_weights AS w
      SET weight_kg = round(p_weight_kg, 2), body_fat_pct = round(p_body_fat_pct, 1), source = 'manual', updated_at = now()
      WHERE w.user_id = v_user AND w.day = p_day;
    END;
  END IF;

  PERFORM public.fitness_weight_sync(v_user);
  RETURN public.fitness_weight_status(v_user) || jsonb_build_object('goal', public.fitness_goal_progress(v_user, current_date));
END;
$$;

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
    BEGIN
      INSERT INTO public.fitness_measurements (user_id, day, waist_cm, hips_cm, chest_cm, neck_cm, arm_cm, thigh_cm, body_fat_pct)
      VALUES (v_user, p_day, round(p_waist_cm, 1), round(p_hips_cm, 1), round(p_chest_cm, 1), round(p_neck_cm, 1),
              round(p_arm_cm, 1), round(p_thigh_cm, 1), round(p_body_fat_pct, 1))
      RETURNING * INTO v_row;
    EXCEPTION WHEN unique_violation THEN
      UPDATE public.fitness_measurements AS m
      SET waist_cm = round(p_waist_cm, 1), hips_cm = round(p_hips_cm, 1), chest_cm = round(p_chest_cm, 1),
          neck_cm = round(p_neck_cm, 1), arm_cm = round(p_arm_cm, 1), thigh_cm = round(p_thigh_cm, 1),
          body_fat_pct = round(p_body_fat_pct, 1), updated_at = now()
      WHERE m.user_id = v_user AND m.day = p_day
      RETURNING * INTO v_row;
    END;
  END IF;
  SELECT * INTO v_profile FROM public.fitness_profiles AS p WHERE p.user_id = v_user;
  RETURN public.fitness_measurement_json(v_row, v_profile.sex, v_profile.height_cm);
END;
$$;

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
  RETURN jsonb_build_object('day', p_day, 'ml', v_ml, 'target_ml', public.fitness_water_target(v_user));
END;
$$;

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
  v_rows integer;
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
          (v_c ->> 'current_calories')::smallint, p_accept)
  ON CONFLICT (user_id, week_start) DO NOTHING;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    -- A second tap answered it at the same moment.
    RAISE EXCEPTION 'This week''s check-in is already answered' USING ERRCODE = '22023';
  END IF;

  IF p_accept THEN
    SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_user;
    v_goal.calorie_target := (v_c ->> 'suggested_calories')::smallint;
    v_goal.protein_target_g := (v_c ->> 'protein_g')::smallint;
    v_goal.carbs_target_g := (v_c ->> 'carbs_g')::smallint;
    v_goal.fat_target_g := (v_c ->> 'fat_g')::smallint;
    -- A water target that was the 35 ml per kg worked out for 'auto' targets
    -- keeps following the weight (NULL: fitness_water_target works it out);
    -- one the person chose stays theirs.
    IF v_goal.targets_mode = 'auto' AND (v_goal.targets_weight_kg IS NULL
         OR v_goal.water_target_ml = least(6000, greatest(1000, round(35 * v_goal.targets_weight_kg / 50) * 50))) THEN
      v_goal.water_target_ml := NULL;
    END IF;
    v_goal.targets_mode := 'manual';
    v_goal.targets_weight_kg := NULL;
    PERFORM public.fitness_goal_write(v_user, v_goal, 'checkin');
  END IF;
  RETURN public.portal_week_summary(v_ws);
END;
$$;

REVOKE ALL ON FUNCTION public.portal_weight_log(date, numeric, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_measurements_save(date, numeric, numeric, numeric, numeric, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_water_add(date, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_week_checkin_decide(date, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_weight_log(date, numeric, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_measurements_save(date, numeric, numeric, numeric, numeric, numeric, numeric, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_water_add(date, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_week_checkin_decide(date, boolean) TO authenticated;

COMMIT;
