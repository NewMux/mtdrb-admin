-- Barcodes on food entries (MTDRB Go's scanner).
--
-- The app looks a scanned barcode up in Open Food Facts, a public product
-- database, straight from the phone; only the barcode is sent there. This adds
-- the person's own memory of it: the entry keeps the barcode, so scanning the
-- same product again offers what they logged last time, including products the
-- public database does not have. Nothing here is shared between people.

BEGIN;

ALTER TABLE public.fitness_food
  ADD COLUMN IF NOT EXISTS barcode text CHECK (barcode ~ '^[0-9]{8,14}$');
CREATE INDEX IF NOT EXISTS fitness_food_user_barcode
  ON public.fitness_food (user_id, barcode, created_at DESC) WHERE barcode IS NOT NULL;

-- Adds p_barcode. Dropped and recreated: a new defaulted argument would
-- otherwise leave two overloads that the API cannot tell apart.
DROP FUNCTION IF EXISTS public.portal_food_add(date, text, text, integer, numeric, numeric, numeric);

CREATE FUNCTION public.portal_food_add(
  p_day date,
  p_meal text,
  p_name text,
  p_calories integer,
  p_protein_g numeric DEFAULT NULL,
  p_carbs_g numeric DEFAULT NULL,
  p_fat_g numeric DEFAULT NULL,
  p_barcode text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_name text := btrim(COALESCE(p_name, ''));
  v_barcode text := NULLIF(btrim(COALESCE(p_barcode, '')), '');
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
  IF v_barcode IS NOT NULL AND v_barcode !~ '^[0-9]{8,14}$' THEN
    RAISE EXCEPTION 'A barcode is 8 to 14 digits' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);
  IF (SELECT count(*) FROM public.fitness_food AS f WHERE f.user_id = v_user AND f.eaten_on = p_day) >= 100 THEN
    RAISE EXCEPTION 'A day holds up to 100 entries' USING ERRCODE = '54000';
  END IF;

  INSERT INTO public.fitness_food (user_id, eaten_on, meal, name, calories, protein_g, carbs_g, fat_g, barcode)
  VALUES (v_user, p_day, p_meal, v_name, p_calories, round(p_protein_g, 1), round(p_carbs_g, 1), round(p_fat_g, 1), v_barcode)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- What the signed-in person logged last time for this barcode, or null.
CREATE OR REPLACE FUNCTION public.portal_food_barcode(p_barcode text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_barcode text := btrim(COALESCE(p_barcode, ''));
BEGIN
  IF v_barcode !~ '^[0-9]{8,14}$' THEN
    RAISE EXCEPTION 'A barcode is 8 to 14 digits' USING ERRCODE = '22023';
  END IF;
  RETURN (
    SELECT jsonb_build_object(
      'barcode', f.barcode, 'name', f.name, 'meal', f.meal, 'calories', f.calories,
      'protein_g', f.protein_g, 'carbs_g', f.carbs_g, 'fat_g', f.fat_g, 'last_eaten', f.eaten_on
    )
    FROM public.fitness_food AS f
    WHERE f.user_id = v_user AND f.barcode = v_barcode
    ORDER BY f.created_at DESC
    LIMIT 1
  );
END;
$$;

REVOKE ALL ON FUNCTION public.portal_food_add(date, text, text, integer, numeric, numeric, numeric, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_food_barcode(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_food_add(date, text, text, integer, numeric, numeric, numeric, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_food_barcode(text) TO authenticated;

COMMIT;
