-- A city typed as both "Dubai" and "dubai" is one entry in the marketplace's list, named by
-- whichever sorts first. Which that is depended on the database's language settings: some
-- put "dubai" first and showed it in lower case. Sorting by character code puts the
-- capital first everywhere.

BEGIN;

-- Same as in the marketplace storefront migration, except COLLATE "C".
CREATE OR REPLACE FUNCTION public.marketplace_cities(p_country text DEFAULT NULL)
RETURNS TABLE (country_code text, city text, listings bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.country_code, min(btrim(p.city) COLLATE "C"), count(*)
  FROM public.marketplace_profiles AS p
  WHERE p.published
    AND NULLIF(btrim(COALESCE(p.city, '')), '') IS NOT NULL
    AND (p_country IS NULL OR p.country_code = upper(btrim(p_country)))
    AND public.marketplace_is_listed(p.tenant_id)
  GROUP BY p.country_code, lower(btrim(p.city))
  ORDER BY count(*) DESC, min(btrim(p.city) COLLATE "C")
  LIMIT 60;
$$;

COMMIT;
