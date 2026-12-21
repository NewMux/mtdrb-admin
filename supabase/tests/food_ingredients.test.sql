-- Tests for 20261217090000_food_ingredients.sql (food from ingredients, saved
-- meals and the ingredient memory in MTDRB Go's Track).
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/food_ingredients.test.sql
-- Everything runs in one transaction that is rolled back.

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO PUBLIC;
CREATE TABLE test.counter (n integer NOT NULL);
INSERT INTO test.counter VALUES (0);
GRANT ALL ON test.counter TO PUBLIC;
CREATE TABLE test.ids (k text PRIMARY KEY, id uuid);
GRANT ALL ON test.ids TO PUBLIC;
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

CREATE FUNCTION test.as_service() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
END;
$$;

CREATE FUNCTION test.id(p_k text) RETURNS uuid
LANGUAGE sql AS $$ SELECT id FROM test.ids WHERE k = p_k $$;

CREATE FUNCTION test.v(p_k text) RETURNS jsonb
LANGUAGE sql AS $$ SELECT v FROM test.vals WHERE k = p_k $$;

-- Rice (cooked), chicken breast (cooked) and olive oil, per 100 g.
CREATE FUNCTION test.rice(p_amount numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('name', 'Rice', 'amount', p_amount, 'kcal', 130, 'protein_g', 2.7, 'carbs_g', 28.2, 'fat_g', 0.3) $$;
CREATE FUNCTION test.chicken(p_amount numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('name', 'Chicken breast', 'amount', p_amount, 'kcal', 165, 'protein_g', 31, 'carbs_g', 0, 'fat_g', 3.6) $$;
CREATE FUNCTION test.oil(p_amount numeric) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('name', 'Olive oil', 'amount', p_amount, 'unit', 'ml', 'kcal', 884, 'fat_g', 100) $$;

CREATE FUNCTION test.entry(p_id uuid) RETURNS jsonb LANGUAGE sql AS $$
  SELECT f FROM jsonb_array_elements(public.portal_fitness_day(current_date) -> 'food') AS f WHERE (f ->> 'id')::uuid = p_id $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'c1@mail.dev'),
  ('00000000-0000-0000-0000-0000000000c2', 'c2@mail.dev');

-- Everyone here has bought the tracking unlock (20261218090000; tested in tracking_unlock.test.sql).
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id)
SELECT id, 'tracking', 'active', 'test' FROM auth.users;

-- ==========================================================================
-- 1. An entry made of ingredients
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
INSERT INTO test.ids VALUES ('lunch', public.portal_food_save(NULL, current_date, 'lunch', '  Chicken and rice ',
  jsonb_build_array(test.rice(150), test.chicken(120))));
INSERT INTO test.vals VALUES ('e1', test.entry(test.id('lunch')));
SELECT test.ok((test.v('e1') ->> 'calories')::integer = 393, 'the totals come from the ingredients (195 + 198 kcal)');
SELECT test.ok((test.v('e1') ->> 'protein_g')::numeric = 41.3 AND (test.v('e1') ->> 'carbs_g')::numeric = 42.3
           AND (test.v('e1') ->> 'fat_g')::numeric = 4.8, 'and so do protein, carbs and fat');
SELECT test.ok(test.v('e1') ->> 'name' = 'Chicken and rice' AND jsonb_array_length(test.v('e1') -> 'ingredients') = 2, 'the day lists the entry with its ingredients');
SELECT test.ok(test.v('e1') -> 'ingredients' -> 0 = '{"name": "Rice", "amount": 150, "unit": "g", "kcal": 130, "protein_g": 2.7, "carbs_g": 28.2, "fat_g": 0.3}'::jsonb,
               'an ingredient is kept tidy, per 100 g');
INSERT INTO test.ids VALUES ('drink', public.portal_food_save(NULL, current_date, 'snack', 'Dressing', jsonb_build_array(test.oil(10))));
SELECT test.ok((test.entry(test.id('drink')) ->> 'protein_g') IS NULL AND (test.entry(test.id('drink')) ->> 'fat_g')::numeric = 10
           AND (test.entry(test.id('drink')) ->> 'calories')::integer = 88, 'a macro nobody gives stays empty; ml works like g');

-- Changing it: 200 g of rice instead.
SELECT public.portal_food_save(test.id('lunch'), current_date, 'dinner', 'Chicken and rice', jsonb_build_array(test.rice(200), test.chicken(120)));
SELECT test.ok((test.entry(test.id('lunch')) ->> 'calories')::integer = 458 AND test.entry(test.id('lunch')) ->> 'meal' = 'dinner',
               'an entry can be changed, and its totals follow');
-- A quick entry can become an ingredient one.
INSERT INTO test.ids VALUES ('quick', public.portal_food_add(current_date, 'snack', 'Banana', 105));
SELECT public.portal_food_save(test.id('quick'), current_date, 'snack', 'Banana', jsonb_build_array(jsonb_build_object('name', 'Banana', 'amount', 120, 'kcal', 89)));
SELECT test.ok((test.entry(test.id('quick')) ->> 'calories')::integer = 107, 'a quick entry can be given ingredients');

SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date, 'lunch', 'X', '[]')$q$, '22023', '1 to 30 ingredients', 'at least one ingredient');
SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date, 'lunch', 'X', (SELECT jsonb_agg(test.rice(10)) FROM generate_series(1, 31)))$q$, '22023', '1 to 30 ingredients', 'at most 30');
SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date, 'lunch', 'X', '{"name": "Rice"}')$q$, '22023', '1 to 30 ingredients', 'a list, not one object');
SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date, 'lunch', 'X', '[{"name": "  ", "amount": 10, "kcal": 10}]')$q$, '22023', 'Name each ingredient', 'an ingredient has a name');
SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date, 'lunch', 'X', '[{"name": "Rice", "amount": 0, "kcal": 130}]')$q$, '22023', 'amount', 'and an amount');
SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date, 'lunch', 'X', '[{"name": "Rice", "amount": "150", "kcal": 130}]')$q$, '22023', 'amount', 'a number, not text');
SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date, 'lunch', 'X', '[{"name": "Rice", "amount": 150, "kcal": 950}]')$q$, '22023', '0 to 900', 'calories per 100 g are realistic');
SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date, 'lunch', 'X', '[{"name": "Rice", "amount": 150, "kcal": 130, "protein_g": 120}]')$q$, '22023', '0 to 100', 'and so are macros');
SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date, 'lunch', 'X', '[{"name": "Rice", "amount": 150, "kcal": 130, "fat_g": "lots"}]')$q$, '22023', '0 to 100', 'a macro is a number');
SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date, 'lunch', 'X', '[{"name": "Rice", "amount": 150, "unit": "cups", "kcal": 130}]')$q$, '22023', 'g or ml', 'grams or ml');
SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date, 'lunch', 'X', '[{"name": "Rice", "amount": 150, "kcal": 130, "barcode": "12ab"}]')$q$, '22023', '8 to 14 digits', 'a barcode is digits');
SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date, 'lunch', 'Oil', jsonb_build_array(test.oil(600)))$q$, '22023', 'more than 5000 kcal', 'a huge entry is logged in parts');
SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date, 'brunch', 'X', jsonb_build_array(test.rice(100)))$q$, '22023', 'breakfast, lunch', 'meals are the usual four');
SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date + 5, 'lunch', 'X', jsonb_build_array(test.rice(100)))$q$, '22023', NULL, 'no logging days ahead');

SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err(format($q$SELECT public.portal_food_save(%L, current_date, 'lunch', 'Mine now', jsonb_build_array(test.rice(1)))$q$, test.id('lunch')),
                       'P0002', 'not found', 'nobody changes someone else''s entry');

-- ==========================================================================
-- 2. Saved meals
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
INSERT INTO test.ids VALUES ('machboos', public.portal_meal_save(NULL, 'Machboos', 4, jsonb_build_array(test.rice(600), test.chicken(480), test.oil(40))));
INSERT INTO test.vals VALUES ('meals', public.portal_meals());
SELECT test.ok(jsonb_array_length(test.v('meals')) = 1 AND (test.v('meals') -> 0 ->> 'servings')::integer = 4, 'the meal is saved with its servings');
SELECT test.ok((test.v('meals') -> 0 -> 'per_serving' ->> 'calories')::integer = 481, 'one serving is a quarter of the dish (1925.6 kcal / 4)');
INSERT INTO test.ids VALUES ('logged', public.portal_meal_log(test.id('machboos'), current_date, 'dinner', 1.5));
INSERT INTO test.vals VALUES ('e2', test.entry(test.id('logged')));
SELECT test.ok((test.v('e2') ->> 'calories')::integer = 722 AND test.v('e2') ->> 'name' = 'Machboos', '1.5 servings are logged (722 kcal)');
SELECT test.ok((test.v('e2') -> 'ingredients' -> 0 ->> 'amount')::numeric = 225 AND (test.v('e2') -> 'ingredients' -> 2 ->> 'amount')::numeric = 15,
               'with each ingredient scaled to what was eaten');
SELECT test.ok((public.portal_meals() -> 0 ->> 'last_used_at') IS NOT NULL, 'logging a meal marks it used');
SELECT public.portal_meal_save(test.id('machboos'), 'Chicken machboos', 5, jsonb_build_array(test.rice(600), test.chicken(480), test.oil(40)));
SELECT test.ok(public.portal_meals() -> 0 ->> 'name' = 'Chicken machboos' AND (public.portal_meals() -> 0 ->> 'servings')::integer = 5, 'a meal can be changed');
SELECT test.expect_err($q$SELECT public.portal_meal_save(NULL, 'Big pot', 0, jsonb_build_array(test.rice(100)))$q$, '22023', '1 to 50 servings', 'a meal makes at least one serving');
SELECT test.expect_err($q$SELECT public.portal_meal_save(NULL, '', 1, jsonb_build_array(test.rice(100)))$q$, '22023', 'Name the meal', 'a meal has a name');
SELECT test.expect_err(format('SELECT public.portal_meal_log(%L, current_date, %L, 0)', test.id('machboos'), 'lunch'), '22023', '0.1 to 50', 'servings eaten are realistic');

SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok(jsonb_array_length(public.portal_meals()) = 0, 'another customer sees none of these meals');
SELECT test.expect_err(format('SELECT public.portal_meal_log(%L, current_date, %L, 1)', test.id('machboos'), 'lunch'), 'P0002', 'not found', 'or logs them');
SELECT test.expect_err(format('SELECT public.portal_meal_delete(%L)', test.id('machboos')), 'P0002', 'not found', 'or deletes them');

-- ==========================================================================
-- 3. The ingredient memory: one's own, latest figures, one per name
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_food_save(NULL, current_date, 'breakfast', 'Rice pudding', '[{"name": "rice", "amount": 80, "kcal": 140}]');
INSERT INTO test.vals VALUES ('recent', public.portal_ingredient_recents());
SELECT test.ok((SELECT count(*) FROM jsonb_array_elements(test.v('recent')) AS r WHERE lower(r ->> 'name') = 'rice') = 1, 'one row per ingredient, whatever the case');
SELECT test.ok(test.v('recent') -> 0 ->> 'name' = 'rice' AND (test.v('recent') -> 0 ->> 'kcal')::numeric = 140
           AND (test.v('recent') -> 0 ->> 'last_amount')::numeric = 80, 'the latest use comes first, with its figures and amount');
SELECT test.ok((SELECT count(*) FROM jsonb_array_elements(test.v('recent'))) = 4, 'rice, chicken, oil and banana');
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok(jsonb_array_length(public.portal_ingredient_recents()) = 0, 'nobody else''s ingredients are offered');

-- ==========================================================================
-- 3b. The barcode memory finds a product logged as an ingredient
--     (20261228090000_barcode_memory_ingredients.sql)
-- ==========================================================================
-- The app logs a scanned product as an ingredient entry (its figures per 100 g
-- and the amount eaten), so the barcode sits inside the ingredients.
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(public.portal_food_barcode('6281007012345') IS NULL, 'a barcode never logged returns nothing');
INSERT INTO test.ids VALUES ('labneh', public.portal_food_save(NULL, current_date - 1, 'breakfast', 'Labneh with bread', jsonb_build_array(
  jsonb_build_object('name', 'Labneh', 'amount', 150, 'kcal', 160, 'protein_g', 6, 'carbs_g', 4, 'fat_g', 13, 'barcode', '6281007012345'),
  jsonb_build_object('name', 'Arabic bread', 'amount', 60, 'kcal', 275))));
INSERT INTO test.vals VALUES ('bc1', public.portal_food_barcode('6281007012345'));
SELECT test.ok(test.v('bc1') ->> 'name' = 'Labneh' AND test.v('bc1') ->> 'barcode' = '6281007012345',
               'a product logged as an ingredient is remembered by its barcode');
SELECT test.ok((test.v('bc1') ->> 'calories')::integer = 240 AND (test.v('bc1') ->> 'protein_g')::numeric = 9
           AND (test.v('bc1') ->> 'carbs_g')::numeric = 6 AND (test.v('bc1') ->> 'fat_g')::numeric = 19.5,
               'with the figures of the amount eaten (150 g), not of the whole entry');
SELECT test.ok((test.v('bc1') ->> 'amount')::numeric = 150 AND test.v('bc1') ->> 'unit' = 'g'
           AND test.v('bc1') -> 'per_100g' = '{"kcal": 160, "protein_g": 6, "carbs_g": 4, "fat_g": 13}'::jsonb,
               'and its amount and figures per 100 g, to log it again');
SELECT test.ok(test.v('bc1') ->> 'meal' = 'breakfast' AND (test.v('bc1') ->> 'last_eaten')::date = current_date - 1, 'and when it was eaten');
-- The latest use wins, whichever way it was logged.
SELECT public.portal_food_add(current_date, 'snack', 'Labneh tub', 200, 8, 5, 17, '6281007012345');
SELECT test.ok(public.portal_food_barcode('6281007012345') ->> 'name' = 'Labneh tub'
           AND NOT (public.portal_food_barcode('6281007012345') ? 'per_100g'), 'a quick entry logged later comes back as it was');
SELECT public.portal_food_save(NULL, current_date, 'dinner', 'Labneh', jsonb_build_array(
  jsonb_build_object('name', 'Labneh light', 'amount', 50, 'kcal', 120, 'barcode', '6281007012345')));
SELECT test.ok(public.portal_food_barcode('6281007012345') ->> 'name' = 'Labneh light'
           AND (public.portal_food_barcode('6281007012345') ->> 'calories')::integer = 60
           AND public.portal_food_barcode('6281007012345') ->> 'protein_g' IS NULL, 'then an ingredient logged after it, with no macro made up');
-- A barcode only in a saved meal (a recipe, not something eaten) is not an entry.
INSERT INTO test.ids VALUES ('hummus', public.portal_meal_save(NULL, 'Hummus bowl', 2, '[{"name": "Hummus", "amount": 200, "kcal": 170, "barcode": "5000112637922"}]'));
SELECT test.ok(public.portal_food_barcode('5000112637922') IS NULL, 'the memory answers from entries, not saved meals');
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok(public.portal_food_barcode('6281007012345') IS NULL, 'and never from someone else''s entries');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_meal_delete(test.id('hummus'));
SELECT test.ok(EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'fitness_food_ingredient_barcodes'),
               'ingredient barcodes are indexed');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_meal_delete(test.id('machboos'));
SELECT test.ok(jsonb_array_length(public.portal_meals()) = 0, 'a meal can be deleted');
SELECT test.ok(test.entry(test.id('logged')) IS NOT NULL, 'and what was logged from it stays');

-- ==========================================================================
-- 4. Closed to the browser
-- ==========================================================================
SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.portal_meals()$q$, '42501', NULL, 'anon cannot list meals');
SELECT test.expect_err($q$SELECT public.portal_food_save(NULL, current_date, 'lunch', 'X', '[]')$q$, '42501', NULL, 'or log food');
RESET ROLE;
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('portal_food_save', 'portal_meal_save', 'portal_meal_delete', 'portal_meals', 'portal_meal_log', 'portal_ingredient_recents',
                      'fitness_json_number', 'fitness_clean_ingredients', 'fitness_scale_ingredients', 'fitness_ingredient_totals', 'fitness_food_write')
    AND has_function_privilege('anon', p.oid, 'EXECUTE')
), 'anon can run none of the new functions');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('fitness_json_number', 'fitness_clean_ingredients', 'fitness_scale_ingredients', 'fitness_ingredient_totals', 'fitness_food_write')
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
), 'the helpers are internal');
SELECT test.ok(NOT has_table_privilege('authenticated', 'public.fitness_meals', 'SELECT')
           AND NOT has_table_privilege('anon', 'public.fitness_meals', 'SELECT'), 'the meals table is closed to the browser');
SELECT test.ok((SELECT c.relrowsecurity FROM pg_class AS c WHERE c.oid = 'public.fitness_meals'::regclass), 'row level security is on');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
