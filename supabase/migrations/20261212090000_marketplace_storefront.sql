-- ============================================================================
-- MTDRB Go marketplace storefront: listing photos, an offer line, member
-- ratings, and a search that can sort and filter on them.
--
--   1. marketplace_profiles gets cover_path, logo_path (files in the public
--      marketplace-media bucket, under listings/<tenant id>/) and offer.
--   2. The marketplace-media bucket: admins write their own folder only.
--   3. marketplace_ratings: 1-5 stars from customers whose account is linked to
--      a member row of that business (never staff of it). Written only through
--      portal_rate(); the table has no browser privileges at all. Averages are
--      published only from three ratings up, so no single customer's rating can
--      be read off a listing.
--   4. marketplace_search() is replaced (new parameters and columns, so it has
--      to be dropped first), marketplace_profile() returns the new fields, and
--      marketplace_cities() lists where listed businesses are.
--
-- Everything returned to anon here is public by design: photos, offer, rating
-- average and count. No member, invoice or contact data.
-- ============================================================================

BEGIN;

-- --------------------------------------------------------------------------
-- 1. Listing photos and offer
-- --------------------------------------------------------------------------

ALTER TABLE public.marketplace_profiles
  ADD COLUMN IF NOT EXISTS cover_path text,
  ADD COLUMN IF NOT EXISTS logo_path text,
  ADD COLUMN IF NOT EXISTS offer text;

ALTER TABLE public.marketplace_profiles DROP CONSTRAINT IF EXISTS marketplace_profiles_offer_length;
ALTER TABLE public.marketplace_profiles
  ADD CONSTRAINT marketplace_profiles_offer_length CHECK (offer IS NULL OR length(offer) <= 60);

CREATE OR REPLACE FUNCTION public.marketplace_profiles_touch()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  NEW.specialties := ARRAY(SELECT DISTINCT left(btrim(s), 40) FROM unnest(NEW.specialties) AS s WHERE btrim(s) <> '');
  NEW.languages := ARRAY(SELECT DISTINCT left(btrim(s), 40) FROM unnest(NEW.languages) AS s WHERE btrim(s) <> '');
  NEW.offer := NULLIF(btrim(COALESCE(NEW.offer, '')), '');
  NEW.cover_path := NULLIF(btrim(COALESCE(NEW.cover_path, '')), '');
  NEW.logo_path := NULLIF(btrim(COALESCE(NEW.logo_path, '')), '');

  -- A listing may only point at its own uploads.
  IF NEW.cover_path IS NOT NULL AND (
       NEW.cover_path !~ '^listings/[0-9a-fA-F-]{36}/[A-Za-z0-9._-]{1,120}$'
       OR public.storage_tenant_id(NEW.cover_path) IS DISTINCT FROM NEW.tenant_id) THEN
    RAISE EXCEPTION 'The cover photo must be one of this business''s uploads' USING ERRCODE = '22023';
  END IF;
  IF NEW.logo_path IS NOT NULL AND (
       NEW.logo_path !~ '^listings/[0-9a-fA-F-]{36}/[A-Za-z0-9._-]{1,120}$'
       OR public.storage_tenant_id(NEW.logo_path) IS DISTINCT FROM NEW.tenant_id) THEN
    RAISE EXCEPTION 'The logo must be one of this business''s uploads' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

-- --------------------------------------------------------------------------
-- 2. The marketplace-media bucket. Public, so the app shows photos by their
--    public URL with no policy needed for reading. Admins may list their own
--    folder (Supabase needs SELECT to remove a file) but nobody can list the
--    bucket, so photos of unpublished listings are not discoverable.
-- --------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('marketplace-media', 'marketplace-media', true, 5242880,
        ARRAY['image/jpeg', 'image/png', 'image/webp']::text[])
ON CONFLICT (id) DO UPDATE
SET public = true,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Tenant admins can see their marketplace photos" ON storage.objects;
DROP POLICY IF EXISTS "Tenant admins can upload marketplace photos" ON storage.objects;
DROP POLICY IF EXISTS "Tenant admins can update marketplace photos" ON storage.objects;
DROP POLICY IF EXISTS "Tenant admins can delete marketplace photos" ON storage.objects;

CREATE POLICY "Tenant admins can see their marketplace photos"
ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'marketplace-media'
  AND (storage.foldername(name))[1] = 'listings'
  AND public.storage_tenant_id(name) = public.get_user_tenant_id()
  AND public.has_tenant_role(public.get_user_tenant_id(), 'admin')
);

CREATE POLICY "Tenant admins can upload marketplace photos"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'marketplace-media'
  AND (storage.foldername(name))[1] = 'listings'
  AND public.storage_tenant_id(name) = public.get_user_tenant_id()
  AND public.has_tenant_role(public.get_user_tenant_id(), 'admin')
);

CREATE POLICY "Tenant admins can update marketplace photos"
ON storage.objects FOR UPDATE TO authenticated
USING (
  bucket_id = 'marketplace-media'
  AND (storage.foldername(name))[1] = 'listings'
  AND public.storage_tenant_id(name) = public.get_user_tenant_id()
  AND public.has_tenant_role(public.get_user_tenant_id(), 'admin')
)
WITH CHECK (
  bucket_id = 'marketplace-media'
  AND (storage.foldername(name))[1] = 'listings'
  AND public.storage_tenant_id(name) = public.get_user_tenant_id()
  AND public.has_tenant_role(public.get_user_tenant_id(), 'admin')
);

CREATE POLICY "Tenant admins can delete marketplace photos"
ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'marketplace-media'
  AND (storage.foldername(name))[1] = 'listings'
  AND public.storage_tenant_id(name) = public.get_user_tenant_id()
  AND public.has_tenant_role(public.get_user_tenant_id(), 'admin')
);

-- --------------------------------------------------------------------------
-- 3. Ratings
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.marketplace_ratings (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_marketplace_ratings_user ON public.marketplace_ratings (user_id);

ALTER TABLE public.marketplace_ratings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.marketplace_ratings FROM PUBLIC, anon, authenticated;

-- Published figures for one business: the count always, the average only from
-- three ratings up.
CREATE OR REPLACE FUNCTION public.marketplace_rating_stats(p_tenant_id uuid)
RETURNS TABLE (rating_avg numeric, rating_count integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN count(*) >= 3 THEN round(avg(r.rating)::numeric, 1) END,
         count(*)::integer
  FROM public.marketplace_ratings AS r
  WHERE r.tenant_id = p_tenant_id;
$$;

-- Whether the signed-in user may rate this business: a linked customer, not
-- staff of it.
CREATE OR REPLACE FUNCTION public.marketplace_can_rate(p_tenant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (SELECT auth.uid()) IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.members AS m
                 WHERE m.tenant_id = p_tenant_id AND m.user_id = (SELECT auth.uid()))
     AND NOT EXISTS (SELECT 1 FROM public.memberships AS s
                     WHERE s.tenant_id = p_tenant_id AND s.user_id = (SELECT auth.uid()));
$$;

-- Rate a business 1-5, or pass NULL to take the rating back.
CREATE OR REPLACE FUNCTION public.portal_rate(p_tenant_id uuid, p_rating integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_stats record;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  IF p_rating IS NOT NULL AND (p_rating < 1 OR p_rating > 5) THEN
    RAISE EXCEPTION 'A rating is 1 to 5 stars' USING ERRCODE = '22023';
  END IF;
  IF NOT public.marketplace_can_rate(p_tenant_id) THEN
    RAISE EXCEPTION 'Only their customers can rate them' USING ERRCODE = '42501';
  END IF;
  IF NOT public.check_rate_limit('rate:' || v_user::text, 30, 3600) THEN
    RAISE EXCEPTION 'Too many attempts, try again later' USING ERRCODE = '54000';
  END IF;

  IF p_rating IS NULL THEN
    DELETE FROM public.marketplace_ratings WHERE tenant_id = p_tenant_id AND user_id = v_user;
  ELSE
    INSERT INTO public.marketplace_ratings AS r (tenant_id, user_id, rating)
    VALUES (p_tenant_id, v_user, p_rating)
    ON CONFLICT (tenant_id, user_id) DO UPDATE SET rating = EXCLUDED.rating, updated_at = now();
  END IF;

  SELECT * INTO v_stats FROM public.marketplace_rating_stats(p_tenant_id);
  RETURN jsonb_build_object('rating_avg', v_stats.rating_avg, 'rating_count', v_stats.rating_count,
                            'viewer_rating', p_rating);
END;
$$;

-- The staff view of their own ratings (Settings -> Marketplace). Same rule as
-- the public figures: the split by stars only from three ratings up.
CREATE OR REPLACE FUNCTION public.marketplace_my_ratings()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
  v_stats record;
  v_split jsonb;
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'admin') THEN
    RAISE EXCEPTION 'Only an admin can see this' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_stats FROM public.marketplace_rating_stats(v_tenant);
  IF v_stats.rating_count >= 3 THEN
    SELECT jsonb_agg(COALESCE((SELECT count(*) FROM public.marketplace_ratings AS r
                               WHERE r.tenant_id = v_tenant AND r.rating = star), 0) ORDER BY star DESC)
      INTO v_split
    FROM generate_series(1, 5) AS star;
  END IF;
  RETURN jsonb_build_object('rating_avg', v_stats.rating_avg, 'rating_count', v_stats.rating_count,
                            'by_stars', v_split);
END;
$$;

-- --------------------------------------------------------------------------
-- 4. Search, profile and cities
-- --------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.marketplace_search(text, text, text, text, text, boolean, integer, integer);

CREATE FUNCTION public.marketplace_search(
  p_query text DEFAULT NULL,
  p_kind text DEFAULT NULL,
  p_country text DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_specialty text DEFAULT NULL,
  p_online boolean DEFAULT NULL,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0,
  p_sort text DEFAULT 'recommended',
  p_offers boolean DEFAULT NULL
)
RETURNS TABLE (
  tenant_id uuid,
  kind text,
  name text,
  headline text,
  city text,
  country_code text,
  specialties text[],
  price_from numeric,
  currency text,
  offers_in_person boolean,
  offers_online boolean,
  accepting_clients boolean,
  plan_count bigint,
  cover_path text,
  logo_path text,
  offer text,
  rating_avg numeric,
  rating_count integer,
  listed_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_query text := NULLIF(btrim(COALESCE(p_query, '')), '');
  v_pattern text;
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
  v_offset integer := LEAST(GREATEST(COALESCE(p_offset, 0), 0), 1000);
  v_sort text := COALESCE(p_sort, 'recommended');
BEGIN
  IF p_kind IS NOT NULL AND p_kind NOT IN ('gym', 'trainer') THEN
    RAISE EXCEPTION 'Unknown kind' USING ERRCODE = '22023';
  END IF;
  IF v_sort NOT IN ('recommended', 'rating', 'newest', 'price') THEN
    RAISE EXCEPTION 'Unknown sort' USING ERRCODE = '22023';
  END IF;
  IF v_query IS NOT NULL THEN
    v_pattern := '%' || replace(replace(replace(left(v_query, 80), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  RETURN QUERY
    WITH listed AS (
      SELECT t.id, t.kind, t.name, p.headline, p.city, p.country_code, p.specialties,
             COALESCE(p.price_from,
                      (SELECT min(pl.price) FROM public.plans AS pl
                        WHERE pl.tenant_id = t.id AND pl.status = 'active' AND p.show_plans)) AS price_from,
             COALESCE(p.currency, g.currency) AS currency,
             p.offers_in_person, p.offers_online, p.accepting_clients,
             (SELECT count(*) FROM public.plans AS pl
               WHERE pl.tenant_id = t.id AND pl.status = 'active' AND p.show_plans) AS plan_count,
             p.cover_path, p.logo_path, p.offer,
             st.rating_avg, st.rating_count,
             p.created_at AS listed_at, p.updated_at
      FROM public.marketplace_profiles AS p
      JOIN public.tenants AS t ON t.id = p.tenant_id
      LEFT JOIN public.gym_settings AS g ON g.tenant_id = t.id
      CROSS JOIN LATERAL public.marketplace_rating_stats(t.id) AS st
      WHERE p.published
        AND public.marketplace_is_listed(t.id)
        AND (p_kind IS NULL OR t.kind = p_kind)
        AND (p_country IS NULL OR p.country_code = upper(btrim(p_country)))
        AND (p_city IS NULL OR lower(p.city) = lower(btrim(p_city)))
        AND (p_specialty IS NULL OR EXISTS (
              SELECT 1 FROM unnest(p.specialties) AS s WHERE lower(s) = lower(btrim(p_specialty))))
        AND (p_online IS NULL OR (p_online AND p.offers_online) OR (NOT p_online AND p.offers_in_person))
        AND (p_offers IS NOT TRUE OR p.offer IS NOT NULL)
        AND (v_pattern IS NULL
             OR t.name ILIKE v_pattern
             OR p.headline ILIKE v_pattern
             OR p.city ILIKE v_pattern
             OR array_to_string(p.specialties, ' ') ILIKE v_pattern)
    )
    SELECT l.id, l.kind, l.name, l.headline, l.city, l.country_code, l.specialties, l.price_from,
           l.currency, l.offers_in_person, l.offers_online, l.accepting_clients, l.plan_count,
           l.cover_path, l.logo_path, l.offer, l.rating_avg, l.rating_count, l.listed_at
    FROM listed AS l
    ORDER BY
      CASE WHEN v_sort = 'recommended' THEN l.accepting_clients END DESC,
      CASE WHEN v_sort = 'recommended' THEN COALESCE(l.rating_avg, 0) * ln(1 + l.rating_count) END DESC,
      CASE WHEN v_sort = 'recommended' THEN (l.cover_path IS NOT NULL) END DESC,
      CASE WHEN v_sort = 'rating' THEN l.rating_avg END DESC NULLS LAST,
      CASE WHEN v_sort = 'rating' THEN l.rating_count END DESC,
      CASE WHEN v_sort = 'newest' THEN l.listed_at END DESC,
      CASE WHEN v_sort = 'price' THEN l.price_from END ASC NULLS LAST,
      l.updated_at DESC, l.id
    LIMIT v_limit OFFSET v_offset;
END;
$$;

CREATE OR REPLACE FUNCTION public.marketplace_profile(p_tenant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_profile public.marketplace_profiles;
  v_tenant public.tenants;
  v_plans jsonb := '[]'::jsonb;
  v_trainers jsonb := '[]'::jsonb;
  v_currency text;
  v_user uuid := (SELECT auth.uid());
  v_is_member boolean := false;
  v_pending boolean := false;
  v_can_rate boolean := false;
  v_my_rating smallint;
  v_stats record;
  v_min_plan numeric;
BEGIN
  IF p_tenant_id IS NULL OR NOT public.marketplace_is_listed(p_tenant_id) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_profile FROM public.marketplace_profiles WHERE tenant_id = p_tenant_id;
  SELECT * INTO v_tenant FROM public.tenants WHERE id = p_tenant_id;
  SELECT g.currency INTO v_currency FROM public.gym_settings AS g WHERE g.tenant_id = p_tenant_id;
  SELECT * INTO v_stats FROM public.marketplace_rating_stats(p_tenant_id);

  IF v_profile.show_plans THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'id', pl.id, 'name', pl.name, 'description', pl.description,
             'price', pl.price, 'duration_days', pl.duration) ORDER BY pl.price, pl.name), '[]'::jsonb),
           min(pl.price)
      INTO v_plans, v_min_plan
    FROM public.plans AS pl
    WHERE pl.tenant_id = p_tenant_id AND pl.status = 'active';
  END IF;

  -- First names and specialties of active trainers only - no contact details.
  IF v_tenant.kind = 'gym' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'first_name', tr.first_name, 'specialties', tr.specialties) ORDER BY tr.first_name), '[]'::jsonb)
      INTO v_trainers
    FROM (SELECT * FROM public.trainers AS x
          WHERE x.tenant_id = p_tenant_id AND x.status = 'active'
          ORDER BY x.first_name LIMIT 24) AS tr;
  END IF;

  IF v_user IS NOT NULL THEN
    v_is_member := EXISTS (SELECT 1 FROM public.members AS m WHERE m.tenant_id = p_tenant_id AND m.user_id = v_user);
    v_pending := EXISTS (SELECT 1 FROM public.join_requests AS j
                         WHERE j.tenant_id = p_tenant_id AND j.user_id = v_user AND j.status = 'pending');
    v_can_rate := public.marketplace_can_rate(p_tenant_id);
    IF v_can_rate THEN
      SELECT r.rating INTO v_my_rating FROM public.marketplace_ratings AS r
      WHERE r.tenant_id = p_tenant_id AND r.user_id = v_user;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'tenant_id', v_tenant.id,
    'kind', v_tenant.kind,
    'name', v_tenant.name,
    'headline', v_profile.headline,
    'bio', v_profile.bio,
    'city', v_profile.city,
    'country_code', v_profile.country_code,
    'specialties', to_jsonb(v_profile.specialties),
    'languages', to_jsonb(v_profile.languages),
    'price_from', COALESCE(v_profile.price_from, v_min_plan),
    'currency', COALESCE(v_profile.currency, v_currency),
    'offers_in_person', v_profile.offers_in_person,
    'offers_online', v_profile.offers_online,
    'accepting_clients', v_profile.accepting_clients,
    'cover_path', v_profile.cover_path,
    'logo_path', v_profile.logo_path,
    'offer', v_profile.offer,
    'rating_avg', v_stats.rating_avg,
    'rating_count', v_stats.rating_count,
    'listed_at', v_profile.created_at,
    'plans', v_plans,
    'trainers', v_trainers,
    'viewer_is_member', v_is_member,
    'viewer_request_pending', v_pending,
    'viewer_can_rate', v_can_rate,
    'viewer_rating', v_my_rating
  );
END;
$$;

-- Where listed businesses are, busiest first, for the app's city picker.
CREATE OR REPLACE FUNCTION public.marketplace_cities(p_country text DEFAULT NULL)
RETURNS TABLE (country_code text, city text, listings bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p.country_code, min(btrim(p.city)), count(*)
  FROM public.marketplace_profiles AS p
  WHERE p.published
    AND NULLIF(btrim(COALESCE(p.city, '')), '') IS NOT NULL
    AND (p_country IS NULL OR p.country_code = upper(btrim(p_country)))
    AND public.marketplace_is_listed(p.tenant_id)
  GROUP BY p.country_code, lower(btrim(p.city))
  ORDER BY count(*) DESC, min(btrim(p.city))
  LIMIT 60;
$$;

-- --------------------------------------------------------------------------
-- 5. Privileges (Supabase grants new functions to anon and authenticated by
--    default, so revoke first and grant back only what is needed).
-- --------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.marketplace_rating_stats(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_can_rate(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_rate(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_my_ratings() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_search(text, text, text, text, text, boolean, integer, integer, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_profile(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_cities(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_profiles_touch() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.marketplace_search(text, text, text, text, text, boolean, integer, integer, text, boolean) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_profile(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_cities(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_rate(uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_my_ratings() TO authenticated;

COMMIT;
