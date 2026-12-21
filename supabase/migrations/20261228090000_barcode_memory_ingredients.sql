-- The barcode memory finds products logged as ingredients (MTDRB Go, Track).
--
-- portal_food_barcode() (20261213100000_food_barcodes.sql) only read
-- fitness_food.barcode, which only a quick entry (portal_food_add) sets. Since
-- 20261217090000_food_ingredients.sql the app logs a scanned product as an
-- ingredient entry (its figures per 100 g and the amount eaten), and the barcode
-- lives inside fitness_food.ingredients, so a product missing from Open Food
-- Facts had to be typed in again every time.
--
-- Now the lookup also searches the ingredients of the caller's own entries and
-- returns the latest use, whichever way it was logged. For an ingredient it gives
-- the same fields as before, worked out for the amount eaten that time (so an app
-- that only knows the old shape logs the same portion again), plus the amount,
-- the unit and the figures per 100 g, so the app can offer another amount.
-- Saved meals are recipes rather than something eaten and are not searched.
-- The memory stays personal: it answers from the caller's own entries only, and
-- is never a shared product catalogue.

BEGIN;

-- Finds the entries holding a barcode among their ingredients without reading
-- every entry of a long log.
CREATE INDEX IF NOT EXISTS fitness_food_ingredient_barcodes
  ON public.fitness_food USING gin (ingredients jsonb_path_ops) WHERE ingredients IS NOT NULL;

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
  v_quick jsonb;
  v_quick_at timestamptz;
  v_item jsonb;
  v_item_at timestamptz;
BEGIN
  IF v_barcode !~ '^[0-9]{8,14}$' THEN
    RAISE EXCEPTION 'A barcode is 8 to 14 digits' USING ERRCODE = '22023';
  END IF;

  -- A quick entry saved with the barcode.
  SELECT jsonb_build_object(
           'barcode', f.barcode, 'name', f.name, 'meal', f.meal, 'calories', f.calories,
           'protein_g', f.protein_g, 'carbs_g', f.carbs_g, 'fat_g', f.fat_g, 'last_eaten', f.eaten_on
         ),
         f.created_at
  INTO v_quick, v_quick_at
  FROM public.fitness_food AS f
  WHERE f.user_id = v_user AND f.barcode = v_barcode
  ORDER BY f.created_at DESC
  LIMIT 1;

  -- An ingredient carrying it, in an entry of one's own (the first such
  -- ingredient of the latest entry).
  SELECT jsonb_build_object(
           'barcode', v_barcode, 'name', i.e ->> 'name', 'meal', f.meal,
           'calories', round((i.e ->> 'amount')::numeric * (i.e ->> 'kcal')::numeric / 100)::integer,
           'protein_g', round((i.e ->> 'amount')::numeric * (i.e ->> 'protein_g')::numeric / 100, 1),
           'carbs_g', round((i.e ->> 'amount')::numeric * (i.e ->> 'carbs_g')::numeric / 100, 1),
           'fat_g', round((i.e ->> 'amount')::numeric * (i.e ->> 'fat_g')::numeric / 100, 1),
           'last_eaten', f.eaten_on,
           'amount', (i.e ->> 'amount')::numeric,
           'unit', COALESCE(i.e ->> 'unit', 'g'),
           'per_100g', jsonb_strip_nulls(jsonb_build_object(
             'kcal', i.e -> 'kcal', 'protein_g', i.e -> 'protein_g', 'carbs_g', i.e -> 'carbs_g', 'fat_g', i.e -> 'fat_g'))
         ),
         f.created_at
  INTO v_item, v_item_at
  FROM public.fitness_food AS f
  CROSS JOIN LATERAL (
    SELECT x.e FROM jsonb_array_elements(f.ingredients) WITH ORDINALITY AS x(e, n)
    WHERE x.e ->> 'barcode' = v_barcode
    ORDER BY x.n
    LIMIT 1
  ) AS i
  WHERE f.user_id = v_user
    AND f.ingredients @> jsonb_build_array(jsonb_build_object('barcode', v_barcode))
  ORDER BY f.created_at DESC
  LIMIT 1;

  IF v_item IS NOT NULL AND (v_quick IS NULL OR v_item_at >= v_quick_at) THEN
    RETURN v_item;
  END IF;
  RETURN v_quick;
END;
$$;

REVOKE ALL ON FUNCTION public.portal_food_barcode(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_food_barcode(text) TO authenticated;

COMMIT;
