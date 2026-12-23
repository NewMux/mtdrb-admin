-- Tests for 20270119090000_monthly_and_yearly_prices.sql: every plan sold by the month
-- or the year with 7 days free, and no free trial ever counted as revenue.
-- Same setup as the other platform tests (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/monthly_and_yearly_prices.test.sql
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

-- RPC results, saved while acting as the owner and checked afterwards.
CREATE TEMP TABLE res (k text PRIMARY KEY, j jsonb NOT NULL);
GRANT ALL ON res TO PUBLIC;
CREATE FUNCTION test.r(p_k text) RETURNS jsonb
LANGUAGE sql AS $$ SELECT j FROM res WHERE k = p_k $$;

-- --------------------------------------------------------------------------
-- Fixtures
--   b1 a gym on its free trial (monthly), b2 a gym whose first payment failed
--   when the trial ended (Apple's grace period), b3 a trainer paying yearly,
--   b4 a gym paying yearly (it is sold now), b5 a trainer whose trial lapsed.
--   c1 pays monthly (renews in 12 days), c2 is on a monthly trial, c3 on a
--   yearly trial they turned off, c4 pays yearly but turned renewal off
--   (ends in 10 days), c5's trial lapsed, c6 tries it in Apple's sandbox.
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, created_at)
SELECT ('00000000-0000-0000-0000-0000000000' || u)::uuid, u || '@test.dev', now() - interval '20 days'
FROM unnest(ARRAY['a1', 'b1', 'b2', 'b3', 'b4', 'b5', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6']) AS u;
INSERT INTO auth.sessions (id, user_id, aal) VALUES
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000a1', 'aal2');
INSERT INTO auth.mfa_factors (user_id, friendly_name, factor_type, status) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'owner phone', 'totp', 'verified');
INSERT INTO public.platform_admins (user_id, note) VALUES ('00000000-0000-0000-0000-0000000000a1', 'owner');

INSERT INTO public.tenants (id, name, kind, created_at)
SELECT ('aaaaaaaa-0000-0000-0000-00000000000' || n)::uuid, 'Business ' || n, CASE WHEN n IN (3, 5) THEN 'trainer' ELSE 'gym' END, now() - interval '20 days'
FROM generate_series(1, 5) AS n;
INSERT INTO public.memberships (user_id, tenant_id, role)
SELECT ('00000000-0000-0000-0000-0000000000b' || n)::uuid, ('aaaaaaaa-0000-0000-0000-00000000000' || n)::uuid, 'admin'
FROM generate_series(1, 5) AS n;

SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions
  (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference,
   trial_end, current_period_end, grace_until, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'trialing', 'pro', 0, 'USD', 'apple', 'revenuecat:00000000-0000-0000-0000-0000000000b1',
   now() + interval '5 days', now() + interval '5 days', NULL,
   '{"product_id":"mtdrb_gym_month","plan":"gym","billing_period":"month","period_type":"trial","sandbox":false}'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'past_due', 'pro', 0, 'USD', 'apple', 'revenuecat:00000000-0000-0000-0000-0000000000b2',
   NULL, now() - interval '1 day', now() + interval '6 days',
   '{"product_id":"mtdrb_gym_month","plan":"gym","billing_period":"month","period_type":"trial","sandbox":false}'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'active', 'pro', 10.833, 'USD', 'apple', 'revenuecat:00000000-0000-0000-0000-0000000000b3',
   NULL, now() + interval '300 days', NULL,
   '{"product_id":"mtdrb_go_pro_annual","plan":"trainer_pro","billing_period":"year","period_type":"normal","sandbox":false}'),
  ('aaaaaaaa-0000-0000-0000-000000000004', 'active', 'pro', 20.833, 'USD', 'apple', 'revenuecat:00000000-0000-0000-0000-0000000000b4',
   NULL, now() + interval '300 days', NULL,
   '{"product_id":"mtdrb_gym_annual","plan":"gym","billing_period":"year","period_type":"normal","sandbox":false}'),
  ('aaaaaaaa-0000-0000-0000-000000000005', 'expired', 'pro', 0, 'USD', 'apple', 'revenuecat:00000000-0000-0000-0000-0000000000b5',
   NULL, now() - interval '3 days', NULL,
   '{"product_id":"mtdrb_go_pro_month","plan":"trainer_pro","billing_period":"month","period_type":"trial","sandbox":false}');
SELECT set_config('request.jwt.claims', '', true);

INSERT INTO public.app_entitlements
  (user_id, entitlement, status, product_id, sandbox, purchased_at, expires_at, billing_period, is_trial, cancel_at) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'tracking', 'active',  'mtdrb_tracking_month',  false, now() - interval '18 days', now() + interval '12 days', 'month', false, NULL),
  ('00000000-0000-0000-0000-0000000000c2', 'tracking', 'active',  'mtdrb_tracking_month',  false, now() - interval '2 days',  now() + interval '5 days',  'month', true,  NULL),
  ('00000000-0000-0000-0000-0000000000c3', 'tracking', 'active',  'mtdrb_tracking_annual', false, now() - interval '3 days',  now() + interval '4 days',  'year',  true,  now() + interval '4 days'),
  ('00000000-0000-0000-0000-0000000000c4', 'tracking', 'active',  'mtdrb_tracking_annual', false, now() - interval '19 days', now() + interval '10 days', 'year',  false, now() + interval '10 days'),
  ('00000000-0000-0000-0000-0000000000c5', 'tracking', 'revoked', 'mtdrb_tracking_month',  false, now() - interval '9 days',  now() - interval '2 days',  'month', true,  now() - interval '2 days'),
  ('00000000-0000-0000-0000-0000000000c6', 'tracking', 'active',  'mtdrb_tracking_month',  true,  now() - interval '1 day',   now() + interval '6 days',  'month', true,  NULL);

-- --------------------------------------------------------------------------
-- 1. What the database keeps, and who may touch it
-- --------------------------------------------------------------------------
SELECT test.ok(NOT has_function_privilege('authenticated', 'public.platform_never_paid(uuid)', 'EXECUTE')
               AND NOT has_function_privilege('anon', 'public.platform_never_paid(uuid)', 'EXECUTE')
               AND NOT has_function_privilege('authenticated', 'public.platform_live_plan_counts()', 'EXECUTE')
               AND NOT has_function_privilege('anon', 'public.platform_live_plan_counts()', 'EXECUTE')
               AND NOT has_function_privilege('authenticated', 'public.platform_customer_facts()', 'EXECUTE')
               AND NOT has_function_privilege('anon', 'public.platform_customer_facts()', 'EXECUTE'), 'the helpers stay internal');
SELECT test.ok(has_function_privilege('service_role', 'public.platform_live_plan_counts()', 'EXECUTE')
               AND has_function_privilege('service_role', 'public.platform_customer_facts()', 'EXECUTE'), 'the server can still use them');
SELECT test.ok(NOT has_table_privilege('authenticated', 'public.app_entitlements', 'UPDATE')
               AND NOT has_table_privilege('authenticated', 'public.app_entitlements', 'SELECT'), 'nobody can turn their own trial into a payment');
SELECT test.expect_err($q$UPDATE public.app_entitlements SET billing_period = 'week' WHERE user_id = '00000000-0000-0000-0000-0000000000c1'$q$,
                       '23514', NULL, 'a tracker is monthly or yearly');
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id) VALUES
  ('00000000-0000-0000-0000-0000000000b1', 'tracking', 'revoked', 'mtdrb_tracking_annual');
SELECT test.ok((SELECT billing_period = 'year' AND NOT is_trial AND cancel_at IS NULL FROM public.app_entitlements
                WHERE user_id = '00000000-0000-0000-0000-0000000000b1'), 'a row written before this is a paid year');
SELECT test.ok(public.platform_plan_key('tracking', 'month') = 'tracker_month' AND public.platform_plan_key('tracking', 'year') = 'tracker'
               AND public.platform_plan_key('tracking', NULL) = 'tracker' AND public.platform_plan_key('gym', 'year') = 'gym_year', 'plan keys');

-- --------------------------------------------------------------------------
-- 2. Paying is paying: no trial, no failed first payment
-- --------------------------------------------------------------------------
SELECT test.ok(public.is_tenant_entitled('aaaaaaaa-0000-0000-0000-000000000001')
               AND public.is_tenant_entitled('aaaaaaaa-0000-0000-0000-000000000002')
               AND NOT public.is_tenant_entitled('aaaaaaaa-0000-0000-0000-000000000005'), 'a trial and its grace period open the business; a lapsed trial does not');
SELECT test.ok((SELECT row(c.gym_month, c.gym_year, c.trainer_month, c.trainer_year, c.tracker_month, c.tracker, c.paying_businesses, c.paying_customers)
                       = row(0, 1, 0, 1, 1, 1, 2, 2)
                FROM public.platform_live_plan_counts() AS c), 'live counts: a yearly gym, a yearly trainer, one monthly and one yearly tracker');
SELECT set_config('role', 'service_role', true);
SELECT public.platform_take_daily_snapshot();
RESET ROLE;
SELECT test.ok((SELECT row(gym_year, trainer_year, tracker_month, tracker, paying_businesses, paying_customers) = row(1, 1, 1, 1, 2, 2)
                FROM public.platform_daily_metrics), 'the daily history keeps the two trackers apart');

INSERT INTO public.platform_billing_events
  (event_id, type, environment, user_id, plan, billing_period, original_transaction_id, product_id, country_code, period_type, price, event_at) VALUES
  ('p-c1-start', 'INITIAL_PURCHASE', 'PRODUCTION', '00000000-0000-0000-0000-0000000000c1', 'tracking', 'month', 'o1', 'mtdrb_tracking_month', 'KW', 'TRIAL', 0, now() - interval '18 days'),
  ('p-c1-paid',  'RENEWAL',          'PRODUCTION', '00000000-0000-0000-0000-0000000000c1', 'tracking', 'month', 'o1', 'mtdrb_tracking_month', 'KW', 'NORMAL', 4.99, now() - interval '11 days'),
  ('p-c2-start', 'INITIAL_PURCHASE', 'PRODUCTION', '00000000-0000-0000-0000-0000000000c2', 'tracking', 'month', 'o2', 'mtdrb_tracking_month', 'KW', 'TRIAL', 0, now() - interval '2 days'),
  ('p-c5-start', 'INITIAL_PURCHASE', 'PRODUCTION', '00000000-0000-0000-0000-0000000000c5', 'tracking', 'month', 'o5', 'mtdrb_tracking_month', 'KW', 'TRIAL', 0, now() - interval '9 days'),
  ('p-c5-lapse', 'EXPIRATION',       'PRODUCTION', '00000000-0000-0000-0000-0000000000c5', 'tracking', 'month', 'o5', 'mtdrb_tracking_month', 'KW', 'TRIAL', NULL, now() - interval '2 days');

SELECT test.owner();
INSERT INTO res VALUES ('m', public.platform_money(30)), ('g', public.platform_growth(30)),
                       ('l', public.platform_list_customers(NULL, 'all', 'email_asc', 100, 0)),
                       ('t', public.platform_list_customers(NULL, 'trial', 'email_asc', 100, 0)),
                       ('d2', public.platform_customer_detail('00000000-0000-0000-0000-0000000000c2')),
                       ('d4', public.platform_customer_detail('00000000-0000-0000-0000-0000000000c4'));
RESET ROLE;
SELECT test.ok(test.r('m') -> 'plans' = '{"gym_month": 0, "gym_year": 1, "trainer_month": 0, "trainer_year": 1, "tracker_month": 1, "tracker": 1}'::jsonb,
               'Money: paying plans');
SELECT test.ok(test.r('m') -> 'trials' = '{"gym_month": 1, "gym_year": 0, "trainer_month": 0, "trainer_year": 0, "tracker_month": 1, "tracker": 1}'::jsonb
               AND (test.r('m') ->> 'trials_turning_off')::int = 1, 'Money: real free trials by plan, one of them turned off; the sandbox one left out');
SELECT test.ok((SELECT sum(v::int) FROM jsonb_each_text(test.r('m') -> 'past_due') AS x(k, v)) = 0, 'a trial whose first payment failed is not MRR at risk');
SELECT test.ok(test.r('m') -> 'coming_up' -> 'renewals'
               = '{"gym_month": 0, "gym_year": 0, "trainer_month": 0, "trainer_year": 0, "tracker_month": 1, "tracker": 0}'::jsonb,
               'renewals due: the monthly tracker; not the trials, nor the yearly tracker that was turned off');
SELECT test.ok(test.r('m') -> 'recent' -> 'by_plan' -> 'tracker_month' = '{"gained": 1, "came_back": 0, "lost": 0}'::jsonb,
               'movements: the trial that was paid is gained; the running one and the lapsed one are nothing');
SELECT test.ok((SELECT jsonb_object_agg(e ->> 'event_id', e -> 'trial') FROM jsonb_array_elements(test.r('m') -> 'recent_events') AS e)
               = '{"p-c1-start": true, "p-c1-paid": false, "p-c2-start": true, "p-c5-start": true, "p-c5-lapse": true}'::jsonb,
               'the activity list knows which events belong to a trial');
SELECT test.ok((SELECT (c ->> 'tracker_month')::int = 1 AND (c ->> 'tracker')::int = 0
                FROM jsonb_array_elements(test.r('m') -> 'by_country') AS c WHERE c ->> 'country_code' = 'KW'), 'by country: only who pays');
SELECT test.ok((SELECT (s ->> 'tracker_month')::int = 1 FROM jsonb_array_elements(test.r('m') -> 'snapshots') AS s), 'the history carries it too');

SELECT test.ok((test.r('g') -> 'customer_funnel' ->> 'signed_up')::int = 6
               AND (test.r('g') -> 'customer_funnel' ->> 'bought_tracker')::int = 2, 'Growth: two customers bought the tracker (trials did not)');
SELECT test.ok((test.r('g') -> 'business_funnel' -> 'gym' ->> 'subscribed')::int = 1
               AND (test.r('g') -> 'business_funnel' -> 'trainer' ->> 'subscribed')::int = 1, 'Growth: subscribed means paid for');

-- --------------------------------------------------------------------------
-- 3. The customers list and page
-- --------------------------------------------------------------------------
SELECT test.ok((SELECT jsonb_object_agg(r ->> 'email', r -> 'tracking' ->> 'state') FROM jsonb_array_elements(test.r('l') -> 'rows') AS r)
               = '{"c1@test.dev": "subscribed", "c2@test.dev": "trial", "c3@test.dev": "trial", "c4@test.dev": "subscribed", "c5@test.dev": "lapsed", "c6@test.dev": "test"}'::jsonb,
               'each customer''s state');
SELECT test.ok((test.r('l') -> 'counts' ->> 'trial')::int = 2 AND (test.r('l') -> 'counts' ->> 'subscribed')::int = 2
               AND (test.r('t') ->> 'total')::int = 2, 'the free trial filter and its count');
SELECT test.ok((SELECT r -> 'tracking' ->> 'cancel_at' IS NOT NULL FROM jsonb_array_elements(test.r('l') -> 'rows') AS r WHERE r ->> 'email' = 'c4@test.dev')
               AND (SELECT r -> 'tracking' ->> 'cancel_at' IS NULL FROM jsonb_array_elements(test.r('l') -> 'rows') AS r WHERE r ->> 'email' = 'c1@test.dev'),
               'the list knows which ones end instead of renewing');
SELECT test.ok(test.r('d2') -> 'tracking' ->> 'state' = 'trial'
               AND test.r('d2') -> 'tracking' -> 'purchase' ->> 'billing_period' = 'month'
               AND (test.r('d2') -> 'tracking' -> 'purchase' ->> 'is_trial')::boolean
               AND test.r('d2') -> 'tracking' -> 'purchase' ->> 'cancel_at' IS NULL, 'one customer on a monthly trial');
SELECT test.ok(test.r('d4') -> 'tracking' -> 'purchase' ->> 'billing_period' = 'year'
               AND NOT (test.r('d4') -> 'tracking' -> 'purchase' ->> 'is_trial')::boolean
               AND test.r('d4') -> 'tracking' -> 'purchase' ->> 'cancel_at' IS NOT NULL, 'one customer whose year is turned off');

-- --------------------------------------------------------------------------
-- 4. The customer's own side
-- --------------------------------------------------------------------------
SELECT test.ok((test.status_of('00000000-0000-0000-0000-0000000000c2') ->> 'unlocked')::boolean, 'a free trial opens the tracker');
SELECT test.ok(public.portal_food_add(current_date, 'dinner', 'Soup', 200) IS NOT NULL, 'and they can log on it');
SELECT test.ok(test.status_of('00000000-0000-0000-0000-0000000000c2') -> 'subscription' ->> 'period' = 'month'
               AND (test.status_of('00000000-0000-0000-0000-0000000000c2') -> 'subscription' ->> 'trial')::boolean
               AND (test.status_of('00000000-0000-0000-0000-0000000000c2') -> 'subscription' ->> 'renews')::boolean
               AND test.status_of('00000000-0000-0000-0000-0000000000c2') -> 'subscription' ->> 'until' IS NOT NULL, 'the app learns it is a monthly trial, and its end');
SELECT test.ok(NOT (test.status_of('00000000-0000-0000-0000-0000000000c4') -> 'subscription' ->> 'renews')::boolean
               AND test.status_of('00000000-0000-0000-0000-0000000000c4') -> 'subscription' ->> 'period' = 'year', 'and that a yearly one was turned off');
SELECT test.ok(NOT (test.status_of('00000000-0000-0000-0000-0000000000c5') ->> 'unlocked')::boolean
               AND test.status_of('00000000-0000-0000-0000-0000000000c5') -> 'subscription' = 'null'::jsonb, 'a lapsed trial locks again');
SELECT test.become('00000000-0000-0000-0000-0000000000c2', 'aal1', NULL);
SELECT test.ok((public.portal_export() #> '{account,personal_tracking,0}') @> '{"billing_period": "month", "free_trial": true}'::jsonb,
               'their own copy of their data says so');
RESET ROLE;

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
