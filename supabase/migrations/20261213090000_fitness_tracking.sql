-- Rep and calorie tracking for MTDRB Go.
--
-- Two kinds of workout:
--   * personal: a customer logs their own (user_id set). Only they can change it.
--   * coached:  a trainer logs a member's session (tenant_id + member_id set).
--               Tenant data; the member sees it read-only while their app
--               account is linked to that membership.
-- Food (calories eaten) and the daily calorie target belong to the customer.
-- A customer's own log stays private until they share it with one of their
-- memberships (fitness_shares); the staff of that business then see it,
-- read-only. Unlinking the membership ends the share.
--
-- Every table is closed: no privileges for anon or authenticated. Customers go
-- through the portal_* functions and staff through the member_* functions,
-- which check members.manage like the other member functions.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.fitness_workouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id uuid REFERENCES public.tenants(id) ON DELETE CASCADE,
  member_id uuid REFERENCES public.members(id) ON DELETE CASCADE,
  logged_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  performed_on date NOT NULL,
  title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 60),
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 500),
  duration_min smallint CHECK (duration_min BETWEEN 1 AND 600),
  calories_burned smallint CHECK (calories_burned BETWEEN 0 AND 5000),
  -- clock_timestamp(): entries keep the order they were made in, even within one transaction.
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT fitness_workouts_owner CHECK (
    (user_id IS NOT NULL AND tenant_id IS NULL AND member_id IS NULL)
    OR (user_id IS NULL AND tenant_id IS NOT NULL AND member_id IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS fitness_workouts_user_day ON public.fitness_workouts (user_id, performed_on DESC) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS fitness_workouts_member_day ON public.fitness_workouts (member_id, performed_on DESC) WHERE member_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS fitness_workouts_tenant ON public.fitness_workouts (tenant_id) WHERE tenant_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS fitness_workouts_logged_by ON public.fitness_workouts (logged_by) WHERE logged_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.fitness_sets (
  workout_id uuid NOT NULL REFERENCES public.fitness_workouts(id) ON DELETE CASCADE,
  position smallint NOT NULL CHECK (position BETWEEN 1 AND 100),
  exercise text NOT NULL CHECK (char_length(exercise) BETWEEN 1 AND 60),
  reps smallint NOT NULL CHECK (reps BETWEEN 1 AND 1000),
  weight_kg numeric(6, 2) CHECK (weight_kg BETWEEN 0 AND 1000),
  PRIMARY KEY (workout_id, position)
);

CREATE TABLE IF NOT EXISTS public.fitness_food (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  eaten_on date NOT NULL,
  meal text NOT NULL CHECK (meal IN ('breakfast', 'lunch', 'dinner', 'snack')),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  calories smallint NOT NULL CHECK (calories BETWEEN 0 AND 5000),
  protein_g numeric(5, 1) CHECK (protein_g BETWEEN 0 AND 500),
  carbs_g numeric(5, 1) CHECK (carbs_g BETWEEN 0 AND 500),
  fat_g numeric(5, 1) CHECK (fat_g BETWEEN 0 AND 500),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS fitness_food_user_day ON public.fitness_food (user_id, eaten_on);

CREATE TABLE IF NOT EXISTS public.fitness_goals (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  calorie_target smallint CHECK (calorie_target BETWEEN 800 AND 6000),
  protein_target_g smallint CHECK (protein_target_g BETWEEN 0 AND 500),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.fitness_shares (
  member_id uuid PRIMARY KEY REFERENCES public.members(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS fitness_shares_user ON public.fitness_shares (user_id);

ALTER TABLE public.fitness_workouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fitness_sets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fitness_food ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fitness_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fitness_shares ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.fitness_workouts, public.fitness_sets, public.fitness_food, public.fitness_goals, public.fitness_shares
  FROM PUBLIC, anon, authenticated;

-- A share follows the app link: when a membership is unlinked (or linked to
-- someone else), the old account's share goes.
CREATE OR REPLACE FUNCTION public.members_fitness_share_cleanup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.fitness_shares AS s
  WHERE s.member_id = NEW.id AND s.user_id IS DISTINCT FROM NEW.user_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS members_fitness_share_cleanup ON public.members;
CREATE TRIGGER members_fitness_share_cleanup
  AFTER UPDATE OF user_id ON public.members
  FOR EACH ROW
  WHEN (OLD.user_id IS DISTINCT FROM NEW.user_id)
  EXECUTE FUNCTION public.members_fitness_share_cleanup();

-- ---------------------------------------------------------------------------
-- 2. Internal helpers (no one can call these directly)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fitness_check_day(p_day date)
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
  -- current_date + 1: the phone's "today" can be ahead of the server's.
  IF p_day IS NULL OR p_day < DATE '2000-01-01' OR p_day > current_date + 1 THEN
    RAISE EXCEPTION 'Pick a date that is not in the future' USING ERRCODE = '22023';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.fitness_check_range(p_from date, p_to date)
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_to - p_from > 92 THEN
    RAISE EXCEPTION 'Ask for at most 93 days at a time' USING ERRCODE = '22023';
  END IF;
END;
$$;

-- Checks the optional workout numbers shared by both writers.
CREATE OR REPLACE FUNCTION public.fitness_check_workout(
  p_title text, p_notes text, p_duration_min integer, p_calories_burned integer
)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
  IF char_length(btrim(COALESCE(p_title, ''))) > 60 THEN
    RAISE EXCEPTION 'Keep the workout name under 60 characters' USING ERRCODE = '22023';
  END IF;
  IF char_length(btrim(COALESCE(p_notes, ''))) > 500 THEN
    RAISE EXCEPTION 'Keep the notes under 500 characters' USING ERRCODE = '22023';
  END IF;
  IF p_duration_min IS NOT NULL AND (p_duration_min < 1 OR p_duration_min > 600) THEN
    RAISE EXCEPTION 'Duration is 1 to 600 minutes' USING ERRCODE = '22023';
  END IF;
  IF p_calories_burned IS NOT NULL AND (p_calories_burned < 0 OR p_calories_burned > 5000) THEN
    RAISE EXCEPTION 'Calories burned is 0 to 5000' USING ERRCODE = '22023';
  END IF;
END;
$$;

-- Replaces a workout's sets with p_sets: [{"exercise": "Bench press", "reps": 8, "weight_kg": 60}, ...]
CREATE OR REPLACE FUNCTION public.fitness_write_sets(p_workout_id uuid, p_sets jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_set jsonb;
  v_pos integer := 0;
  v_exercise text;
  v_reps numeric;
  v_weight numeric;
BEGIN
  IF p_sets IS NULL OR jsonb_typeof(p_sets) <> 'array' OR jsonb_array_length(p_sets) = 0 THEN
    RAISE EXCEPTION 'Add at least one set' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_sets) > 100 THEN
    RAISE EXCEPTION 'A workout holds up to 100 sets' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.fitness_sets WHERE workout_id = p_workout_id;

  FOR v_set IN SELECT value FROM jsonb_array_elements(p_sets) LOOP
    v_pos := v_pos + 1;
    IF jsonb_typeof(v_set) <> 'object' THEN
      RAISE EXCEPTION 'Each set needs an exercise and reps' USING ERRCODE = '22023';
    END IF;
    v_exercise := btrim(COALESCE(v_set ->> 'exercise', ''));
    IF char_length(v_exercise) NOT BETWEEN 1 AND 60 THEN
      RAISE EXCEPTION 'Each set needs an exercise name (up to 60 characters)' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(v_set -> 'reps') <> 'number' THEN
      RAISE EXCEPTION 'Reps are a whole number from 1 to 1000' USING ERRCODE = '22023';
    END IF;
    v_reps := (v_set ->> 'reps')::numeric;
    IF v_reps <> trunc(v_reps) OR v_reps < 1 OR v_reps > 1000 THEN
      RAISE EXCEPTION 'Reps are a whole number from 1 to 1000' USING ERRCODE = '22023';
    END IF;
    IF v_set -> 'weight_kg' IS NULL OR jsonb_typeof(v_set -> 'weight_kg') = 'null' THEN
      v_weight := NULL;
    ELSIF jsonb_typeof(v_set -> 'weight_kg') = 'number' THEN
      v_weight := round((v_set ->> 'weight_kg')::numeric, 2);
      IF v_weight < 0 OR v_weight > 1000 THEN
        RAISE EXCEPTION 'Weight is 0 to 1000 kg' USING ERRCODE = '22023';
      END IF;
    ELSE
      RAISE EXCEPTION 'Weight is 0 to 1000 kg' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.fitness_sets (workout_id, position, exercise, reps, weight_kg)
    VALUES (p_workout_id, v_pos, v_exercise, v_reps::smallint, v_weight);
  END LOOP;
END;
$$;

-- One workout as the app reads it. p_source: '' for the person's own, else the business's name.
CREATE OR REPLACE FUNCTION public.fitness_workout_json(p_workout public.fitness_workouts, p_source text, p_editable boolean)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', p_workout.id,
    'day', p_workout.performed_on,
    'title', p_workout.title,
    'notes', p_workout.notes,
    'duration_min', p_workout.duration_min,
    'calories_burned', p_workout.calories_burned,
    'source', COALESCE(p_source, ''),
    'editable', p_editable,
    'sets', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('exercise', s.exercise, 'reps', s.reps, 'weight_kg', s.weight_kg) ORDER BY s.position)
      FROM public.fitness_sets AS s WHERE s.workout_id = p_workout.id
    ), '[]'::jsonb)
  );
$$;

-- Per-day totals for a person's own log, plus coached workouts for the members
-- in p_member_ids (their memberships, or the one a trainer is looking at).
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
    SELECT f.eaten_on AS day, sum(f.calories)::integer AS calories, sum(f.protein_g) AS protein_g, count(*)::integer AS entries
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
    'food_entries', COALESCE(food.entries, 0),
    'workouts', COALESCE(work.workouts, 0),
    'sets', COALESCE(work.sets, 0),
    'burned', COALESCE(work.burned, 0)
  ) ORDER BY d.day), '[]'::jsonb)
  FROM days AS d
  LEFT JOIN food ON food.day = d.day
  LEFT JOIN work ON work.day = d.day;
$$;

-- The signed-in person, or an error.
CREATE OR REPLACE FUNCTION public.fitness_me()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (SELECT auth.uid());
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  RETURN v_user;
END;
$$;

-- Writes are capped per person (or per business) per hour.
CREATE OR REPLACE FUNCTION public.fitness_rate_limit(p_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.check_rate_limit('fitness:' || p_key, 600, 3600) THEN
    RAISE EXCEPTION 'Too many changes, try again later' USING ERRCODE = '54000';
  END IF;
END;
$$;

-- The caller's business, if they may handle training logs there.
CREATE OR REPLACE FUNCTION public.fitness_staff_tenant()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'trainer')
     OR NOT public.has_permission(v_tenant, 'members.manage') THEN
    RAISE EXCEPTION 'Training logs require permission to manage members' USING ERRCODE = '42501';
  END IF;
  RETURN v_tenant;
END;
$$;

-- One of the caller's business's members, if they may handle its log.
CREATE OR REPLACE FUNCTION public.fitness_staff_member(p_member_id uuid)
RETURNS public.members
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
  v_member public.members;
BEGIN
  SELECT * INTO v_member FROM public.members AS m WHERE m.id = p_member_id AND m.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_member;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. The customer's own log (portal_*)
-- ---------------------------------------------------------------------------

-- One day: food by meal, the target, own workouts and the coached ones from
-- every membership linked to this account, and which memberships see the log.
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
    'food', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id, 'meal', f.meal, 'name', f.name, 'calories', f.calories,
        'protein_g', f.protein_g, 'carbs_g', f.carbs_g, 'fat_g', f.fat_g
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

-- Totals per day for a stretch of up to 93 days (for the week strip and history).
CREATE OR REPLACE FUNCTION public.portal_fitness_range(p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  PERFORM public.fitness_check_range(p_from, p_to);
  RETURN jsonb_build_object(
    'calorie_target', (SELECT g.calorie_target FROM public.fitness_goals AS g WHERE g.user_id = v_user),
    'days', public.fitness_days(
      v_user,
      ARRAY(SELECT m.id FROM public.members AS m WHERE m.user_id = v_user),
      p_from, p_to, true)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_food_add(
  p_day date,
  p_meal text,
  p_name text,
  p_calories integer,
  p_protein_g numeric DEFAULT NULL,
  p_carbs_g numeric DEFAULT NULL,
  p_fat_g numeric DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_name text := btrim(COALESCE(p_name, ''));
  v_id uuid;
BEGIN
  PERFORM public.fitness_check_day(p_day);
  IF p_meal IS NULL OR p_meal NOT IN ('breakfast', 'lunch', 'dinner', 'snack') THEN
    RAISE EXCEPTION 'Pick breakfast, lunch, dinner or a snack' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_name) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Name what you ate (up to 80 characters)' USING ERRCODE = '22023';
  END IF;
  IF p_calories IS NULL OR p_calories < 0 OR p_calories > 5000 THEN
    RAISE EXCEPTION 'Calories are 0 to 5000' USING ERRCODE = '22023';
  END IF;
  IF (p_protein_g IS NOT NULL AND (p_protein_g < 0 OR p_protein_g > 500))
     OR (p_carbs_g IS NOT NULL AND (p_carbs_g < 0 OR p_carbs_g > 500))
     OR (p_fat_g IS NOT NULL AND (p_fat_g < 0 OR p_fat_g > 500)) THEN
    RAISE EXCEPTION 'Protein, carbs and fat are 0 to 500 g' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);
  IF (SELECT count(*) FROM public.fitness_food AS f WHERE f.user_id = v_user AND f.eaten_on = p_day) >= 100 THEN
    RAISE EXCEPTION 'A day holds up to 100 entries' USING ERRCODE = '54000';
  END IF;

  INSERT INTO public.fitness_food (user_id, eaten_on, meal, name, calories, protein_g, carbs_g, fat_g)
  VALUES (v_user, p_day, p_meal, v_name, p_calories, round(p_protein_g, 1), round(p_carbs_g, 1), round(p_fat_g, 1))
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_food_delete(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  DELETE FROM public.fitness_food AS f WHERE f.id = p_id AND f.user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Entry not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- Creates (p_id NULL) or replaces one of the person's own workouts.
CREATE OR REPLACE FUNCTION public.portal_workout_save(
  p_id uuid,
  p_day date,
  p_title text,
  p_sets jsonb,
  p_notes text DEFAULT NULL,
  p_duration_min integer DEFAULT NULL,
  p_calories_burned integer DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_id uuid;
BEGIN
  PERFORM public.fitness_check_day(p_day);
  PERFORM public.fitness_check_workout(p_title, p_notes, p_duration_min, p_calories_burned);
  PERFORM public.fitness_rate_limit(v_user::text);

  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM public.fitness_workouts AS w WHERE w.user_id = v_user AND w.performed_on = p_day) >= 20 THEN
      RAISE EXCEPTION 'A day holds up to 20 workouts' USING ERRCODE = '54000';
    END IF;
    INSERT INTO public.fitness_workouts (user_id, logged_by, performed_on, title, notes, duration_min, calories_burned)
    VALUES (v_user, v_user, p_day, btrim(COALESCE(p_title, '')), btrim(COALESCE(p_notes, '')), p_duration_min, p_calories_burned)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.fitness_workouts AS w
    SET performed_on = p_day, title = btrim(COALESCE(p_title, '')), notes = btrim(COALESCE(p_notes, '')),
        duration_min = p_duration_min, calories_burned = p_calories_burned, updated_at = now()
    WHERE w.id = p_id AND w.user_id = v_user
    RETURNING w.id INTO v_id;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'Workout not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  PERFORM public.fitness_write_sets(v_id, p_sets);
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_workout_delete(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  DELETE FROM public.fitness_workouts AS w WHERE w.id = p_id AND w.user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workout not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- NULL clears a target.
CREATE OR REPLACE FUNCTION public.portal_fitness_goal_set(p_calorie_target integer, p_protein_target_g integer DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  IF p_calorie_target IS NOT NULL AND (p_calorie_target < 800 OR p_calorie_target > 6000) THEN
    RAISE EXCEPTION 'A daily target is 800 to 6000 calories' USING ERRCODE = '22023';
  END IF;
  IF p_protein_target_g IS NOT NULL AND (p_protein_target_g < 0 OR p_protein_target_g > 500) THEN
    RAISE EXCEPTION 'A protein target is 0 to 500 g' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);
  INSERT INTO public.fitness_goals (user_id, calorie_target, protein_target_g, updated_at)
  VALUES (v_user, p_calorie_target, p_protein_target_g, now())
  ON CONFLICT (user_id) DO UPDATE SET
    calorie_target = EXCLUDED.calorie_target,
    protein_target_g = EXCLUDED.protein_target_g,
    updated_at = now();
END;
$$;

-- Lets the staff of one of the person's memberships see their own log (or stops it).
CREATE OR REPLACE FUNCTION public.portal_fitness_share(p_member_id uuid, p_share boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.portal_my_member(p_member_id);
BEGIN
  PERFORM public.fitness_rate_limit(v_member.user_id::text);
  IF p_share THEN
    INSERT INTO public.fitness_shares (member_id, user_id)
    VALUES (v_member.id, v_member.user_id)
    ON CONFLICT (member_id) DO UPDATE SET user_id = EXCLUDED.user_id;
  ELSE
    DELETE FROM public.fitness_shares WHERE member_id = v_member.id;
  END IF;
  RETURN COALESCE(p_share, false);
END;
$$;

-- Quick-add lists: recent exercise names and foods, newest first.
CREATE OR REPLACE FUNCTION public.portal_fitness_recents()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  RETURN jsonb_build_object(
    'exercises', COALESCE((
      SELECT jsonb_agg(x.exercise ORDER BY x.last_used DESC)
      FROM (
        SELECT * FROM (
          SELECT DISTINCT ON (lower(s.exercise)) s.exercise, w.performed_on AS last_used
          FROM public.fitness_sets AS s
          JOIN public.fitness_workouts AS w ON w.id = s.workout_id
          WHERE w.user_id = v_user
             OR w.member_id IN (SELECT m.id FROM public.members AS m WHERE m.user_id = v_user)
          ORDER BY lower(s.exercise), w.performed_on DESC, w.created_at DESC
        ) AS e
        ORDER BY e.last_used DESC
        LIMIT 30
      ) AS x
    ), '[]'::jsonb),
    'foods', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('name', y.name, 'meal', y.meal, 'calories', y.calories,
                                          'protein_g', y.protein_g, 'carbs_g', y.carbs_g, 'fat_g', y.fat_g)
                       ORDER BY y.created_at DESC)
      FROM (
        SELECT * FROM (
          SELECT DISTINCT ON (lower(f.name)) f.*
          FROM public.fitness_food AS f
          WHERE f.user_id = v_user
          ORDER BY lower(f.name), f.created_at DESC
        ) AS z
        ORDER BY z.created_at DESC
        LIMIT 20
      ) AS y
    ), '[]'::jsonb)
  );
END;
$$;

-- An exercise's recent sessions and best set, from own and coached workouts.
CREATE OR REPLACE FUNCTION public.portal_exercise_history(p_exercise text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_name text := lower(btrim(COALESCE(p_exercise, '')));
BEGIN
  IF v_name = '' THEN
    RAISE EXCEPTION 'Name an exercise' USING ERRCODE = '22023';
  END IF;
  RETURN (
    WITH mine AS (
      SELECT w.id, w.performed_on, w.created_at, s.position, s.reps, s.weight_kg
      FROM public.fitness_sets AS s
      JOIN public.fitness_workouts AS w ON w.id = s.workout_id
      WHERE lower(s.exercise) = v_name
        AND (w.user_id = v_user OR w.member_id IN (SELECT m.id FROM public.members AS m WHERE m.user_id = v_user))
    ),
    sessions AS (
      SELECT id, performed_on, created_at,
             jsonb_agg(jsonb_build_object('reps', reps, 'weight_kg', weight_kg) ORDER BY position) AS sets,
             max(weight_kg) AS top_kg
      FROM mine GROUP BY id, performed_on, created_at
      ORDER BY performed_on DESC, created_at DESC
      LIMIT 20
    )
    SELECT jsonb_build_object(
      'exercise', btrim(p_exercise),
      'best', (SELECT jsonb_build_object('reps', b.reps, 'weight_kg', b.weight_kg, 'day', b.performed_on)
               FROM mine AS b WHERE b.weight_kg IS NOT NULL
               ORDER BY b.weight_kg DESC, b.reps DESC, b.performed_on LIMIT 1),
      'sessions', COALESCE((SELECT jsonb_agg(jsonb_build_object('day', performed_on, 'sets', sets, 'top_kg', top_kg)
                                             ORDER BY performed_on DESC, created_at DESC) FROM sessions), '[]'::jsonb)
    )
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. The trainer's side (member_*): coached sessions and shared logs
-- ---------------------------------------------------------------------------

-- A member's log for a stretch of up to 93 days. Coached workouts always; the
-- member's own food, workouts and target only while they share them.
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
BEGIN
  PERFORM public.fitness_check_range(p_from, p_to);
  SELECT t.name INTO v_tenant_name FROM public.tenants AS t WHERE t.id = v_member.tenant_id;
  v_shared := v_member.user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.fitness_shares AS s WHERE s.member_id = v_member.id AND s.user_id = v_member.user_id
  );

  RETURN jsonb_build_object(
    'member_id', v_member.id,
    'linked', v_member.user_id IS NOT NULL,
    'shared', v_shared,
    'calorie_target', CASE WHEN v_shared THEN (SELECT g.calorie_target FROM public.fitness_goals AS g WHERE g.user_id = v_member.user_id) END,
    'protein_target_g', CASE WHEN v_shared THEN (SELECT g.protein_target_g FROM public.fitness_goals AS g WHERE g.user_id = v_member.user_id) END,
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

-- Logs (p_id NULL) or replaces a session the business ran with this member.
CREATE OR REPLACE FUNCTION public.member_workout_save(
  p_member_id uuid,
  p_id uuid,
  p_day date,
  p_title text,
  p_sets jsonb,
  p_notes text DEFAULT NULL,
  p_duration_min integer DEFAULT NULL,
  p_calories_burned integer DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
  v_id uuid;
BEGIN
  IF NOT public.is_tenant_entitled(v_member.tenant_id) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  PERFORM public.fitness_check_day(p_day);
  PERFORM public.fitness_check_workout(p_title, p_notes, p_duration_min, p_calories_burned);
  PERFORM public.fitness_rate_limit(v_member.tenant_id::text);

  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM public.fitness_workouts AS w WHERE w.member_id = v_member.id AND w.performed_on = p_day) >= 20 THEN
      RAISE EXCEPTION 'A day holds up to 20 workouts' USING ERRCODE = '54000';
    END IF;
    INSERT INTO public.fitness_workouts (tenant_id, member_id, logged_by, performed_on, title, notes, duration_min, calories_burned)
    VALUES (v_member.tenant_id, v_member.id, (SELECT auth.uid()), p_day, btrim(COALESCE(p_title, '')),
            btrim(COALESCE(p_notes, '')), p_duration_min, p_calories_burned)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.fitness_workouts AS w
    SET performed_on = p_day, title = btrim(COALESCE(p_title, '')), notes = btrim(COALESCE(p_notes, '')),
        duration_min = p_duration_min, calories_burned = p_calories_burned, updated_at = now()
    WHERE w.id = p_id AND w.member_id = v_member.id AND w.tenant_id = v_member.tenant_id
    RETURNING w.id INTO v_id;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'Workout not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  PERFORM public.fitness_write_sets(v_id, p_sets);
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.member_workout_delete(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- Permission first, so a refusal says nothing about whether the id exists.
  v_tenant uuid := public.fitness_staff_tenant();
BEGIN
  DELETE FROM public.fitness_workouts AS w WHERE w.id = p_id AND w.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workout not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.members_fitness_share_cleanup() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_check_day(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_check_range(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_check_workout(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_write_sets(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_workout_json(public.fitness_workouts, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_days(uuid, uuid[], date, date, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_me() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_rate_limit(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_staff_tenant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_staff_member(uuid) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.portal_fitness_day(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_fitness_range(date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_food_add(date, text, text, integer, numeric, numeric, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_food_delete(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_workout_save(uuid, date, text, jsonb, text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_workout_delete(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_fitness_goal_set(integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_fitness_share(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_fitness_recents() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_exercise_history(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_fitness(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_workout_save(uuid, uuid, date, text, jsonb, text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_workout_delete(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.portal_fitness_day(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_fitness_range(date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_food_add(date, text, text, integer, numeric, numeric, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_food_delete(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_workout_save(uuid, date, text, jsonb, text, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_workout_delete(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_fitness_goal_set(integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_fitness_share(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_fitness_recents() TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_exercise_history(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_fitness(uuid, date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_workout_save(uuid, uuid, date, text, jsonb, text, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_workout_delete(uuid) TO authenticated;

COMMIT;
