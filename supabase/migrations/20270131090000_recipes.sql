-- Community recipes: a saved meal its owner chose to share. Sharing makes a copy, so what somebody
-- changes later in My meals never changes what others see, and copies other people saved stay theirs.
--
--   * Reading is free and open to anyone, signed in or not. Saving and logging meet the tracker's lock
--     (fitness_tracking_gate), and sharing asks for it too; seeing one's own and unsharing never do.
--   * Nobody outside MTDRB learns who shared an anonymous recipe: no answer here carries the author's id.
--   * A recipe is never taken out of the table by unsharing it: what people did with it stays counted.
--   * Scanned products keep a mark (`scanned`), so Open Food Facts can be credited. The barcode itself
--     stays with the author: the barcode memory answers from a person's own entries only.
--   * Community recipes never fill the app's food list, and are always shown under their own label.

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE public.recipes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE DEFAULT substr(md5(gen_random_uuid()::text || gen_random_uuid()::text), 1, 12),
  author_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  meal_id uuid UNIQUE REFERENCES public.fitness_meals (id) ON DELETE SET NULL,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  servings smallint NOT NULL CHECK (servings BETWEEN 1 AND 50),
  ingredients jsonb NOT NULL CHECK (jsonb_typeof(ingredients) = 'array' AND jsonb_array_length(ingredients) BETWEEN 1 AND 30),
  instructions text CHECK (char_length(instructions) BETWEEN 1 AND 2000),
  -- For one serving, worked out here and never sent by the app.
  kcal integer NOT NULL,
  protein_g numeric(6, 1),
  carbs_g numeric(6, 1),
  fat_g numeric(6, 1),
  -- What search and the duplicate check read (recipe_words).
  name_text text NOT NULL,
  search_text text NOT NULL,
  dish_key text,
  parts text[] NOT NULL,
  fingerprint text NOT NULL,
  named boolean NOT NULL,
  -- Goes up when the ingredients or servings change; a name or the instructions do not count.
  version integer NOT NULL DEFAULT 1,
  shared_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  unshared_at timestamptz,
  hidden_at timestamptz,
  hidden_why text CHECK (hidden_why IN ('reports', 'mtdrb')),
  -- The author said unusual figures are right: for the owner to look at.
  flagged_at timestamptz,
  -- The owner looked at it as it is now and kept it. Any change by the author clears it.
  kept_at timestamptz,
  CHECK ((hidden_at IS NULL) = (hidden_why IS NULL))
);
CREATE INDEX recipes_author_idx ON public.recipes (author_id);
CREATE INDEX recipes_fingerprint_idx ON public.recipes (fingerprint);
CREATE INDEX recipes_shared_idx ON public.recipes (shared_at DESC) WHERE unshared_at IS NULL AND hidden_at IS NULL;
CREATE INDEX recipes_search_idx ON public.recipes USING gin (search_text extensions.gin_trgm_ops);

-- One row for each person who saved or logged a recipe, never its author. A closed account leaves the
-- row without the person, so a count never falls.
CREATE TABLE public.recipe_uses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipe_id uuid NOT NULL REFERENCES public.recipes (id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  first_saved_at timestamptz,
  first_logged_at timestamptz,
  UNIQUE (recipe_id, user_id)
);
CREATE INDEX recipe_uses_user_idx ON public.recipe_uses (user_id);

CREATE TABLE public.recipe_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipe_id uuid NOT NULL REFERENCES public.recipes (id) ON DELETE CASCADE,
  reporter_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  version integer NOT NULL,
  reason text NOT NULL CHECK (reason IN ('inappropriate', 'figures', 'copied', 'spam', 'other')),
  note text CHECK (char_length(note) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolution text CHECK (resolution IN ('kept', 'hidden')),
  CHECK ((resolved_at IS NULL) = (resolution IS NULL))
);
CREATE INDEX recipe_reports_recipe_idx ON public.recipe_reports (recipe_id);
CREATE INDEX recipe_reports_reporter_idx ON public.recipe_reports (reporter_id);
CREATE UNIQUE INDEX recipe_reports_once_idx ON public.recipe_reports (recipe_id, reporter_id) WHERE resolved_at IS NULL;

-- Whose recipes somebody does not want to see. Hiding an anonymous recipe hides that person's other
-- anonymous ones only: if their named ones went too, it would say who they are.
CREATE TABLE public.recipe_hides (
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  author_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  named boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, author_id, named)
);
CREATE INDEX recipe_hides_author_idx ON public.recipe_hides (author_id);

-- People the owner stopped from sharing recipes.
CREATE TABLE public.recipe_bans (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Words a shared recipe cannot hold, and the phrases that may hold one of them ("beef bacon"). Kept
-- folded (food_fold) and compared as whole words. The owner changes the list in the console.
CREATE TABLE public.blocked_terms (
  term text PRIMARY KEY CHECK (char_length(term) BETWEEN 2 AND 60),
  allowed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Every name the app's food list has for a food, folded: how a recipe is found in the other language
-- and how two spellings are known to be one food. Made from the list by
-- mtdrb-go/scripts/food-list/words-sql.mjs, and never filled from what people type.
CREATE TABLE public.food_words (
  word text PRIMARY KEY,
  key text NOT NULL
);
CREATE INDEX food_words_key_idx ON public.food_words (key);

ALTER TABLE public.recipes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recipe_uses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recipe_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recipe_hides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recipe_bans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blocked_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_words ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.recipes, public.recipe_uses, public.recipe_reports, public.recipe_hides, public.recipe_bans,
              public.blocked_terms, public.food_words
  FROM PUBLIC, anon, authenticated;

ALTER TABLE public.fitness_meals
  ADD COLUMN instructions text CHECK (char_length(instructions) BETWEEN 1 AND 2000),
  ADD COLUMN from_recipe uuid REFERENCES public.recipes (id) ON DELETE SET NULL;
CREATE INDEX fitness_meals_from_recipe_idx ON public.fitness_meals (from_recipe) WHERE from_recipe IS NOT NULL;

ALTER TABLE public.platform_switches DROP CONSTRAINT platform_switches_key_check;
ALTER TABLE public.platform_switches ADD CONSTRAINT platform_switches_key_check
  CHECK (key IN ('gym_signups', 'trainer_signups', 'marketplace', 'communities', 'ai_connector', 'reminders', 'notifications', 'public_pages', 'friend_invites', 'recipes'));
INSERT INTO public.platform_switches (key) VALUES ('recipes');

-- ---------------------------------------------------------------------------
-- 2. Words: folding, the food list and what may not be shared
-- ---------------------------------------------------------------------------
-- The twin of fold() in mtdrb-go/lib/foods.ts: change the two together (shared examples in
-- supabase/tests/recipes.test.sql and mtdrb-go/tests/foods.test.ts).
CREATE FUNCTION public.food_fold(p_text text)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT btrim(regexp_replace(regexp_replace(regexp_replace(
    translate(
      regexp_replace(normalize(lower(COALESCE(p_text, '')), NFKD), '[\u0300-\u036f\u064b-\u065f\u0670\u0640]', '', 'g'),
      'أإآٱةىگڭچپڤ', 'اااا' || 'هيككجبف'),
    '[’''`]', '', 'g'), '[-/().,]', ' ', 'g'), '\s+', ' ', 'g'));
$$;

-- The food a name stands for in the food list, or the folded name itself.
CREATE FUNCTION public.food_key(p_name text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT w.key FROM public.food_words AS w WHERE w.word = public.food_fold(p_name)), public.food_fold(p_name));
$$;

-- What search and the duplicate check read of a recipe: its names and its ingredients' names, each
-- with the food list's other names for the same food, in both languages.
CREATE FUNCTION public.recipe_words(p_name text, p_ingredients jsonb)
RETURNS TABLE (name_text text, search_text text, dish_key text, parts text[], fingerprint text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  WITH named AS (
    SELECT public.food_fold(p_name) AS name
  ), dish AS (
    -- Foods named inside the recipe's name, whole words only.
    SELECT w.key, max(char_length(w.word)) AS size
    FROM public.food_words AS w, named AS n
    WHERE char_length(w.word) >= 3 AND strpos(' ' || n.name || ' ', ' ' || w.word || ' ') > 0
    GROUP BY w.key
  ), part AS (
    SELECT public.food_key(e ->> 'name') AS key, min(public.food_fold(e ->> 'name')) AS name, sum((e ->> 'amount')::numeric) AS amount
    FROM jsonb_array_elements(p_ingredients) AS e
    GROUP BY 1
  ), texts AS (
    SELECT concat_ws(' ', (SELECT n.name FROM named AS n),
                     (SELECT string_agg(w.word, ' ' ORDER BY w.word) FROM public.food_words AS w JOIN dish AS d ON d.key = w.key)) AS name_text,
           concat_ws(' ', (SELECT string_agg(p.name, ' ' ORDER BY p.key) FROM part AS p),
                     (SELECT string_agg(w.word, ' ' ORDER BY w.word) FROM public.food_words AS w JOIN part AS p ON p.key = w.key)) AS part_text
  )
  SELECT t.name_text, t.name_text || ' ' || t.part_text,
         (SELECT d.key FROM dish AS d ORDER BY d.size DESC, d.key LIMIT 1),
         (SELECT array_agg(p.key ORDER BY p.key) FROM part AS p),
         (SELECT md5(string_agg(p.key || ':' || round(100 * p.amount / (SELECT sum(x.amount) FROM part AS x)), '|' ORDER BY p.key)) FROM part AS p)
  FROM texts AS t;
$$;

-- What stops a text from being shared: a blocked word, or a way to contact somebody or to advertise.
CREATE FUNCTION public.recipe_text_problem(p_text text)
RETURNS TABLE (problem text, word text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_plain text := lower(translate(COALESCE(p_text, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'));
  v_text text := ' ' || btrim(regexp_replace(public.food_fold(p_text), '[^[:alnum:]\u0621-\u064a]+', ' ', 'g')) || ' ';
  v_allowed text;
BEGIN
  IF v_plain ~ '@|https?:|www\.|[a-z0-9-]+\.(com|net|org|me|io|co|sa|ae|kw|qa|bh|om)([^a-z]|$)'
     OR v_plain ~ '\+?[0-9]([ .-]?[0-9]){7,}' THEN
    RETURN QUERY SELECT 'contact', NULL::text;
    RETURN;
  END IF;
  FOR v_allowed IN SELECT b.term FROM public.blocked_terms AS b WHERE b.allowed ORDER BY char_length(b.term) DESC LOOP
    v_text := replace(v_text, ' ' || v_allowed || ' ', ' . ');
  END LOOP;
  RETURN QUERY
    SELECT 'word', b.term
    FROM public.blocked_terms AS b
    WHERE NOT b.allowed
      AND (strpos(v_text, ' ' || b.term || ' ') > 0
           -- Arabic writes "the", "and", "with" onto the word. Not "like" (ك) alone: كسكس is couscous.
           OR (b.term ~ '[\u0621-\u064a]' AND v_text ~ (' ([وفبك]?ال|لل|[وفبل])?' || b.term || ' ')))
    ORDER BY b.term
    LIMIT 1;
END;
$$;

-- Figures that are probably a mistake, for the author to look at again.
CREATE FUNCTION public.recipe_odd_figures(p_ingredients jsonb, p_servings integer)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'ingredients', COALESCE((
      SELECT jsonb_agg(x.name ORDER BY x.n)
      FROM (
        SELECT e ->> 'name' AS name, n, (e ->> 'kcal')::numeric AS kcal,
               4 * (e ->> 'protein_g')::numeric + 4 * (e ->> 'carbs_g')::numeric + 9 * (e ->> 'fat_g')::numeric AS made
        FROM jsonb_array_elements(p_ingredients) WITH ORDINALITY AS i(e, n)
      ) AS x
      WHERE abs(x.kcal - x.made) > GREATEST(0.25 * GREATEST(x.kcal, x.made), 40)), '[]'::jsonb),
    'serving', (SELECT t.calories / p_servings > 2000 FROM public.fitness_ingredient_totals(p_ingredients) AS t));
$$;

-- The list everybody starts from: pork and alcohol (the owner's decision for the Gulf), and words of abuse.
-- "الخمر" is wine; "خمر" alone is letting dough rise, so it is not here.
INSERT INTO public.blocked_terms (term, allowed)
SELECT DISTINCT public.food_fold(t), false
FROM unnest(ARRAY[
  'pork', 'bacon', 'ham', 'gammon', 'prosciutto', 'pancetta', 'lard', 'guanciale', 'chorizo', 'pig', 'pigs',
  'خنزير', 'لحم خنزير', 'بيكون',
  'alcohol', 'beer', 'wine', 'vodka', 'whisky', 'whiskey', 'rum', 'gin', 'tequila', 'brandy', 'champagne', 'liqueur', 'bourbon', 'cognac', 'prosecco',
  'كحول', 'الخمر', 'خمور', 'بيره', 'نبيذ', 'فودكا', 'ويسكي', 'شمبانيا', 'تكيلا', 'براندي',
  'fuck', 'fucking', 'shit', 'bitch', 'cunt', 'dick', 'porn', 'sex', 'nigger', 'faggot', 'whore', 'slut',
  'كس', 'زب', 'طيز', 'شرموطه', 'قحبه', 'منيوك', 'خرا', 'سكس'
]) AS t;
INSERT INTO public.blocked_terms (term, allowed)
SELECT DISTINCT public.food_fold(t), true
FROM unnest(ARRAY[
  'beef bacon', 'turkey bacon', 'veal bacon', 'lamb bacon', 'chicken bacon', 'halal bacon', 'vegan bacon',
  'turkey ham', 'beef ham', 'chicken ham', 'halal ham', 'beef chorizo', 'chicken chorizo', 'turkey chorizo', 'halal chorizo',
  'ginger beer', 'root beer', 'non alcoholic beer', 'alcohol free beer', 'malt beer', 'non alcoholic', 'alcohol free', 'no alcohol', 'without alcohol',
  'wine vinegar', 'red wine vinegar', 'white wine vinegar', 'rice wine vinegar', 'sugar alcohol',
  'بيكون بقري', 'بيكون لحم', 'بيكون ديك رومي', 'بيكون الديك الرومي', 'بيكون دجاج', 'بيره شعير', 'بيره بدون كحول', 'بدون كحول', 'خالي من الكحول'
]) AS t;

-- ---------------------------------------------------------------------------
-- 3. Saved meals: instructions, and a mark for scanned products
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fitness_clean_ingredients(p_ingredients jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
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
      'barcode', v_barcode,
      -- Its figures came from a scanned product (Open Food Facts), also once the barcode is gone.
      'scanned', CASE WHEN v_barcode IS NOT NULL OR v_item -> 'scanned' = 'true'::jsonb THEN true END
    )));
  END LOOP;
  RETURN v_out;
END;
$function$;

CREATE FUNCTION public.recipe_instructions(p_text text)
RETURNS text
LANGUAGE plpgsql IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_text text := NULLIF(btrim(regexp_replace(replace(COALESCE(p_text, ''), E'\r', ''), '\n{3,}', E'\n\n', 'g'), E' \n\t'), '');
BEGIN
  IF char_length(v_text) > 2000 THEN
    RAISE EXCEPTION 'Keep the instructions under 2000 characters' USING ERRCODE = '22023';
  END IF;
  RETURN v_text;
END;
$$;

-- An older app sends no instructions: NULL leaves them as they are, '' takes them out.
DROP FUNCTION public.portal_meal_save(uuid, text, integer, jsonb);
CREATE FUNCTION public.portal_meal_save(p_id uuid, p_name text, p_servings integer, p_ingredients jsonb, p_instructions text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := public.fitness_me();
  v_name text := btrim(COALESCE(p_name, ''));
  v_ingredients jsonb := public.fitness_clean_ingredients(p_ingredients);
  v_instructions text := public.recipe_instructions(p_instructions);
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
    INSERT INTO public.fitness_meals (user_id, name, servings, ingredients, instructions)
    VALUES (v_user, v_name, p_servings, v_ingredients, v_instructions)
    RETURNING id INTO v_id;
    RETURN v_id;
  END IF;
  UPDATE public.fitness_meals AS m
  SET name = v_name, servings = p_servings, ingredients = v_ingredients,
      instructions = CASE WHEN p_instructions IS NULL THEN m.instructions ELSE v_instructions END, updated_at = now()
  WHERE m.id = p_id AND m.user_id = v_user
  RETURNING m.id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Meal not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4. What others see
-- ---------------------------------------------------------------------------
-- The coach's listing behind a person: a personal trainer's own business with an active listing.
CREATE FUNCTION public.recipe_coach(p_user uuid)
RETURNS TABLE (tenant_id uuid, name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT t.id, t.name
  FROM public.memberships AS m
  JOIN public.tenants AS t ON t.id = m.tenant_id AND t.kind = 'trainer'
  WHERE m.user_id = p_user AND m.role = 'admin' AND public.marketplace_is_listed(t.id)
  ORDER BY t.created_at, t.id
  LIMIT 1;
$$;

-- Whose recipe it is, as others read it. "anonymous" says nothing more.
CREATE FUNCTION public.recipe_by(p_author uuid, p_named boolean)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN NOT p_named THEN jsonb_build_object('kind', 'anonymous')
    ELSE COALESCE((SELECT jsonb_build_object('kind', 'coach', 'name', c.name, 'tenant_id', c.tenant_id) FROM public.recipe_coach(p_author) AS c),
                  jsonb_build_object('kind', 'member', 'name', public.community_person_name(p_author)))
  END;
$$;

-- How many people saved or logged it, from three up: fewer would say who did.
CREATE FUNCTION public.recipe_people(p_recipe uuid)
RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN count(*) >= 3 THEN count(*)::integer END FROM public.recipe_uses AS u WHERE u.recipe_id = p_recipe;
$$;

CREATE FUNCTION public.recipe_card(r public.recipes)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'code', r.code, 'name', r.name, 'servings', r.servings, 'version', r.version,
    'per_serving', jsonb_build_object('calories', r.kcal, 'protein_g', r.protein_g, 'carbs_g', r.carbs_g, 'fat_g', r.fat_g),
    'by', public.recipe_by(r.author_id, r.named),
    'people', public.recipe_people(r.id));
$$;

-- An ingredient as others see it: without the barcode, which stays with the author.
CREATE FUNCTION public.recipe_public_ingredients(p_ingredients jsonb)
RETURNS jsonb
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT jsonb_agg(CASE WHEN e ? 'barcode' THEN (e - 'barcode') || '{"scanned": true}'::jsonb ELSE e END ORDER BY n)
  FROM jsonb_array_elements(p_ingredients) WITH ORDINALITY AS x(e, n);
$$;

-- What its author sees of it. `changed`: the meal is no longer what was shared.
CREATE FUNCTION public.recipe_author_view(r public.recipes)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'code', r.code, 'name', r.name, 'meal_id', r.meal_id, 'named', r.named, 'shared_at', r.shared_at, 'people', public.recipe_people(r.id),
    'state', CASE r.hidden_why WHEN 'reports' THEN 'checking' WHEN 'mtdrb' THEN 'removed' ELSE 'live' END,
    'changed', COALESCE((
      SELECT (m.name, m.servings, m.instructions) IS DISTINCT FROM (r.name, r.servings, r.instructions)
             OR public.recipe_public_ingredients(m.ingredients) <> r.ingredients
      FROM public.fitness_meals AS m WHERE m.id = r.meal_id), false));
$$;

CREATE OR REPLACE FUNCTION public.portal_meals()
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
      'id', m.id, 'name', m.name, 'servings', m.servings, 'ingredients', m.ingredients, 'last_used_at', m.last_used_at,
      'per_serving', jsonb_build_object(
        'calories', round(t.calories / m.servings),
        'protein_g', round(t.protein_g / m.servings, 1),
        'carbs_g', round(t.carbs_g / m.servings, 1),
        'fat_g', round(t.fat_g / m.servings, 1)
      ),
      'instructions', m.instructions,
      'shared', (SELECT public.recipe_author_view(r) FROM public.recipes AS r WHERE r.meal_id = m.id AND r.unshared_at IS NULL)
    ) ORDER BY m.last_used_at DESC NULLS LAST, m.updated_at DESC, m.id)
    FROM public.fitness_meals AS m
    CROSS JOIN LATERAL public.fitness_ingredient_totals(m.ingredients) AS t
    WHERE m.user_id = v_user
  ), '[]'::jsonb);
END;
$function$;

-- Everything anybody may open now: shared, not hidden, and not by an account MTDRB has closed. Somebody
-- signed in does not meet what they reported, or the people they hid.
CREATE FUNCTION public.recipes_live()
RETURNS SETOF public.recipes
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.*
  FROM public.recipes AS r
  WHERE r.unshared_at IS NULL AND r.hidden_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = r.author_id AND u.banned_until > now())
    AND NOT EXISTS (SELECT 1 FROM public.recipe_hides AS h
                    WHERE h.user_id = (SELECT auth.uid()) AND h.author_id = r.author_id AND h.named = r.named)
    AND NOT EXISTS (SELECT 1 FROM public.recipe_reports AS p
                    WHERE p.recipe_id = r.id AND p.reporter_id = (SELECT auth.uid()) AND p.resolved_at IS NULL);
$$;

CREATE FUNCTION public.recipes_open()
RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.feature_is_on('recipes') THEN
    RAISE EXCEPTION 'Recipes are paused' USING ERRCODE = '55000', HINT = 'paused';
  END IF;
END;
$$;

-- The best match first: its name, then its ingredients, then a name spelt almost like it. Within each,
-- a coach's recipe and what people used in the last 90 days. Never by how few calories it has.
CREATE FUNCTION public.recipe_search(p_query text DEFAULT NULL, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_query text := left(public.food_fold(p_query), 60);
  v_words text[];
BEGIN
  PERFORM public.recipes_open();
  -- "المجبوس" is looked up as "مجبوس".
  SELECT array_agg('%' || replace(replace(replace(regexp_replace(w, '^ال(?=...)', ''), '\', '\\'), '%', '\%'), '_', '\_') || '%')
  INTO v_words
  FROM (SELECT w FROM regexp_split_to_table(v_query, ' ') AS w WHERE w <> '' LIMIT 6) AS x;

  RETURN COALESCE((
    SELECT jsonb_agg(public.recipe_card(f.r) ORDER BY f.tier, f.score DESC, f.shared_at DESC, f.id)
    FROM (
      SELECT r, r.id, r.shared_at, m.tier,
             (CASE WHEN r.named AND EXISTS (SELECT 1 FROM public.recipe_coach(r.author_id)) THEN 1 ELSE 0 END)
             + ln(1 + (SELECT count(*) FROM public.recipe_uses AS u WHERE u.recipe_id = r.id AND u.created_at > now() - interval '90 days')) AS score
      FROM public.recipes_live() AS r
      CROSS JOIN LATERAL (
        SELECT CASE
          WHEN v_words IS NULL THEN 1
          WHEN strpos(public.food_fold(r.name), v_query) = 1 THEN 0
          WHEN r.name_text LIKE ALL (v_words) THEN 1
          WHEN r.search_text LIKE ALL (v_words) THEN 2
          WHEN char_length(v_query) >= 4 AND extensions.word_similarity(v_query, r.name_text) >= 0.5 THEN 3
        END AS tier
      ) AS m
      WHERE m.tier IS NOT NULL
      ORDER BY m.tier, score DESC, r.shared_at DESC, r.id
      LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50) OFFSET GREATEST(COALESCE(p_offset, 0), 0)
    ) AS f
  ), '[]'::jsonb);
END;
$$;

-- What Recipes shows before a search: what people used this month, and what is new, one from each
-- person so that nobody fills the shelf.
CREATE FUNCTION public.recipe_shelf()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.recipes_open();
  RETURN jsonb_build_object(
    'liked', COALESCE((
      SELECT jsonb_agg(public.recipe_card(f.r) ORDER BY f.n DESC, f.shared_at DESC)
      FROM (
        SELECT r, r.shared_at, x.n
        FROM public.recipes_live() AS r
        JOIN (SELECT u.recipe_id, count(*) AS n FROM public.recipe_uses AS u
              WHERE u.created_at > now() - interval '30 days' GROUP BY u.recipe_id HAVING count(*) >= 3) AS x ON x.recipe_id = r.id
        ORDER BY x.n DESC, r.shared_at DESC
        LIMIT 10
      ) AS f), '[]'::jsonb),
    'fresh', COALESCE((
      SELECT jsonb_agg(public.recipe_card(f.r) ORDER BY f.shared_at DESC)
      FROM (
        SELECT d.r, d.shared_at
        FROM (SELECT DISTINCT ON (r.author_id) r, r.shared_at FROM public.recipes_live() AS r ORDER BY r.author_id, r.shared_at DESC, r.id) AS d
        ORDER BY d.shared_at DESC
        LIMIT 12
      ) AS f), '[]'::jsonb));
END;
$$;

-- One recipe, or NULL when it is not there any more.
CREATE FUNCTION public.recipe_open(p_code text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (SELECT auth.uid());
BEGIN
  PERFORM public.recipes_open();
  RETURN (
    SELECT public.recipe_card(r) || jsonb_build_object(
      'ingredients', r.ingredients,
      'instructions', r.instructions,
      'updated_at', r.updated_at,
      'mine', COALESCE(r.author_id = v_user, false),
      'saved', EXISTS (SELECT 1 FROM public.fitness_meals AS m WHERE m.user_id = v_user AND m.from_recipe = r.id))
    FROM public.recipes_live() AS r WHERE r.code = p_code);
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Sharing
-- ---------------------------------------------------------------------------
-- Making something public is a person's own press: never an AI app's.
CREATE FUNCTION public.recipe_me()
RETURNS uuid
LANGUAGE plpgsql STABLE
SET search_path = ''
AS $$
BEGIN
  IF public.from_ai_app() THEN
    RAISE EXCEPTION 'Recipes are shared from MTDRB Go itself' USING ERRCODE = '42501';
  END IF;
  RETURN public.fitness_me();
END;
$$;

-- A live or hidden recipe that is this one already: the same ingredients in the same proportions.
-- `code` is given only when it can be opened.
CREATE FUNCTION public.recipe_same(p_user uuid, p_meal uuid, p_fingerprint text)
RETURNS TABLE (code text, name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN r.unshared_at IS NULL AND r.hidden_at IS NULL THEN r.code END,
         CASE WHEN r.unshared_at IS NULL AND r.hidden_at IS NULL THEN r.name END
  FROM public.recipes AS r
  WHERE r.fingerprint = p_fingerprint
    AND r.meal_id IS DISTINCT FROM p_meal
    AND (r.unshared_at IS NULL OR r.hidden_at IS NOT NULL
         -- Somebody else's recipe does not come back because a saved copy of it is shared.
         OR (r.author_id <> p_user AND r.id = (SELECT m.from_recipe FROM public.fitness_meals AS m WHERE m.id = p_meal)))
  ORDER BY (r.unshared_at IS NULL AND r.hidden_at IS NULL) DESC, r.shared_at
  LIMIT 1;
$$;

-- Exactly what sharing a meal would show, and what stands in its way. Writes nothing.
CREATE FUNCTION public.recipe_preview(p_meal uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.recipe_me();
  v_meal public.fitness_meals;
  v_words record;
  v_problem record;
  v_same record;
BEGIN
  SELECT * INTO v_meal FROM public.fitness_meals AS m WHERE m.id = p_meal AND m.user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meal not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_words FROM public.recipe_words(v_meal.name, v_meal.ingredients);
  SELECT * INTO v_problem FROM public.recipe_text_problem(public.recipe_all_text(v_meal.name, v_meal.ingredients, v_meal.instructions));
  SELECT * INTO v_same FROM public.recipe_same(v_user, p_meal, v_words.fingerprint);
  RETURN jsonb_build_object(
    'as', public.recipe_by(v_user, true),
    'banned', EXISTS (SELECT 1 FROM public.recipe_bans AS b WHERE b.user_id = v_user),
    'problem', v_problem.problem,
    'word', v_problem.word,
    'odd', public.recipe_odd_figures(v_meal.ingredients, v_meal.servings),
    'same', CASE WHEN v_same IS NULL THEN NULL ELSE jsonb_build_object('code', v_same.code, 'name', v_same.name) END,
    'similar', (
      SELECT jsonb_build_object('code', r.code, 'name', r.name)
      FROM public.recipes_live() AS r
      WHERE r.meal_id IS DISTINCT FROM p_meal AND r.fingerprint <> v_words.fingerprint
        AND (r.dish_key = v_words.dish_key OR extensions.similarity(public.food_fold(r.name), public.food_fold(v_meal.name)) >= 0.55)
        AND (SELECT count(*) FROM unnest(r.parts) AS p WHERE p = ANY (v_words.parts))
            >= 0.6 * (SELECT count(DISTINCT p) FROM unnest(r.parts || v_words.parts) AS p)
      ORDER BY extensions.similarity(public.food_fold(r.name), public.food_fold(v_meal.name)) DESC, r.shared_at
      LIMIT 1));
END;
$$;

CREATE FUNCTION public.recipe_all_text(p_name text, p_ingredients jsonb, p_instructions text)
RETURNS text
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT concat_ws(E' \n ', p_name, (SELECT string_agg(e ->> 'name', E' \n ') FROM jsonb_array_elements(p_ingredients) AS e), p_instructions);
$$;

-- Shares a meal, or puts what it is now in place of what was shared. `p_mine`: they said it is theirs to
-- share; `p_sure`: that unusual figures are right.
CREATE FUNCTION public.recipe_share(p_meal uuid, p_named boolean, p_mine boolean, p_sure boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.recipe_me();
  v_meal public.fitness_meals;
  v_old public.recipes;
  v_new public.recipes;
  v_ingredients jsonb;
  v_totals record;
  v_words record;
  v_found record;
  v_odd jsonb;
  v_is_odd boolean;
  v_again boolean;
BEGIN
  PERFORM public.recipes_open();
  IF p_named IS NULL OR p_mine IS NOT TRUE THEN
    RAISE EXCEPTION 'Say that this recipe is yours to share' USING ERRCODE = '22023', HINT = 'recipe_mine';
  END IF;
  IF public.fitness_tracking_via(v_user) IS NULL THEN
    RAISE EXCEPTION 'Sharing a recipe is part of MTDRB Go''s personal tracker subscription'
      USING ERRCODE = '42501', HINT = 'tracking_locked';
  END IF;
  IF EXISTS (SELECT 1 FROM public.recipe_bans AS b WHERE b.user_id = v_user) THEN
    RAISE EXCEPTION 'You can''t share recipes' USING ERRCODE = '42501', HINT = 'recipe_banned';
  END IF;
  IF EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = v_user AND u.created_at > now() - interval '1 day') THEN
    RAISE EXCEPTION 'You can share recipes a day after joining' USING ERRCODE = '42501', HINT = 'recipe_new_account';
  END IF;
  SELECT * INTO v_meal FROM public.fitness_meals AS m WHERE m.id = p_meal AND m.user_id = v_user FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Meal not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_old FROM public.recipes AS r WHERE r.meal_id = p_meal;
  v_again := v_old.id IS NOT NULL AND v_old.unshared_at IS NULL;
  IF v_old.hidden_at IS NOT NULL THEN
    RAISE EXCEPTION 'MTDRB is checking this recipe' USING ERRCODE = '55000', HINT = 'recipe_hidden';
  END IF;

  SELECT * INTO v_found FROM public.recipe_text_problem(public.recipe_all_text(v_meal.name, v_meal.ingredients, v_meal.instructions));
  IF v_found.problem = 'contact' THEN
    RAISE EXCEPTION 'A recipe can''t hold a link, an email or a phone number' USING ERRCODE = '22023', HINT = 'recipe_contact';
  ELSIF v_found.problem = 'word' THEN
    RAISE EXCEPTION 'A recipe can''t hold this word' USING ERRCODE = '22023', HINT = 'recipe_word', DETAIL = v_found.word;
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_meal.ingredients) AS e
             WHERE COALESCE((e ->> 'protein_g')::numeric, 0) + COALESCE((e ->> 'carbs_g')::numeric, 0) + COALESCE((e ->> 'fat_g')::numeric, 0) > 101) THEN
    RAISE EXCEPTION 'An ingredient has more than 100 g of protein, carbs and fat in 100 g' USING ERRCODE = '22023', HINT = 'recipe_macros';
  END IF;
  v_odd := public.recipe_odd_figures(v_meal.ingredients, v_meal.servings);
  v_is_odd := jsonb_array_length(v_odd -> 'ingredients') > 0 OR (v_odd ->> 'serving')::boolean;
  IF v_is_odd AND p_sure IS NOT TRUE THEN
    RAISE EXCEPTION 'Some figures look wrong. Check them first' USING ERRCODE = '22023', HINT = 'recipe_figures';
  END IF;
  SELECT * INTO v_words FROM public.recipe_words(v_meal.name, v_meal.ingredients);
  IF EXISTS (SELECT 1 FROM public.recipe_same(v_user, p_meal, v_words.fingerprint)) THEN
    RAISE EXCEPTION 'This recipe is already shared' USING ERRCODE = '23505', HINT = 'recipe_same';
  END IF;
  IF NOT v_again AND (SELECT count(*) FROM public.recipes AS r WHERE r.author_id = v_user AND r.unshared_at IS NULL) >= 100 THEN
    RAISE EXCEPTION 'You can share up to 100 recipes' USING ERRCODE = '54000', HINT = 'recipe_many';
  END IF;
  IF NOT (CASE WHEN v_again THEN public.check_rate_limit('recipe_update:' || v_user::text, 20, 86400)
              ELSE public.check_rate_limit('recipe_share:' || v_user::text, 5, 86400) END) THEN
    RAISE EXCEPTION 'That is enough sharing for today' USING ERRCODE = '54000', HINT = 'recipe_today';
  END IF;

  v_ingredients := public.recipe_public_ingredients(v_meal.ingredients);
  SELECT * INTO v_totals FROM public.fitness_ingredient_totals(v_ingredients);
  IF v_old.id IS NULL THEN
    INSERT INTO public.recipes (author_id, meal_id, name, servings, ingredients, instructions, kcal, protein_g, carbs_g, fat_g,
                                name_text, search_text, dish_key, parts, fingerprint, named, flagged_at)
    VALUES (v_user, p_meal, v_meal.name, v_meal.servings, v_ingredients, v_meal.instructions, round(v_totals.calories / v_meal.servings),
            v_totals.protein_g / v_meal.servings, v_totals.carbs_g / v_meal.servings, v_totals.fat_g / v_meal.servings,
            v_words.name_text, v_words.search_text, v_words.dish_key, v_words.parts, v_words.fingerprint, p_named,
            CASE WHEN v_is_odd THEN now() END)
    RETURNING * INTO v_new;
  ELSE
    UPDATE public.recipes AS r
    SET name = v_meal.name, servings = v_meal.servings, ingredients = v_ingredients, instructions = v_meal.instructions,
        kcal = round(v_totals.calories / v_meal.servings),
        protein_g = v_totals.protein_g / v_meal.servings, carbs_g = v_totals.carbs_g / v_meal.servings, fat_g = v_totals.fat_g / v_meal.servings,
        name_text = v_words.name_text, search_text = v_words.search_text, dish_key = v_words.dish_key, parts = v_words.parts,
        fingerprint = v_words.fingerprint, named = p_named,
        version = r.version + CASE WHEN (r.servings, r.ingredients) IS DISTINCT FROM (v_meal.servings, v_ingredients) THEN 1 ELSE 0 END,
        updated_at = now(), unshared_at = NULL,
        -- What the owner kept is only what it was then.
        kept_at = CASE WHEN (r.name, r.servings, r.ingredients, r.instructions) IS DISTINCT FROM (v_meal.name, v_meal.servings, v_ingredients, v_meal.instructions)
                       THEN NULL ELSE r.kept_at END,
        flagged_at = CASE WHEN NOT v_is_odd THEN NULL
                          WHEN r.ingredients = v_ingredients AND r.servings = v_meal.servings THEN r.flagged_at
                          ELSE now() END
    WHERE r.id = v_old.id
    RETURNING * INTO v_new;
  END IF;
  RETURN public.recipe_author_view(v_new);
END;
$$;

-- Everything they share, also without a subscription.
CREATE FUNCTION public.recipe_mine()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.recipe_me();
BEGIN
  RETURN jsonb_build_object(
    'recipes', COALESCE((SELECT jsonb_agg(public.recipe_author_view(r) ORDER BY r.shared_at DESC, r.id)
                         FROM public.recipes AS r WHERE r.author_id = v_user AND r.unshared_at IS NULL), '[]'::jsonb),
    'hidden_people', (SELECT count(DISTINCT (h.author_id, h.named)) FROM public.recipe_hides AS h WHERE h.user_id = v_user));
END;
$$;

CREATE FUNCTION public.recipe_unshare(p_code text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.recipe_me();
BEGIN
  UPDATE public.recipes AS r SET unshared_at = now() WHERE r.code = p_code AND r.author_id = v_user AND r.unshared_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recipe not found' USING ERRCODE = 'P0002', HINT = 'recipe_gone';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Using somebody else's recipe
-- ---------------------------------------------------------------------------
-- The recipe as the person read it: another version, or none, is said and never quietly used.
CREATE FUNCTION public.recipe_to_use(p_code text, p_version integer)
RETURNS public.recipes
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_recipe public.recipes;
BEGIN
  PERFORM public.recipes_open();
  SELECT * INTO v_recipe FROM public.recipes_live() AS r WHERE r.code = p_code;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This recipe is not shared any more' USING ERRCODE = 'P0002', HINT = 'recipe_gone';
  END IF;
  IF v_recipe.version IS DISTINCT FROM p_version THEN
    RAISE EXCEPTION 'This recipe has changed' USING ERRCODE = '55000', HINT = 'recipe_changed';
  END IF;
  RETURN v_recipe;
END;
$$;

CREATE FUNCTION public.recipe_used(p_recipe public.recipes, p_user uuid, p_saved boolean)
RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.recipe_uses AS u (recipe_id, user_id, first_saved_at, first_logged_at)
  SELECT p_recipe.id, p_user, CASE WHEN p_saved THEN now() END, CASE WHEN NOT p_saved THEN now() END
  WHERE p_recipe.author_id <> p_user
  ON CONFLICT (recipe_id, user_id) DO UPDATE
  SET first_saved_at = COALESCE(u.first_saved_at, EXCLUDED.first_saved_at),
      first_logged_at = COALESCE(u.first_logged_at, EXCLUDED.first_logged_at);
$$;

-- A copy in My meals, theirs from then on. Saving the same one twice keeps one.
CREATE FUNCTION public.recipe_save(p_code text, p_version integer)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.recipe_me();
  v_recipe public.recipes := public.recipe_to_use(p_code, p_version);
  v_id uuid;
BEGIN
  IF v_recipe.author_id = v_user THEN
    RAISE EXCEPTION 'This is your own recipe' USING ERRCODE = '22023', HINT = 'recipe_own';
  END IF;
  SELECT m.id INTO v_id FROM public.fitness_meals AS m
  WHERE m.user_id = v_user AND m.from_recipe = v_recipe.id AND m.ingredients = v_recipe.ingredients AND m.servings = v_recipe.servings
  LIMIT 1;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);
  IF (SELECT count(*) FROM public.fitness_meals AS m WHERE m.user_id = v_user) >= 200 THEN
    RAISE EXCEPTION 'You can keep up to 200 meals' USING ERRCODE = '54000';
  END IF;
  -- Meets fitness_tracking_gate.
  INSERT INTO public.fitness_meals (user_id, name, servings, ingredients, instructions, from_recipe)
  VALUES (v_user, v_recipe.name, v_recipe.servings, v_recipe.ingredients, v_recipe.instructions, v_recipe.id)
  RETURNING id INTO v_id;
  PERFORM public.recipe_used(v_recipe, v_user, true);
  RETURN v_id;
END;
$$;

CREATE FUNCTION public.recipe_log(p_code text, p_version integer, p_day date, p_meal text, p_servings numeric DEFAULT 1)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.recipe_me();
  v_recipe public.recipes := public.recipe_to_use(p_code, p_version);
  v_food uuid;
BEGIN
  IF p_servings IS NULL OR p_servings < 0.1 OR p_servings > 50 THEN
    RAISE EXCEPTION 'Servings are 0.1 to 50' USING ERRCODE = '22023';
  END IF;
  -- Meets fitness_tracking_gate.
  v_food := public.fitness_food_write(v_user, NULL, p_day, p_meal, v_recipe.name,
                                      public.fitness_scale_ingredients(v_recipe.ingredients, p_servings / v_recipe.servings));
  PERFORM public.recipe_used(v_recipe, v_user, false);
  RETURN v_food;
END;
$$;

-- Three people with accounts older than a week, about the recipe as it is now, hide it until the owner has
-- looked. One the owner kept stays up, so a group cannot take a recipe down.
CREATE FUNCTION public.recipe_report(p_code text, p_reason text, p_note text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.recipe_me();
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_recipe public.recipes;
BEGIN
  SELECT * INTO v_recipe FROM public.recipes AS r WHERE r.code = p_code AND r.unshared_at IS NULL FOR UPDATE;
  IF NOT FOUND OR v_recipe.author_id = v_user THEN
    RAISE EXCEPTION 'This recipe is not shared any more' USING ERRCODE = 'P0002', HINT = 'recipe_gone';
  END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('inappropriate', 'figures', 'copied', 'spam', 'other') THEN
    RAISE EXCEPTION 'Pick a reason' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'Keep the note under 500 characters' USING ERRCODE = '22023';
  END IF;
  IF NOT public.check_rate_limit('recipe_report:' || v_user::text, 20, 86400) THEN
    RAISE EXCEPTION 'Too many reports today, try again tomorrow' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.recipe_reports (recipe_id, reporter_id, version, reason, note)
  VALUES (v_recipe.id, v_user, v_recipe.version, p_reason, v_note)
  ON CONFLICT (recipe_id, reporter_id) WHERE resolved_at IS NULL DO NOTHING;
  IF v_recipe.hidden_at IS NULL AND v_recipe.kept_at IS NULL AND (
    SELECT count(DISTINCT p.reporter_id)
    FROM public.recipe_reports AS p
    JOIN auth.users AS u ON u.id = p.reporter_id AND u.created_at < now() - interval '7 days'
    WHERE p.recipe_id = v_recipe.id AND p.resolved_at IS NULL AND p.created_at >= v_recipe.updated_at
  ) >= 3 THEN
    UPDATE public.recipes SET hidden_at = now(), hidden_why = 'reports' WHERE id = v_recipe.id;
  END IF;
END;
$$;

-- "Don't show me recipes from this person", without ever saying who an anonymous one is.
CREATE FUNCTION public.recipe_hide_author(p_code text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.recipe_me();
BEGIN
  INSERT INTO public.recipe_hides (user_id, author_id, named)
  SELECT v_user, r.author_id, r.named FROM public.recipes AS r WHERE r.code = p_code AND r.author_id <> v_user
  ON CONFLICT DO NOTHING;
END;
$$;

CREATE FUNCTION public.recipe_show_everyone()
RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path = ''
AS $$
  DELETE FROM public.recipe_hides AS h WHERE h.user_id = public.recipe_me();
$$;

-- ---------------------------------------------------------------------------
-- 7. The owner's side
-- ---------------------------------------------------------------------------
ALTER TABLE public.platform_audit_log DROP CONSTRAINT IF EXISTS platform_audit_log_action_check;
ALTER TABLE public.platform_audit_log ADD CONSTRAINT platform_audit_log_action_check
  CHECK (action IN (
    'grant_access', 'revoke_access', 'note',
    'suspend_gym', 'unsuspend_gym', 'delete_gym',
    'ban_user', 'unban_user', 'reset_mfa', 'change_role', 'delete_user',
    'create_gym',
    'self_delete_gym', 'self_delete_user',
    'create_trainer',
    'grant_tracking', 'revoke_tracking',
    'save_cost', 'delete_cost', 'hide_item', 'unhide_item',
    'dismiss_report', 'remove_post', 'delete_community',
    'hide_listing', 'show_listing',
    'set_switch', 'set_friend_offer',
    'save_announcement', 'end_announcement',
    'update_business',
    'confirm_email', 'send_reset_email', 'send_confirmation_email',
    'set_problem', 'page_rename', 'page_name_take', 'page_name_free',
    'keep_recipe', 'hide_recipe', 'stop_recipes', 'allow_recipes', 'set_blocked_term'
  ));

-- What needs a look, oldest first; never who reported it.
CREATE FUNCTION public.platform_list_recipes(p_filter text DEFAULT 'reported', p_search text DEFAULT NULL, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_search text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_result jsonb;
BEGIN
  PERFORM public.require_platform_admin();
  IF p_filter IS NULL OR p_filter NOT IN ('reported', 'hidden', 'flagged', 'all') THEN
    RAISE EXCEPTION 'Unknown filter' USING ERRCODE = '22023';
  END IF;
  WITH facts AS (
    SELECT r AS recipe, r.id, r.shared_at, u.email::text AS email,
           (SELECT count(*) FROM public.recipe_reports AS p WHERE p.recipe_id = r.id AND p.resolved_at IS NULL) AS open_reports,
           (SELECT min(p.created_at) FROM public.recipe_reports AS p WHERE p.recipe_id = r.id AND p.resolved_at IS NULL) AS oldest,
           (r.hidden_at IS NOT NULL) AS hidden,
           (r.flagged_at IS NOT NULL AND r.kept_at IS NULL AND r.hidden_at IS NULL AND r.unshared_at IS NULL) AS flagged
    FROM public.recipes AS r
    LEFT JOIN auth.users AS u ON u.id = r.author_id
  ), found AS (
    SELECT f.* FROM facts AS f
    WHERE CASE p_filter WHEN 'reported' THEN f.open_reports > 0 WHEN 'hidden' THEN f.hidden WHEN 'flagged' THEN f.flagged ELSE true END
      AND (v_search IS NULL OR strpos((f.recipe).search_text, public.food_fold(v_search)) > 0 OR strpos(lower(f.email), lower(v_search)) > 0)
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM found),
    'counts', (SELECT jsonb_build_object('reported', count(*) FILTER (WHERE f.open_reports > 0), 'hidden', count(*) FILTER (WHERE f.hidden),
                                         'flagged', count(*) FILTER (WHERE f.flagged), 'all', count(*)) FROM facts AS f),
    'rows', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id, 'code', (f.recipe).code, 'name', (f.recipe).name, 'servings', (f.recipe).servings, 'ingredients', (f.recipe).ingredients,
        'instructions', (f.recipe).instructions, 'kcal', (f.recipe).kcal, 'protein_g', (f.recipe).protein_g, 'carbs_g', (f.recipe).carbs_g, 'fat_g', (f.recipe).fat_g,
        'named', (f.recipe).named, 'author_id', (f.recipe).author_id, 'author_email', f.email, 'shared_at', f.shared_at, 'updated_at', (f.recipe).updated_at,
        'state', CASE WHEN (f.recipe).hidden_why = 'mtdrb' THEN 'hidden' WHEN f.hidden THEN 'waiting' WHEN (f.recipe).unshared_at IS NOT NULL THEN 'unshared' ELSE 'live' END,
        'flagged', f.flagged, 'kept_at', (f.recipe).kept_at,
        'odd', public.recipe_odd_figures((f.recipe).ingredients, (f.recipe).servings),
        'people', (SELECT count(*) FROM public.recipe_uses AS u WHERE u.recipe_id = f.id),
        'stopped', EXISTS (SELECT 1 FROM public.recipe_bans AS b WHERE b.user_id = (f.recipe).author_id),
        'reports', COALESCE((SELECT jsonb_agg(jsonb_build_object('reason', p.reason, 'note', p.note, 'created_at', p.created_at) ORDER BY p.created_at, p.id)
                             FROM public.recipe_reports AS p WHERE p.recipe_id = f.id AND p.resolved_at IS NULL), '[]'::jsonb)
      ) ORDER BY f.oldest NULLS LAST, f.shared_at DESC, f.id)
      FROM (SELECT * FROM found AS x ORDER BY x.oldest NULLS LAST, x.shared_at DESC, x.id
            LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100) OFFSET GREATEST(COALESCE(p_offset, 0), 0)) AS f), '[]'::jsonb))
  INTO v_result;
  RETURN v_result;
END;
$$;

-- keep: it stays as it is (or comes back). hide: nobody sees it. stop: also every other recipe of theirs, and
-- they cannot share again. Each closes the open reports about what it decides.
CREATE FUNCTION public.platform_recipe_decide(p_id uuid, p_action text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text;
  v_recipe public.recipes;
  v_ids uuid[] := ARRAY[p_id];
  v_closed integer;
BEGIN
  PERFORM public.require_platform_admin();
  v_reason := public.platform_reason(p_reason);
  IF p_action IS NULL OR p_action NOT IN ('keep', 'hide', 'stop') THEN
    RAISE EXCEPTION 'Unknown action' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_recipe FROM public.recipes AS r WHERE r.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recipe not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_action = 'keep' THEN
    UPDATE public.recipes SET hidden_at = NULL, hidden_why = NULL, kept_at = now() WHERE id = p_id;
  ELSE
    IF p_action = 'stop' THEN
      INSERT INTO public.recipe_bans (user_id, reason) VALUES (v_recipe.author_id, v_reason) ON CONFLICT (user_id) DO NOTHING;
      SELECT array_agg(r.id) INTO v_ids FROM public.recipes AS r WHERE r.author_id = v_recipe.author_id AND (r.unshared_at IS NULL OR r.id = p_id);
    END IF;
    UPDATE public.recipes SET hidden_at = COALESCE(hidden_at, now()), hidden_why = 'mtdrb', kept_at = NULL WHERE id = ANY (v_ids);
  END IF;
  UPDATE public.recipe_reports SET resolved_at = now(), resolution = CASE WHEN p_action = 'keep' THEN 'kept' ELSE 'hidden' END
  WHERE recipe_id = ANY (v_ids) AND resolved_at IS NULL;
  GET DIAGNOSTICS v_closed = ROW_COUNT;
  PERFORM public.platform_write_audit(
    CASE p_action WHEN 'keep' THEN 'keep_recipe' WHEN 'hide' THEN 'hide_recipe' ELSE 'stop_recipes' END, NULL, NULL,
    jsonb_build_object('reason', v_reason, 'name', v_recipe.name, 'user_id', v_recipe.author_id, 'reports', v_closed));
  RETURN jsonb_build_object('id', p_id, 'closed', v_closed);
END;
$$;

CREATE FUNCTION public.platform_recipe_rules()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.require_platform_admin();
  RETURN jsonb_build_object(
    'terms', COALESCE((SELECT jsonb_agg(jsonb_build_object('term', b.term, 'allowed', b.allowed) ORDER BY b.allowed, b.term COLLATE "C") FROM public.blocked_terms AS b), '[]'::jsonb),
    'stopped', COALESCE((SELECT jsonb_agg(jsonb_build_object('user_id', b.user_id, 'email', u.email::text, 'reason', b.reason, 'created_at', b.created_at) ORDER BY b.created_at DESC)
                         FROM public.recipe_bans AS b LEFT JOIN auth.users AS u ON u.id = b.user_id), '[]'::jsonb));
END;
$$;

CREATE FUNCTION public.platform_blocked_term_set(p_term text, p_state text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text;
  v_term text := btrim(regexp_replace(public.food_fold(p_term), '[^[:alnum:]\u0621-\u064a]+', ' ', 'g'));
BEGIN
  PERFORM public.require_platform_admin();
  v_reason := public.platform_reason(p_reason);
  IF char_length(v_term) NOT BETWEEN 2 AND 60 THEN
    RAISE EXCEPTION 'A word or phrase is 2 to 60 characters' USING ERRCODE = '22023';
  END IF;
  IF p_state IS NULL OR p_state NOT IN ('blocked', 'allowed', 'none') THEN
    RAISE EXCEPTION 'Unknown action' USING ERRCODE = '22023';
  END IF;
  IF p_state = 'none' THEN
    DELETE FROM public.blocked_terms AS b WHERE b.term = v_term;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'This word is not on the list' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    INSERT INTO public.blocked_terms (term, allowed) VALUES (v_term, p_state = 'allowed')
    ON CONFLICT (term) DO UPDATE SET allowed = EXCLUDED.allowed;
  END IF;
  PERFORM public.platform_write_audit('set_blocked_term', NULL, NULL, jsonb_build_object('reason', v_reason, 'name', v_term, 'to', p_state));
  RETURN jsonb_build_object('term', v_term, 'state', p_state);
END;
$$;

-- They can share again. What was hidden stays hidden until it is kept, one by one.
CREATE FUNCTION public.platform_recipe_allow_person(p_user uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text;
BEGIN
  PERFORM public.require_platform_admin();
  v_reason := public.platform_reason(p_reason);
  DELETE FROM public.recipe_bans AS b WHERE b.user_id = p_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This person can share already' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.platform_write_audit('allow_recipes', NULL, NULL, jsonb_build_object('reason', v_reason, 'user_id', p_user));
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_today_items()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  WITH facts AS (
    SELECT * FROM public.platform_tenant_facts()
  ),
  all_items AS (
    -- function:<name>
    SELECT
      'function:' || fe.function_name AS item_key,
      'urgent'::text AS urgency,
      'function'::text AS kind,
      fe.function_name || ' is failing' AS title,
      count(*) || CASE WHEN count(*) = 1 THEN ' error' ELSE ' errors' END || ' in the last hour. Latest: '
        || COALESCE((
          SELECT left(x.message, 200)
          FROM public.platform_function_errors AS x
          WHERE x.function_name = fe.function_name
          ORDER BY x.created_at DESC, x.id DESC
          LIMIT 1
        ), '') AS detail,
      min(fe.created_at) AS since,
      NULL::uuid AS tenant_id,
      NULL::uuid AS user_id,
      NULL::text AS email
    FROM public.platform_function_errors AS fe
    WHERE fe.created_at > now() - interval '60 minutes'
    GROUP BY fe.function_name

    UNION ALL
    -- reports:<community id>: the community's name, its owner's email, how
    -- many reports, the oldest one's age and reason; never the post or who
    -- reported it.
    SELECT
      'reports:' || c.id,
      'urgent',
      'reports',
      'Community report open ' || r.hours || ' hours: ' || left(c.name, 60),
      r.open_reports || CASE WHEN r.open_reports = 1 THEN ' open report' ELSE ' open reports' END
        || ', the oldest ' || r.hours || ' hours old (' || r.oldest_reason || ')',
      r.oldest_at,
      NULL::uuid,
      c.owner_id,
      u.email::text
    FROM (
      SELECT
        cr.community_id,
        count(*) AS open_reports,
        min(cr.created_at) AS oldest_at,
        floor(extract(epoch FROM now() - min(cr.created_at)) / 3600)::integer AS hours,
        (array_agg(cr.reason ORDER BY cr.created_at, cr.id))[1] AS oldest_reason
      FROM public.community_reports AS cr
      WHERE cr.resolved_at IS NULL
      GROUP BY cr.community_id
      HAVING min(cr.created_at) <= now() - interval '20 hours'
    ) AS r
    JOIN public.communities AS c ON c.id = r.community_id
    LEFT JOIN auth.users AS u ON u.id = c.owner_id

    UNION ALL
    -- recipes:<recipe id>: a shared recipe with a report still open; never who reported it.
    SELECT
      'recipes:' || r.id,
      'urgent',
      'recipes',
      'Recipe report open ' || p.hours || ' hours: ' || left(r.name, 60),
      p.open_reports || CASE WHEN p.open_reports = 1 THEN ' open report' ELSE ' open reports' END
        || ', the oldest ' || p.hours || ' hours old' || CASE WHEN r.hidden_at IS NOT NULL THEN '. It is hidden until you look' ELSE '' END,
      p.oldest_at,
      NULL::uuid,
      r.author_id,
      u.email::text
    FROM (
      SELECT x.recipe_id, count(*) AS open_reports, min(x.created_at) AS oldest_at,
             floor(extract(epoch FROM now() - min(x.created_at)) / 3600)::integer AS hours
      FROM public.recipe_reports AS x
      WHERE x.resolved_at IS NULL
      GROUP BY x.recipe_id
      HAVING min(x.created_at) <= now() - interval '20 hours'
    ) AS p
    JOIN public.recipes AS r ON r.id = p.recipe_id
    LEFT JOIN auth.users AS u ON u.id = r.author_id

    UNION ALL
    -- site:down
    SELECT
      'site:down',
      'urgent',
      'site',
      'The website is not answering',
      'The last ' || h.consecutive_failures || ' checks of mtdrb.net failed',
      COALESCE((
        SELECT min(sc.checked_at)
        FROM public.platform_site_checks AS sc
        WHERE NOT sc.ok
          AND sc.checked_at > COALESCE(
            (SELECT max(good.checked_at) FROM public.platform_site_checks AS good WHERE good.ok),
            '-infinity'::timestamptz
          )
      ), h.checked_at),
      NULL::uuid,
      NULL::uuid,
      NULL::text
    FROM public.platform_health_checks AS h
    WHERE h.check_name = 'site' AND NOT h.ok AND h.consecutive_failures >= 2

    UNION ALL
    -- email:unconfirmed: a symptom (check SMTP), not a delivery report
    SELECT
      'email:unconfirmed',
      'urgent',
      'email',
      'Sign-up emails may not be arriving',
      s.n || ' people signed up with an email address between 24 hours and 1 hour ago and none has confirmed it. Check the email (SMTP) settings.',
      s.first_at,
      NULL::uuid,
      NULL::uuid,
      NULL::text
    FROM (
      SELECT count(*) AS n, count(u.email_confirmed_at) AS confirmed, min(u.created_at) AS first_at
      FROM auth.users AS u
      WHERE u.created_at >= now() - interval '24 hours'
        AND u.created_at < now() - interval '1 hour'
        AND u.invited_at IS NULL
        AND u.deleted_at IS NULL
        AND NOT COALESCE(u.is_anonymous, false)
        AND u.raw_app_meta_data ->> 'provider' = 'email'
    ) AS s
    WHERE s.n >= 3 AND s.confirmed = 0

    UNION ALL
    -- sync:failing
    SELECT
      'sync:failing',
      'urgent',
      'sync',
      'App Store purchases are not syncing',
      'apple-subscription-sync recorded an error and no App Store event arrived in the last hour',
      (
        SELECT min(fe.created_at)
        FROM public.platform_function_errors AS fe
        WHERE fe.function_name = 'apple-subscription-sync' AND fe.created_at > now() - interval '60 minutes'
      ),
      NULL::uuid,
      NULL::uuid,
      NULL::text
    WHERE EXISTS (
        SELECT 1 FROM public.platform_function_errors AS fe
        WHERE fe.function_name = 'apple-subscription-sync' AND fe.created_at > now() - interval '60 minutes'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.platform_billing_events AS be
        WHERE be.received_at > now() - interval '60 minutes'
      )

    UNION ALL
    -- payment:<tenant id>: never for a test purchase
    SELECT
      'payment:' || f.id,
      'today',
      'payment',
      'Payment failing: ' || left(f.name, 80),
      CASE WHEN f.grace_until IS NOT NULL
        THEN 'The renewal payment failed; access continues until '
          || to_char(f.grace_until AT TIME ZONE 'UTC', 'DD Mon YYYY') || ' while it is retried'
        ELSE 'The renewal payment failed'
      END,
      COALESCE(f.current_period_end, f.created_at),
      f.id,
      NULL::uuid,
      f.admin_email
    FROM facts AS f
    WHERE f.access_state = 'past_due' AND NOT f.is_test

    UNION ALL
    -- ending:<tenant id>: the owner's free access
    SELECT
      'ending:' || f.id,
      'today',
      'ending',
      'Free access ends soon: ' || left(f.name, 80),
      'Free access ends on ' || to_char(f.ends_at AT TIME ZONE 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC',
      f.ends_at - interval '3 days',
      f.id,
      NULL::uuid,
      f.admin_email
    FROM facts AS f
    WHERE f.access_state = 'complimentary'
      AND f.ends_at IS NOT NULL
      AND f.ends_at <= now() + interval '3 days'

    UNION ALL
    -- ending-tracker:<user id>: the owner's free personal tracker
    SELECT
      'ending-tracker:' || g.user_id,
      'today',
      'ending-tracker',
      'Free tracker ends soon: ' || COALESCE(u.email::text, 'a customer'),
      'Free personal tracker access ends on ' || to_char(g.until AT TIME ZONE 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC',
      g.until - interval '3 days',
      NULL::uuid,
      g.user_id,
      u.email::text
    FROM public.platform_tracking_grants AS g
    LEFT JOIN auth.users AS u ON u.id = g.user_id
    WHERE g.until IS NOT NULL
      AND g.until > now()
      AND g.until <= now() + interval '3 days'

    UNION ALL
    -- stuck:<tenant id>
    SELECT
      'stuck:' || f.id,
      'today',
      'stuck',
      left(f.name, 80) || ' has not subscribed',
      'Signed up ' || floor(extract(epoch FROM now() - f.created_at) / 86400)::integer || ' days ago and has no plan yet',
      f.created_at + interval '3 days',
      f.id,
      NULL::uuid,
      f.admin_email
    FROM facts AS f
    WHERE f.access_state = 'awaiting_activation'
      AND f.created_at <= now() - interval '3 days'

    UNION ALL
    -- setup:<SECRET>: the names the setup check found missing (never a value)
    SELECT
      'setup:' || m.secret_name,
      'today',
      'setup',
      m.secret_name || ' is not set',
      'Add it in Supabase: Edge Functions, Secrets',
      h.checked_at,
      NULL::uuid,
      NULL::uuid,
      NULL::text
    FROM public.platform_health_checks AS h
    CROSS JOIN LATERAL jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(h.detail -> 'missing') = 'array' THEN h.detail -> 'missing' ELSE '[]'::jsonb END
    ) AS m(secret_name)
    WHERE h.check_name = 'setup' AND m.secret_name ~ '^[A-Z0-9_]{1,64}$'

    UNION ALL
    -- setup:alert-job
    SELECT
      'setup:alert-job',
      'today',
      'setup',
      'The alert check is not running',
      CASE WHEN j.last_at IS NULL
        THEN 'No check has been recorded yet'
        ELSE 'No check has been recorded since ' || to_char(j.last_at AT TIME ZONE 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC'
      END,
      j.last_at + interval '60 minutes',
      NULL::uuid,
      NULL::uuid,
      NULL::text
    FROM (SELECT max(h.checked_at) AS last_at FROM public.platform_health_checks AS h) AS j
    WHERE j.last_at IS NULL OR j.last_at <= now() - interval '60 minutes'

    UNION ALL
    -- crash:<problem id>: something in MTDRB Go or on the website stopped working for people
    -- today or yesterday. Somebody who could not buy is urgent at once. The five that most met;
    -- one that lets people go on only when it is everywhere.
    SELECT x.* FROM (
      SELECT
        'crash:' || p.id,
        CASE WHEN p.kind = 'payment' OR (p.kind <> 'error' AND r.recent >= 5) THEN 'urgent' ELSE 'today' END,
        'crash',
        CASE p.kind
          WHEN 'payment' THEN 'Buying a subscription does not work for somebody'
          WHEN 'crash' THEN CASE p.app WHEN 'ios' THEN 'MTDRB Go closes by itself' ELSE 'The website stops by itself' END
          WHEN 'screen' THEN CASE p.app WHEN 'ios' THEN 'A page in MTDRB Go does not open' ELSE 'A page of the website does not open' END
          ELSE CASE p.app WHEN 'ios' THEN 'Something in MTDRB Go keeps failing' ELSE 'Something on the website keeps failing' END
        END || COALESCE(': ' || left(p.screen, 60), ''),
        r.recent || CASE WHEN r.recent = 1 THEN ' report' ELSE ' reports' END || ' today and yesterday'
          || COALESCE(', newest version ' || p.last_version, '') || '. ' || left(p.message, 160),
        COALESCE(p.came_back_at, p.first_seen_at),
        NULL::uuid,
        NULL::uuid,
        NULL::text
      FROM public.app_problems AS p
      CROSS JOIN LATERAL (
        SELECT COALESCE(sum(d.reports), 0) AS recent FROM public.app_problem_days AS d
        WHERE d.problem_id = p.id AND d.day >= (now() AT TIME ZONE 'UTC')::date - 1
      ) AS r
      WHERE p.status = 'open' AND p.last_seen_at > now() - interval '48 hours'
        AND r.recent >= CASE WHEN p.kind = 'error' THEN 10 ELSE 1 END
      ORDER BY (p.kind <> 'payment'), (p.kind = 'error'), r.recent DESC, p.last_seen_at DESC, p.id
      LIMIT 5
    ) AS x

    UNION ALL
    -- push:stopped: phone notifications wait, or Expo refuses them
    SELECT
      'push:stopped',
      'urgent',
      'push',
      'Phone notifications are not going out',
      concat_ws(' ', s.problem, CASE WHEN w.n > 0
        THEN w.n || CASE WHEN w.n = 1 THEN ' has' ELSE ' have' END || ' waited more than an hour.' END),
      LEAST(CASE WHEN s.problem IS NOT NULL THEN s.problem_at END, w.oldest),
      NULL::uuid,
      NULL::uuid,
      NULL::text
    FROM public.push_status AS s
    CROSS JOIN (
      SELECT count(*) AS n, min(n.send_after) AS oldest FROM public.app_notices AS n
      WHERE n.push = 'queued' AND n.send_after < now() - interval '1 hour'
    ) AS w
    WHERE public.feature_is_on('notifications')
      AND ((s.problem IS NOT NULL AND s.problem_at > now() - interval '24 hours') OR w.n > 0)
  ),
  hidden_keys AS (
    SELECT hd.item_key, hd.hidden_until
    FROM public.platform_today_hidden AS hd
    WHERE hd.hidden_until > now()
  ),
  shown AS (
    SELECT ai.*
    FROM all_items AS ai
    WHERE NOT EXISTS (SELECT 1 FROM hidden_keys AS hk WHERE hk.item_key = ai.item_key)
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'headline', jsonb_build_object(
      'new_accounts_24h',
        (SELECT count(*) FROM public.platform_customer_facts() AS c WHERE c.created_at >= now() - interval '24 hours')
        + (SELECT count(*) FROM public.tenants AS t WHERE t.created_at >= now() - interval '24 hours'),
      'paying', (SELECT lc.paying_businesses FROM public.platform_live_plan_counts() AS lc),
      'open_items', (SELECT count(*) FROM shown)
    ),
    'items', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'key', s.item_key,
          'urgency', s.urgency,
          'kind', s.kind,
          'title', s.title,
          'detail', s.detail,
          'since', s.since,
          'tenant_id', s.tenant_id,
          'user_id', s.user_id,
          'email', s.email
        )
        ORDER BY (s.urgency = 'urgent') DESC, s.since ASC NULLS LAST, s.item_key
      )
      FROM shown AS s
    ), '[]'::jsonb),
    'hidden', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object('key', ai.item_key, 'title', ai.title, 'hidden_until', hk.hidden_until)
        ORDER BY hk.hidden_until, ai.item_key
      )
      FROM all_items AS ai
      JOIN hidden_keys AS hk ON hk.item_key = ai.item_key
    ), '[]'::jsonb),
    'job', jsonb_build_object(
      'last_check_at', (SELECT max(hc.checked_at) FROM public.platform_health_checks AS hc),
      'last_morning_at', (SELECT max(al.sent_at) FROM public.platform_alert_log AS al WHERE al.kind = 'morning' AND al.ok)
    )
  )
  INTO v_result;

  RETURN v_result;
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
    'recipes', jsonb_build_object(
      'shared', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', r.name, 'servings', r.servings, 'ingredients', r.ingredients, 'instructions', r.instructions,
                                                              'with_your_name', r.named, 'shared_at', r.shared_at, 'updated_at', r.updated_at, 'unshared_at', r.unshared_at,
                                                              'hidden_at', r.hidden_at) ORDER BY r.shared_at)
                          FROM public.recipes AS r WHERE r.author_id = p_user), '[]'::jsonb),
      'used', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', r.name, 'saved_at', u.first_saved_at, 'logged_at', u.first_logged_at) ORDER BY u.created_at)
                        FROM public.recipe_uses AS u JOIN public.recipes AS r ON r.id = u.recipe_id WHERE u.user_id = p_user), '[]'::jsonb),
      'reported', COALESCE((SELECT jsonb_agg(jsonb_build_object('name', r.name, 'reason', p.reason, 'note', p.note, 'reported_at', p.created_at) ORDER BY p.created_at)
                            FROM public.recipe_reports AS p JOIN public.recipes AS r ON r.id = p.recipe_id WHERE p.reporter_id = p_user), '[]'::jsonb),
      'people_hidden', (SELECT count(*) FROM public.recipe_hides AS h WHERE h.user_id = p_user),
      'stopped_from_sharing_at', (SELECT b.created_at FROM public.recipe_bans AS b WHERE b.user_id = p_user)),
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
-- 8. Who may call what
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  public.food_fold(text), public.food_key(text), public.recipe_words(text, jsonb), public.recipe_text_problem(text),
  public.recipe_odd_figures(jsonb, integer), public.recipe_instructions(text), public.portal_meal_save(uuid, text, integer, jsonb, text),
  public.recipe_coach(uuid), public.recipe_by(uuid, boolean), public.recipe_people(uuid), public.recipe_card(public.recipes),
  public.recipe_author_view(public.recipes), public.recipe_public_ingredients(jsonb), public.recipes_live(), public.recipes_open(),
  public.recipe_search(text, integer, integer), public.recipe_shelf(), public.recipe_open(text), public.recipe_me(),
  public.recipe_same(uuid, uuid, text), public.recipe_preview(uuid), public.recipe_all_text(text, jsonb, text),
  public.recipe_share(uuid, boolean, boolean, boolean), public.recipe_mine(), public.recipe_unshare(text),
  public.recipe_to_use(text, integer), public.recipe_used(public.recipes, uuid, boolean), public.recipe_save(text, integer),
  public.recipe_log(text, integer, date, text, numeric), public.recipe_report(text, text, text), public.recipe_hide_author(text),
  public.recipe_show_everyone(), public.platform_list_recipes(text, text, integer, integer), public.platform_recipe_decide(uuid, text, text),
  public.platform_recipe_rules(), public.platform_blocked_term_set(text, text, text), public.platform_recipe_allow_person(uuid, text)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.recipe_search(text, integer, integer), public.recipe_shelf(), public.recipe_open(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.portal_meal_save(uuid, text, integer, jsonb, text), public.recipe_preview(uuid), public.recipe_share(uuid, boolean, boolean, boolean),
  public.recipe_mine(), public.recipe_unshare(text), public.recipe_save(text, integer), public.recipe_log(text, integer, date, text, numeric),
  public.recipe_report(text, text, text), public.recipe_hide_author(text), public.recipe_show_everyone(),
  public.platform_list_recipes(text, text, integer, integer), public.platform_recipe_decide(uuid, text, text), public.platform_recipe_rules(),
  public.platform_blocked_term_set(text, text, text), public.platform_recipe_allow_person(uuid, text)
  TO authenticated;

-- ---------------------------------------------------------------------------
-- 9. The food list's names (mtdrb-go/scripts/food-list/words-sql.mjs)
-- ---------------------------------------------------------------------------
INSERT INTO public.food_words (word, key) VALUES
  ('white rice cooked', 'rice_white'),
  ('رز ابيض مطبوخ', 'rice_white'),
  ('rice', 'rice_white'),
  ('basmati', 'rice_white'),
  ('basmati rice', 'rice_white'),
  ('boiled rice', 'rice_white'),
  ('steamed rice', 'rice_white'),
  ('plain rice', 'rice_white'),
  ('رز', 'rice_white'),
  ('ارز', 'rice_white'),
  ('ارز ابيض', 'rice_white'),
  ('عيش', 'rice_white'),
  ('عيش ابيض', 'rice_white'),
  ('رز بسمتي', 'rice_white'),
  ('brown rice cooked', 'rice_brown'),
  ('رز بني مطبوخ', 'rice_brown'),
  ('wholegrain rice', 'rice_brown'),
  ('رز اسمر', 'rice_brown'),
  ('ارز بني', 'rice_brown'),
  ('rice with vermicelli', 'rice_vermicelli'),
  ('رز بالشعيريه', 'rice_vermicelli'),
  ('vermicelli rice', 'rice_vermicelli'),
  ('رز شعيريه', 'rice_vermicelli'),
  ('ارز بالشعيريه', 'rice_vermicelli'),
  ('arabic bread khubz', 'khubz'),
  ('خبز عربي', 'khubz'),
  ('bread', 'khubz'),
  ('khubz', 'khubz'),
  ('khobz', 'khubz'),
  ('pita', 'khubz'),
  ('pita bread', 'khubz'),
  ('arabic bread', 'khubz'),
  ('lebanese bread', 'khubz'),
  ('flat bread', 'khubz'),
  ('خبز', 'khubz'),
  ('خبز لبناني', 'khubz'),
  ('خبزه', 'khubz'),
  ('خبز مفرود', 'khubz'),
  ('brown arabic bread', 'khubz_brown'),
  ('خبز عربي اسمر', 'khubz_brown'),
  ('brown khubz', 'khubz_brown'),
  ('whole wheat pita', 'khubz_brown'),
  ('brown pita', 'khubz_brown'),
  ('خبز اسمر', 'khubz_brown'),
  ('خبز بر', 'khubz_brown'),
  ('white toast bread', 'bread_white'),
  ('خبز توست ابيض', 'bread_white'),
  ('toast', 'bread_white'),
  ('white bread', 'bread_white'),
  ('white toast', 'bread_white'),
  ('sliced bread', 'bread_white'),
  ('توست', 'bread_white'),
  ('خبز توست', 'bread_white'),
  ('توست ابيض', 'bread_white'),
  ('خبز ابيض', 'bread_white'),
  ('brown toast bread', 'bread_brown'),
  ('خبز توست اسمر', 'bread_brown'),
  ('brown toast', 'bread_brown'),
  ('brown bread', 'bread_brown'),
  ('whole wheat bread', 'bread_brown'),
  ('wholemeal bread', 'bread_brown'),
  ('whole wheat toast', 'bread_brown'),
  ('توست اسمر', 'bread_brown'),
  ('توست بر', 'bread_brown'),
  ('bread roll samoon', 'samoon'),
  ('صمون', 'samoon'),
  ('samoon', 'samoon'),
  ('samoli', 'samoon'),
  ('bread roll', 'samoon'),
  ('roll', 'samoon'),
  ('bun', 'samoon'),
  ('صامولي', 'samoon'),
  ('صمونه', 'samoon'),
  ('خبز صمون', 'samoon'),
  ('sesame bread ring kaak simit', 'kaak'),
  ('كعك بالسمسم', 'kaak'),
  ('simit', 'kaak'),
  ('kaak', 'kaak'),
  ('kaek', 'kaak'),
  ('sesame bread', 'kaak'),
  ('سميط', 'kaak'),
  ('سميت', 'kaak'),
  ('كعك', 'kaak'),
  ('كعك سمسم', 'kaak'),
  ('burger bun', 'burger_bun'),
  ('خبز برغر', 'burger_bun'),
  ('hamburger bun', 'burger_bun'),
  ('brioche bun', 'burger_bun'),
  ('خبز همبرغر', 'burger_bun'),
  ('baguette', 'baguette'),
  ('خبز باغيت', 'baguette'),
  ('french bread', 'baguette'),
  ('sourdough', 'baguette'),
  ('sourdough bread', 'baguette'),
  ('خبز فرنسي', 'baguette'),
  ('باغيت', 'baguette'),
  ('tannour bread iranian', 'tannour_bread'),
  ('خبز تنور ايراني', 'tannour_bread'),
  ('iranian bread', 'tannour_bread'),
  ('tandoor bread', 'tannour_bread'),
  ('tamees', 'tannour_bread'),
  ('tameez', 'tannour_bread'),
  ('تميس', 'tannour_bread'),
  ('خبز ايراني', 'tannour_bread'),
  ('خبز تنور', 'tannour_bread'),
  ('saj bread', 'saj_bread'),
  ('خبز صاج', 'saj_bread'),
  ('markouk', 'saj_bread'),
  ('markook', 'saj_bread'),
  ('shrak', 'saj_bread'),
  ('saj', 'saj_bread'),
  ('شراك', 'saj_bread'),
  ('خبز شراك', 'saj_bread'),
  ('خبز مرقوق', 'saj_bread'),
  ('regag bread', 'regag'),
  ('خبز رقاق', 'regag'),
  ('rgag', 'regag'),
  ('ragag', 'regag'),
  ('reqaq', 'regag'),
  ('rigag', 'regag'),
  ('رقاق', 'regag'),
  ('خبز ركاك', 'regag'),
  ('regag with egg and cheese', 'regag_egg_cheese'),
  ('خبز رقاق بالبيض والجبن', 'regag_egg_cheese'),
  ('regag egg cheese', 'regag_egg_cheese'),
  ('regag with egg', 'regag_egg_cheese'),
  ('rgag egg', 'regag_egg_cheese'),
  ('رقاق بيض وجبن', 'regag_egg_cheese'),
  ('رقاق بالجبن', 'regag_egg_cheese'),
  ('رقاق بالبيض', 'regag_egg_cheese'),
  ('khameer bread', 'khameer'),
  ('خبز خمير', 'khameer'),
  ('khamir', 'khameer'),
  ('khamer', 'khameer'),
  ('خمير', 'khameer'),
  ('chebab emirati pancake', 'chebab'),
  ('جباب', 'chebab'),
  ('chabab', 'chebab'),
  ('chebabs', 'chebab'),
  ('khobz chebab', 'chebab'),
  ('خبز جباب', 'chebab'),
  ('chapati', 'chapati'),
  ('جباتي', 'chapati'),
  ('roti', 'chapati'),
  ('chapatti', 'chapati'),
  ('chapathi', 'chapati'),
  ('phulka', 'chapati'),
  ('rotis', 'chapati'),
  ('شباتي', 'chapati'),
  ('خبز شباتي', 'chapati'),
  ('روتي', 'chapati'),
  ('paratha', 'paratha'),
  ('براتا', 'paratha'),
  ('porotta', 'paratha'),
  ('parotta', 'paratha'),
  ('barata', 'paratha'),
  ('prata', 'paratha'),
  ('kerala porotta', 'paratha'),
  ('plain paratha', 'paratha'),
  ('براثا', 'paratha'),
  ('خبز براتا', 'paratha'),
  ('بروتا', 'paratha'),
  ('paratha with egg', 'paratha_egg'),
  ('براتا بالبيض', 'paratha_egg'),
  ('egg paratha', 'paratha_egg'),
  ('egg roll paratha', 'paratha_egg'),
  ('egg chapati', 'paratha_egg'),
  ('chapati egg', 'paratha_egg'),
  ('براتا بيض', 'paratha_egg'),
  ('جباتي بيض', 'paratha_egg'),
  ('شباتي بيض', 'paratha_egg'),
  ('بيض براتا', 'paratha_egg'),
  ('paratha with cheese', 'paratha_cheese'),
  ('براتا بالجبن', 'paratha_cheese'),
  ('cheese paratha', 'paratha_cheese'),
  ('cheese chapati', 'paratha_cheese'),
  ('chapati cheese', 'paratha_cheese'),
  ('براتا جبن', 'paratha_cheese'),
  ('جباتي جبن', 'paratha_cheese'),
  ('شباتي جبن', 'paratha_cheese'),
  ('naan', 'naan'),
  ('خبز نان', 'naan'),
  ('nan', 'naan'),
  ('naan bread', 'naan'),
  ('garlic naan', 'naan'),
  ('butter naan', 'naan'),
  ('tandoori naan', 'naan'),
  ('نان', 'naan'),
  ('puri', 'puri'),
  ('بوري', 'puri'),
  ('poori', 'puri'),
  ('pooris', 'puri'),
  ('puris', 'puri'),
  ('خبز بوري', 'puri'),
  ('tortilla wrap', 'tortilla'),
  ('خبز تورتيلا', 'tortilla'),
  ('flour tortilla', 'tortilla'),
  ('wrap bread', 'tortilla'),
  ('تورتيلا', 'tortilla'),
  ('تورتيا', 'tortilla'),
  ('bagel', 'bagel'),
  ('بيغل', 'bagel'),
  ('plain bagel', 'bagel'),
  ('بيجل', 'bagel'),
  ('خبز بيغل', 'bagel'),
  ('english muffin', 'english_muffin'),
  ('مافن انجليزي', 'english_muffin'),
  ('خبز انجليزي', 'english_muffin'),
  ('croissant', 'croissant'),
  ('كرواسون', 'croissant'),
  ('plain croissant', 'croissant'),
  ('butter croissant', 'croissant'),
  ('كروسان', 'croissant'),
  ('كرواسان', 'croissant'),
  ('كرواسون ساده', 'croissant'),
  ('cheese croissant', 'croissant_cheese'),
  ('كرواسون بالجبن', 'croissant_cheese'),
  ('croissant with cheese', 'croissant_cheese'),
  ('كرواسون جبن', 'croissant_cheese'),
  ('كروسان جبن', 'croissant_cheese'),
  ('chocolate croissant', 'croissant_chocolate'),
  ('كرواسون بالشوكولاته', 'croissant_chocolate'),
  ('pain au chocolat', 'croissant_chocolate'),
  ('chocolate pastry', 'croissant_chocolate'),
  ('كرواسون شوكولاته', 'croissant_chocolate'),
  ('كروسان شوكولاته', 'croissant_chocolate'),
  ('zaatar croissant', 'croissant_zaatar'),
  ('كرواسون بالزعتر', 'croissant_zaatar'),
  ('thyme croissant', 'croissant_zaatar'),
  ('كرواسون زعتر', 'croissant_zaatar'),
  ('garlic bread', 'garlic_bread'),
  ('خبز بالثوم', 'garlic_bread'),
  ('خبز ثوم', 'garlic_bread'),
  ('pancakes', 'pancakes'),
  ('بان كيك', 'pancakes'),
  ('pancake', 'pancakes'),
  ('بانكيك', 'pancakes'),
  ('فطيره بان كيك', 'pancakes'),
  ('waffle', 'waffle'),
  ('وافل', 'waffle'),
  ('waffles', 'waffle'),
  ('plain waffle', 'waffle'),
  ('french toast', 'french_toast'),
  ('توست فرنسي', 'french_toast'),
  ('خبز فرنسي بالبيض', 'french_toast'),
  ('crepe with chocolate spread', 'crepe_chocolate'),
  ('كريب بالشوكولاته', 'crepe_chocolate'),
  ('crepe', 'crepe_chocolate'),
  ('crepes', 'crepe_chocolate'),
  ('nutella crepe', 'crepe_chocolate'),
  ('chocolate crepe', 'crepe_chocolate'),
  ('كريب', 'crepe_chocolate'),
  ('كريب نوتيلا', 'crepe_chocolate'),
  ('oats dry', 'oats'),
  ('شوفان جاف', 'oats'),
  ('oats', 'oats'),
  ('rolled oats', 'oats'),
  ('raw oats', 'oats'),
  ('dry oats', 'oats'),
  ('شوفان', 'oats'),
  ('شوفان ناشف', 'oats'),
  ('oatmeal with milk', 'porridge'),
  ('شوفان مطبوخ بالحليب', 'porridge'),
  ('porridge', 'porridge'),
  ('oatmeal', 'porridge'),
  ('oat porridge', 'porridge'),
  ('شوفان بالحليب', 'porridge'),
  ('شوربه شوفان بالحليب', 'porridge'),
  ('oatmeal with water', 'porridge_water'),
  ('شوفان مطبوخ بالماء', 'porridge_water'),
  ('oatmeal water', 'porridge_water'),
  ('شوفان بالماء', 'porridge_water'),
  ('overnight oats', 'overnight_oats'),
  ('شوفان منقوع بالحليب', 'overnight_oats'),
  ('شوفان بارد', 'overnight_oats'),
  ('اوفر نايت اوتس', 'overnight_oats'),
  ('chia pudding with milk', 'chia_pudding'),
  ('بودينغ الشيا بالحليب', 'chia_pudding'),
  ('chia pudding', 'chia_pudding'),
  ('chia with milk', 'chia_pudding'),
  ('شيا بالحليب', 'chia_pudding'),
  ('بودينغ شيا', 'chia_pudding'),
  ('corn flakes', 'cornflakes'),
  ('كورن فليكس', 'cornflakes'),
  ('cornflakes', 'cornflakes'),
  ('cereal', 'cornflakes'),
  ('breakfast cereal', 'cornflakes'),
  ('كورنفليكس', 'cornflakes'),
  ('حبوب الافطار', 'cornflakes'),
  ('رقايق الذره', 'cornflakes'),
  ('granola', 'granola'),
  ('جرانولا', 'granola'),
  ('غرانولا', 'granola'),
  ('قرانولا', 'granola'),
  ('muesli', 'muesli'),
  ('موسلي', 'muesli'),
  ('ميوسلي', 'muesli'),
  ('bulgur cooked', 'bulgur'),
  ('برغل مطبوخ', 'bulgur'),
  ('burghul', 'bulgur'),
  ('bulgur wheat', 'bulgur'),
  ('برغل', 'bulgur'),
  ('freekeh cooked', 'freekeh'),
  ('فريكه مطبوخه', 'freekeh'),
  ('frikeh', 'freekeh'),
  ('green wheat', 'freekeh'),
  ('فريكه', 'freekeh'),
  ('couscous cooked', 'couscous'),
  ('كسكسي مطبوخ', 'couscous'),
  ('cous cous', 'couscous'),
  ('كسكس', 'couscous'),
  ('كسكسي', 'couscous'),
  ('quinoa cooked', 'quinoa'),
  ('كينوا مطبوخه', 'quinoa'),
  ('كينوا', 'quinoa'),
  ('pasta cooked', 'pasta'),
  ('معكرونه مسلوقه', 'pasta'),
  ('spaghetti', 'pasta'),
  ('macaroni', 'pasta'),
  ('penne', 'pasta'),
  ('noodles pasta', 'pasta'),
  ('معكرونه', 'pasta'),
  ('مكرونه', 'pasta'),
  ('باستا', 'pasta'),
  ('سباغيتي', 'pasta'),
  ('whole wheat pasta cooked', 'pasta_brown'),
  ('معكرونه سمراء مسلوقه', 'pasta_brown'),
  ('brown pasta', 'pasta_brown'),
  ('wholegrain pasta', 'pasta_brown'),
  ('باستا سمراء', 'pasta_brown'),
  ('معكرونه بر', 'pasta_brown'),
  ('egg noodles cooked', 'noodles'),
  ('نودلز بالبيض مسلوقه', 'noodles'),
  ('noodles', 'noodles'),
  ('egg noodle', 'noodles'),
  ('نودلز', 'noodles'),
  ('rice noodles cooked', 'rice_noodles'),
  ('نودلز الارز مسلوقه', 'rice_noodles'),
  ('vermicelli noodles', 'rice_noodles'),
  ('glass noodles', 'rice_noodles'),
  ('نودلز رز', 'rice_noodles'),
  ('instant noodles', 'instant_noodles'),
  ('نودلز سريعه التحضير', 'instant_noodles'),
  ('indomie', 'instant_noodles'),
  ('maggi', 'instant_noodles'),
  ('ramen noodles', 'instant_noodles'),
  ('cup noodles', 'instant_noodles'),
  ('اندومي', 'instant_noodles'),
  ('ماجي نودلز', 'instant_noodles'),
  ('شعيريه اندومي', 'instant_noodles'),
  ('crackers', 'crackers'),
  ('بسكويت مالح', 'crackers'),
  ('salted crackers', 'crackers'),
  ('saltines', 'crackers'),
  ('كراكرز', 'crackers'),
  ('rusk', 'rusk'),
  ('بقصم', 'rusk'),
  ('rusks', 'rusk'),
  ('toast biscuits', 'rusk'),
  ('شابوره', 'rusk'),
  ('قرقوش', 'rusk'),
  ('كعك ناشف', 'rusk'),
  ('egg boiled', 'egg'),
  ('بيض مسلوق', 'egg'),
  ('egg', 'egg'),
  ('eggs', 'egg'),
  ('boiled egg', 'egg'),
  ('hard boiled egg', 'egg'),
  ('بيض', 'egg'),
  ('بيضه', 'egg'),
  ('بيضه مسلوقه', 'egg'),
  ('بيضات', 'egg'),
  ('poached egg', 'egg'),
  ('soft boiled egg', 'egg'),
  ('بيض برشت', 'egg'),
  ('fried egg', 'egg_fried'),
  ('بيض مقلي', 'egg_fried'),
  ('fried eggs', 'egg_fried'),
  ('sunny side up', 'egg_fried'),
  ('بيضه مقليه', 'egg_fried'),
  ('بيض عيون', 'egg_fried'),
  ('scrambled eggs', 'egg_scrambled'),
  ('بيض مخفوق', 'egg_scrambled'),
  ('scrambled egg', 'egg_scrambled'),
  ('بيض سكرامبل', 'egg_scrambled'),
  ('بيض مضروب', 'egg_scrambled'),
  ('omelette', 'omelette'),
  ('اومليت', 'omelette'),
  ('omelet', 'omelette'),
  ('plain omelette', 'omelette'),
  ('عجه', 'omelette'),
  ('اومليت بيض', 'omelette'),
  ('عجه بيض', 'omelette'),
  ('cheese omelette', 'omelette_cheese'),
  ('اومليت بالجبن', 'omelette_cheese'),
  ('cheese omelet', 'omelette_cheese'),
  ('اومليت جبن', 'omelette_cheese'),
  ('بيض بالجبن', 'omelette_cheese'),
  ('shakshuka eggs in tomato', 'shakshuka'),
  ('شكشوكه', 'shakshuka'),
  ('shakshouka', 'shakshuka'),
  ('بيض وطماطم', 'shakshuka'),
  ('بيض طماط', 'shakshuka'),
  ('بيض بالطماطم', 'shakshuka'),
  ('egg white', 'egg_white'),
  ('بياض البيض', 'egg_white'),
  ('egg whites', 'egg_white'),
  ('بياض بيض', 'egg_white'),
  ('milk full fat', 'milk'),
  ('حليب كامل الدسم', 'milk'),
  ('milk', 'milk'),
  ('whole milk', 'milk'),
  ('full fat milk', 'milk'),
  ('fresh milk', 'milk'),
  ('حليب', 'milk'),
  ('حليب طازج', 'milk'),
  ('milk low fat', 'milk_low'),
  ('حليب قليل الدسم', 'milk_low'),
  ('low fat milk', 'milk_low'),
  ('semi skimmed milk', 'milk_low'),
  ('light milk', 'milk_low'),
  ('حليب لايت', 'milk_low'),
  ('milk skimmed', 'milk_skim'),
  ('حليب خالي الدسم', 'milk_skim'),
  ('skim milk', 'milk_skim'),
  ('fat free milk', 'milk_skim'),
  ('skimmed milk', 'milk_skim'),
  ('حليب منزوع الدسم', 'milk_skim'),
  ('chocolate milk', 'milk_chocolate'),
  ('حليب بالشوكولاته', 'milk_chocolate'),
  ('chocolate flavoured milk', 'milk_chocolate'),
  ('حليب شوكولاته', 'milk_chocolate'),
  ('حليب كاكاو', 'milk_chocolate'),
  ('laban full fat', 'laban'),
  ('لبن كامل الدسم', 'laban'),
  ('laban', 'laban'),
  ('laban drink', 'laban'),
  ('buttermilk', 'laban'),
  ('لبن', 'laban'),
  ('لبن طازج', 'laban'),
  ('روب شرب', 'laban'),
  ('laban low fat', 'laban_low'),
  ('لبن قليل الدسم', 'laban_low'),
  ('light laban', 'laban_low'),
  ('low fat laban', 'laban_low'),
  ('ayran', 'laban_low'),
  ('لبن لايت', 'laban_low'),
  ('عيران', 'laban_low'),
  ('شنينه', 'laban_low'),
  ('plain yoghurt', 'yoghurt'),
  ('زبادي', 'yoghurt'),
  ('yogurt', 'yoghurt'),
  ('yoghurt', 'yoghurt'),
  ('plain yogurt', 'yoghurt'),
  ('curd', 'yoghurt'),
  ('full fat yoghurt', 'yoghurt'),
  ('روب', 'yoghurt'),
  ('لبن زبادي', 'yoghurt'),
  ('زبادي كامل الدسم', 'yoghurt'),
  ('low fat yoghurt', 'yoghurt_low'),
  ('زبادي قليل الدسم', 'yoghurt_low'),
  ('low fat yogurt', 'yoghurt_low'),
  ('light yoghurt', 'yoghurt_low'),
  ('روب قليل الدسم', 'yoghurt_low'),
  ('زبادي لايت', 'yoghurt_low'),
  ('greek yoghurt fat free', 'greek_yoghurt'),
  ('زبادي يوناني خالي الدسم', 'greek_yoghurt'),
  ('greek yogurt', 'greek_yoghurt'),
  ('greek yoghurt', 'greek_yoghurt'),
  ('زبادي يوناني', 'greek_yoghurt'),
  ('روب يوناني', 'greek_yoghurt'),
  ('greek yoghurt full fat', 'greek_yoghurt_full'),
  ('زبادي يوناني كامل الدسم', 'greek_yoghurt_full'),
  ('full fat greek yogurt', 'greek_yoghurt_full'),
  ('fruit yoghurt', 'yoghurt_fruit'),
  ('زبادي بالفواكه', 'yoghurt_fruit'),
  ('flavoured yoghurt', 'yoghurt_fruit'),
  ('strawberry yogurt', 'yoghurt_fruit'),
  ('fruit yogurt', 'yoghurt_fruit'),
  ('زبادي فراوله', 'yoghurt_fruit'),
  ('زبادي بنكهه', 'yoghurt_fruit'),
  ('labneh', 'labneh'),
  ('لبنه', 'labneh'),
  ('labne', 'labneh'),
  ('lebneh', 'labneh'),
  ('strained yoghurt', 'labneh'),
  ('cream cheese', 'cream_cheese'),
  ('جبن كريمي', 'cream_cheese'),
  ('philadelphia', 'cream_cheese'),
  ('جبنه كريميه', 'cream_cheese'),
  ('كريم تشيز', 'cream_cheese'),
  ('cheese spread jar', 'cheese_spread'),
  ('جبن قابل للدهن', 'cheese_spread'),
  ('jar cheese', 'cheese_spread'),
  ('spreadable cheese', 'cheese_spread'),
  ('puck cheese', 'cheese_spread'),
  ('kraft cheese jar', 'cheese_spread'),
  ('cheese triangle', 'cheese_spread'),
  ('جبنه سايله', 'cheese_spread'),
  ('جبن مثلثات', 'cheese_spread'),
  ('جبنه كرافت', 'cheese_spread'),
  ('جبنه بوك', 'cheese_spread'),
  ('cheese slice processed', 'cheese_slice'),
  ('جبن شرايح', 'cheese_slice'),
  ('sliced cheese', 'cheese_slice'),
  ('processed cheese', 'cheese_slice'),
  ('american cheese', 'cheese_slice'),
  ('burger cheese', 'cheese_slice'),
  ('جبنه شرايح', 'cheese_slice'),
  ('شريحه جبن', 'cheese_slice'),
  ('low fat cheese', 'cheese_light'),
  ('جبن قليل الدسم', 'cheese_light'),
  ('light cheese', 'cheese_light'),
  ('reduced fat cheese', 'cheese_light'),
  ('جبن لايت', 'cheese_light'),
  ('جبنه لايت', 'cheese_light'),
  ('جبنه قليله الدسم', 'cheese_light'),
  ('cheddar cheese', 'cheddar'),
  ('جبن شيدر', 'cheddar'),
  ('cheddar', 'cheddar'),
  ('cheese', 'cheddar'),
  ('جبن', 'cheddar'),
  ('جبنه', 'cheddar'),
  ('شيدر', 'cheddar'),
  ('mozzarella', 'mozzarella'),
  ('موزاريلا', 'mozzarella'),
  ('mozzarella cheese', 'mozzarella'),
  ('جبن موزاريلا', 'mozzarella'),
  ('موتزاريلا', 'mozzarella'),
  ('feta', 'feta'),
  ('جبن فيتا', 'feta'),
  ('feta cheese', 'feta'),
  ('white cheese', 'feta'),
  ('فيتا', 'feta'),
  ('جبن ابيض', 'feta'),
  ('جبنه بيضاء', 'feta'),
  ('halloumi', 'halloumi'),
  ('حلوم', 'halloumi'),
  ('halloumi cheese', 'halloumi'),
  ('grilled halloumi', 'halloumi'),
  ('جبن حلوم', 'halloumi'),
  ('حلوم مشوي', 'halloumi'),
  ('parmesan', 'parmesan'),
  ('بارميزان', 'parmesan'),
  ('parmesan cheese', 'parmesan'),
  ('جبن بارميزان', 'parmesan'),
  ('gouda', 'gouda'),
  ('جبن غودا', 'gouda'),
  ('gouda cheese', 'gouda'),
  ('جودا', 'gouda'),
  ('قودا', 'gouda'),
  ('cottage cheese', 'cottage_cheese'),
  ('جبن قريش', 'cottage_cheese'),
  ('cottage', 'cottage_cheese'),
  ('جبنه قريش', 'cottage_cheese'),
  ('قريش', 'cottage_cheese'),
  ('paneer', 'paneer'),
  ('بانير', 'paneer'),
  ('indian cheese', 'paneer'),
  ('paneer cubes', 'paneer'),
  ('جبن بانير', 'paneer'),
  ('qishta thick cream', 'qishta'),
  ('قشطه', 'qishta'),
  ('eshta', 'qishta'),
  ('ashta', 'qishta'),
  ('kishta', 'qishta'),
  ('thick cream', 'qishta'),
  ('gaimar clotted cream', 'gaimar'),
  ('قيمر', 'gaimar'),
  ('geymar', 'gaimar'),
  ('kaymak', 'gaimar'),
  ('clotted cream', 'gaimar'),
  ('قيمر عرب', 'gaimar'),
  ('كيمر', 'gaimar'),
  ('whipping cream', 'cream'),
  ('كريمه خفق', 'cream'),
  ('cream', 'cream'),
  ('heavy cream', 'cream'),
  ('cooking cream', 'cream'),
  ('كريمه', 'cream'),
  ('كريمه طبخ', 'cream'),
  ('evaporated milk', 'evaporated_milk'),
  ('حليب مبخر', 'evaporated_milk'),
  ('rainbow milk', 'evaporated_milk'),
  ('حليب ابو قوس', 'evaporated_milk'),
  ('حليب بو قوس', 'evaporated_milk'),
  ('حليب مركز', 'evaporated_milk'),
  ('condensed milk sweetened', 'condensed_milk'),
  ('حليب مكثف محلي', 'condensed_milk'),
  ('sweetened condensed milk', 'condensed_milk'),
  ('condensed milk', 'condensed_milk'),
  ('حليب محلي', 'condensed_milk'),
  ('حليب مكثف', 'condensed_milk'),
  ('milk powder', 'milk_powder'),
  ('حليب بودره', 'milk_powder'),
  ('powdered milk', 'milk_powder'),
  ('nido', 'milk_powder'),
  ('حليب مجفف', 'milk_powder'),
  ('حليب نيدو', 'milk_powder'),
  ('coffee creamer powder', 'creamer'),
  ('مبيض قهوه بودره', 'creamer'),
  ('coffee whitener', 'creamer'),
  ('coffee mate', 'creamer'),
  ('creamer', 'creamer'),
  ('كوفي ميت', 'creamer'),
  ('مبيض القهوه', 'creamer'),
  ('soy milk', 'soy_milk'),
  ('حليب الصويا', 'soy_milk'),
  ('soya milk', 'soy_milk'),
  ('حليب صويا', 'soy_milk'),
  ('almond milk unsweetened', 'almond_milk'),
  ('حليب اللوز بدون سكر', 'almond_milk'),
  ('almond milk', 'almond_milk'),
  ('حليب لوز', 'almond_milk'),
  ('oat milk', 'oat_milk'),
  ('حليب الشوفان', 'oat_milk'),
  ('حليب شوفان', 'oat_milk'),
  ('chicken breast grilled', 'chicken_breast'),
  ('صدر دجاج مشوي', 'chicken_breast'),
  ('chicken', 'chicken_breast'),
  ('chicken breast', 'chicken_breast'),
  ('grilled chicken', 'chicken_breast'),
  ('chicken breasts', 'chicken_breast'),
  ('grilled chicken breast', 'chicken_breast'),
  ('chicken fillet', 'chicken_breast'),
  ('boiled chicken', 'chicken_breast'),
  ('دجاج', 'chicken_breast'),
  ('صدور دجاج', 'chicken_breast'),
  ('صدر دجاج', 'chicken_breast'),
  ('دجاج مشوي بدون جلد', 'chicken_breast'),
  ('فيليه دجاج', 'chicken_breast'),
  ('دجاج مسلوق', 'chicken_breast'),
  ('dajaj', 'chicken_breast'),
  ('dijaj', 'chicken_breast'),
  ('chicken thigh cooked', 'chicken_thigh'),
  ('فخذ دجاج مطبوخ', 'chicken_thigh'),
  ('chicken thighs', 'chicken_thigh'),
  ('chicken leg', 'chicken_thigh'),
  ('chicken legs', 'chicken_thigh'),
  ('فخذ دجاج', 'chicken_thigh'),
  ('افخاذ دجاج', 'chicken_thigh'),
  ('ورك دجاج', 'chicken_thigh'),
  ('chicken drumstick cooked', 'chicken_drumstick'),
  ('ساق دجاج مطبوخ', 'chicken_drumstick'),
  ('drumstick', 'chicken_drumstick'),
  ('drumsticks', 'chicken_drumstick'),
  ('chicken drumsticks', 'chicken_drumstick'),
  ('دبوس دجاج', 'chicken_drumstick'),
  ('دبابيس دجاج', 'chicken_drumstick'),
  ('ساق دجاج', 'chicken_drumstick'),
  ('سيقان دجاج', 'chicken_drumstick'),
  ('chicken wings', 'chicken_wings'),
  ('اجنحه دجاج', 'chicken_wings'),
  ('wings', 'chicken_wings'),
  ('chicken wing', 'chicken_wings'),
  ('buffalo wings', 'chicken_wings'),
  ('bbq wings', 'chicken_wings'),
  ('جوانح دجاج', 'chicken_wings'),
  ('جناح دجاج', 'chicken_wings'),
  ('وينجز', 'chicken_wings'),
  ('اجنحه', 'chicken_wings'),
  ('roast chicken with skin', 'chicken_roast'),
  ('دجاج مشوي بالجلد', 'chicken_roast'),
  ('roast chicken', 'chicken_roast'),
  ('rotisserie chicken', 'chicken_roast'),
  ('charcoal chicken', 'chicken_roast'),
  ('grilled whole chicken', 'chicken_roast'),
  ('half chicken', 'chicken_roast'),
  ('quarter chicken', 'chicken_roast'),
  ('whole chicken', 'chicken_roast'),
  ('دجاج شوايه', 'chicken_roast'),
  ('دجاج عالفحم', 'chicken_roast'),
  ('دجاج علي الفحم', 'chicken_roast'),
  ('دجاج فحم', 'chicken_roast'),
  ('دجاج محمر', 'chicken_roast'),
  ('نص دجاجه', 'chicken_roast'),
  ('نصف دجاجه', 'chicken_roast'),
  ('ربع دجاجه', 'chicken_roast'),
  ('دجاجه كامله', 'chicken_roast'),
  ('دجاجه', 'chicken_roast'),
  ('نص دجاج', 'chicken_roast'),
  ('نصف دجاج', 'chicken_roast'),
  ('ربع دجاج', 'chicken_roast'),
  ('fried chicken', 'chicken_fried'),
  ('دجاج مقلي', 'chicken_fried'),
  ('broasted chicken', 'chicken_fried'),
  ('broast', 'chicken_fried'),
  ('crispy chicken', 'chicken_fried'),
  ('دجاج بروستد', 'chicken_fried'),
  ('بروستد', 'chicken_fried'),
  ('بروست', 'chicken_fried'),
  ('دجاج كرسبي', 'chicken_fried'),
  ('chicken nuggets', 'chicken_nuggets'),
  ('ناجتس دجاج', 'chicken_nuggets'),
  ('nuggets', 'chicken_nuggets'),
  ('nugget', 'chicken_nuggets'),
  ('ناجت', 'chicken_nuggets'),
  ('نجتس', 'chicken_nuggets'),
  ('ناغتس', 'chicken_nuggets'),
  ('chicken strips', 'chicken_strips'),
  ('ستربس دجاج', 'chicken_strips'),
  ('chicken tenders', 'chicken_strips'),
  ('tenders', 'chicken_strips'),
  ('strips', 'chicken_strips'),
  ('chicken fingers', 'chicken_strips'),
  ('ستربس', 'chicken_strips'),
  ('اصابع دجاج', 'chicken_strips'),
  ('اصابع الدجاج', 'chicken_strips'),
  ('shish tawook', 'shish_tawook'),
  ('شيش طاووق', 'shish_tawook'),
  ('taouk', 'shish_tawook'),
  ('shish taouk', 'shish_tawook'),
  ('tawook', 'shish_tawook'),
  ('chicken kebab', 'shish_tawook'),
  ('chicken skewer', 'shish_tawook'),
  ('chicken kabab', 'shish_tawook'),
  ('شيش', 'shish_tawook'),
  ('طاووق', 'shish_tawook'),
  ('كباب دجاج', 'shish_tawook'),
  ('سيخ دجاج', 'shish_tawook'),
  ('chicken tikka', 'chicken_tikka'),
  ('تكه دجاج', 'chicken_tikka'),
  ('tikka', 'chicken_tikka'),
  ('tikka chicken', 'chicken_tikka'),
  ('دجاج تكه', 'chicken_tikka'),
  ('تكا دجاج', 'chicken_tikka'),
  ('chicken liver fried', 'chicken_liver'),
  ('كبده دجاج مقليه', 'chicken_liver'),
  ('chicken livers', 'chicken_liver'),
  ('كبده دجاج', 'chicken_liver'),
  ('كبد دجاج', 'chicken_liver'),
  ('meat kebab kofta', 'kebab'),
  ('كباب لحم كفته', 'kebab'),
  ('kebab', 'kebab'),
  ('kabab', 'kebab'),
  ('kofta', 'kebab'),
  ('kebabs', 'kebab'),
  ('kofte', 'kebab'),
  ('seekh kebab', 'kebab'),
  ('koobideh', 'kebab'),
  ('lamb kebab', 'kebab'),
  ('beef kebab', 'kebab'),
  ('كباب', 'kebab'),
  ('كفته', 'kebab'),
  ('كباب مشوي', 'kebab'),
  ('كباب كوبيده', 'kebab'),
  ('meat tikka lamb', 'lamb_tikka'),
  ('تكه لحم', 'lamb_tikka'),
  ('tikka meat', 'lamb_tikka'),
  ('lamb tikka', 'lamb_tikka'),
  ('lamb skewer', 'lamb_tikka'),
  ('meat tikka', 'lamb_tikka'),
  ('اوصال', 'lamb_tikka'),
  ('اوصال لحم', 'lamb_tikka'),
  ('سيخ لحم', 'lamb_tikka'),
  ('mishkak', 'lamb_tikka'),
  ('shish kebab', 'lamb_tikka'),
  ('shashlik', 'lamb_tikka'),
  ('مشكاك', 'lamb_tikka'),
  ('مشاكيك', 'lamb_tikka'),
  ('شيش كباب', 'lamb_tikka'),
  ('شقف', 'lamb_tikka'),
  ('mixed grill', 'mixed_grill'),
  ('مشاوي مشكله', 'mixed_grill'),
  ('mashawi', 'mixed_grill'),
  ('grills', 'mixed_grill'),
  ('mix grill', 'mixed_grill'),
  ('مشاوي', 'mixed_grill'),
  ('مشويات', 'mixed_grill'),
  ('مشكل مشاوي', 'mixed_grill'),
  ('lamb cooked', 'lamb'),
  ('لحم غنم مطبوخ', 'lamb'),
  ('lamb', 'lamb'),
  ('mutton', 'lamb'),
  ('meat', 'lamb'),
  ('roast lamb', 'lamb'),
  ('lamb meat', 'lamb'),
  ('لحم', 'lamb'),
  ('لحم غنم', 'lamb'),
  ('لحم خروف', 'lamb'),
  ('لحم مشوي', 'lamb'),
  ('shuwa', 'lamb'),
  ('شوا عماني', 'lamb'),
  ('شواء عماني', 'lamb'),
  ('lamb chops', 'lamb_chops'),
  ('ريش غنم', 'lamb_chops'),
  ('lamb chop', 'lamb_chops'),
  ('chops', 'lamb_chops'),
  ('ريش', 'lamb_chops'),
  ('ريش لحم', 'lamb_chops'),
  ('كستليته', 'lamb_chops'),
  ('كستلاته', 'lamb_chops'),
  ('beef mince cooked', 'beef_mince'),
  ('لحم مفروم مطبوخ', 'beef_mince'),
  ('mince', 'beef_mince'),
  ('minced beef', 'beef_mince'),
  ('ground beef', 'beef_mince'),
  ('minced meat', 'beef_mince'),
  ('لحم مفروم', 'beef_mince'),
  ('مفروم', 'beef_mince'),
  ('لحم بقر مفروم', 'beef_mince'),
  ('lean beef mince cooked', 'beef_mince_lean'),
  ('لحم مفروم قليل الدسم مطبوخ', 'beef_mince_lean'),
  ('lean beef', 'beef_mince_lean'),
  ('lean mince', 'beef_mince_lean'),
  ('extra lean mince', 'beef_mince_lean'),
  ('لحم مفروم قليل الدهن', 'beef_mince_lean'),
  ('beef steak grilled', 'beef_steak'),
  ('ستيك لحم مشوي', 'beef_steak'),
  ('steak', 'beef_steak'),
  ('sirloin', 'beef_steak'),
  ('sirloin steak', 'beef_steak'),
  ('ribeye', 'beef_steak'),
  ('rib eye', 'beef_steak'),
  ('ribeye steak', 'beef_steak'),
  ('striploin', 'beef_steak'),
  ('ستيك', 'beef_steak'),
  ('ستيك بقري', 'beef_steak'),
  ('ريب اي', 'beef_steak'),
  ('fillet steak tenderloin', 'beef_fillet'),
  ('فيليه لحم مشوي', 'beef_fillet'),
  ('tenderloin', 'beef_fillet'),
  ('beef fillet', 'beef_fillet'),
  ('filet mignon', 'beef_fillet'),
  ('fillet steak', 'beef_fillet'),
  ('فيليه بقري', 'beef_fillet'),
  ('تندرلوين', 'beef_fillet'),
  ('beef cooked', 'beef_stewed'),
  ('لحم بقر مطبوخ', 'beef_stewed'),
  ('beef cubes', 'beef_stewed'),
  ('boiled beef', 'beef_stewed'),
  ('braised beef', 'beef_stewed'),
  ('beef stew meat', 'beef_stewed'),
  ('لحم بقري', 'beef_stewed'),
  ('لحم مسلوق', 'beef_stewed'),
  ('beef', 'beef_stewed'),
  ('stewed beef', 'beef_stewed'),
  ('roast beef', 'beef_stewed'),
  ('beef burger patty', 'burger_patty'),
  ('قرص برغر لحم', 'burger_patty'),
  ('patty', 'burger_patty'),
  ('beef patty', 'burger_patty'),
  ('burger patty', 'burger_patty'),
  ('قطعه برغر', 'burger_patty'),
  ('قرص همبرغر', 'burger_patty'),
  ('liver fried', 'liver'),
  ('كبده مقليه', 'liver'),
  ('lamb liver', 'liver'),
  ('beef liver', 'liver'),
  ('kebda', 'liver'),
  ('كبده', 'liver'),
  ('كبد', 'liver'),
  ('كبده غنم', 'liver'),
  ('hot dog sausage', 'sausage'),
  ('نقانق', 'sausage'),
  ('sausage', 'sausage'),
  ('sausages', 'sausage'),
  ('beef sausage', 'sausage'),
  ('frankfurter', 'sausage'),
  ('هوت دوغ نقانق', 'sausage'),
  ('نقانق لحم', 'sausage'),
  ('سجق', 'sausage'),
  ('مقانق', 'sausage'),
  ('chicken sausage', 'sausage_chicken'),
  ('نقانق دجاج', 'sausage_chicken'),
  ('chicken sausages', 'sausage_chicken'),
  ('chicken frank', 'sausage_chicken'),
  ('سجق دجاج', 'sausage_chicken'),
  ('mortadella', 'mortadella'),
  ('مرتديلا', 'mortadella'),
  ('mortadela', 'mortadella'),
  ('luncheon meat', 'mortadella'),
  ('لانشون', 'mortadella'),
  ('مارتديلا', 'mortadella'),
  ('turkey slices', 'turkey_slices'),
  ('شرايح ديك رومي', 'turkey_slices'),
  ('turkey', 'turkey_slices'),
  ('turkey breast', 'turkey_slices'),
  ('smoked turkey', 'turkey_slices'),
  ('deli turkey', 'turkey_slices'),
  ('ديك رومي', 'turkey_slices'),
  ('حبش', 'turkey_slices'),
  ('تيركي مدخن', 'turkey_slices'),
  ('beef pastrami', 'pastrami'),
  ('بسطرمه لحم', 'pastrami'),
  ('pastrami', 'pastrami'),
  ('bresaola', 'pastrami'),
  ('roast beef slices', 'pastrami'),
  ('بسطرما', 'pastrami'),
  ('باسترامي', 'pastrami'),
  ('corned beef canned', 'corned_beef'),
  ('لحم بقري معلب', 'corned_beef'),
  ('bully beef', 'corned_beef'),
  ('corned beef', 'corned_beef'),
  ('بولوبيف', 'corned_beef'),
  ('لحم معلب', 'corned_beef'),
  ('quail', 'quail'),
  ('سمان', 'quail'),
  ('firri', 'quail'),
  ('صفرد', 'quail'),
  ('طير السمان', 'quail'),
  ('فري', 'quail'),
  ('salmon cooked', 'salmon'),
  ('سلمون مطبوخ', 'salmon'),
  ('salmon', 'salmon'),
  ('grilled salmon', 'salmon'),
  ('salmon fillet', 'salmon'),
  ('baked salmon', 'salmon'),
  ('سلمون', 'salmon'),
  ('سالمون', 'salmon'),
  ('سمك سلمون', 'salmon'),
  ('smoked salmon', 'salmon_smoked'),
  ('سلمون مدخن', 'salmon_smoked'),
  ('smoked salmon slices', 'salmon_smoked'),
  ('سالمون مدخن', 'salmon_smoked'),
  ('white fish e g hammour cooked', 'white_fish'),
  ('سمك ابيض مثل الهامور مطبوخ', 'white_fish'),
  ('fish', 'white_fish'),
  ('hammour', 'white_fish'),
  ('grouper', 'white_fish'),
  ('white fish', 'white_fish'),
  ('grilled fish', 'white_fish'),
  ('baked fish', 'white_fish'),
  ('fish fillet', 'white_fish'),
  ('tilapia', 'white_fish'),
  ('sea bass', 'white_fish'),
  ('sea bream', 'white_fish'),
  ('هامور', 'white_fish'),
  ('سمك', 'white_fish'),
  ('سمك مشوي', 'white_fish'),
  ('فيليه سمك', 'white_fish'),
  ('بلطي', 'white_fish'),
  ('سيباس', 'white_fish'),
  ('دنيس', 'white_fish'),
  ('سمك ابيض', 'white_fish'),
  ('king fish kanad cooked', 'kingfish'),
  ('كنعد مطبوخ', 'kingfish'),
  ('king fish', 'kingfish'),
  ('kingfish', 'kingfish'),
  ('kanad', 'kingfish'),
  ('mackerel', 'kingfish'),
  ('king mackerel', 'kingfish'),
  ('كنعد', 'kingfish'),
  ('سمك كنعد', 'kingfish'),
  ('ديرك', 'kingfish'),
  ('سمك ديرك', 'kingfish'),
  ('ماكريل', 'kingfish'),
  ('fried fish', 'fish_fried'),
  ('سمك مقلي', 'fish_fried'),
  ('breaded fish', 'fish_fried'),
  ('fried fish fillet', 'fish_fried'),
  ('fried safi', 'fish_fried'),
  ('safi', 'fish_fried'),
  ('صافي مقلي', 'fish_fried'),
  ('صافي', 'fish_fried'),
  ('سمك صافي', 'fish_fried'),
  ('هامور مقلي', 'fish_fried'),
  ('فيليه سمك مقلي', 'fish_fried'),
  ('fish fingers', 'fish_fingers'),
  ('اصابع سمك', 'fish_fingers'),
  ('fish sticks', 'fish_fingers'),
  ('fish finger', 'fish_fingers'),
  ('اصابع السمك', 'fish_fingers'),
  ('fish and chips', 'fish_chips'),
  ('سمك وبطاطس مقليه', 'fish_chips'),
  ('fish n chips', 'fish_chips'),
  ('fried fish and fries', 'fish_chips'),
  ('سمك وبطاطا', 'fish_chips'),
  ('فيش اند تشيبس', 'fish_chips'),
  ('سمك مع بطاطس', 'fish_chips'),
  ('fish chips', 'fish_chips'),
  ('tuna in water drained', 'tuna_water'),
  ('تونه بالماء مصفاه', 'tuna_water'),
  ('tuna', 'tuna_water'),
  ('tuna in water', 'tuna_water'),
  ('canned tuna', 'tuna_water'),
  ('can of tuna', 'tuna_water'),
  ('tuna can', 'tuna_water'),
  ('تونه', 'tuna_water'),
  ('تونا', 'tuna_water'),
  ('تونه بالماء', 'tuna_water'),
  ('علبه تونه', 'tuna_water'),
  ('tuna in oil drained', 'tuna_oil'),
  ('تونه بالزيت مصفاه', 'tuna_oil'),
  ('tuna in oil', 'tuna_oil'),
  ('تونه بالزيت', 'tuna_oil'),
  ('تونا بزيت', 'tuna_oil'),
  ('sardines canned', 'sardines'),
  ('سردين معلب', 'sardines'),
  ('sardine', 'sardines'),
  ('سردين', 'sardines'),
  ('ساردين', 'sardines'),
  ('shrimp cooked', 'shrimp'),
  ('روبيان مطبوخ', 'shrimp'),
  ('shrimp', 'shrimp'),
  ('shrimps', 'shrimp'),
  ('prawns', 'shrimp'),
  ('prawn', 'shrimp'),
  ('grilled shrimp', 'shrimp'),
  ('روبيان', 'shrimp'),
  ('ربيان', 'shrimp'),
  ('جمبري', 'shrimp'),
  ('قريدس', 'shrimp'),
  ('روبيان مشوي', 'shrimp'),
  ('fried shrimp', 'shrimp_fried'),
  ('روبيان مقلي', 'shrimp_fried'),
  ('breaded shrimp', 'shrimp_fried'),
  ('dynamite shrimp', 'shrimp_fried'),
  ('fried prawns', 'shrimp_fried'),
  ('ربيان مقلي', 'shrimp_fried'),
  ('جمبري مقلي', 'shrimp_fried'),
  ('دايناميت روبيان', 'shrimp_fried'),
  ('روبيان دايناميت', 'shrimp_fried'),
  ('crab meat cooked', 'crab'),
  ('لحم سلطعون مطبوخ', 'crab'),
  ('crab', 'crab'),
  ('قبقب', 'crab'),
  ('سرطان البحر', 'crab'),
  ('سلطعون', 'crab'),
  ('fried calamari', 'calamari'),
  ('كاليماري مقلي', 'calamari'),
  ('calamari', 'calamari'),
  ('squid', 'calamari'),
  ('fried squid', 'calamari'),
  ('حبار', 'calamari'),
  ('حبار مقلي', 'calamari'),
  ('كلماري', 'calamari'),
  ('نغر', 'calamari'),
  ('lentils cooked', 'lentils'),
  ('عدس مطبوخ', 'lentils'),
  ('lentils', 'lentils'),
  ('lentil', 'lentils'),
  ('عدس', 'lentils'),
  ('عدس مسلوق', 'lentils'),
  ('chickpeas cooked', 'chickpeas'),
  ('حمص حب مسلوق', 'chickpeas'),
  ('chickpeas', 'chickpeas'),
  ('chick peas', 'chickpeas'),
  ('garbanzo', 'chickpeas'),
  ('nikhi', 'chickpeas'),
  ('balila', 'chickpeas'),
  ('نخي', 'chickpeas'),
  ('نخج', 'chickpeas'),
  ('بليله', 'chickpeas'),
  ('حمص حب', 'chickpeas'),
  ('حمص مسلوق', 'chickpeas'),
  ('foul medames', 'foul'),
  ('فول مدمس', 'foul'),
  ('foul', 'foul'),
  ('ful', 'foul'),
  ('fool', 'foul'),
  ('ful medames', 'foul'),
  ('fava beans', 'foul'),
  ('broad beans', 'foul'),
  ('bajella', 'foul'),
  ('فول', 'foul'),
  ('فول مدمس بدون زيت', 'foul'),
  ('باجلا', 'foul'),
  ('باقلاء', 'foul'),
  ('باجيلا', 'foul'),
  ('foul with olive oil and tahini', 'foul_oil'),
  ('فول بزيت الزيتون والطحينه', 'foul_oil'),
  ('foul with olive oil', 'foul_oil'),
  ('foul with oil', 'foul_oil'),
  ('فول بالطحينه', 'foul_oil'),
  ('فول بزيت', 'foul_oil'),
  ('فول بالزيت', 'foul_oil'),
  ('kidney beans cooked', 'kidney_beans'),
  ('فاصوليا حمراء مطبوخه', 'kidney_beans'),
  ('red beans', 'kidney_beans'),
  ('rajma beans', 'kidney_beans'),
  ('black beans', 'kidney_beans'),
  ('فاصوليا حمرا', 'kidney_beans'),
  ('فاصوليا حمراء', 'kidney_beans'),
  ('فاصوليا سوداء', 'kidney_beans'),
  ('white beans cooked', 'white_beans'),
  ('فاصوليا بيضاء مسلوقه', 'white_beans'),
  ('white beans', 'white_beans'),
  ('cannellini', 'white_beans'),
  ('butter beans', 'white_beans'),
  ('فاصوليا بيضا', 'white_beans'),
  ('baked beans canned', 'baked_beans'),
  ('فاصوليا بالصلصه معلبه', 'baked_beans'),
  ('baked beans', 'baked_beans'),
  ('beans', 'baked_beans'),
  ('beans in tomato sauce', 'baked_beans'),
  ('فاصوليا بصلصه الطماطم', 'baked_beans'),
  ('فاصوليا معلبه', 'baked_beans'),
  ('بينز', 'baked_beans'),
  ('green peas cooked', 'green_peas'),
  ('بازلاء مطبوخه', 'green_peas'),
  ('peas', 'green_peas'),
  ('green peas', 'green_peas'),
  ('بازلاء', 'green_peas'),
  ('بازيلا', 'green_peas'),
  ('بزاليا', 'green_peas'),
  ('edamame', 'edamame'),
  ('ادامامي', 'edamame'),
  ('soya beans', 'edamame'),
  ('soy beans', 'edamame'),
  ('ادمامي', 'edamame'),
  ('فول الصويا', 'edamame'),
  ('lupin beans turmus', 'lupin'),
  ('ترمس', 'lupin'),
  ('turmus', 'lupin'),
  ('tirmis', 'lupin'),
  ('lupini', 'lupin'),
  ('tofu', 'tofu'),
  ('توفو', 'tofu'),
  ('bean curd', 'tofu'),
  ('hummus', 'hummus'),
  ('حمص بالطحينه', 'hummus'),
  ('humus', 'hummus'),
  ('houmous', 'hummus'),
  ('hommos', 'hummus'),
  ('حمص', 'hummus'),
  ('متبل حمص', 'hummus'),
  ('حمص بطحينه', 'hummus'),
  ('falafel', 'falafel'),
  ('فلافل', 'falafel'),
  ('falafels', 'falafel'),
  ('taameya', 'falafel'),
  ('طعميه', 'falafel'),
  ('حبه فلافل', 'falafel'),
  ('almonds', 'almonds'),
  ('لوز', 'almonds'),
  ('almond', 'almonds'),
  ('مكسرات لوز', 'almonds'),
  ('cashews', 'cashews'),
  ('كاجو', 'cashews'),
  ('cashew', 'cashews'),
  ('cashew nuts', 'cashews'),
  ('كازو', 'cashews'),
  ('pistachios', 'pistachios'),
  ('فستق', 'pistachios'),
  ('pistachio', 'pistachios'),
  ('فستق حلبي', 'pistachios'),
  ('walnuts', 'walnuts'),
  ('جوز', 'walnuts'),
  ('walnut', 'walnuts'),
  ('عين الجمل', 'walnuts'),
  ('عين جمل', 'walnuts'),
  ('peanuts roasted', 'peanuts'),
  ('فول سوداني محمص', 'peanuts'),
  ('peanut', 'peanuts'),
  ('peanuts', 'peanuts'),
  ('فول سوداني', 'peanuts'),
  ('سوداني', 'peanuts'),
  ('hazelnuts', 'hazelnuts'),
  ('بندق', 'hazelnuts'),
  ('hazelnut', 'hazelnuts'),
  ('mixed nuts', 'mixed_nuts'),
  ('مكسرات مشكله', 'mixed_nuts'),
  ('nuts mix', 'mixed_nuts'),
  ('mix nuts', 'mixed_nuts'),
  ('assorted nuts', 'mixed_nuts'),
  ('مكسرات', 'mixed_nuts'),
  ('nuts', 'mixed_nuts'),
  ('trail mix nuts and dried fruit', 'trail_mix'),
  ('مكسرات وفواكه مجففه', 'trail_mix'),
  ('trail mix', 'trail_mix'),
  ('nuts and dried fruit', 'trail_mix'),
  ('nuts and raisins', 'trail_mix'),
  ('مكسرات مع فواكه مجففه', 'trail_mix'),
  ('sunflower seeds shelled', 'sunflower_seeds'),
  ('لب دوار الشمس مقشر', 'sunflower_seeds'),
  ('sunflower seed', 'sunflower_seeds'),
  ('حب شمسي', 'sunflower_seeds'),
  ('حب دوار الشمس', 'sunflower_seeds'),
  ('بزر', 'sunflower_seeds'),
  ('pumpkin seeds shelled', 'pumpkin_seeds'),
  ('بذور اليقطين مقشره', 'pumpkin_seeds'),
  ('pumpkin seed', 'pumpkin_seeds'),
  ('بذور القرع', 'pumpkin_seeds'),
  ('حب قرع', 'pumpkin_seeds'),
  ('فصفص', 'pumpkin_seeds'),
  ('لب ابيض', 'pumpkin_seeds'),
  ('chia seeds', 'chia_seeds'),
  ('بذور الشيا', 'chia_seeds'),
  ('chia', 'chia_seeds'),
  ('شيا', 'chia_seeds'),
  ('flaxseed', 'flaxseed'),
  ('بذور الكتان', 'flaxseed'),
  ('flax', 'flaxseed'),
  ('linseed', 'flaxseed'),
  ('flax seeds', 'flaxseed'),
  ('كتان', 'flaxseed'),
  ('sesame seeds', 'sesame_seeds'),
  ('سمسم', 'sesame_seeds'),
  ('sesame', 'sesame_seeds'),
  ('pine nuts', 'pine_nuts'),
  ('صنوبر', 'pine_nuts'),
  ('pine nut', 'pine_nuts'),
  ('حب صنوبر', 'pine_nuts'),
  ('tahini', 'tahini'),
  ('طحينه', 'tahini'),
  ('tahina', 'tahini'),
  ('sesame paste', 'tahini'),
  ('peanut butter', 'peanut_butter'),
  ('زبده الفول السوداني', 'peanut_butter'),
  ('pb', 'peanut_butter'),
  ('peanut spread', 'peanut_butter'),
  ('زبده فول سوداني', 'peanut_butter'),
  ('زبده الفستق', 'peanut_butter'),
  ('almond butter', 'almond_butter'),
  ('زبده اللوز', 'almond_butter'),
  ('زبده لوز', 'almond_butter'),
  ('chocolate hazelnut spread', 'choc_spread'),
  ('كريمه الشوكولاته بالبندق', 'choc_spread'),
  ('nutella', 'choc_spread'),
  ('chocolate spread', 'choc_spread'),
  ('نوتيلا', 'choc_spread'),
  ('شوكولاته دهن', 'choc_spread'),
  ('tomato', 'tomato'),
  ('طماطم', 'tomato'),
  ('tomatoes', 'tomato'),
  ('cherry tomatoes', 'tomato'),
  ('طماط', 'tomato'),
  ('بندوره', 'tomato'),
  ('حبه طماطم', 'tomato'),
  ('طماطم كرزيه', 'tomato'),
  ('cucumber', 'cucumber'),
  ('خيار', 'cucumber'),
  ('cucumbers', 'cucumber'),
  ('خياره', 'cucumber'),
  ('حبه خيار', 'cucumber'),
  ('onion', 'onion'),
  ('بصل', 'onion'),
  ('onions', 'onion'),
  ('raw onion', 'onion'),
  ('بصله', 'onion'),
  ('بصل ني', 'onion'),
  ('lettuce', 'lettuce'),
  ('خس', 'lettuce'),
  ('iceberg', 'lettuce'),
  ('romaine', 'lettuce'),
  ('lettuce leaves', 'lettuce'),
  ('خسه', 'lettuce'),
  ('خس روماني', 'lettuce'),
  ('rocket jarjeer', 'arugula'),
  ('جرجير', 'arugula'),
  ('arugula', 'arugula'),
  ('rocket leaves', 'arugula'),
  ('rocca', 'arugula'),
  ('jarjeer', 'arugula'),
  ('روكا', 'arugula'),
  ('spinach raw', 'spinach_raw'),
  ('سبانخ طازجه', 'spinach_raw'),
  ('baby spinach', 'spinach_raw'),
  ('raw spinach', 'spinach_raw'),
  ('سبانخ ني', 'spinach_raw'),
  ('spinach cooked', 'spinach'),
  ('سبانخ مطبوخه', 'spinach'),
  ('spinach', 'spinach'),
  ('cooked spinach', 'spinach'),
  ('سبانخ', 'spinach'),
  ('broccoli', 'broccoli'),
  ('بروكلي', 'broccoli'),
  ('steamed broccoli', 'broccoli'),
  ('broccolli', 'broccoli'),
  ('بروكولي', 'broccoli'),
  ('قرنبيط اخضر', 'broccoli'),
  ('cauliflower cooked', 'cauliflower'),
  ('قرنبيط مطبوخ', 'cauliflower'),
  ('cauliflower', 'cauliflower'),
  ('قرنبيط', 'cauliflower'),
  ('زهره', 'cauliflower'),
  ('fried cauliflower', 'cauliflower_fried'),
  ('قرنبيط مقلي', 'cauliflower_fried'),
  ('زهره مقليه', 'cauliflower_fried'),
  ('carrot', 'carrot'),
  ('جزر', 'carrot'),
  ('carrots', 'carrot'),
  ('جزره', 'carrot'),
  ('حبه جزر', 'carrot'),
  ('bell pepper', 'bell_pepper'),
  ('فلفل رومي', 'bell_pepper'),
  ('capsicum', 'bell_pepper'),
  ('sweet pepper', 'bell_pepper'),
  ('red pepper', 'bell_pepper'),
  ('green pepper', 'bell_pepper'),
  ('peppers', 'bell_pepper'),
  ('فلفل بارد', 'bell_pepper'),
  ('فلفل حلو', 'bell_pepper'),
  ('فليفله', 'bell_pepper'),
  ('فلفل الوان', 'bell_pepper'),
  ('cabbage', 'cabbage'),
  ('ملفوف', 'cabbage'),
  ('white cabbage', 'cabbage'),
  ('كرنب', 'cabbage'),
  ('ملفوف ابيض', 'cabbage'),
  ('eggplant cooked', 'eggplant'),
  ('باذنجان مطبوخ', 'eggplant'),
  ('aubergine', 'eggplant'),
  ('eggplant', 'eggplant'),
  ('brinjal', 'eggplant'),
  ('باذنجان', 'eggplant'),
  ('بيذنجان', 'eggplant'),
  ('باذنجان مشوي', 'eggplant'),
  ('fried eggplant', 'eggplant_fried'),
  ('باذنجان مقلي', 'eggplant_fried'),
  ('fried aubergine', 'eggplant_fried'),
  ('بيذنجان مقلي', 'eggplant_fried'),
  ('zucchini cooked', 'zucchini'),
  ('كوسا مطبوخه', 'zucchini'),
  ('courgette', 'zucchini'),
  ('zucchini', 'zucchini'),
  ('squash', 'zucchini'),
  ('كوسا', 'zucchini'),
  ('كوسه', 'zucchini'),
  ('قرع اخضر', 'zucchini'),
  ('okra cooked', 'okra'),
  ('باميه مسلوقه', 'okra'),
  ('okra', 'okra'),
  ('ladies fingers', 'okra'),
  ('bhindi', 'okra'),
  ('باميه', 'okra'),
  ('باميا', 'okra'),
  ('green beans cooked', 'green_beans'),
  ('فاصوليا خضراء مطبوخه', 'green_beans'),
  ('green beans', 'green_beans'),
  ('french beans', 'green_beans'),
  ('لوبيا خضراء', 'green_beans'),
  ('فاصوليا خضرا', 'green_beans'),
  ('فاصوليا خضراء', 'green_beans'),
  ('asparagus cooked', 'asparagus'),
  ('هليون مطبوخ', 'asparagus'),
  ('asparagus', 'asparagus'),
  ('هليون', 'asparagus'),
  ('اسبراغوس', 'asparagus'),
  ('kale raw', 'kale'),
  ('كيل طازج', 'kale'),
  ('kale', 'kale'),
  ('كرنب اجعد', 'kale'),
  ('كيل', 'kale'),
  ('mushrooms', 'mushrooms'),
  ('فطر', 'mushrooms'),
  ('mushroom', 'mushrooms'),
  ('مشروم', 'mushrooms'),
  ('فطر طازج', 'mushrooms'),
  ('sweet corn', 'corn'),
  ('ذره حلوه', 'corn'),
  ('corn', 'corn'),
  ('corn on the cob', 'corn'),
  ('maize', 'corn'),
  ('sweetcorn', 'corn'),
  ('ذره', 'corn'),
  ('كوب ذره', 'corn'),
  ('عرنوس ذره', 'corn'),
  ('pumpkin cooked', 'pumpkin'),
  ('قرع مطبوخ', 'pumpkin'),
  ('pumpkin', 'pumpkin'),
  ('butternut', 'pumpkin'),
  ('يقطين', 'pumpkin'),
  ('قرع', 'pumpkin'),
  ('قرع عسلي', 'pumpkin'),
  ('بوبر', 'pumpkin'),
  ('beetroot cooked', 'beetroot'),
  ('شمندر مسلوق', 'beetroot'),
  ('beet', 'beetroot'),
  ('beets', 'beetroot'),
  ('beetroot', 'beetroot'),
  ('شمندر', 'beetroot'),
  ('بنجر', 'beetroot'),
  ('radish', 'radish'),
  ('فجل', 'radish'),
  ('radishes', 'radish'),
  ('رويد', 'radish'),
  ('celery', 'celery'),
  ('كرفس', 'celery'),
  ('celery stick', 'celery'),
  ('garlic', 'garlic'),
  ('ثوم', 'garlic'),
  ('فص ثوم', 'garlic'),
  ('mixed vegetables cooked', 'mixed_veg'),
  ('خضار مشكله مسلوقه', 'mixed_veg'),
  ('mixed vegetables', 'mixed_veg'),
  ('vegetables', 'mixed_veg'),
  ('veggies', 'mixed_veg'),
  ('steamed vegetables', 'mixed_veg'),
  ('veg', 'mixed_veg'),
  ('خضار', 'mixed_veg'),
  ('خضار مشكله', 'mixed_veg'),
  ('خضروات', 'mixed_veg'),
  ('خضار سوتيه', 'mixed_veg'),
  ('grilled vegetables', 'veg_grilled'),
  ('خضار مشويه', 'veg_grilled'),
  ('roasted vegetables', 'veg_grilled'),
  ('grilled veg', 'veg_grilled'),
  ('خضروات مشويه', 'veg_grilled'),
  ('potato boiled', 'potato'),
  ('بطاطس مسلوقه', 'potato'),
  ('potato', 'potato'),
  ('potatoes', 'potato'),
  ('boiled potatoes', 'potato'),
  ('boiled potato', 'potato'),
  ('بطاطس', 'potato'),
  ('بطاطا', 'potato'),
  ('baked potato', 'potato_baked'),
  ('بطاطس مشويه', 'potato_baked'),
  ('jacket potato', 'potato_baked'),
  ('roast potatoes', 'potato_baked'),
  ('baked potatoes', 'potato_baked'),
  ('roasted potatoes', 'potato_baked'),
  ('بطاطس بالفرن', 'potato_baked'),
  ('بطاطا مشويه', 'potato_baked'),
  ('mashed potato', 'potato_mashed'),
  ('بطاطس مهروسه', 'potato_mashed'),
  ('mash', 'potato_mashed'),
  ('mashed potatoes', 'potato_mashed'),
  ('بطاطا مهروسه', 'potato_mashed'),
  ('بوريه بطاطس', 'potato_mashed'),
  ('sweet potato baked', 'sweet_potato'),
  ('بطاطا حلوه مشويه', 'sweet_potato'),
  ('sweet potatoes', 'sweet_potato'),
  ('sweet potato', 'sweet_potato'),
  ('بطاطا حلوه', 'sweet_potato'),
  ('بطاطس حلوه', 'sweet_potato'),
  ('avocado', 'avocado'),
  ('افوكادو', 'avocado'),
  ('avocados', 'avocado'),
  ('نصف افوكادو', 'avocado'),
  ('نص افوكادو', 'avocado'),
  ('half avocado', 'avocado'),
  ('half an avocado', 'avocado'),
  ('green olives', 'olives_green'),
  ('زيتون اخضر', 'olives_green'),
  ('olives', 'olives_green'),
  ('olive', 'olives_green'),
  ('green olive', 'olives_green'),
  ('زيتون', 'olives_green'),
  ('black olives', 'olives_black'),
  ('زيتون اسود', 'olives_black'),
  ('black olive', 'olives_black'),
  ('pickles', 'pickles'),
  ('مخلل', 'pickles'),
  ('pickle', 'pickles'),
  ('gherkins', 'pickles'),
  ('pickled cucumber', 'pickles'),
  ('achar', 'pickles'),
  ('طرشي', 'pickles'),
  ('اجار', 'pickles'),
  ('مخللات', 'pickles'),
  ('خيار مخلل', 'pickles'),
  ('green salad no dressing', 'salad'),
  ('سلطه خضراء بدون صوص', 'salad'),
  ('salad', 'salad'),
  ('green salad', 'salad'),
  ('garden salad', 'salad'),
  ('side salad', 'salad'),
  ('arabic salad', 'salad'),
  ('mixed salad', 'salad'),
  ('سلطه', 'salad'),
  ('سلطه خضراء', 'salad'),
  ('سلطه عربيه', 'salad'),
  ('green salad with olive oil', 'salad_dressed'),
  ('سلطه خضراء بزيت الزيتون', 'salad_dressed'),
  ('salad with olive oil', 'salad_dressed'),
  ('salad with dressing', 'salad_dressed'),
  ('dressed salad', 'salad_dressed'),
  ('سلطه بزيت الزيتون', 'salad_dressed'),
  ('سلطه مع صوص', 'salad_dressed'),
  ('fattoush', 'fattoush'),
  ('فتوش', 'fattoush'),
  ('fatoush', 'fattoush'),
  ('fattouch', 'fattoush'),
  ('سلطه فتوش', 'fattoush'),
  ('tabbouleh', 'tabbouleh'),
  ('تبوله', 'tabbouleh'),
  ('tabouleh', 'tabbouleh'),
  ('tabouli', 'tabbouleh'),
  ('taboule', 'tabbouleh'),
  ('سلطه تبوله', 'tabbouleh'),
  ('greek salad', 'greek_salad'),
  ('سلطه يونانيه', 'greek_salad'),
  ('feta salad', 'greek_salad'),
  ('سلطه يوناني', 'greek_salad'),
  ('caesar salad', 'caesar_salad'),
  ('سلطه سيزر', 'caesar_salad'),
  ('ceasar salad', 'caesar_salad'),
  ('سيزر', 'caesar_salad'),
  ('سلطه قيصر', 'caesar_salad'),
  ('chicken caesar salad', 'caesar_chicken'),
  ('سلطه سيزر بالدجاج', 'caesar_chicken'),
  ('caesar salad with chicken', 'caesar_chicken'),
  ('chicken ceasar', 'caesar_chicken'),
  ('سيزر دجاج', 'caesar_chicken'),
  ('سلطه سيزر دجاج', 'caesar_chicken'),
  ('coleslaw', 'coleslaw'),
  ('سلطه كول سلو', 'coleslaw'),
  ('cole slaw', 'coleslaw'),
  ('كول سلو', 'coleslaw'),
  ('كولسلو', 'coleslaw'),
  ('potato salad', 'potato_salad'),
  ('سلطه بطاطس', 'potato_salad'),
  ('سلطه بطاطا', 'potato_salad'),
  ('tuna salad with mayonnaise', 'tuna_salad'),
  ('سلطه تونه بالمايونيز', 'tuna_salad'),
  ('tuna mayo', 'tuna_salad'),
  ('tuna salad', 'tuna_salad'),
  ('tuna mayonnaise', 'tuna_salad'),
  ('سلطه تونه', 'tuna_salad'),
  ('تونه بالمايونيز', 'tuna_salad'),
  ('yoghurt and cucumber salad', 'yoghurt_salad'),
  ('سلطه زبادي بالخيار', 'yoghurt_salad'),
  ('raita', 'yoghurt_salad'),
  ('tzatziki', 'yoghurt_salad'),
  ('cucumber yoghurt', 'yoghurt_salad'),
  ('سلطه روب وخيار', 'yoghurt_salad'),
  ('سلطه خيار بالزبادي', 'yoghurt_salad'),
  ('خيار بلبن', 'yoghurt_salad'),
  ('رايتا', 'yoghurt_salad'),
  ('dates', 'dates'),
  ('تمر', 'dates'),
  ('date', 'dates'),
  ('khalas dates', 'dates'),
  ('dried dates', 'dates'),
  ('تمره', 'dates'),
  ('حبه تمر', 'dates'),
  ('تمور', 'dates'),
  ('تمرات', 'dates'),
  ('تمر خلاص', 'dates'),
  ('تمر سكري', 'dates'),
  ('fresh dates rutab', 'rutab'),
  ('رطب', 'rutab'),
  ('fresh dates', 'rutab'),
  ('ratab', 'rutab'),
  ('رطبه', 'rutab'),
  ('بلح', 'rutab'),
  ('banana', 'banana'),
  ('موز', 'banana'),
  ('bananas', 'banana'),
  ('موزه', 'banana'),
  ('حبه موز', 'banana'),
  ('apple', 'apple'),
  ('تفاح', 'apple'),
  ('apples', 'apple'),
  ('green apple', 'apple'),
  ('red apple', 'apple'),
  ('تفاحه', 'apple'),
  ('حبه تفاح', 'apple'),
  ('orange', 'orange'),
  ('برتقال', 'orange'),
  ('oranges', 'orange'),
  ('برتقاله', 'orange'),
  ('حبه برتقال', 'orange'),
  ('mandarin', 'mandarin'),
  ('يوسفي', 'mandarin'),
  ('tangerine', 'mandarin'),
  ('mandarins', 'mandarin'),
  ('clementine', 'mandarin'),
  ('clementines', 'mandarin'),
  ('كلمنتينا', 'mandarin'),
  ('يوسف افندي', 'mandarin'),
  ('مندرين', 'mandarin'),
  ('mango', 'mango'),
  ('مانجو', 'mango'),
  ('mangoes', 'mango'),
  ('mangos', 'mango'),
  ('مانجا', 'mango'),
  ('همبا', 'mango'),
  ('منجا', 'mango'),
  ('grapes', 'grapes'),
  ('عنب', 'grapes'),
  ('grape', 'grapes'),
  ('red grapes', 'grapes'),
  ('green grapes', 'grapes'),
  ('watermelon', 'watermelon'),
  ('بطيخ', 'watermelon'),
  ('water melon', 'watermelon'),
  ('جح', 'watermelon'),
  ('رقي', 'watermelon'),
  ('يح', 'watermelon'),
  ('بطيخ احمر', 'watermelon'),
  ('sweet melon', 'melon'),
  ('شمام', 'melon'),
  ('cantaloupe', 'melon'),
  ('rock melon', 'melon'),
  ('honeydew', 'melon'),
  ('melon', 'melon'),
  ('بطيخ اصفر', 'melon'),
  ('كنتالوب', 'melon'),
  ('شمامه', 'melon'),
  ('pineapple', 'pineapple'),
  ('اناناس', 'pineapple'),
  ('pineapples', 'pineapple'),
  ('strawberries', 'strawberries'),
  ('فراوله', 'strawberries'),
  ('strawberry', 'strawberries'),
  ('روب فراوله', 'strawberries'),
  ('blueberries', 'blueberries'),
  ('توت ازرق', 'blueberries'),
  ('blueberry', 'blueberries'),
  ('berries', 'blueberries'),
  ('mixed berries', 'blueberries'),
  ('توت', 'blueberries'),
  ('بلوبيري', 'blueberries'),
  ('raspberries', 'raspberries'),
  ('توت العليق', 'raspberries'),
  ('raspberry', 'raspberries'),
  ('توت احمر', 'raspberries'),
  ('kiwi', 'kiwi'),
  ('كيوي', 'kiwi'),
  ('kiwis', 'kiwi'),
  ('kiwi fruit', 'kiwi'),
  ('كيوي اخضر', 'kiwi'),
  ('papaya', 'papaya'),
  ('بابايا', 'papaya'),
  ('pawpaw', 'papaya'),
  ('باباي', 'papaya'),
  ('فيفاي', 'papaya'),
  ('pomegranate', 'pomegranate'),
  ('رمان', 'pomegranate'),
  ('pomegranate seeds', 'pomegranate'),
  ('رمانه', 'pomegranate'),
  ('حب رمان', 'pomegranate'),
  ('peach', 'peach'),
  ('خوخ', 'peach'),
  ('peaches', 'peach'),
  ('nectarine', 'peach'),
  ('nectarines', 'peach'),
  ('خوخه', 'peach'),
  ('دراق', 'peach'),
  ('نكتارين', 'peach'),
  ('pear', 'pear'),
  ('كمثري', 'pear'),
  ('pears', 'pear'),
  ('كمثراه', 'pear'),
  ('اجاص', 'pear'),
  ('plum', 'plum'),
  ('برقوق', 'plum'),
  ('plums', 'plum'),
  ('برقوقه', 'plum'),
  ('apricot', 'apricot'),
  ('مشمش', 'apricot'),
  ('apricots', 'apricot'),
  ('fresh apricot', 'apricot'),
  ('مشمشه', 'apricot'),
  ('cherries', 'cherries'),
  ('كرز', 'cherries'),
  ('cherry', 'cherries'),
  ('كرزه', 'cherries'),
  ('guava', 'guava'),
  ('جوافه', 'guava'),
  ('guavas', 'guava'),
  ('fresh fig', 'fig'),
  ('تين طازج', 'fig'),
  ('fig', 'fig'),
  ('figs', 'fig'),
  ('fresh figs', 'fig'),
  ('تين', 'fig'),
  ('تينه', 'fig'),
  ('lychee', 'lychee'),
  ('ليتشي', 'lychee'),
  ('lychees', 'lychee'),
  ('litchi', 'lychee'),
  ('grapefruit', 'grapefruit'),
  ('جريب فروت', 'grapefruit'),
  ('grape fruit', 'grapefruit'),
  ('قريب فروت', 'grapefruit'),
  ('غريب فروت', 'grapefruit'),
  ('lemon', 'lemon'),
  ('ليمون', 'lemon'),
  ('lemons', 'lemon'),
  ('lime', 'lemon'),
  ('limes', 'lemon'),
  ('ليمونه', 'lemon'),
  ('coconut fresh', 'coconut'),
  ('جوز هند طازج', 'coconut'),
  ('coconut', 'coconut'),
  ('fresh coconut', 'coconut'),
  ('جوز الهند', 'coconut'),
  ('نارجيل', 'coconut'),
  ('جوز هند', 'coconut'),
  ('fruit salad', 'fruit_salad'),
  ('سلطه فواكه', 'fruit_salad'),
  ('fruits', 'fruit_salad'),
  ('fruit', 'fruit_salad'),
  ('mixed fruit', 'fruit_salad'),
  ('fruit bowl', 'fruit_salad'),
  ('سلطه فاكهه', 'fruit_salad'),
  ('فواكه', 'fruit_salad'),
  ('فواكه مشكله', 'fruit_salad'),
  ('acai bowl', 'acai_bowl'),
  ('اساي بول', 'acai_bowl'),
  ('acai', 'acai_bowl'),
  ('acai bowl with granola', 'acai_bowl'),
  ('smoothie bowl', 'acai_bowl'),
  ('اساي', 'acai_bowl'),
  ('سموذي بول', 'acai_bowl'),
  ('persimmon', 'persimmon'),
  ('كاكا', 'persimmon'),
  ('kaki', 'persimmon'),
  ('sharon fruit', 'persimmon'),
  ('persimmons', 'persimmon'),
  ('خرما', 'persimmon'),
  ('كاكي', 'persimmon'),
  ('dragon fruit', 'dragon_fruit'),
  ('فاكهه التنين', 'dragon_fruit'),
  ('pitaya', 'dragon_fruit'),
  ('دراجون فروت', 'dragon_fruit'),
  ('بيتايا', 'dragon_fruit'),
  ('passion fruit', 'passion_fruit'),
  ('باشن فروت', 'passion_fruit'),
  ('passionfruit', 'passion_fruit'),
  ('granadilla', 'passion_fruit'),
  ('فاكهه العاطفه', 'passion_fruit'),
  ('jackfruit', 'jackfruit'),
  ('جاك فروت', 'jackfruit'),
  ('jack fruit', 'jackfruit'),
  ('فنس', 'jackfruit'),
  ('جاكفروت', 'jackfruit'),
  ('prickly pear', 'prickly_pear'),
  ('تين شوكي', 'prickly_pear'),
  ('cactus fruit', 'prickly_pear'),
  ('برشومي', 'prickly_pear'),
  ('صبار', 'prickly_pear'),
  ('صبر', 'prickly_pear'),
  ('jujube kunar', 'jujube'),
  ('كنار نبق', 'jujube'),
  ('sidr fruit', 'jujube'),
  ('kunar', 'jujube'),
  ('ber', 'jujube'),
  ('canar', 'jujube'),
  ('كنار', 'jujube'),
  ('نبق', 'jujube'),
  ('عناب', 'jujube'),
  ('mulberries', 'mulberries'),
  ('توت شامي', 'mulberries'),
  ('mulberry', 'mulberries'),
  ('toot', 'mulberries'),
  ('توت بلدي', 'mulberries'),
  ('sapodilla chikoo', 'sapodilla'),
  ('شيكو', 'sapodilla'),
  ('chikoo', 'sapodilla'),
  ('chiku', 'sapodilla'),
  ('sapota', 'sapodilla'),
  ('جيكو', 'sapodilla'),
  ('سبوتا', 'sapodilla'),
  ('raisins', 'raisins'),
  ('زبيب', 'raisins'),
  ('raisin', 'raisins'),
  ('كشمش', 'raisins'),
  ('dried apricots', 'apricots_dried'),
  ('مشمش مجفف', 'apricots_dried'),
  ('dried apricot', 'apricots_dried'),
  ('مشمش ناشف', 'apricots_dried'),
  ('dried figs', 'figs_dried'),
  ('تين مجفف', 'figs_dried'),
  ('dried fig', 'figs_dried'),
  ('تين ناشف', 'figs_dried'),
  ('prunes', 'prunes'),
  ('برقوق مجفف', 'prunes'),
  ('prune', 'prunes'),
  ('dried plums', 'prunes'),
  ('قراصيا', 'prunes'),
  ('chicken machboos', 'machboos_chicken'),
  ('مجبوس دجاج', 'machboos_chicken'),
  ('machboos', 'machboos_chicken'),
  ('majboos', 'machboos_chicken'),
  ('machbous', 'machboos_chicken'),
  ('chicken majboos', 'machboos_chicken'),
  ('machboos diyay', 'machboos_chicken'),
  ('machboos deyay', 'machboos_chicken'),
  ('مجبوس', 'machboos_chicken'),
  ('مجبوس دياي', 'machboos_chicken'),
  ('مكبوس دجاج', 'machboos_chicken'),
  ('مكبوس', 'machboos_chicken'),
  ('machboos dajaj', 'machboos_chicken'),
  ('machboos dijaj', 'machboos_chicken'),
  ('meat machboos', 'machboos_meat'),
  ('مجبوس لحم', 'machboos_meat'),
  ('lamb machboos', 'machboos_meat'),
  ('majboos laham', 'machboos_meat'),
  ('machboos laham', 'machboos_meat'),
  ('meat majboos', 'machboos_meat'),
  ('mutton machboos', 'machboos_meat'),
  ('مكبوس لحم', 'machboos_meat'),
  ('fish machboos', 'machboos_fish'),
  ('مجبوس سمك', 'machboos_fish'),
  ('fish majboos', 'machboos_fish'),
  ('machboos samak', 'machboos_fish'),
  ('machboos hammour', 'machboos_fish'),
  ('مطبق سمك', 'machboos_fish'),
  ('مكبوس سمك', 'machboos_fish'),
  ('shrimp machboos', 'machboos_shrimp'),
  ('مجبوس روبيان', 'machboos_shrimp'),
  ('prawn machboos', 'machboos_shrimp'),
  ('shrimp majboos', 'machboos_shrimp'),
  ('machboos rubyan', 'machboos_shrimp'),
  ('murabyan', 'machboos_shrimp'),
  ('مربين', 'machboos_shrimp'),
  ('مكبوس روبيان', 'machboos_shrimp'),
  ('مجبوس ربيان', 'machboos_shrimp'),
  ('machboos rice without meat', 'machboos_rice'),
  ('عيش مجبوس بدون لحم', 'machboos_rice'),
  ('machboos rice', 'machboos_rice'),
  ('majboos rice', 'machboos_rice'),
  ('kabsa rice', 'machboos_rice'),
  ('rice of machboos', 'machboos_rice'),
  ('عيش مجبوس', 'machboos_rice'),
  ('رز مجبوس', 'machboos_rice'),
  ('رز كبسه', 'machboos_rice'),
  ('chicken kabsa', 'kabsa_chicken'),
  ('كبسه دجاج', 'kabsa_chicken'),
  ('kabsa', 'kabsa_chicken'),
  ('chicken kabsah', 'kabsa_chicken'),
  ('كبسه', 'kabsa_chicken'),
  ('كبسه دجاج سعوديه', 'kabsa_chicken'),
  ('meat kabsa', 'kabsa_meat'),
  ('كبسه لحم', 'kabsa_meat'),
  ('lamb kabsa', 'kabsa_meat'),
  ('kabsa laham', 'kabsa_meat'),
  ('kabuli pulao', 'kabsa_meat'),
  ('kabuli', 'kabsa_meat'),
  ('qabuli', 'kabsa_meat'),
  ('قبولي', 'kabsa_meat'),
  ('قابلي', 'kabsa_meat'),
  ('رز كابلي', 'kabsa_meat'),
  ('كابلي', 'kabsa_meat'),
  ('chicken mandi', 'mandi_chicken'),
  ('مندي دجاج', 'mandi_chicken'),
  ('mandi', 'mandi_chicken'),
  ('chicken mandy', 'mandi_chicken'),
  ('madfoon', 'mandi_chicken'),
  ('mathbi', 'mandi_chicken'),
  ('مندي', 'mandi_chicken'),
  ('مظبي', 'mandi_chicken'),
  ('مضغوط دجاج', 'mandi_chicken'),
  ('مدفون دجاج', 'mandi_chicken'),
  ('مظبي دجاج', 'mandi_chicken'),
  ('meat mandi', 'mandi_meat'),
  ('مندي لحم', 'mandi_meat'),
  ('lamb mandi', 'mandi_meat'),
  ('mandi laham', 'mandi_meat'),
  ('مدفون لحم', 'mandi_meat'),
  ('حنيذ', 'mandi_meat'),
  ('مضغوط لحم', 'mandi_meat'),
  ('chicken biryani', 'biryani_chicken'),
  ('برياني دجاج', 'biryani_chicken'),
  ('biryani', 'biryani_chicken'),
  ('biriyani', 'biryani_chicken'),
  ('chicken biriyani', 'biryani_chicken'),
  ('briyani', 'biryani_chicken'),
  ('hyderabadi biryani', 'biryani_chicken'),
  ('برياني', 'biryani_chicken'),
  ('برياني دياي', 'biryani_chicken'),
  ('meat biryani', 'biryani_meat'),
  ('برياني لحم', 'biryani_meat'),
  ('mutton biryani', 'biryani_meat'),
  ('lamb biryani', 'biryani_meat'),
  ('beef biryani', 'biryani_meat'),
  ('mutton biriyani', 'biryani_meat'),
  ('برياني غنم', 'biryani_meat'),
  ('vegetable biryani', 'biryani_veg'),
  ('برياني خضار', 'biryani_veg'),
  ('veg biryani', 'biryani_veg'),
  ('veggie biryani', 'biryani_veg'),
  ('vegetable biriyani', 'biryani_veg'),
  ('fish or shrimp biryani', 'biryani_fish'),
  ('برياني سمك او روبيان', 'biryani_fish'),
  ('fish biryani', 'biryani_fish'),
  ('prawn biryani', 'biryani_fish'),
  ('shrimp biryani', 'biryani_fish'),
  ('برياني سمك', 'biryani_fish'),
  ('برياني روبيان', 'biryani_fish'),
  ('برياني ربيان', 'biryani_fish'),
  ('bukhari rice', 'bukhari_rice'),
  ('رز بخاري', 'bukhari_rice'),
  ('رز بخاري بالجزر', 'bukhari_rice'),
  ('بخاري', 'bukhari_rice'),
  ('ouzi lamb with rice and nuts', 'ouzi'),
  ('اوزي لحم مع رز ومكسرات', 'ouzi'),
  ('ouzi', 'ouzi'),
  ('ghouzi', 'ouzi'),
  ('quzi', 'ouzi'),
  ('qoozi', 'ouzi'),
  ('lamb ouzi', 'ouzi'),
  ('اوزي', 'ouzi'),
  ('قوزي', 'ouzi'),
  ('غوزي', 'ouzi'),
  ('اوزي لحم', 'ouzi'),
  ('خروف محشي', 'ouzi'),
  ('harees', 'harees'),
  ('هريس', 'harees'),
  ('hareesa', 'harees'),
  ('harissa wheat', 'harees'),
  ('chicken harees', 'harees'),
  ('meat harees', 'harees'),
  ('هريس دجاج', 'harees'),
  ('هريس لحم', 'harees'),
  ('هريسه لحم', 'harees'),
  ('jareesh', 'jareesh'),
  ('جريش', 'jareesh'),
  ('jareesh laban', 'jareesh'),
  ('crushed wheat', 'jareesh'),
  ('جريش باللبن', 'jareesh'),
  ('جريش لبن', 'jareesh'),
  ('thareed', 'thareed'),
  ('ثريد', 'thareed'),
  ('tharid', 'thareed'),
  ('thereed', 'thareed'),
  ('tashreeb', 'thareed'),
  ('tashreebah', 'thareed'),
  ('thareed laham', 'thareed'),
  ('ثريد لحم', 'thareed'),
  ('ثريد دجاج', 'thareed'),
  ('تشريب', 'thareed'),
  ('تشريبه', 'thareed'),
  ('فريد', 'thareed'),
  ('chicken saloona stew', 'saloona_chicken'),
  ('صالونه دجاج', 'saloona_chicken'),
  ('saloona', 'saloona_chicken'),
  ('chicken stew', 'saloona_chicken'),
  ('chicken salona', 'saloona_chicken'),
  ('marag', 'saloona_chicken'),
  ('marak', 'saloona_chicken'),
  ('صالونه', 'saloona_chicken'),
  ('صالونه دياي', 'saloona_chicken'),
  ('مرق دجاج', 'saloona_chicken'),
  ('ايدام دجاج', 'saloona_chicken'),
  ('meat saloona stew', 'saloona_meat'),
  ('صالونه لحم', 'saloona_meat'),
  ('lamb stew', 'saloona_meat'),
  ('beef stew', 'saloona_meat'),
  ('meat stew', 'saloona_meat'),
  ('lamb saloona', 'saloona_meat'),
  ('مرق لحم', 'saloona_meat'),
  ('ايدام لحم', 'saloona_meat'),
  ('يخنه لحم', 'saloona_meat'),
  ('fish saloona stew', 'saloona_fish'),
  ('صالونه سمك', 'saloona_fish'),
  ('fish stew', 'saloona_fish'),
  ('fish salona', 'saloona_fish'),
  ('مرق سمك', 'saloona_fish'),
  ('ايدام سمك', 'saloona_fish'),
  ('صياديه مرق', 'saloona_fish'),
  ('vegetable stew', 'saloona_veg'),
  ('صالونه خضار', 'saloona_veg'),
  ('vegetable saloona', 'saloona_veg'),
  ('veg stew', 'saloona_veg'),
  ('veggie stew', 'saloona_veg'),
  ('مرق خضار', 'saloona_veg'),
  ('يخنه خضار', 'saloona_veg'),
  ('ايدام خضار', 'saloona_veg'),
  ('madrooba', 'madrooba'),
  ('مضروبه', 'madrooba'),
  ('madhrooba', 'madrooba'),
  ('madhrouba', 'madrooba'),
  ('madrouba', 'madrooba'),
  ('مضروبه دجاج', 'madrooba'),
  ('مضروبه سمك', 'madrooba'),
  ('arsiya', 'madrooba'),
  ('عرسيه', 'madrooba'),
  ('margoog', 'margoog'),
  ('مرقوق', 'margoog'),
  ('markook stew', 'margoog'),
  ('margouga', 'margoog'),
  ('matazeez', 'margoog'),
  ('مرقوقه', 'margoog'),
  ('مطازيز', 'margoog'),
  ('قرصان', 'margoog'),
  ('gabout', 'margoog'),
  ('قبوط', 'margoog'),
  ('muhammar sweet rice', 'muhammar'),
  ('رز محمر مموش سكر', 'muhammar'),
  ('muhammer', 'muhammar'),
  ('mhammar', 'muhammar'),
  ('sweet rice', 'muhammar'),
  ('date rice', 'muhammar'),
  ('محمر', 'muhammar'),
  ('رز محمر', 'muhammar'),
  ('عيش محمر', 'muhammar'),
  ('برنيوش', 'muhammar'),
  ('mumawash rice with mung beans', 'mumawash'),
  ('مموش', 'mumawash'),
  ('mmawash', 'mumawash'),
  ('rice with mung', 'mumawash'),
  ('rice and lentils mash', 'mumawash'),
  ('معدس', 'mumawash'),
  ('رز مموش', 'mumawash'),
  ('عيش مموش', 'mumawash'),
  ('رز بالماش', 'mumawash'),
  ('saleeg', 'saleeg'),
  ('سليق', 'saleeg'),
  ('saleeq', 'saleeg'),
  ('saleeg chicken', 'saleeg'),
  ('سليق دجاج', 'saleeg'),
  ('سليق طايفي', 'saleeg'),
  ('balaleet', 'balaleet'),
  ('بلاليط', 'balaleet'),
  ('balalit', 'balaleet'),
  ('balaleet with egg', 'balaleet'),
  ('sweet vermicelli', 'balaleet'),
  ('بلاليط بالبيض', 'balaleet'),
  ('بلاليط مع بيض', 'balaleet'),
  ('mutabbaq stuffed pancake', 'mutabbaq'),
  ('مطبق', 'mutabbaq'),
  ('mutabbak', 'mutabbaq'),
  ('murtabak', 'mutabbaq'),
  ('mutabaq', 'mutabbaq'),
  ('motabbaq', 'mutabbaq'),
  ('مطبق لحم', 'mutabbaq'),
  ('مطبق خضار', 'mutabbaq'),
  ('مطبق مالح', 'mutabbaq'),
  ('مطبق دجاج', 'mutabbaq'),
  ('masoub banana and bread', 'masoub'),
  ('معصوب', 'masoub'),
  ('masoob', 'masoub'),
  ('masoub with honey', 'masoub'),
  ('areeka', 'masoub'),
  ('areekah', 'masoub'),
  ('عريكه', 'masoub'),
  ('معصوب ملكي', 'masoub'),
  ('فته تمر', 'masoub'),
  ('meat sambousa', 'sambousa_meat'),
  ('سمبوسه لحم', 'sambousa_meat'),
  ('sambousa', 'sambousa_meat'),
  ('sambosa', 'sambousa_meat'),
  ('samboosa', 'sambousa_meat'),
  ('samosa meat', 'sambousa_meat'),
  ('meat samosa', 'sambousa_meat'),
  ('keema samosa', 'sambousa_meat'),
  ('samboosak', 'sambousa_meat'),
  ('سمبوسه', 'sambousa_meat'),
  ('سمبوسك', 'sambousa_meat'),
  ('سنبوسه لحم', 'sambousa_meat'),
  ('chicken sambousa', 'sambousa_chicken'),
  ('سمبوسه دجاج', 'sambousa_chicken'),
  ('chicken samosa', 'sambousa_chicken'),
  ('chicken sambosa', 'sambousa_chicken'),
  ('سنبوسه دجاج', 'sambousa_chicken'),
  ('سمبوسك دجاج', 'sambousa_chicken'),
  ('cheese sambousa', 'sambousa_cheese'),
  ('سمبوسه جبن', 'sambousa_cheese'),
  ('cheese sambosa', 'sambousa_cheese'),
  ('cheese samosa', 'sambousa_cheese'),
  ('سنبوسه جبن', 'sambousa_cheese'),
  ('سمبوسه بالجبن', 'sambousa_cheese'),
  ('رقايق جبن', 'sambousa_cheese'),
  ('vegetable sambousa', 'sambousa_veg'),
  ('سمبوسه خضار', 'sambousa_veg'),
  ('veg sambosa', 'sambousa_veg'),
  ('vegetable samosa small', 'sambousa_veg'),
  ('سمبوسه خضره', 'sambousa_veg'),
  ('سنبوسه خضار', 'sambousa_veg'),
  ('sweet sambousa nuts and sugar', 'sambousa_sweet'),
  ('سمبوسه حلوه', 'sambousa_sweet'),
  ('sweet sambosa', 'sambousa_sweet'),
  ('halwa sambousa', 'sambousa_sweet'),
  ('سمبوسه حلوي', 'sambousa_sweet'),
  ('سنبوسه حلوه', 'sambousa_sweet'),
  ('bahraini kebab chickpea fritter', 'bajji_kebab'),
  ('كباب بحريني نخي', 'bajji_kebab'),
  ('bahraini kebab', 'bajji_kebab'),
  ('chickpea fritters', 'bajji_kebab'),
  ('bajiya', 'bajji_kebab'),
  ('كباب بحريني', 'bajji_kebab'),
  ('باجيلا مقليه', 'bajji_kebab'),
  ('كباب نخي', 'bajji_kebab'),
  ('كباب خضار', 'bajji_kebab'),
  ('luqaimat', 'luqaimat'),
  ('لقيمات', 'luqaimat'),
  ('lugaimat', 'luqaimat'),
  ('legemat', 'luqaimat'),
  ('loukoumades', 'luqaimat'),
  ('awameh', 'luqaimat'),
  ('sweet dumplings', 'luqaimat'),
  ('لقيمه', 'luqaimat'),
  ('لقمه القاضي', 'luqaimat'),
  ('عوامه', 'luqaimat'),
  ('لقيمات بالدبس', 'luqaimat'),
  ('khabees', 'khabees'),
  ('خبيص', 'khabees'),
  ('khabis', 'khabees'),
  ('khabisa', 'khabees'),
  ('خبيصه', 'khabees'),
  ('aseeda', 'aseeda'),
  ('عصيده', 'aseeda'),
  ('asida', 'aseeda'),
  ('aseedah', 'aseeda'),
  ('asseda', 'aseeda'),
  ('عصيده تمر', 'aseeda'),
  ('عصيده بوبر', 'aseeda'),
  ('rangina dates with toasted flour', 'rangina'),
  ('رنقينه', 'rangina'),
  ('ranginak', 'rangina'),
  ('rangeena', 'rangina'),
  ('رنكينه', 'rangina'),
  ('حلوي رطب', 'rangina'),
  ('gers ogaily saffron cake', 'gers_ogaily'),
  ('قرص عقيلي', 'gers_ogaily'),
  ('gers ogaily', 'gers_ogaily'),
  ('ogaily cake', 'gers_ogaily'),
  ('saffron cake', 'gers_ogaily'),
  ('كيك عقيلي', 'gers_ogaily'),
  ('كيكه الزعفران', 'gers_ogaily'),
  ('khanfaroosh fried saffron cake', 'khanfaroosh'),
  ('خنفروش', 'khanfaroosh'),
  ('khanfroosh', 'khanfaroosh'),
  ('khanfaroush', 'khanfaroosh'),
  ('خنفروش بحريني', 'khanfaroosh'),
  ('bahraini or omani halwa', 'halwa_bahraini'),
  ('حلوي بحرينيه او عمانيه', 'halwa_bahraini'),
  ('bahraini halwa', 'halwa_bahraini'),
  ('omani halwa', 'halwa_bahraini'),
  ('halwa', 'halwa_bahraini'),
  ('حلوي بحرينيه', 'halwa_bahraini'),
  ('حلوي عمانيه', 'halwa_bahraini'),
  ('حلوي', 'halwa_bahraini'),
  ('kleija date cookies', 'kleija'),
  ('كليجا', 'kleija'),
  ('kleicha', 'kleija'),
  ('klaicha', 'kleija'),
  ('date cookies', 'kleija'),
  ('كليجه', 'kleija'),
  ('اقراص كليجا', 'kleija'),
  ('maamoul date filled', 'maamoul'),
  ('معمول بالتمر', 'maamoul'),
  ('mamoul', 'maamoul'),
  ('maamoul', 'maamoul'),
  ('date maamoul', 'maamoul'),
  ('معمول', 'maamoul'),
  ('معمول تمر', 'maamoul'),
  ('كعك العيد', 'maamoul'),
  ('sago pudding', 'sago'),
  ('ساقو', 'sago'),
  ('sagu', 'sago'),
  ('saago', 'sago'),
  ('حلوي الساقو', 'sago'),
  ('ساكو', 'sago'),
  ('chicken shawarma sandwich', 'shawarma_chicken'),
  ('ساندويتش شاورما دجاج', 'shawarma_chicken'),
  ('shawarma', 'shawarma_chicken'),
  ('shawerma', 'shawarma_chicken'),
  ('chicken shawarma', 'shawarma_chicken'),
  ('chicken doner', 'shawarma_chicken'),
  ('doner', 'shawarma_chicken'),
  ('gyro', 'shawarma_chicken'),
  ('شاورما', 'shawarma_chicken'),
  ('شاورما دجاج', 'shawarma_chicken'),
  ('شاورما دياي', 'shawarma_chicken'),
  ('شاورمه', 'shawarma_chicken'),
  ('دونر', 'shawarma_chicken'),
  ('meat shawarma sandwich', 'shawarma_meat'),
  ('ساندويتش شاورما لحم', 'shawarma_meat'),
  ('beef shawarma', 'shawarma_meat'),
  ('lamb shawarma', 'shawarma_meat'),
  ('meat shawarma', 'shawarma_meat'),
  ('beef doner', 'shawarma_meat'),
  ('شاورما لحم', 'shawarma_meat'),
  ('شاورما لحمه', 'shawarma_meat'),
  ('shawarma plate with fries and garlic', 'shawarma_plate'),
  ('صحن شاورما مع بطاطس وثوميه', 'shawarma_plate'),
  ('arabic shawarma', 'shawarma_plate'),
  ('shawarma meal', 'shawarma_plate'),
  ('arabi shawarma', 'shawarma_plate'),
  ('shawarma plate', 'shawarma_plate'),
  ('شاورما عربي', 'shawarma_plate'),
  ('صحن شاورما', 'shawarma_plate'),
  ('وجبه شاورما', 'shawarma_plate'),
  ('شاورما صحن', 'shawarma_plate'),
  ('falafel sandwich', 'falafel_sandwich'),
  ('ساندويتش فلافل', 'falafel_sandwich'),
  ('falafel wrap', 'falafel_sandwich'),
  ('falafel roll', 'falafel_sandwich'),
  ('سندويش فلافل', 'falafel_sandwich'),
  ('سندويشه فلافل', 'falafel_sandwich'),
  ('ساندويش فلافل', 'falafel_sandwich'),
  ('صمون فلافل', 'falafel_sandwich'),
  ('kebab sandwich', 'kebab_sandwich'),
  ('ساندويتش كباب', 'kebab_sandwich'),
  ('kebab wrap', 'kebab_sandwich'),
  ('kofta sandwich', 'kebab_sandwich'),
  ('kabab roll', 'kebab_sandwich'),
  ('سندويش كباب', 'kebab_sandwich'),
  ('ساندويتش كفته', 'kebab_sandwich'),
  ('ساندويش كباب', 'kebab_sandwich'),
  ('ساندويتش تكه', 'kebab_sandwich'),
  ('arayes grilled bread with meat', 'arayes'),
  ('عرايس لحم', 'arayes'),
  ('arayes', 'arayes'),
  ('arais', 'arayes'),
  ('عرايس', 'arayes'),
  ('عرايس كفته', 'arayes'),
  ('zaatar manakish', 'manakish_zaatar'),
  ('مناقيش زعتر', 'manakish_zaatar'),
  ('manakeesh', 'manakish_zaatar'),
  ('manousheh', 'manakish_zaatar'),
  ('zaatar manaqish', 'manakish_zaatar'),
  ('manakish', 'manakish_zaatar'),
  ('thyme pastry', 'manakish_zaatar'),
  ('مناقيش', 'manakish_zaatar'),
  ('منقوشه زعتر', 'manakish_zaatar'),
  ('منقوشه', 'manakish_zaatar'),
  ('فطيره زعتر', 'manakish_zaatar'),
  ('فطاير زعتر', 'manakish_zaatar'),
  ('cheese manakish', 'manakish_cheese'),
  ('مناقيش جبن', 'manakish_cheese'),
  ('cheese manousheh', 'manakish_cheese'),
  ('cheese manaqish', 'manakish_cheese'),
  ('cheese pastry', 'manakish_cheese'),
  ('منقوشه جبن', 'manakish_cheese'),
  ('فطيره جبن', 'manakish_cheese'),
  ('فطاير جبن', 'manakish_cheese'),
  ('مناقيش جبنه', 'manakish_cheese'),
  ('meat manakish lahm bi ajeen', 'manakish_meat'),
  ('لحم بعجين', 'manakish_meat'),
  ('lahm bi ajeen', 'manakish_meat'),
  ('lahmacun', 'manakish_meat'),
  ('lahmajoun', 'manakish_meat'),
  ('sfiha', 'manakish_meat'),
  ('meat pastry', 'manakish_meat'),
  ('مناقيش لحم', 'manakish_meat'),
  ('صفيحه', 'manakish_meat'),
  ('لحم بعجينه', 'manakish_meat'),
  ('فطاير لحم', 'manakish_meat'),
  ('فطيره لحم', 'manakish_meat'),
  ('لحمجون', 'manakish_meat'),
  ('spinach fatayer', 'fatayer_spinach'),
  ('فطاير سبانخ', 'fatayer_spinach'),
  ('spinach pie', 'fatayer_spinach'),
  ('spinach pastry', 'fatayer_spinach'),
  ('fatayer', 'fatayer_spinach'),
  ('فطيره سبانخ', 'fatayer_spinach'),
  ('فطاير', 'fatayer_spinach'),
  ('fried kibbeh', 'kibbeh'),
  ('كبه مقليه', 'kibbeh'),
  ('kibbeh', 'kibbeh'),
  ('kibbe', 'kibbeh'),
  ('kubba', 'kibbeh'),
  ('kebbeh', 'kibbeh'),
  ('kobeba', 'kibbeh'),
  ('كبه', 'kibbeh'),
  ('كبيبه', 'kibbeh'),
  ('كبه لحم', 'kibbeh'),
  ('moutabal eggplant and tahini', 'moutabal'),
  ('متبل باذنجان', 'moutabal'),
  ('mutabal', 'moutabal'),
  ('moutabel', 'moutabal'),
  ('eggplant dip', 'moutabal'),
  ('baba ganoush', 'moutabal'),
  ('baba ghanoush', 'moutabal'),
  ('baba ghanouj', 'moutabal'),
  ('متبل', 'moutabal'),
  ('بابا غنوج', 'moutabal'),
  ('باذنجان متبل', 'moutabal'),
  ('muhammara pepper and walnut', 'muhammara'),
  ('محمره', 'muhammara'),
  ('muhamara', 'muhammara'),
  ('red pepper dip', 'muhammara'),
  ('stuffed vine leaves', 'grape_leaves'),
  ('ورق عنب', 'grape_leaves'),
  ('warak enab', 'grape_leaves'),
  ('warak inab', 'grape_leaves'),
  ('dolma', 'grape_leaves'),
  ('stuffed grape leaves', 'grape_leaves'),
  ('vine leaves', 'grape_leaves'),
  ('dolmades', 'grape_leaves'),
  ('ورق عنب بالزيت', 'grape_leaves'),
  ('دولمه', 'grape_leaves'),
  ('دوالي', 'grape_leaves'),
  ('يبرق', 'grape_leaves'),
  ('محشي ورق عنب', 'grape_leaves'),
  ('stuffed zucchini kousa mahshi', 'kousa_mahshi'),
  ('كوسا محشي', 'kousa_mahshi'),
  ('kousa mahshi', 'kousa_mahshi'),
  ('mahshi', 'kousa_mahshi'),
  ('stuffed vegetables', 'kousa_mahshi'),
  ('koosa', 'kousa_mahshi'),
  ('محشي', 'kousa_mahshi'),
  ('محشي كوسا', 'kousa_mahshi'),
  ('محاشي', 'kousa_mahshi'),
  ('كوسه محشيه', 'kousa_mahshi'),
  ('stuffed cabbage rolls', 'cabbage_rolls'),
  ('ملفوف محشي', 'cabbage_rolls'),
  ('malfouf', 'cabbage_rolls'),
  ('mahshi malfouf', 'cabbage_rolls'),
  ('cabbage roll', 'cabbage_rolls'),
  ('محشي ملفوف', 'cabbage_rolls'),
  ('محشي كرنب', 'cabbage_rolls'),
  ('ملفوف محشي لحم', 'cabbage_rolls'),
  ('stuffed peppers', 'stuffed_peppers'),
  ('فلفل محشي', 'stuffed_peppers'),
  ('stuffed pepper', 'stuffed_peppers'),
  ('محشي فلفل', 'stuffed_peppers'),
  ('musakhan chicken and onion bread', 'musakhan'),
  ('مسخن دجاج', 'musakhan'),
  ('musakhan', 'musakhan'),
  ('musakhan roll', 'musakhan'),
  ('مسخن', 'musakhan'),
  ('مسخن رول', 'musakhan'),
  ('رولات مسخن', 'musakhan'),
  ('mansaf', 'mansaf'),
  ('منسف', 'mansaf'),
  ('mansaf laham', 'mansaf'),
  ('منسف لحم', 'mansaf'),
  ('منسف اردني', 'mansaf'),
  ('maqluba upside down rice', 'maqluba'),
  ('مقلوبه', 'maqluba'),
  ('makloubeh', 'maqluba'),
  ('maqlooba', 'maqluba'),
  ('maqlouba', 'maqluba'),
  ('مقلوبه دجاج', 'maqluba'),
  ('مقلوبه لحم', 'maqluba'),
  ('مقلوبه باذنجان', 'maqluba'),
  ('molokhia with chicken', 'molokhia'),
  ('ملوخيه بالدجاج', 'molokhia'),
  ('mulukhiyah', 'molokhia'),
  ('molokhia', 'molokhia'),
  ('mulukhia', 'molokhia'),
  ('molokheya', 'molokhia'),
  ('ملوخيه', 'molokhia'),
  ('ملوخيه دجاج', 'molokhia'),
  ('okra stew with meat', 'bamia'),
  ('باميه باللحم', 'bamia'),
  ('bamia', 'bamia'),
  ('bamya', 'bamia'),
  ('okra stew', 'bamia'),
  ('باميه لحم', 'bamia'),
  ('مرق باميه', 'bamia'),
  ('صالونه باميه', 'bamia'),
  ('white bean stew with meat', 'fasolia'),
  ('فاصوليا بيضاء باللحم', 'fasolia'),
  ('fasolia', 'fasolia'),
  ('bean stew', 'fasolia'),
  ('فاصوليا باللحم', 'fasolia'),
  ('white bean stew', 'fasolia'),
  ('koshari', 'koshari'),
  ('كشري', 'koshari'),
  ('koshary', 'koshari'),
  ('kushari', 'koshari'),
  ('kushary', 'koshari'),
  ('كشري مصري', 'koshari'),
  ('mujaddara lentils and rice', 'mujaddara'),
  ('مجدره', 'mujaddara'),
  ('mjaddara', 'mujaddara'),
  ('mujadara', 'mujaddara'),
  ('مدردره', 'mujaddara'),
  ('رز بالعدس', 'mujaddara'),
  ('رز بعدس', 'mujaddara'),
  ('fattet hummus', 'fattet_hummus'),
  ('فته حمص', 'fattet_hummus'),
  ('fatteh', 'fattet_hummus'),
  ('fattah', 'fattet_hummus'),
  ('chickpea fatteh', 'fattet_hummus'),
  ('فته', 'fattet_hummus'),
  ('تسقيه', 'fattet_hummus'),
  ('فته حمص بالزبادي', 'fattet_hummus'),
  ('kofta in tomato sauce', 'kofta_tomato'),
  ('كفته بالطماطم', 'kofta_tomato'),
  ('dawood basha', 'kofta_tomato'),
  ('kofta tray', 'kofta_tomato'),
  ('meatballs', 'kofta_tomato'),
  ('meatballs in tomato sauce', 'kofta_tomato'),
  ('داوود باشا', 'kofta_tomato'),
  ('كفته بالصينيه', 'kofta_tomato'),
  ('كفته بطاطس', 'kofta_tomato'),
  ('كرات اللحم', 'kofta_tomato'),
  ('chelo kabab kebab with rice', 'chelo_kebab'),
  ('جلو كباب', 'chelo_kebab'),
  ('chelo kebab', 'chelo_kebab'),
  ('kabab koobideh with rice', 'chelo_kebab'),
  ('chelow kabab', 'chelo_kebab'),
  ('kebab plate', 'chelo_kebab'),
  ('kabab plate', 'chelo_kebab'),
  ('صحن كباب', 'chelo_kebab'),
  ('ghormeh sabzi herb stew', 'ghormeh_sabzi'),
  ('قرمه سبزي', 'ghormeh_sabzi'),
  ('ghorme sabzi', 'ghormeh_sabzi'),
  ('herb stew', 'ghormeh_sabzi'),
  ('قورمه سبزي', 'ghormeh_sabzi'),
  ('cheese borek', 'borek'),
  ('بوريك بالجبن', 'borek'),
  ('borek', 'borek'),
  ('burek', 'borek'),
  ('boreg', 'borek'),
  ('cheese pie', 'borek'),
  ('بوريك', 'borek'),
  ('بورك', 'borek'),
  ('برك', 'borek'),
  ('بوريك جبن', 'borek'),
  ('جلاش جبن', 'borek'),
  ('turkish pide cheese', 'pide'),
  ('بيدا تركيه بالجبن', 'pide'),
  ('pide', 'pide'),
  ('turkish pizza', 'pide'),
  ('khachapuri', 'pide'),
  ('بيدا', 'pide'),
  ('فطيره تركيه', 'pide'),
  ('بيده', 'pide'),
  ('hawawshi', 'hawawshi'),
  ('حواوشي', 'hawawshi'),
  ('kunafa with cheese', 'kunafa'),
  ('كنافه بالجبن', 'kunafa'),
  ('kunafa', 'kunafa'),
  ('knafeh', 'kunafa'),
  ('konafa', 'kunafa'),
  ('kanafeh', 'kunafa'),
  ('kunefe', 'kunafa'),
  ('كنافه', 'kunafa'),
  ('كنافه نابلسيه', 'kunafa'),
  ('كنافه خشنه', 'kunafa'),
  ('كنافه ناعمه', 'kunafa'),
  ('kunafa with cream', 'kunafa_cream'),
  ('كنافه بالقشطه', 'kunafa_cream'),
  ('كنافه قشطه', 'kunafa_cream'),
  ('كنافه كريمه', 'kunafa_cream'),
  ('umm ali', 'umm_ali'),
  ('ام علي', 'umm_ali'),
  ('om ali', 'umm_ali'),
  ('um ali', 'umm_ali'),
  ('umali', 'umm_ali'),
  ('basbousa', 'basbousa'),
  ('بسبوسه', 'basbousa'),
  ('basbosa', 'basbousa'),
  ('namoura', 'basbousa'),
  ('revani', 'basbousa'),
  ('semolina cake', 'basbousa'),
  ('هريسه حلوي', 'basbousa'),
  ('نموره', 'basbousa'),
  ('baklava', 'baklava'),
  ('بقلاوه', 'baklava'),
  ('baklawa', 'baklava'),
  ('baqlawa', 'baklava'),
  ('حلويات عربيه', 'baklava'),
  ('حلويات شاميه', 'baklava'),
  ('qatayef', 'qatayef'),
  ('قطايف', 'qatayef'),
  ('katayef', 'qatayef'),
  ('qatayef with cream', 'qatayef'),
  ('kataif', 'qatayef'),
  ('قطايف بالجوز', 'qatayef'),
  ('قطايف قشطه', 'qatayef'),
  ('قطايف عصافيري', 'qatayef'),
  ('mahalabia milk pudding', 'mahalabia'),
  ('مهلبيه', 'mahalabia'),
  ('muhallebi', 'mahalabia'),
  ('muhallabia', 'mahalabia'),
  ('mahalabiya', 'mahalabia'),
  ('milk pudding', 'mahalabia'),
  ('محلبيه', 'mahalabia'),
  ('هيطليه', 'mahalabia'),
  ('rice pudding', 'rice_pudding'),
  ('رز بحليب', 'rice_pudding'),
  ('roz bel laban', 'rice_pudding'),
  ('rice milk', 'rice_pudding'),
  ('roz bil laban', 'rice_pudding'),
  ('kheer', 'rice_pudding'),
  ('payasam', 'rice_pudding'),
  ('ارز بالحليب', 'rice_pudding'),
  ('رز بلبن', 'rice_pudding'),
  ('ارز باللبن', 'rice_pudding'),
  ('خير', 'rice_pudding'),
  ('halva tahini sweet', 'halva'),
  ('حلاوه طحينيه', 'halva'),
  ('halawa', 'halva'),
  ('tahini halva', 'halva'),
  ('halvah', 'halva'),
  ('حلاوه', 'halva'),
  ('rahash', 'halva'),
  ('رهش', 'halva'),
  ('dal lentil curry', 'dal'),
  ('دال عدس بالكاري', 'dal'),
  ('daal', 'dal'),
  ('dhal', 'dal'),
  ('dal tadka', 'dal'),
  ('dal fry', 'dal'),
  ('lentil curry', 'dal'),
  ('دال', 'dal'),
  ('دال تركا', 'dal'),
  ('عدس هندي', 'dal'),
  ('chana masala chickpea curry', 'chana_masala'),
  ('تشانا ماسالا حمص بالكاري', 'chana_masala'),
  ('chana', 'chana_masala'),
  ('chole', 'chana_masala'),
  ('chickpea curry', 'chana_masala'),
  ('channa masala', 'chana_masala'),
  ('chana masala', 'chana_masala'),
  ('تشانا', 'chana_masala'),
  ('شنا ماسالا', 'chana_masala'),
  ('rajma kidney bean curry', 'rajma'),
  ('راجما فاصوليا بالكاري', 'rajma'),
  ('kidney bean curry', 'rajma'),
  ('rajmah', 'rajma'),
  ('راجما', 'rajma'),
  ('butter chicken', 'butter_chicken'),
  ('دجاج بالزبده', 'butter_chicken'),
  ('murgh makhani', 'butter_chicken'),
  ('chicken makhani', 'butter_chicken'),
  ('بتر تشكن', 'butter_chicken'),
  ('دجاج بالزبده هندي', 'butter_chicken'),
  ('بتر جكن', 'butter_chicken'),
  ('chicken tikka masala', 'tikka_masala'),
  ('تكا ماسالا دجاج', 'tikka_masala'),
  ('tikka masala', 'tikka_masala'),
  ('chicken masala', 'tikka_masala'),
  ('تكه ماسالا', 'tikka_masala'),
  ('تيكا ماسالا', 'tikka_masala'),
  ('دجاج ماسالا', 'tikka_masala'),
  ('chicken curry', 'chicken_curry'),
  ('كاري دجاج', 'chicken_curry'),
  ('curry chicken', 'chicken_curry'),
  ('curry', 'chicken_curry'),
  ('chicken gravy', 'chicken_curry'),
  ('كاري', 'chicken_curry'),
  ('دجاج بالكاري', 'chicken_curry'),
  ('دجاج كاري', 'chicken_curry'),
  ('chicken karahi', 'karahi'),
  ('كراهي دجاج', 'karahi'),
  ('karahi', 'karahi'),
  ('kadai chicken', 'karahi'),
  ('chicken kadai', 'karahi'),
  ('kadhai', 'karahi'),
  ('كراهي', 'karahi'),
  ('كراهي دياي', 'karahi'),
  ('mutton curry', 'mutton_curry'),
  ('كاري لحم', 'mutton_curry'),
  ('lamb curry', 'mutton_curry'),
  ('meat curry', 'mutton_curry'),
  ('mutton masala', 'mutton_curry'),
  ('lamb masala', 'mutton_curry'),
  ('mutton gravy', 'mutton_curry'),
  ('لحم بالكاري', 'mutton_curry'),
  ('كاري غنم', 'mutton_curry'),
  ('keema minced meat curry', 'keema'),
  ('كيما', 'keema'),
  ('kheema', 'keema'),
  ('qeema', 'keema'),
  ('minced meat curry', 'keema'),
  ('كيمه', 'keema'),
  ('قيمه', 'keema'),
  ('لحم مفروم بالكاري', 'keema'),
  ('haleem', 'haleem'),
  ('حليم', 'haleem'),
  ('daleem', 'haleem'),
  ('حليم لحم', 'haleem'),
  ('nihari', 'nihari'),
  ('نهاري', 'nihari'),
  ('نهاري لحم', 'nihari'),
  ('palak paneer', 'palak_paneer'),
  ('بالاك بانير', 'palak_paneer'),
  ('spinach paneer', 'palak_paneer'),
  ('saag paneer', 'palak_paneer'),
  ('palak', 'palak_paneer'),
  ('بالك بانير', 'palak_paneer'),
  ('سبانخ بالجبن', 'palak_paneer'),
  ('paneer butter masala', 'paneer_masala'),
  ('بانير بالزبده', 'paneer_masala'),
  ('paneer makhani', 'paneer_masala'),
  ('shahi paneer', 'paneer_masala'),
  ('paneer curry', 'paneer_masala'),
  ('paneer masala', 'paneer_masala'),
  ('بانير ماسالا', 'paneer_masala'),
  ('aloo gobi potato and cauliflower', 'aloo_gobi'),
  ('الو غوبي بطاطس وقرنبيط', 'aloo_gobi'),
  ('aloo', 'aloo_gobi'),
  ('potato curry', 'aloo_gobi'),
  ('vegetable curry', 'aloo_gobi'),
  ('veg curry', 'aloo_gobi'),
  ('sabzi', 'aloo_gobi'),
  ('sabji', 'aloo_gobi'),
  ('gobi', 'aloo_gobi'),
  ('كاري خضار', 'aloo_gobi'),
  ('خضار بالكاري', 'aloo_gobi'),
  ('بطاطس بالكاري', 'aloo_gobi'),
  ('fish curry', 'fish_curry'),
  ('كاري سمك', 'fish_curry'),
  ('meen curry', 'fish_curry'),
  ('fish masala', 'fish_curry'),
  ('prawn curry', 'fish_curry'),
  ('سمك بالكاري', 'fish_curry'),
  ('كاري روبيان', 'fish_curry'),
  ('egg curry', 'egg_curry'),
  ('كاري بيض', 'egg_curry'),
  ('egg masala', 'egg_curry'),
  ('anda curry', 'egg_curry'),
  ('بيض بالكاري', 'egg_curry'),
  ('pulao spiced rice', 'pulao'),
  ('بلاو رز بالبهارات', 'pulao'),
  ('pilaf', 'pulao'),
  ('pilau', 'pulao'),
  ('pulav', 'pulao'),
  ('jeera rice', 'pulao'),
  ('ghee rice', 'pulao'),
  ('بولاو', 'pulao'),
  ('رز هندي', 'pulao'),
  ('رز بالكمون', 'pulao'),
  ('samosa large potato', 'samosa'),
  ('سموسه هنديه بطاطس', 'samosa'),
  ('samosas', 'samosa'),
  ('aloo samosa', 'samosa'),
  ('punjabi samosa', 'samosa'),
  ('veg samosa', 'samosa'),
  ('potato samosa', 'samosa'),
  ('سموسه بطاطس', 'samosa'),
  ('سمبوسه هنديه', 'samosa'),
  ('سموسه', 'samosa'),
  ('pakora', 'pakora'),
  ('باكورا', 'pakora'),
  ('pakoras', 'pakora'),
  ('bhaji', 'pakora'),
  ('onion bhaji', 'pakora'),
  ('bajji', 'pakora'),
  ('pakoda', 'pakora'),
  ('باكوره', 'pakora'),
  ('بكوره', 'pakora'),
  ('بجي', 'pakora'),
  ('dosa plain', 'dosa'),
  ('دوسا ساده', 'dosa'),
  ('plain dosa', 'dosa'),
  ('dosai', 'dosa'),
  ('دوسا', 'dosa'),
  ('دوسه', 'dosa'),
  ('masala dosa', 'dosa_masala'),
  ('دوسا ماسالا', 'dosa_masala'),
  ('masala dosai', 'dosa_masala'),
  ('potato dosa', 'dosa_masala'),
  ('دوسا بالبطاطس', 'dosa_masala'),
  ('idli', 'idli'),
  ('ادلي', 'idli'),
  ('idly', 'idli'),
  ('idlis', 'idli'),
  ('vada lentil doughnut', 'vada'),
  ('فادا عدس مقلي', 'vada'),
  ('medu vada', 'vada'),
  ('wada', 'vada'),
  ('vadai', 'vada'),
  ('فادا', 'vada'),
  ('upma', 'upma'),
  ('اوبما', 'upma'),
  ('uppma', 'upma'),
  ('suji upma', 'upma'),
  ('rava upma', 'upma'),
  ('poha flattened rice', 'poha'),
  ('بوها رز مسطح', 'poha'),
  ('aval', 'poha'),
  ('flattened rice', 'poha'),
  ('بوها', 'poha'),
  ('sambar', 'sambar'),
  ('سامبار', 'sambar'),
  ('sambhar', 'sambar'),
  ('سمبار', 'sambar'),
  ('coconut chutney', 'coconut_chutney'),
  ('شتني جوز الهند', 'coconut_chutney'),
  ('chutney', 'coconut_chutney'),
  ('white chutney', 'coconut_chutney'),
  ('شتني', 'coconut_chutney'),
  ('جتني', 'coconut_chutney'),
  ('appam hopper', 'appam'),
  ('ابام', 'appam'),
  ('hopper', 'appam'),
  ('hoppers', 'appam'),
  ('palappam', 'appam'),
  ('puttu', 'puttu'),
  ('بوتو', 'puttu'),
  ('بوتو كيرلا', 'puttu'),
  ('kottu roti', 'kottu'),
  ('كوتو روتي', 'kottu'),
  ('koththu', 'kottu'),
  ('kottu parotta', 'kottu'),
  ('kothu', 'kottu'),
  ('كوتو', 'kottu'),
  ('pani puri', 'pani_puri'),
  ('باني بوري', 'pani_puri'),
  ('golgappa', 'pani_puri'),
  ('gol gappa', 'pani_puri'),
  ('puchka', 'pani_puri'),
  ('باني بوري هندي', 'pani_puri'),
  ('pav bhaji', 'pav_bhaji'),
  ('باف بهاجي', 'pav_bhaji'),
  ('pav', 'pav_bhaji'),
  ('bhaji pav', 'pav_bhaji'),
  ('gulab jamun', 'gulab_jamun'),
  ('غلاب جامن', 'gulab_jamun'),
  ('gulab jamoon', 'gulab_jamun'),
  ('gulabjamun', 'gulab_jamun'),
  ('جلاب جامن', 'gulab_jamun'),
  ('قلاب جامون', 'gulab_jamun'),
  ('كلاب جامون', 'gulab_jamun'),
  ('jalebi', 'jalebi'),
  ('جلابي', 'jalebi'),
  ('zulbia', 'jalebi'),
  ('zalabia', 'jalebi'),
  ('mushabak', 'jalebi'),
  ('jilebi', 'jalebi'),
  ('زلابيه', 'jalebi'),
  ('مشبك', 'jalebi'),
  ('زلابيا', 'jalebi'),
  ('ladoo', 'ladoo'),
  ('لادو', 'ladoo'),
  ('laddu', 'ladoo'),
  ('laddoo', 'ladoo'),
  ('besan ladoo', 'ladoo'),
  ('لدو', 'ladoo'),
  ('barfi milk sweet', 'barfi'),
  ('برفي', 'barfi'),
  ('burfi', 'barfi'),
  ('peda', 'barfi'),
  ('حلوي الحليب', 'barfi'),
  ('semolina halwa', 'sooji_halwa'),
  ('حلوي السميد', 'sooji_halwa'),
  ('sooji halwa', 'sooji_halwa'),
  ('suji halwa', 'sooji_halwa'),
  ('sheera', 'sooji_halwa'),
  ('semolina pudding', 'sooji_halwa'),
  ('حلاوه السميد', 'sooji_halwa'),
  ('سوجي حلوي', 'sooji_halwa'),
  ('rasmalai', 'rasmalai'),
  ('راسمالاي', 'rasmalai'),
  ('ras malai', 'rasmalai'),
  ('rasmalay', 'rasmalai'),
  ('رس ملاي', 'rasmalai'),
  ('falooda', 'falooda'),
  ('فالوده', 'falooda'),
  ('faluda', 'falooda'),
  ('فلوده', 'falooda'),
  ('chicken adobo', 'adobo'),
  ('ادوبو دجاج', 'adobo'),
  ('adobo', 'adobo'),
  ('adobong manok', 'adobo'),
  ('ادوبو', 'adobo'),
  ('pancit fried noodles', 'pancit'),
  ('بانسيت نودلز مقليه', 'pancit'),
  ('pancit canton', 'pancit'),
  ('pansit', 'pancit'),
  ('bihon', 'pancit'),
  ('بانسيت', 'pancit'),
  ('lumpia spring roll', 'lumpia'),
  ('لومبيا', 'lumpia'),
  ('lumpiang shanghai', 'lumpia'),
  ('filipino spring roll', 'lumpia'),
  ('لمبيا', 'lumpia'),
  ('sinigang tamarind soup', 'sinigang'),
  ('سينيغانغ شوربه التمر الهندي', 'sinigang'),
  ('sinigang na hipon', 'sinigang'),
  ('sinigang na isda', 'sinigang'),
  ('سينيجانج', 'sinigang'),
  ('tinola chicken ginger soup', 'tinola'),
  ('تينولا شوربه دجاج بالزنجبيل', 'tinola'),
  ('tinolang manok', 'tinola'),
  ('تينولا', 'tinola'),
  ('kare kare peanut stew', 'kare_kare'),
  ('كاري كاري يخنه الفول السوداني', 'kare_kare'),
  ('kare kare', 'kare_kare'),
  ('كاري كاري', 'kare_kare'),
  ('beef tapa with rice and egg', 'tapsilog'),
  ('لحم تابا مع الرز والبيض', 'tapsilog'),
  ('tapsilog', 'tapsilog'),
  ('tapa', 'tapsilog'),
  ('beef tapa', 'tapsilog'),
  ('silog', 'tapsilog'),
  ('تابسيلوج', 'tapsilog'),
  ('garlic fried rice', 'garlic_rice'),
  ('رز بالثوم', 'garlic_rice'),
  ('sinangag', 'garlic_rice'),
  ('garlic rice', 'garlic_rice'),
  ('رز ثوم', 'garlic_rice'),
  ('pandesal', 'pandesal'),
  ('بانديسال', 'pandesal'),
  ('pan de sal', 'pandesal'),
  ('بانديسال فلبيني', 'pandesal'),
  ('halo halo', 'halo_halo'),
  ('هالو هالو', 'halo_halo'),
  ('haluhalo', 'halo_halo'),
  ('هالوهالو', 'halo_halo'),
  ('leche flan', 'leche_flan'),
  ('ليتشي فلان', 'leche_flan'),
  ('flan', 'leche_flan'),
  ('ليتشي فلان فلبيني', 'leche_flan'),
  ('turon banana roll', 'turon'),
  ('تورون لفايف الموز', 'turon'),
  ('banana lumpia', 'turon'),
  ('تورون', 'turon'),
  ('cheese pizza margherita', 'pizza_margherita'),
  ('بيتزا بالجبن مارغريتا', 'pizza_margherita'),
  ('pizza', 'pizza_margherita'),
  ('margherita', 'pizza_margherita'),
  ('cheese pizza', 'pizza_margherita'),
  ('margarita pizza', 'pizza_margherita'),
  ('بيتزا', 'pizza_margherita'),
  ('بيتزا مارغريتا', 'pizza_margherita'),
  ('بيتزا جبن', 'pizza_margherita'),
  ('بيتزا مارجريتا', 'pizza_margherita'),
  ('pepperoni pizza', 'pizza_pepperoni'),
  ('بيتزا بيبروني', 'pizza_pepperoni'),
  ('beef pepperoni pizza', 'pizza_pepperoni'),
  ('ببروني', 'pizza_pepperoni'),
  ('بيتزا ببروني', 'pizza_pepperoni'),
  ('بيبروني', 'pizza_pepperoni'),
  ('pizza with meat and vegetables', 'pizza_loaded'),
  ('بيتزا باللحم والخضار', 'pizza_loaded'),
  ('supreme pizza', 'pizza_loaded'),
  ('super supreme', 'pizza_loaded'),
  ('veggie pizza', 'pizza_loaded'),
  ('vegetable pizza', 'pizza_loaded'),
  ('chicken pizza', 'pizza_loaded'),
  ('bbq chicken pizza', 'pizza_loaded'),
  ('بيتزا خضار', 'pizza_loaded'),
  ('بيتزا دجاج', 'pizza_loaded'),
  ('بيتزا لحم', 'pizza_loaded'),
  ('بيتزا سوبريم', 'pizza_loaded'),
  ('mini pizza', 'pizza_mini'),
  ('ميني بيتزا', 'pizza_mini'),
  ('mini pizzas', 'pizza_mini'),
  ('pizza bites', 'pizza_mini'),
  ('بيتزا ميني', 'pizza_mini'),
  ('beef burger', 'burger_beef'),
  ('برغر لحم', 'burger_beef'),
  ('burger', 'burger_beef'),
  ('hamburger', 'burger_beef'),
  ('plain burger', 'burger_beef'),
  ('برغر', 'burger_beef'),
  ('برجر', 'burger_beef'),
  ('همبرغر', 'burger_beef'),
  ('همبرجر', 'burger_beef'),
  ('برجر لحم', 'burger_beef'),
  ('cheeseburger', 'burger_cheese'),
  ('برغر بالجبن', 'burger_cheese'),
  ('cheese burger', 'burger_cheese'),
  ('beef cheeseburger', 'burger_cheese'),
  ('تشيز برغر', 'burger_cheese'),
  ('تشيز برجر', 'burger_cheese'),
  ('برجر جبن', 'burger_cheese'),
  ('برغر جبن', 'burger_cheese'),
  ('double cheeseburger', 'burger_double'),
  ('برغر دبل بالجبن', 'burger_double'),
  ('double burger', 'burger_double'),
  ('big mac', 'burger_double'),
  ('double cheese burger', 'burger_double'),
  ('دبل برغر', 'burger_double'),
  ('دبل تشيز برغر', 'burger_double'),
  ('دبل برجر', 'burger_double'),
  ('بيج ماك', 'burger_double'),
  ('quarter pounder', 'burger_double'),
  ('crispy chicken burger', 'burger_chicken'),
  ('برغر دجاج مقرمش', 'burger_chicken'),
  ('chicken burger', 'burger_chicken'),
  ('fried chicken sandwich', 'burger_chicken'),
  ('zinger', 'burger_chicken'),
  ('mcchicken', 'burger_chicken'),
  ('crispy chicken sandwich', 'burger_chicken'),
  ('برغر دجاج', 'burger_chicken'),
  ('برجر دجاج', 'burger_chicken'),
  ('زنجر', 'burger_chicken'),
  ('ساندويتش دجاج مقلي', 'burger_chicken'),
  ('grilled chicken burger', 'burger_chicken_grilled'),
  ('برغر دجاج مشوي', 'burger_chicken_grilled'),
  ('grilled chicken sandwich', 'burger_chicken_grilled'),
  ('برجر دجاج مشوي', 'burger_chicken_grilled'),
  ('ساندويتش دجاج مشوي', 'burger_chicken_grilled'),
  ('fish burger', 'burger_fish'),
  ('برغر سمك', 'burger_fish'),
  ('fish sandwich', 'burger_fish'),
  ('filet o fish', 'burger_fish'),
  ('fish fillet sandwich', 'burger_fish'),
  ('برجر سمك', 'burger_fish'),
  ('ساندويتش سمك', 'burger_fish'),
  ('فيليه او فيش', 'burger_fish'),
  ('hot dog in a bun', 'hot_dog'),
  ('هوت دوغ بالخبز', 'hot_dog'),
  ('hotdog', 'hot_dog'),
  ('hot dogs', 'hot_dog'),
  ('sausage roll sandwich', 'hot_dog'),
  ('هوت دوغ', 'hot_dog'),
  ('هوت دوج', 'hot_dog'),
  ('ساندويتش نقانق', 'hot_dog'),
  ('french fries', 'fries'),
  ('بطاطس مقليه', 'fries'),
  ('fries', 'fries'),
  ('chips and fries', 'fries'),
  ('potato fries', 'fries'),
  ('french fry', 'fries'),
  ('wedges', 'fries'),
  ('potato wedges', 'fries'),
  ('بطاطا مقليه', 'fries'),
  ('فنغر', 'fries'),
  ('بطاطس فرايز', 'fries'),
  ('بطاط', 'fries'),
  ('onion rings', 'onion_rings'),
  ('حلقات البصل', 'onion_rings'),
  ('onion ring', 'onion_rings'),
  ('حلقات بصل', 'onion_rings'),
  ('mozzarella sticks', 'mozzarella_sticks'),
  ('اصابع موزاريلا', 'mozzarella_sticks'),
  ('cheese sticks', 'mozzarella_sticks'),
  ('fried mozzarella', 'mozzarella_sticks'),
  ('fried cheese', 'mozzarella_sticks'),
  ('اصابع الجبن', 'mozzarella_sticks'),
  ('اصابع الجبن المقليه', 'mozzarella_sticks'),
  ('جبن مقلي', 'mozzarella_sticks'),
  ('موزاريلا مقليه', 'mozzarella_sticks'),
  ('hash brown', 'hash_brown'),
  ('هاش براون', 'hash_brown'),
  ('hash browns', 'hash_brown'),
  ('هاش براون بطاطس', 'hash_brown'),
  ('loaded fries cheese and sauce', 'loaded_fries'),
  ('بطاطس بالجبن والصوص', 'loaded_fries'),
  ('cheese fries', 'loaded_fries'),
  ('dynamite fries', 'loaded_fries'),
  ('بطاطس بالجبن', 'loaded_fries'),
  ('لودد فرايز', 'loaded_fries'),
  ('بطاطس دايناميت', 'loaded_fries'),
  ('popcorn chicken', 'chicken_popcorn'),
  ('بوب كورن دجاج', 'chicken_popcorn'),
  ('chicken popcorn', 'chicken_popcorn'),
  ('chicken bites', 'chicken_popcorn'),
  ('بوبكورن دجاج', 'chicken_popcorn'),
  ('دجاج بوب كورن', 'chicken_popcorn'),
  ('chicken 65', 'chicken_popcorn'),
  ('club sandwich', 'club_sandwich'),
  ('كلوب ساندويتش', 'club_sandwich'),
  ('club', 'club_sandwich'),
  ('turkey club', 'club_sandwich'),
  ('ساندويش كلوب', 'club_sandwich'),
  ('كلوب ساندويش', 'club_sandwich'),
  ('sub with chicken and vegetables', 'sub_chicken'),
  ('ساندويتش صب بالدجاج والخضار', 'sub_chicken'),
  ('sub', 'sub_chicken'),
  ('subway', 'sub_chicken'),
  ('chicken sub', 'sub_chicken'),
  ('footlong', 'sub_chicken'),
  ('turkey sub', 'sub_chicken'),
  ('صب واي', 'sub_chicken'),
  ('صب دجاج', 'sub_chicken'),
  ('ساندويتش صب', 'sub_chicken'),
  ('sub with meat and cheese', 'sub_meat'),
  ('ساندويتش صب باللحم والجبن', 'sub_meat'),
  ('steak sub', 'sub_meat'),
  ('philly cheese steak', 'sub_meat'),
  ('steak sandwich', 'sub_meat'),
  ('beef sub', 'sub_meat'),
  ('فيلي ستيك', 'sub_meat'),
  ('ساندويتش ستيك', 'sub_meat'),
  ('صب لحم', 'sub_meat'),
  ('chicken sandwich', 'sandwich_chicken'),
  ('ساندويتش دجاج', 'sandwich_chicken'),
  ('chicken mayo sandwich', 'sandwich_chicken'),
  ('chicken wrap', 'sandwich_chicken'),
  ('grilled chicken wrap', 'sandwich_chicken'),
  ('chicken roll', 'sandwich_chicken'),
  ('راب دجاج', 'sandwich_chicken'),
  ('ساندويش دجاج', 'sandwich_chicken'),
  ('سندويش دجاج', 'sandwich_chicken'),
  ('رول دجاج', 'sandwich_chicken'),
  ('دجاج بالمايونيز', 'sandwich_chicken'),
  ('tuna sandwich', 'sandwich_tuna'),
  ('ساندويتش تونه', 'sandwich_tuna'),
  ('tuna roll', 'sandwich_tuna'),
  ('tuna wrap', 'sandwich_tuna'),
  ('ساندويش تونه', 'sandwich_tuna'),
  ('سندويش تونه', 'sandwich_tuna'),
  ('ساندويتش تونا', 'sandwich_tuna'),
  ('egg sandwich', 'sandwich_egg'),
  ('ساندويتش بيض', 'sandwich_egg'),
  ('egg mayo sandwich', 'sandwich_egg'),
  ('egg roll sandwich', 'sandwich_egg'),
  ('بيض بالخبز', 'sandwich_egg'),
  ('ساندويش بيض', 'sandwich_egg'),
  ('سندويش بيض', 'sandwich_egg'),
  ('liver sandwich', 'sandwich_liver'),
  ('ساندويتش كبده', 'sandwich_liver'),
  ('kebda sandwich', 'sandwich_liver'),
  ('liver wrap', 'sandwich_liver'),
  ('ساندويش كبده', 'sandwich_liver'),
  ('سندويش كبده', 'sandwich_liver'),
  ('كبده اسكندراني', 'sandwich_liver'),
  ('cheese sandwich', 'sandwich_cheese'),
  ('ساندويتش جبن', 'sandwich_cheese'),
  ('cheese toast', 'sandwich_cheese'),
  ('ساندويش جبن', 'sandwich_cheese'),
  ('سندويش جبن', 'sandwich_cheese'),
  ('توست جبن', 'sandwich_cheese'),
  ('توست بالجبن', 'sandwich_cheese'),
  ('grilled cheese sandwich', 'sandwich_cheese_grilled'),
  ('ساندويتش جبن محمص', 'sandwich_cheese_grilled'),
  ('grilled cheese', 'sandwich_cheese_grilled'),
  ('toasted cheese sandwich', 'sandwich_cheese_grilled'),
  ('cheese toastie', 'sandwich_cheese_grilled'),
  ('panini', 'sandwich_cheese_grilled'),
  ('جبن محمص', 'sandwich_cheese_grilled'),
  ('بانيني', 'sandwich_cheese_grilled'),
  ('halloumi sandwich', 'sandwich_halloumi'),
  ('ساندويتش حلوم', 'sandwich_halloumi'),
  ('grilled halloumi sandwich', 'sandwich_halloumi'),
  ('halloumi wrap', 'sandwich_halloumi'),
  ('ساندويش حلوم', 'sandwich_halloumi'),
  ('سندويش حلوم', 'sandwich_halloumi'),
  ('حلوم بالخبز', 'sandwich_halloumi'),
  ('labneh sandwich', 'sandwich_labneh'),
  ('ساندويتش لبنه', 'sandwich_labneh'),
  ('labneh wrap', 'sandwich_labneh'),
  ('labneh with bread', 'sandwich_labneh'),
  ('ساندويش لبنه', 'sandwich_labneh'),
  ('سندويش لبنه', 'sandwich_labneh'),
  ('لبنه بالخبز', 'sandwich_labneh'),
  ('peanut butter sandwich', 'sandwich_pb'),
  ('ساندويتش زبده الفول السوداني', 'sandwich_pb'),
  ('pb sandwich', 'sandwich_pb'),
  ('peanut butter toast', 'sandwich_pb'),
  ('pbj', 'sandwich_pb'),
  ('ساندويش زبده الفستق', 'sandwich_pb'),
  ('توست زبده الفول السوداني', 'sandwich_pb'),
  ('peanut butter and jam sandwich', 'sandwich_pb'),
  ('peanut butter and jelly sandwich', 'sandwich_pb'),
  ('chapati roll chicken', 'chapati_roll'),
  ('رول جباتي بالدجاج', 'chapati_roll'),
  ('chapati wrap', 'chapati_roll'),
  ('paratha roll', 'chapati_roll'),
  ('kathi roll', 'chapati_roll'),
  ('frankie', 'chapati_roll'),
  ('chicken paratha roll', 'chapati_roll'),
  ('رول براتا', 'chapati_roll'),
  ('جباتي دجاج', 'chapati_roll'),
  ('رول شباتي', 'chapati_roll'),
  ('براتا دجاج', 'chapati_roll'),
  ('paratha with cheese and crisps', 'chips_oman_roll'),
  ('براتا بالجبن والشيبس', 'chips_oman_roll'),
  ('chips oman paratha', 'chips_oman_roll'),
  ('جباتي شيبس عمان', 'chips_oman_roll'),
  ('شيبس عمان براتا', 'chips_oman_roll'),
  ('براتا شيبس', 'chips_oman_roll'),
  ('turkey and cheese croissant', 'croissant_sandwich'),
  ('كرواسون بالديك الرومي والجبن', 'croissant_sandwich'),
  ('croissant sandwich', 'croissant_sandwich'),
  ('breakfast sandwich', 'croissant_sandwich'),
  ('كرواسون حبش', 'croissant_sandwich'),
  ('كرواسون تيركي', 'croissant_sandwich'),
  ('avocado toast', 'avocado_toast'),
  ('توست افوكادو', 'avocado_toast'),
  ('avocado on toast', 'avocado_toast'),
  ('توست بالافوكادو', 'avocado_toast'),
  ('افوكادو توست', 'avocado_toast'),
  ('taco beef', 'taco'),
  ('تاكو لحم', 'taco'),
  ('tacos', 'taco'),
  ('beef taco', 'taco'),
  ('chicken taco', 'taco'),
  ('تاكو', 'taco'),
  ('تاكو دجاج', 'taco'),
  ('burrito', 'burrito'),
  ('بوريتو', 'burrito'),
  ('beef burrito', 'burrito'),
  ('chicken burrito', 'burrito'),
  ('burritos', 'burrito'),
  ('بوريتو لحم', 'burrito'),
  ('بوريتو دجاج', 'burrito'),
  ('chicken quesadilla', 'quesadilla'),
  ('كاساديا دجاج', 'quesadilla'),
  ('quesadilla', 'quesadilla'),
  ('cheese quesadilla', 'quesadilla'),
  ('كاساديا', 'quesadilla'),
  ('كيساديا', 'quesadilla'),
  ('nachos with cheese', 'nachos'),
  ('ناتشوز بالجبن', 'nachos'),
  ('nachos', 'nachos'),
  ('nacho', 'nachos'),
  ('ناتشوز', 'nachos'),
  ('ناشوز', 'nachos'),
  ('arabic breakfast plate', 'arabic_breakfast'),
  ('صحن فطور عربي', 'arabic_breakfast'),
  ('breakfast plate', 'arabic_breakfast'),
  ('mixed breakfast', 'arabic_breakfast'),
  ('english breakfast', 'arabic_breakfast'),
  ('فطور عربي', 'arabic_breakfast'),
  ('صينيه فطور', 'arabic_breakfast'),
  ('ريوق', 'arabic_breakfast'),
  ('pasta with tomato sauce', 'pasta_tomato'),
  ('معكرونه بصلصه الطماطم', 'pasta_tomato'),
  ('arrabiata', 'pasta_tomato'),
  ('napolitana', 'pasta_tomato'),
  ('marinara pasta', 'pasta_tomato'),
  ('pasta arrabiata', 'pasta_tomato'),
  ('tomato pasta', 'pasta_tomato'),
  ('باستا صلصه حمراء', 'pasta_tomato'),
  ('معكرونه حمراء', 'pasta_tomato'),
  ('باستا ارابياتا', 'pasta_tomato'),
  ('باستا بصلصه الطماطم', 'pasta_tomato'),
  ('pasta alfredo cream sauce', 'pasta_alfredo'),
  ('باستا الفريدو بالكريمه', 'pasta_alfredo'),
  ('alfredo', 'pasta_alfredo'),
  ('fettuccine alfredo', 'pasta_alfredo'),
  ('white sauce pasta', 'pasta_alfredo'),
  ('creamy pasta', 'pasta_alfredo'),
  ('fettuccini', 'pasta_alfredo'),
  ('chicken alfredo', 'pasta_alfredo'),
  ('باستا بالكريمه', 'pasta_alfredo'),
  ('معكرونه بيضاء', 'pasta_alfredo'),
  ('باستا وايت صوص', 'pasta_alfredo'),
  ('فيتوتشيني', 'pasta_alfredo'),
  ('فوتوتشيني', 'pasta_alfredo'),
  ('الفريدو', 'pasta_alfredo'),
  ('pasta with pink sauce', 'pasta_pink'),
  ('باستا بالصلصه الورديه', 'pasta_pink'),
  ('pink pasta', 'pasta_pink'),
  ('rose pasta', 'pasta_pink'),
  ('pink sauce pasta', 'pasta_pink'),
  ('باستا بنك صوص', 'pasta_pink'),
  ('باستا ورديه', 'pasta_pink'),
  ('spaghetti bolognese', 'pasta_bolognese'),
  ('سباغيتي بولونيز', 'pasta_bolognese'),
  ('bolognese', 'pasta_bolognese'),
  ('spaghetti with meat sauce', 'pasta_bolognese'),
  ('pasta with meat', 'pasta_bolognese'),
  ('pasta with mince', 'pasta_bolognese'),
  ('مكرونه باللحم', 'pasta_bolognese'),
  ('معكرونه باللحم المفروم', 'pasta_bolognese'),
  ('باستا بولونيز', 'pasta_bolognese'),
  ('سباغيتي باللحم', 'pasta_bolognese'),
  ('معكرونه لحم', 'pasta_bolognese'),
  ('macaroni bechamel', 'bechamel_pasta'),
  ('مكرونه بشاميل', 'bechamel_pasta'),
  ('macarona bechamel', 'bechamel_pasta'),
  ('baked pasta', 'bechamel_pasta'),
  ('pastitsio', 'bechamel_pasta'),
  ('باشاميل', 'bechamel_pasta'),
  ('معكرونه بالبشاميل', 'bechamel_pasta'),
  ('مكرونه بالبشاميل', 'bechamel_pasta'),
  ('lasagne', 'lasagna'),
  ('لازانيا', 'lasagna'),
  ('lasagna', 'lasagna'),
  ('beef lasagna', 'lasagna'),
  ('لازانيه', 'lasagna'),
  ('mac and cheese', 'mac_cheese'),
  ('ماك اند تشيز', 'mac_cheese'),
  ('macaroni and cheese', 'mac_cheese'),
  ('macaroni cheese', 'mac_cheese'),
  ('معكرونه بالجبن', 'mac_cheese'),
  ('مكرونه بالجبن', 'mac_cheese'),
  ('mac cheese', 'mac_cheese'),
  ('mushroom risotto', 'risotto'),
  ('ريزوتو بالفطر', 'risotto'),
  ('risotto', 'risotto'),
  ('ريزوتو', 'risotto'),
  ('ريزوتو مشروم', 'risotto'),
  ('potato gratin', 'potato_gratin'),
  ('بطاطس بالكريمه والجبن', 'potato_gratin'),
  ('gratin', 'potato_gratin'),
  ('scalloped potatoes', 'potato_gratin'),
  ('dauphinoise', 'potato_gratin'),
  ('بطاطس غراتان', 'potato_gratin'),
  ('صينيه بطاطس بالكريمه', 'potato_gratin'),
  ('chicken in mushroom cream sauce', 'chicken_mushroom'),
  ('دجاج بصلصه الفطر والكريمه', 'chicken_mushroom'),
  ('mushroom chicken', 'chicken_mushroom'),
  ('creamy chicken', 'chicken_mushroom'),
  ('chicken stroganoff', 'chicken_mushroom'),
  ('stroganoff', 'chicken_mushroom'),
  ('ستروغانوف دجاج', 'chicken_mushroom'),
  ('دجاج بالكريمه', 'chicken_mushroom'),
  ('دجاج بالمشروم', 'chicken_mushroom'),
  ('استروغانوف', 'chicken_mushroom'),
  ('chicken escalope breaded', 'escalope'),
  ('اسكالوب دجاج', 'escalope'),
  ('schnitzel', 'escalope'),
  ('chicken schnitzel', 'escalope'),
  ('chicken escalope', 'escalope'),
  ('milanese', 'escalope'),
  ('اسكالوب', 'escalope'),
  ('دجاج بانيه', 'escalope'),
  ('بانيه', 'escalope'),
  ('شنيتزل', 'escalope'),
  ('اسكلوب', 'escalope'),
  ('chicken cordon bleu', 'cordon_bleu'),
  ('كوردون بلو دجاج', 'cordon_bleu'),
  ('cordon bleu', 'cordon_bleu'),
  ('كوردن بلو', 'cordon_bleu'),
  ('دجاج محشي جبن', 'cordon_bleu'),
  ('fried rice egg and vegetables', 'fried_rice'),
  ('رز مقلي بالبيض والخضار', 'fried_rice'),
  ('egg fried rice', 'fried_rice'),
  ('chinese rice', 'fried_rice'),
  ('vegetable fried rice', 'fried_rice'),
  ('nasi goreng', 'fried_rice'),
  ('chicken fried rice', 'fried_rice'),
  ('رز صيني', 'fried_rice'),
  ('رز مقلي', 'fried_rice'),
  ('رز مقلي بالخضار', 'fried_rice'),
  ('ناسي جورنج', 'fried_rice'),
  ('stir fried noodles', 'stir_noodles'),
  ('نودلز مقليه', 'stir_noodles'),
  ('chow mein', 'stir_noodles'),
  ('lo mein', 'stir_noodles'),
  ('fried noodles', 'stir_noodles'),
  ('hakka noodles', 'stir_noodles'),
  ('mee goreng', 'stir_noodles'),
  ('نودلز صيني', 'stir_noodles'),
  ('شاو مين', 'stir_noodles'),
  ('نودلز دجاج', 'stir_noodles'),
  ('نودلز بالخضار', 'stir_noodles'),
  ('pad thai', 'pad_thai'),
  ('باد تاي', 'pad_thai'),
  ('phad thai', 'pad_thai'),
  ('باد ثاي', 'pad_thai'),
  ('نودلز تايلندي', 'pad_thai'),
  ('kung pao chicken', 'kung_pao'),
  ('دجاج كونغ باو', 'kung_pao'),
  ('kung pow chicken', 'kung_pao'),
  ('chilli chicken', 'kung_pao'),
  ('chicken with cashews', 'kung_pao'),
  ('cashew chicken', 'kung_pao'),
  ('دجاج بالكاجو', 'kung_pao'),
  ('دجاج كونج باو', 'kung_pao'),
  ('دجاج صيني', 'kung_pao'),
  ('sweet and sour chicken', 'sweet_sour_chicken'),
  ('دجاج بالصلصه الحلوه والحامضه', 'sweet_sour_chicken'),
  ('sweet sour chicken', 'sweet_sour_chicken'),
  ('orange chicken', 'sweet_sour_chicken'),
  ('دجاج حلو وحامض', 'sweet_sour_chicken'),
  ('دجاج حامض حلو', 'sweet_sour_chicken'),
  ('دجاج بالبرتقال', 'sweet_sour_chicken'),
  ('beef with vegetables stir fry', 'beef_broccoli'),
  ('لحم مقلي بالخضار', 'beef_broccoli'),
  ('beef and broccoli', 'beef_broccoli'),
  ('beef stir fry', 'beef_broccoli'),
  ('stir fry', 'beef_broccoli'),
  ('chicken stir fry', 'beef_broccoli'),
  ('لحم بالبروكلي', 'beef_broccoli'),
  ('لحم صيني', 'beef_broccoli'),
  ('دجاج بالخضار', 'beef_broccoli'),
  ('teriyaki chicken', 'teriyaki_chicken'),
  ('دجاج ترياكي', 'teriyaki_chicken'),
  ('teriyaki', 'teriyaki_chicken'),
  ('chicken teriyaki', 'teriyaki_chicken'),
  ('ترياكي', 'teriyaki_chicken'),
  ('دجاج تيرياكي', 'teriyaki_chicken'),
  ('chicken satay with peanut sauce', 'satay'),
  ('ساتيه دجاج بصلصه الفول السوداني', 'satay'),
  ('satay', 'satay'),
  ('sate', 'satay'),
  ('chicken satay', 'satay'),
  ('ساتيه', 'satay'),
  ('ساتاي', 'satay'),
  ('thai green or red curry chicken', 'thai_curry'),
  ('كاري تايلندي بالدجاج', 'thai_curry'),
  ('green curry', 'thai_curry'),
  ('red curry', 'thai_curry'),
  ('thai curry', 'thai_curry'),
  ('كاري اخضر', 'thai_curry'),
  ('كاري احمر', 'thai_curry'),
  ('كاري تايلندي', 'thai_curry'),
  ('vegetable spring roll', 'spring_roll'),
  ('سبرنغ رول خضار', 'spring_roll'),
  ('spring rolls', 'spring_roll'),
  ('veg spring roll', 'spring_roll'),
  ('egg roll', 'spring_roll'),
  ('سبرنج رول', 'spring_roll'),
  ('سبرنغ رول', 'spring_roll'),
  ('لفايف الخضار', 'spring_roll'),
  ('dumplings steamed', 'dumplings'),
  ('دمبلنغ بالبخار', 'dumplings'),
  ('dumpling', 'dumplings'),
  ('momo', 'dumplings'),
  ('momos', 'dumplings'),
  ('dim sum', 'dumplings'),
  ('gyoza', 'dumplings'),
  ('potstickers', 'dumplings'),
  ('دمبلنق', 'dumplings'),
  ('موموز', 'dumplings'),
  ('ديم سم', 'dumplings'),
  ('جيوزا', 'dumplings'),
  ('sushi roll', 'sushi'),
  ('سوشي رول', 'sushi'),
  ('sushi', 'sushi'),
  ('maki', 'sushi'),
  ('california roll', 'sushi'),
  ('salmon roll', 'sushi'),
  ('سوشي', 'sushi'),
  ('ماكي', 'sushi'),
  ('كاليفورنيا رول', 'sushi'),
  ('salmon sashimi', 'sashimi'),
  ('ساشيمي سلمون', 'sashimi'),
  ('sashimi', 'sashimi'),
  ('raw salmon', 'sashimi'),
  ('ساشيمي', 'sashimi'),
  ('سلمون ني', 'sashimi'),
  ('salmon poke bowl', 'poke_bowl'),
  ('بوكي بول سلمون', 'poke_bowl'),
  ('poke', 'poke_bowl'),
  ('poke bowl', 'poke_bowl'),
  ('بوكي', 'poke_bowl'),
  ('بوكي بول', 'poke_bowl'),
  ('ramen bowl', 'ramen'),
  ('رامن', 'ramen'),
  ('ramen', 'ramen'),
  ('japanese noodles', 'ramen'),
  ('noodle soup', 'ramen'),
  ('pho', 'ramen'),
  ('رامين', 'ramen'),
  ('شوربه نودلز', 'ramen'),
  ('فو', 'ramen'),
  ('chicken rice bowl', 'rice_bowl_chicken'),
  ('بول رز بالدجاج والخضار', 'rice_bowl_chicken'),
  ('rice bowl', 'rice_bowl_chicken'),
  ('chicken bowl', 'rice_bowl_chicken'),
  ('meal prep', 'rice_bowl_chicken'),
  ('رز بول', 'rice_bowl_chicken'),
  ('بول دجاج', 'rice_bowl_chicken'),
  ('salad bowl with quinoa and chicken', 'quinoa_bowl'),
  ('سلطه كينوا بالدجاج', 'quinoa_bowl'),
  ('quinoa salad', 'quinoa_bowl'),
  ('healthy bowl', 'quinoa_bowl'),
  ('salad bowl', 'quinoa_bowl'),
  ('buddha bowl', 'quinoa_bowl'),
  ('سلطه كينوا', 'quinoa_bowl'),
  ('بول صحي', 'quinoa_bowl'),
  ('سلطه دجاج', 'quinoa_bowl'),
  ('grilled chicken salad no dressing', 'chicken_salad'),
  ('سلطه دجاج مشوي بدون صوص', 'chicken_salad'),
  ('chicken salad', 'chicken_salad'),
  ('salad with chicken', 'chicken_salad'),
  ('سلطه بالدجاج', 'chicken_salad'),
  ('chilli con carne', 'chili_con_carne'),
  ('تشيلي كون كارني', 'chili_con_carne'),
  ('chili', 'chili_con_carne'),
  ('chilli', 'chili_con_carne'),
  ('chili beans', 'chili_con_carne'),
  ('تشيلي', 'chili_con_carne'),
  ('شيلي كون كارني', 'chili_con_carne'),
  ('فاصوليا باللحم المفروم', 'chili_con_carne'),
  ('shepherds pie mince and potato', 'shepherds_pie'),
  ('صينيه بطاطس باللحم المفروم', 'shepherds_pie'),
  ('cottage pie', 'shepherds_pie'),
  ('shepherds pie', 'shepherds_pie'),
  ('صينيه بطاطس', 'shepherds_pie'),
  ('بطاطس باللحم المفروم', 'shepherds_pie'),
  ('قالب بطاطس باللحم', 'shepherds_pie'),
  ('roast potatoes in oil', 'roast_potatoes'),
  ('بطاطس محمره بالزيت', 'roast_potatoes'),
  ('sauteed potatoes', 'roast_potatoes'),
  ('potatoes in oil', 'roast_potatoes'),
  ('batata harra', 'roast_potatoes'),
  ('بطاطس حاره', 'roast_potatoes'),
  ('بطاطا حاره', 'roast_potatoes'),
  ('بطاطس محمره', 'roast_potatoes'),
  ('lentil soup', 'soup_lentil'),
  ('شوربه عدس', 'soup_lentil'),
  ('lentils soup', 'soup_lentil'),
  ('adas soup', 'soup_lentil'),
  ('lentil shorba', 'soup_lentil'),
  ('شوربه العدس', 'soup_lentil'),
  ('شربه عدس', 'soup_lentil'),
  ('حساء العدس', 'soup_lentil'),
  ('chicken noodle soup', 'soup_chicken_noodle'),
  ('شوربه دجاج بالشعيريه', 'soup_chicken_noodle'),
  ('chicken soup', 'soup_chicken_noodle'),
  ('soup', 'soup_chicken_noodle'),
  ('noodles soup', 'soup_chicken_noodle'),
  ('شوربه دجاج', 'soup_chicken_noodle'),
  ('شوربه شعيريه', 'soup_chicken_noodle'),
  ('شوربه', 'soup_chicken_noodle'),
  ('شربه دجاج', 'soup_chicken_noodle'),
  ('cream of mushroom soup', 'soup_mushroom'),
  ('شوربه فطر بالكريمه', 'soup_mushroom'),
  ('mushroom soup', 'soup_mushroom'),
  ('شوربه فطر', 'soup_mushroom'),
  ('شوربه مشروم', 'soup_mushroom'),
  ('شوربه الفطر', 'soup_mushroom'),
  ('cream of chicken soup', 'soup_cream_chicken'),
  ('شوربه دجاج بالكريمه', 'soup_cream_chicken'),
  ('creamy chicken soup', 'soup_cream_chicken'),
  ('cream soup', 'soup_cream_chicken'),
  ('شوربه كريمه الدجاج', 'soup_cream_chicken'),
  ('شوربه كريمه', 'soup_cream_chicken'),
  ('tomato soup', 'soup_tomato'),
  ('شوربه طماطم', 'soup_tomato'),
  ('شوربه الطماطم', 'soup_tomato'),
  ('شوربه بندوره', 'soup_tomato'),
  ('vegetable soup', 'soup_vegetable'),
  ('شوربه خضار', 'soup_vegetable'),
  ('veg soup', 'soup_vegetable'),
  ('minestrone', 'soup_vegetable'),
  ('شوربه الخضار', 'soup_vegetable'),
  ('شربه خضار', 'soup_vegetable'),
  ('oat soup', 'soup_oat'),
  ('شوربه شوفان', 'soup_oat'),
  ('oats soup', 'soup_oat'),
  ('quaker soup', 'soup_oat'),
  ('شوربه الشوفان', 'soup_oat'),
  ('شوربه كويكر', 'soup_oat'),
  ('شوربه كواكر', 'soup_oat'),
  ('harira', 'soup_harira'),
  ('حريره', 'soup_harira'),
  ('harira soup', 'soup_harira'),
  ('moroccan soup', 'soup_harira'),
  ('شوربه حريره', 'soup_harira'),
  ('حريره مغربيه', 'soup_harira'),
  ('sweet corn and chicken soup', 'soup_corn_chicken'),
  ('شوربه ذره بالدجاج', 'soup_corn_chicken'),
  ('corn soup', 'soup_corn_chicken'),
  ('chicken corn soup', 'soup_corn_chicken'),
  ('sweet corn soup', 'soup_corn_chicken'),
  ('شوربه ذره', 'soup_corn_chicken'),
  ('شوربه الذره', 'soup_corn_chicken'),
  ('pumpkin soup', 'soup_pumpkin'),
  ('شوربه قرع', 'soup_pumpkin'),
  ('butternut soup', 'soup_pumpkin'),
  ('squash soup', 'soup_pumpkin'),
  ('شوربه اليقطين', 'soup_pumpkin'),
  ('شوربه يقطين', 'soup_pumpkin'),
  ('creamy seafood soup', 'soup_seafood'),
  ('شوربه بحريه بالكريمه', 'soup_seafood'),
  ('seafood soup', 'soup_seafood'),
  ('chowder', 'soup_seafood'),
  ('clam chowder', 'soup_seafood'),
  ('شوربه سمك', 'soup_seafood'),
  ('شوربه بحريه', 'soup_seafood'),
  ('شوربه روبيان', 'soup_seafood'),
  ('tom yum soup', 'soup_tomyum'),
  ('شوربه توم يام', 'soup_tomyum'),
  ('tom yam', 'soup_tomyum'),
  ('tom yum', 'soup_tomyum'),
  ('توم يام', 'soup_tomyum'),
  ('توم يوم', 'soup_tomyum'),
  ('chocolate cake', 'cake_chocolate'),
  ('كيك شوكولاته', 'cake_chocolate'),
  ('cake', 'cake_chocolate'),
  ('birthday cake', 'cake_chocolate'),
  ('chocolate fudge cake', 'cake_chocolate'),
  ('كيك', 'cake_chocolate'),
  ('كيكه', 'cake_chocolate'),
  ('كعكه شوكولاته', 'cake_chocolate'),
  ('كيكه شوكولاته', 'cake_chocolate'),
  ('جاتوه', 'cake_chocolate'),
  ('vanilla cake', 'cake_vanilla'),
  ('كيك فانيلا', 'cake_vanilla'),
  ('plain cake', 'cake_vanilla'),
  ('white cake', 'cake_vanilla'),
  ('كيكه فانيلا', 'cake_vanilla'),
  ('كيك ساده', 'cake_vanilla'),
  ('sponge cake', 'cake_sponge'),
  ('كيك اسفنجي', 'cake_sponge'),
  ('swiss roll', 'cake_sponge'),
  ('tea cake', 'cake_sponge'),
  ('سويس رول', 'cake_sponge'),
  ('butter cake', 'cake_pound'),
  ('كيك بالزبده', 'cake_pound'),
  ('pound cake', 'cake_pound'),
  ('loaf cake', 'cake_pound'),
  ('marble cake', 'cake_pound'),
  ('banana bread', 'cake_pound'),
  ('banana cake', 'cake_pound'),
  ('كيك موز', 'cake_pound'),
  ('كيك رخامي', 'cake_pound'),
  ('خبز الموز', 'cake_pound'),
  ('كيك الشاي', 'cake_pound'),
  ('carrot cake', 'cake_carrot'),
  ('كيك الجزر', 'cake_carrot'),
  ('كيك جزر', 'cake_carrot'),
  ('كيكه الجزر', 'cake_carrot'),
  ('honey cake', 'cake_honey'),
  ('كيك العسل', 'cake_honey'),
  ('medovik', 'cake_honey'),
  ('russian honey cake', 'cake_honey'),
  ('كيك عسل', 'cake_honey'),
  ('كيكه العسل', 'cake_honey'),
  ('milk cake tres leches', 'cake_milk'),
  ('كيك الحليب', 'cake_milk'),
  ('tres leches', 'cake_milk'),
  ('saffron milk cake', 'cake_milk'),
  ('كيك حليب', 'cake_milk'),
  ('كيكه الحليب', 'cake_milk'),
  ('تريليتشا', 'cake_milk'),
  ('milk cake', 'cake_milk'),
  ('cheesecake', 'cheesecake'),
  ('تشيز كيك', 'cheesecake'),
  ('cheese cake', 'cheesecake'),
  ('new york cheesecake', 'cheesecake'),
  ('san sebastian', 'cheesecake'),
  ('basque cheesecake', 'cheesecake'),
  ('تشيزكيك', 'cheesecake'),
  ('جيز كيك', 'cheesecake'),
  ('سان سيباستيان', 'cheesecake'),
  ('سان سبستيان', 'cheesecake'),
  ('tiramisu', 'tiramisu'),
  ('تيراميسو', 'tiramisu'),
  ('تراميسو', 'tiramisu'),
  ('muffin', 'muffin'),
  ('مافن', 'muffin'),
  ('blueberry muffin', 'muffin'),
  ('chocolate muffin', 'muffin'),
  ('muffins', 'muffin'),
  ('مافين', 'muffin'),
  ('كيك مافن', 'muffin'),
  ('cupcake with cream', 'cupcake'),
  ('كب كيك بالكريمه', 'cupcake'),
  ('cup cake', 'cupcake'),
  ('cupcakes', 'cupcake'),
  ('كب كيك', 'cupcake'),
  ('brownie', 'brownie'),
  ('براوني', 'brownie'),
  ('brownies', 'brownie'),
  ('chocolate brownie', 'brownie'),
  ('براونيز', 'brownie'),
  ('doughnut glazed', 'doughnut'),
  ('دونات', 'doughnut'),
  ('donut', 'doughnut'),
  ('donuts', 'doughnut'),
  ('doughnuts', 'doughnut'),
  ('glazed donut', 'doughnut'),
  ('دوناتس', 'doughnut'),
  ('دونت', 'doughnut'),
  ('cinnamon roll', 'cinnamon_roll'),
  ('رول القرفه', 'cinnamon_roll'),
  ('cinnabon', 'cinnamon_roll'),
  ('cinnamon bun', 'cinnamon_roll'),
  ('cinnamon rolls', 'cinnamon_roll'),
  ('لفايف القرفه', 'cinnamon_roll'),
  ('سينامون رول', 'cinnamon_roll'),
  ('سينابون', 'cinnamon_roll'),
  ('danish pastry', 'danish'),
  ('دانش', 'danish'),
  ('cheese danish', 'danish'),
  ('fruit danish', 'danish'),
  ('دانيش', 'danish'),
  ('معجنات حلوه', 'danish'),
  ('apple pie', 'apple_pie'),
  ('فطيره التفاح', 'apple_pie'),
  ('apple tart', 'apple_pie'),
  ('تارت تفاح', 'apple_pie'),
  ('فطيره تفاح', 'apple_pie'),
  ('باي التفاح', 'apple_pie'),
  ('fruit tart', 'fruit_tart'),
  ('تارت الفواكه', 'fruit_tart'),
  ('tart', 'fruit_tart'),
  ('strawberry tart', 'fruit_tart'),
  ('تارت', 'fruit_tart'),
  ('تارت فواكه', 'fruit_tart'),
  ('chocolate chip cookie', 'cookie'),
  ('كوكيز بقطع الشوكولاته', 'cookie'),
  ('cookie', 'cookie'),
  ('cookies', 'cookie'),
  ('choc chip cookie', 'cookie'),
  ('كوكيز', 'cookie'),
  ('كوكي', 'cookie'),
  ('كوكيز شوكولاته', 'cookie'),
  ('digestive biscuit', 'biscuit_digestive'),
  ('بسكويت دايجستف', 'biscuit_digestive'),
  ('digestive', 'biscuit_digestive'),
  ('digestives', 'biscuit_digestive'),
  ('biscuit', 'biscuit_digestive'),
  ('biscuits', 'biscuit_digestive'),
  ('marie biscuit', 'biscuit_digestive'),
  ('بسكويت', 'biscuit_digestive'),
  ('بسكوت', 'biscuit_digestive'),
  ('دايجستف', 'biscuit_digestive'),
  ('بسكويت شاي', 'biscuit_digestive'),
  ('chocolate sandwich biscuit', 'biscuit_sandwich'),
  ('بسكويت محشو بالكريمه', 'biscuit_sandwich'),
  ('oreo', 'biscuit_sandwich'),
  ('oreos', 'biscuit_sandwich'),
  ('cream biscuit', 'biscuit_sandwich'),
  ('اوريو', 'biscuit_sandwich'),
  ('بسكويت اوريو', 'biscuit_sandwich'),
  ('date filled biscuit', 'biscuit_date'),
  ('بسكويت محشو بالتمر', 'biscuit_date'),
  ('date biscuit', 'biscuit_date'),
  ('date bar', 'biscuit_date'),
  ('بسكويت تمر', 'biscuit_date'),
  ('بسكويت بالتمر', 'biscuit_date'),
  ('cream wafer', 'wafer'),
  ('ويفر', 'wafer'),
  ('wafers', 'wafer'),
  ('chocolate wafer', 'wafer'),
  ('kitkat', 'wafer'),
  ('ويفر شوكولاته', 'wafer'),
  ('كيت كات', 'wafer'),
  ('milk chocolate', 'chocolate_milk'),
  ('شوكولاته بالحليب', 'chocolate_milk'),
  ('chocolate', 'chocolate_milk'),
  ('chocolate bar', 'chocolate_milk'),
  ('galaxy', 'chocolate_milk'),
  ('dairy milk', 'chocolate_milk'),
  ('شوكولاته', 'chocolate_milk'),
  ('شكلاته', 'chocolate_milk'),
  ('كاكاو', 'chocolate_milk'),
  ('جالكسي', 'chocolate_milk'),
  ('dark chocolate', 'chocolate_dark'),
  ('شوكولاته داكنه', 'chocolate_dark'),
  ('dark chocolate bar', 'chocolate_dark'),
  ('شوكولاته غامقه', 'chocolate_dark'),
  ('شوكولاته سوداء', 'chocolate_dark'),
  ('دارك شوكليت', 'chocolate_dark'),
  ('pistachio kunafa chocolate', 'chocolate_pistachio'),
  ('شوكولاته بالفستق والكنافه', 'chocolate_pistachio'),
  ('dubai chocolate', 'chocolate_pistachio'),
  ('kunafa chocolate', 'chocolate_pistachio'),
  ('pistachio chocolate', 'chocolate_pistachio'),
  ('شوكولاته دبي', 'chocolate_pistachio'),
  ('شوكولاته الكنافه', 'chocolate_pistachio'),
  ('caramel and peanut chocolate bar', 'caramel_bar'),
  ('لوح شوكولاته بالكراميل والفول السوداني', 'caramel_bar'),
  ('snickers', 'caramel_bar'),
  ('mars', 'caramel_bar'),
  ('twix', 'caramel_bar'),
  ('candy bar', 'caramel_bar'),
  ('سنيكرز', 'caramel_bar'),
  ('مارس', 'caramel_bar'),
  ('تويكس', 'caramel_bar'),
  ('سنكرس', 'caramel_bar'),
  ('hard candy', 'candy'),
  ('حلوي صلبه', 'candy'),
  ('sweets', 'candy'),
  ('candy', 'candy'),
  ('lollipop', 'candy'),
  ('boiled sweets', 'candy'),
  ('مصاص', 'candy'),
  ('حلاو', 'candy'),
  ('ملبس', 'candy'),
  ('سكاكر', 'candy'),
  ('gummy sweets', 'gummies'),
  ('حلوي الجيلاتين', 'gummies'),
  ('gummy bears', 'gummies'),
  ('jelly beans', 'gummies'),
  ('haribo', 'gummies'),
  ('gummy', 'gummies'),
  ('جيلي بير', 'gummies'),
  ('حلاو جيلي', 'gummies'),
  ('هاريبو', 'gummies'),
  ('toffee and caramels', 'toffee'),
  ('توفي وكراميل', 'toffee'),
  ('caramel', 'toffee'),
  ('caramels', 'toffee'),
  ('toffees', 'toffee'),
  ('توفي', 'toffee'),
  ('تافي', 'toffee'),
  ('كراميل', 'toffee'),
  ('marshmallows', 'marshmallow'),
  ('مارشميلو', 'marshmallow'),
  ('marshmellow', 'marshmallow'),
  ('مارشملو', 'marshmallow'),
  ('potato crisps', 'crisps'),
  ('شيبس', 'crisps'),
  ('crisps', 'crisps'),
  ('chips', 'crisps'),
  ('potato chips', 'crisps'),
  ('lays', 'crisps'),
  ('pringles', 'crisps'),
  ('شبس', 'crisps'),
  ('بطاطس شيبس', 'crisps'),
  ('جبس', 'crisps'),
  ('ليز', 'crisps'),
  ('برينجلز', 'crisps'),
  ('شيبس عمان', 'crisps'),
  ('chips oman', 'crisps'),
  ('oman chips', 'crisps'),
  ('tortilla chips', 'tortilla_chips'),
  ('رقايق التورتيلا', 'tortilla_chips'),
  ('doritos', 'tortilla_chips'),
  ('corn chips', 'tortilla_chips'),
  ('دوريتوس', 'tortilla_chips'),
  ('رقايق الذره المقليه', 'tortilla_chips'),
  ('cheese puffs', 'cheese_puffs'),
  ('بفك بالجبن', 'cheese_puffs'),
  ('cheetos', 'cheese_puffs'),
  ('puffs', 'cheese_puffs'),
  ('pofak', 'cheese_puffs'),
  ('بفك', 'cheese_puffs'),
  ('تشيتوس', 'cheese_puffs'),
  ('شيتوس', 'cheese_puffs'),
  ('نفيش بالجبن', 'cheese_puffs'),
  ('بوفاك', 'cheese_puffs'),
  ('pretzels', 'pretzels'),
  ('بريتزل', 'pretzels'),
  ('pretzel', 'pretzels'),
  ('بريتزل مملح', 'pretzels'),
  ('bombay mix mattai', 'bombay_mix'),
  ('متاي', 'bombay_mix'),
  ('mattai', 'bombay_mix'),
  ('chevda', 'bombay_mix'),
  ('chivda', 'bombay_mix'),
  ('namkeen', 'bombay_mix'),
  ('spicy mix', 'bombay_mix'),
  ('متاي بحريني', 'bombay_mix'),
  ('خلطه هنديه', 'bombay_mix'),
  ('popcorn salted with oil', 'popcorn'),
  ('فشار مملح بالزيت', 'popcorn'),
  ('popcorn', 'popcorn'),
  ('pop corn', 'popcorn'),
  ('cinema popcorn', 'popcorn'),
  ('فشار', 'popcorn'),
  ('نفيش', 'popcorn'),
  ('بوب كورن', 'popcorn'),
  ('شاميه', 'popcorn'),
  ('popcorn air popped', 'popcorn_plain'),
  ('فشار بدون زيت', 'popcorn_plain'),
  ('plain popcorn', 'popcorn_plain'),
  ('air popped popcorn', 'popcorn_plain'),
  ('فشار ساده', 'popcorn_plain'),
  ('فشار بدون زبده', 'popcorn_plain'),
  ('caramel popcorn', 'popcorn_caramel'),
  ('فشار بالكراميل', 'popcorn_caramel'),
  ('sweet popcorn', 'popcorn_caramel'),
  ('فشار كراميل', 'popcorn_caramel'),
  ('نفيش كراميل', 'popcorn_caramel'),
  ('rice cake', 'rice_cake'),
  ('كعك الارز', 'rice_cake'),
  ('rice cakes', 'rice_cake'),
  ('كعكه الرز', 'rice_cake'),
  ('كيك الرز', 'rice_cake'),
  ('رايس كيك', 'rice_cake'),
  ('granola bar', 'granola_bar'),
  ('لوح جرانولا', 'granola_bar'),
  ('cereal bar', 'granola_bar'),
  ('oat bar', 'granola_bar'),
  ('لوح شوفان', 'granola_bar'),
  ('جرانولا بار', 'granola_bar'),
  ('بار شوفان', 'granola_bar'),
  ('protein bar', 'protein_bar'),
  ('لوح بروتين', 'protein_bar'),
  ('protein bars', 'protein_bar'),
  ('quest bar', 'protein_bar'),
  ('بروتين بار', 'protein_bar'),
  ('بار بروتين', 'protein_bar'),
  ('protein cookie or brownie', 'protein_cookie'),
  ('كوكيز بروتين', 'protein_cookie'),
  ('protein brownie', 'protein_cookie'),
  ('protein cookies', 'protein_cookie'),
  ('بروتين كوكيز', 'protein_cookie'),
  ('ice cream vanilla', 'ice_cream'),
  ('ايس كريم فانيلا', 'ice_cream'),
  ('ice cream', 'ice_cream'),
  ('icecream', 'ice_cream'),
  ('gelato', 'ice_cream'),
  ('soft serve', 'ice_cream'),
  ('ايس كريم', 'ice_cream'),
  ('ايسكريم', 'ice_cream'),
  ('بوظه', 'ice_cream'),
  ('جيلاتي', 'ice_cream'),
  ('جيلاتو', 'ice_cream'),
  ('chocolate ice cream', 'ice_cream_chocolate'),
  ('ايس كريم شوكولاته', 'ice_cream_chocolate'),
  ('choc ice cream', 'ice_cream_chocolate'),
  ('ايسكريم شوكولاته', 'ice_cream_chocolate'),
  ('ice cream bar chocolate coated', 'ice_cream_bar'),
  ('ايس كريم عود بالشوكولاته', 'ice_cream_bar'),
  ('magnum', 'ice_cream_bar'),
  ('ice cream stick', 'ice_cream_bar'),
  ('ice cream cone', 'ice_cream_bar'),
  ('ماغنوم', 'ice_cream_bar'),
  ('ايس كريم عود', 'ice_cream_bar'),
  ('ايس كريم مغطي بالشوكولاته', 'ice_cream_bar'),
  ('frozen yoghurt', 'frozen_yoghurt'),
  ('زبادي مثلج', 'frozen_yoghurt'),
  ('froyo', 'frozen_yoghurt'),
  ('frozen yogurt', 'frozen_yoghurt'),
  ('فروزن يوغرت', 'frozen_yoghurt'),
  ('فروزن زبادي', 'frozen_yoghurt'),
  ('sorbet', 'sorbet'),
  ('سوربيه', 'sorbet'),
  ('sherbet', 'sorbet'),
  ('fruit ice', 'sorbet'),
  ('ice lolly', 'sorbet'),
  ('popsicle', 'sorbet'),
  ('سوربت', 'sorbet'),
  ('ثلج فواكه', 'sorbet'),
  ('jelly', 'jelly'),
  ('جيلي', 'jelly'),
  ('jello', 'jelly'),
  ('جيلو', 'jelly'),
  ('جلي', 'jelly'),
  ('custard', 'custard'),
  ('كاسترد', 'custard'),
  ('kastar', 'custard'),
  ('pudding', 'custard'),
  ('vanilla pudding', 'custard'),
  ('chocolate pudding', 'custard'),
  ('كستر', 'custard'),
  ('كسترد', 'custard'),
  ('بودينغ', 'custard'),
  ('creme caramel', 'creme_caramel'),
  ('كريم كراميل', 'creme_caramel'),
  ('cream caramel', 'creme_caramel'),
  ('caramel pudding', 'creme_caramel'),
  ('كراميل بودينغ', 'creme_caramel'),
  ('creme brulee', 'creme_brulee'),
  ('كريم بروليه', 'creme_brulee'),
  ('كريمه محروقه', 'creme_brulee'),
  ('كريم بروله', 'creme_brulee'),
  ('meringue', 'meringue'),
  ('ميرانغ', 'meringue'),
  ('مارينغ', 'meringue'),
  ('ميرنج', 'meringue'),
  ('مرنغ', 'meringue'),
  ('macaron', 'macaron'),
  ('ماكارون', 'macaron'),
  ('macarons', 'macaron'),
  ('french macaron', 'macaron'),
  ('ماكرون', 'macaron'),
  ('mochi ice cream', 'mochi'),
  ('موتشي ايس كريم', 'mochi'),
  ('mochi', 'mochi'),
  ('موتشي', 'mochi'),
  ('churros', 'churros'),
  ('تشوروز', 'churros'),
  ('churro', 'churros'),
  ('شوروز', 'churros'),
  ('nut and honey bar', 'nut_bar'),
  ('لوح مكسرات بالعسل', 'nut_bar'),
  ('nut bar', 'nut_bar'),
  ('sesame bar', 'nut_bar'),
  ('sesame snaps', 'nut_bar'),
  ('peanut brittle', 'nut_bar'),
  ('chikki', 'nut_bar'),
  ('سمسميه', 'nut_bar'),
  ('فوليه', 'nut_bar'),
  ('حلاوه سمسم', 'nut_bar'),
  ('olive oil', 'olive_oil'),
  ('زيت زيتون', 'olive_oil'),
  ('extra virgin olive oil', 'olive_oil'),
  ('زيت الزيتون', 'olive_oil'),
  ('cooking oil', 'oil'),
  ('زيت طبخ', 'oil'),
  ('oil', 'oil'),
  ('vegetable oil', 'oil'),
  ('sunflower oil', 'oil'),
  ('corn oil', 'oil'),
  ('canola oil', 'oil'),
  ('زيت', 'oil'),
  ('زيت نباتي', 'oil'),
  ('زيت دوار الشمس', 'oil'),
  ('زيت ذره', 'oil'),
  ('coconut oil', 'coconut_oil'),
  ('زيت جوز الهند', 'coconut_oil'),
  ('زيت النارجيل', 'coconut_oil'),
  ('sesame oil', 'sesame_oil'),
  ('زيت السمسم', 'sesame_oil'),
  ('زيت سمسم', 'sesame_oil'),
  ('butter', 'butter'),
  ('زبده', 'butter'),
  ('salted butter', 'butter'),
  ('margarine', 'butter'),
  ('مارجرين', 'butter'),
  ('ghee', 'ghee'),
  ('سمن', 'ghee'),
  ('clarified butter', 'ghee'),
  ('desi ghee', 'ghee'),
  ('سمن بلدي', 'ghee'),
  ('دهن بلدي', 'ghee'),
  ('دهن عداني', 'ghee'),
  ('سمنه', 'ghee'),
  ('mayonnaise', 'mayonnaise'),
  ('مايونيز', 'mayonnaise'),
  ('mayo', 'mayonnaise'),
  ('مايونيز كامل الدسم', 'mayonnaise'),
  ('ميونيز', 'mayonnaise'),
  ('light mayonnaise', 'mayonnaise_light'),
  ('مايونيز لايت', 'mayonnaise_light'),
  ('light mayo', 'mayonnaise_light'),
  ('low fat mayo', 'mayonnaise_light'),
  ('مايونيز قليل الدسم', 'mayonnaise_light'),
  ('garlic sauce toum', 'garlic_sauce'),
  ('ثوميه', 'garlic_sauce'),
  ('toum', 'garlic_sauce'),
  ('garlic dip', 'garlic_sauce'),
  ('garlic mayo', 'garlic_sauce'),
  ('صوص الثوم', 'garlic_sauce'),
  ('صلصه الثوم', 'garlic_sauce'),
  ('توم', 'garlic_sauce'),
  ('tahini sauce tarator', 'tahini_sauce'),
  ('صلصه الطحينه طرطور', 'tahini_sauce'),
  ('tarator', 'tahini_sauce'),
  ('tahina sauce', 'tahini_sauce'),
  ('tahini dressing', 'tahini_sauce'),
  ('طرطور', 'tahini_sauce'),
  ('صوص طحينه', 'tahini_sauce'),
  ('صلصه طحينه', 'tahini_sauce'),
  ('ketchup', 'ketchup'),
  ('كاتشب', 'ketchup'),
  ('tomato ketchup', 'ketchup'),
  ('catsup', 'ketchup'),
  ('كتشب', 'ketchup'),
  ('صلصه كاتشب', 'ketchup'),
  ('mustard', 'mustard'),
  ('خردل', 'mustard'),
  ('yellow mustard', 'mustard'),
  ('dijon', 'mustard'),
  ('مسترده', 'mustard'),
  ('ماسترد', 'mustard'),
  ('hot sauce', 'hot_sauce'),
  ('صلصه حاره', 'hot_sauce'),
  ('chilli sauce', 'hot_sauce'),
  ('chili sauce', 'hot_sauce'),
  ('tabasco', 'hot_sauce'),
  ('sriracha', 'hot_sauce'),
  ('شطه', 'hot_sauce'),
  ('صوص حار', 'hot_sauce'),
  ('daqoos spicy tomato sauce', 'daqoos'),
  ('دقوس طماطم', 'daqoos'),
  ('daqoos', 'daqoos'),
  ('dakkous', 'daqoos'),
  ('tomato daqoos', 'daqoos'),
  ('daqoos tomato', 'daqoos'),
  ('دقوس', 'daqoos'),
  ('معبوج', 'daqoos'),
  ('صلصه طماطم حاره', 'daqoos'),
  ('صلصه الدقوس', 'daqoos'),
  ('soy sauce', 'soy_sauce'),
  ('صلصه الصويا', 'soy_sauce'),
  ('soya sauce', 'soy_sauce'),
  ('صويا صوص', 'soy_sauce'),
  ('سويا صوص', 'soy_sauce'),
  ('barbecue sauce', 'bbq_sauce'),
  ('صوص باربكيو', 'bbq_sauce'),
  ('bbq', 'bbq_sauce'),
  ('bbq sauce', 'bbq_sauce'),
  ('باربكيو', 'bbq_sauce'),
  ('صلصه الباربكيو', 'bbq_sauce'),
  ('ranch dressing', 'ranch'),
  ('صوص رانش', 'ranch'),
  ('ranch', 'ranch'),
  ('ranch sauce', 'ranch'),
  ('رانش', 'ranch'),
  ('صلصه رانش', 'ranch'),
  ('caesar dressing', 'caesar_dressing'),
  ('صوص سيزر', 'caesar_dressing'),
  ('caesar sauce', 'caesar_dressing'),
  ('صلصه سيزر', 'caesar_dressing'),
  ('spicy mayo dynamite sauce', 'dynamite_sauce'),
  ('صوص الدايناميت', 'dynamite_sauce'),
  ('dynamite', 'dynamite_sauce'),
  ('spicy mayo', 'dynamite_sauce'),
  ('burger sauce', 'dynamite_sauce'),
  ('thousand island', 'dynamite_sauce'),
  ('special sauce', 'dynamite_sauce'),
  ('دايناميت', 'dynamite_sauce'),
  ('صوص برغر', 'dynamite_sauce'),
  ('الف جزيره', 'dynamite_sauce'),
  ('مايونيز حار', 'dynamite_sauce'),
  ('oil and lemon dressing', 'vinaigrette'),
  ('صلصه زيت وليمون', 'vinaigrette'),
  ('vinaigrette', 'vinaigrette'),
  ('lemon dressing', 'vinaigrette'),
  ('salad dressing', 'vinaigrette'),
  ('dressing', 'vinaigrette'),
  ('صوص السلطه', 'vinaigrette'),
  ('زيت وليمون', 'vinaigrette'),
  ('صلصه السلطه', 'vinaigrette'),
  ('salsa', 'salsa'),
  ('صلصه سالسا', 'salsa'),
  ('tomato salsa', 'salsa'),
  ('سالسا', 'salsa'),
  ('tomato sauce', 'tomato_sauce'),
  ('صلصه طماطم', 'tomato_sauce'),
  ('pasta sauce', 'tomato_sauce'),
  ('marinara', 'tomato_sauce'),
  ('tomato paste sauce', 'tomato_sauce'),
  ('صوص طماطم', 'tomato_sauce'),
  ('صلصه الباستا', 'tomato_sauce'),
  ('tomato paste', 'tomato_paste'),
  ('معجون طماطم', 'tomato_paste'),
  ('معجون الطماطم', 'tomato_paste'),
  ('طماطم معجون', 'tomato_paste'),
  ('pesto', 'pesto'),
  ('بيستو', 'pesto'),
  ('basil pesto', 'pesto'),
  ('صوص بيستو', 'pesto'),
  ('بستو', 'pesto'),
  ('guacamole', 'guacamole'),
  ('غواكامولي', 'guacamole'),
  ('guac', 'guacamole'),
  ('avocado dip', 'guacamole'),
  ('جواكامولي', 'guacamole'),
  ('متبل افوكادو', 'guacamole'),
  ('zaatar with olive oil', 'zaatar_mix'),
  ('زعتر بزيت الزيتون', 'zaatar_mix'),
  ('zaatar', 'zaatar_mix'),
  ('zatar', 'zaatar_mix'),
  ('zaatar and oil', 'zaatar_mix'),
  ('زعتر', 'zaatar_mix'),
  ('زعتر وزيت', 'zaatar_mix'),
  ('mahyawa fish sauce', 'mahyawa'),
  ('مهياوه', 'mahyawa'),
  ('mehyawa', 'mahyawa'),
  ('mahyaveh', 'mahyawa'),
  ('mahyawah', 'mahyawa'),
  ('مهياره', 'mahyawa'),
  ('sour cream', 'cream_sour'),
  ('كريمه حامضه', 'cream_sour'),
  ('sour cream dip', 'cream_sour'),
  ('قشطه حامضه', 'cream_sour'),
  ('honey', 'honey'),
  ('عسل', 'honey'),
  ('عسل طبيعي', 'honey'),
  ('عسل سدر', 'honey'),
  ('date syrup', 'date_syrup'),
  ('دبس تمر', 'date_syrup'),
  ('date molasses', 'date_syrup'),
  ('dibs', 'date_syrup'),
  ('debs', 'date_syrup'),
  ('silan', 'date_syrup'),
  ('دبس', 'date_syrup'),
  ('دبس التمر', 'date_syrup'),
  ('jam', 'jam'),
  ('مربي', 'jam'),
  ('strawberry jam', 'jam'),
  ('marmalade', 'jam'),
  ('مربي فراوله', 'jam'),
  ('sugar', 'sugar'),
  ('سكر', 'sugar'),
  ('white sugar', 'sugar'),
  ('brown sugar', 'sugar'),
  ('سكر ابيض', 'sugar'),
  ('سكر بني', 'sugar'),
  ('ملعقه سكر', 'sugar'),
  ('maple syrup', 'maple_syrup'),
  ('شراب القيقب', 'maple_syrup'),
  ('pancake syrup', 'maple_syrup'),
  ('سيرب', 'maple_syrup'),
  ('شراب البان كيك', 'maple_syrup'),
  ('chocolate syrup', 'chocolate_syrup'),
  ('صوص شوكولاته', 'chocolate_syrup'),
  ('chocolate sauce', 'chocolate_syrup'),
  ('صوص الشوكولاته', 'chocolate_syrup'),
  ('شراب الشوكولاته', 'chocolate_syrup'),
  ('coconut milk canned', 'coconut_milk'),
  ('حليب جوز الهند معلب', 'coconut_milk'),
  ('coconut cream', 'coconut_milk'),
  ('حليب جوز الهند', 'coconut_milk'),
  ('حليب النارجيل', 'coconut_milk'),
  ('dried coconut', 'coconut_dried'),
  ('جوز هند مجفف', 'coconut_dried'),
  ('desiccated coconut', 'coconut_dried'),
  ('coconut flakes', 'coconut_dried'),
  ('جوز هند مبشور', 'coconut_dried'),
  ('جوز هند ناشف', 'coconut_dried'),
  ('cocoa powder', 'cocoa'),
  ('بودره كاكاو', 'cocoa'),
  ('cacao', 'cocoa'),
  ('كاكاو بودره', 'cocoa'),
  ('كاكاو خام', 'cocoa'),
  ('white flour', 'flour'),
  ('طحين ابيض', 'flour'),
  ('all purpose flour', 'flour'),
  ('flour', 'flour'),
  ('maida', 'flour'),
  ('طحين', 'flour'),
  ('دقيق', 'flour'),
  ('دقيق ابيض', 'flour'),
  ('whole wheat flour', 'flour_whole'),
  ('طحين اسمر', 'flour_whole'),
  ('atta', 'flour_whole'),
  ('brown flour', 'flour_whole'),
  ('wholemeal flour', 'flour_whole'),
  ('طحين بر', 'flour_whole'),
  ('دقيق اسمر', 'flour_whole'),
  ('rice dry uncooked', 'rice_dry'),
  ('رز غير مطبوخ', 'rice_dry'),
  ('raw rice', 'rice_dry'),
  ('uncooked rice', 'rice_dry'),
  ('dry rice', 'rice_dry'),
  ('رز ني', 'rice_dry'),
  ('رز نيء', 'rice_dry'),
  ('رز خام', 'rice_dry'),
  ('pasta dry uncooked', 'pasta_dry'),
  ('معكرونه غير مطبوخه', 'pasta_dry'),
  ('raw pasta', 'pasta_dry'),
  ('uncooked pasta', 'pasta_dry'),
  ('dry pasta', 'pasta_dry'),
  ('معكرونه ناشفه', 'pasta_dry'),
  ('باستا ناشفه', 'pasta_dry'),
  ('lentils dry uncooked', 'lentils_dry'),
  ('عدس غير مطبوخ', 'lentils_dry'),
  ('raw lentils', 'lentils_dry'),
  ('dry lentils', 'lentils_dry'),
  ('عدس ناشف', 'lentils_dry'),
  ('عدس احمر ناشف', 'lentils_dry'),
  ('chicken breast raw', 'chicken_breast_raw'),
  ('صدر دجاج نيء', 'chicken_breast_raw'),
  ('raw chicken', 'chicken_breast_raw'),
  ('raw chicken breast', 'chicken_breast_raw'),
  ('uncooked chicken', 'chicken_breast_raw'),
  ('دجاج ني', 'chicken_breast_raw'),
  ('صدر دجاج ني', 'chicken_breast_raw'),
  ('beef mince raw', 'mince_raw'),
  ('لحم مفروم نيء', 'mince_raw'),
  ('raw mince', 'mince_raw'),
  ('raw ground beef', 'mince_raw'),
  ('uncooked mince', 'mince_raw'),
  ('لحم مفروم ني', 'mince_raw'),
  ('lamb lean raw', 'meat_raw'),
  ('لحم غنم هبر نيء', 'meat_raw'),
  ('raw lamb', 'meat_raw'),
  ('raw meat', 'meat_raw'),
  ('uncooked meat', 'meat_raw'),
  ('لحم ني', 'meat_raw'),
  ('هبر', 'meat_raw'),
  ('water', 'water'),
  ('ماء', 'water'),
  ('mineral water', 'water'),
  ('sparkling water', 'water'),
  ('soda water', 'water'),
  ('still water', 'water'),
  ('ماي', 'water'),
  ('مويه', 'water'),
  ('مياه', 'water'),
  ('ميه', 'water'),
  ('ماء فوار', 'water'),
  ('مياه غازيه', 'water'),
  ('karak tea', 'karak'),
  ('شاي كرك', 'karak'),
  ('karak', 'karak'),
  ('karak chai', 'karak'),
  ('chai karak', 'karak'),
  ('chai', 'karak'),
  ('masala chai', 'karak'),
  ('milk chai', 'karak'),
  ('كرك', 'karak'),
  ('جاي كرك', 'karak'),
  ('شاي كرك بالزعفران', 'karak'),
  ('tea no sugar', 'tea'),
  ('شاي بدون سكر', 'tea'),
  ('tea', 'tea'),
  ('black tea', 'tea'),
  ('red tea', 'tea'),
  ('plain tea', 'tea'),
  ('شاي', 'tea'),
  ('شاي احمر', 'tea'),
  ('شاي اسود', 'tea'),
  ('شاي ساده', 'tea'),
  ('جاي', 'tea'),
  ('tea with sugar', 'tea_sugar'),
  ('شاي بالسكر', 'tea_sugar'),
  ('sweet tea', 'tea_sugar'),
  ('black tea with sugar', 'tea_sugar'),
  ('شاي مع سكر', 'tea_sugar'),
  ('شاي محلي', 'tea_sugar'),
  ('شاي حلو', 'tea_sugar'),
  ('tea with milk and sugar', 'tea_milk'),
  ('شاي بالحليب والسكر', 'tea_milk'),
  ('milk tea', 'tea_milk'),
  ('tea with milk', 'tea_milk'),
  ('chai with milk', 'tea_milk'),
  ('شاي حليب', 'tea_milk'),
  ('شاي بالحليب', 'tea_milk'),
  ('شاهي حليب', 'tea_milk'),
  ('green tea no sugar', 'tea_green'),
  ('شاي اخضر بدون سكر', 'tea_green'),
  ('green tea', 'tea_green'),
  ('herbal tea', 'tea_green'),
  ('mint tea', 'tea_green'),
  ('شاي اخضر', 'tea_green'),
  ('شاي نعناع', 'tea_green'),
  ('زهورات', 'tea_green'),
  ('شاي اعشاب', 'tea_green'),
  ('iced tea sweetened', 'tea_iced'),
  ('شاي مثلج محلي', 'tea_iced'),
  ('ice tea', 'tea_iced'),
  ('iced tea', 'tea_iced'),
  ('peach iced tea', 'tea_iced'),
  ('lipton ice tea', 'tea_iced'),
  ('شاي مثلج', 'tea_iced'),
  ('ايس تي', 'tea_iced'),
  ('bubble tea milk tea with pearls', 'bubble_tea'),
  ('شاي الفقاعات بالحليب والتابيوكا', 'bubble_tea'),
  ('boba', 'bubble_tea'),
  ('boba tea', 'bubble_tea'),
  ('bubble milk tea', 'bubble_tea'),
  ('بوبا', 'bubble_tea'),
  ('ببل تي', 'bubble_tea'),
  ('شاي بوبا', 'bubble_tea'),
  ('arabic coffee qahwa', 'qahwa'),
  ('قهوه عربيه', 'qahwa'),
  ('gahwa', 'qahwa'),
  ('qahwa', 'qahwa'),
  ('arabic coffee', 'qahwa'),
  ('saudi coffee', 'qahwa'),
  ('قهوه خليجيه', 'qahwa'),
  ('قهوه سعوديه', 'qahwa'),
  ('كهوه', 'qahwa'),
  ('black coffee', 'coffee'),
  ('قهوه سوداء', 'coffee'),
  ('coffee', 'coffee'),
  ('americano', 'coffee'),
  ('filter coffee', 'coffee'),
  ('instant coffee', 'coffee'),
  ('nescafe', 'coffee'),
  ('iced americano', 'coffee'),
  ('cold brew', 'coffee'),
  ('v60', 'coffee'),
  ('قهوه', 'coffee'),
  ('امريكانو', 'coffee'),
  ('نسكافيه', 'coffee'),
  ('قهوه مقطره', 'coffee'),
  ('قهوه سودا', 'coffee'),
  ('قهوه بارده', 'coffee'),
  ('espresso', 'espresso'),
  ('اسبريسو', 'espresso'),
  ('espresso shot', 'espresso'),
  ('double espresso', 'espresso'),
  ('اسبرسو', 'espresso'),
  ('شوت اسبريسو', 'espresso'),
  ('turkish coffee with sugar', 'turkish_coffee'),
  ('قهوه تركيه بالسكر', 'turkish_coffee'),
  ('turkish coffee', 'turkish_coffee'),
  ('قهوه تركيه', 'turkish_coffee'),
  ('قهوه تركي', 'turkish_coffee'),
  ('قهوه لبنانيه', 'turkish_coffee'),
  ('coffee with milk and sugar', 'coffee_milk'),
  ('قهوه بالحليب والسكر', 'coffee_milk'),
  ('coffee with milk', 'coffee_milk'),
  ('instant coffee with milk', 'coffee_milk'),
  ('3 in 1 coffee', 'coffee_milk'),
  ('نسكافيه بالحليب', 'coffee_milk'),
  ('قهوه بالحليب', 'coffee_milk'),
  ('قهوه حليب', 'coffee_milk'),
  ('cappuccino', 'cappuccino'),
  ('كابتشينو', 'cappuccino'),
  ('capuccino', 'cappuccino'),
  ('cappucino', 'cappuccino'),
  ('كابوتشينو', 'cappuccino'),
  ('كابتشينو ساده', 'cappuccino'),
  ('كبتشينو', 'cappuccino'),
  ('latte', 'latte'),
  ('لاتيه', 'latte'),
  ('cafe latte', 'latte'),
  ('caffe latte', 'latte'),
  ('coffee latte', 'latte'),
  ('لاتي', 'latte'),
  ('كافيه لاتيه', 'latte'),
  ('flat white', 'flat_white'),
  ('فلات وايت', 'flat_white'),
  ('flatwhite', 'flat_white'),
  ('cortado', 'flat_white'),
  ('macchiato', 'flat_white'),
  ('فلات وايت قهوه', 'flat_white'),
  ('كورتادو', 'flat_white'),
  ('ميكاتو', 'flat_white'),
  ('iced latte no sugar', 'latte_iced'),
  ('ايس لاتيه بدون سكر', 'latte_iced'),
  ('ice latte', 'latte_iced'),
  ('iced latte', 'latte_iced'),
  ('cold latte', 'latte_iced'),
  ('ايس لاتيه', 'latte_iced'),
  ('ايس لاتي', 'latte_iced'),
  ('لاتيه بارد', 'latte_iced'),
  ('spanish latte', 'latte_spanish'),
  ('سبانش لاتيه', 'latte_spanish'),
  ('iced spanish latte', 'latte_spanish'),
  ('spanish', 'latte_spanish'),
  ('سبانيش لاتيه', 'latte_spanish'),
  ('سبانش لاتي', 'latte_spanish'),
  ('لاتيه اسباني', 'latte_spanish'),
  ('flavoured latte caramel or vanilla', 'latte_caramel'),
  ('لاتيه بنكهه كراميل او فانيلا', 'latte_caramel'),
  ('caramel latte', 'latte_caramel'),
  ('vanilla latte', 'latte_caramel'),
  ('caramel macchiato', 'latte_caramel'),
  ('hazelnut latte', 'latte_caramel'),
  ('كراميل لاتيه', 'latte_caramel'),
  ('كراميل ماكياتو', 'latte_caramel'),
  ('فانيلا لاتيه', 'latte_caramel'),
  ('لاتيه كراميل', 'latte_caramel'),
  ('لاتيه فانيلا', 'latte_caramel'),
  ('mocha', 'mocha'),
  ('موكا', 'mocha'),
  ('cafe mocha', 'mocha'),
  ('white mocha', 'mocha'),
  ('موكا قهوه', 'mocha'),
  ('وايت موكا', 'mocha'),
  ('كافيه موكا', 'mocha'),
  ('coffee frappe with cream', 'frappe'),
  ('فرابيه قهوه بالكريمه', 'frappe'),
  ('frappuccino', 'frappe'),
  ('frappe', 'frappe'),
  ('caramel frappe', 'frappe'),
  ('frappe coffee', 'frappe'),
  ('فرابيه', 'frappe'),
  ('فرابتشينو', 'frappe'),
  ('فرابوتشينو', 'frappe'),
  ('فرابي', 'frappe'),
  ('فرابتشينو بالكريمه', 'frappe'),
  ('matcha latte', 'matcha_latte'),
  ('ماتشا لاتيه', 'matcha_latte'),
  ('matcha', 'matcha_latte'),
  ('iced matcha', 'matcha_latte'),
  ('iced matcha latte', 'matcha_latte'),
  ('ماتشا', 'matcha_latte'),
  ('ايس ماتشا', 'matcha_latte'),
  ('ماتشا لاتي', 'matcha_latte'),
  ('hot chocolate', 'hot_chocolate'),
  ('شوكولاته ساخنه', 'hot_chocolate'),
  ('hot cocoa', 'hot_chocolate'),
  ('cocoa with milk', 'hot_chocolate'),
  ('هوت شوكولت', 'hot_chocolate'),
  ('كاكاو بالحليب', 'hot_chocolate'),
  ('كاكاو ساخن', 'hot_chocolate'),
  ('هوت شوكليت', 'hot_chocolate'),
  ('sahlab', 'sahlab'),
  ('سحلب', 'sahlab'),
  ('salep', 'sahlab'),
  ('saleb', 'sahlab'),
  ('حليب سحلب', 'sahlab'),
  ('milk with saffron and sugar', 'milk_saffron'),
  ('حليب بالزعفران والسكر', 'milk_saffron'),
  ('saffron milk', 'milk_saffron'),
  ('haleeb zafran', 'milk_saffron'),
  ('sweet milk', 'milk_saffron'),
  ('ginger milk', 'milk_saffron'),
  ('حليب زعفران', 'milk_saffron'),
  ('حليب بالزعفران', 'milk_saffron'),
  ('حليب زنجبيل', 'milk_saffron'),
  ('حليب بالزنجبيل', 'milk_saffron'),
  ('cola', 'cola'),
  ('كولا', 'cola'),
  ('coke', 'cola'),
  ('coca cola', 'cola'),
  ('pepsi', 'cola'),
  ('soft drink', 'cola'),
  ('soda', 'cola'),
  ('fizzy drink', 'cola'),
  ('بيبسي', 'cola'),
  ('كوكاكولا', 'cola'),
  ('كوكا كولا', 'cola'),
  ('مشروب غازي', 'cola'),
  ('غازيات', 'cola'),
  ('diet or zero soft drink', 'cola_diet'),
  ('مشروب غازي دايت او زيرو', 'cola_diet'),
  ('diet coke', 'cola_diet'),
  ('diet pepsi', 'cola_diet'),
  ('coke zero', 'cola_diet'),
  ('pepsi max', 'cola_diet'),
  ('zero sugar cola', 'cola_diet'),
  ('coke light', 'cola_diet'),
  ('sprite zero', 'cola_diet'),
  ('7up free', 'cola_diet'),
  ('كولا دايت', 'cola_diet'),
  ('كولا زيرو', 'cola_diet'),
  ('بيبسي دايت', 'cola_diet'),
  ('دايت بيبسي', 'cola_diet'),
  ('دايت كولا', 'cola_diet'),
  ('زيرو', 'cola_diet'),
  ('بيبسي زيرو', 'cola_diet'),
  ('دايت', 'cola_diet'),
  ('lemon lime soda', 'lemon_soda'),
  ('مشروب غازي بالليمون', 'lemon_soda'),
  ('sprite', 'lemon_soda'),
  ('7up', 'lemon_soda'),
  ('seven up', 'lemon_soda'),
  ('7 up', 'lemon_soda'),
  ('mountain dew', 'lemon_soda'),
  ('سبرايت', 'lemon_soda'),
  ('سفن اب', 'lemon_soda'),
  ('ماونتن ديو', 'lemon_soda'),
  ('orange soda', 'orange_soda'),
  ('مشروب غازي بالبرتقال', 'orange_soda'),
  ('fanta', 'orange_soda'),
  ('mirinda', 'orange_soda'),
  ('grape soda', 'orange_soda'),
  ('strawberry soda', 'orange_soda'),
  ('فانتا', 'orange_soda'),
  ('ميرندا', 'orange_soda'),
  ('ميرندا برتقال', 'orange_soda'),
  ('energy drink', 'energy_drink'),
  ('مشروب طاقه', 'energy_drink'),
  ('red bull', 'energy_drink'),
  ('redbull', 'energy_drink'),
  ('monster', 'energy_drink'),
  ('power horse', 'energy_drink'),
  ('ريد بول', 'energy_drink'),
  ('ردبول', 'energy_drink'),
  ('بيسون', 'energy_drink'),
  ('مونستر', 'energy_drink'),
  ('كود ريد', 'energy_drink'),
  ('مشروب الطاقه', 'energy_drink'),
  ('energy drink sugar free', 'energy_drink_free'),
  ('مشروب طاقه بدون سكر', 'energy_drink_free'),
  ('sugar free red bull', 'energy_drink_free'),
  ('monster zero', 'energy_drink_free'),
  ('monster ultra', 'energy_drink_free'),
  ('ريد بول بدون سكر', 'energy_drink_free'),
  ('مونستر زيرو', 'energy_drink_free'),
  ('مشروب طاقه دايت', 'energy_drink_free'),
  ('sports drink', 'sports_drink'),
  ('مشروب رياضي', 'sports_drink'),
  ('gatorade', 'sports_drink'),
  ('pocari sweat', 'sports_drink'),
  ('pocari', 'sports_drink'),
  ('powerade', 'sports_drink'),
  ('aquarius', 'sports_drink'),
  ('جاتوريد', 'sports_drink'),
  ('بوكاري', 'sports_drink'),
  ('بوكاري سويت', 'sports_drink'),
  ('باورايد', 'sports_drink'),
  ('اكواريوس', 'sports_drink'),
  ('malt drink', 'malt_drink'),
  ('شراب الشعير', 'malt_drink'),
  ('barbican', 'malt_drink'),
  ('moussy', 'malt_drink'),
  ('malt beverage', 'malt_drink'),
  ('birell', 'malt_drink'),
  ('fayrouz', 'malt_drink'),
  ('شعير', 'malt_drink'),
  ('باربيكان', 'malt_drink'),
  ('موسي', 'malt_drink'),
  ('فيروز', 'malt_drink'),
  ('berry cordial diluted', 'cordial_berry'),
  ('شراب التوت المخفف', 'cordial_berry'),
  ('vimto', 'cordial_berry'),
  ('rooh afza', 'cordial_berry'),
  ('rose sherbet', 'cordial_berry'),
  ('cordial', 'cordial_berry'),
  ('squash drink', 'cordial_berry'),
  ('فيمتو', 'cordial_berry'),
  ('شربت', 'cordial_berry'),
  ('شربت ورد', 'cordial_berry'),
  ('روح افزا', 'cordial_berry'),
  ('orange juice fresh', 'juice_orange'),
  ('عصير برتقال طازج', 'juice_orange'),
  ('orange juice', 'juice_orange'),
  ('fresh orange juice', 'juice_orange'),
  ('oj', 'juice_orange'),
  ('عصير برتقال', 'juice_orange'),
  ('عصير برتقال طبيعي', 'juice_orange'),
  ('عصير', 'juice_orange'),
  ('apple juice', 'juice_apple'),
  ('عصير تفاح', 'juice_apple'),
  ('عصير التفاح', 'juice_apple'),
  ('mango juice', 'juice_mango'),
  ('عصير مانجو', 'juice_mango'),
  ('mango nectar', 'juice_mango'),
  ('mango drink', 'juice_mango'),
  ('عصير منجا', 'juice_mango'),
  ('عصير همبا', 'juice_mango'),
  ('عصير المانجو', 'juice_mango'),
  ('guava juice', 'juice_guava'),
  ('عصير جوافه', 'juice_guava'),
  ('guava nectar', 'juice_guava'),
  ('عصير الجوافه', 'juice_guava'),
  ('pineapple juice', 'juice_pineapple'),
  ('عصير اناناس', 'juice_pineapple'),
  ('carrot juice', 'juice_carrot'),
  ('عصير جزر', 'juice_carrot'),
  ('carrot and orange juice', 'juice_carrot'),
  ('عصير الجزر', 'juice_carrot'),
  ('grape juice', 'juice_grape'),
  ('عصير عنب', 'juice_grape'),
  ('عصير العنب', 'juice_grape'),
  ('pomegranate juice', 'juice_pomegranate'),
  ('عصير رمان', 'juice_pomegranate'),
  ('عصير الرمان', 'juice_pomegranate'),
  ('cranberry juice drink', 'juice_cranberry'),
  ('عصير توت بري', 'juice_cranberry'),
  ('cranberry juice', 'juice_cranberry'),
  ('كرانبيري', 'juice_cranberry'),
  ('عصير كرانبيري', 'juice_cranberry'),
  ('watermelon juice', 'juice_watermelon'),
  ('عصير بطيخ', 'juice_watermelon'),
  ('عصير جح', 'juice_watermelon'),
  ('عصير رقي', 'juice_watermelon'),
  ('عصير البطيخ', 'juice_watermelon'),
  ('strawberry juice sweetened', 'juice_strawberry'),
  ('عصير فراوله محلي', 'juice_strawberry'),
  ('strawberry juice', 'juice_strawberry'),
  ('عصير فراوله', 'juice_strawberry'),
  ('عصير الفراوله', 'juice_strawberry'),
  ('fruit cocktail juice', 'juice_cocktail'),
  ('عصير كوكتيل', 'juice_cocktail'),
  ('cocktail juice', 'juice_cocktail'),
  ('mixed juice', 'juice_cocktail'),
  ('fruit juice', 'juice_cocktail'),
  ('عصير مشكل', 'juice_cocktail'),
  ('كوكتيل', 'juice_cocktail'),
  ('عصير فواكه', 'juice_cocktail'),
  ('عوار قلب', 'juice_cocktail'),
  ('عوار القلب', 'juice_cocktail'),
  ('lemon with mint sweetened', 'lemon_mint'),
  ('ليمون بالنعناع محلي', 'lemon_mint'),
  ('lemonade', 'lemon_mint'),
  ('lemon mint', 'lemon_mint'),
  ('lemon juice', 'lemon_mint'),
  ('mint lemonade', 'lemon_mint'),
  ('limonana', 'lemon_mint'),
  ('ليموناضه', 'lemon_mint'),
  ('ليمون بالنعناع', 'lemon_mint'),
  ('ليمون نعناع', 'lemon_mint'),
  ('عصير ليمون', 'lemon_mint'),
  ('ليموناده', 'lemon_mint'),
  ('mojito no alcohol', 'mojito'),
  ('موهيتو', 'mojito'),
  ('mojito', 'mojito'),
  ('virgin mojito', 'mojito'),
  ('strawberry mojito', 'mojito'),
  ('passion fruit mojito', 'mojito'),
  ('موخيتو', 'mojito'),
  ('jallab', 'jallab'),
  ('جلاب', 'jallab'),
  ('tamarind juice', 'jallab'),
  ('tamarind drink', 'jallab'),
  ('qamar al din', 'jallab'),
  ('qamardeen', 'jallab'),
  ('licorice drink', 'jallab'),
  ('تمر هندي', 'jallab'),
  ('قمر الدين', 'jallab'),
  ('عصير قمر الدين', 'jallab'),
  ('عرق سوس', 'jallab'),
  ('coconut water', 'coconut_water'),
  ('ماء جوز الهند', 'coconut_water'),
  ('young coconut water', 'coconut_water'),
  ('ماء النارجيل', 'coconut_water'),
  ('kombucha', 'kombucha'),
  ('كمبوتشا', 'kombucha'),
  ('كومبوتشا', 'kombucha'),
  ('sweet lassi', 'lassi'),
  ('لاسي محلي', 'lassi'),
  ('lassi', 'lassi'),
  ('sweet yoghurt drink', 'lassi'),
  ('لاسي', 'lassi'),
  ('mango lassi', 'lassi_mango'),
  ('لاسي مانجو', 'lassi_mango'),
  ('مانجو لاسي', 'lassi_mango'),
  ('banana with milk', 'banana_milk'),
  ('موز بالحليب', 'banana_milk'),
  ('banana milk', 'banana_milk'),
  ('banana shake', 'banana_milk'),
  ('banana smoothie', 'banana_milk'),
  ('banana milkshake', 'banana_milk'),
  ('حليب بالموز', 'banana_milk'),
  ('عصير موز', 'banana_milk'),
  ('حليب موز', 'banana_milk'),
  ('موز بحليب', 'banana_milk'),
  ('date shake with milk', 'date_shake'),
  ('تمر بالحليب', 'date_shake'),
  ('date milkshake', 'date_shake'),
  ('date shake', 'date_shake'),
  ('حليب بالتمر', 'date_shake'),
  ('ميلك شيك تمر', 'date_shake'),
  ('شيك تمر', 'date_shake'),
  ('avocado shake', 'avocado_shake'),
  ('عصير افوكادو', 'avocado_shake'),
  ('avocado juice', 'avocado_shake'),
  ('avocado smoothie', 'avocado_shake'),
  ('avocado milkshake', 'avocado_shake'),
  ('افوكادو بالحليب', 'avocado_shake'),
  ('افوكادو بالعسل', 'avocado_shake'),
  ('fruit smoothie', 'smoothie_fruit'),
  ('سموذي فواكه', 'smoothie_fruit'),
  ('smoothie', 'smoothie_fruit'),
  ('berry smoothie', 'smoothie_fruit'),
  ('mango smoothie', 'smoothie_fruit'),
  ('strawberry smoothie', 'smoothie_fruit'),
  ('سموذي', 'smoothie_fruit'),
  ('سموثي', 'smoothie_fruit'),
  ('سموذي فراوله', 'smoothie_fruit'),
  ('green smoothie', 'smoothie_green'),
  ('سموذي اخضر', 'smoothie_green'),
  ('detox juice', 'smoothie_green'),
  ('green juice', 'smoothie_green'),
  ('celery juice', 'smoothie_green'),
  ('عصير اخضر', 'smoothie_green'),
  ('عصير ديتوكس', 'smoothie_green'),
  ('vanilla milkshake', 'milkshake_vanilla'),
  ('ميلك شيك فانيلا', 'milkshake_vanilla'),
  ('milkshake', 'milkshake_vanilla'),
  ('milk shake', 'milkshake_vanilla'),
  ('strawberry milkshake', 'milkshake_vanilla'),
  ('shake', 'milkshake_vanilla'),
  ('ميلك شيك', 'milkshake_vanilla'),
  ('ميلك شيك فراوله', 'milkshake_vanilla'),
  ('chocolate milkshake', 'milkshake_chocolate'),
  ('ميلك شيك شوكولاته', 'milkshake_chocolate'),
  ('choc milkshake', 'milkshake_chocolate'),
  ('oreo milkshake', 'milkshake_chocolate'),
  ('nutella milkshake', 'milkshake_chocolate'),
  ('ميلك شيك اوريو', 'milkshake_chocolate'),
  ('ميلك شيك نوتيلا', 'milkshake_chocolate'),
  ('whey protein powder', 'whey'),
  ('واي بروتين بودره', 'whey'),
  ('whey', 'whey'),
  ('protein powder', 'whey'),
  ('whey protein', 'whey'),
  ('protein', 'whey'),
  ('isolate', 'whey'),
  ('بروتين', 'whey'),
  ('واي بروتين', 'whey'),
  ('بودره بروتين', 'whey'),
  ('بروتين بودره', 'whey'),
  ('سكوب بروتين', 'whey'),
  ('protein shake with water', 'shake_protein_water'),
  ('شيك بروتين بالماء', 'shake_protein_water'),
  ('protein shake', 'shake_protein_water'),
  ('protein with water', 'shake_protein_water'),
  ('whey with water', 'shake_protein_water'),
  ('بروتين شيك', 'shake_protein_water'),
  ('شيك بروتين', 'shake_protein_water'),
  ('بروتين مع ماء', 'shake_protein_water'),
  ('بروتين بالماء', 'shake_protein_water'),
  ('protein shake with milk', 'shake_protein_milk'),
  ('شيك بروتين بالحليب', 'shake_protein_milk'),
  ('whey with milk', 'shake_protein_milk'),
  ('protein with milk', 'shake_protein_milk'),
  ('بروتين بالحليب', 'shake_protein_milk'),
  ('بروتين مع حليب', 'shake_protein_milk'),
  ('شيك بروتين مع حليب', 'shake_protein_milk'),
  ('mass gainer powder', 'mass_gainer'),
  ('ماس جينر بودره', 'mass_gainer'),
  ('gainer', 'mass_gainer'),
  ('weight gainer', 'mass_gainer'),
  ('serious mass', 'mass_gainer'),
  ('ماس جينر', 'mass_gainer'),
  ('جينر', 'mass_gainer'),
  ('سيريوس ماس', 'mass_gainer'),
  ('protein drink bottle', 'protein_drink'),
  ('مشروب بروتين قنينه', 'protein_drink'),
  ('protein milk', 'protein_drink'),
  ('protein bottle', 'protein_drink'),
  ('high protein milk', 'protein_drink'),
  ('حليب بروتين', 'protein_drink'),
  ('مشروب بروتين جاهز', 'protein_drink'),
  ('بروتين جاهز', 'protein_drink'),
  ('white rice', 'rice_white'),
  ('رز ابيض', 'rice_white'),
  ('brown rice', 'rice_brown'),
  ('رز بني', 'rice_brown'),
  ('sesame bread ring', 'kaak'),
  ('tannour bread', 'tannour_bread'),
  ('chebab', 'chebab'),
  ('bulgur', 'bulgur'),
  ('freekeh', 'freekeh'),
  ('couscous', 'couscous'),
  ('quinoa', 'quinoa'),
  ('pasta', 'pasta'),
  ('whole wheat pasta', 'pasta_brown'),
  ('معكرونه سمراء', 'pasta_brown'),
  ('egg noodles', 'noodles'),
  ('نودلز بالبيض', 'noodles'),
  ('rice noodles', 'rice_noodles'),
  ('نودلز الارز', 'rice_noodles'),
  ('shakshuka', 'shakshuka'),
  ('cheese spread', 'cheese_spread'),
  ('cheese slice', 'cheese_slice'),
  ('qishta', 'qishta'),
  ('gaimar', 'gaimar'),
  ('coffee creamer', 'creamer'),
  ('مبيض قهوه', 'creamer'),
  ('حليب اللوز', 'almond_milk'),
  ('chicken thigh', 'chicken_thigh'),
  ('chicken drumstick', 'chicken_drumstick'),
  ('دجاج مشوي', 'chicken_roast'),
  ('chicken liver', 'chicken_liver'),
  ('meat kebab', 'kebab'),
  ('كباب لحم', 'kebab'),
  ('beef mince', 'beef_mince'),
  ('lean beef mince', 'beef_mince_lean'),
  ('لحم مفروم قليل الدسم', 'beef_mince_lean'),
  ('beef steak', 'beef_steak'),
  ('ستيك لحم', 'beef_steak'),
  ('فيليه لحم', 'beef_fillet'),
  ('لحم بقر', 'beef_stewed'),
  ('liver', 'liver'),
  ('white fish e g hammour', 'white_fish'),
  ('سمك ابيض مثل الهامور', 'white_fish'),
  ('king fish kanad', 'kingfish'),
  ('sardines', 'sardines'),
  ('crab meat', 'crab'),
  ('لحم سلطعون', 'crab'),
  ('kidney beans', 'kidney_beans'),
  ('فاصوليا بيضاء', 'white_beans'),
  ('فاصوليا بالصلصه', 'baked_beans'),
  ('lupin beans', 'lupin'),
  ('sunflower seeds', 'sunflower_seeds'),
  ('لب دوار الشمس', 'sunflower_seeds'),
  ('pumpkin seeds', 'pumpkin_seeds'),
  ('بذور اليقطين', 'pumpkin_seeds'),
  ('rocket', 'arugula'),
  ('jujube', 'jujube'),
  ('sapodilla', 'sapodilla'),
  ('chicken saloona', 'saloona_chicken'),
  ('meat saloona', 'saloona_meat'),
  ('fish saloona', 'saloona_fish'),
  ('muhammar', 'muhammar'),
  ('mumawash', 'mumawash'),
  ('mutabbaq', 'mutabbaq'),
  ('masoub', 'masoub'),
  ('sweet sambousa', 'sambousa_sweet'),
  ('rangina', 'rangina'),
  ('khanfaroosh', 'khanfaroosh'),
  ('kleija', 'kleija'),
  ('meat manakish', 'manakish_meat'),
  ('moutabal', 'moutabal'),
  ('muhammara', 'muhammara'),
  ('stuffed zucchini', 'kousa_mahshi'),
  ('maqluba', 'maqluba'),
  ('mujaddara', 'mujaddara'),
  ('chelo kabab', 'chelo_kebab'),
  ('ghormeh sabzi', 'ghormeh_sabzi'),
  ('turkish pide', 'pide'),
  ('mahalabia', 'mahalabia'),
  ('halva', 'halva'),
  ('dal', 'dal'),
  ('تشانا ماسالا', 'chana_masala'),
  ('rajma', 'rajma'),
  ('keema', 'keema'),
  ('aloo gobi', 'aloo_gobi'),
  ('الو غوبي', 'aloo_gobi'),
  ('pulao', 'pulao'),
  ('بلاو', 'pulao'),
  ('samosa', 'samosa'),
  ('سموسه هنديه', 'samosa'),
  ('dosa', 'dosa'),
  ('vada', 'vada'),
  ('poha', 'poha'),
  ('appam', 'appam'),
  ('barfi', 'barfi'),
  ('pancit', 'pancit'),
  ('lumpia', 'lumpia'),
  ('sinigang', 'sinigang'),
  ('سينيغانغ', 'sinigang'),
  ('tinola', 'tinola'),
  ('turon', 'turon'),
  ('بيتزا بالجبن', 'pizza_margherita'),
  ('hot dog', 'hot_dog'),
  ('loaded fries', 'loaded_fries'),
  ('chapati roll', 'chapati_roll'),
  ('taco', 'taco'),
  ('pasta alfredo', 'pasta_alfredo'),
  ('باستا الفريدو', 'pasta_alfredo'),
  ('fried rice', 'fried_rice'),
  ('beef with vegetables', 'beef_broccoli'),
  ('thai green or red curry', 'thai_curry'),
  ('dumplings', 'dumplings'),
  ('دمبلنغ', 'dumplings'),
  ('grilled chicken salad', 'chicken_salad'),
  ('سلطه دجاج مشوي', 'chicken_salad'),
  ('cupcake', 'cupcake'),
  ('doughnut', 'doughnut'),
  ('bombay mix', 'bombay_mix'),
  ('ice cream bar', 'ice_cream_bar'),
  ('garlic sauce', 'garlic_sauce'),
  ('tahini sauce', 'tahini_sauce'),
  ('صلصه الطحينه', 'tahini_sauce'),
  ('mahyawa', 'mahyawa'),
  ('coconut milk', 'coconut_milk'),
  ('lamb lean', 'meat_raw'),
  ('لحم غنم هبر', 'meat_raw'),
  ('bubble tea', 'bubble_tea'),
  ('شاي الفقاعات', 'bubble_tea'),
  ('flavoured latte', 'latte_caramel'),
  ('لاتيه بنكهه', 'latte_caramel'),
  ('berry cordial', 'cordial_berry'),
  ('lemon with mint', 'lemon_mint'),
  ('protein drink', 'protein_drink'),
  ('مشروب بروتين', 'protein_drink');
