-- Tests for 20261226090000_owner_console_dashboard.sql: the owner console's
-- Dashboard, Money, Growth and usage, and Needs you (stored App Store events,
-- daily snapshots, running costs, hidden items, the error log and checks).
-- Same setup as the other platform tests (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/owner_console_dashboard.test.sql
-- Everything runs in one transaction that is rolled back. now() is the
-- transaction's start, so every fixture's age below is exact.
--
-- Who is who (the last characters of the ids):
--   users    a1 the owner, a2 an allowlisted admin without MFA;
--            b1..b7 the admins of G1..G7; c1 a tracker subscriber, c2 a sandbox
--            tracker, c3 a tracker whose year ended;
--            d1 the admin of NT, d5 of LB (section 3), d2 / d3 of GS1 / GS2
--            (section 4);
--            e1..e4 customers who signed up 26 hours, 12, 20 and 40 days ago;
--            f1..f3 email sign-ups, f4 an Apple sign-up, f5 an invited account;
--            f6 an email sign-up in the last hour, f7 an anonymous and f8 a
--            deleted account (section 4m).
--   tenants  01 G1 App Store gym monthly, 02 G2 App Store gym in billing grace,
--            03 T3 trainer yearly, 04 T4 trainer monthly bought in the sandbox,
--            05 G5 free access ending in 4 days, 06 G6 free access ending in 2,
--            07 G7 App Store gym in its free trial;
--            11 NG new gym today, 12 NT new trainer today, 13 LB free access the
--            day it signed up (70 days ago), bought 19 days later (section 3);
--            21 GS1 signed up 3 days ago, 22 GS2 2 days ago, 23 GT a sandbox
--            purchase in billing grace (section 4).

\set ON_ERROR_STOP on
BEGIN;
SET LOCAL timezone = 'UTC';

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

CREATE FUNCTION test.become(p_user uuid, p_aal text, p_session uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'role', 'authenticated', 'aal', p_aal, 'session_id', p_session,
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

CREATE FUNCTION test.become_service() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
  SET LOCAL ROLE service_role;
END;
$$;

CREATE FUNCTION test.owner() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM test.become('00000000-0000-0000-0000-0000000000a1', 'aal2', '11111111-1111-1111-1111-111111111111');
END;
$$;

-- RPC results, saved while acting as the owner and checked afterwards.
CREATE TEMP TABLE res (k text PRIMARY KEY, j jsonb NOT NULL);
GRANT ALL ON res TO PUBLIC;
CREATE FUNCTION test.r(p_k text) RETURNS jsonb
LANGUAGE sql AS $$ SELECT j FROM res WHERE k = p_k $$;

-- The open Needs you items right now (as the superuser).
CREATE FUNCTION test.today_keys() RETURNS text[]
LANGUAGE sql AS $$
  SELECT COALESCE(array_agg(i ->> 'key' ORDER BY o), ARRAY[]::text[])
  FROM jsonb_array_elements(public.platform_today_items() -> 'items') WITH ORDINALITY AS x(i, o)
$$;
CREATE FUNCTION test.today_item(p_key text) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT i FROM jsonb_array_elements(public.platform_today_items() -> 'items') AS i WHERE i ->> 'key' = p_key
$$;

-- UTC today, as the functions count days.
CREATE FUNCTION test.today() RETURNS date
LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'UTC')::date $$;

-- --------------------------------------------------------------------------
-- Fixtures (sections 1 and 2)
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, created_at) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'owner@test.dev',       now() - interval '400 days'),
  ('00000000-0000-0000-0000-0000000000a2', 'aal1admin@test.dev',   now() - interval '400 days'),
  ('00000000-0000-0000-0000-0000000000b1', 'gym-one@test.dev',     now() - interval '100 days'),
  ('00000000-0000-0000-0000-0000000000b2', 'gym-two@test.dev',     now() - interval '100 days'),
  ('00000000-0000-0000-0000-0000000000b3', 'coach-three@test.dev', now() - interval '100 days'),
  ('00000000-0000-0000-0000-0000000000b4', 'coach-four@test.dev',  now() - interval '100 days'),
  ('00000000-0000-0000-0000-0000000000b5', 'gym-five@test.dev',    now() - interval '100 days'),
  ('00000000-0000-0000-0000-0000000000b6', 'gym-six@test.dev',     now() - interval '100 days'),
  ('00000000-0000-0000-0000-0000000000b7', 'gym-seven@test.dev',   now() - interval '100 days'),
  ('00000000-0000-0000-0000-0000000000c1', 'tracker@test.dev',     now() - interval '100 days'),
  ('00000000-0000-0000-0000-0000000000c2', 'sandbox@test.dev',     now() - interval '100 days'),
  ('00000000-0000-0000-0000-0000000000c3', 'expired@test.dev',     now() - interval '100 days');

INSERT INTO auth.sessions (id, user_id, aal) VALUES
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000a1', 'aal2'),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-0000000000a2', 'aal1');
INSERT INTO auth.mfa_factors (user_id, friendly_name, factor_type, status) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'owner phone', 'totp', 'verified'),
  ('00000000-0000-0000-0000-0000000000a2', 'aal1 phone',  'totp', 'verified');
INSERT INTO public.platform_admins (user_id, note) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'owner'),
  ('00000000-0000-0000-0000-0000000000a2', 'aal1 only');

INSERT INTO public.tenants (id, name, kind, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Gym One',     'gym',     now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'Gym Two',     'gym',     now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'Coach Three', 'trainer', now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000004', 'Coach Four',  'trainer', now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000005', 'Gym Five',    'gym',     now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000006', 'Gym Six',     'gym',     now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000007', 'Gym Seven',   'gym',     now() - interval '100 days');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000b1', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000b2', 'aaaaaaaa-0000-0000-0000-000000000002', 'admin'),
  ('00000000-0000-0000-0000-0000000000b3', 'aaaaaaaa-0000-0000-0000-000000000003', 'admin'),
  ('00000000-0000-0000-0000-0000000000b4', 'aaaaaaaa-0000-0000-0000-000000000004', 'admin'),
  ('00000000-0000-0000-0000-0000000000b5', 'aaaaaaaa-0000-0000-0000-000000000005', 'admin'),
  ('00000000-0000-0000-0000-0000000000b6', 'aaaaaaaa-0000-0000-0000-000000000006', 'admin'),
  ('00000000-0000-0000-0000-0000000000b7', 'aaaaaaaa-0000-0000-0000-000000000007', 'admin');

SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions
  (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference,
   current_period_end, cancel_at, grace_until, metadata, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'active', 'pro', 24.99, 'USD', 'apple',
   'revenuecat:00000000-0000-0000-0000-0000000000b1', now() + interval '20 days', NULL, NULL,
   '{"source":"revenuecat","product_id":"mtdrb_gym_month","plan":"gym","billing_period":"month","sandbox":false}', now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'past_due', 'pro', 24.99, 'USD', 'apple',
   'revenuecat:00000000-0000-0000-0000-0000000000b2', now() - interval '1 day', NULL, now() + interval '6 days',
   '{"source":"revenuecat","product_id":"mtdrb_gym_month","plan":"gym","billing_period":"month","sandbox":false}', now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'active', 'pro', 8.333, 'USD', 'apple',
   'revenuecat:00000000-0000-0000-0000-0000000000b3', now() + interval '200 days', NULL, NULL,
   '{"source":"revenuecat","product_id":"mtdrb_go_pro_annual","plan":"trainer_pro","billing_period":"year","sandbox":false}', now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000004', 'active', 'pro', 9.99, 'USD', 'apple',
   'revenuecat:00000000-0000-0000-0000-0000000000b4', now() + interval '10 days', NULL, NULL,
   '{"source":"revenuecat","product_id":"mtdrb_go_pro_month","plan":"trainer_pro","billing_period":"month","sandbox":true}', now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000005', 'active', 'pro', 0, 'USD', 'manual', NULL,
   now() + interval '4 days', NULL, NULL, '{}', now() - interval '100 days'),
  ('aaaaaaaa-0000-0000-0000-000000000006', 'active', 'pro', 0, 'USD', 'manual', NULL,
   now() + interval '2 days', NULL, NULL, '{}', now() - interval '100 days');
-- G7 started the App Store's free trial 2 days ago: it renews (and first pays)
-- in 5 days unless it is cancelled. Not paying yet.
INSERT INTO public.platform_subscriptions
  (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference,
   trial_end, current_period_end, metadata, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000007', 'trialing', 'pro', 24.99, 'USD', 'apple',
   'revenuecat:00000000-0000-0000-0000-0000000000b7', now() + interval '5 days', now() + interval '5 days',
   '{"source":"revenuecat","product_id":"mtdrb_gym_month","plan":"gym","billing_period":"month","sandbox":false}', now() - interval '2 days');
SELECT set_config('request.jwt.claims', '', true);

INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id, sandbox, purchased_at, expires_at) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'tracking', 'active', 'mtdrb_tracking_annual', false, now() - interval '65 days', now() + interval '300 days'),
  ('00000000-0000-0000-0000-0000000000c2', 'tracking', 'active', 'mtdrb_tracking_annual', true,  now() - interval '1 day',   now() + interval '100 days'),
  ('00000000-0000-0000-0000-0000000000c3', 'tracking', 'active', 'mtdrb_tracking_annual', false, now() - interval '370 days', now() - interval '5 days');

-- ==========================================================================
-- 1. Schema: closed tables, internal helpers, the gate on every owner RPC
-- ==========================================================================
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['platform_billing_events', 'platform_daily_metrics', 'platform_costs', 'platform_function_errors',
                           'platform_health_checks', 'platform_site_checks', 'platform_today_hidden', 'platform_alert_log'] LOOP
    PERFORM test.ok((SELECT relrowsecurity FROM pg_class WHERE oid = ('public.' || t)::regclass), t || ': RLS on');
    PERFORM test.ok(NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t), t || ': no policies');
    PERFORM test.ok(NOT has_table_privilege('authenticated', 'public.' || t, 'SELECT'), t || ': signed-in users cannot read it');
    PERFORM test.ok(NOT has_table_privilege('authenticated', 'public.' || t, 'INSERT, UPDATE, DELETE'), t || ': signed-in users cannot write it');
    PERFORM test.ok(NOT has_table_privilege('anon', 'public.' || t, 'SELECT, INSERT, UPDATE, DELETE'), t || ': anon has nothing');
    PERFORM test.ok(NOT EXISTS (SELECT 1 FROM information_schema.columns
                                WHERE table_schema = 'public' AND table_name = t AND column_name = 'tenant_id'),
                    t || ': no tenant_id (outlives a deleted business)');
  END LOOP;
  FOREACH t IN ARRAY ARRAY['platform_function_errors', 'platform_health_checks', 'platform_site_checks', 'platform_alert_log'] LOOP
    PERFORM test.ok(has_table_privilege('service_role', 'public.' || t, 'SELECT')
                    AND has_table_privilege('service_role', 'public.' || t, 'INSERT')
                    AND has_table_privilege('service_role', 'public.' || t, 'UPDATE')
                    AND has_table_privilege('service_role', 'public.' || t, 'DELETE'), t || ': the Edge Functions write it');
  END LOOP;
END
$$;
SELECT test.ok(NOT has_sequence_privilege('authenticated', 'public.platform_function_errors_id_seq', 'USAGE')
               AND NOT has_sequence_privilege('authenticated', 'public.platform_alert_log_id_seq', 'USAGE'), 'identity sequences are closed');

DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.platform_plan_key(text, text)',
    'public.platform_record_billing_event(jsonb)',
    'public.platform_live_plan_counts()',
    'public.platform_activity(timestamptz, timestamptz)',
    'public.platform_active_people(timestamptz, timestamptz)',
    'public.platform_take_daily_snapshot()',
    'public.platform_today_items()',
    'public.platform_owner_emails()'
  ] LOOP
    PERFORM test.ok(NOT has_function_privilege('authenticated', f, 'EXECUTE')
                    AND NOT has_function_privilege('anon', f, 'EXECUTE'), f || ': internal');
    PERFORM test.ok(has_function_privilege('service_role', f, 'EXECUTE'), f || ': the service role runs it');
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'public.platform_save_cost(uuid, text, numeric, text)',
    'public.platform_delete_cost(uuid)',
    'public.platform_hide_today_item(text)',
    'public.platform_unhide_today_item(text)',
    'public.platform_money(integer)',
    'public.platform_growth(integer)',
    'public.platform_today()'
  ] LOOP
    PERFORM test.ok(has_function_privilege('authenticated', f, 'EXECUTE')
                    AND NOT has_function_privilege('anon', f, 'EXECUTE'), f || ': signed-in only (and gated)');
  END LOOP;
END
$$;

-- PostgREST runs STABLE functions read-only: every writer is VOLATILE, every reader STABLE with a 5s limit.
SELECT test.ok((SELECT bool_and(provolatile = 'v') FROM pg_proc WHERE oid IN (
  'public.platform_record_billing_event(jsonb)'::regprocedure, 'public.platform_take_daily_snapshot()'::regprocedure,
  'public.platform_save_cost(uuid, text, numeric, text)'::regprocedure, 'public.platform_delete_cost(uuid)'::regprocedure,
  'public.platform_hide_today_item(text)'::regprocedure, 'public.platform_unhide_today_item(text)'::regprocedure)), 'writers are VOLATILE');
SELECT test.ok((SELECT bool_and(provolatile = 's' AND 'statement_timeout=5s' = ANY (proconfig)) FROM pg_proc WHERE oid IN (
  'public.platform_money(integer)'::regprocedure, 'public.platform_growth(integer)'::regprocedure,
  'public.platform_today()'::regprocedure, 'public.platform_today_items()'::regprocedure)), 'readers are STABLE with a 5s statement_timeout');

-- Every owner RPC refuses everyone but a fully signed-in owner, with one error.
DO $$
DECLARE
  c text;
BEGIN
  FOREACH c IN ARRAY ARRAY[
    $q$SELECT public.platform_save_cost(NULL, 'Hosting', 10, 'month')$q$,
    $q$SELECT public.platform_delete_cost('99999999-0000-0000-0000-000000000000')$q$,
    $q$SELECT public.platform_hide_today_item('stuck:abc')$q$,
    $q$SELECT public.platform_unhide_today_item('stuck:abc')$q$,
    $q$SELECT public.platform_money(30)$q$,
    $q$SELECT public.platform_growth(30)$q$,
    $q$SELECT public.platform_today()$q$
  ] LOOP
    PERFORM test.become('00000000-0000-0000-0000-0000000000b1', 'aal2', NULL);
    PERFORM test.expect_err(c, '42501', 'forbidden', 'a gym admin is refused: ' || c);
    PERFORM test.become('00000000-0000-0000-0000-0000000000c1', 'aal1', NULL);
    PERFORM test.expect_err(c, '42501', 'forbidden', 'a customer is refused: ' || c);
    PERFORM test.become('00000000-0000-0000-0000-0000000000a2', 'aal1', '22222222-2222-2222-2222-222222222222');
    PERFORM test.expect_err(c, '42501', 'forbidden', 'a platform admin without MFA is refused: ' || c);
    PERFORM test.become_anon();
    PERFORM test.expect_err(c, '42501', NULL, 'anon is refused: ' || c);
  END LOOP;
  RESET ROLE;
END
$$;

-- The internal functions refuse even the owner: only the service role calls them.
DO $$
DECLARE
  c text;
BEGIN
  FOREACH c IN ARRAY ARRAY[
    $q$SELECT public.platform_record_billing_event('{"event_id":"x","type":"RENEWAL","environment":"SANDBOX"}'::jsonb)$q$,
    $q$SELECT public.platform_take_daily_snapshot()$q$,
    $q$SELECT public.platform_today_items()$q$,
    $q$SELECT public.platform_owner_emails()$q$,
    $q$SELECT * FROM public.platform_live_plan_counts()$q$,
    $q$SELECT public.platform_active_people(now() - interval '7 days', now())$q$,
    $q$SELECT * FROM public.platform_activity(now() - interval '7 days', now())$q$,
    $q$SELECT public.platform_plan_key('gym', 'month')$q$
  ] LOOP
    PERFORM test.owner();
    PERFORM test.expect_err(c, '42501', NULL, 'the owner''s browser cannot call: ' || c);
    PERFORM test.become_anon();
    PERFORM test.expect_err(c, '42501', NULL, 'anon cannot call: ' || c);
  END LOOP;
  RESET ROLE;
END
$$;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.platform_billing_events)
               AND NOT EXISTS (SELECT 1 FROM public.platform_daily_metrics)
               AND NOT EXISTS (SELECT 1 FROM public.platform_costs)
               AND NOT EXISTS (SELECT 1 FROM public.platform_today_hidden), 'refused calls wrote nothing');

SELECT test.become_service();
SELECT test.ok(public.platform_plan_key('gym', 'month') = 'gym_month'
               AND public.platform_plan_key('gym', 'year') = 'gym_year'
               AND public.platform_plan_key('trainer_pro', NULL) = 'trainer_month'
               AND public.platform_plan_key('trainer_pro', 'year') = 'trainer_year'
               AND public.platform_plan_key('tracking', 'year') = 'tracker'
               AND public.platform_plan_key(NULL, 'month') IS NULL, 'plan keys');
RESET ROLE;

-- --------------------------------------------------------------------------
-- 1a. Live plan counts: paid and past_due App Store rows count; sandbox, free
--     access, free trials and ended trackers do not
-- --------------------------------------------------------------------------
SELECT test.ok((SELECT f.access_state = 'trialing' AND f.payment_provider = 'apple' AND NOT f.is_test
                       AND f.app_plan = 'gym' AND f.billing_period = 'month'
                FROM public.platform_tenant_facts() AS f WHERE f.id = 'aaaaaaaa-0000-0000-0000-000000000007'),
               'G7 is a real App Store gym in its free trial');
SELECT test.ok((SELECT row(c.gym_month, c.gym_year, c.trainer_month, c.trainer_year, c.tracker, c.paying_businesses, c.paying_customers)
                       = row(2, 0, 0, 1, 1, 3, 1)
                FROM public.platform_live_plan_counts() AS c),
               'live counts: 2 gyms monthly (one in billing grace), 1 trainer yearly, the free trial and the sandbox trainer left out; 1 real tracker; 3 paying businesses');

-- --------------------------------------------------------------------------
-- 1b. Storing App Store events (apple-subscription-sync, service role)
-- --------------------------------------------------------------------------
SELECT test.become_service();
SELECT test.ok(public.platform_record_billing_event(jsonb_build_object(
  'event_id', 'evt-dup', 'type', 'INITIAL_PURCHASE', 'environment', 'SANDBOX',
  'user_id', '00000000-0000-0000-0000-0000000000c1', 'plan', 'tracking', 'billing_period', 'year',
  'original_transaction_id', 'otx-dup', 'product_id', 'mtdrb_tracking_annual', 'store', 'APP_STORE',
  'country_code', 'ae', 'currency', 'USD', 'price', 19.99, 'price_in_purchased_currency', 73.4,
  'tax_percentage', 0.1, 'commission_percentage', 0.15, 'period_type', 'NORMAL',
  'purchased_at', now() - interval '400 days', 'expiration_at', now() - interval '35 days',
  'event_at', now() - interval '400 days')), 'a new event is stored');
SELECT test.ok(NOT public.platform_record_billing_event(jsonb_build_object(
  'event_id', 'evt-dup', 'type', 'RENEWAL', 'environment', 'SANDBOX', 'event_at', now())), 'the same event id again is ignored');
SELECT test.ok(public.platform_record_billing_event(jsonb_build_object(
  'event_id', 'evt-ghost', 'type', 'RENEWAL', 'environment', 'SANDBOX',
  'user_id', '00000000-0000-0000-0000-00000000dead', 'plan', 'gold', 'billing_period', 'week',
  'country_code', 'Bahrain', 'event_at', now() - interval '399 days')), 'an event for an unknown account is stored');
SELECT test.ok(public.platform_record_billing_event(jsonb_build_object(
  'event_id', 'evt-anon', 'type', 'RENEWAL', 'environment', 'SANDBOX',
  'user_id', '$RCAnonymousID:8b2f0d', 'event_at', now() - interval '398 days')), 'an event for an anonymous RevenueCat id is stored');
SELECT test.expect_err($q$SELECT public.platform_record_billing_event('{"event_id":"evt-bad","type":"RENEWAL","environment":"STAGING"}'::jsonb)$q$,
                       '23514', NULL, 'an unknown environment is refused');
SELECT test.expect_err($q$SELECT public.platform_record_billing_event('{"event_id":"evt-notype","environment":"SANDBOX"}'::jsonb)$q$,
                       '23502', NULL, 'an event without a type is refused');
SELECT test.expect_err($q$SELECT public.platform_record_billing_event('[1, 2]'::jsonb)$q$,
                       '22023', 'event object', 'not an object');
RESET ROLE;

SELECT test.ok((SELECT count(*) FROM public.platform_billing_events) = 3, 'three events stored');
SELECT test.ok((SELECT type = 'INITIAL_PURCHASE' AND user_id = '00000000-0000-0000-0000-0000000000c1'
                       AND plan = 'tracking' AND billing_period = 'year' AND country_code = 'AE'
                       AND price = 19.99 AND tax_percentage = 0.1 AND commission_percentage = 0.15
                       AND price_in_purchased_currency = 73.4 AND original_transaction_id = 'otx-dup'
                       AND event_at = now() - interval '400 days' AND expiration_at = now() - interval '35 days'
                       AND received_at = now()
                FROM public.platform_billing_events WHERE event_id = 'evt-dup'),
               'the first copy is kept, every field mapped, the country upper-cased');
SELECT test.ok((SELECT user_id IS NULL AND plan IS NULL AND billing_period IS NULL AND country_code IS NULL
                FROM public.platform_billing_events WHERE event_id = 'evt-ghost'),
               'an unknown account, plan, period and country are stored as nothing');
SELECT test.ok((SELECT user_id IS NULL FROM public.platform_billing_events WHERE event_id = 'evt-anon'), 'an anonymous id has no account');

-- --------------------------------------------------------------------------
-- 1c. The daily snapshot: one row per UTC day, replaced each run
-- --------------------------------------------------------------------------
SELECT test.become_service();
SELECT public.platform_take_daily_snapshot();
SELECT public.platform_take_daily_snapshot();
RESET ROLE;
SELECT test.ok((SELECT count(*) FROM public.platform_daily_metrics) = 1, 'two snapshots in a day leave one row');
SELECT test.ok((SELECT row(day, gym_month, gym_year, trainer_month, trainer_year, tracker, paying_businesses, paying_customers, active_people_7d)
                       = row(test.today(), 2, 0, 0, 1, 1, 3, 1, 0)
                FROM public.platform_daily_metrics), 'the row is today''s live counts');

-- --------------------------------------------------------------------------
-- 1d. Running costs
-- --------------------------------------------------------------------------
SELECT test.owner();
SELECT public.platform_save_cost(NULL, '  Supabase Pro ', 25, 'month') AS cost1 \gset
RESET ROLE;
SELECT test.ok((SELECT name = 'Supabase Pro' AND amount = 25 AND period = 'month' FROM public.platform_costs WHERE id = :'cost1'),
               'a cost is added, its name trimmed');

SELECT test.owner();
SELECT test.ok(public.platform_save_cost(:'cost1', 'Supabase Pro plan', 25.456, 'year') = :'cost1', 'the same id comes back when it is changed');
RESET ROLE;
SELECT test.ok((SELECT name = 'Supabase Pro plan' AND amount = 25.46 AND period = 'year' AND updated_at = now()
                FROM public.platform_costs WHERE id = :'cost1'), 'the change is saved, the amount to the cent');

SELECT test.owner();
SELECT test.expect_err($q$SELECT public.platform_save_cost(NULL, '   ', 10, 'month')$q$, '22023', 'name', 'an empty name is refused');
SELECT test.expect_err(format($q$SELECT public.platform_save_cost(NULL, %L, 10, 'month')$q$, repeat('x', 81)), '22023', 'name', 'a long name is refused');
SELECT test.expect_err($q$SELECT public.platform_save_cost(NULL, 'Hosting', -1, 'month')$q$, '22023', 'amount', 'a negative amount is refused');
SELECT test.expect_err($q$SELECT public.platform_save_cost(NULL, 'Hosting', NULL, 'month')$q$, '22023', 'amount', 'a missing amount is refused');
SELECT test.expect_err($q$SELECT public.platform_save_cost(NULL, 'Hosting', 'NaN', 'month')$q$, '22023', 'amount', 'NaN is refused');
SELECT test.expect_err($q$SELECT public.platform_save_cost(NULL, 'Hosting', 10, 'week')$q$, '22023', 'period', 'a weekly period is refused');
SELECT test.expect_err($q$SELECT public.platform_save_cost('99999999-0000-0000-0000-000000000000', 'Hosting', 10, 'month')$q$,
                       'P0002', 'not found', 'changing a missing cost');
SELECT test.expect_err($q$SELECT public.platform_delete_cost('99999999-0000-0000-0000-000000000000')$q$, 'P0002', 'not found', 'deleting a missing cost');
SELECT public.platform_delete_cost(:'cost1');
RESET ROLE;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.platform_costs), 'the cost is deleted');
SELECT test.ok((SELECT array_agg(action ORDER BY id) FROM public.platform_audit_log WHERE action IN ('save_cost', 'delete_cost'))
               = ARRAY['save_cost', 'save_cost', 'delete_cost'], 'add, change and delete are audited (refusals are not)');
SELECT test.ok((SELECT details @> '{"name": "Supabase Pro", "amount": 25, "period": "month", "created": true}'
                       AND actor_email = 'owner@test.dev'
                FROM public.platform_audit_log WHERE action = 'save_cost' ORDER BY id LIMIT 1), 'the audit row says what was saved, and by whom');
SELECT test.ok((SELECT details ->> 'name' = 'Supabase Pro plan' AND details ->> 'id' = :'cost1'
                FROM public.platform_audit_log WHERE action = 'delete_cost'), 'the delete records what was removed');

-- --------------------------------------------------------------------------
-- 1e. Hiding a Needs you item for 7 days
-- --------------------------------------------------------------------------
SELECT test.owner();
SELECT public.platform_hide_today_item('stuck:abc');
SELECT public.platform_hide_today_item('stuck:abc');
SELECT public.platform_hide_today_item('ending-tracker:00000000-0000-0000-0000-0000000000c1');
SELECT public.platform_hide_today_item('crash:00000000-0000-0000-0000-0000000000c1');
SELECT public.platform_hide_today_item('push:stopped');
RESET ROLE;
SELECT test.ok((SELECT count(*) FROM public.platform_today_hidden) = 4, 'every kind of item can be hidden');
SELECT test.owner();
SELECT public.platform_unhide_today_item('crash:00000000-0000-0000-0000-0000000000c1');
SELECT public.platform_unhide_today_item('push:stopped');
RESET ROLE;
SELECT test.ok((SELECT count(*) FROM public.platform_today_hidden WHERE item_key = 'stuck:abc') = 1, 'hiding twice keeps one row');
SELECT test.ok((SELECT hidden_until = now() + interval '7 days' AND hidden_by = '00000000-0000-0000-0000-0000000000a1'
                FROM public.platform_today_hidden WHERE item_key = 'stuck:abc'), 'hidden for 7 days, by the owner');
SELECT test.ok((SELECT count(*) FROM public.platform_audit_log WHERE action = 'hide_item' AND details ->> 'key' = 'stuck:abc') = 2,
               'each hide is audited');

SELECT test.owner();
SELECT test.expect_err($q$SELECT public.platform_hide_today_item('bogus')$q$, '22023', 'Unknown item', 'a key without a known prefix');
SELECT test.expect_err($q$SELECT public.platform_hide_today_item('nothing:abc')$q$, '22023', 'Unknown item', 'an unknown prefix');
SELECT test.expect_err($q$SELECT public.platform_hide_today_item('stuck:')$q$, '22023', 'Unknown item', 'an empty key after the prefix');
SELECT test.expect_err($q$SELECT public.platform_hide_today_item('stuck:has space')$q$, '22023', 'Unknown item', 'a space');
SELECT test.expect_err(format($q$SELECT public.platform_hide_today_item(%L)$q$, 'stuck:' || repeat('a', 181)), '22023', 'Unknown item', 'too long');
SELECT test.expect_err($q$SELECT public.platform_hide_today_item(NULL)$q$, '22023', 'Unknown item', 'no key');
SELECT test.expect_err($q$SELECT public.platform_unhide_today_item('bogus')$q$, '22023', 'Unknown item', 'unhide checks the key too');
SELECT public.platform_unhide_today_item('stuck:abc');
SELECT public.platform_unhide_today_item('stuck:abc');
SELECT public.platform_unhide_today_item('ending-tracker:00000000-0000-0000-0000-0000000000c1');
RESET ROLE;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.platform_today_hidden), 'unhide removes them');
SELECT test.ok((SELECT count(*) FROM public.platform_audit_log WHERE action = 'unhide_item') = 4,
               'each unhide is audited; unhiding what is not hidden does nothing');

-- ==========================================================================
-- 2. Money
-- ==========================================================================
-- --------------------------------------------------------------------------
-- 2a. On their own (the only production events so far; deleted again before
--     the fixtures below): a reversed refund undoes the refund rather than
--     counting as a sale; "MRR this month" (recent) counts gained, came back
--     and lost by each event's time over the last 30 days at most, where whole
--     weeks would cut the window's first days or reach before it; and a free
--     trial is never MRR (its start is not gained, its lapse not lost; its
--     conversion to paid is gained). Movement-only events carry no price, and
--     a trial start costs 0, so the money totals are the refund case's alone.
-- --------------------------------------------------------------------------
INSERT INTO public.platform_billing_events
  (event_id, type, environment, plan, billing_period, original_transaction_id, period_type, price, tax_percentage,
   commission_percentage, cancel_reason, event_at) VALUES
  -- a Go Pro month bought, refunded, then the refund reversed
  ('a-buy',          'INITIAL_PURCHASE', 'PRODUCTION', 'trainer_pro', 'month', 'otx-a1', NULL,     9.99,   0,    0.15, NULL,               now() - interval '3 days'),
  ('a-refund',       'CANCELLATION',     'PRODUCTION', 'trainer_pro', 'month', 'otx-a1', NULL,     9.99,   0,    0.15, 'CUSTOMER_SUPPORT', now() - interval '2 days'),
  ('a-reversed',     'REFUND_REVERSED',  'PRODUCTION', 'trainer_pro', 'month', 'otx-a1', NULL,     9.99,   0,    0.15, NULL,               now() - interval '1 day'),
  -- a tracker refunded 40 days ago, the refund reversed 20 days ago
  ('a-old-refund',   'CANCELLATION',     'PRODUCTION', 'tracking',    'year',  'otx-a2', NULL,     -19.99, 0,    0.15, 'CUSTOMER_SUPPORT', now() - interval '40 days'),
  ('a-old-reversed', 'REFUND_REVERSED',  'PRODUCTION', 'tracking',    'year',  'otx-a2', NULL,     19.99,  0,    0.15, NULL,               now() - interval '20 days'),
  -- Go Pro yearly subscriptions that ended 29 and 31 days ago
  ('a-lost-29',      'EXPIRATION',       'PRODUCTION', 'trainer_pro', 'year',  'otx-a3', 'NORMAL', NULL,   NULL, NULL, NULL,               now() - interval '29 days'),
  ('a-lost-31',      'EXPIRATION',       'PRODUCTION', 'trainer_pro', 'year',  'otx-a4', 'NORMAL', NULL,   NULL, NULL, NULL,               now() - interval '31 days'),
  -- a gym that lapsed 25 days ago and came back 20 days ago
  ('a-lapse',        'EXPIRATION',       'PRODUCTION', 'gym',         'month', 'otx-a5', NULL,     NULL,   NULL, NULL, NULL,               now() - interval '25 days'),
  ('a-back',         'RENEWAL',          'PRODUCTION', 'gym',         'month', 'otx-a5', NULL,     NULL,   NULL, NULL, NULL,               now() - interval '20 days'),
  -- a Go Pro monthly free trial started 4 days ago, still running
  ('a-trial-only',   'INITIAL_PURCHASE', 'PRODUCTION', 'trainer_pro', 'month', 'otx-a6', 'TRIAL',  0,      0,    0.15, NULL,               now() - interval '4 days'),
  -- a gym trial started 12 days ago; Apple could not charge at its end, then
  -- did: the paid renewal 5 days ago is the gym gained (once)
  ('a-trial',        'INITIAL_PURCHASE', 'PRODUCTION', 'gym',         'month', 'otx-a7', 'TRIAL',  0,      0,    0.15, NULL,               now() - interval '12 days'),
  ('a-trial-issue',  'BILLING_ISSUE',    'PRODUCTION', 'gym',         'month', 'otx-a7', 'TRIAL',  NULL,   NULL, NULL, NULL,               now() - interval '6 days'),
  ('a-convert',      'RENEWAL',          'PRODUCTION', 'gym',         'month', 'otx-a7', 'NORMAL', NULL,   NULL, NULL, NULL,               now() - interval '5 days'),
  -- a Go Pro yearly trial started 10 days ago that lapsed unpaid 6 days ago
  ('a-trial-start',  'INITIAL_PURCHASE', 'PRODUCTION', 'trainer_pro', 'year',  'otx-a8', 'TRIAL',  0,      0,    0.15, NULL,               now() - interval '10 days'),
  ('a-trial-lapsed', 'EXPIRATION',       'PRODUCTION', 'trainer_pro', 'year',  'otx-a8', 'TRIAL',  NULL,   NULL, NULL, NULL,               now() - interval '6 days');

SELECT test.owner();
INSERT INTO res VALUES ('a7', public.platform_money(7)), ('a30', public.platform_money(30)),
                       ('a90', public.platform_money(90)), ('a365', public.platform_money(365));
RESET ROLE;
DELETE FROM public.platform_billing_events WHERE event_id LIKE 'a-%';
SELECT test.ok((SELECT count(*) FROM public.platform_billing_events) = 3, 'only the three stored sandbox events are left');

-- 7 days: the purchase, its refund and the reversal.
SELECT test.ok((test.r('a7') -> 'totals' ->> 'billed')::numeric = 9.99
               AND (test.r('a7') -> 'totals' ->> 'refunds_count')::int = 0
               AND (test.r('a7') -> 'totals' ->> 'refunds_amount')::numeric = 0,
               'a reversed refund is not a sale: billed 9.99, no refund left (a trial start bills nothing)');
SELECT test.ok((test.r('a7') -> 'totals' ->> 'proceeds')::numeric = round(9.99 * (1 - 0.15), 2)
               AND (test.r('a7') -> 'totals' ->> 'commission')::numeric = round(9.99 * 0.15, 2)
               AND (test.r('a7') -> 'totals' ->> 'tax')::numeric = 0,
               'proceeds and commission are the purchase''s: the refund and its reversal cancel out');
-- 30 days: also the reversal of a refund made before the window.
SELECT test.ok((test.r('a30') -> 'totals' ->> 'billed')::numeric = 9.99
               AND (test.r('a30') -> 'totals' ->> 'refunds_count')::int = 0
               AND (test.r('a30') -> 'totals' ->> 'refunds_amount')::numeric = 19.99
               AND (test.r('a30') -> 'totals' ->> 'proceeds')::numeric = round((9.99 + 19.99) * (1 - 0.15), 2),
               'a refund from before the window reversed in it gives the money back; the count never goes below 0');
-- 90 days: both refunds and both reversals.
SELECT test.ok((test.r('a90') -> 'totals' ->> 'billed')::numeric = 9.99
               AND (test.r('a90') -> 'totals' ->> 'refunds_count')::int = 0
               AND (test.r('a90') -> 'totals' ->> 'refunds_amount')::numeric = 0
               AND (test.r('a90') -> 'totals' ->> 'proceeds')::numeric = round(9.99 * (1 - 0.15), 2),
               'two refunds, both reversed: no refunds, the one sale');
SELECT test.ok((SELECT e ->> 'type' = 'REFUND_REVERSED' AND (e ->> 'price')::numeric = 9.99
                       AND (e ->> 'proceeds')::numeric = round(9.99 * (1 - 0.15), 2) AND e ->> 'plan_key' = 'trainer_month'
                FROM jsonb_array_elements(test.r('a30') -> 'recent_events') AS e WHERE e ->> 'event_id' = 'a-reversed'),
               'the activity lists a reversed refund with a positive price');
SELECT test.ok((SELECT (e ->> 'price')::numeric = -9.99
                FROM jsonb_array_elements(test.r('a30') -> 'recent_events') AS e WHERE e ->> 'event_id' = 'a-refund'),
               '... and the refund it undid with a negative one');

-- Free trials: never MRR until they convert.
SELECT test.ok((SELECT sum((m ->> 'gained')::int) FROM jsonb_array_elements(test.r('a30') -> 'movements') AS m
                WHERE m ->> 'plan_key' = 'trainer_month') = 1,
               'a trial start alone is not gained (only the Go Pro month bought outright is)');
SELECT test.ok((SELECT sum((m ->> 'gained')::int) = 1 FROM jsonb_array_elements(test.r('a30') -> 'movements') AS m
                WHERE m ->> 'plan_key' = 'gym_month')
               AND (SELECT (m ->> 'gained')::int = 1 FROM jsonb_array_elements(test.r('a30') -> 'movements') AS m
                    WHERE m ->> 'plan_key' = 'gym_month'
                      AND (m ->> 'week_start')::date = date_trunc('week', (now() - interval '5 days') AT TIME ZONE 'UTC')::date),
               'a trial that converts is gained once, in the week it was first paid (a billing issue in between does not hide it)');
SELECT test.ok((SELECT sum((m ->> 'gained')::int) = 0 AND sum((m ->> 'lost')::int) = 1
                FROM jsonb_array_elements(test.r('a30') -> 'movements') AS m WHERE m ->> 'plan_key' = 'trainer_year'),
               'a trial that lapses unpaid is neither gained nor lost (the one loss is the yearly plan 29 days ago)');

-- recent: every plan, by event time, over min(range, 30) days.
SELECT test.ok(test.r('a30') -> 'recent' = '{"days": 30, "by_plan": {
                 "gym_month":     {"gained": 1, "came_back": 1, "lost": 1},
                 "gym_year":      {"gained": 0, "came_back": 0, "lost": 0},
                 "trainer_month": {"gained": 1, "came_back": 0, "lost": 0},
                 "trainer_year":  {"gained": 0, "came_back": 0, "lost": 1},
                 "tracker_month": {"gained": 0, "came_back": 0, "lost": 0},
                 "tracker":       {"gained": 0, "came_back": 0, "lost": 0}}}'::jsonb,
               'recent, 30 days: an expiry 29 days ago counts and one 31 days ago does not; a lapse and its return; a trial''s conversion, not its start or lapse; refunds are no movement');
SELECT test.ok(test.r('a90') -> 'recent' = test.r('a30') -> 'recent'
               AND test.r('a365') -> 'recent' = test.r('a30') -> 'recent',
               'recent covers the last 30 days on the 90-day and 12-month ranges too');
SELECT test.ok((SELECT sum((m ->> 'lost')::int) FROM jsonb_array_elements(test.r('a90') -> 'movements') AS m
                WHERE m ->> 'plan_key' = 'trainer_year') = 2,
               '... while the 90-day weekly movements count both expiries');
SELECT test.ok(test.r('a7') -> 'recent' = '{"days": 7, "by_plan": {
                 "gym_month":     {"gained": 1, "came_back": 0, "lost": 0},
                 "gym_year":      {"gained": 0, "came_back": 0, "lost": 0},
                 "trainer_month": {"gained": 1, "came_back": 0, "lost": 0},
                 "trainer_year":  {"gained": 0, "came_back": 0, "lost": 0},
                 "tracker_month": {"gained": 0, "came_back": 0, "lost": 0},
                 "tracker":       {"gained": 0, "came_back": 0, "lost": 0}}}'::jsonb,
               'recent, 7 days: only the last 7 days (the trial''s conversion 5 days ago, though it started 12 days ago; not the running trial or the lapsed one)');

-- --------------------------------------------------------------------------
-- 2b. Money on the fixtures
-- --------------------------------------------------------------------------
INSERT INTO public.platform_daily_metrics (day, gym_month, paying_businesses, active_people_7d) VALUES
  (test.today() - 30, 1, 1, 4),
  (test.today() - 45, 1, 1, 3);

-- Production events for G1's admin (b1), the tracker subscriber (c1) and two
-- purchases with no account; one sandbox purchase.
INSERT INTO public.platform_billing_events
  (event_id, type, environment, user_id, plan, billing_period, original_transaction_id, product_id, country_code,
   price, tax_percentage, commission_percentage, cancel_reason, event_at) VALUES
  ('m-buy',     'INITIAL_PURCHASE', 'PRODUCTION', '00000000-0000-0000-0000-0000000000b1', 'gym', 'month', 'otx-g1',
   'mtdrb_gym_month', 'AE', 24.99, 0.0909, 0.15, NULL, now() - interval '10 days'),
  ('m-refund',  'CANCELLATION', 'PRODUCTION', '00000000-0000-0000-0000-0000000000c1', 'tracking', 'year', 'otx-c1',
   'mtdrb_tracking_annual', 'BH', 19.99, 0, 0.15, 'CUSTOMER_SUPPORT', now() - interval '5 days'),
  ('m-sandbox', 'INITIAL_PURCHASE', 'SANDBOX', '00000000-0000-0000-0000-0000000000b4', 'trainer_pro', 'month', 'otx-t4',
   'mtdrb_go_pro_month', 'SA', 99.99, 0, 0.15, NULL, now() - interval '3 days'),
  ('m-expired', 'EXPIRATION', 'PRODUCTION', NULL, 'gym', 'month', 'otx-g9',
   'mtdrb_gym_month', NULL, 24.99, 0, 0.15, NULL, now() - interval '6 days'),
  ('m-country', 'UNCANCELLATION', 'PRODUCTION', '00000000-0000-0000-0000-0000000000b1', 'gym', 'month', 'otx-g1',
   'mtdrb_gym_month', 'SA', NULL, NULL, NULL, NULL, now() - interval '2 days'),
  ('m-refund2', 'CANCELLATION', 'PRODUCTION', NULL, 'trainer_pro', 'month', 'otx-t8',
   'mtdrb_go_pro_month', NULL, -9.99, 0, 0.15, 'CUSTOMER_SUPPORT', now() - interval '60 days'),
  ('m-lapse',   'EXPIRATION', 'PRODUCTION', NULL, 'trainer_pro', 'month', 'otx-t9',
   'mtdrb_go_pro_month', NULL, NULL, NULL, NULL, NULL, now() - interval '50 days'),
  ('m-back',    'RENEWAL', 'PRODUCTION', NULL, 'trainer_pro', 'month', 'otx-t9',
   'mtdrb_go_pro_month', NULL, 9.99, 0, 0.15, NULL, now() - interval '40 days'),
  ('m-again',   'RENEWAL', 'PRODUCTION', NULL, 'trainer_pro', 'month', 'otx-t9',
   'mtdrb_go_pro_month', NULL, NULL, NULL, NULL, NULL, now() - interval '35 days');

SELECT test.owner();
SELECT public.platform_save_cost(NULL, 'Domain', 99, 'year') AS cost2 \gset
INSERT INTO res VALUES ('money30', public.platform_money(30)), ('money90', public.platform_money(90)), ('money7', public.platform_money(7));
SELECT test.expect_err($q$SELECT public.platform_money(14)$q$, '22023', '7, 30, 90 or 365', '14 days is not a range');
SELECT test.expect_err($q$SELECT public.platform_money(NULL)$q$, '22023', '7, 30, 90 or 365', 'no range');
RESET ROLE;

SELECT test.ok((test.r('money30') ->> 'days')::int = 30 AND test.r('money30') ? 'generated_at', 'the range comes back');
SELECT test.ok(test.r('money30') -> 'plans' = '{"gym_month": 2, "gym_year": 0, "trainer_month": 0, "trainer_year": 1, "tracker_month": 0, "tracker": 1}'::jsonb,
               'plans: the live counts (not the free trial)');
SELECT test.ok(test.r('money30') -> 'paying' = '{"businesses": 3, "customers": 1}'::jsonb, 'paying businesses and customers (a free trial is not paying)');
SELECT test.ok(test.r('money30') -> 'past_due' = '{"gym_month": 1, "gym_year": 0, "trainer_month": 0, "trainer_year": 0}'::jsonb,
               'the gym in billing grace is at risk');
SELECT test.ok(test.r('money30') -> 'turning_off' = '{"gym_month": 0, "gym_year": 0, "trainer_month": 0, "trainer_year": 0}'::jsonb,
               'nothing set not to renew');

-- Snapshots: the window's days, the row exactly 30 days back included, oldest first.
SELECT test.ok((SELECT array_agg((s ->> 'day')::date ORDER BY o)
                FROM jsonb_array_elements(test.r('money30') -> 'snapshots') WITH ORDINALITY AS x(s, o))
               = ARRAY[test.today() - 30, test.today()], 'snapshots 30 days apart, in order');
SELECT test.ok((test.r('money30') -> 'snapshots' -> 1 ->> 'gym_month')::int = 2
               AND (test.r('money30') -> 'snapshots' -> 0 ->> 'active_people_7d')::int = 4, 'each snapshot carries its counts');
SELECT test.ok(jsonb_array_length(test.r('money90') -> 'snapshots') = 3, '90 days reach the older snapshot');
SELECT test.ok(jsonb_array_length(test.r('money7') -> 'snapshots') = 1, '7 days: only today');

-- Totals: production money in the window; the sandbox purchase, the priced
-- expiry and the event without a price change nothing.
SELECT test.ok((test.r('money30') -> 'totals' ->> 'billed')::numeric = 24.99, 'billed: the purchase');
SELECT test.ok((test.r('money30') -> 'totals' ->> 'refunds_count')::int = 1
               AND (test.r('money30') -> 'totals' ->> 'refunds_amount')::numeric = -19.99,
               'a refund sent with a positive price counts as minus its price');
SELECT test.ok((test.r('money30') -> 'totals' ->> 'proceeds')::numeric = round(24.99 * (1 - 0.0909 - 0.15) + (-19.99) * (1 - 0.15), 2),
               'proceeds: price x (1 - tax - commission), the refund taken off');
SELECT test.ok((test.r('money30') -> 'totals' ->> 'commission')::numeric = round(24.99 * 0.15 - 19.99 * 0.15, 2)
               AND (test.r('money30') -> 'totals' ->> 'tax')::numeric = round(24.99 * 0.0909, 2),
               'commission and tax (a refund gives the commission back)');
SELECT test.ok((test.r('money90') -> 'totals' ->> 'billed')::numeric = 34.98
               AND (test.r('money90') -> 'totals' ->> 'refunds_count')::int = 2
               AND (test.r('money90') -> 'totals' ->> 'refunds_amount')::numeric = -29.98,
               '90 days: the renewal billed, and a refund sent with a negative price counted once');
SELECT test.ok((test.r('money90') -> 'totals' ->> 'proceeds')::numeric
               = round(24.99 * (1 - 0.0909 - 0.15) + 9.99 * 0.85 - 19.99 * 0.85 - 9.99 * 0.85, 2), '90 days: proceeds');
SELECT test.ok((test.r('money7') -> 'totals' ->> 'billed')::numeric = 0 AND (test.r('money7') -> 'totals' ->> 'refunds_count')::int = 1,
               '7 days: the refund only');

-- Gained and lost by week and plan; came back after an expiry.
SELECT test.ok((SELECT bool_and(extract(isodow FROM (m ->> 'week_start')::date) = 1)
                FROM jsonb_array_elements(test.r('money90') -> 'movements') AS m), 'movements are by ISO week (Mondays)');
SELECT test.ok((SELECT sum((m ->> 'gained')::int) = 1 AND sum((m ->> 'lost')::int) = 1 AND sum((m ->> 'came_back')::int) = 0
                FROM jsonb_array_elements(test.r('money30') -> 'movements') AS m WHERE m ->> 'plan_key' = 'gym_month'),
               '30 days: one gym gained, one lost');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(test.r('money30') -> 'movements') AS m WHERE m ->> 'plan_key' <> 'gym_month'),
               '30 days: a refund and the sandbox purchase are no movement');
SELECT test.ok((SELECT (m ->> 'gained')::int = 1 FROM jsonb_array_elements(test.r('money30') -> 'movements') AS m
                WHERE (m ->> 'week_start')::date = date_trunc('week', (now() - interval '10 days') AT TIME ZONE 'UTC')::date
                  AND m ->> 'plan_key' = 'gym_month'), 'the purchase is in its week');
SELECT test.ok((SELECT sum((m ->> 'lost')::int) = 1 AND sum((m ->> 'came_back')::int) = 1 AND sum((m ->> 'gained')::int) = 0
                FROM jsonb_array_elements(test.r('money90') -> 'movements') AS m WHERE m ->> 'plan_key' = 'trainer_month'),
               '90 days: an expiry then a renewal of the same purchase is lost then came back (the next renewal is not)');

-- "MRR this month": the last 30 days (7 on the 7-day range), by event time.
SELECT test.ok(test.r('money30') -> 'recent' -> 'by_plan' -> 'gym_month' = '{"gained": 1, "came_back": 0, "lost": 1}'::jsonb
               AND (SELECT count(*) = 5 AND bool_and(x.v = '{"gained": 0, "came_back": 0, "lost": 0}'::jsonb)
                    FROM jsonb_each(test.r('money30') -> 'recent' -> 'by_plan') AS x(k, v) WHERE x.k <> 'gym_month'),
               'recent, 30 days: one gym gained and one lost; the other five plans at zero');
SELECT test.ok(test.r('money90') -> 'recent' = test.r('money30') -> 'recent',
               'recent, 90 days: still the last 30 (the trainer who came back 40 days ago is only in the weekly movements)');
SELECT test.ok((test.r('money7') -> 'recent' ->> 'days')::int = 7
               AND test.r('money7') -> 'recent' -> 'by_plan' -> 'gym_month' = '{"gained": 0, "came_back": 0, "lost": 1}'::jsonb,
               'recent, 7 days: the expiry 6 days ago, not the purchase 10 days ago');

-- By country: the subscriber's latest production event.
SELECT test.ok((SELECT c = '{"country_code": "SA", "gym_month": 1, "gym_year": 0, "trainer_month": 0, "trainer_year": 0, "tracker_month": 0, "tracker": 0}'::jsonb
                FROM jsonb_array_elements(test.r('money30') -> 'by_country') AS c WHERE c ->> 'country_code' = 'SA'),
               'the paying gym''s admin is placed by their latest event (SA, not the earlier AE)');
SELECT test.ok((SELECT (c ->> 'tracker')::int = 1 FROM jsonb_array_elements(test.r('money30') -> 'by_country') AS c WHERE c ->> 'country_code' = 'BH'),
               'the tracker subscriber is placed by their event');
SELECT test.ok((SELECT c = '{"country_code": "unknown", "gym_month": 1, "gym_year": 0, "trainer_month": 0, "trainer_year": 1, "tracker_month": 0, "tracker": 0}'::jsonb
                FROM jsonb_array_elements(test.r('money30') -> 'by_country') AS c WHERE c ->> 'country_code' = 'unknown'),
               'subscribers without a stored event are unknown');
SELECT test.ok(jsonb_array_length(test.r('money30') -> 'by_country') = 3
               AND test.r('money30') -> 'by_country' -> 2 ->> 'country_code' = 'unknown', 'three rows, unknown last (the free trial is not placed)');

-- Coming up in the next 30 days.
SELECT test.ok(test.r('money30') -> 'coming_up' -> 'renewals'
               = '{"gym_month": 1, "gym_year": 0, "trainer_month": 0, "trainer_year": 0, "tracker_month": 0, "tracker": 0}'::jsonb,
               'renewals due: the monthly gym (the yearly trainer and the tracker renew later; sandbox, grace and the free trial left out)');
SELECT test.ok((test.r('money30') -> 'coming_up' ->> 'free_ending')::int = 2, 'two free accesses end within 30 days');

-- The latest App Store activity, test purchases included.
SELECT test.ok(jsonb_array_length(test.r('money30') -> 'recent_events') = 12, 'every stored event (fewer than 20)');
SELECT test.ok((SELECT bool_and((a ->> 'event_at')::timestamptz >= (b ->> 'event_at')::timestamptz)
                FROM jsonb_array_elements(test.r('money30') -> 'recent_events') WITH ORDINALITY AS x(a, o)
                JOIN jsonb_array_elements(test.r('money30') -> 'recent_events') WITH ORDINALITY AS y(b, p) ON p = o + 1),
               'newest first');
SELECT test.ok((SELECT e ->> 'who_kind' = 'gym' AND e ->> 'who_name' = 'Gym One' AND e ->> 'tenant_id' = 'aaaaaaaa-0000-0000-0000-000000000001'
                       AND e -> 'price' = 'null'::jsonb AND e ->> 'plan_key' = 'gym_month'
                FROM jsonb_array_elements(test.r('money30') -> 'recent_events') AS e WHERE e ->> 'event_id' = 'm-country'),
               'an event names the business of the admin who bought it; no charge, no price');
SELECT test.ok((SELECT (e ->> 'price')::numeric = 24.99 AND (e ->> 'proceeds')::numeric = round(24.99 * (1 - 0.0909 - 0.15), 2)
                FROM jsonb_array_elements(test.r('money30') -> 'recent_events') AS e WHERE e ->> 'event_id' = 'm-buy'),
               'a purchase shows what was billed and what reaches the owner');
SELECT test.ok((SELECT (e ->> 'price')::numeric = -19.99 AND (e ->> 'proceeds')::numeric = -16.99 AND e ->> 'who_kind' = 'customer'
                       AND e -> 'who_name' = 'null'::jsonb AND e ->> 'plan_key' = 'tracker' AND e ->> 'cancel_reason' = 'CUSTOMER_SUPPORT'
                FROM jsonb_array_elements(test.r('money30') -> 'recent_events') AS e WHERE e ->> 'event_id' = 'm-refund'),
               'a refund is negative and a customer is never named');
SELECT test.ok((SELECT e ->> 'environment' = 'SANDBOX' AND e ->> 'who_kind' = 'trainer'
                FROM jsonb_array_elements(test.r('money30') -> 'recent_events') AS e WHERE e ->> 'event_id' = 'm-sandbox'),
               'a sandbox purchase is listed and marked');
SELECT test.ok((SELECT e -> 'price' = 'null'::jsonb
                FROM jsonb_array_elements(test.r('money30') -> 'recent_events') AS e WHERE e ->> 'event_id' = 'm-expired'),
               'an expiry is not a charge');

SELECT test.ok(test.r('money30') -> 'costs' = jsonb_build_array(jsonb_build_object('id', :'cost2', 'name', 'Domain', 'amount', 99, 'period', 'year')),
               'running costs are listed');

-- ==========================================================================
-- 3. Growth and usage
-- ==========================================================================
INSERT INTO auth.users (id, email, created_at, email_confirmed_at, raw_app_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'new-coach@test.dev',    now(),                      now(),                      '{}'),
  ('00000000-0000-0000-0000-0000000000e1', 'yesterday@test.dev',    now() - interval '26 hours', now() - interval '25 hours', '{"provider":"email"}'),
  ('00000000-0000-0000-0000-0000000000e2', 'week-one@test.dev',     now() - interval '12 days',  NULL,                       '{"provider":"apple"}'),
  ('00000000-0000-0000-0000-0000000000e3', 'late-starter@test.dev', now() - interval '20 days',  NULL,                       '{}'),
  ('00000000-0000-0000-0000-0000000000e4', 'older@test.dev',        now() - interval '40 days',  NULL,                       '{}');

-- A gym and a trainer created today; the trainer's admin (staff, not a customer)
-- confirmed their email, added a client and subscribed in the App Store.
INSERT INTO public.tenants (id, name, kind, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000011', 'New Gym',   'gym',     now()),
  ('aaaaaaaa-0000-0000-0000-000000000012', 'New Coach', 'trainer', now());
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000d1', 'aaaaaaaa-0000-0000-0000-000000000012', 'admin');
INSERT INTO public.gym_settings (tenant_id, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000011', '{"general":{"country":"SA"}}');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions
  (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end, metadata, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000012', 'active', 'pro', 9.99, 'USD', 'apple', 'revenuecat:00000000-0000-0000-0000-0000000000d1',
   now() + interval '30 days', '{"source":"revenuecat","plan":"trainer_pro","billing_period":"month","sandbox":false}', now());
SELECT set_config('request.jwt.claims', '', true);

-- LB signed up 70 days ago and the owner gave it free access that day, which
-- made its subscription row. Its admin (d5) tried MTDRB Gym in the sandbox on
-- day 2, bought a personal tracker for themselves on day 5, started MTDRB Gym's
-- free trial on day 12 and first paid for it on day 19; the App Store wrote
-- over the same row, which has since lapsed (so LB is not paying now). None
-- of the earlier events is the business subscribing.
INSERT INTO auth.users (id, email, created_at) VALUES
  ('00000000-0000-0000-0000-0000000000d5', 'late-buyer@test.dev', now() - interval '70 days');
INSERT INTO public.tenants (id, name, kind, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000013', 'Late Buyer Gym', 'gym', now() - interval '70 days');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000d5', 'aaaaaaaa-0000-0000-0000-000000000013', 'admin');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions
  (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end, metadata, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000013', 'expired', 'pro', 24.99, 'USD', 'apple', 'revenuecat:00000000-0000-0000-0000-0000000000d5',
   now() - interval '21 days', '{"source":"revenuecat","plan":"gym","billing_period":"month","sandbox":false}', now() - interval '70 days');
SELECT set_config('request.jwt.claims', '', true);
INSERT INTO public.platform_billing_events
  (event_id, type, environment, user_id, plan, billing_period, original_transaction_id, product_id, period_type, price, event_at) VALUES
  ('g-test',    'INITIAL_PURCHASE', 'SANDBOX',    '00000000-0000-0000-0000-0000000000d5', 'gym',      'month', 'otx-lb-test',
   'mtdrb_gym_month',       'NORMAL', 24.99, now() - interval '68 days'),
  ('g-tracker', 'INITIAL_PURCHASE', 'PRODUCTION', '00000000-0000-0000-0000-0000000000d5', 'tracking', 'year',  'otx-lb-tracker',
   'mtdrb_tracking_annual', 'NORMAL', 19.99, now() - interval '65 days'),
  ('g-trial',   'INITIAL_PURCHASE', 'PRODUCTION', '00000000-0000-0000-0000-0000000000d5', 'gym',      'month', 'otx-lb',
   'mtdrb_gym_month',       'TRIAL',  0,     now() - interval '58 days'),
  ('g-paid',    'RENEWAL',          'PRODUCTION', '00000000-0000-0000-0000-0000000000d5', 'gym',      'month', 'otx-lb',
   'mtdrb_gym_month',       'NORMAL', 24.99, now() - interval '51 days');

INSERT INTO public.trainers (id, tenant_id, first_name, last_name, email) VALUES
  ('f0000000-0000-0000-0000-000000000012', 'aaaaaaaa-0000-0000-0000-000000000012', 'New', 'Coach', 'new-coach@test.dev');
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, user_id) VALUES
  ('11111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000012', 'Yara', 'Client', 'yesterday@test.dev', 'basic', current_date,
   '00000000-0000-0000-0000-0000000000e1'),
  ('11111111-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000012', 'Nadia', 'Client', 'nadia@test.dev', 'basic', current_date, NULL);

-- e2 and e3 log through free access (the tracking gate needs one); e2 once
-- bought the tracker.
INSERT INTO public.platform_tracking_grants (user_id, until) VALUES
  ('00000000-0000-0000-0000-0000000000e2', NULL),
  ('00000000-0000-0000-0000-0000000000e3', NULL);
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id, sandbox, purchased_at, expires_at) VALUES
  ('00000000-0000-0000-0000-0000000000e2', 'tracking', 'revoked', 'mtdrb_tracking_annual', false, now() - interval '11 days', now() - interval '1 day');

INSERT INTO public.fitness_workouts (user_id, logged_by, performed_on, created_at) VALUES
  -- e2, 3 days after signing up: active in the first week
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000e2', current_date - 9,  now() - interval '9 days'),
  -- e3, 9 days after signing up: not the first week
  ('00000000-0000-0000-0000-0000000000e3', '00000000-0000-0000-0000-0000000000e3', current_date - 11, now() - interval '11 days'),
  ('00000000-0000-0000-0000-0000000000e2', '00000000-0000-0000-0000-0000000000e2', current_date - 1,  now() - interval '1 day');
INSERT INTO public.fitness_food (user_id, eaten_on, meal, name, calories, created_at) VALUES
  ('00000000-0000-0000-0000-0000000000e2', current_date - 2, 'lunch', 'Rice', 300, now() - interval '2 days');
INSERT INTO public.fitness_checkins (user_id, day, created_at) VALUES
  ('00000000-0000-0000-0000-0000000000e1', current_date, now() - interval '3 hours');
INSERT INTO public.fitness_badges (user_id, badge, earned_at) VALUES
  ('00000000-0000-0000-0000-0000000000e2', 'first_workout', now() - interval '9 days');

-- Sessions: one held (the linked client, e1), one missed.
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity, status) VALUES
  ('c1a55000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000012', 'Held session',   'f0000000-0000-0000-0000-000000000012',
   now() - interval '2 days', now() - interval '2 days' + interval '1 hour', 5, 'completed'),
  ('c1a55000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000012', 'Missed session', 'f0000000-0000-0000-0000-000000000012',
   now() - interval '3 days', now() - interval '3 days' + interval '1 hour', 5, 'completed');
INSERT INTO public.class_bookings (tenant_id, class_id, member_id, status, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000012', 'c1a55000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'completed', now() - interval '4 days'),
  ('aaaaaaaa-0000-0000-0000-000000000012', 'c1a55000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000002', 'no_show',   now() - interval '10 days');

-- Gym visits: one accepted check-in; a duplicate and a check-out do not count.
INSERT INTO public.attendance_events (tenant_id, member_id, external_event_id, occurred_at, direction, status) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000012', '11111111-0000-0000-0000-000000000001', 'visit-1', now() - interval '1 day', 'check_in',  'accepted'),
  ('aaaaaaaa-0000-0000-0000-000000000012', '11111111-0000-0000-0000-000000000001', 'visit-2', now() - interval '1 day', 'check_in',  'duplicate'),
  ('aaaaaaaa-0000-0000-0000-000000000012', '11111111-0000-0000-0000-000000000001', 'visit-3', now() - interval '1 day', 'check_out', 'accepted');

-- Community events: one held this week, one cancelled, one the week before.
INSERT INTO public.communities (id, owner_id, name, join_code) VALUES
  ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e1', 'Morning crew', 'ABCDEFGH');
INSERT INTO public.community_posts (id, community_id, kind, title, starts_at, cancelled_at, created_at) VALUES
  ('dddddddd-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001', 'event', 'Beach run',    now() - interval '1 day',  NULL,                     now() - interval '5 days'),
  ('dddddddd-0000-0000-0000-000000000002', 'cccccccc-0000-0000-0000-000000000001', 'event', 'Called off',   now() - interval '1 day',  now() - interval '2 days', now() - interval '5 days'),
  ('dddddddd-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-000000000001', 'event', 'Hill sprints', now() - interval '10 days', NULL,                    now() - interval '12 days');
INSERT INTO public.community_rsvps (post_id, user_id, status, created_at) VALUES
  ('dddddddd-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000e2', 'going', now() - interval '2 days');

SELECT test.owner();
INSERT INTO res VALUES ('growth30', public.platform_growth(30)), ('growth7', public.platform_growth(7)),
                       ('growth90', public.platform_growth(90)), ('growth365', public.platform_growth(365));
SELECT test.expect_err($q$SELECT public.platform_growth(0)$q$, '22023', '7, 30, 90 or 365', '0 days is not a range');
SELECT test.expect_err($q$SELECT public.platform_growth(31)$q$, '22023', '7, 30, 90 or 365', '31 days is not a range');
RESET ROLE;

-- Sign-ups per UTC day, zeros included.
SELECT test.ok(jsonb_array_length(test.r('growth30') -> 'signups_daily') = 30
               AND jsonb_array_length(test.r('growth7') -> 'signups_daily') = 7
               AND jsonb_array_length(test.r('growth365') -> 'signups_daily') = 365, 'one row per day of the range');
SELECT test.ok((test.r('growth30') -> 'signups_daily' -> 0 ->> 'day')::date = test.today() - 29
               AND (test.r('growth30') -> 'signups_daily' -> 29 ->> 'day')::date = test.today(), 'oldest first, ending today');
SELECT test.ok(test.r('growth30') -> 'signups_daily' -> 29 = jsonb_build_object('day', test.today(), 'customers', 0, 'trainers', 1, 'gyms', 1),
               'today: a gym and a trainer; the trainer''s admin is staff, not a customer');
SELECT test.ok((SELECT (d ->> 'customers')::int = 1 FROM jsonb_array_elements(test.r('growth30') -> 'signups_daily') AS d
                WHERE (d ->> 'day')::date = ((now() - interval '26 hours') AT TIME ZONE 'UTC')::date),
               'the customer who signed up yesterday');
SELECT test.ok((SELECT sum((d ->> 'customers')::int) = 3 AND sum((d ->> 'trainers')::int) = 1 AND sum((d ->> 'gyms')::int) = 1
                FROM jsonb_array_elements(test.r('growth30') -> 'signups_daily') AS d), 'three customers in 30 days');
SELECT test.ok((test.r('growth30') ->> 'previous_total')::int = 1, 'the 30 days before: one customer');

SELECT test.ok(test.r('growth30') -> 'by_country' = '[{"country": "SA", "businesses": 1, "subscribed": 0}, {"country": "unknown", "businesses": 1, "subscribed": 1}]'::jsonb,
               'new businesses by country, unknown last');
SELECT test.ok(test.r('growth30') -> 'business_funnel' -> 'gym' = '{"signed_up": 1, "confirmed": 0, "first_member": 0, "subscribed": 0}'::jsonb,
               'the new gym only signed up');
SELECT test.ok(test.r('growth30') -> 'business_funnel' -> 'trainer' = '{"signed_up": 1, "confirmed": 1, "first_member": 1, "subscribed": 1}'::jsonb,
               'the new trainer went through every step');
-- Days to subscribe: from signing up to the admins' first real App Store charge
-- for a business plan.
SELECT test.ok(test.r('growth30') -> 'business_funnel' -> 'median_days_to_subscribe' = 'null'::jsonb,
               'a subscription row with no stored purchase (NT) is left out: no median');
SELECT test.ok((test.r('growth90') -> 'business_funnel' ->> 'median_days_to_subscribe')::numeric = 19.0,
               'free access on day 0, a test purchase on day 2, the admin''s own tracker on day 5 and a free trial from day 12, first paid on day 19: 19.0 days');
SELECT test.ok((test.r('growth365') -> 'business_funnel' ->> 'median_days_to_subscribe')::numeric = 54.5,
               '12 months: the median of LB''s 19 days and G1''s 90 (G1''s admin bought 10 days ago; T4''s bought only in the sandbox)');
SELECT test.ok(test.r('growth7') -> 'business_funnel' -> 'gym' ->> 'signed_up' = '1', '7 days see today''s gym too');

-- e1 checked in on day 1 and joined the coach; e2 worked out on day 3 and once
-- bought the tracker; e3's first workout came on day 9.
SELECT test.ok(test.r('growth30') -> 'customer_funnel'
               = '{"signed_up": 3, "confirmed": 1, "active_week1": 2, "linked": 1, "bought_tracker": 1}'::jsonb,
               'customer funnel: a workout 3 days in counts, one 9 days in does not');

-- What people did: [last 7 days, the 7 before].
SELECT test.ok(test.r('growth30') -> 'activity' = '{
  "workouts": [1, 2], "meals": [1, 0], "checkins": [1, 0], "badges": [0, 1],
  "sessions_booked": [1, 1], "sessions_held": [1, 0], "no_shows": [1, 0], "gym_visits": [1, 0],
  "community_events": [1, 1], "event_signups": [1, 0]}'::jsonb,
  'activity: a no-show is not a held session, a cancelled event is not counted, only accepted check-ins are visits');
SELECT test.ok(test.r('growth30') -> 'active_people_7d' = '[2, 2]'::jsonb, 'active people: e1 and e2 this week, e2 and e3 the week before');
SELECT test.ok(public.platform_active_people(now() - interval '7 days', now()) = 2
               AND public.platform_active_people(now() - interval '14 days', now() - interval '7 days') = 2,
               'the same as platform_active_people (a booking counts for the linked account; badges and RSVPs do not)');

-- Active people per ISO week: at least 4 weeks, the same count as platform_active_people.
SELECT test.ok(jsonb_array_length(test.r('growth7') -> 'active_weekly') >= 4
               AND jsonb_array_length(test.r('growth365') -> 'active_weekly') >= 52, 'at least the last 4 weeks, every week of a year');
SELECT test.ok((SELECT bool_and(
                  (w ->> 'people')::int = public.platform_active_people(
                    ((w ->> 'week_start')::date)::timestamp AT TIME ZONE 'UTC',
                    ((w ->> 'week_start')::date + 7)::timestamp AT TIME ZONE 'UTC')
                  AND extract(isodow FROM (w ->> 'week_start')::date) = 1)
                FROM jsonb_array_elements(test.r('growth30') -> 'active_weekly') AS w), 'each week counts like platform_active_people');
SELECT test.ok((test.r('growth30') -> 'active_weekly' -> -1 ->> 'week_start')::date = date_trunc('week', now() AT TIME ZONE 'UTC')::date,
               'ending with this week');

-- Cohorts: the last 8 ISO weeks of new customers.
SELECT test.ok(jsonb_array_length(test.r('growth30') -> 'cohorts') = 8
               AND (test.r('growth30') -> 'cohorts' -> 7 ->> 'week_start')::date = date_trunc('week', now() AT TIME ZONE 'UTC')::date
               AND (SELECT bool_and(jsonb_array_length(c -> 'weeks') = 8) FROM jsonb_array_elements(test.r('growth30') -> 'cohorts') AS c),
               'eight weekly cohorts, eight weeks each, ending this week');
SELECT test.ok((SELECT bool_and(w = 'null'::jsonb) FROM jsonb_array_elements(test.r('growth30') -> 'cohorts' -> 7 -> 'weeks') AS w),
               'this week''s cohort has no finished week yet');
-- e2 (signed up 12 days ago, worked out 9 days ago).
SELECT test.ok((SELECT (c ->> 'people')::int = 1
                       AND (c -> 'weeks' ->> ((date_trunc('week', (now() - interval '9 days') AT TIME ZONE 'UTC')::date
                                              - date_trunc('week', (now() - interval '12 days') AT TIME ZONE 'UTC')::date) / 7))::int = 100
                FROM jsonb_array_elements(test.r('growth30') -> 'cohorts') AS c
                WHERE (c ->> 'week_start')::date = date_trunc('week', (now() - interval '12 days') AT TIME ZONE 'UTC')::date),
               'e2''s cohort: active in the week of their workout');
-- e3 (signed up 20 days ago, first worked out 11 days ago).
SELECT test.ok((SELECT (c ->> 'people')::int = 1
                       AND (c -> 'weeks' ->> 0)::int = 0
                       AND (c -> 'weeks' ->> ((date_trunc('week', (now() - interval '11 days') AT TIME ZONE 'UTC')::date
                                              - date_trunc('week', (now() - interval '20 days') AT TIME ZONE 'UTC')::date) / 7))::int = 100
                FROM jsonb_array_elements(test.r('growth30') -> 'cohorts') AS c
                WHERE (c ->> 'week_start')::date = date_trunc('week', (now() - interval '20 days') AT TIME ZONE 'UTC')::date),
               'e3''s cohort: nothing in the sign-up week, then active');
-- e4 (signed up 40 days ago, never active): finished weeks are 0, the rest null.
SELECT test.ok((SELECT (c ->> 'people')::int = 1
                       AND (SELECT bool_and(w = '0'::jsonb OR w = 'null'::jsonb) FROM jsonb_array_elements(c -> 'weeks') AS w)
                       AND c -> 'weeks' -> 0 = '0'::jsonb
                FROM jsonb_array_elements(test.r('growth30') -> 'cohorts') AS c
                WHERE (c ->> 'week_start')::date = date_trunc('week', (now() - interval '40 days') AT TIME ZONE 'UTC')::date),
               'an inactive cohort shows 0 for finished weeks');

-- ==========================================================================
-- 4. Needs you
-- ==========================================================================
-- Before any check has run: the alert job is reported; G2's failed payment and
-- G6's free access ending in 2 days need the owner; G5's (4 days) does not.
SELECT test.ok('setup:alert-job' = ANY (test.today_keys()), 'no check recorded yet: setup:alert-job');
SELECT test.ok(test.today_item('setup:alert-job') -> 'since' = 'null'::jsonb, '... with no "since"');
SELECT test.ok((SELECT i ->> 'urgency' = 'today' AND i ->> 'tenant_id' = 'aaaaaaaa-0000-0000-0000-000000000002'
                       AND i ->> 'email' = 'gym-two@test.dev' AND i ->> 'title' = 'Payment failing: Gym Two'
                FROM test.today_item('payment:aaaaaaaa-0000-0000-0000-000000000002') AS i), 'a real failed payment needs the owner today');
SELECT test.ok('ending:aaaaaaaa-0000-0000-0000-000000000006' = ANY (test.today_keys()), 'free access ending in 2 days');
SELECT test.ok(NOT 'ending:aaaaaaaa-0000-0000-0000-000000000005' = ANY (test.today_keys()), 'free access ending in 4 days is not yet');
SELECT test.ok(NOT 'stuck:aaaaaaaa-0000-0000-0000-000000000011' = ANY (test.today_keys()), 'a business that signed up today is not stuck');

-- 4a. Function errors: 59 minutes ago is urgent, 61 is not.
INSERT INTO public.platform_function_errors (function_name, message, created_at) VALUES
  ('invite-staff',   'Could not send the invite', now() - interval '59 minutes'),
  ('delete-account', 'Storage cleanup failed',    now() - interval '61 minutes'),
  ('mtdrb-mcp',      'Token expired',             now() - interval '3 days'),
  ('paddle-webhook', 'An old failure',            now() - interval '8 days');
SELECT test.ok((SELECT i ->> 'urgency' = 'urgent' AND i ->> 'kind' = 'function' AND i ->> 'detail' LIKE '1 error in the last hour%Could not send the invite'
                       AND (i ->> 'since')::timestamptz = now() - interval '59 minutes'
                FROM test.today_item('function:invite-staff') AS i), 'an error 59 minutes ago is urgent');
SELECT test.ok(NOT 'function:delete-account' = ANY (test.today_keys()), 'an error 61 minutes ago is not');

-- 4b. Community reports: open 20 hours is urgent, 19 is not; never the post,
--     the note or the reporter.
INSERT INTO public.communities (id, owner_id, name, join_code) VALUES
  ('cccccccc-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000e3', 'Night riders', 'HJKLMNPQ'),
  ('cccccccc-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000e4', 'Early birds',  'RSTUVWXY');
INSERT INTO public.community_reports (community_id, reporter_id, reason, note, created_at) VALUES
  ('cccccccc-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000e2', 'harassment', 'a private note about a post', now() - interval '20 hours'),
  ('cccccccc-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000e1', 'spam',       NULL,                          now() - interval '2 hours'),
  ('cccccccc-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000e2', 'spam',       NULL,                          now() - interval '19 hours');
SELECT test.ok((SELECT i ->> 'urgency' = 'urgent' AND i ->> 'title' LIKE '%20 hours: Night riders'
                       AND i ->> 'detail' LIKE '2 open reports, the oldest 20 hours old (harassment)'
                       AND i ->> 'email' = 'late-starter@test.dev' AND i ->> 'user_id' = '00000000-0000-0000-0000-0000000000e3'
                       AND (i ->> 'since')::timestamptz = now() - interval '20 hours'
                FROM test.today_item('reports:cccccccc-0000-0000-0000-000000000002') AS i),
               'a report open 20 hours: the community, its owner''s email, the count, the oldest age and reason');
SELECT test.ok((SELECT i::text NOT LIKE '%private note%' AND i::text NOT LIKE '%week-one@test.dev%' AND i::text NOT LIKE '%yesterday@test.dev%'
                FROM test.today_item('reports:cccccccc-0000-0000-0000-000000000002') AS i), 'never the note or who reported it');
SELECT test.ok(NOT 'reports:cccccccc-0000-0000-0000-000000000003' = ANY (test.today_keys()), 'a report open 19 hours is not urgent yet');

-- 4c. The site: one failed check is not urgent, two in a row are. A recorded
--     check also means the alert job is running.
INSERT INTO public.platform_site_checks (checked_at, ok) VALUES
  (now() - interval '1 day', true),
  (now() - interval '25 minutes', false),
  (now() - interval '10 minutes', false);
INSERT INTO public.platform_health_checks (check_name, ok, detail, consecutive_failures, checked_at) VALUES
  ('site', false, '{"addresses":[{"url":"https://mtdrb.net","ok":false,"status":503,"ms":120},{"url":"https://www.mtdrb.net","ok":true,"status":200,"ms":90}]}',
   1, now() - interval '10 minutes');
SELECT test.ok(NOT 'site:down' = ANY (test.today_keys()), 'one failed site check is not urgent');
SELECT test.ok(NOT 'setup:alert-job' = ANY (test.today_keys()), 'a check 10 minutes ago: the alert job runs');
UPDATE public.platform_health_checks SET consecutive_failures = 2 WHERE check_name = 'site';
SELECT test.ok((SELECT i ->> 'urgency' = 'urgent' AND (i ->> 'since')::timestamptz = now() - interval '25 minutes'
                FROM test.today_item('site:down') AS i), 'two in a row: the site is down since the first failure');

-- 4d. Unconfirmed email sign-ups: 2 is not urgent, 3 is, one confirmed is not.
INSERT INTO auth.users (id, email, created_at, invited_at, raw_app_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000f1', 'signup-1@test.dev',   now() - interval '2 hours', NULL, '{"provider":"email","providers":["email"]}'),
  ('00000000-0000-0000-0000-0000000000f2', 'signup-2@test.dev',   now() - interval '3 hours', NULL, '{"provider":"email"}'),
  ('00000000-0000-0000-0000-0000000000f4', 'apple-user@test.dev', now() - interval '4 hours', NULL, '{"provider":"apple"}'),
  ('00000000-0000-0000-0000-0000000000f5', 'invited@test.dev',    now() - interval '6 hours', now() - interval '6 hours', '{"provider":"email"}');
SELECT test.ok(NOT 'email:unconfirmed' = ANY (test.today_keys()), 'two unconfirmed email sign-ups (an Apple and an invited account aside) are not urgent');
INSERT INTO auth.users (id, email, created_at, raw_app_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000f3', 'signup-3@test.dev', now() - interval '5 hours', '{"provider":"email"}');
SELECT test.ok((SELECT i ->> 'urgency' = 'urgent' AND i ->> 'detail' LIKE '3 people signed up%'
                       AND (i ->> 'since')::timestamptz = now() - interval '5 hours'
                FROM test.today_item('email:unconfirmed') AS i), 'three, none confirmed: urgent');
UPDATE auth.users SET email_confirmed_at = created_at + interval '30 minutes' WHERE id = '00000000-0000-0000-0000-0000000000f1';
SELECT test.ok(NOT 'email:unconfirmed' = ANY (test.today_keys()), 'one of the three confirmed: emails arrive');

-- 4e. App Store sync: an error and no event in the last hour.
UPDATE public.platform_billing_events SET received_at = now() - interval '2 hours';
INSERT INTO public.platform_function_errors (function_name, message, created_at) VALUES
  ('apple-subscription-sync', 'RevenueCat lookup failed', now() - interval '30 minutes');
SELECT test.ok('sync:failing' = ANY (test.today_keys()) AND 'function:apple-subscription-sync' = ANY (test.today_keys()),
               'a sync error with no event for an hour: sync:failing (and the function item)');
UPDATE public.platform_billing_events SET received_at = now() - interval '10 minutes' WHERE event_id = 'm-buy';
SELECT test.ok(NOT 'sync:failing' = ANY (test.today_keys()) AND 'function:apple-subscription-sync' = ANY (test.today_keys()),
               'an event arrived 10 minutes ago: purchases sync');

-- 4f. A test purchase in billing grace never makes a payment item.
INSERT INTO auth.users (id, email, created_at) VALUES
  ('00000000-0000-0000-0000-0000000000d4', 'test-gym@test.dev', now() - interval '100 days');
INSERT INTO public.tenants (id, name, kind, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000023', 'Test Past Due Gym', 'gym', now() - interval '100 days');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000d4', 'aaaaaaaa-0000-0000-0000-000000000023', 'admin');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions
  (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end, grace_until, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000023', 'past_due', 'pro', 24.99, 'USD', 'apple', 'revenuecat:00000000-0000-0000-0000-0000000000d4',
   now() - interval '1 day', now() + interval '6 days', '{"source":"revenuecat","plan":"gym","billing_period":"month","sandbox":true}');
SELECT set_config('request.jwt.claims', '', true);
SELECT test.ok(NOT 'payment:aaaaaaaa-0000-0000-0000-000000000023' = ANY (test.today_keys())
               AND 'payment:aaaaaaaa-0000-0000-0000-000000000002' = ANY (test.today_keys()), 'a test purchase makes no payment item; the real one does');

-- 4g. The owner's free tracker ending within 3 days.
INSERT INTO public.platform_tracking_grants (user_id, until) VALUES
  ('00000000-0000-0000-0000-0000000000e4', now() + interval '2 days'),
  ('00000000-0000-0000-0000-0000000000e1', now() + interval '4 days');
SELECT test.ok((SELECT i ->> 'urgency' = 'today' AND i ->> 'user_id' = '00000000-0000-0000-0000-0000000000e4' AND i ->> 'email' = 'older@test.dev'
                FROM test.today_item('ending-tracker:00000000-0000-0000-0000-0000000000e4') AS i), 'a free tracker ending in 2 days');
SELECT test.ok(NOT 'ending-tracker:00000000-0000-0000-0000-0000000000e1' = ANY (test.today_keys()), 'one ending in 4 days is not yet');

-- 4h. Stuck at sign-up: 3 days without a plan is, 2 days is not.
INSERT INTO auth.users (id, email, created_at) VALUES
  ('00000000-0000-0000-0000-0000000000d2', 'stuck-gym@test.dev', now() - interval '3 days'),
  ('00000000-0000-0000-0000-0000000000d3', 'fresh-gym@test.dev', now() - interval '2 days');
INSERT INTO public.tenants (id, name, kind, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000021', 'Stuck Gym', 'gym', now() - interval '3 days'),
  ('aaaaaaaa-0000-0000-0000-000000000022', 'Fresh Gym', 'gym', now() - interval '2 days');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000d2', 'aaaaaaaa-0000-0000-0000-000000000021', 'admin'),
  ('00000000-0000-0000-0000-0000000000d3', 'aaaaaaaa-0000-0000-0000-000000000022', 'admin');
SELECT test.ok((SELECT i ->> 'urgency' = 'today' AND i ->> 'tenant_id' = 'aaaaaaaa-0000-0000-0000-000000000021'
                       AND i ->> 'email' = 'stuck-gym@test.dev' AND i ->> 'detail' LIKE 'Signed up 3 days ago%'
                FROM test.today_item('stuck:aaaaaaaa-0000-0000-0000-000000000021') AS i), 'signed up 3 days ago, no plan: stuck');
SELECT test.ok(NOT 'stuck:aaaaaaaa-0000-0000-0000-000000000022' = ANY (test.today_keys()), '2 days is not stuck yet');

-- 4i. Setup: a required secret not set, and the alert job not running.
INSERT INTO public.platform_health_checks (check_name, ok, detail, consecutive_failures, checked_at) VALUES
  ('setup', false, '{"missing":["RESEND_API_KEY"]}', 1, now() - interval '5 minutes');
SELECT test.ok((SELECT i ->> 'urgency' = 'today' AND i ->> 'kind' = 'setup' AND i ->> 'title' = 'RESEND_API_KEY is not set'
                FROM test.today_item('setup:RESEND_API_KEY') AS i), 'a missing secret, by name only');
UPDATE public.platform_health_checks SET checked_at = now() - interval '61 minutes';
SELECT test.ok((SELECT (i ->> 'since')::timestamptz = now() - interval '1 minute'
                FROM test.today_item('setup:alert-job') AS i), 'no check for 61 minutes: setup:alert-job');
UPDATE public.platform_health_checks SET checked_at = now() - interval '59 minutes';
SELECT test.ok(NOT 'setup:alert-job' = ANY (test.today_keys()), 'a check 59 minutes ago is fine');
UPDATE public.platform_health_checks SET checked_at = CASE check_name WHEN 'site' THEN now() - interval '10 minutes' ELSE now() - interval '5 minutes' END;

-- 4j. Everything together: urgent first, then the oldest.
SELECT test.ok((SELECT array_agg(k ORDER BY k) FROM unnest(test.today_keys()) AS k) = (SELECT array_agg(k ORDER BY k) FROM unnest(ARRAY[
                  'function:invite-staff', 'function:apple-subscription-sync', 'reports:cccccccc-0000-0000-0000-000000000002', 'site:down',
                  'payment:aaaaaaaa-0000-0000-0000-000000000002', 'ending:aaaaaaaa-0000-0000-0000-000000000006',
                  'ending-tracker:00000000-0000-0000-0000-0000000000e4', 'stuck:aaaaaaaa-0000-0000-0000-000000000021',
                  'setup:RESEND_API_KEY']) AS k), 'the nine open items');
SELECT test.ok((SELECT bool_and(NOT (a ->> 'urgency' = 'today' AND b ->> 'urgency' = 'urgent')
                                AND (a ->> 'urgency' <> b ->> 'urgency' OR (a ->> 'since')::timestamptz <= (b ->> 'since')::timestamptz))
                FROM jsonb_array_elements(public.platform_today_items() -> 'items') WITH ORDINALITY AS x(a, o)
                JOIN jsonb_array_elements(public.platform_today_items() -> 'items') WITH ORDINALITY AS y(b, p) ON p = o + 1),
               'urgent first, then the oldest first');
SELECT test.ok(public.platform_today_items() -> 'items' -> 0 ->> 'key' = 'reports:cccccccc-0000-0000-0000-000000000002',
               'the oldest urgent item leads');
SELECT test.ok(public.platform_today_items() -> 'headline'
               = '{"new_accounts_24h": 7, "paying": 4, "open_items": 9}'::jsonb,
               'headline: 5 customers and 2 businesses in 24 hours, 4 businesses paying (no test purchase, free trial or lapsed plan), 9 open items');

-- 4k. Hiding: left out and listed; back once hidden_until passes.
SELECT test.owner();
SELECT public.platform_hide_today_item('payment:aaaaaaaa-0000-0000-0000-000000000002');
SELECT public.platform_hide_today_item('stuck:aaaaaaaa-0000-0000-0000-000000000022');
RESET ROLE;
SELECT test.ok(NOT 'payment:aaaaaaaa-0000-0000-0000-000000000002' = ANY (test.today_keys()), 'a hidden item is left out');
SELECT test.ok(public.platform_today_items() -> 'hidden'
               = jsonb_build_array(jsonb_build_object('key', 'payment:aaaaaaaa-0000-0000-0000-000000000002', 'title', 'Payment failing: Gym Two',
                                                      'hidden_until', now() + interval '7 days')),
               'and listed with its title (a hidden key with nothing open is not)');
SELECT test.ok((public.platform_today_items() -> 'headline' ->> 'open_items')::int = 8, 'and not counted');
UPDATE public.platform_today_hidden SET hidden_until = now() - interval '1 minute' WHERE item_key = 'payment:aaaaaaaa-0000-0000-0000-000000000002';
SELECT test.ok('payment:aaaaaaaa-0000-0000-0000-000000000002' = ANY (test.today_keys())
               AND public.platform_today_items() -> 'hidden' = '[]'::jsonb, 'it comes back once hidden_until has passed');

-- 4l. The alert job's view: the service role reads the items and the owners' emails.
INSERT INTO public.platform_alert_log (kind, item_key, subject, sent_at, ok, error) VALUES
  ('morning', NULL, 'MTDRB: good morning', now() - interval '3 hours', true, NULL),
  ('urgent', 'site:down', 'MTDRB: 1 urgent - The website is not answering', now() - interval '20 minutes', false, 'Resend timed out');
SELECT test.become_service();
SELECT test.ok((public.platform_today_items() -> 'job' ->> 'last_morning_at')::timestamptz = now() - interval '3 hours'
               AND (public.platform_today_items() -> 'job' ->> 'last_check_at')::timestamptz = now() - interval '5 minutes',
               'the service role reads the items: the last check and the last morning email');
SELECT test.ok(public.platform_owner_emails() = ARRAY['aal1admin@test.dev', 'owner@test.dev'], 'every platform owner''s email');
RESET ROLE;

-- 4m. The page: the items and "Is everything working?". The sign-up email
--     check leaves out the last hour (f6 signed up 30 minutes ago and
--     confirmed at once: still in its hour), anonymous (f7) and deleted (f8)
--     accounts, as email:unconfirmed does.
INSERT INTO auth.users (id, email, created_at, email_confirmed_at, deleted_at, is_anonymous, raw_app_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000f6', 'signup-new@test.dev',     now() - interval '30 minutes', now() - interval '25 minutes', NULL,
   false, '{"provider":"email"}'),
  ('00000000-0000-0000-0000-0000000000f7', NULL,                      now() - interval '2 hours',    NULL,                          NULL,
   true,  '{"provider":"email"}'),
  ('00000000-0000-0000-0000-0000000000f8', 'signup-deleted@test.dev', now() - interval '2 hours',    now() - interval '2 hours',    now() - interval '1 hour',
   false, '{"provider":"email"}');
SELECT test.owner();
INSERT INTO res VALUES ('today', public.platform_today());
RESET ROLE;
SELECT test.ok(test.r('today') - 'health' - 'generated_at' = public.platform_today_items() - 'generated_at', 'the page has the same items');
SELECT test.ok((SELECT (h ->> 'ok')::boolean = false AND (h ->> 'consecutive_failures')::int = 2
                       AND (h -> 'detail' -> 'addresses' -> 0 ->> 'status')::int = 503
                FROM (SELECT test.r('today') -> 'health' -> 'site' AS h) AS s), 'site: the last check and both addresses');
SELECT test.ok(jsonb_array_length(test.r('today') -> 'health' -> 'site_days') = 30
               AND (test.r('today') -> 'health' -> 'site_days' -> 29 ->> 'day')::date = test.today()
               AND (SELECT sum((d ->> 'checks')::int) = 3 AND sum((d ->> 'failed')::int) = 2
                    FROM jsonb_array_elements(test.r('today') -> 'health' -> 'site_days') AS d), 'site: 30 days of checks');
SELECT test.ok(test.r('today') -> 'health' -> 'setup' -> 'missing' = '["RESEND_API_KEY"]'::jsonb
               AND test.r('today') -> 'health' -> 'setup' ->> 'ok' = 'false', 'setup: the missing secret');
SELECT test.ok((SELECT array_agg(f ->> 'name' ORDER BY f ->> 'name') FROM jsonb_array_elements(test.r('today') -> 'health' -> 'functions') AS f)
               = ARRAY['apple-subscription-sync', 'attendance-ingest', 'calendar-feed', 'delete-account', 'invite-staff', 'member-automations', 'mtdrb-mcp',
                       'platform-alerts', 'platform-delete-business', 'platform-invite-gym', 'push-send'],
               'functions: the ones the product runs on (an error older than 7 days elsewhere is left out)');
SELECT test.ok((SELECT (f ->> 'errors_24h')::int = 0 AND (f ->> 'errors_7d')::int = 1 AND f ->> 'last_message' = 'Token expired'
                FROM jsonb_array_elements(test.r('today') -> 'health' -> 'functions') AS f WHERE f ->> 'name' = 'mtdrb-mcp'),
               'an error 3 days ago counts in 7 days, not 24 hours');
SELECT test.ok((SELECT (f ->> 'errors_24h')::int = 0 AND f -> 'last_error_at' = 'null'::jsonb
                FROM jsonb_array_elements(test.r('today') -> 'health' -> 'functions') AS f WHERE f ->> 'name' = 'attendance-ingest'),
               'a function without errors shows zeros');
SELECT test.ok(test.r('today') -> 'health' -> 'signup_emails' = '{"signed_up_24h": 3, "confirmed_within_hour": 1}'::jsonb,
               'sign-up emails: 3 email sign-ups between 24 hours and 1 hour ago, 1 confirmed within its hour (not the last hour''s, an anonymous or a deleted one)');
SELECT test.ok((test.r('today') -> 'health' -> 'billing' ->> 'events_24h')::int = (SELECT count(*) FROM public.platform_billing_events)
               AND (test.r('today') -> 'health' -> 'billing' ->> 'last_event_at')::timestamptz = now() - interval '10 minutes'
               AND (test.r('today') -> 'health' -> 'billing' ->> 'sync_errors_7d')::int = 1, 'App Store events and sync errors');
SELECT test.ok(jsonb_array_length(test.r('today') -> 'health' -> 'alerts_sent') = 2
               AND test.r('today') -> 'health' -> 'alerts_sent' -> 0 ->> 'kind' = 'urgent'
               AND test.r('today') -> 'health' -> 'alerts_sent' -> 0 ->> 'ok' = 'false', 'alerts sent, newest first');
SELECT test.ok(test.r('today') -> 'health' -> 'recent_changes' -> 0 ->> 'action' = 'hide_item'
               AND jsonb_array_length(test.r('today') -> 'health' -> 'recent_changes') = 10, 'the last 10 console changes');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
