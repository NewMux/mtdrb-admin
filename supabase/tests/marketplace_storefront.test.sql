-- Tests for 20261212090000_marketplace_storefront.sql: listing photos and offer,
-- the marketplace-media bucket, member ratings, and the richer search.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/marketplace_storefront.test.sql
-- Everything runs in one transaction that is rolled back.

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO PUBLIC;
CREATE TABLE test.counter (n integer NOT NULL);
INSERT INTO test.counter VALUES (0);
GRANT ALL ON test.counter TO PUBLIC;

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

-- --------------------------------------------------------------------------
-- Fixtures (tenant ids are v4 UUIDs: storage_tenant_id() only accepts those)
--   Alpha Gym (Dubai)    - entitled, admin a1, employee a2 (also a linked member)
--   Bravo Gym (Dubai)    - entitled, admin b1
--   Cobalt Gym (Sharjah) - not entitled (no subscription)
--   Delta PT  (dubai)    - entitled trainer business, listed but unpublished
--   customers c1..c4: c1-c3 linked members of Alpha, c4 linked to nothing
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000a2', 'employee@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000b1', 'admin@bravo.dev'),
  ('00000000-0000-0000-0000-0000000000d1', 'delta@coach.dev'),
  ('00000000-0000-0000-0000-0000000000c1', 'c1@mail.dev'),
  ('00000000-0000-0000-0000-0000000000c2', 'c2@mail.dev'),
  ('00000000-0000-0000-0000-0000000000c3', 'c3@mail.dev'),
  ('00000000-0000-0000-0000-0000000000c4', 'c4@mail.dev');

INSERT INTO public.tenants (id, name, kind) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Alpha Gym', 'gym'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Bravo Gym', 'gym'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Cobalt Gym', 'gym'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Delta PT', 'trainer');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin'),
  ('00000000-0000-0000-0000-0000000000a2', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'employee'),
  ('00000000-0000-0000-0000-0000000000b1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'admin'),
  ('00000000-0000-0000-0000-0000000000d1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'admin');
INSERT INTO public.gym_settings (tenant_id, currency) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'AED'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'AED'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'AED'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'AED');
SELECT test.as_service();
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'active', 'pro', 89, 'USD', 'paddle', 'sub_a', now() + interval '20 days'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'active', 'pro', 89, 'USD', 'paddle', 'sub_b', now() + interval '20 days'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'active', 'pro', 30, 'USD', 'apple', 'rc_d', now() + interval '20 days');

INSERT INTO public.plans (id, tenant_id, name, price, duration, status) VALUES
  ('b0000000-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Monthly', 299, 30, 'active'),
  ('b0000000-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Day pass', 45, 1, 'active'),
  ('b0000000-0000-0000-0000-000000000003', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Monthly', 199, 30, 'active');

INSERT INTO public.marketplace_profiles (tenant_id, published, headline, city, country_code, offers_online, created_at) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', true,  'Strength gym', 'Dubai',   'AE', false, now() - interval '90 days'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', true,  'Boxing gym',   'Dubai',   'AE', false, now() - interval '2 days'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', true,  'Not paying',   'Sharjah', 'AE', false, now()),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', false, 'Coach',        'dubai',   'AE', true,  now());

INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, user_id) VALUES
  ('11111111-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'C', 'One',   'c1@mail.dev', 'Monthly', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000c1'),
  ('11111111-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'C', 'Two',   'c2@mail.dev', 'Monthly', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000c2'),
  ('11111111-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'C', 'Three', 'c3@mail.dev', 'Monthly', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000c3'),
  ('11111111-0000-0000-0000-000000000009', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Staff', 'Self', 'employee@alpha.dev', 'Monthly', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000a2');
RESET ROLE;

-- ==========================================================================
-- 1. Photos and offer on the listing
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
UPDATE public.marketplace_profiles
SET offer = '  First week free  ',
    cover_path = 'listings/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cover-1.jpg',
    logo_path = 'listings/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/logo-1.png'
WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SELECT test.ok((SELECT offer FROM public.marketplace_profiles WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = 'First week free', 'the offer is trimmed');
SELECT test.ok((SELECT cover_path IS NOT NULL AND logo_path IS NOT NULL FROM public.marketplace_profiles WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'an admin points the listing at their own uploads');
SELECT test.expect_err($q$UPDATE public.marketplace_profiles SET cover_path = 'listings/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/cover.jpg' WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$q$, '22023', 'cover photo', 'not at another business''s photo');
SELECT test.expect_err($q$UPDATE public.marketplace_profiles SET logo_path = 'https://example.com/logo.png' WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$q$, '22023', 'logo', 'nor at an outside URL');
SELECT test.expect_err($q$UPDATE public.marketplace_profiles SET cover_path = 'listings/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/../x.jpg' WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$q$, '22023', 'cover photo', 'nor up a folder');
SELECT test.expect_err($q$UPDATE public.marketplace_profiles SET offer = repeat('x', 61) WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$q$, '23514', NULL, 'an offer is at most 60 characters');
UPDATE public.marketplace_profiles SET offer = '   ' WHERE tenant_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.marketplace_profiles WHERE tenant_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'), 'and only their own listing (RLS hides Bravo)');

SELECT test.become('00000000-0000-0000-0000-0000000000a2');
UPDATE public.marketplace_profiles SET offer = 'Employee offer' WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SELECT test.ok((SELECT offer FROM public.marketplace_profiles WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = 'First week free', 'an employee cannot change the offer');

-- ==========================================================================
-- 2. The marketplace-media bucket
-- ==========================================================================
RESET ROLE;
SELECT test.ok((SELECT public AND file_size_limit = 5242880 AND allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp']
                FROM storage.buckets WHERE id = 'marketplace-media'), 'the bucket is public, 5 MB, photos only');

SELECT test.become('00000000-0000-0000-0000-0000000000a1');
INSERT INTO storage.objects (bucket_id, name) VALUES ('marketplace-media', 'listings/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cover-1.jpg');
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'marketplace-media') = 1, 'an admin uploads to and sees their own folder');
SELECT test.expect_err($q$INSERT INTO storage.objects (bucket_id, name) VALUES ('marketplace-media', 'listings/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/x.jpg')$q$, '42501', NULL, 'not into another business''s folder');
SELECT test.expect_err($q$INSERT INTO storage.objects (bucket_id, name) VALUES ('marketplace-media', 'other/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/x.jpg')$q$, '42501', NULL, 'nor outside listings/');

SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_err($q$INSERT INTO storage.objects (bucket_id, name) VALUES ('marketplace-media', 'listings/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/y.jpg')$q$, '42501', NULL, 'an employee cannot upload');
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'marketplace-media') = 0, 'nor list the folder');
DELETE FROM storage.objects WHERE bucket_id = 'marketplace-media';

SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'marketplace-media') = 0, 'another admin cannot list it');

SELECT test.become_anon();
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'marketplace-media') = 0, 'anon cannot list the bucket');
SELECT test.expect_err($q$INSERT INTO storage.objects (bucket_id, name) VALUES ('marketplace-media', 'listings/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/z.jpg')$q$, '42501', NULL, 'anon cannot upload');

SELECT test.become('00000000-0000-0000-0000-0000000000a1');
DELETE FROM storage.objects WHERE bucket_id = 'marketplace-media';
RESET ROLE;
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'marketplace-media') = 0, 'an employee''s delete did nothing; the admin''s removed it');

-- ==========================================================================
-- 3. Ratings
-- ==========================================================================
SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.portal_rate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 5)$q$, '42501', NULL, 'anon cannot rate');

SELECT test.become('00000000-0000-0000-0000-0000000000c4');
SELECT test.expect_err($q$SELECT public.portal_rate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 5)$q$, '42501', 'customers', 'someone who is not a customer cannot rate');
SELECT test.ok((public.marketplace_profile('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') ->> 'viewer_can_rate')::boolean = false, 'and the profile says so');

SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_err($q$SELECT public.portal_rate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 5)$q$, '42501', 'customers', 'staff cannot rate their own business, even when linked as a member');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err($q$SELECT public.portal_rate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 0)$q$, '22023', '1 to 5', 'zero stars is refused');
SELECT test.expect_err($q$SELECT public.portal_rate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 6)$q$, '22023', '1 to 5', 'six stars is refused');
SELECT test.expect_err($q$SELECT public.portal_rate('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 5)$q$, '42501', 'customers', 'a customer cannot rate a business they don''t belong to');
SELECT test.ok((public.portal_rate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 5) ->> 'rating_count')::int = 1, 'a linked customer rates');
SELECT test.ok((public.marketplace_profile('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') ->> 'rating_avg') IS NULL, 'one rating publishes no average');
SELECT test.ok((public.marketplace_profile('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') ->> 'viewer_rating')::int = 5
           AND (public.marketplace_profile('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') ->> 'viewer_can_rate')::boolean, 'the customer sees their own rating');
SELECT test.expect_err($q$SELECT * FROM public.marketplace_ratings$q$, '42501', NULL, 'the ratings table is not readable from the browser');
SELECT test.expect_err($q$INSERT INTO public.marketplace_ratings (tenant_id, user_id, rating) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '00000000-0000-0000-0000-0000000000c1', 5)$q$, '42501', NULL, 'nor writable');

SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT public.portal_rate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 4);
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT test.ok((public.portal_rate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 3) ->> 'rating_avg')::numeric = 4.0, 'three ratings publish an average (5, 4, 3)');
SELECT test.ok((public.portal_rate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 4) ->> 'rating_avg')::numeric = 4.3, 'changing a rating replaces it (5, 4, 4)');

SELECT test.become_anon();
SELECT test.ok((SELECT rating_avg = 4.3 AND rating_count = 3 FROM public.marketplace_search(p_query := 'Alpha')), 'search shows the average and count to anyone');
SELECT test.ok((public.marketplace_profile('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') ->> 'viewer_rating') IS NULL
           AND (public.marketplace_profile('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') ->> 'viewer_can_rate')::boolean = false, 'anon sees no viewer rating');

-- The admin's own summary.
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok((public.marketplace_my_ratings() -> 'by_stars') = '[1, 2, 0, 0, 0]'::jsonb, 'the admin sees the split by stars, five first');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_err($q$SELECT public.marketplace_my_ratings()$q$, '42501', 'admin', 'an employee cannot');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok((public.marketplace_my_ratings() ->> 'rating_count')::int = 0 AND (public.marketplace_my_ratings() -> 'by_stars') = 'null'::jsonb, 'another admin sees only their own (none)');

-- Taking a rating back, and a deleted account taking theirs with it.
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT test.ok((public.portal_rate('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', NULL) ->> 'rating_count')::int = 2, 'NULL takes the rating back');
RESET ROLE;
DELETE FROM auth.users WHERE id = '00000000-0000-0000-0000-0000000000c2';
SELECT test.ok((SELECT count(*) FROM public.marketplace_ratings) = 1, 'deleting an account deletes its ratings');

-- ==========================================================================
-- 4. Search, sorting and cities
-- ==========================================================================
SELECT test.become_anon();
SELECT test.ok((SELECT array_agg(name ORDER BY name) FROM public.marketplace_search()) = ARRAY['Alpha Gym', 'Bravo Gym'], 'only published, entitled listings');
SELECT test.ok((SELECT price_from FROM public.marketplace_search(p_query := 'Alpha')) = 45, 'price_from falls back to the cheapest active plan');
SELECT test.ok((SELECT cover_path FROM public.marketplace_search(p_query := 'Alpha')) = 'listings/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cover-1.jpg'
           AND (SELECT offer FROM public.marketplace_search(p_query := 'Alpha')) = 'First week free', 'search returns the photo and offer');
SELECT test.ok((SELECT array_agg(name) FROM public.marketplace_search(p_offers := true)) = ARRAY['Alpha Gym'], 'offers only');
SELECT test.ok((SELECT array_agg(name) FROM public.marketplace_search(p_sort := 'newest')) = ARRAY['Bravo Gym', 'Alpha Gym'], 'newest first');
SELECT test.ok((SELECT array_agg(name) FROM public.marketplace_search(p_sort := 'price')) = ARRAY['Alpha Gym', 'Bravo Gym'], 'cheapest first (45 before 199)');
SELECT test.ok((SELECT array_agg(name) FROM public.marketplace_search(p_sort := 'rating')) = ARRAY['Alpha Gym', 'Bravo Gym'], 'rated before unrated');
SELECT test.ok((SELECT count(*) FROM public.marketplace_search(p_sort := 'recommended')) = 2, 'recommended returns everyone');
SELECT test.expect_err($q$SELECT * FROM public.marketplace_search(p_sort := 'random')$q$, '22023', 'sort', 'an unknown sort is refused');
SELECT test.ok((SELECT array_agg(name) FROM public.marketplace_search(p_city := 'dubai')) = ARRAY['Alpha Gym', 'Bravo Gym'] OR
               (SELECT array_agg(name) FROM public.marketplace_search(p_city := 'dubai')) = ARRAY['Bravo Gym', 'Alpha Gym'], 'city matches without case');

SELECT test.ok((SELECT array_agg(city || ':' || listings) FROM public.marketplace_cities()) = ARRAY['Dubai:2'], 'cities: listed only, counted');
SELECT test.ok((SELECT count(*) FROM public.marketplace_cities('BH')) = 0, 'cities by country');

-- Publishing Delta (city "dubai" in lower case) groups it with Dubai.
RESET ROLE;
UPDATE public.marketplace_profiles SET published = true WHERE tenant_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
SELECT test.become_anon();
SELECT test.ok((SELECT array_agg(city || ':' || listings) FROM public.marketplace_cities()) = ARRAY['Dubai:3'], 'cities group case-insensitively');
SELECT test.ok((SELECT array_agg(name) FROM public.marketplace_search(p_online := true)) = ARRAY['Delta PT'], 'online filter still works');

-- ==========================================================================
-- 5. Privileges
-- ==========================================================================
RESET ROLE;
SELECT test.ok(NOT has_function_privilege('anon', 'public.portal_rate(uuid, integer)', 'EXECUTE')
           AND has_function_privilege('authenticated', 'public.portal_rate(uuid, integer)', 'EXECUTE'), 'portal_rate: signed-in only');
SELECT test.ok(NOT has_function_privilege('anon', 'public.marketplace_my_ratings()', 'EXECUTE'), 'marketplace_my_ratings: not anon');
SELECT test.ok(has_function_privilege('anon', 'public.marketplace_search(text, text, text, text, text, boolean, integer, integer, text, boolean)', 'EXECUTE')
           AND has_function_privilege('anon', 'public.marketplace_cities(text)', 'EXECUTE')
           AND has_function_privilege('anon', 'public.marketplace_profile(uuid)', 'EXECUTE'), 'the marketplace reads stay public');
SELECT test.ok(NOT has_function_privilege('authenticated', 'public.marketplace_rating_stats(uuid)', 'EXECUTE')
           AND NOT has_function_privilege('anon', 'public.marketplace_rating_stats(uuid)', 'EXECUTE')
           AND NOT has_function_privilege('authenticated', 'public.marketplace_can_rate(uuid)', 'EXECUTE'), 'the helpers are internal');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'marketplace_search' AND pronamespace = 'public'::regnamespace AND pronargs = 8), 'the old search signature is gone');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
