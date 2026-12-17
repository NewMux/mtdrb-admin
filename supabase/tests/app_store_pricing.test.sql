-- Tests for 20261222090000_one_gym_plan_yearly_tracking.sql: a gym's App Store
-- plan has no location limit, and personal tracking is a yearly subscription
-- that ends with its paid year.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/app_store_pricing.test.sql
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

CREATE FUNCTION test.as_service() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
END;
$$;

CREATE FUNCTION test.status(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM test.become(p_user);
  RETURN public.portal_tracking_status(current_date);
END;
$$;

CREATE FUNCTION test.add_branch(p_tenant uuid, p_name text) RETURNS void
LANGUAGE sql AS $$
  INSERT INTO public.branches (tenant_id, name) VALUES (p_tenant, p_name);
$$;

-- --------------------------------------------------------------------------
-- Fixtures
--   Apple Gym: the App Store plan (admin a1). Paddle Gym: a legacy Paddle
--   Starter for one location (admin a2). New Gym: signed up, no plan (admin a3).
--   Customers: y1 holds a paid year, y2's year ran out, y3's renewal failed and
--   is inside Apple's grace period, o1 bought the old one-time unlock (no expiry).
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@apple-gym.dev'),
  ('00000000-0000-0000-0000-0000000000a2', 'admin@paddle-gym.dev'),
  ('00000000-0000-0000-0000-0000000000a3', 'admin@new-gym.dev'),
  ('00000000-0000-0000-0000-0000000000c1', 'y1@mail.dev'),
  ('00000000-0000-0000-0000-0000000000c2', 'y2@mail.dev'),
  ('00000000-0000-0000-0000-0000000000c3', 'y3@mail.dev'),
  ('00000000-0000-0000-0000-0000000000c4', 'o1@mail.dev');

INSERT INTO public.tenants (id, name, kind) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'Apple Gym', 'gym'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'Paddle Gym', 'gym'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', 'New Gym', 'gym');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'admin'),
  ('00000000-0000-0000-0000-0000000000a2', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'admin'),
  ('00000000-0000-0000-0000-0000000000a3', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', 'admin');

SELECT test.as_service();
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end, extra_locations) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'active', 'pro', 24.99, 'USD', 'apple', 'revenuecat:a1', now() + interval '20 days', 0),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'active', 'starter', 24.99, 'USD', 'paddle', 'sub_paddle', now() + interval '20 days', 0);
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id, purchased_at, expires_at) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'tracking', 'active', 'mtdrb_tracking_annual', now() - interval '30 days', now() + interval '335 days'),
  ('00000000-0000-0000-0000-0000000000c2', 'tracking', 'active', 'mtdrb_tracking_annual', now() - interval '370 days', now() - interval '5 days'),
  ('00000000-0000-0000-0000-0000000000c3', 'tracking', 'active', 'mtdrb_tracking_annual', now() - interval '366 days', now() + interval '10 days'),
  ('00000000-0000-0000-0000-0000000000c4', 'tracking', 'active', 'mtdrb_tracking_lifetime', now() - interval '60 days', NULL);
RESET ROLE;

-- ==========================================================================
-- 1. Locations: the App Store plan includes all of them
-- ==========================================================================
SELECT test.ok(public.tenant_location_limit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1') IS NULL, 'an App Store gym has no location limit');
SELECT test.ok(public.tenant_location_limit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2') = 1, 'a legacy Paddle Starter keeps its one location');
SELECT test.ok(public.tenant_location_limit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3') = 1, 'a new gym without a plan keeps its one location');

-- An App Store row that still says extra_locations (written before this change) is not limited either.
SELECT test.as_service();
UPDATE public.platform_subscriptions SET extra_locations = 2, plan_tier = 'starter' WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
RESET ROLE;
SELECT test.ok(public.tenant_location_limit('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1') IS NULL, 'an older App Store row is not limited either');

-- The gym's admin adds locations through the API, past the old limits.
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.add_branch('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'Manama');
SELECT test.add_branch('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'Riffa');
SELECT test.add_branch('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'Muharraq');
SELECT test.add_branch('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'Isa Town');
SELECT test.add_branch('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'Hamad Town');
SELECT test.ok((SELECT count(*) FROM public.branches WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1') = 5, 'an App Store gym adds five locations');
SELECT test.ok((public.get_location_usage() ->> 'limit') IS NULL, 'the Branches page is told there is no limit');
SELECT test.ok((public.get_location_usage() ->> 'billing_provider') = 'apple', 'and that Apple bills the plan');
RESET ROLE;

-- The legacy Paddle gym is still held to what Paddle bills.
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.add_branch('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'Main');
SELECT test.expect_err($q$SELECT test.add_branch('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'Second')$q$,
                       'LC001', 'location_limit_reached', 'a legacy Paddle gym still needs a paid extra location');
RESET ROLE;

-- ==========================================================================
-- 2. Personal tracking lasts as long as the paid year
-- ==========================================================================
SELECT test.ok((test.status('00000000-0000-0000-0000-0000000000c1') ->> 'via') = 'purchase', 'a paid year unlocks the tracker');
SELECT test.ok((test.status('00000000-0000-0000-0000-0000000000c2') ->> 'unlocked') = 'false', 'a year that ran out locks it, even before a webhook says so');
SELECT test.ok((test.status('00000000-0000-0000-0000-0000000000c3') ->> 'via') = 'purchase', 'inside the billing grace period it stays open');
SELECT test.ok((test.status('00000000-0000-0000-0000-0000000000c4') ->> 'via') = 'purchase', 'a purchase with no expiry stays open');
RESET ROLE;

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_food_add(current_date, 'lunch', 'Machboos', 650);
SELECT test.ok(jsonb_array_length(public.portal_fitness_day(current_date) -> 'food') = 1, 'a subscriber logs food');
RESET ROLE;

SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err($q$SELECT public.portal_food_add(current_date, 'lunch', 'Machboos', 650)$q$,
                       '42501', 'personal tracker subscription', 'a lapsed subscriber cannot add food');
RESET ROLE;

-- The year ends: the subscriber keeps their entries and can still correct and delete them.
SELECT test.as_service();
UPDATE public.app_entitlements SET expires_at = now() - interval '1 minute' WHERE user_id = '00000000-0000-0000-0000-0000000000c1';
RESET ROLE;
SELECT test.ok((test.status('00000000-0000-0000-0000-0000000000c1') ->> 'unlocked') = 'false', 'the tracker locks when the year ends');
SELECT test.expect_err($q$SELECT public.portal_food_add(current_date, 'dinner', 'Soup', 200)$q$,
                       '42501', 'personal tracker subscription', 'after the year, nothing new is logged');
SELECT test.ok(jsonb_array_length(public.portal_fitness_day(current_date) -> 'food') = 1, 'but the old entry is still there to read');
RESET ROLE;

-- A renewal moves the date on and opens it again.
SELECT test.as_service();
UPDATE public.app_entitlements SET expires_at = now() + interval '365 days' WHERE user_id = '00000000-0000-0000-0000-0000000000c1';
RESET ROLE;
SELECT test.ok((test.status('00000000-0000-0000-0000-0000000000c1') ->> 'unlocked') = 'true', 'a renewal opens it again');
RESET ROLE;

-- Nobody can give themselves a longer year.
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err($q$UPDATE public.app_entitlements SET expires_at = now() + interval '10 years' WHERE user_id = auth.uid()$q$,
                       '42501', NULL, 'the purchases table is closed to its owner');
RESET ROLE;

DO $$
DECLARE
  v_n integer;
BEGIN
  SELECT n INTO v_n FROM test.counter;
  RAISE NOTICE 'ALL PASSED: % checks', v_n;
END;
$$;

ROLLBACK;
