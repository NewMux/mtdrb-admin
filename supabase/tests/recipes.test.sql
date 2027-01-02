-- Tests for 20270131090000_recipes.sql (community recipes: sharing, finding, saving, logging,
-- reporting and the owner's side).
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/recipes.test.sql
-- Everything runs in one transaction that is rolled back.

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO PUBLIC;
CREATE TABLE test.counter (n integer NOT NULL);
INSERT INTO test.counter VALUES (0);
CREATE TABLE test.vals (k text PRIMARY KEY, v jsonb);
GRANT ALL ON test.counter, test.vals TO PUBLIC;

CREATE FUNCTION test.ok(p_cond boolean, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'TEST FAILED: %', p_label; END IF;
  UPDATE test.counter SET n = n + 1;
END;
$$;
-- Expects an error with this state and, when given, this hint.
CREATE FUNCTION test.err(p_sql text, p_state text, p_hint text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_hint text;
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION 'TEST FAILED: % (expected %, got no error)', p_label, p_state;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'TEST FAILED:%' THEN RAISE; END IF;
  GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
  IF SQLSTATE <> p_state OR (p_hint IS NOT NULL AND v_hint <> p_hint) THEN
    RAISE EXCEPTION 'TEST FAILED: % (expected % %, got % % "%")', p_label, p_state, p_hint, SQLSTATE, v_hint, SQLERRM;
  END IF;
  UPDATE test.counter SET n = n + 1;
END;
$$;
CREATE FUNCTION test.u(p text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-0000-0000-0000000000' || p)::uuid $$;
CREATE FUNCTION test.become(p text, p_extra jsonb DEFAULT '{}') RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', (jsonb_build_object('sub', test.u(p), 'role', 'authenticated', 'aal', 'aal2',
    'session_id', '11111111-1111-1111-1111-111111111111', 'email', (SELECT email FROM auth.users WHERE id = test.u(p))) || p_extra)::text, true);
  SET LOCAL ROLE authenticated;
END;
$$;
CREATE FUNCTION test.anon() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
END;
$$;
CREATE FUNCTION test.keep(p_k text, p_v jsonb) RETURNS void
LANGUAGE sql AS $$ INSERT INTO test.vals VALUES (p_k, p_v) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v $$;
CREATE FUNCTION test.v(p_k text) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT v FROM test.vals WHERE k = p_k $$;
CREATE FUNCTION test.code(p_k text) RETURNS text LANGUAGE sql STABLE AS $$ SELECT v ->> 'code' FROM test.vals WHERE k = p_k $$;
CREATE FUNCTION test.ing(p_name text, p_amount numeric, p_kcal numeric, p_p numeric, p_c numeric, p_f numeric, p_extra jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('name', p_name, 'amount', p_amount, 'unit', 'g', 'kcal', p_kcal, 'protein_g', p_p, 'carbs_g', p_c, 'fat_g', p_f) || p_extra
$$;
-- A dish of chicken and rice, in any language and size.
CREATE FUNCTION test.dish(p_chicken text, p_rice text, p_times numeric DEFAULT 1, p_rice_share numeric DEFAULT 1) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_array(test.ing(p_chicken, 500 * p_times, 165, 31, 0, 3.6), test.ing(p_rice, 900 * p_times * p_rice_share, 130, 2.7, 28, 0.3))
$$;

-- Saves a meal and previews it: on its own, because a read does not see what its own statement wrote.
CREATE FUNCTION test.look(p_name text, p_servings integer, p_ingredients jsonb) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
  v_id uuid;
BEGIN
  v_id := public.portal_meal_save(NULL, p_name, p_servings, p_ingredients);
  RETURN public.recipe_preview(v_id);
END;
$$;
-- Saves a meal and shares it.
CREATE FUNCTION test.try(p_name text, p_ingredients jsonb, p_instructions text DEFAULT NULL, p_sure boolean DEFAULT false, p_named boolean DEFAULT true, p_servings integer DEFAULT 4) RETURNS jsonb
LANGUAGE sql AS $$ SELECT public.recipe_share(public.portal_meal_save(NULL, p_name, p_servings, p_ingredients, p_instructions), p_named, true, p_sure) $$;
CREATE FUNCTION test.found(p text) RETURNS text LANGUAGE sql STABLE AS $$ SELECT string_agg(r ->> 'name', ', ' ORDER BY n) FROM jsonb_array_elements(public.recipe_search(p)) WITH ORDINALITY AS x(r, n) $$;

-- --------------------------------------------------------------------------
-- a1 the owner; c1 to c6 customers with the tracker; f1 a free customer; n1 new today; b1 a personal
-- trainer with an active listing; b2 a trainer whose listing is off.
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, created_at, raw_user_meta_data)
SELECT test.u(k), k || '@secret.dev', now() - age, jsonb_build_object('first_name', f, 'last_name', l)
FROM (VALUES ('a1', interval '90 days', 'Owner', 'One'), ('c1', interval '60 days', 'Sara', 'Hassan'), ('c2', interval '60 days', 'Ali', 'Saleh'),
             ('c3', interval '60 days', 'Mona', 'Omar'), ('c4', interval '60 days', 'Huda', 'Nasser'), ('c5', interval '60 days', 'Yusuf', 'Adel'),
             ('c6', interval '3 days', 'Rami', 'Zaid'), ('f1', interval '60 days', 'Free', 'Person'), ('ee', interval '1 hour', 'New', 'Today'),
             ('b1', interval '60 days', 'Dana', 'Coach'), ('b2', interval '60 days', 'Omar', 'Quiet')) AS x(k, age, f, l);
INSERT INTO auth.sessions (id, user_id, aal) VALUES ('11111111-1111-1111-1111-111111111111', test.u('a1'), 'aal2');
INSERT INTO auth.mfa_factors (user_id, friendly_name, factor_type, status) VALUES (test.u('a1'), 'phone', 'totp', 'verified');
INSERT INTO public.platform_admins (user_id, note) VALUES (test.u('a1'), 'owner');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id, store)
SELECT test.u(k), 'tracking', 'active', 'tracking_month', 'app_store' FROM unnest(ARRAY['c1','c2','c3','c4','c5','c6','ee']) AS k;
INSERT INTO public.tenants (id, name, kind) VALUES
  ('dddddddd-dddd-4ddd-8ddd-dddddddddd01', 'Dana Strong', 'trainer'), ('dddddddd-dddd-4ddd-8ddd-dddddddddd02', 'Quiet Coach', 'trainer');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  (test.u('b1'), 'dddddddd-dddd-4ddd-8ddd-dddddddddd01', 'admin'), (test.u('b2'), 'dddddddd-dddd-4ddd-8ddd-dddddddddd02', 'admin');
INSERT INTO public.platform_subscriptions (tenant_id, plan_tier, status, payment_provider, amount, currency) VALUES
  ('dddddddd-dddd-4ddd-8ddd-dddddddddd01', 'pro', 'active', 'manual', 0, 'USD'), ('dddddddd-dddd-4ddd-8ddd-dddddddddd02', 'pro', 'active', 'manual', 0, 'USD');
INSERT INTO public.marketplace_profiles (tenant_id, published, headline, city, country_code) VALUES
  ('dddddddd-dddd-4ddd-8ddd-dddddddddd01', true, 'Strength', 'Manama', 'BH'), ('dddddddd-dddd-4ddd-8ddd-dddddddddd02', false, 'Strength', 'Manama', 'BH');

-- --------------------------------------------------------------------------
-- 1. Words
-- --------------------------------------------------------------------------
-- The same examples as mtdrb-go/tests/foods.test.ts.
SELECT test.ok(public.food_fold(a) = b, 'folded as the app folds it: ' || a) FROM (VALUES
  ('Crème Brûlée, (Large)', 'creme brulee large'), ('أرزّ  أبيض', 'ارز ابيض'), ('مجبوس دجاجة', 'مجبوس دجاجه'), ('گهوة', 'كهوه'),
  ('Za’atar-bread', 'zaatar bread'), ('ڤيمتو', 'فيمتو'), ('چپس', 'جبس'), ('  كـبـة ', 'كبه')) AS x(a, b);
SELECT test.ok((SELECT count(*) FROM public.food_words) > 4000, 'the food list''s names are here');
SELECT test.ok(public.food_key('صدر دجاج') = public.food_key('Chicken breast'), 'two languages, one food');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.food_words AS w CROSS JOIN LATERAL public.recipe_text_problem(w.word) AS p),
               'nothing in our own food list is refused');
SELECT test.ok((SELECT problem IS NOT DISTINCT FROM want FROM (SELECT 1) AS one LEFT JOIN public.recipe_text_problem(said) ON true),
               'what may be written: ' || said) FROM (VALUES
  ('Beef bacon burger', NULL), ('Bacon burger', 'word'), ('BACON', 'word'), ('Hamburger', NULL), ('Turkey ham, sliced', NULL), ('لحم الخنزير', 'word'),
  ('والبيرة', 'word'), ('بيرة شعير', NULL), ('كسكس بالخضار', NULL), ('اترك العجين حتى يخمر', NULL), ('معلومة هامة', NULL), ('Red wine vinegar', NULL), ('red wine', 'word'),
  ('Bake at 180 for 20-25 minutes, then 200', NULL), ('Call 3344 5566', 'contact'), ('٣٣٤٤٥٥٦٦', 'contact'), ('visit foo.com now', 'contact'),
  ('follow @me', 'contact'), ('http://x', 'contact'), ('1.5 cups of 2.5% milk', NULL), ('Fry in oil.Then serve', NULL)) AS x(said, want);

-- --------------------------------------------------------------------------
-- 2. Saved meals: instructions, and what scanned means
-- --------------------------------------------------------------------------
SELECT test.become('c1');
SELECT test.keep('m1', to_jsonb(public.portal_meal_save(NULL, 'Chicken machboos', 4,
  test.dish('Chicken breast', 'White rice') || jsonb_build_array(test.ing('Almarai yoghurt', 100, 60, 4, 5, 3, '{"barcode": "6281007012345"}')), E'  Fry the onions.\r\n\n\n\nAdd rice. ')));
SELECT test.ok((SELECT m ->> 'instructions' = E'Fry the onions.\n\nAdd rice.' AND m -> 'shared' = 'null' AND m #> '{ingredients,2,scanned}' = 'true' AND NOT (m #> '{ingredients,0}' ? 'scanned')
                FROM jsonb_array_elements(public.portal_meals()) AS m), 'a meal keeps its instructions, and which ingredient was scanned');
SELECT public.portal_meal_save((test.v('m1') #>> '{}')::uuid, 'Chicken machboos', 4, public.portal_meals() #> '{0,ingredients}');
SELECT test.ok(public.portal_meals() #>> '{0,instructions}' LIKE 'Fry%', 'an older app, which sends none, leaves them as they are');
SELECT test.err($q$SELECT public.portal_meal_save(NULL, 'X', 1, test.dish('a', 'b'), repeat('x', 2001))$q$, '22023', NULL, 'instructions have a limit');

-- --------------------------------------------------------------------------
-- 3. Sharing
-- --------------------------------------------------------------------------
SELECT test.keep('p', public.recipe_preview((test.v('m1') #>> '{}')::uuid));
SELECT test.ok(test.v('p') = '{"as": {"kind": "member", "name": "Sara H."}, "banned": false, "problem": null, "word": null, "odd": {"ingredients": [], "serving": false}, "same": null, "similar": null}'::jsonb,
               'the preview: the name others would see, and nothing in the way');
SELECT test.err($q$SELECT public.recipe_share((test.v('m1') #>> '{}')::uuid, false, false)$q$, '22023', 'recipe_mine', 'they have to say it is theirs');
SELECT test.keep('r1', public.recipe_share((test.v('m1') #>> '{}')::uuid, false, true));
SELECT test.ok(test.v('r1') ->> 'state' = 'live' AND NOT (test.v('r1') ->> 'changed')::boolean AND NOT (test.v('r1') ->> 'named')::boolean, 'shared, without a name');
SELECT test.ok(public.portal_meals() #>> '{0,shared,code}' = test.code('r1'), 'My meals says so');
SELECT test.err($q$SELECT public.recipe_preview('00000000-0000-0000-0000-000000000000')$q$, 'P0002', NULL, 'only one''s own meals');

SELECT test.become('c2');
SELECT test.err($q$SELECT public.recipe_share((test.v('m1') #>> '{}')::uuid, false, true)$q$, 'P0002', NULL, 'not somebody else''s meal');
SELECT test.err($q$SELECT public.recipe_unshare(test.code('r1'))$q$, 'P0002', 'recipe_gone', 'nor unshare theirs');

-- Anyone may read it, and nothing in the answer says who shared it or what the barcode was.
SELECT test.anon();
SELECT test.keep('o1', public.recipe_open(test.code('r1')));
SELECT test.ok(test.v('o1') -> 'by' = '{"kind": "anonymous"}'::jsonb AND test.v('o1') -> 'people' = 'null' AND NOT (test.v('o1') ->> 'mine')::boolean, 'shared anonymously');
SELECT test.ok(test.v('o1')::text NOT LIKE '%Sara%' AND test.v('o1')::text NOT LIKE '%0000000000c1%' AND test.v('o1')::text NOT LIKE '%secret.dev%'
               AND test.v('o1')::text NOT LIKE '%62810%' AND test.v('o1')::text NOT LIKE '%author%' AND test.v('o1') #> '{ingredients,2,scanned}' = 'true',
               'no name, id, email or barcode; the scanned product is marked');
-- 825 + 1170 + 60 kcal, over four.
SELECT test.ok(test.v('o1') -> 'per_serving' = '{"calories": 514, "protein_g": 45.8, "carbs_g": 64.3, "fat_g": 5.9}'::jsonb, 'figures for one serving, worked out here');
SELECT test.ok(public.recipe_open('nothing') IS NULL, 'a code nobody has is nothing');

-- Somebody signed in who is not its author gets the same answer.
SELECT test.become('c2');
SELECT test.ok(public.recipe_open(test.code('r1')) = test.v('o1'), 'the same for somebody signed in');
SELECT test.become('c1');
SELECT test.ok((public.recipe_open(test.code('r1')) ->> 'mine')::boolean, 'its author sees it is theirs');

-- Who cannot share
SELECT test.become('f1');
SELECT test.err($q$SELECT public.portal_meal_save(NULL, 'X', 1, test.dish('a', 'b'))$q$, '42501', 'tracking_locked', 'a free account cannot make a meal');
RESET ROLE;
INSERT INTO public.fitness_meals (id, user_id, name, servings, ingredients) VALUES ('99999999-0000-0000-0000-0000000000ee', test.u('ee'), 'New', 1, test.dish('New chicken', 'rice'));
SELECT test.become('ee');
SELECT test.err($q$SELECT public.recipe_share('99999999-0000-0000-0000-0000000000ee', true, true)$q$, '42501', 'recipe_new_account', 'not on the first day');
SELECT test.become('c1', '{"client_id": "an-ai-app"}');
SELECT test.err($q$SELECT public.recipe_share((test.v('m1') #>> '{}')::uuid, false, true)$q$, '42501', NULL, 'an AI app cannot make something public');
SELECT test.err($q$SELECT public.recipe_mine()$q$, '42501', NULL, 'nor look at what they share');

-- Checks
SELECT test.become('c2');
SELECT test.err($q$SELECT test.try('Bacon rice', test.dish('egg', 'rice'))$q$, '22023', 'recipe_word', 'a blocked word in the name');
SELECT test.err($q$SELECT test.try('Rice', test.dish('pork', 'rice'))$q$, '22023', 'recipe_word', 'or in an ingredient');
SELECT test.err($q$SELECT test.try('Rice', test.dish('egg', 'rice'), 'Order at 3344 5566')$q$, '22023', 'recipe_contact', 'no phone number');
SELECT test.err($q$SELECT test.try('Rice', jsonb_build_array(test.ing('Powder', 100, 400, 60, 60, 0)))$q$, '22023', 'recipe_macros', 'nor 120 g in 100 g');
SELECT test.err($q$SELECT test.try('Rice and dust', jsonb_build_array(test.ing('Dust', 100, 800, 10, 10, 1)))$q$, '22023', 'recipe_figures', 'calories that do not fit are asked about');
SELECT test.ok(test.look('Tray', 1, jsonb_build_array(test.ing('Dust', 100, 800, 10, 10, 1), test.ing('Rice', 2000, 130, 2.7, 28, 0.3))) -> 'odd' = '{"ingredients": ["Dust"], "serving": true}', 'and the preview names them');
SELECT test.keep('flag', test.try('Cocoa cup', jsonb_build_array(test.ing('Strong cocoa', 100, 100, 20, 58, 14)), NULL, true));
SELECT test.ok(test.code('flag') IS NOT NULL, 'shared when they say the figures are right');
-- The same dish, twice the size and in Arabic.
SELECT test.err($q$SELECT test.try('مجبوس', test.dish('صدر دجاج', 'أرز أبيض', 2) || jsonb_build_array(test.ing('Almarai yoghurt', 200, 60, 4, 5, 3)))$q$, '23505', 'recipe_same', 'the same recipe is not shared twice, in either language');
SELECT test.ok(test.look('X', 1, test.dish('صدر دجاج', 'أرز أبيض', 2) || jsonb_build_array(test.ing('Almarai yoghurt', 200, 60, 4, 5, 3))) -> 'same' = jsonb_build_object('code', test.code('r1'), 'name', 'Chicken machboos'), 'the preview says which one');
SELECT test.ok((SELECT p ->> 'same' IS NULL AND p #>> '{similar,code}' = test.code('r1')
                FROM (SELECT test.look('مكبوس دجاج', 4, test.dish('صدر دجاج', 'أرز أبيض', 1, 1.5)) AS p) AS x), 'one much like it is a warning');
SELECT test.ok((SELECT p ->> 'similar' IS NULL
                FROM (SELECT test.look('Tuna salad', 4, jsonb_build_array(test.ing('Tuna', 100, 130, 28, 0, 1))) AS p) AS x), 'another dish is not');

-- Five new ones a day.
SELECT test.try('Dish ' || n, jsonb_build_array(test.ing('Thing ' || n, 100, 100, 5, 20, 0))) FROM generate_series(1, 4) AS n;
SELECT test.err($q$SELECT test.try('Dish 9', jsonb_build_array(test.ing('Thing 9', 100, 100, 5, 20, 0)))$q$, '54000', 'recipe_today', 'five new recipes a day');

-- --------------------------------------------------------------------------
-- 4. Changing what was shared
-- --------------------------------------------------------------------------
SELECT test.become('c1');
SELECT public.portal_meal_save((test.v('m1') #>> '{}')::uuid, 'Chicken machboos', 5, public.portal_meals() #> '{0,ingredients}');
SELECT test.ok((public.portal_meals() #>> '{0,shared,changed}')::boolean AND public.recipe_open(test.code('r1')) ->> 'servings' = '4', 'a change in My meals is not a change for others');
SELECT public.recipe_share((test.v('m1') #>> '{}')::uuid, true, true);
SELECT test.ok((SELECT o ->> 'servings' = '5' AND o ->> 'version' = '2' AND o -> 'by' = '{"kind": "member", "name": "Sara H."}' AND o ->> 'code' = test.code('r1')
                FROM public.recipe_open(test.code('r1')) AS o), 'until they update it: the same address, a new version, and the name they chose');
SELECT public.portal_meal_save((test.v('m1') #>> '{}')::uuid, 'Machboos dijaj', 5, public.portal_meals() #> '{0,ingredients}', '');
SELECT public.recipe_share((test.v('m1') #>> '{}')::uuid, false, true);
SELECT test.ok((SELECT o ->> 'version' = '2' AND o ->> 'name' = 'Machboos dijaj' AND o -> 'instructions' = 'null' FROM public.recipe_open(test.code('r1')) AS o), 'a name or the instructions are not a new version');

-- --------------------------------------------------------------------------
-- 5. Coaches
-- --------------------------------------------------------------------------
SELECT test.become('b1');
SELECT test.ok(test.look('Shake', 1, jsonb_build_array(test.ing('Milk', 300, 60, 3, 5, 3))) -> 'as'
               = '{"kind": "coach", "name": "Dana Strong", "tenant_id": "dddddddd-dddd-4ddd-8ddd-dddddddddd01"}', 'a coach shares as their listing');
SELECT test.keep('coach', test.try('Overnight oats', jsonb_build_array(test.ing('Oats', 80, 380, 13, 66, 7), test.ing('Milk', 200, 60, 3, 5, 3)), NULL, false, true, 1));
SELECT test.keep('quiet', test.try('Banana oats', jsonb_build_array(test.ing('Oats', 80, 380, 13, 66, 7), test.ing('Banana', 200, 89, 1, 23, 0)), NULL, false, false, 1));
SELECT test.become('b2');
SELECT test.keep('coach2', test.try('Peanut oats', jsonb_build_array(test.ing('Oats', 80, 380, 13, 66, 7), test.ing('Peanut butter', 20, 590, 25, 20, 50)), NULL, false, true, 1));
SELECT test.anon();
SELECT test.ok(public.recipe_open(test.code('coach')) #>> '{by,kind}' = 'coach', 'Coach recipe, with their name');
SELECT test.ok(public.recipe_open(test.code('quiet')) -> 'by' = '{"kind": "anonymous"}', 'not when they chose no name');
SELECT test.ok(public.recipe_open(test.code('coach2')) -> 'by' = '{"kind": "member", "name": "Omar Q."}', 'nor without an active listing');

-- --------------------------------------------------------------------------
-- 6. Finding
-- --------------------------------------------------------------------------
SELECT test.ok(test.found('machboos') = 'Machboos dijaj' AND test.found('مجبوس') = 'Machboos dijaj' AND test.found('المكبوس') = 'Machboos dijaj', 'found in both languages');
SELECT test.ok(test.found('chicken') = 'Machboos dijaj', 'by what is in it');
SELECT test.ok(test.found('شوفان') LIKE 'Overnight oats, %' AND test.found('oats') LIKE 'Overnight oats, %', 'a coach''s comes first among equals');
SELECT test.ok(test.found('machbus') = 'Machboos dijaj', 'a spelling that is nearly right');
SELECT test.ok(test.found('%') IS NULL AND test.found('zzzz') IS NULL, 'and nothing when nothing fits');
SELECT test.ok(jsonb_array_length(public.recipe_search(NULL, 3)) = 3 AND jsonb_array_length(public.recipe_search('', 50)) = 9 AND jsonb_array_length(public.recipe_search('', 50, 8)) = 1, 'all of them, by pages');
SELECT test.ok((SELECT jsonb_array_length(s -> 'fresh') = 4 AND s -> 'liked' = '[]' AND s::text NOT LIKE '%000000000%c1%' FROM public.recipe_shelf() AS s), 'New: one from each person');

-- --------------------------------------------------------------------------
-- 7. Saving and logging
-- --------------------------------------------------------------------------
SELECT test.err($q$SELECT public.recipe_save(test.code('r1'), 2)$q$, '42501', NULL, 'signed out');
SELECT test.become('f1');
SELECT test.err($q$SELECT public.recipe_save(test.code('r1'), 2)$q$, '42501', 'tracking_locked', 'a free account can read, not save');
SELECT test.err($q$SELECT public.recipe_log(test.code('r1'), 2, current_date, 'lunch')$q$, '42501', 'tracking_locked', 'nor log');
RESET ROLE;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.recipe_uses), 'and it is not counted');
SELECT test.become('c3');
SELECT test.err($q$SELECT public.recipe_save(test.code('r1'), 1)$q$, '55000', 'recipe_changed', 'an older version is not quietly swapped');
SELECT test.keep('copy', to_jsonb(public.recipe_save(test.code('r1'), 2)));
SELECT test.ok(to_jsonb(public.recipe_save(test.code('r1'), 2)) = test.v('copy') AND jsonb_array_length(public.portal_meals()) = 1, 'saved once');
SELECT test.ok((public.recipe_open(test.code('r1')) ->> 'saved')::boolean, 'and the recipe says so');
SELECT public.recipe_log(test.code('r1'), 2, current_date, 'lunch', 2);
SELECT test.ok((SELECT f ->> 'name' = 'Machboos dijaj' AND (f ->> 'calories')::integer = 822 FROM jsonb_path_query(public.portal_fitness_day(current_date), 'strict $.**.food[*]') AS f LIMIT 1), 'two servings of five are in the log');
SELECT test.ok(public.portal_food_barcode('6281007012345') IS NULL, 'the author''s barcode did not come with it');
-- A copy cannot be shared as one's own.
SELECT test.err($q$SELECT public.recipe_share((test.v('copy') #>> '{}')::uuid, true, true)$q$, '23505', 'recipe_same', 'a saved copy is not theirs to share');
SELECT test.become('c1');
SELECT test.err($q$SELECT public.recipe_save(test.code('r1'), 2)$q$, '22023', 'recipe_own', 'one''s own is there already');
SELECT public.recipe_log(test.code('r1'), 2, current_date, 'lunch');
SELECT test.become('c4');
SELECT public.recipe_log(test.code('r1'), 2, current_date, 'dinner');
SELECT test.ok(public.recipe_open(test.code('r1')) -> 'people' = 'null', 'two people are not a number');
SELECT test.become('c5');
SELECT public.recipe_save(test.code('r1'), 2);
SELECT test.anon();
SELECT test.ok(public.recipe_open(test.code('r1')) ->> 'people' = '3', 'three are, and the author is not one of them');
SELECT test.ok(public.recipe_shelf() #>> '{liked,0,code}' = test.code('r1'), 'Liked this month');

-- --------------------------------------------------------------------------
-- 8. Reporting and hiding
-- --------------------------------------------------------------------------
SELECT test.err($q$SELECT public.recipe_report(test.code('r1'), 'spam')$q$, '42501', NULL, 'signed out');
SELECT test.become('c2');
SELECT test.err($q$SELECT public.recipe_report(test.code('r1'), 'boring')$q$, '22023', NULL, 'a reason from the list');
SELECT public.recipe_report(test.code('r1'), 'figures', ' The rice looks wrong ');
SELECT public.recipe_report(test.code('r1'), 'spam');
SELECT test.ok(public.recipe_open(test.code('r1')) IS NULL AND test.found('machboos') IS NULL, 'who reported it does not meet it again');
SELECT test.become('c6');
SELECT public.recipe_report(test.code('r1'), 'spam');
SELECT test.become('c3');
SELECT public.recipe_report(test.code('r1'), 'spam');
SELECT test.anon();
SELECT test.ok(public.recipe_open(test.code('r1')) IS NOT NULL, 'three reports, one from an account of three days: it stays');
SELECT test.become('c4');
SELECT public.recipe_report(test.code('r1'), 'copied');
SELECT test.anon();
SELECT test.ok(public.recipe_open(test.code('r1')) IS NULL, 'three older accounts hide it');
SELECT test.become('c1');
SELECT test.ok(public.recipe_mine() #>> '{recipes,0,state}' = 'checking' AND public.recipe_mine()::text NOT LIKE '%report%', 'its author sees that it is being checked, not by whom it was reported');
SELECT test.err($q$SELECT public.recipe_share((test.v('m1') #>> '{}')::uuid, true, true)$q$, '55000', 'recipe_hidden', 'and cannot put it back');
-- Nor share the same again under another meal.
SELECT test.err($q$SELECT test.try('Again', public.portal_meals() #> '{0,ingredients}')$q$, '23505', 'recipe_same', 'nor by another meal');

-- Hiding a person: an anonymous recipe hides that person's other anonymous ones only.
SELECT test.become('c5');
SELECT public.recipe_hide_author(test.code('quiet'));
SELECT test.ok(public.recipe_open(test.code('quiet')) IS NULL AND public.recipe_open(test.code('coach')) IS NOT NULL, 'hiding an anonymous one does not give away the named ones');
SELECT test.ok(public.recipe_mine() ->> 'hidden_people' = '1' AND public.recipe_mine()::text NOT LIKE '%b1%', 'a number, and no person');
SELECT public.recipe_show_everyone();
SELECT test.ok(public.recipe_open(test.code('quiet')) IS NOT NULL, 'and back');

-- --------------------------------------------------------------------------
-- 9. The owner
-- --------------------------------------------------------------------------
SELECT test.err($q$SELECT public.platform_list_recipes('reported')$q$, '42501', NULL, 'a customer is not the owner');
RESET ROLE;
UPDATE public.recipe_reports SET created_at = now() - interval '21 hours' WHERE reporter_id = test.u('c2');
SELECT test.become('a1');
SELECT test.keep('l', public.platform_list_recipes('reported'));
SELECT test.ok(test.v('l') -> 'counts' = '{"reported": 1, "hidden": 1, "flagged": 1, "all": 9}'::jsonb AND test.v('l') ->> 'total' = '1', 'the counts');
SELECT test.ok((SELECT r ->> 'author_email' = 'c1@secret.dev' AND r ->> 'state' = 'waiting' AND jsonb_array_length(r -> 'reports') = 4 AND NOT (r ->> 'named')::boolean
                       AND r #>> '{reports,0,note}' = 'The rice looks wrong' AND r::text NOT LIKE '%c2@secret%' AND r::text NOT LIKE '%reporter%'
                FROM (SELECT test.v('l') #> '{rows,0}' AS r) AS x), 'MTDRB sees whose it is, and never who reported it');
SELECT test.ok((SELECT i ->> 'title' = 'Recipe report open 21 hours: Machboos dijaj' AND i ->> 'kind' = 'recipes' AND i ->> 'urgency' = 'urgent' AND i::text NOT LIKE '%looks wrong%'
                FROM jsonb_path_query(public.platform_today(), 'strict $.**{1 to 2} ? (@.kind == "recipes")') AS i LIMIT 1), 'a report open 20 hours is in Needs you');
SELECT test.err($q$SELECT public.platform_recipe_decide((test.v('l') #>> '{rows,0,id}')::uuid, 'keep', '')$q$, '22023', NULL, 'a decision needs its reason');
SELECT public.platform_recipe_decide((test.v('l') #>> '{rows,0,id}')::uuid, 'keep', 'The figures are fine');
SELECT test.ok(public.platform_list_recipes('reported') ->> 'total' = '0', 'kept: the reports are closed');
SELECT test.become('c2');
SELECT test.ok(public.recipe_open(test.code('r1')) IS NOT NULL, 'and it is back');
-- The same three again cannot take it down.
SELECT public.recipe_report(test.code('r1'), 'spam');
SELECT test.become('c3');
SELECT public.recipe_report(test.code('r1'), 'spam');
SELECT test.become('c4');
SELECT public.recipe_report(test.code('r1'), 'spam');
SELECT test.anon();
SELECT test.ok(public.recipe_open(test.code('r1')) IS NOT NULL, 'one the owner kept stays up');
-- Until its author changes it.
SELECT test.become('c1');
SELECT public.portal_meal_save((test.v('m1') #>> '{}')::uuid, 'Machboos', 5, public.portal_meals() #> '{0,ingredients}');
SELECT public.recipe_share((test.v('m1') #>> '{}')::uuid, false, true);
RESET ROLE;
SELECT test.ok((SELECT kept_at IS NULL FROM public.recipes WHERE code = test.code('r1')), 'a change is looked at afresh');

SELECT test.become('a1');
SELECT public.platform_recipe_decide((SELECT (r ->> 'id')::uuid FROM jsonb_array_elements(public.platform_list_recipes('flagged') -> 'rows') AS r), 'stop', 'Adverts');
SELECT test.ok((SELECT count(*) = 5 AND bool_and(r ->> 'state' = 'hidden' AND (r ->> 'stopped')::boolean) FROM jsonb_array_elements(public.platform_list_recipes('all', 'C2@secret') -> 'rows') AS r), 'stopping somebody takes down all they share');
SELECT test.ok(public.platform_recipe_rules() #>> '{stopped,0,email}' = 'c2@secret.dev', 'and lists them');
SELECT test.become('c2');
SELECT test.err($q$SELECT public.recipe_share((public.portal_meals() #>> '{0,id}')::uuid, true, true)$q$, '42501', 'recipe_banned', 'they cannot share');
SELECT test.ok((SELECT bool_and(r ->> 'state' = 'removed') FROM jsonb_array_elements(public.recipe_mine() -> 'recipes') AS r), 'and are told it was removed');
SELECT test.become('a1');
SELECT public.platform_recipe_allow_person(test.u('c2'), 'Talked to them');
SELECT test.ok(public.platform_recipe_rules() -> 'stopped' = '[]', 'until they may again');
SELECT public.platform_blocked_term_set('  Crème-Fraîche ', 'blocked', 'Testing');
SELECT test.ok(public.platform_recipe_rules() -> 'terms' @> '[{"term": "creme fraiche", "allowed": false}]', 'the owner adds a word');
SELECT public.platform_blocked_term_set('creme fraiche', 'none', 'Testing');
SELECT test.err($q$SELECT public.platform_blocked_term_set('creme fraiche', 'none', 'Testing')$q$, 'P0002', NULL, 'and takes it off');
RESET ROLE;
SELECT test.ok((SELECT array_agg(DISTINCT action ORDER BY action) = ARRAY['allow_recipes', 'keep_recipe', 'set_blocked_term', 'stop_recipes'] FROM public.platform_audit_log), 'all in the audit log');

-- --------------------------------------------------------------------------
-- 10. Unsharing, and what outlives it
-- --------------------------------------------------------------------------
UPDATE public.app_entitlements SET status = 'revoked' WHERE user_id = test.u('c1');
SELECT test.become('c1');
SELECT test.err($q$SELECT public.recipe_share((test.v('m1') #>> '{}')::uuid, true, true)$q$, '42501', 'tracking_locked', 'sharing needs the tracker');
SELECT test.ok(public.recipe_open(test.code('r1')) IS NOT NULL AND jsonb_array_length(public.recipe_mine() -> 'recipes') = 1, 'what was shared stays when it ends');
SELECT public.recipe_unshare(test.code('r1'));
SELECT test.ok(public.recipe_mine() -> 'recipes' = '[]' AND public.recipe_open(test.code('r1')) IS NULL, 'and can be taken back without it');
SELECT test.become('c3');
SELECT test.ok(public.portal_meals() #>> '{0,name}' = 'Machboos dijaj', 'a saved copy stays');
SELECT test.err($q$SELECT public.recipe_log(test.code('r1'), 2, current_date, 'lunch')$q$, 'P0002', 'recipe_gone', 'the recipe itself is gone');
SELECT test.err($q$SELECT public.recipe_share((test.v('copy') #>> '{}')::uuid, true, true)$q$, '23505', 'recipe_same', 'and a copy does not bring it back');
SELECT test.ok((SELECT x #>> '{recipes,used,0,name}' IS NOT NULL AND jsonb_array_length(x #> '{recipes,reported}') = 2 AND x::text NOT LIKE '%Sara%' FROM public.portal_export() AS x), 'their own copy of their data has it');
RESET ROLE;
UPDATE public.app_entitlements SET status = 'active' WHERE user_id = test.u('c1');
SELECT test.become('c1');
SELECT public.recipe_share((test.v('m1') #>> '{}')::uuid, false, true);
SELECT test.ok(public.recipe_open(test.code('r1')) ->> 'people' = '3', 'shared again: the same address, and the count it had');
SELECT test.ok((SELECT x #>> '{recipes,shared,0,name}' = 'Machboos' FROM public.portal_export() AS x), 'their shared recipes are in their data');
RESET ROLE;
DELETE FROM auth.users WHERE id = test.u('c5');
SELECT test.ok(public.recipe_open(test.code('r1')) ->> 'people' = '3', 'a closed account does not lower the count');
DELETE FROM auth.users WHERE id = test.u('c1');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.recipes WHERE code = test.code('r1')), 'its author''s account takes the recipe with it');
SELECT test.become('c3');
SELECT test.ok(public.portal_meals() #>> '{0,name}' = 'Machboos dijaj' AND jsonb_array_length(public.portal_meals() #> '{0,ingredients}') = 3, 'and a saved copy still stays');

-- --------------------------------------------------------------------------
-- 11. Paused, and closed
-- --------------------------------------------------------------------------
RESET ROLE;
UPDATE public.platform_switches SET enabled = false WHERE key = 'recipes';
SELECT test.become('b1');
SELECT test.err($q$SELECT public.recipe_search('oats')$q$, '55000', 'paused', 'paused: no search');
SELECT test.err($q$SELECT public.recipe_shelf()$q$, '55000', 'paused', 'no shelf');
SELECT test.err($q$SELECT public.recipe_open(test.code('coach'))$q$, '55000', 'paused', 'no page');
SELECT test.err($q$SELECT public.recipe_share((public.portal_meals() #>> '{0,id}')::uuid, true, true)$q$, '55000', 'paused', 'no sharing');
SELECT public.recipe_unshare(test.code('coach'));
SELECT test.ok(jsonb_array_length(public.recipe_mine() -> 'recipes') = 1, 'taking one back always works');
RESET ROLE;
SELECT test.ok(public.app_switches() -> 'recipes' = 'false', 'the switch is in the list');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM unnest(ARRAY['recipes', 'recipe_uses', 'recipe_reports', 'recipe_hides', 'recipe_bans', 'blocked_terms', 'food_words']) AS t
  CROSS JOIN unnest(ARRAY['anon', 'authenticated']) AS r
  WHERE has_table_privilege(r, 'public.' || t, 'SELECT, INSERT, UPDATE, DELETE')
     OR NOT (SELECT c.relrowsecurity FROM pg_class AS c WHERE c.oid = ('public.' || t)::regclass)), 'every table is closed');
SELECT test.ok((SELECT array_agg(p.proname::text ORDER BY p.proname) = ARRAY['recipe_open', 'recipe_search', 'recipe_shelf']
                FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace AND p.proname ~ '^(recipe|food_(fold|key))' AND has_function_privilege('anon', p.oid, 'EXECUTE')),
               'signed out, only reading');
SELECT test.ok((SELECT array_agg(p.proname::text ORDER BY p.proname) = ARRAY['recipe_hide_author', 'recipe_log', 'recipe_mine', 'recipe_open', 'recipe_preview', 'recipe_report',
                                                                            'recipe_save', 'recipe_search', 'recipe_share', 'recipe_shelf', 'recipe_show_everyone', 'recipe_unshare']
                FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace AND p.proname ~ '^(recipe|food_(fold|key))' AND has_function_privilege('authenticated', p.oid, 'EXECUTE')),
               'and the helpers are nobody''s to call');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
