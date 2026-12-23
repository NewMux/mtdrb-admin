-- Tests for 20261225090000_owner_console_customers.sql: the owner console's
-- customers (list, detail, free tracker access) and what free access unlocks.
-- Same setup as the other platform tests (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/owner_console_customers.test.sql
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

CREATE FUNCTION test.owner() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM test.become('00000000-0000-0000-0000-0000000000a1', 'aal2', '11111111-1111-1111-1111-111111111111');
END;
$$;

-- The tracker status as a given customer sees it.
CREATE FUNCTION test.status_of(p_user uuid) RETURNS jsonb
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM test.become(p_user, 'aal1', NULL);
  RETURN public.portal_tracking_status(current_date);
END;
$$;

-- --------------------------------------------------------------------------
-- Fixtures
--   c1 subscribes (App Store), c2 has a TestFlight purchase, c3's year ended,
--   c4 has nothing yet, c5 is banned, c6 is a member of Alpha Gym (a customer
--   linked to a business). s1 is Alpha Gym's admin (staff, not a customer).
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, created_at, last_sign_in_at, banned_until, is_anonymous, deleted_at) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'owner@test.dev',     now() - interval '90 days', now(), NULL, false, NULL),
  ('00000000-0000-0000-0000-0000000000a2', 'aal1admin@test.dev', now() - interval '90 days', now(), NULL, false, NULL),
  ('00000000-0000-0000-0000-0000000000b1', 'staff@test.dev',     now() - interval '80 days', now(), NULL, false, NULL),
  ('00000000-0000-0000-0000-0000000000c1', 'sub@test.dev',       now() - interval '60 days', now() - interval '1 day', NULL, false, NULL),
  ('00000000-0000-0000-0000-0000000000c2', 'tester@test.dev',    now() - interval '50 days', now(), NULL, false, NULL),
  ('00000000-0000-0000-0000-0000000000c3', 'ended@test.dev',     now() - interval '400 days', now() - interval '30 days', NULL, false, NULL),
  ('00000000-0000-0000-0000-0000000000c4', 'plain@test.dev',     now() - interval '2 days', NULL, NULL, false, NULL),
  ('00000000-0000-0000-0000-0000000000c5', 'banned@test.dev',    now() - interval '20 days', now() - interval '10 days', now() + interval '100 years', false, NULL),
  ('00000000-0000-0000-0000-0000000000c6', 'member@test.dev',    now() - interval '10 days', now(), NULL, false, NULL),
  ('00000000-0000-0000-0000-0000000000d1', NULL,                 now() - interval '1 day', NULL, NULL, true, NULL),
  ('00000000-0000-0000-0000-0000000000d2', 'gone@test.dev',      now() - interval '5 days', NULL, NULL, false, now() - interval '1 day');

INSERT INTO auth.sessions (id, user_id, aal) VALUES
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000a1', 'aal2'),
  ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-0000000000a2', 'aal1');
INSERT INTO auth.mfa_factors (user_id, friendly_name, factor_type, status) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'owner phone', 'totp', 'verified'),
  ('00000000-0000-0000-0000-0000000000a2', 'aal1 phone',  'totp', 'verified'),
  ('00000000-0000-0000-0000-0000000000c1', 'sub phone',   'totp', 'verified');
INSERT INTO public.platform_admins (user_id, note) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'owner'),
  ('00000000-0000-0000-0000-0000000000a2', 'aal1 only');

INSERT INTO public.tenants (id, name, kind) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Gym', 'gym');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000b1', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin');
INSERT INTO public.members (tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, user_id) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Mona', 'Member', 'member@test.dev', 'Monthly', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000c6');

INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id, store, sandbox, purchased_at, expires_at) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'tracking', 'active',  'mtdrb_tracking_annual', 'app_store', false, now() - interval '10 days', now() + interval '355 days'),
  ('00000000-0000-0000-0000-0000000000c2', 'tracking', 'active',  'mtdrb_tracking_annual', 'app_store', true,  now() - interval '1 day',   now() + interval '1 hour'),
  ('00000000-0000-0000-0000-0000000000c3', 'tracking', 'active',  'mtdrb_tracking_annual', 'app_store', false, now() - interval '400 days', now() - interval '35 days');

-- --------------------------------------------------------------------------
-- 1. Privileges: the table and the helper are closed, the RPCs gate themselves
-- --------------------------------------------------------------------------
SELECT test.ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.platform_tracking_grants'::regclass), 'grants table: RLS on');
SELECT test.ok(NOT has_table_privilege('authenticated', 'public.platform_tracking_grants', 'SELECT'), 'grants table: signed-in users cannot read it');
SELECT test.ok(NOT has_table_privilege('authenticated', 'public.platform_tracking_grants', 'INSERT'), 'grants table: signed-in users cannot write it');
SELECT test.ok(NOT has_table_privilege('anon', 'public.platform_tracking_grants', 'SELECT'), 'grants table: anon cannot read it');
SELECT test.ok(NOT has_function_privilege('authenticated', 'public.platform_customer_facts()', 'EXECUTE')
               AND NOT has_function_privilege('anon', 'public.platform_customer_facts()', 'EXECUTE'), 'the facts helper is internal');
SELECT test.ok(has_function_privilege('authenticated', 'public.platform_list_customers(text, text, text, integer, integer)', 'EXECUTE')
               AND NOT has_function_privilege('anon', 'public.platform_list_customers(text, text, text, integer, integer)', 'EXECUTE'),
               'list: signed-in only');
SELECT test.ok(NOT has_function_privilege('anon', 'public.platform_grant_tracking(uuid, timestamptz, text)', 'EXECUTE')
               AND NOT has_function_privilege('anon', 'public.platform_revoke_tracking(uuid, text)', 'EXECUTE')
               AND NOT has_function_privilege('anon', 'public.platform_customer_detail(uuid)', 'EXECUTE'), 'anon reaches none of them');
SELECT test.ok(NOT has_function_privilege('authenticated', 'public.fitness_tracking_via(uuid)', 'EXECUTE'), 'fitness_tracking_via stays internal');

DO $$
DECLARE
  c text;
BEGIN
  FOREACH c IN ARRAY ARRAY[
    $q$SELECT public.platform_list_customers()$q$,
    $q$SELECT public.platform_customer_detail('00000000-0000-0000-0000-0000000000c4')$q$,
    $q$SELECT public.platform_grant_tracking('00000000-0000-0000-0000-0000000000c4', NULL, 'because')$q$,
    $q$SELECT public.platform_revoke_tracking('00000000-0000-0000-0000-0000000000c4', 'because')$q$
  ] LOOP
    PERFORM test.become('00000000-0000-0000-0000-0000000000b1', 'aal2', NULL);
    PERFORM test.expect_err(c, '42501', 'forbidden', 'a gym admin is refused: ' || left(c, 60));
    PERFORM test.become('00000000-0000-0000-0000-0000000000c4', 'aal1', NULL);
    PERFORM test.expect_err(c, '42501', 'forbidden', 'a customer is refused: ' || left(c, 60));
    PERFORM test.become('00000000-0000-0000-0000-0000000000a2', 'aal1', '22222222-2222-2222-2222-222222222222');
    PERFORM test.expect_err(c, '42501', 'forbidden', 'a platform admin without MFA is refused: ' || left(c, 60));
    PERFORM test.become_anon();
    PERFORM test.expect_err(c, '42501', NULL, 'anon is refused: ' || left(c, 60));
  END LOOP;
  RESET ROLE;
END
$$;
SELECT test.ok((SELECT count(*) FROM public.platform_tracking_grants) = 0, 'refused calls gave nothing');

-- --------------------------------------------------------------------------
-- 2. The list: customers only, each with their tracker's state
-- --------------------------------------------------------------------------
SELECT test.owner();
SELECT public.platform_list_customers(NULL, 'all', 'email_asc', 100, 0) AS l \gset
SELECT test.ok((:'l'::jsonb ->> 'total')::int = 6, 'six customers: not staff, admins, anonymous or deleted accounts');
SELECT test.ok((SELECT array_agg(r ->> 'email' ORDER BY ord) FROM jsonb_array_elements(:'l'::jsonb -> 'rows') WITH ORDINALITY AS x(r, ord))
               = ARRAY['banned@test.dev', 'ended@test.dev', 'member@test.dev', 'plain@test.dev', 'sub@test.dev', 'tester@test.dev'],
               'sorted by email');
SELECT test.ok((SELECT r -> 'tracking' ->> 'state' FROM jsonb_array_elements(:'l'::jsonb -> 'rows') AS r WHERE r ->> 'email' = 'sub@test.dev') = 'subscribed', 'a live App Store purchase is subscribed');
SELECT test.ok((SELECT r -> 'tracking' ->> 'state' FROM jsonb_array_elements(:'l'::jsonb -> 'rows') AS r WHERE r ->> 'email' = 'tester@test.dev') = 'test', 'a sandbox purchase is a test');
SELECT test.ok((SELECT r -> 'tracking' ->> 'state' FROM jsonb_array_elements(:'l'::jsonb -> 'rows') AS r WHERE r ->> 'email' = 'ended@test.dev') = 'lapsed', 'an expired year is lapsed');
SELECT test.ok((SELECT r -> 'tracking' ->> 'state' FROM jsonb_array_elements(:'l'::jsonb -> 'rows') AS r WHERE r ->> 'email' = 'plain@test.dev') = 'none', 'never bought: none');
SELECT test.ok((SELECT (r ->> 'banned')::boolean FROM jsonb_array_elements(:'l'::jsonb -> 'rows') AS r WHERE r ->> 'email' = 'banned@test.dev'), 'a ban shows');
SELECT test.ok((SELECT (r ->> 'links')::int FROM jsonb_array_elements(:'l'::jsonb -> 'rows') AS r WHERE r ->> 'email' = 'member@test.dev') = 1, 'a gym member shows one link');
SELECT test.ok(:'l'::jsonb -> 'counts' = '{"all": 6, "subscribed": 1, "trial": 0, "free": 0, "test": 1, "lapsed": 1, "none": 3, "banned": 1}'::jsonb, 'counts per state');

SELECT test.ok((public.platform_list_customers('SUB@', 'all', 'created_desc', 25, 0) ->> 'total')::int = 1, 'search by email, any case');
SELECT test.ok((public.platform_list_customers(NULL, 'banned', 'created_desc', 25, 0) -> 'rows' -> 0 ->> 'email') = 'banned@test.dev', 'banned filter');
SELECT test.ok((public.platform_list_customers(NULL, 'none', 'created_desc', 25, 0) ->> 'total')::int = 3, 'no tracker filter');
-- newest first: plain (2 days), member (10), banned (20), tester (50), sub (60), ended (400)
SELECT test.ok((public.platform_list_customers(NULL, 'all', 'created_desc', 2, 2) -> 'rows' -> 0 ->> 'email') = 'banned@test.dev'
               AND (public.platform_list_customers(NULL, 'all', 'created_desc', 2, 2) -> 'rows' -> 1 ->> 'email') = 'tester@test.dev', 'newest first, paged');
SELECT test.expect_err($q$SELECT public.platform_list_customers(NULL, 'vip')$q$, '22023', 'Unknown filter', 'unknown filter');
SELECT test.expect_err($q$SELECT public.platform_list_customers(NULL, 'all', 'random')$q$, '22023', 'Unknown sort', 'unknown sort');
SELECT test.expect_err(format($q$SELECT public.platform_list_customers(%L)$q$, repeat('x', 101)), '22023', 'too long', 'long search');

-- --------------------------------------------------------------------------
-- 3. One customer
-- --------------------------------------------------------------------------
SELECT public.platform_customer_detail('00000000-0000-0000-0000-0000000000c1') AS d1 \gset
SELECT test.ok((:'d1'::jsonb -> 'customer' ->> 'email') = 'sub@test.dev' AND (:'d1'::jsonb -> 'customer' ->> 'mfa_factors')::int = 1, 'the account');
SELECT test.ok((:'d1'::jsonb -> 'tracking' -> 'purchase' ->> 'product_id') = 'mtdrb_tracking_annual'
               AND NOT (:'d1'::jsonb -> 'tracking' -> 'purchase' ->> 'sandbox')::boolean
               AND (:'d1'::jsonb -> 'tracking' -> 'purchase' ->> 'expires_at') IS NOT NULL, 'the purchase, with its renewal date');
SELECT test.ok(:'d1'::jsonb -> 'tracking' -> 'free_access' = 'null'::jsonb, 'no free access');
SELECT public.platform_customer_detail('00000000-0000-0000-0000-0000000000c6') AS d6 \gset
SELECT test.ok((:'d6'::jsonb -> 'links' -> 0 ->> 'name') = 'Alpha Gym' AND (:'d6'::jsonb -> 'links' -> 0 ->> 'kind') = 'gym'
               AND (:'d6'::jsonb -> 'links' -> 0 ->> 'member_status') = 'active', 'the gym they belong to');
SELECT test.ok(:'d6'::jsonb -> 'communities' = '{"owner": 0, "admin": 0, "member": 0}'::jsonb, 'community counts');
SELECT test.expect_err($q$SELECT public.platform_customer_detail('00000000-0000-0000-0000-0000000000b1')$q$, 'P0002', 'Customer not found', 'staff are not customers');
SELECT test.expect_err($q$SELECT public.platform_customer_detail('00000000-0000-0000-0000-0000000000d2')$q$, 'P0002', 'Customer not found', 'a deleted account is not shown');
SELECT test.expect_err($q$SELECT public.platform_customer_detail('00000000-0000-0000-0000-0000000000ee')$q$, 'P0002', 'Customer not found', 'unknown id');

-- --------------------------------------------------------------------------
-- 4. Free tracker access: refusals
-- --------------------------------------------------------------------------
SELECT test.expect_err($q$SELECT public.platform_grant_tracking('00000000-0000-0000-0000-0000000000c1', NULL, 'long enough')$q$,
                       '55000', 'through the App Store', 'never over a live App Store purchase');
SELECT test.expect_err($q$SELECT public.platform_grant_tracking('00000000-0000-0000-0000-0000000000c2', NULL, 'long enough')$q$,
                       '55000', 'through the App Store', 'nor over a test purchase still running');
SELECT test.expect_err($q$SELECT public.platform_grant_tracking('00000000-0000-0000-0000-0000000000b1', NULL, 'long enough')$q$,
                       '55000', 'belongs to a business', 'staff get it with their business''s plan');
SELECT test.expect_err($q$SELECT public.platform_grant_tracking('00000000-0000-0000-0000-0000000000a1', NULL, 'long enough')$q$,
                       '55000', 'your own account', 'not for yourself');
SELECT test.expect_err($q$SELECT public.platform_grant_tracking('00000000-0000-0000-0000-0000000000c4', NULL, 'ab')$q$, '22023', 'reason', 'short reason');
SELECT test.expect_err($q$SELECT public.platform_grant_tracking('00000000-0000-0000-0000-0000000000c4', now() - interval '1 day', 'long enough')$q$, '22023', 'future', 'past end');
SELECT test.expect_err($q$SELECT public.platform_grant_tracking('00000000-0000-0000-0000-0000000000c4', now() + interval '6 years', 'long enough')$q$, '22023', 'within 5 years', 'too far');
SELECT test.expect_err($q$SELECT public.platform_revoke_tracking('00000000-0000-0000-0000-0000000000c4', 'long enough')$q$, '55000', 'no free tracker access', 'nothing to end');

-- Before: c4 cannot log.
SELECT test.ok((test.status_of('00000000-0000-0000-0000-0000000000c4') ->> 'unlocked')::boolean = false, 'c4 starts locked');
SELECT test.expect_err($q$SELECT public.portal_workout_save(NULL, current_date, 'Push', '[{"exercise": "Bench press", "reps": 5, "weight_kg": 60}]'::jsonb)$q$,
                       '42501', 'personal tracker subscription', 'c4 cannot log a workout yet');

-- --------------------------------------------------------------------------
-- 5. Free tracker access: give, use, change, end
-- --------------------------------------------------------------------------
SELECT test.owner();
SELECT test.ok((public.platform_grant_tracking('00000000-0000-0000-0000-0000000000c4', now() + interval '30 days', 'App Review demo') ->> 'user_id')
               = '00000000-0000-0000-0000-0000000000c4', 'free access given');
RESET ROLE;
SELECT test.ok(public.fitness_tracking_via('00000000-0000-0000-0000-0000000000c4') = 'complimentary', 'the unlock comes from free access');
SELECT test.status_of('00000000-0000-0000-0000-0000000000c4') AS s4 \gset
SELECT test.ok((:'s4'::jsonb ->> 'unlocked')::boolean, 'the app sees it unlocked');
SELECT test.ok((:'s4'::jsonb ->> 'via') = 'purchase', 'older apps see it like a purchase');
SELECT test.ok((:'s4'::jsonb ->> 'free_access')::boolean AND (:'s4'::jsonb ->> 'free_access_until') IS NOT NULL, 'and it says it is free access, with its end');
SELECT test.ok((public.portal_workout_save(NULL, current_date, 'Push', '[{"exercise": "Bench press", "reps": 5, "weight_kg": 60}]'::jsonb)) IS NOT NULL,
               'c4 can log a workout now');
RESET ROLE;
SELECT test.ok((test.status_of('00000000-0000-0000-0000-0000000000c1') ->> 'free_access')::boolean = false
               AND (test.status_of('00000000-0000-0000-0000-0000000000c1') ->> 'via') = 'purchase', 'a subscriber''s status is unchanged');
SELECT test.ok((test.status_of('00000000-0000-0000-0000-0000000000c3') ->> 'unlocked')::boolean = false
               AND (test.status_of('00000000-0000-0000-0000-0000000000c3') ->> 'free_access')::boolean = false, 'a lapsed customer stays locked');
RESET ROLE;

SELECT test.owner();
SELECT test.ok((public.platform_list_customers(NULL, 'free', 'created_desc', 25, 0) -> 'rows' -> 0 ->> 'email') = 'plain@test.dev', 'the free filter finds them');
SELECT test.ok((public.platform_customer_detail('00000000-0000-0000-0000-0000000000c4') -> 'tracking' -> 'free_access' ->> 'active')::boolean, 'detail shows free access');
-- change it to no end date
SELECT public.platform_grant_tracking('00000000-0000-0000-0000-0000000000c4', NULL, 'Partner, no end');
SELECT test.ok((public.platform_customer_detail('00000000-0000-0000-0000-0000000000c4') -> 'tracking' -> 'free_access' ->> 'until') IS NULL, 'no end date');
SELECT test.ok((SELECT count(*) FROM jsonb_array_elements(public.platform_customer_detail('00000000-0000-0000-0000-0000000000c4') -> 'audit') AS a
                WHERE a ->> 'action' = 'grant_tracking') = 2, 'both grants in the customer''s activity');
RESET ROLE;
SELECT test.ok((SELECT (details ->> 'had_free_access')::boolean AND details ->> 'before_until' IS NOT NULL AND details ->> 'until' IS NULL
                FROM public.platform_audit_log WHERE action = 'grant_tracking' ORDER BY id DESC LIMIT 1), 'the change records what it was');
SELECT test.ok((SELECT actor_email FROM public.platform_audit_log WHERE action = 'grant_tracking' ORDER BY id DESC LIMIT 1) = 'owner@test.dev',
               'audited as the calling owner');

SELECT test.owner();
SELECT public.platform_revoke_tracking('00000000-0000-0000-0000-0000000000c4', 'Review finished');
RESET ROLE;
SELECT test.ok(public.fitness_tracking_via('00000000-0000-0000-0000-0000000000c4') IS NULL, 'ended: locked again');
SELECT test.ok((SELECT count(*) FROM public.platform_tracking_grants) = 0, 'the grant is gone');
SELECT test.ok((SELECT details ->> 'email' FROM public.platform_audit_log WHERE action = 'revoke_tracking') = 'plain@test.dev', 'the end is audited');
SELECT test.ok((SELECT count(*) FROM public.fitness_workouts WHERE user_id = '00000000-0000-0000-0000-0000000000c4') = 1, 'what they logged stays theirs');

-- An expired grant unlocks nothing and reads as lapsed.
INSERT INTO public.platform_tracking_grants (user_id, until) VALUES ('00000000-0000-0000-0000-0000000000c6', now() - interval '1 day');
SELECT test.ok(public.fitness_tracking_via('00000000-0000-0000-0000-0000000000c6') IS NULL, 'an expired grant unlocks nothing');
SELECT test.owner();
SELECT test.ok((public.platform_customer_detail('00000000-0000-0000-0000-0000000000c6') -> 'tracking' ->> 'state') = 'lapsed', 'and reads as lapsed');
-- It can be given again.
SELECT public.platform_grant_tracking('00000000-0000-0000-0000-0000000000c6', now() + interval '14 days', 'Renewed for support');
SELECT test.ok((public.platform_customer_detail('00000000-0000-0000-0000-0000000000c6') -> 'tracking' ->> 'state') = 'free', 'given again');
RESET ROLE;

-- Banning a customer works with the existing control, and the list shows it.
SELECT test.owner();
SELECT public.platform_ban_user('00000000-0000-0000-0000-0000000000c4', 'Spam reports');
SELECT test.ok((public.platform_list_customers(NULL, 'banned', 'created_desc', 25, 0) ->> 'total')::int = 2, 'the ban shows in the list');
SELECT test.ok((SELECT count(*) FROM jsonb_array_elements(public.platform_customer_detail('00000000-0000-0000-0000-0000000000c4') -> 'audit') AS a
                WHERE a ->> 'action' = 'ban_user') = 1, 'and in the customer''s activity');
RESET ROLE;

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
