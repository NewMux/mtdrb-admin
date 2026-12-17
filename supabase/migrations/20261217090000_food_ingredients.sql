-- Food made of ingredients, and meals saved for next time (MTDRB Go, Track).
--
-- A food entry can now carry its ingredients: each has a name, an amount in grams
-- (or ml, for drinks) and its figures per 100 g: calories, and optionally protein,
-- carbs and fat. The database works the entry's totals out from them, so the
-- totals always match the list, and the entry can be opened and changed later.
--
-- A saved meal ("My meals") is a recipe: ingredients for the whole dish and how
-- many servings it makes. Logging it scales the ingredients to the servings eaten.
--
-- portal_ingredient_recents() offers the ingredients the person used before, from
-- their own entries and meals only: like the barcode memory, it is not a shared
-- catalogue (one person's typed-in figures are not checked).
--
-- As with the rest of the log, the tables are closed and the app goes through
-- the functions below on the signed-in person's own rows.

BEGIN;

ALTER TABLE public.fitness_food
  ADD COLUMN IF NOT EXISTS ingredients jsonb
  CHECK (ingredients IS NULL OR (jsonb_typeof(ingredients) = 'array' AND jsonb_array_length(ingredients) BETWEEN 1 AND 30));

CREATE TABLE IF NOT EXISTS public.fitness_meals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  servings smallint NOT NULL DEFAULT 1 CHECK (servings BETWEEN 1 AND 50),
  ingredients jsonb NOT NULL CHECK (jsonb_typeof(ingredients) = 'array' AND jsonb_array_length(ingredients) BETWEEN 1 AND 30),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);
CREATE INDEX IF NOT EXISTS fitness_meals_user ON public.fitness_meals (user_id, last_used_at DESC NULLS LAST);

ALTER TABLE public.fitness_meals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.fitness_meals FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

-- A JSON number as numeric, or NULL for anything else (a string, missing).
CREATE OR REPLACE FUNCTION public.fitness_json_number(p jsonb)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN jsonb_typeof(p) = 'number' THEN (p #>> '{}')::numeric END;
$$;

-- Checks a list of ingredients and returns it tidied:
--   [{ name, amount, unit ("g" or "ml"), kcal, protein_g, carbs_g, fat_g, barcode }]
-- with kcal and the grams of protein, carbs and fat per 100 g (or ml).
CREATE OR REPLACE FUNCTION public.fitness_clean_ingredients(p_ingredients jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_item jsonb;
  v_name text;
  v_amount numeric;
  v_unit text;
  v_kcal numeric;
  v_protein numeric;
  v_carbs numeric;
  v_fat numeric;
  v_barcode text;
  v_out jsonb := '[]'::jsonb;
BEGIN
  IF p_ingredients IS NULL OR jsonb_typeof(p_ingredients) <> 'array' OR jsonb_array_length(p_ingredients) NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Add 1 to 30 ingredients' USING ERRCODE = '22023';
  END IF;
  FOR v_item IN SELECT e FROM jsonb_array_elements(p_ingredients) AS e LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'Each ingredient needs a name, an amount and its calories' USING ERRCODE = '22023';
    END IF;
    v_name := btrim(COALESCE(v_item ->> 'name', ''));
    IF char_length(v_name) NOT BETWEEN 1 AND 60 THEN
      RAISE EXCEPTION 'Name each ingredient (up to 60 characters)' USING ERRCODE = '22023';
    END IF;
    v_amount := public.fitness_json_number(v_item -> 'amount');
    IF v_amount IS NULL OR v_amount <= 0 OR v_amount > 5000 THEN
      RAISE EXCEPTION 'An ingredient''s amount is more than 0 and up to 5000 g' USING ERRCODE = '22023';
    END IF;
    v_unit := COALESCE(v_item ->> 'unit', 'g');
    IF v_unit NOT IN ('g', 'ml') THEN
      RAISE EXCEPTION 'Amounts are in g or ml' USING ERRCODE = '22023';
    END IF;
    v_kcal := public.fitness_json_number(v_item -> 'kcal');
    IF v_kcal IS NULL OR v_kcal < 0 OR v_kcal > 900 THEN
      RAISE EXCEPTION 'Calories per 100 g are 0 to 900' USING ERRCODE = '22023';
    END IF;
    v_protein := public.fitness_json_number(v_item -> 'protein_g');
    v_carbs := public.fitness_json_number(v_item -> 'carbs_g');
    v_fat := public.fitness_json_number(v_item -> 'fat_g');
    IF (v_item ? 'protein_g' AND jsonb_typeof(v_item -> 'protein_g') NOT IN ('null', 'number'))
       OR (v_item ? 'carbs_g' AND jsonb_typeof(v_item -> 'carbs_g') NOT IN ('null', 'number'))
       OR (v_item ? 'fat_g' AND jsonb_typeof(v_item -> 'fat_g') NOT IN ('null', 'number'))
       OR v_protein < 0 OR v_protein > 100 OR v_carbs < 0 OR v_carbs > 100 OR v_fat < 0 OR v_fat > 100 THEN
      RAISE EXCEPTION 'Protein, carbs and fat per 100 g are 0 to 100' USING ERRCODE = '22023';
    END IF;
    v_barcode := NULLIF(btrim(COALESCE(v_item ->> 'barcode', '')), '');
    IF v_barcode IS NOT NULL AND v_barcode !~ '^[0-9]{8,14}$' THEN
      RAISE EXCEPTION 'A barcode is 8 to 14 digits' USING ERRCODE = '22023';
    END IF;
    v_out := v_out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'name', v_name, 'amount', round(v_amount, 1), 'unit', v_unit, 'kcal', round(v_kcal, 1),
      'protein_g', round(v_protein, 1), 'carbs_g', round(v_carbs, 1), 'fat_g', round(v_fat, 1),
      'barcode', v_barcode
    )));
  END LOOP;
  RETURN v_out;
END;
$$;

-- The same ingredients with every amount multiplied by p_factor.
CREATE OR REPLACE FUNCTION public.fitness_scale_ingredients(p_ingredients jsonb, p_factor numeric)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT jsonb_agg(e || jsonb_build_object('amount', GREATEST(0.1, round((e ->> 'amount')::numeric * p_factor, 1))) ORDER BY n)
  FROM jsonb_array_elements(p_ingredients) WITH ORDINALITY AS x(e, n);
$$;

-- Calories and grams of protein, carbs and fat in a (tidied) list of ingredients.
-- A macro is null only when no ingredient gives it.
CREATE OR REPLACE FUNCTION public.fitness_ingredient_totals(p_ingredients jsonb)
RETURNS TABLE (calories numeric, protein_g numeric, carbs_g numeric, fat_g numeric)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT sum((e ->> 'amount')::numeric * (e ->> 'kcal')::numeric / 100),
         round(sum((e ->> 'amount')::numeric * (e ->> 'protein_g')::numeric / 100), 1),
         round(sum((e ->> 'amount')::numeric * (e ->> 'carbs_g')::numeric / 100), 1),
         round(sum((e ->> 'amount')::numeric * (e ->> 'fat_g')::numeric / 100), 1)
  FROM jsonb_array_elements(p_ingredients) AS e;
$$;

-- Writes a food entry from tidied ingredients: a new one (p_id NULL) or the
-- person's own existing one.
CREATE OR REPLACE FUNCTION public.fitness_food_write(p_user uuid, p_id uuid, p_day date, p_meal text, p_name text, p_ingredients jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name text := btrim(COALESCE(p_name, ''));
  v_totals record;
  v_id uuid;
BEGIN
  PERFORM public.fitness_check_day(p_day);
  IF p_meal IS NULL OR p_meal NOT IN ('breakfast', 'lunch', 'dinner', 'snack') THEN
    RAISE EXCEPTION 'Pick breakfast, lunch, dinner or a snack' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_name) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Name what you ate (up to 80 characters)' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_totals FROM public.fitness_ingredient_totals(p_ingredients);
  IF round(v_totals.calories) > 5000 THEN
    RAISE EXCEPTION 'That is more than 5000 kcal in one entry; log it in parts' USING ERRCODE = '22023';
  END IF;
  IF v_totals.protein_g > 500 OR v_totals.carbs_g > 500 OR v_totals.fat_g > 500 THEN
    RAISE EXCEPTION 'That is more than 500 g of protein, carbs or fat in one entry; log it in parts' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fitness_rate_limit(p_user::text);

  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM public.fitness_food AS f WHERE f.user_id = p_user AND f.eaten_on = p_day) >= 100 THEN
      RAISE EXCEPTION 'A day holds up to 100 entries' USING ERRCODE = '54000';
    END IF;
    INSERT INTO public.fitness_food (user_id, eaten_on, meal, name, calories, protein_g, carbs_g, fat_g, ingredients)
    VALUES (p_user, p_day, p_meal, v_name, round(v_totals.calories), v_totals.protein_g, v_totals.carbs_g, v_totals.fat_g, p_ingredients)
    RETURNING id INTO v_id;
    RETURN v_id;
  END IF;

  UPDATE public.fitness_food AS f
  SET meal = p_meal, name = v_name, calories = round(v_totals.calories),
      protein_g = v_totals.protein_g, carbs_g = v_totals.carbs_g, fat_g = v_totals.fat_g, ingredients = p_ingredients
  WHERE f.id = p_id AND f.user_id = p_user AND f.eaten_on = p_day
  RETURNING f.id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Entry not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- The customer's functions
-- ---------------------------------------------------------------------------

-- Logs food from its ingredients (p_id NULL), or changes an entry of one's own on
-- that day (any entry: a quick one becomes an ingredient one).
CREATE OR REPLACE FUNCTION public.portal_food_save(p_id uuid, p_day date, p_meal text, p_name text, p_ingredients jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  RETURN public.fitness_food_write(v_user, p_id, p_day, p_meal, p_name, public.fitness_clean_ingredients(p_ingredients));
END;
$$;

-- Saves a meal for next time (p_id NULL), or changes one of one's own.
-- p_ingredients are for the whole dish, which makes p_servings servings.
CREATE OR REPLACE FUNCTION public.portal_meal_save(p_id uuid, p_name text, p_servings integer, p_ingredients jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_name text := btrim(COALESCE(p_name, ''));
  v_ingredients jsonb := public.fitness_clean_ingredients(p_ingredients);
  v_id uuid;
BEGIN
  IF char_length(v_name) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Name the meal (up to 80 characters)' USING ERRCODE = '22023';
  END IF;
  IF p_servings IS NULL OR p_servings < 1 OR p_servings > 50 THEN
    RAISE EXCEPTION 'A meal makes 1 to 50 servings' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM public.fitness_meals AS m WHERE m.user_id = v_user) >= 200 THEN
      RAISE EXCEPTION 'You can keep up to 200 meals' USING ERRCODE = '54000';
    END IF;
    INSERT INTO public.fitness_meals (user_id, name, servings, ingredients)
    VALUES (v_user, v_name, p_servings, v_ingredients)
    RETURNING id INTO v_id;
    RETURN v_id;
  END IF;
  UPDATE public.fitness_meals AS m
  SET name = v_name, servings = p_servings, ingredients = v_ingredients, updated_at = now()
  WHERE m.id = p_id AND m.user_id = v_user
  RETURNING m.id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Meal not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_meal_delete(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  DELETE FROM public.fitness_meals AS m WHERE m.id = p_id AND m.user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meal not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- The person's saved meals, last used first, with the figures for one serving.
CREATE OR REPLACE FUNCTION public.portal_meals()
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
      'id', m.id, 'name', m.name, 'servings', m.servings, 'ingredients', m.ingredients, 'last_used_at', m.last_used_at,
      'per_serving', jsonb_build_object(
        'calories', round(t.calories / m.servings),
        'protein_g', round(t.protein_g / m.servings, 1),
        'carbs_g', round(t.carbs_g / m.servings, 1),
        'fat_g', round(t.fat_g / m.servings, 1)
      )
    ) ORDER BY m.last_used_at DESC NULLS LAST, m.updated_at DESC, m.id)
    FROM public.fitness_meals AS m
    CROSS JOIN LATERAL public.fitness_ingredient_totals(m.ingredients) AS t
    WHERE m.user_id = v_user
  ), '[]'::jsonb);
END;
$$;

-- Logs p_servings servings of a saved meal (0.1 to 50) on a day.
CREATE OR REPLACE FUNCTION public.portal_meal_log(p_id uuid, p_day date, p_meal text, p_servings numeric)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_meal public.fitness_meals;
  v_food uuid;
BEGIN
  SELECT * INTO v_meal FROM public.fitness_meals AS m WHERE m.id = p_id AND m.user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meal not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_servings IS NULL OR p_servings < 0.1 OR p_servings > 50 THEN
    RAISE EXCEPTION 'Servings are 0.1 to 50' USING ERRCODE = '22023';
  END IF;
  v_food := public.fitness_food_write(v_user, NULL, p_day, p_meal, v_meal.name,
                                      public.fitness_scale_ingredients(v_meal.ingredients, p_servings / v_meal.servings));
  UPDATE public.fitness_meals SET last_used_at = now() WHERE id = v_meal.id;
  RETURN v_food;
END;
$$;

-- Ingredients the person used before (their own entries and meals), latest first,
-- one per name, with the figures they used last.
CREATE OR REPLACE FUNCTION public.portal_ingredient_recents()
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
    SELECT jsonb_agg((y.e - 'amount') || jsonb_build_object('last_amount', (y.e ->> 'amount')::numeric) ORDER BY y.used DESC, y.key)
    FROM (
      SELECT x.key, x.e, x.used
      FROM (
        SELECT DISTINCT ON (lower(i.e ->> 'name')) lower(i.e ->> 'name') AS key, i.e, i.used
        FROM (
          SELECT e, f.created_at AS used
          FROM public.fitness_food AS f, jsonb_array_elements(f.ingredients) AS e
          WHERE f.user_id = v_user AND f.ingredients IS NOT NULL
          UNION ALL
          SELECT e, COALESCE(m.last_used_at, m.updated_at)
          FROM public.fitness_meals AS m, jsonb_array_elements(m.ingredients) AS e
          WHERE m.user_id = v_user
        ) AS i
        ORDER BY lower(i.e ->> 'name'), i.used DESC
      ) AS x
      ORDER BY x.used DESC, x.key
      LIMIT 60
    ) AS y
  ), '[]'::jsonb);
END;
$$;

-- The day's log now gives each entry's ingredients too (otherwise unchanged).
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

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.fitness_json_number(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_clean_ingredients(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_scale_ingredients(jsonb, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_ingredient_totals(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_food_write(uuid, uuid, date, text, text, jsonb) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.portal_food_save(uuid, date, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_meal_save(uuid, text, integer, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_meal_delete(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_meals() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_meal_log(uuid, date, text, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_ingredient_recents() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_fitness_day(date) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.portal_food_save(uuid, date, text, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_meal_save(uuid, text, integer, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_meal_delete(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_meals() TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_meal_log(uuid, date, text, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_ingredient_recents() TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_fitness_day(date) TO authenticated;

COMMIT;
