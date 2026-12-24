-- Tests for 20270125090000_growth_loops_and_app_errors.sql: what a report of a problem keeps
-- and what it takes out, when a problem opens again, what the owner is told, what the new
-- parts bring, and the owner's say over page names.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/growth_loops_and_app_errors.test.sql
-- Everything runs in one transaction that is rolled back.

BEGIN;

CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO PUBLIC;
CREATE TABLE test.counter (n integer NOT NULL);
INSERT INTO test.counter VALUES (0);
GRANT ALL ON test.counter TO PUBLIC;
CREATE TABLE test.vals (k text PRIMARY KEY, v jsonb);
GRANT ALL ON test.vals TO PUBLIC;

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

CREATE FUNCTION test.expect_hint(p_sql text, p_hint text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_hint text;
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION 'TEST FAILED: % (expected %, got no error)', p_label, p_hint;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'TEST FAILED:%' THEN RAISE; END IF;
  GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
  IF v_hint IS DISTINCT FROM p_hint THEN RAISE EXCEPTION 'TEST FAILED: % (expected %, got % "%")', p_label, p_hint, v_hint, SQLERRM; END IF;
  UPDATE test.counter SET n = n + 1;
END;
$$;

CREATE FUNCTION test.u(p_n text) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-0000-0000-0000000000' || p_n)::uuid $$;
CREATE FUNCTION test.become(p_user uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', p_user, 'role', 'authenticated', 'aal', 'aal1',
    'email', (SELECT email FROM auth.users WHERE id = p_user))::text, true);
  SET LOCAL ROLE authenticated;
END;
$$;
CREATE FUNCTION test.owner() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', test.u('e1'), 'role', 'authenticated', 'aal', 'aal2',
    'session_id', 'eeeeeeee-1111-1111-1111-111111111111', 'email', 'owner@mtdrb.dev')::text, true);
  SET LOCAL ROLE authenticated;
END;
$$;
CREATE FUNCTION test.back() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
END;
$$;
-- Whoever has the problem, from one address and without an account.
CREATE FUNCTION test.visitor(p_ip text DEFAULT '9.9.9.9') RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  PERFORM set_config('request.headers', jsonb_build_object('x-forwarded-for', p_ip || ', 10.0.0.1')::text, true);
  SET LOCAL ROLE anon;
END;
$$;
CREATE FUNCTION test.put(p_k text, p_v jsonb) RETURNS void
LANGUAGE sql AS $$ INSERT INTO test.vals VALUES (p_k, p_v) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v $$;
CREATE FUNCTION test.v(p_k text) RETURNS jsonb LANGUAGE sql AS $$ SELECT v FROM test.vals WHERE k = p_k $$;
-- One report, the way a phone sends it.
CREATE FUNCTION test.report(p_message text, p_more jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE sql AS $$
  SELECT jsonb_build_array(jsonb_build_object('app', 'ios', 'kind', 'screen', 'message', p_message, 'screen', '/(client)/track', 'stack', 'TrackPage (main.jsbundle:1:20)',
    'version', '1.0.0 (14)', 'system', 'iOS 26.1, iPhone', 'language', 'ar') || p_more)
$$;
CREATE FUNCTION test.item(p_key text) RETURNS jsonb
LANGUAGE sql AS $$ SELECT i FROM jsonb_array_elements(public.platform_today_items() -> 'items') AS i WHERE i ->> 'key' = p_key $$;

-- --------------------------------------------------------------------------
-- Fixtures: Alpha Gym (a1), a trainer (b1), a gym bought in the sandbox (d1), customers
-- c1-c4, the owner e1.
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, created_at, email_confirmed_at) VALUES
  (test.u('a1'), 'admin@alpha.dev', now() - interval '90 days', now()), (test.u('b1'), 'pt@bravo.dev', now() - interval '90 days', now()),
  (test.u('d1'), 'admin@test.dev', now() - interval '90 days', now()), (test.u('e1'), 'owner@mtdrb.dev', now() - interval '90 days', now()),
  (test.u('c1'), 'one@mail.dev', now() - interval '60 days', now()), (test.u('c2'), 'two@mail.dev', now() - interval '3 days', now()),
  (test.u('c3'), 'three@mail.dev', now() - interval '3 days', now()), (test.u('c4'), 'four@mail.dev', now() - interval '3 days', now());
INSERT INTO auth.sessions (id, user_id, aal) VALUES ('eeeeeeee-1111-1111-1111-111111111111', test.u('e1'), 'aal2');
INSERT INTO auth.mfa_factors (user_id, friendly_name, factor_type, status) VALUES (test.u('e1'), 'phone', 'totp', 'verified');
INSERT INTO public.platform_admins (user_id) VALUES (test.u('e1'));
INSERT INTO public.tenants (id, name, kind, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Gym', 'gym', now() - interval '90 days'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'Khaled PT', 'trainer', now() - interval '90 days'),
  ('dddddddd-0000-0000-0000-000000000001', 'Sandbox Gym', 'gym', now() - interval '90 days');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  (test.u('a1'), 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'), (test.u('b1'), 'bbbbbbbb-0000-0000-0000-000000000001', 'admin'),
  (test.u('d1'), 'dddddddd-0000-0000-0000-000000000001', 'admin');
INSERT INTO public.gym_settings (tenant_id, currency, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'BHD', '{}'), ('bbbbbbbb-0000-0000-0000-000000000001', 'AED', '{}'), ('dddddddd-0000-0000-0000-000000000001', 'BHD', '{}');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end, metadata)
SELECT x.id::uuid, 'active', 'pro', 30, 'USD', 'apple', 'rc_' || x.id, now() + interval '20 days', jsonb_build_object('sandbox', x.id LIKE 'd%')
FROM unnest(ARRAY['aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000001']) AS x (id);
SELECT set_config('request.jwt.claims', '', true);

-- --------------------------------------------------------------------------
-- 1. What is taken out of an error
-- --------------------------------------------------------------------------
SELECT test.ok(public.app_problem_clean(x.said, 300) = x.kept, x.said) FROM (VALUES
  ($$TypeError: Cannot read property 'name' of undefined$$, $$TypeError: Cannot read property 'name' of undefined$$),
  ($$undefined is not an object (evaluating 'e.client.name')$$, $$undefined is not an object (evaluating 'e.client.name')$$),
  ($$Cannot read properties of undefined (reading 'length')$$, $$Cannot read properties of undefined (reading 'length')$$),
  ($$TurboModuleRegistry.getEnforcing(...): 'RNCAsyncStorage' could not be found$$, $$TurboModuleRegistry.getEnforcing(...): 'RNCAsyncStorage' could not be found$$),
  ($$duplicate key value violates unique constraint "members_email_key"$$, $$duplicate key value violates unique constraint 'members_email_key'$$),
  ($$null value in column "tenant_id" of relation "members" violates not-null constraint$$, $$null value in column 'tenant_id' of relation 'members' violates not-null constraint$$),
  ($$Unexpected token 'N', "Noor Khalil "... is not valid JSON$$, $$Unexpected token '…', '…'... is not valid JSON$$),
  ($$invalid input syntax for type uuid: "noor@example.com"$$, $$invalid input syntax for type uuid: '…'$$),
  ($$Can't find variable: foo, it couldn't be 'Sara'$$, $$Can't find variable: foo, it couldn't be '…'$$),
  ($$Failed for +973 3300 0000 at https://abc.example.com/x?y=1 and نور خليل too$$, $$Failed for (number) at (address) and (text) too$$),
  ($$Write to noor.k+gym@mail.example.com$$, $$Write to (email)$$),
  ($$Bad token eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9 for 3f2504e0-4f89-11d3-9a0c-0305e82c3301$$, $$Bad token (code) for (id)$$),
  ($$He said "it is Noor and the quote never ends$$, $$He said '…'$$),
  ($$The name is “Noor” or «Sara» or `Omar`$$, $$The name is '…' or '…' or '…'$$)
) AS x (said, kept);
SELECT test.ok(public.app_problem_clean(E'TodayPage (main.jsbundle:1:1234567)\nanonymous (main.jsbundle:1:99)', 2000, true) = E'TodayPage (main.jsbundle:1:1234567)\nanonymous (main.jsbundle:1:99)',
  'places in the code keep their numbers and lines');
SELECT test.ok(public.app_problem_clean('  ', 300) IS NULL AND public.app_problem_clean(NULL, 300) IS NULL AND length(public.app_problem_clean(repeat('ab ', 500), 300)) <= 300, 'nothing is nothing, and long is cut');
SELECT test.ok(public.app_problem_place(x.said) IS NOT DISTINCT FROM x.kept, 'page: ' || x.said) FROM (VALUES
  ('/(client)/communities/[id]', '/(client)/communities/[id]'), ('/go/iron-peak?from=qr', '/go/[name]'), ('/j/ABCD2345#x', '/j/[name]'), ('/s/AbC12345xyz', '/s/[name]'),
  ('/superadmin/tenants/3f2504e0-4f89-11d3-9a0c-0305e82c3301', '/superadmin/tenants/[id]'), ('/members/12345/edit', '/members/[id]/edit'), ('/dashboard/members', '/dashboard/members'), ('', NULL)
) AS x (said, kept);
SELECT test.ok(public.app_version_numbers('1.0.0 (14)') > public.app_version_numbers('1.0.0 (9)') AND public.app_version_numbers('1.10.0') > public.app_version_numbers('1.9.9')
  AND public.app_version_numbers('2026.12.24.1530') = ARRAY[2026, 12, 24, 1530] AND public.app_version_numbers(NULL) = '{}', 'versions are compared number by number');

-- --------------------------------------------------------------------------
-- 2. Taking reports
-- --------------------------------------------------------------------------
SELECT test.visitor('1.1.1.1');
SELECT test.ok(public.app_problem_report(test.report($$Cannot read property 'kcal' of undefined$$)) = 1, 'nobody signed in, and it is taken');
SELECT test.ok(public.app_problem_report(NULL) = 0 AND public.app_problem_report('{}') = 0 AND public.app_problem_report('[]') = 0 AND public.app_problem_report('[1, "x", null, {}]') = 0
  AND public.app_problem_report('"x"') = 0, 'nonsense is left out without a word');
SELECT test.ok(public.app_problem_report(test.report('x', '{"app": "android"}')) = 0 AND public.app_problem_report(test.report('x', '{"kind": "loud"}')) = 0
  AND public.app_problem_report(test.report('')) = 0, 'so is an app or a kind that does not exist, and an error that says nothing');
SELECT test.ok(public.app_problem_report(test.report('TypeError: Network request failed')) = 0 AND public.app_problem_report(test.report('Failed to fetch')) = 0
  AND public.app_problem_report(test.report('ResizeObserver loop completed with undelivered notifications.')) = 0 AND public.app_problem_report(test.report('Script error.')) = 0, 'being offline is not a problem of ours');
SELECT test.ok(public.app_problem_report(jsonb_build_array(jsonb_build_object('app', 'ios', 'kind', 'error', 'message', repeat('y', 50000)))) = 0, 'nor is a report as long as a book');
SELECT test.back();
SELECT test.ok((SELECT count(*) = 1 AND bool_and(app = 'ios' AND kind = 'screen' AND message = $$Cannot read property 'kcal' of undefined$$ AND screen = '/(client)/track'
    AND stack = 'TrackPage (main.jsbundle:1:20)' AND first_version = '1.0.0 (14)' AND last_version = '1.0.0 (14)' AND last_system = 'iOS 26.1, iPhone' AND last_language = 'ar' AND status = 'open')
  FROM public.app_problems), 'one line, with the page, the version and the phone');

-- The same words on the same page are the same problem; elsewhere they are another.
SELECT test.visitor('1.1.1.2');
SELECT public.app_problem_report(test.report($$Cannot read property 'kcal' of undefined$$, '{"kind": "error", "version": "1.0.0 (12)", "system": "iOS 18.5, iPad", "language": "en", "stack": null}'));
SELECT public.app_problem_report(test.report($$Cannot read property 'kcal' of undefined$$, '{"screen": "/(client)/today"}'));
SELECT public.app_problem_report(test.report('Row 3 is missing', '{"kind": "error"}')); SELECT public.app_problem_report(test.report('Row 4 is missing', '{"kind": "error"}'));
SELECT test.back();
SELECT test.ok((SELECT kind = 'screen' AND first_version = '1.0.0 (12)' AND last_version = '1.0.0 (14)' AND last_system = 'iOS 18.5, iPad' AND last_language = 'en' AND stack IS NOT NULL
    AND (SELECT sum(d.reports) FROM public.app_problem_days AS d WHERE d.problem_id = p.id) = 2
  FROM public.app_problems AS p WHERE screen = '/(client)/track' AND message LIKE 'Cannot%'), 'the worst it did, from the first version to the last, and the place in the code');
SELECT test.ok((SELECT count(*) = 3 FROM public.app_problems) AND (SELECT count(*) = 1 FROM public.app_problems WHERE message LIKE 'Row%'), 'another page is another problem; row 3 and row 4 are one');
SELECT test.visitor('1.1.1.3');
SELECT public.app_problem_report(test.report($$Cannot read property 'kcal' of undefined$$, '{"kind": "crash"}'));
SELECT test.ok(public.app_problem_report((SELECT jsonb_agg(r -> 0) FROM (SELECT test.report('Many at once ' || n || repeat('z', n), '{"kind": "error"}') AS r FROM generate_series(1, 9) AS n) AS x)) = 5, 'five at a time');
SELECT public.app_problem_report(test.report('App Store: CONFIGURATION_ERROR (tracker)', '{"kind": "payment", "screen": "/setup/subscribe"}'));
SELECT public.app_problem_report(test.report('App Store: CONFIGURATION_ERROR (tracker)', '{"kind": "crash", "screen": "/setup/subscribe"}'));
SELECT test.back();
SELECT test.ok((SELECT kind = 'crash' FROM public.app_problems WHERE screen = '/(client)/track' AND message LIKE 'Cannot%'), 'a crash is worse');
SELECT test.ok((SELECT kind = 'payment' AND message = 'App Store: CONFIGURATION_ERROR (tracker)' FROM public.app_problems WHERE screen = '/setup/subscribe'), 'and not being able to buy is the worst');
DELETE FROM public.app_problems WHERE message LIKE 'Many%' OR message LIKE 'Row%' OR message LIKE 'App Store%';

-- Signed in or not, nothing says who.
SELECT test.become(test.u('c1'));
SELECT set_config('request.headers', '{"x-forwarded-for": "7.7.7.7"}', true);
SELECT test.ok(public.app_problem_report(test.report('Something of one@mail.dev broke for +973 3300 0001', '{"app": "web", "screen": "/me/log?day=2026-12-24", "user": "one@mail.dev", "version": "2026.12.24.1530", "system": "Chrome 141, Android"}')) = 1, 'a signed-in browser');
SELECT test.back();
SELECT test.ok((SELECT row_to_json(p)::text !~ 'mail\.dev|3300|7\.7\.7\.7|00000000-0000-0000-0000-0000000000c1' AND message = 'Something of (email) broke for (number)' AND screen = '/me/log' FROM public.app_problems AS p WHERE app = 'web'), 'no address, no number, no account');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name IN ('app_problems', 'app_problem_days') AND column_name ~ 'user|email|ip|token|tenant'), 'there is nowhere to keep it');
SELECT test.ok(position('auth.' IN pg_get_functiondef('public.app_problem_report(jsonb)'::regprocedure)) = 0, 'and it never asks');

-- One address, and everybody together.
SELECT test.visitor('6.6.6.6');
SELECT count(public.app_problem_report('[]')) FROM generate_series(1, 30);
SELECT test.ok(public.app_problem_report(test.report('One more')) = 0, 'thirty calls an hour from one address');
SELECT test.back();
INSERT INTO public.app_problems (app, fingerprint, kind, message) SELECT 'web', md5('made up ' || n), 'error', 'Made up' FROM generate_series(1, 38) AS n;
SELECT test.visitor('6.6.6.7');
SELECT test.ok(public.app_problem_report(test.report('A new one', '{"kind": "error"}')) = 0 AND public.app_problem_report(test.report($$Cannot read property 'kcal' of undefined$$)) = 1, 'forty new ones an hour; the ones that are known go on counting');
SELECT test.back();
UPDATE public.app_problems SET first_seen_at = now() - interval '2 days', last_seen_at = now() - interval '2 days' WHERE message = 'Made up';
INSERT INTO public.app_problems (app, fingerprint, kind, message, first_seen_at, last_seen_at)
SELECT 'web', md5('old ' || n), 'error', 'Old', now() - interval '9 days', now() - interval '9 days' - make_interval(secs => n) FROM generate_series(1, 2000 - (SELECT count(*)::integer FROM public.app_problems)) AS n;
SELECT test.put('oldest', (SELECT to_jsonb(id) FROM public.app_problems ORDER BY last_seen_at LIMIT 1));
SELECT test.visitor('6.6.6.8');
SELECT test.ok(public.app_problem_report(test.report('A new one', '{"kind": "error"}')) = 1, 'there is room for a new one');
SELECT test.back();
SELECT test.ok((SELECT count(*) = 2000 FROM public.app_problems) AND EXISTS (SELECT 1 FROM public.app_problems WHERE message = 'A new one')
  AND NOT EXISTS (SELECT 1 FROM public.app_problems WHERE to_jsonb(id) = test.v('oldest')), 'the one nobody met for longest makes it');
DELETE FROM public.app_problems WHERE message IN ('Made up', 'Old', 'A new one');

-- --------------------------------------------------------------------------
-- 3. The owner's page: fixed, ignored, and back again
-- --------------------------------------------------------------------------
SELECT test.become(test.u('a1'));
SELECT test.expect_err('SELECT public.platform_app_problems()', '42501', NULL, 'a gym''s admin does not see it');
SELECT test.expect_err('SELECT * FROM public.app_problems', '42501', NULL, 'the table is closed');
SELECT test.expect_err(format('SELECT public.platform_app_problem_set(%L, ''fixed'')', gen_random_uuid()), '42501', NULL, 'nor changes one');
SELECT test.back();
INSERT INTO public.push_devices (token, user_id, language, timezone, app_version) VALUES
  ('ExponentPushToken[one]', test.u('c1'), 'en', 'Asia/Riyadh', '1.0.0 (15)'), ('ExponentPushToken[two]', test.u('c2'), 'ar', 'Asia/Riyadh', '1.0.0 (14)'), ('ExponentPushToken[three]', test.u('a1'), 'ar', 'Asia/Riyadh', '1.0.0 (15)');
INSERT INTO public.app_problem_days (problem_id, day, reports) SELECT id, (now() AT TIME ZONE 'UTC')::date - 3, 4 FROM public.app_problems WHERE screen = '/(client)/track';
INSERT INTO public.app_problem_days (problem_id, day, reports) SELECT id, (now() AT TIME ZONE 'UTC')::date - 20, 7 FROM public.app_problems WHERE screen = '/(client)/track';
SELECT test.owner();
SELECT test.put('open', public.platform_app_problems());
SELECT test.ok(test.v('open') -> 'counts' = '{"open": 3, "fixed": 0, "ignored": 0}' AND test.v('open') ->> 'total' = '3', 'three are open');
SELECT test.ok(test.v('open') -> 'rows' -> 0 ->> 'kind' = 'crash' AND test.v('open') -> 'rows' -> 0 ->> 'screen' = '/(client)/track' AND test.v('open') -> 'rows' -> 0 ->> 'reports_7d' = '8'
  AND test.v('open') -> 'rows' -> 0 ->> 'reports_30d' = '15' AND test.v('open') -> 'rows' -> 0 -> 'days' = '[0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 4, 0, 0, 4]', 'a crash comes first, with its days');
SELECT test.ok(test.v('open') -> 'versions' = '[{"phones": 2, "version": "1.0.0 (15)"}, {"phones": 1, "version": "1.0.0 (14)"}]', 'which versions people have, newest first');
SELECT test.ok(jsonb_array_length(public.platform_app_problems('open', 'web') -> 'rows') = 1 AND public.platform_app_problems('open', 'web') -> 'counts' ->> 'open' = '1'
  AND jsonb_array_length(public.platform_app_problems('open', NULL, 2, 2) -> 'rows') = 1, 'only the website''s; a page at a time');
SELECT test.expect_err('SELECT public.platform_app_problems(''odd'')', '22023', 'Unknown filter', 'a filter that does not exist');
SELECT test.expect_err('SELECT public.platform_app_problems(''open'', ''android'')', '22023', 'Unknown filter', 'nor that app');

SELECT public.platform_app_problem_set((test.v('open') -> 'rows' -> 0 ->> 'id')::uuid, 'fixed');
SELECT public.platform_app_problem_set((test.v('open') -> 'rows' -> 0 ->> 'id')::uuid, 'fixed');
SELECT test.expect_err(format('SELECT public.platform_app_problem_set(%L, ''gone'')', test.v('open') -> 'rows' -> 0 ->> 'id'), '22023', 'Unknown status', 'a status that does not exist');
SELECT test.expect_err(format('SELECT public.platform_app_problem_set(%L, ''fixed'')', gen_random_uuid()), 'P0002', 'not found', 'a problem that does not exist');
SELECT test.ok((SELECT v ->> 'status' = 'fixed' AND v ->> 'closed_version' = '1.0.0 (15)' FROM (SELECT public.platform_app_problems('fixed') -> 'rows' -> 0 AS v) AS x), 'fixed after the newest version anybody has');
SELECT test.back();
SELECT test.ok((SELECT count(*) = 1 AND bool_and(details ->> 'from' = 'open' AND details ->> 'to' = 'fixed' AND details ->> 'app' = 'ios') FROM public.platform_audit_log WHERE action = 'set_problem'), 'written down once');
SELECT test.visitor('2.2.2.2');
SELECT public.app_problem_report(test.report($$Cannot read property 'kcal' of undefined$$, '{"version": "1.0.0 (15)"}'));
SELECT public.app_problem_report(test.report($$Cannot read property 'kcal' of undefined$$, '{"version": null}'));
SELECT test.back();
SELECT test.ok((SELECT status = 'fixed' AND last_seen_at = now() FROM public.app_problems WHERE screen = '/(client)/track'), 'people who have not updated still meet it');
SELECT test.visitor('2.2.2.2');
SELECT public.app_problem_report(test.report($$Cannot read property 'kcal' of undefined$$, '{"version": "1.0.1 (16)"}'));
SELECT test.back();
SELECT test.ok((SELECT status = 'open' AND came_back_at IS NOT NULL AND closed_at IS NULL AND closed_version IS NULL FROM public.app_problems WHERE screen = '/(client)/track'), 'in a newer version, it is back');
SELECT test.owner();
SELECT public.platform_app_problem_set((SELECT (r ->> 'id')::uuid FROM jsonb_array_elements(test.v('open') -> 'rows') AS r WHERE r ->> 'app' = 'web'), 'ignored');
SELECT test.visitor('2.2.2.3');
SELECT public.app_problem_report(test.report('Something of one@mail.dev broke for +973 3300 0001', '{"app": "web", "screen": "/me/log", "version": "2027.01.01.0900"}'));
SELECT test.back();
SELECT test.ok((SELECT status = 'ignored' FROM public.app_problems WHERE app = 'web'), 'an ignored one stays quiet');

-- --------------------------------------------------------------------------
-- 4. Needs you
-- --------------------------------------------------------------------------
DELETE FROM public.app_problem_days;
INSERT INTO public.app_problem_days SELECT id, (now() AT TIME ZONE 'UTC')::date, 2 FROM public.app_problems WHERE screen = '/(client)/track';
INSERT INTO public.app_problem_days SELECT id, (now() AT TIME ZONE 'UTC')::date - 1, 1 FROM public.app_problems WHERE screen = '/(client)/track';
SELECT test.put('crash', test.item('crash:' || id)) FROM public.app_problems WHERE screen = '/(client)/track';
SELECT test.ok(test.v('crash') ->> 'urgency' = 'today' AND test.v('crash') ->> 'kind' = 'crash' AND test.v('crash') ->> 'title' = 'MTDRB Go closes by itself: /(client)/track'
  AND test.v('crash') ->> 'detail' = $$3 reports today and yesterday, newest version 1.0.1 (16). Cannot read property 'kcal' of undefined$$, 'a crash is said at once');
UPDATE public.app_problem_days SET reports = 4 WHERE day = (now() AT TIME ZONE 'UTC')::date;
SELECT test.ok((SELECT test.item('crash:' || id) ->> 'urgency' = 'urgent' FROM public.app_problems WHERE screen = '/(client)/track'), 'five people make it urgent');
UPDATE public.app_problems SET kind = 'payment' WHERE screen = '/(client)/track';
UPDATE public.app_problem_days SET reports = CASE WHEN day = (now() AT TIME ZONE 'UTC')::date THEN 1 ELSE 0 END;
SELECT test.ok((SELECT test.item('crash:' || id) ->> 'urgency' = 'urgent' AND test.item('crash:' || id) ->> 'title' = 'Buying a subscription does not work for somebody: /(client)/track'
  FROM public.app_problems WHERE screen = '/(client)/track'), 'one person who could not buy is urgent');
UPDATE public.app_problem_days SET reports = CASE WHEN day = (now() AT TIME ZONE 'UTC')::date THEN 4 ELSE 1 END;
UPDATE public.app_problems SET kind = 'error' WHERE screen = '/(client)/track';
SELECT test.ok((SELECT test.item('crash:' || id) IS NULL FROM public.app_problems WHERE screen = '/(client)/track'), 'something that lets people go on waits');
UPDATE public.app_problem_days SET reports = 9 WHERE day = (now() AT TIME ZONE 'UTC')::date;
SELECT test.ok((SELECT test.item('crash:' || id) ->> 'urgency' = 'today' AND test.item('crash:' || id) ->> 'title' LIKE 'Something in MTDRB Go keeps failing%' FROM public.app_problems WHERE screen = '/(client)/track'), 'until ten people met it');
UPDATE public.app_problems SET last_seen_at = now() - interval '49 hours' WHERE screen = '/(client)/track';
SELECT test.ok((SELECT test.item('crash:' || id) IS NULL FROM public.app_problems WHERE screen = '/(client)/track'), 'what stopped is no longer said');
UPDATE public.app_problems SET last_seen_at = now(), kind = 'crash' WHERE screen = '/(client)/track';
SELECT test.owner();
SELECT public.platform_hide_today_item('crash:' || (test.v('open') -> 'rows' -> 0 ->> 'id'));
SELECT test.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(public.platform_today() -> 'hidden') AS h WHERE h ->> 'key' = 'crash:' || (test.v('open') -> 'rows' -> 0 ->> 'id')), 'it can be hidden for a week');
SELECT public.platform_unhide_today_item('crash:' || (test.v('open') -> 'rows' -> 0 ->> 'id'));
SELECT test.back();

SELECT test.ok(test.item('push:stopped') IS NULL, 'nothing to say about notifications');
SELECT public.push_problem('Expo refuses the access token (EXPO_ACCESS_TOKEN), so nothing is sent.');
SELECT test.ok(test.item('push:stopped') ->> 'urgency' = 'urgent' AND test.item('push:stopped') ->> 'detail' = 'Expo refuses the access token (EXPO_ACCESS_TOKEN), so nothing is sent.', 'Expo refuses them');
INSERT INTO public.app_notices (user_id, kind, title_en, title_ar, body_en, body_ar, dedupe_key, push, send_after, created_at) VALUES
  (test.u('c1'), 'message', 'a', 'a', 'a', 'a', 'w1', 'queued', now() - interval '61 minutes', now() - interval '61 minutes'),
  (test.u('c1'), 'message', 'a', 'a', 'a', 'a', 'w2', 'queued', now() - interval '59 minutes', now() - interval '59 minutes');
SELECT test.ok(test.item('push:stopped') ->> 'detail' LIKE '%nothing is sent. 1 has waited more than an hour.', 'and one waits');
SELECT public.push_problem(NULL);
SELECT test.ok(test.item('push:stopped') ->> 'detail' = '1 has waited more than an hour.', 'waiting alone is enough');
INSERT INTO public.platform_switches (key, enabled) VALUES ('notifications', false) ON CONFLICT (key) DO UPDATE SET enabled = false;
SELECT test.ok(test.item('push:stopped') IS NULL, 'not while the owner has paused them');
UPDATE public.platform_switches SET enabled = true WHERE key = 'notifications';
SELECT test.owner();
SELECT public.platform_hide_today_item('push:stopped'); SELECT public.platform_unhide_today_item('push:stopped');
SELECT test.put('today', public.platform_today() -> 'health');
SELECT test.ok(test.v('today') -> 'problems' = '{"open": 2, "new_7d": 2, "reports_7d": 10, "stopped_7d": 10}', 'problems in short');
SELECT test.ok(test.v('today') -> 'notifications' ->> 'phones' = '3' AND test.v('today') -> 'notifications' ->> 'waiting' = '2' AND test.v('today') -> 'notifications' -> 'on' = 'true' AND test.v('today') -> 'notifications' -> 'problem' = 'null', 'notifications in short');
SELECT test.ok((SELECT count(*) = 11 FROM jsonb_array_elements(test.v('today') -> 'functions')) AND EXISTS (SELECT 1 FROM jsonb_array_elements(test.v('today') -> 'functions') AS f WHERE f ->> 'name' = 'push-send'), 'every server function the product runs on');
SELECT test.back();
DELETE FROM public.app_notices;

-- --------------------------------------------------------------------------
-- 5. What the new parts bring
-- --------------------------------------------------------------------------
SELECT public.page_start(t.id) FROM public.tenants AS t;
INSERT INTO public.business_page_days (tenant_id, day, source, views, contacts, enquiries) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', (now() AT TIME ZONE 'Asia/Riyadh')::date, 'instagram', 30, 4, 2), ('aaaaaaaa-0000-0000-0000-000000000001', (now() AT TIME ZONE 'Asia/Riyadh')::date - 6, 'qr', 10, 1, 0),
  ('bbbbbbbb-0000-0000-0000-000000000001', (now() AT TIME ZONE 'Asia/Riyadh')::date - 1, 'instagram', 5, 0, 1), ('bbbbbbbb-0000-0000-0000-000000000001', (now() AT TIME ZONE 'Asia/Riyadh')::date - 8, 'direct', 7, 1, 1);
INSERT INTO public.leads (tenant_id, first_name, phone, source, stage, closed_at, from_page, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Hidden', '+973 3300 0002', 'instagram', 'won', now(), true, now() - interval '1 day'), ('aaaaaaaa-0000-0000-0000-000000000001', 'Hidden', '+973 3300 0003', 'instagram', 'new', NULL, true, now()),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Hidden', '+973 3300 0004', 'walk_in', 'new', NULL, false, now());
INSERT INTO public.invite_counts (day, kind, opened, used) VALUES ((now() AT TIME ZONE 'Asia/Riyadh')::date, 'friend', 20, 3), ((now() AT TIME ZONE 'Asia/Riyadh')::date - 1, 'friend', 5, 0), ((now() AT TIME ZONE 'Asia/Riyadh')::date - 40, 'friend', 99, 9);
INSERT INTO public.join_requests (tenant_id, user_id, first_name, email, status, via) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', test.u('c2'), 'Hidden', 'two@mail.dev', 'accepted', 'link'), ('aaaaaaaa-0000-0000-0000-000000000001', test.u('c3'), 'Hidden', 'three@mail.dev', 'pending', 'link'),
  ('aaaaaaaa-0000-0000-0000-000000000001', test.u('c4'), 'Hidden', 'four@mail.dev', 'pending', 'marketplace');
INSERT INTO public.friend_invites (inviter_id, friend_id, joined_at, active_at) VALUES (test.u('c1'), test.u('c2'), now() - interval '3 days', now()), (test.u('c1'), test.u('c3'), now() - interval '2 days', NULL);
INSERT INTO public.friend_days (user_id, reason, days) VALUES (test.u('c2'), 'joined', 14), (test.u('c1'), 'invited', 30);
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id, sandbox, is_trial, purchased_at, expires_at) VALUES
  (test.u('c2'), 'tracking', 'active', 'mtdrb_tracking_month', false, false, now(), now() + interval '30 days'), (test.u('c3'), 'tracking', 'active', 'mtdrb_tracking_month', false, true, now(), now() + interval '7 days');
DELETE FROM public.app_notices;
INSERT INTO public.app_notices (user_id, kind, title_en, title_ar, body_en, body_ar, dedupe_key, push, read_at, created_at) VALUES
  (test.u('c1'), 'message', 'Secret', 'a', 'a', 'a', 'n1', 'sent', now(), now()), (test.u('c1'), 'message', 'Secret', 'a', 'a', 'a', 'n2', 'failed', NULL, now()), (test.u('c1'), 'class_soon', 'Secret', 'a', 'a', 'a', 'n3', 'none', NULL, now()),
  (test.u('c1'), 'message', 'Secret', 'a', 'a', 'a', 'n4', 'sent', NULL, now() - interval '20 days');
INSERT INTO public.fitness_health_links (user_id, connected_at, synced_at, ended_at) VALUES (test.u('c1'), now() - interval '20 days', now(), NULL), (test.u('c2'), now() - interval '2 days', now() - interval '8 days', NULL), (test.u('c3'), now() - interval '2 days', now(), now());
INSERT INTO public.fitness_health_workouts (user_id, health_id, day, kind, started_at, duration_min) VALUES (test.u('c1'), 'abcdefgh-1', current_date, 'running', now(), 30);

SELECT test.become(test.u('a1'));
SELECT test.expect_err('SELECT public.platform_loops(7)', '42501', NULL, 'the figures are the owner''s');
SELECT test.owner();
SELECT test.expect_err('SELECT public.platform_loops(8)', '22023', '7, 30, 90 or 365', 'a range that is not offered');
SELECT test.put('week', public.platform_loops(7)); SELECT test.put('month', public.platform_loops(30)); SELECT test.put('year', public.platform_loops(365));
SELECT test.back();
SELECT test.ok(test.v('week') -> 'pages' ->> 'gyms' = '1' AND test.v('week') -> 'pages' ->> 'trainers' = '1', 'pages people can open, without the test purchase');
SELECT test.ok(test.v('week') -> 'pages' ->> 'views' = '45' AND test.v('week') -> 'pages' ->> 'contacts' = '5' AND test.v('week') -> 'pages' ->> 'enquiries' = '3'
  AND test.v('week') -> 'pages' -> 'before' = '{"views": 7, "contacts": 1, "enquiries": 1}' AND test.v('month') -> 'pages' ->> 'views' = '52' AND test.v('year') -> 'pages' -> 'before' = 'null', 'visits, and the week before');
SELECT test.ok(jsonb_array_length(test.v('week') -> 'pages' -> 'daily') = 7 AND jsonb_path_query_array(test.v('week'), '$.pages.daily[*].views') = '[10, 0, 0, 0, 0, 5, 30]' AND jsonb_array_length(test.v('year') -> 'pages' -> 'daily') = 365, 'day by day, oldest first');
SELECT test.ok(test.v('week') -> 'pages' -> 'sources' = '[{"views": 35, "source": "instagram", "enquiries": 3}, {"views": 10, "source": "qr", "enquiries": 0}]', 'where they came from');
SELECT test.ok(test.v('week') -> 'pages' ->> 'leads' = '2' AND test.v('week') -> 'pages' ->> 'leads_won' = '1', 'leads from a page, and who became a customer');
SELECT test.ok(test.v('week') -> 'pages' -> 'top' -> 0 ->> 'name' = 'Alpha Gym' AND test.v('week') -> 'pages' -> 'top' -> 0 ->> 'handle' = 'alpha-gym' AND test.v('week') -> 'pages' -> 'top' -> 0 ->> 'views' = '40' AND jsonb_array_length(test.v('week') -> 'pages' -> 'top') = 2, 'the pages most people open');
SELECT test.ok(test.v('week') -> 'invites' -> 'kinds' -> 0 = '{"kind": "friend", "used": 3, "opened": 25}' AND jsonb_array_length(test.v('week') -> 'invites' -> 'kinds') = 4 AND test.v('week') -> 'invites' ->> 'asked' = '2'
  AND test.v('week') -> 'invites' ->> 'accepted' = '1' AND test.v('week') -> 'invites' ->> 'waiting' = '1', 'links opened and used, and who had to ask');
SELECT test.ok(test.v('week') -> 'friends' = '{"on": true, "active": 1, "bought": 1, "joined": 2, "inviters": 1, "days_given": 44, "new_customers": 3}', 'friends: a free trial is not buying');
SELECT test.ok((test.v('week') -> 'notifications') - 'kinds' = '{"on": true, "late": 0, "made": 3, "read": 1, "sent": 1, "failed": 1, "people": 3, "phones": 3, "kept_days": 7}' AND test.v('year') -> 'notifications' ->> 'kept_days' = '60'
  AND test.v('week') -> 'notifications' -> 'kinds' -> 0 = '{"kind": "message", "made": 2, "read": 1, "sent": 1}', 'notifications');
SELECT test.ok(test.v('week') -> 'health' = '{"new": 2, "fresh": 1, "connected": 2, "workouts": 1}', 'Apple Health');
SELECT test.ok((SELECT string_agg(v::text, '') FROM test.vals WHERE k IN ('week', 'month', 'year')) !~ 'mail\.dev|Hidden|Secret|3300|00000000-0000-0000-0000-0000000000c', 'numbers only: nobody''s name, address or number');

-- Which parts are used
SELECT test.owner();
SELECT test.put('use', public.platform_feature_use(30));
SELECT test.back();
INSERT INTO public.business_invites (tenant_id, code) VALUES ('bbbbbbbb-0000-0000-0000-000000000001', 'ABCDEFGH');
SELECT test.owner();
SELECT test.put('use2', public.platform_feature_use(30));
SELECT test.back();
CREATE FUNCTION test.used(p_run text, p_list text, p_key text) RETURNS jsonb LANGUAGE sql AS $$ SELECT f - 'key' FROM jsonb_array_elements(test.v(p_run) -> p_list) AS f WHERE f ->> 'key' = p_key $$;
SELECT test.ok(test.used('use', 'features', 'page_visits') = '{"now": false, "gyms": 1, "uses": 52, "trainers": 1}', 'visits to their pages');
SELECT test.ok(test.used('use', 'features', 'invite_link') ->> 'trainers' = '0' AND test.used('use2', 'features', 'invite_link') = '{"now": true, "gyms": 0, "uses": 1, "trainers": 1}', 'a link for their own people');
SELECT test.ok(test.used('use', 'customer_features', 'friends_invited') = '{"now": false, "uses": 2, "people": 1}' AND test.used('use', 'customer_features', 'notifications') = '{"now": true, "uses": 2, "people": 2}'
  AND test.used('use', 'customer_features', 'apple_health') = '{"now": true, "uses": 2, "people": 2}', 'friends, notifications and Apple Health');

-- --------------------------------------------------------------------------
-- 6. Page names
-- --------------------------------------------------------------------------
SELECT test.become(test.u('a1'));
SELECT test.expect_err('SELECT public.platform_page(''aaaaaaaa-0000-0000-0000-000000000001'')', '42501', NULL, 'a gym''s admin cannot look');
SELECT test.expect_err('SELECT public.platform_page_rename(''aaaaaaaa-0000-0000-0000-000000000001'', ''mine'', ''because'')', '42501', NULL, 'or rename');
SELECT test.expect_err('SELECT public.platform_page_name_take(''khaled-pt'', ''because'')', '42501', NULL, 'or take a name');
SELECT test.expect_err('SELECT public.platform_page_name_free(''khaled-pt'', ''because'')', '42501', NULL, 'or let one go');
SELECT test.expect_err('SELECT public.platform_page_names_held()', '42501', NULL, 'or see what is held');
SELECT public.my_page_link('best-gym');
SELECT test.back();
UPDATE public.business_links SET created_at = now() - interval '2 days' WHERE handle = 'alpha-gym';
UPDATE public.business_links SET created_at = now() - interval '1 day' WHERE handle = 'best-gym';
SELECT test.owner();
SELECT test.put('page', public.platform_page('aaaaaaaa-0000-0000-0000-000000000001'));
SELECT test.ok(test.v('page') ->> 'state' = 'live' AND test.v('page') ->> 'handle' = 'best-gym' AND jsonb_path_query_array(test.v('page'), '$.names[*].handle') = '["best-gym", "alpha-gym"]'
  AND test.v('page') -> 'held' = '[]' AND test.v('page') -> 'last_30' = '{"views": 40, "contacts": 5, "enquiries": 2}', 'what the owner sees of a page');
SELECT test.expect_err(format('SELECT public.platform_page(%L)', gen_random_uuid()), 'P0002', 'not found', 'a business that does not exist');

SELECT test.expect_err($q$SELECT public.platform_page_rename('aaaaaaaa-0000-0000-0000-000000000001', 'khaled-pt', 'because')$q$, '23505', 'Another business', 'another''s name is not given away');
SELECT test.expect_err($q$SELECT public.platform_page_rename('aaaaaaaa-0000-0000-0000-000000000001', 'No good!', 'because')$q$, '22023', '3 to 30', 'a name that cannot be an address');
SELECT test.expect_err($q$SELECT public.platform_page_rename('aaaaaaaa-0000-0000-0000-000000000001', 'mtdrb-gym', 'because')$q$, '22023', 'kept for MTDRB', 'nor MTDRB''s own');
SELECT test.expect_err($q$SELECT public.platform_page_rename('aaaaaaaa-0000-0000-0000-000000000001', 'alpha-riyadh', '')$q$, '22023', 'reason', 'and a reason is needed');
SELECT test.put('page', public.platform_page_rename('aaaaaaaa-0000-0000-0000-000000000001', ' Alpha-Riyadh ', 'They asked by email'));
SELECT test.ok(test.v('page') ->> 'handle' = 'alpha-riyadh' AND jsonb_array_length(test.v('page') -> 'names') = 3, 'a new name');
SELECT test.back();
SELECT test.ok(public.public_page('alpha-gym') ->> 'handle' = 'alpha-riyadh' AND public.public_page('best-gym') ->> 'handle' = 'alpha-riyadh', 'and the old ones still open the page');

-- Taken away: held, and nobody gets it by accident.
SELECT test.owner();
SELECT test.expect_err($q$SELECT public.platform_page_name_take('nobodys', 'because')$q$, 'P0002', 'No business', 'a name nobody has');
SELECT test.put('page', public.platform_page_name_take('alpha-riyadh', 'It is another company''s name'));
SELECT test.ok(test.v('page') ->> 'handle' = 'best-gym' AND test.v('page') -> 'held' -> 0 ->> 'handle' = 'alpha-riyadh' AND test.v('page') -> 'held' -> 0 ->> 'reason' = 'It is another company''s name', 'the page goes on under its newest other name');
SELECT test.back();
SELECT test.ok(public.public_page('alpha-riyadh') IS NULL, 'the address stops at once');
SELECT test.become(test.u('a1'));
SELECT test.expect_hint($q$SELECT public.my_page_link('alpha-riyadh')$q$, 'page_name_reserved', 'they cannot take it back');
SELECT test.become(test.u('b1'));
SELECT test.expect_hint($q$SELECT public.my_page_link('alpha-riyadh')$q$, 'page_name_reserved', 'and nobody else can have it');
SELECT test.owner();
SELECT public.platform_page_name_take('best-gym', 'Not true'); SELECT test.put('page', public.platform_page_name_take('alpha-gym', 'Taken as well'));
SELECT test.ok(test.v('page') ->> 'handle' = 'alpha-gym-gym' AND jsonb_array_length(test.v('page') -> 'names') = 1 AND jsonb_array_length(test.v('page') -> 'held') = 3, 'with no name left it gets a new one, and never a held one');
SELECT test.put('page', public.platform_page_rename('bbbbbbbb-0000-0000-0000-000000000001', 'alpha-riyadh', 'It is theirs'));
SELECT test.ok(test.v('page') ->> 'handle' = 'alpha-riyadh' AND jsonb_array_length(public.platform_page('aaaaaaaa-0000-0000-0000-000000000001') -> 'held') = 2, 'the owner can give a held name to a business');
SELECT test.expect_err($q$SELECT public.platform_page_name_free('alpha-riyadh', 'because')$q$, 'P0002', 'not held', 'it is no longer held');
SELECT public.platform_page_name_free('best-gym', 'Nobody minds');
SELECT test.become(test.u('b1'));
SELECT test.ok(public.my_page_link('best-gym') ->> 'handle' = 'best-gym', 'a name let go is anybody''s');
SELECT test.back();
SELECT test.ok((SELECT string_agg(action, ',' ORDER BY id) = 'page_rename,page_name_take,page_name_take,page_name_take,page_rename,page_name_free' AND bool_and(details ->> 'reason' IS NOT NULL AND tenant_id IS NOT NULL)
  FROM public.platform_audit_log WHERE action LIKE 'page\_%'), 'every step is written down, with its reason');

-- --------------------------------------------------------------------------
-- 7. Tidying, and what is closed
-- --------------------------------------------------------------------------
INSERT INTO public.app_problem_days SELECT id, (now() AT TIME ZONE 'UTC')::date - 91, 1 FROM public.app_problems WHERE screen = '/(client)/track';
UPDATE public.app_problems SET last_seen_at = now() - interval '181 days' WHERE app = 'web';
SELECT test.ok(public.app_problems_tidy() = 1, 'one forgotten problem');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.app_problems WHERE app = 'web') AND NOT EXISTS (SELECT 1 FROM public.app_problem_days WHERE day < (now() AT TIME ZONE 'UTC')::date - 90)
  AND EXISTS (SELECT 1 FROM public.app_problems WHERE screen = '/(client)/track'), 'old days and forgotten problems go');
SELECT test.ok((SELECT bool_and(c.relrowsecurity) AND count(*) = 3 FROM pg_class AS c WHERE c.oid IN ('public.app_problems'::regclass, 'public.app_problem_days'::regclass, 'public.page_names_held'::regclass))
  AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated']) AS r (role), unnest(ARRAY['public.app_problems', 'public.app_problem_days', 'public.page_names_held']) AS t (name)
                  WHERE has_table_privilege(r.role, t.name, 'SELECT, INSERT, UPDATE, DELETE')), 'the tables are closed');
SELECT test.ok((SELECT string_agg(p.proname, ',' ORDER BY p.proname) FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'app\_%' AND has_function_privilege('anon', p.oid, 'EXECUTE'))
  = (SELECT string_agg(x.n, ',' ORDER BY x.n) FROM (SELECT 'app_problem_report' AS n UNION SELECT p.proname FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('app_announcement', 'app_announcements', 'app_switches', 'app_status')
     AND has_function_privilege('anon', p.oid, 'EXECUTE')) AS x), 'only reporting is for everybody');
SELECT test.ok(NOT has_function_privilege('authenticated', 'public.app_problems_tidy()', 'EXECUTE') AND NOT has_function_privilege('authenticated', 'public.app_problem_clean(text, integer, boolean)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.app_newest_version(text)', 'EXECUTE') AND NOT has_function_privilege('anon', 'public.platform_loops(integer)', 'EXECUTE'), 'the helpers are not for the browser');
SELECT test.owner();
SELECT test.ok((SELECT v -> 0 ->> 'handle' = 'alpha-gym' AND v -> 0 ->> 'business' = 'Alpha Gym' AND v -> 0 ->> 'reason' = 'Taken as well' AND jsonb_array_length(v) = 1 FROM public.platform_page_names_held() AS v), 'every held name, whose it was and why');
SELECT test.back();
DELETE FROM public.tenants WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.owner();
SELECT test.ok((SELECT v -> 0 ->> 'handle' = 'alpha-gym' AND v -> 0 -> 'business' = 'null' AND v -> 0 -> 'tenant_id' = 'null' FROM public.platform_page_names_held() AS v), 'a held name stays held, and can be seen, when the business is gone');
SELECT public.platform_page_name_free('alpha-gym', 'The business has closed');
SELECT test.ok(public.platform_page_names_held() = '[]', 'and can still be let go');
SELECT test.back();

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
