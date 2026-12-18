-- Tests for 20261223090000_owner_console_current_model.sql: the owner console's
-- functions know about gyms and personal trainers, App Store plans (monthly or
-- yearly, real or sandbox), legacy Paddle, free access, MTDRB Go customers and
-- their tracker subscriptions, and communities (counts only).
-- Same setup as the other platform tests (shim + schema + ALL migrations).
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

CREATE FUNCTION test.become(p_user uuid, p_aal text, p_session uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'role', 'authenticated', 'aal', p_aal, 'session_id', p_session,
    'email', (SELECT email FROM auth.users WHERE id = p_user)
  )::text, true);
  SET LOCAL ROLE authenticated;
END;
$$;

CREATE FUNCTION test.owner() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM test.become('00000000-0000-0000-0000-0000000000a1', 'aal2', '11111111-1111-1111-1111-111111111111');
END;
$$;

-- --------------------------------------------------------------------------
-- Fixtures
-- --------------------------------------------------------------------------
-- The owner (fully verified), staff of the businesses, and MTDRB Go customers.
INSERT INTO auth.users (id, email, created_at) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'owner@test.dev', now() - interval '90 days'),
  ('00000000-0000-0000-0000-0000000000b1', 'gym-admin@test.dev', now() - interval '60 days'),
  ('00000000-0000-0000-0000-0000000000b2', 'coach@test.dev', now() - interval '60 days'),
  ('00000000-0000-0000-0000-0000000000c1', 'linked-customer@test.dev', now() - interval '3 days'),
  ('00000000-0000-0000-0000-0000000000c2', 'sandbox-tracker@test.dev', now() - interval '20 days'),
  ('00000000-0000-0000-0000-0000000000c3', 'lapsed-tracker@test.dev', now() - interval '200 days'),
  ('00000000-0000-0000-0000-0000000000c4', 'plain-customer@test.dev', now() - interval '1 day');
INSERT INTO auth.users (id, email, is_anonymous) VALUES
  ('00000000-0000-0000-0000-0000000000c5', NULL, true);
INSERT INTO auth.users (id, email, deleted_at) VALUES
  ('00000000-0000-0000-0000-0000000000c6', 'deleted@test.dev', now() - interval '1 day');
INSERT INTO auth.sessions (id, user_id, aal) VALUES
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000a1', 'aal2');
INSERT INTO auth.mfa_factors (user_id, friendly_name, factor_type, status) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'owner phone', 'totp', 'verified');
INSERT INTO public.platform_admins (user_id, note) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'owner');

-- Seven businesses: four gyms and three personal trainers.
INSERT INTO public.tenants (id, name, kind) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Gym on the App Store', 'gym'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'Coach yearly, turning renewal off', 'trainer'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'Coach on a TestFlight purchase', 'trainer'),
  ('aaaaaaaa-0000-0000-0000-000000000004', 'Gym with free access', 'gym'),
  ('aaaaaaaa-0000-0000-0000-000000000005', 'Gym still on Paddle', 'gym'),
  ('aaaaaaaa-0000-0000-0000-000000000006', 'Coach not subscribed yet', 'trainer'),
  ('aaaaaaaa-0000-0000-0000-000000000007', 'Gym in Apple grace period', 'gym');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000b1', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000b2', 'aaaaaaaa-0000-0000-0000-000000000002', 'admin');
INSERT INTO public.gym_settings (tenant_id, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '{"general":{"country":"BH"}}'),
  ('aaaaaaaa-0000-0000-0000-000000000002', '{"general":{"country":"BH"}}'),
  ('aaaaaaaa-0000-0000-0000-000000000006', '{"general":{"country":"AE"}}');
-- A member of the App Store gym who uses MTDRB Go (linked to customer c1).
INSERT INTO public.members (tenant_id, first_name, last_name, email, membership_type, join_date, user_id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Linked', 'Customer', 'linked-customer@test.dev', 'basic', current_date,
   '00000000-0000-0000-0000-0000000000c1'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'Client', 'One', 'client@test.dev', 'basic', current_date, NULL);

SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions
  (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference,
   current_period_end, cancel_at, grace_until, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'active', 'pro', 24.99, 'USD', 'apple', 'revenuecat:b1',
   now() + interval '3 days', NULL, NULL,
   '{"source":"revenuecat","product_id":"mtdrb_gym_month","plan":"gym","billing_period":"month","sandbox":false}'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'active', 'pro', 8.333, 'USD', 'apple', 'revenuecat:b2',
   now() + interval '10 days', now() + interval '10 days', NULL,
   '{"source":"revenuecat","product_id":"mtdrb_go_pro_annual","plan":"trainer_pro","billing_period":"year","sandbox":false}'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'active', 'pro', 9.99, 'USD', 'apple', 'revenuecat:t3',
   now() + interval '20 days', NULL, NULL,
   '{"source":"revenuecat","product_id":"mtdrb_go_pro_month","plan":"trainer_pro","billing_period":"month","sandbox":true}'),
  ('aaaaaaaa-0000-0000-0000-000000000004', 'active', 'pro', 0, 'USD', 'manual', NULL,
   now() + interval '5 days', NULL, NULL, '{}'),
  ('aaaaaaaa-0000-0000-0000-000000000005', 'active', 'pro', 49, 'USD', 'paddle', 'sub_live',
   now() + interval '2 days', NULL, NULL, '{}'),
  ('aaaaaaaa-0000-0000-0000-000000000007', 'past_due', 'pro', 24.99, 'USD', 'apple', 'revenuecat:g7',
   now() - interval '1 day', NULL, now() + interval '6 days',
   '{"source":"revenuecat","product_id":"mtdrb_gym_month","plan":"gym","billing_period":"month","sandbox":false}');
SELECT set_config('request.jwt.claims', '', true);

-- Customers' personal tracker subscriptions (written by apple-subscription-sync).
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id, sandbox, purchased_at, expires_at) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'tracking', 'active', 'mtdrb_tracking_annual', false, now() - interval '3 days', now() + interval '362 days'),
  ('00000000-0000-0000-0000-0000000000c2', 'tracking', 'active', 'mtdrb_tracking_annual', true, now() - interval '1 day', now() + interval '1 hour'),
  ('00000000-0000-0000-0000-0000000000c3', 'tracking', 'active', 'mtdrb_tracking_annual', false, now() - interval '400 days', now() - interval '35 days');

-- Two communities, one open report and one resolved.
INSERT INTO public.communities (id, owner_id, name, join_code) VALUES
  ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'Dawn runners', 'ABCDEFGH'),
  ('cccccccc-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c4', 'Padel club', 'HJKLMNPQ');
INSERT INTO public.community_reports (community_id, reporter_id, reason, created_at, resolved_at) VALUES
  ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c4', 'spam', now() - interval '2 days', NULL),
  ('cccccccc-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c1', 'other', now() - interval '9 days', now() - interval '8 days');

-- --------------------------------------------------------------------------
-- 1. The facts helper is internal
-- --------------------------------------------------------------------------
SELECT test.ok(NOT has_function_privilege('anon', 'public.platform_tenant_facts()', 'EXECUTE'), 'facts helper: anon cannot execute');
SELECT test.ok(NOT has_function_privilege('authenticated', 'public.platform_tenant_facts()', 'EXECUTE'), 'facts helper: signed-in users cannot execute');
SELECT test.ok(has_function_privilege('authenticated', 'public.platform_list_tenants(text, text, text, integer, integer, text, text)', 'EXECUTE'),
               'list: the new signature is the client RPC');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'platform_list_tenants' AND pronargs <> 7
), 'list: only one platform_list_tenants remains (no ambiguous overloads)');

-- Outsiders get the usual denial.
SELECT test.become('00000000-0000-0000-0000-0000000000c4', 'aal2', NULL);
SELECT test.expect_err('SELECT public.platform_overview()', '42501', 'forbidden', 'a customer cannot read the overview');
SELECT test.expect_err('SELECT public.platform_list_tenants(p_kind => ''trainer'')', '42501', 'forbidden', 'a customer cannot list businesses');
RESET ROLE;

-- --------------------------------------------------------------------------
-- 2. Overview
-- --------------------------------------------------------------------------
SELECT test.owner();
CREATE TEMP TABLE ov AS SELECT public.platform_overview() AS j;
GRANT SELECT ON ov TO PUBLIC;

SELECT test.ok((SELECT (j #>> '{totals,tenants}')::int FROM ov) = 7, 'overview: 7 businesses');
SELECT test.ok((SELECT (j #>> '{totals,gyms}')::int FROM ov) = 4, 'overview: 4 gyms');
SELECT test.ok((SELECT (j #>> '{totals,trainers}')::int FROM ov) = 3, 'overview: 3 personal trainers');
SELECT test.ok((SELECT (j #>> '{by_state,paid}')::int FROM ov) = 4, 'overview: 4 paying (2 App Store, 1 sandbox, 1 Paddle)');
SELECT test.ok((SELECT (j #>> '{by_state,awaiting_activation}')::int FROM ov) = 1, 'overview: 1 not subscribed yet');
SELECT test.ok((SELECT (j #>> '{by_state,complimentary}')::int FROM ov) = 1, 'overview: 1 with free access');
SELECT test.ok((SELECT (j #>> '{by_state,past_due}')::int FROM ov) = 1, 'overview: 1 in Apple''s grace period');

SELECT test.ok((SELECT (j #>> '{app_store,gym_month}')::int FROM ov) = 2, 'App Store: 2 gyms monthly (one in grace)');
SELECT test.ok((SELECT (j #>> '{app_store,trainer_year}')::int FROM ov) = 1, 'App Store: 1 trainer yearly');
SELECT test.ok((SELECT (j #>> '{app_store,trainer_month}')::int FROM ov) = 0, 'App Store: the sandbox trainer is not counted as real');
SELECT test.ok((SELECT (j #>> '{app_store,test}')::int FROM ov) = 1, 'App Store: 1 test purchase');
SELECT test.ok((SELECT (j #>> '{app_store,payment_issue}')::int FROM ov) = 1, 'App Store: 1 payment issue');
SELECT test.ok((SELECT (j #>> '{app_store,turning_off}')::int FROM ov) = 1, 'App Store: 1 subscription turning renewal off');
SELECT test.ok((SELECT (j ->> 'paddle_live')::int FROM ov) = 1, 'Paddle: 1 legacy subscription still live');

SELECT test.ok((SELECT (j #>> '{customers,accounts}')::int FROM ov) = 4,
               'customers: 4 accounts (no staff, no owner, no anonymous, no deleted account)');
SELECT test.ok((SELECT (j #>> '{customers,new_7d}')::int FROM ov) = 2, 'customers: 2 joined this week');
SELECT test.ok((SELECT (j #>> '{customers,linked}')::int FROM ov) = 1, 'customers: 1 linked to a gym or coach');
SELECT test.ok((SELECT (j #>> '{tracking,active}')::int FROM ov) = 1, 'tracker: 1 real subscription running');
SELECT test.ok((SELECT (j #>> '{tracking,test}')::int FROM ov) = 1, 'tracker: 1 sandbox subscription');
SELECT test.ok((SELECT (j #>> '{tracking,lapsed}')::int FROM ov) = 1, 'tracker: 1 whose paid year ended');

SELECT test.ok((SELECT (j #>> '{communities,total}')::int FROM ov) = 2, 'communities: 2');
SELECT test.ok((SELECT (j #>> '{communities,open_reports}')::int FROM ov) = 1, 'communities: 1 open report');
SELECT test.ok((SELECT (j #>> '{communities,oldest_open_report_at}') IS NOT NULL FROM ov), 'communities: the oldest open report''s date');
SELECT test.ok((SELECT j::text NOT LIKE '%Dawn runners%' AND j::text NOT LIKE '%spam%' FROM ov),
               'communities: counts only - no names or report content');

-- Ending soon: the grant running out and the subscription set not to renew -
-- not the Paddle or App Store plans that renew on their own.
SELECT test.ok((SELECT jsonb_array_length(j -> 'ending_soon') FROM ov) = 2, 'ending soon: exactly 2');
SELECT test.ok((SELECT array_agg(e ->> 'name' ORDER BY e ->> 'name') FROM ov, jsonb_array_elements(j -> 'ending_soon') e)
               = ARRAY['Coach yearly, turning renewal off', 'Gym with free access'],
               'ending soon: the free access ending and the subscription turning renewal off');
SELECT test.ok((SELECT j #>> '{awaiting_activation,0,kind}' FROM ov) = 'trainer', 'not subscribed: rows carry the business type');

-- --------------------------------------------------------------------------
-- 3. Businesses list
-- --------------------------------------------------------------------------
SELECT test.ok((public.platform_list_tenants(p_kind => 'trainer') ->> 'total')::int = 3, 'list: 3 personal trainers');
SELECT test.ok((public.platform_list_tenants(p_kind => 'gym') ->> 'total')::int = 4, 'list: 4 gyms');
SELECT test.ok((public.platform_list_tenants(p_kind => ' GYM ') ->> 'total')::int = 4, 'list: the type is trimmed and case-blind');
SELECT test.ok((public.platform_list_tenants() ->> 'total')::int = 7, 'list: no type = every business');
SELECT test.ok((public.platform_list_tenants(NULL, 'all', 'created_desc', 25, 0) ->> 'total')::int = 7,
               'list: the old positional call still works');
SELECT test.expect_err('SELECT public.platform_list_tenants(p_kind => ''studio'')', '22023', 'Unknown business type', 'list: an unknown type is refused');
SELECT test.ok((public.platform_list_tenants(p_filter => 'ending_soon') ->> 'total')::int = 2, 'list: ending_soon matches the overview');
SELECT test.ok((public.platform_list_tenants(p_kind => 'trainer', p_country => 'BH') ->> 'total')::int = 1, 'list: type and country together');

CREATE TEMP TABLE yearly AS
  SELECT r AS row FROM jsonb_array_elements(public.platform_list_tenants(p_search => 'turning renewal') -> 'rows') r;
GRANT SELECT ON yearly TO PUBLIC;
SELECT test.ok((SELECT row ->> 'kind' FROM yearly) = 'trainer', 'list row: kind');
SELECT test.ok((SELECT row #>> '{subscription,app_plan}' FROM yearly) = 'trainer_pro', 'list row: App Store plan');
SELECT test.ok((SELECT row #>> '{subscription,billing_period}' FROM yearly) = 'year', 'list row: billing period');
SELECT test.ok((SELECT (row #>> '{subscription,is_test}')::boolean FROM yearly) = false, 'list row: a real purchase');
SELECT test.ok((SELECT row #>> '{subscription,ends_at}' FROM yearly) IS NOT NULL, 'list row: when access ends');

SELECT test.ok((SELECT (r #>> '{subscription,is_test}')::boolean
                FROM jsonb_array_elements(public.platform_list_tenants(p_search => 'TestFlight') -> 'rows') r) = true,
               'list row: a sandbox purchase is marked as a test');
SELECT test.ok((SELECT r #>> '{subscription,app_plan}'
                FROM jsonb_array_elements(public.platform_list_tenants(p_search => 'Paddle') -> 'rows') r) IS NULL,
               'list row: a Paddle plan has no App Store plan');

-- --------------------------------------------------------------------------
-- 4. One business
-- --------------------------------------------------------------------------
SELECT test.ok((public.platform_tenant_detail('aaaaaaaa-0000-0000-0000-000000000002') #>> '{tenant,kind}') = 'trainer', 'detail: kind');
SELECT test.ok((public.platform_tenant_detail('aaaaaaaa-0000-0000-0000-000000000002') #>> '{subscription,product_id}') = 'mtdrb_go_pro_annual', 'detail: App Store product');
SELECT test.ok((public.platform_tenant_detail('aaaaaaaa-0000-0000-0000-000000000002') #>> '{subscription,cancel_at}') IS NOT NULL, 'detail: renewal turned off');
SELECT test.ok((public.platform_tenant_detail('aaaaaaaa-0000-0000-0000-000000000007') #>> '{subscription,grace_until}') IS NOT NULL, 'detail: grace period end');
SELECT test.ok((public.platform_tenant_detail('aaaaaaaa-0000-0000-0000-000000000005') #>> '{subscription,product_id}') IS NULL, 'detail: no App Store product for Paddle');
SELECT test.ok((public.platform_tenant_detail('aaaaaaaa-0000-0000-0000-000000000004') #>> '{subscription,ends_at}') IS NOT NULL, 'detail: free access end date');

-- --------------------------------------------------------------------------
-- 5. By country
-- --------------------------------------------------------------------------
CREATE TEMP TABLE bc AS SELECT public.platform_gyms_by_country() AS j;
GRANT SELECT ON bc TO PUBLIC;
SELECT test.ok((SELECT (j ->> 'total')::int FROM bc) = 7, 'by country: every business counted once');
SELECT test.ok((SELECT (j ->> 'gyms')::int FROM bc) = 4 AND (SELECT (j ->> 'trainers')::int FROM bc) = 3, 'by country: gyms and trainers totals');
SELECT test.ok((SELECT (r ->> 'businesses')::int FROM bc, jsonb_array_elements(j -> 'rows') r WHERE r ->> 'country' = 'BH') = 2, 'by country: Bahrain has 2 businesses');
SELECT test.ok((SELECT (r ->> 'gyms')::int FROM bc, jsonb_array_elements(j -> 'rows') r WHERE r ->> 'country' = 'BH') = 1, 'by country: 1 gym in Bahrain');
SELECT test.ok((SELECT (r ->> 'trainers')::int FROM bc, jsonb_array_elements(j -> 'rows') r WHERE r ->> 'country' = 'BH') = 1, 'by country: 1 trainer in Bahrain');
SELECT test.ok((SELECT (r ->> 'paid')::int FROM bc, jsonb_array_elements(j -> 'rows') r WHERE r ->> 'country' IS NULL) = 1,
               'by country: paying leaves the sandbox purchase out (only the Paddle gym counts where no country is set)');

RESET ROLE;
SELECT 'ALL PASSED: ' || n || ' checks' FROM test.counter;
ROLLBACK;
