-- Tests for 20270122090000_invites_and_friends.sql: what a code says to whom, using each of the
-- four kinds, a business's own link and who it connects, asking when nobody matches, the
-- people a request probably is, friends' free days, and who may look and change.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/invites_and_friends.test.sql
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

CREATE FUNCTION test.put(p_k text, p_v jsonb) RETURNS void
LANGUAGE sql AS $$ INSERT INTO test.vals VALUES (p_k, p_v) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v $$;
CREATE FUNCTION test.v(p_k text) RETURNS jsonb
LANGUAGE sql AS $$ SELECT v FROM test.vals WHERE k = p_k $$;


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


-- Whoever asks without an account, from one address.
CREATE FUNCTION test.visitor(p_ip text DEFAULT '9.9.9.9') RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM test.become_anon();
  PERFORM set_config('request.headers', jsonb_build_object('x-forwarded-for', p_ip || ', 10.0.0.1')::text, true);
END;
$$;
CREATE FUNCTION test.keys(p_v jsonb) RETURNS text
LANGUAGE sql AS $$ SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(p_v) AS k $$;

CREATE FUNCTION test.u(p_n text) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-0000-0000-0000000000' || p_n)::uuid $$;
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
-- An entry of their own on a day, made that day.
CREATE FUNCTION test.logged(p_user uuid, p_days_ago integer) RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.fitness_checkins (user_id, day, created_at) VALUES (p_user, current_date - p_days_ago, now() - make_interval(days => p_days_ago));
$$;

-- --------------------------------------------------------------------------
-- Fixtures: Alpha Gym (a1 admin, a2 front desk, a3 coach, a4 cashier), Bravo, a trainer
-- (b1), Charlie with no plan (d1); customers c1-c9, friends f0-f9, the owner e1.
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, created_at, email_confirmed_at) VALUES
  (test.u('a1'), 'admin@alpha.dev', now() - interval '90 days', now()), (test.u('a2'), 'desk@alpha.dev', now() - interval '90 days', now()),
  (test.u('a3'), 'coach@alpha.dev', now() - interval '90 days', now()), (test.u('a4'), 'till@alpha.dev', now() - interval '90 days', now()),
  (test.u('b1'), 'pt@bravo.dev', now() - interval '90 days', now()), (test.u('d1'), 'admin@charlie.dev', now() - interval '90 days', now()),
  (test.u('e1'), 'owner@mtdrb.dev', now() - interval '90 days', now()),
  (test.u('c1'), 'Sara@Mail.dev', now(), now()), (test.u('c2'), 'nobody@mail.dev', now(), now()),
  (test.u('c3'), 'unconfirmed@mail.dev', now(), NULL), (test.u('c4'), 'family@mail.dev', now(), now()),
  (test.u('c5'), 'late@mail.dev', now(), now()), (test.u('c6'), 'other@mail.dev', now(), now()),
  (test.u('f0'), 'inviter@mail.dev', now() - interval '60 days', now());
INSERT INTO auth.users (id, email, created_at, email_confirmed_at)
SELECT test.u('f' || n), 'friend' || n || '@mail.dev', now() - interval '1 day', now() FROM generate_series(1, 9) AS n;
INSERT INTO auth.sessions (id, user_id, aal) VALUES ('eeeeeeee-1111-1111-1111-111111111111', test.u('e1'), 'aal2');
INSERT INTO auth.mfa_factors (user_id, friendly_name, factor_type, status) VALUES (test.u('e1'), 'phone', 'totp', 'verified');
INSERT INTO public.platform_admins (user_id) VALUES (test.u('e1'));
INSERT INTO public.tenants (id, name, kind) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Gym', 'gym'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'Khaled PT', 'trainer'), ('dddddddd-0000-0000-0000-000000000001', 'Charlie Gym', 'gym');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  (test.u('a1'), 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'), (test.u('a2'), 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  (test.u('a3'), 'aaaaaaaa-0000-0000-0000-000000000001', 'trainer'), (test.u('a4'), 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  (test.u('b1'), 'bbbbbbbb-0000-0000-0000-000000000001', 'admin'), (test.u('d1'), 'dddddddd-0000-0000-0000-000000000001', 'admin');
INSERT INTO public.gym_settings (tenant_id, currency, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'BHD', '{"general": {"timezone": "Asia/Bahrain"}}'), ('bbbbbbbb-0000-0000-0000-000000000001', 'AED', '{}'),
  ('dddddddd-0000-0000-0000-000000000001', 'BHD', '{}');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end)
SELECT x.id::uuid, 'active', 'pro', 30, 'USD', 'apple', 'rc_' || x.id, now() + interval '20 days'
FROM unnest(ARRAY['aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001']) AS x (id);
SELECT set_config('request.jwt.claims', '', true);
CREATE FUNCTION test.mid(p_n integer) RETURNS uuid LANGUAGE sql AS $$ SELECT ('11111111-0000-0000-0000-' || lpad(p_n::text, 12, '0'))::uuid $$;
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, phone, membership_type, join_date, expiry_date, status, membership_status) VALUES
  (test.mid(1), 'aaaaaaaa-0000-0000-0000-000000000001', 'Sara', 'Ali', ' sara@mail.dev ', '+973 3300 0001', 'Gold', current_date - 100, current_date + 30, 'active', 'active'),
  (test.mid(2), 'aaaaaaaa-0000-0000-0000-000000000001', 'Una', 'Confirmed', 'unconfirmed@mail.dev', '+97333000002', 'Gold', current_date - 100, current_date + 30, 'active', 'active'),
  (test.mid(3), 'aaaaaaaa-0000-0000-0000-000000000001', 'Omar', 'Family', 'family@mail.dev', '+97333000003', 'Gold', current_date - 100, current_date + 30, 'active', 'active'),
  (test.mid(4), 'aaaaaaaa-0000-0000-0000-000000000001', 'Layla', 'Family', 'family@mail.dev', '+97333000003', 'Gold', current_date - 100, current_date + 30, 'active', 'active'),
  (test.mid(5), 'aaaaaaaa-0000-0000-0000-000000000001', 'Noor', 'Hassan', '', '33 000 005', 'Gold', current_date - 100, current_date + 30, 'active', 'active'),
  (test.mid(6), 'aaaaaaaa-0000-0000-0000-000000000001', 'Old', 'Member', 'gone@mail.dev', NULL, 'Gold', current_date - 400, current_date - 200, 'inactive', 'expired'),
  (test.mid(7), 'bbbbbbbb-0000-0000-0000-000000000001', 'Sara', 'Elsewhere', 'sara@mail.dev', NULL, 'Ten', current_date - 10, current_date + 30, 'active', 'active');
SELECT test.become(test.u('a1'));
CREATE TEMP TABLE r_role AS SELECT public.staff_role_save(NULL, 'Cashier', 'employee', ARRAY['pos.use', 'billing.view']) AS r;
SELECT public.staff_set_role(test.u('a4'), 'employee', (SELECT (r->>'id')::uuid FROM r_role));

-- --------------------------------------------------------------------------
-- A business's own link
-- --------------------------------------------------------------------------
SELECT test.put('gym', public.business_invite());
SELECT test.ok((SELECT v ->> 'code' ~ '^[A-HJ-NP-Z2-9]{8}$' AND v -> 'on' = 'true' AND v -> 'works' = 'true' AND v -> 'can_edit' = 'true' FROM test.v('gym') AS v), 'a link the first time an admin looks');
SELECT test.ok((SELECT v -> 'people' = '5' AND v -> 'connected' = '0' AND v -> 'no_email' = '1' AND v -> 'waiting' = '0' FROM test.v('gym') AS v), 'who could use it: people on a plan now, and one with no address');
SELECT test.ok(public.business_invite() ->> 'code' = test.v('gym') ->> 'code', 'it stays the same');
SELECT test.become(test.u('a2'));
SELECT test.ok((SELECT v ->> 'code' = test.v('gym') ->> 'code' AND v -> 'can_edit' = 'false' FROM public.business_invite() AS v), 'the front desk sees it');
SELECT test.expect_err('SELECT public.business_invite_save(false)', '42501', 'Only an admin', 'and cannot switch it off');
SELECT test.expect_err('SELECT public.business_invite_renew()', '42501', 'Only an admin', 'or change it');
SELECT test.become(test.u('a3'));
SELECT test.expect_err('SELECT public.business_invite()', '42501', 'manage members', 'not a coach');
SELECT test.become(test.u('a4'));
SELECT test.expect_err('SELECT public.business_invite()', '42501', 'manage members', 'nor somebody whose role leaves out members');
SELECT test.become(test.u('c1'));
SELECT test.expect_err('SELECT public.business_invite()', '42501', 'manage members', 'nor a customer');
SELECT test.become(test.u('d1'));
SELECT test.put('charlie', public.business_invite());
SELECT test.ok(test.v('charlie') -> 'works' = 'false' AND test.v('charlie') ->> 'code' <> test.v('gym') ->> 'code', 'without a plan it is there and does not work');
SELECT test.become(test.u('b1'));
SELECT test.put('coach', public.business_invite());

-- --------------------------------------------------------------------------
-- What a code says
-- --------------------------------------------------------------------------
SELECT test.visitor('8.8.8.8');
SELECT test.put('seen', public.invite_open(lower(left(test.v('gym') ->> 'code', 4)) || '-' || right(test.v('gym') ->> 'code', 4), true));
SELECT test.ok((SELECT v ->> 'kind' = 'business' AND v ->> 'state' = 'open' AND v ->> 'business' = 'Alpha Gym' AND v ->> 'business_kind' = 'gym' FROM test.v('seen') AS v), 'anybody with the link sees whose it is, however it is typed');
SELECT test.ok(test.keys(test.v('seen')) = 'business,business_kind,cover_path,kind,logo_path,state', 'and nothing else');
SELECT test.ok(public.invite_open('ZZZZ-ZZZZ') IS NULL AND public.invite_open('') IS NULL AND public.invite_open(NULL) IS NULL AND public.invite_open(repeat('x', 5000)) IS NULL, 'a code nobody has');
SELECT test.ok(public.invite_open(test.v('charlie') ->> 'code') ->> 'state' = 'closed', 'a business without a plan');
SELECT test.expect_err(format('SELECT public.invite_use(%L)', test.v('gym') ->> 'code'), '42501', NULL, 'using one needs an account');
SELECT test.back();
SELECT test.ok((SELECT opened = 1 AND used = 0 FROM public.invite_counts WHERE kind = 'business'), 'counted once: only the page counts');

-- --------------------------------------------------------------------------
-- Using a business's link
-- --------------------------------------------------------------------------
SELECT test.become(test.u('c1'));
SELECT test.put('done', public.invite_use(test.v('gym') ->> 'code'));
SELECT test.ok((SELECT v ->> 'kind' = 'business' AND v ->> 'result' = 'connected' AND (v ->> 'member_id')::uuid = test.mid(1) AND v ->> 'tenant_name' = 'Alpha Gym' FROM test.v('done') AS v), 'their address is on the list: connected');
SELECT test.ok(public.invite_use(test.v('gym') ->> 'code') ->> 'result' = 'already', 'twice is once');
SELECT test.ok(public.invite_open(test.v('gym') ->> 'code') ->> 'state' = 'yours', 'and the page knows');
SELECT test.ok(jsonb_array_length(public.portal_overview() -> 'memberships') = 1, 'their membership is there, and only this business''s');
SELECT test.back();
SELECT test.ok((SELECT count(*) = 1 FROM public.members WHERE user_id = test.u('c1')) AND (SELECT user_id IS NULL FROM public.members WHERE id = test.mid(7)), 'another business with the same address is not touched');

SELECT test.become(test.u('c2'));
SELECT test.ok((SELECT v ->> 'result' = 'unmatched' AND v -> 'member_id' = 'null' AND v ->> 'tenant_name' = 'Alpha Gym' FROM public.invite_use(test.v('gym') ->> 'code') AS v), 'nobody has their address');
SELECT test.become(test.u('c3'));
SELECT test.ok(public.invite_use(test.v('gym') ->> 'code') ->> 'result' = 'unmatched', 'an address that is not confirmed proves nothing');
SELECT test.become(test.u('c4'));
SELECT test.ok(public.invite_use(test.v('gym') ->> 'code') ->> 'result' = 'unmatched', 'two members with one address: staff choose');
SELECT test.expect_hint(format('SELECT public.invite_use(%L)', test.v('charlie') ->> 'code'), 'link_closed', 'a link that does not work');
SELECT test.expect_err('SELECT public.invite_use(''ZZZZ-ZZZZ'')', 'P0002', 'not valid', 'a code nobody has');

-- --------------------------------------------------------------------------
-- Asking
-- --------------------------------------------------------------------------
SELECT test.become(test.u('c2'));
SELECT test.expect_err(format('SELECT public.invite_ask(%L, '' '')', test.v('gym') ->> 'code'), '22023', 'your name', 'a name is needed');
SELECT test.expect_err('SELECT public.invite_ask(''ZZZZZZZZ'', ''Noor'')', 'P0002', NULL, 'and a business''s code');
SELECT test.ok(public.invite_ask(test.v('gym') ->> 'code', 'Noor', 'H.', '+973 33000005') ->> 'result' = 'asked', 'they ask');
SELECT test.ok(public.invite_ask(test.v('gym') ->> 'code', 'Noor', 'H.', NULL) ->> 'result' = 'asked', 'asking again changes nothing');
SELECT test.ok(public.invite_open(test.v('gym') ->> 'code') ->> 'state' = 'asked' AND public.invite_use(test.v('gym') ->> 'code') ->> 'result' = 'asked', 'and the page says it is waiting');
SELECT test.become(test.u('c4'));
SELECT test.ok(public.invite_ask(test.v('gym') ->> 'code', 'Omar', 'Family', NULL) ->> 'result' = 'asked', 'so does the family');
SELECT test.become(test.u('c5'));
SELECT test.ok(public.invite_ask(test.v('gym') ->> 'code', 'Late', '', NULL) ->> 'result' = 'asked', 'and somebody the gym adds afterwards');
SELECT test.back();
SELECT test.ok((SELECT count(*) = 3 AND bool_and(via = 'link') FROM public.join_requests WHERE status = 'pending'), 'one request each, from the link');
SELECT test.ok((SELECT title_en = 'Is this one of yours?' AND body_en = 'Noor H. says they are with you already. Connect them in Requests.' AND title_ar <> '' FROM public.app_notices WHERE user_id = test.u('a2') AND kind = 'join_request' AND body_en LIKE 'Noor%'), 'staff hear what it is about');

SELECT test.become(test.u('a2'));
SELECT test.ok(public.business_invite() -> 'waiting' = '3' AND public.business_invite() -> 'connected' = '1', 'the front desk sees who waits');
SELECT test.put('noor', (SELECT to_jsonb(id) FROM public.join_requests WHERE first_name = 'Noor'));
SELECT test.put('omar', (SELECT to_jsonb(id) FROM public.join_requests WHERE first_name = 'Omar'));
CREATE FUNCTION pg_temp.same_as(p_k text) RETURNS text LANGUAGE sql AS $$
  SELECT string_agg(right(m.member_id::text, 1) || ':' || array_to_string(m.same, '+'), ' ') FROM public.join_request_matches((test.v(p_k) #>> '{}')::uuid) AS m $$;
SELECT test.ok(pg_temp.same_as('noor') = '5:phone', 'the same phone, written another way');
SELECT test.ok(pg_temp.same_as('omar') = '3:email+name 4:email', 'the surest first');
SELECT test.ok(public.join_request_accept((test.v('noor') #>> '{}')::uuid, test.mid(5), NULL) = test.mid(5), 'connected to the member they are');
SELECT test.become(test.u('a4'));
SELECT test.expect_err(format('SELECT * FROM public.join_request_matches(%L)', test.v('omar') #>> '{}'), '42501', NULL, 'not for a role without members');
SELECT test.become(test.u('b1'));
SELECT test.expect_err(format('SELECT * FROM public.join_request_matches(%L)', test.v('omar') #>> '{}'), 'P0002', NULL, 'nor another business');
SELECT test.back();
SELECT test.ok((SELECT count(*) = 6 FROM public.members WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'and nobody is on the list twice');
SELECT test.ok((SELECT title_en = 'You are connected' AND body_en LIKE 'Alpha Gym found you%' FROM public.app_notices WHERE user_id = test.u('c2') AND kind = 'join_accepted'), 'they hear it');
UPDATE public.members SET email = 'LATE@mail.dev' WHERE id = test.mid(6);
SELECT test.become(test.u('c5'));
SELECT test.ok(public.invite_use(test.v('gym') ->> 'code') ->> 'result' = 'connected', 'the gym wrote the address down later: the link finds them');
SELECT test.become(test.u('a1'));
SELECT test.ok((SELECT status = 'accepted' AND member_id = test.mid(6) FROM public.join_requests WHERE first_name = 'Late'), 'and the request is answered');
SELECT public.join_request_accept((test.v('omar') #>> '{}')::uuid, NULL, NULL);
SELECT test.ok((SELECT metadata ->> 'source' = 'app_link' FROM public.members WHERE user_id = test.u('c4')), 'somebody new says where they came from');

-- Off, on, and a new address
SELECT test.ok((SELECT v -> 'on' = 'false' AND v -> 'works' = 'false' FROM public.business_invite_save(false) AS v), 'switched off');
SELECT test.become(test.u('c6'));
SELECT test.ok(public.invite_open(test.v('gym') ->> 'code') ->> 'state' = 'closed', 'closed to somebody new');
SELECT test.expect_hint(format('SELECT public.invite_ask(%L, ''Eve'')', test.v('gym') ->> 'code'), 'link_closed', 'asking too');
SELECT test.become(test.u('c1'));
SELECT test.ok(public.invite_use(test.v('gym') ->> 'code') ->> 'result' = 'already', 'whoever is connected stays connected');
SELECT test.become(test.u('a1'));
SELECT test.put('new', public.business_invite_renew());
SELECT test.ok(test.v('new') ->> 'code' <> test.v('gym') ->> 'code' AND test.v('new') -> 'on' = 'false', 'a new address');
SELECT public.business_invite_save(true);
SELECT test.visitor();
SELECT test.ok(public.invite_open(test.v('gym') ->> 'code') IS NULL AND public.invite_open(test.v('new') ->> 'code') ->> 'state' = 'open', 'the old one is gone');

-- --------------------------------------------------------------------------
-- A member's own code, and a community's
-- --------------------------------------------------------------------------
SELECT test.become(test.u('a2'));
SELECT test.put('one', public.member_app_invite_create(test.mid(2)));
SELECT test.visitor();
SELECT test.ok((SELECT v ->> 'kind' = 'member' AND v ->> 'state' = 'open' AND v ->> 'business' = 'Alpha Gym' AND v::text NOT LIKE '%Una%' FROM public.invite_open(test.v('one') ->> 'code') AS v), 'a member''s code says the business, never the member');
SELECT test.become(test.u('c6'));
SELECT test.ok((SELECT v ->> 'kind' = 'member' AND v ->> 'result' = 'connected' AND (v ->> 'member_id')::uuid = test.mid(2) FROM public.invite_use(test.v('one') ->> 'code') AS v), 'it connects whoever has it');
SELECT test.ok(public.invite_use(test.v('one') ->> 'code') ->> 'result' = 'already' AND public.invite_open(test.v('one') ->> 'code') ->> 'state' = 'yours', 'opening the same link again is fine');
SELECT test.become(test.u('f1'));
SELECT test.ok(public.invite_open(test.v('one') ->> 'code') ->> 'state' = 'used', 'used up for anybody else');
SELECT test.expect_err(format('SELECT public.invite_use(%L)', test.v('one') ->> 'code'), 'P0002', 'not valid', 'and refused');
SELECT test.back();
UPDATE public.member_app_invites SET claimed_at = NULL, claimed_by = NULL, expires_at = now() - interval '1 minute';
SELECT test.visitor();
SELECT test.ok(public.invite_open(test.v('one') ->> 'code') ->> 'state' = 'expired', 'an old one');

SELECT test.become(test.u('f0'));
SELECT test.put('club', to_jsonb(public.community_create('Corniche Runners', 'Long runs', 'Manama', 'bh', false)));
SELECT test.back();
SELECT test.put('clubcode', (SELECT to_jsonb(join_code) FROM public.communities));
SELECT test.visitor();
SELECT test.ok((SELECT v ->> 'kind' = 'community' AND v ->> 'state' = 'open' AND v ->> 'name' = 'Corniche Runners' AND v ->> 'city' = 'Manama' AND v -> 'members' = '1' FROM public.invite_open(test.v('clubcode') #>> '{}') AS v), 'a community');
SELECT test.become(test.u('c6'));
SELECT test.ok((SELECT v ->> 'result' = 'joined' AND v ->> 'community_id' = test.v('club') #>> '{}' FROM public.invite_use(test.v('clubcode') #>> '{}') AS v), 'joined');
SELECT test.ok(public.invite_use(test.v('clubcode') #>> '{}') ->> 'result' = 'already' AND public.invite_open(test.v('clubcode') #>> '{}') ->> 'state' = 'yours', 'once');
SELECT test.back();
UPDATE public.platform_switches SET enabled = false WHERE key = 'communities';
SELECT test.visitor();
SELECT test.ok(public.invite_open(test.v('clubcode') #>> '{}') ->> 'state' = 'closed', 'communities paused');
SELECT test.become(test.u('c1'));
SELECT test.expect_hint(format('SELECT public.invite_use(%L)', test.v('clubcode') #>> '{}'), 'paused', 'and joining');
SELECT test.back();
UPDATE public.platform_switches SET enabled = true WHERE key = 'communities';

-- --------------------------------------------------------------------------
-- Friends
-- --------------------------------------------------------------------------
SELECT test.become(test.u('f0'));
SELECT test.put('mine', public.my_friends());
SELECT test.ok((SELECT v -> 'on' = 'true' AND v ->> 'code' ~ '^[A-HJ-NP-Z2-9]{8}$' AND v -> 'friend_days' = '14' AND v -> 'reward_days' = '30' AND v -> 'needed_days' = '3'
  AND v -> 'joined' = '0' AND v -> 'saved' = '[]' AND v -> 'running_until' = 'null' AND v -> 'open_anyway' = 'false' FROM test.v('mine') AS v), 'a code of one''s own, and the offer');
SELECT test.expect_hint(format('SELECT public.invite_use(%L)', test.v('mine') ->> 'code'), 'friend_own', 'not for oneself');
SELECT test.ok(public.invite_open(test.v('mine') ->> 'code') ->> 'state' = 'own', 'the page says so');
SELECT test.visitor();
SELECT test.ok((SELECT v = '{"kind": "friend", "days": 14, "state": "open"}'::jsonb FROM public.invite_open(test.v('mine') ->> 'code') AS v), 'a friend''s code says the days and nobody''s name');
SELECT test.become(test.u('f1'));
SELECT test.ok(public.portal_tracking_status(current_date) -> 'unlocked' = 'false', 'the tracker is closed at first');
SELECT test.put('joined', public.invite_use(test.v('mine') ->> 'code'));
SELECT test.ok((SELECT v ->> 'kind' = 'friend' AND v ->> 'result' = 'started' AND v -> 'days' = '14' AND (v ->> 'until')::timestamptz = now() + interval '14 days' FROM test.v('joined') AS v), 'fourteen days, at once');
SELECT test.ok((SELECT v -> 'unlocked' = 'true' AND v ->> 'via' = 'purchase' AND v -> 'free_access' = 'true' AND v ->> 'free_from' = 'friends' AND (v ->> 'free_access_until')::timestamptz = now() + interval '14 days' AND v -> 'subscription' = 'null'
  FROM public.portal_tracking_status(current_date) AS v), 'the tracker is open, and nothing was bought');
SELECT test.expect_hint(format('SELECT public.invite_use(%L)', test.v('mine') ->> 'code'), 'friend_used', 'once for each person');
SELECT test.back();
SELECT test.ok((SELECT body_en = 'They have 14 days free. You get 30 days when they have logged on 3 days.' AND body_ar LIKE '%30 يومًا%' FROM public.app_notices WHERE user_id = test.u('f0') AND kind = 'friend_joined'), 'whoever invited them hears it, without a name');
SELECT test.become(test.u('f0'));
SELECT test.ok((SELECT v -> 'joined' = '1' AND v -> 'under_way' = '1' AND v -> 'earned' = '0' AND v::text NOT LIKE '%friend1%' FROM public.my_friends() AS v), 'one on the way');

-- Three different days. The day they made it is what counts, not the day they put on it.
SELECT test.back();
UPDATE public.friend_invites SET joined_at = now() - interval '5 days' WHERE friend_id = test.u('f1');
INSERT INTO public.fitness_checkins (user_id, day, created_at) SELECT test.u('f1'), current_date - n, now() FROM generate_series(10, 14) AS n;
SELECT test.ok(public.friend_active_days(test.u('f1'), now() - interval '5 days') = 1 AND public.friend_rewards_run() = 0, 'five days filled in at once are one');
SELECT test.logged(test.u('f1'), 1);
SELECT test.logged(test.u('f1'), 2);
SELECT test.logged(test.u('f1'), 8);
SELECT test.ok(public.friend_rewards_run() = 1 AND public.friend_rewards_run() = 0, 'three days: a reward, once');
SELECT test.ok((SELECT title_en = 'You earned 30 days free' FROM public.app_notices WHERE user_id = test.u('f0') AND kind = 'friend_days'), 'and a word');
SELECT test.become(test.u('f0'));
SELECT test.ok((SELECT v -> 'saved' = '[30]' AND v -> 'earned' = '1' AND v -> 'under_way' = '0' AND v -> 'running_until' = 'null' AND v -> 'rewards_left' = '11' FROM public.my_friends() AS v), 'saved until they are wanted');
SELECT test.ok(public.portal_tracking_status(current_date) -> 'unlocked' = 'false' AND public.portal_tracking_status(current_date) -> 'saved_days' = '30', 'saved days open nothing');
SELECT test.ok((SELECT (v ->> 'running_until')::timestamptz = now() + interval '30 days' AND v -> 'saved' = '[]' FROM public.friend_days_start() AS v), 'started');
SELECT test.ok(public.portal_tracking_status(current_date) -> 'unlocked' = 'true', 'the tracker is open');
SELECT test.expect_hint('SELECT public.friend_days_start()', 'days_none', 'no more to start');

-- Days started while others run follow them. A subscription is never overlapped.
SELECT test.back();
INSERT INTO public.friend_days (user_id, reason, days, earned_at) VALUES (test.u('f0'), 'invited', 30, now() - interval '1 day'), (test.u('f0'), 'invited', 10, now());
SELECT test.become(test.u('f0'));
SELECT test.ok((SELECT (v ->> 'running_until')::timestamptz = now() + interval '60 days' AND v -> 'saved' = '[10]' FROM public.friend_days_start() AS v), 'one after the other, the oldest first');
SELECT test.back();
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id, store, sandbox, purchased_at, expires_at)
VALUES (test.u('f0'), 'tracking', 'active', 'mtdrb_tracking_annual', 'app_store', false, now(), now() + interval '365 days');
SELECT test.become(test.u('f0'));
SELECT test.expect_hint('SELECT public.friend_days_start()', 'days_not_needed', 'they pay: the days stay saved');
SELECT test.ok((SELECT v ->> 'via' = 'purchase' AND v -> 'free_access' = 'false' AND v -> 'free_from' = 'null' AND v -> 'subscription' <> 'null' FROM public.portal_tracking_status(current_date) AS v)
  AND public.my_friends() -> 'open_anyway' = 'true', 'what they bought comes first');
SELECT test.back();
UPDATE public.app_entitlements SET expires_at = now() - interval '1 minute' WHERE user_id = test.u('f0');
SELECT test.ok(public.fitness_tracking_via(test.u('f0')) = 'friends', 'and when it ends the days that run are still there');
DELETE FROM public.app_entitlements WHERE user_id = test.u('f0');

-- Who is not new
SELECT test.become(test.u('c1'));
SELECT test.put('sara', public.my_friends());
SELECT test.back();
UPDATE auth.users SET created_at = now() - interval '15 days' WHERE id = test.u('f2');
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id, store, sandbox, purchased_at, expires_at)
VALUES (test.u('f3'), 'tracking', 'active', 'mtdrb_tracking_month', 'app_store', false, now() - interval '40 days', now() - interval '10 days');
SELECT test.become(test.u('f2'));
SELECT test.expect_hint(format('SELECT public.invite_use(%L)', test.v('mine') ->> 'code'), 'friend_not_new', 'an old account');
SELECT test.ok(public.invite_open(test.v('mine') ->> 'code') ->> 'state' = 'not_new', 'the page says so first');
SELECT test.become(test.u('f3'));
SELECT test.expect_hint(format('SELECT public.invite_use(%L)', test.v('mine') ->> 'code'), 'friend_not_new', 'somebody who subscribed before');
SELECT test.become(test.u('a2'));
SELECT test.expect_hint(format('SELECT public.invite_use(%L)', test.v('mine') ->> 'code'), 'friend_not_new', 'staff');

-- Paused
SELECT test.back();
UPDATE public.platform_switches SET enabled = false WHERE key = 'friend_invites';
SELECT test.become(test.u('f4'));
SELECT test.expect_hint(format('SELECT public.invite_use(%L)', test.v('mine') ->> 'code'), 'paused', 'paused by the owner');
SELECT test.ok(public.invite_open(test.v('mine') ->> 'code') ->> 'state' = 'closed' AND public.my_friends() -> 'on' = 'false', 'and the screens know');
SELECT test.ok(public.app_switches() -> 'friend_invites' = 'false', 'the switch is in the list');
SELECT test.back();
UPDATE public.platform_switches SET enabled = true WHERE key = 'friend_invites';

-- Free days for somebody whose tracker is open already are kept for later.
INSERT INTO public.platform_tracking_grants (user_id, until) VALUES (test.u('f4'), now() + interval '3 days');
SELECT test.become(test.u('f4'));
SELECT test.ok((SELECT v ->> 'result' = 'saved' AND v -> 'until' = 'null' FROM public.invite_use(test.v('mine') ->> 'code') AS v), 'saved for after the gift');
SELECT test.ok((SELECT v ->> 'free_from' = 'mtdrb' AND v -> 'saved_days' = '14' FROM public.portal_tracking_status(current_date) AS v), 'the owner''s gift says so');

-- The year's limit, and 30 days to get going
SELECT test.back();
UPDATE public.friend_offer SET yearly_rewards = 4;
SELECT test.become(test.u('f5')); SELECT public.invite_use(test.v('mine') ->> 'code');
SELECT test.become(test.u('f6')); SELECT public.invite_use(test.v('mine') ->> 'code');
SELECT test.become(test.u('f7')); SELECT public.invite_use(test.v('mine') ->> 'code');
SELECT test.back();
UPDATE public.friend_invites SET joined_at = now() - interval '20 days' WHERE friend_id IN (test.u('f5'), test.u('f6'));
UPDATE public.friend_invites SET joined_at = now() - interval '31 days' WHERE friend_id = test.u('f7');
SELECT test.logged(test.u('f5'), n), test.logged(test.u('f6'), n), test.logged(test.u('f7'), n) FROM generate_series(1, 3) AS n;
SELECT test.ok(public.friend_rewards_left(test.u('f0')) = 1, 'room for one more this year');
SELECT test.ok(public.friend_rewards_run() = 1, 'so one of the two is given');
SELECT test.ok(public.friend_rewards_left(test.u('f0')) = 0, 'no more than the year allows');
SELECT test.ok((SELECT count(*) = 2 FROM public.friend_invites WHERE friend_id IN (test.u('f5'), test.u('f6')) AND active_at IS NOT NULL)
  AND (SELECT active_at IS NULL FROM public.friend_invites WHERE friend_id = test.u('f7')), 'both count as under way; the late one does not');
SELECT test.become(test.u('f8')); SELECT public.invite_use(test.v('mine') ->> 'code');
SELECT test.back();
SELECT test.ok((SELECT body_en = 'They have 14 days free.' FROM public.app_notices WHERE user_id = test.u('f0') AND dedupe_key = 'friend_joined:' || test.u('f8')), 'and nothing is promised after that');
UPDATE public.friend_offer SET yearly_rewards = 12;

-- Two days before the end
UPDATE public.friend_days SET starts_at = now() - interval '12 days', ends_at = now() + interval '47 hours' WHERE user_id = test.u('f1');
UPDATE public.friend_days SET starts_at = now() - interval '12 days', ends_at = now() + interval '3 days' WHERE user_id = test.u('f5') AND starts_at IS NOT NULL;
SELECT public.friend_rewards_run(); SELECT public.friend_rewards_run();
SELECT test.ok((SELECT count(*) = 1 AND bool_and(title_en LIKE 'Your free days end on %' AND body_en = 'Everything you logged stays yours.') FROM public.app_notices WHERE kind = 'free_days_ending'), 'one word, two days before');
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id, store, sandbox, purchased_at, expires_at)
VALUES (test.u('f5'), 'tracking', 'active', 'mtdrb_tracking_month', 'app_store', false, now(), now() + interval '30 days');
UPDATE public.friend_days SET ends_at = now() + interval '1 day' WHERE user_id = test.u('f5') AND starts_at IS NOT NULL;
SELECT public.friend_rewards_run();
SELECT test.ok((SELECT count(*) = 1 FROM public.app_notices WHERE kind = 'free_days_ending'), 'nothing to somebody who subscribed');

-- --------------------------------------------------------------------------
-- The owner
-- --------------------------------------------------------------------------
SELECT test.become(test.u('a1'));
SELECT test.expect_err('SELECT public.platform_friend_offer()', '42501', NULL, 'the offer is the owner''s');
SELECT test.expect_err($q$SELECT public.platform_friend_offer_save(7, 7, 2, 2, 'because')$q$, '42501', NULL, 'to change too');
SELECT test.owner();
SELECT test.ok((SELECT v -> 'on' = 'true' AND v -> 'joined' = '6' AND v -> 'active' = '3' AND v -> 'bought' = '1' AND v -> 'friend_days' = '14' FROM public.platform_friend_offer() AS v), 'how it is doing');
SELECT test.back();
UPDATE public.app_entitlements SET is_trial = true WHERE user_id = test.u('f5');
SELECT test.owner();
SELECT test.ok((SELECT v -> 'bought' = '0' FROM public.platform_friend_offer() AS v), 'a free trial is not buying');
SELECT test.back();
UPDATE public.app_entitlements SET is_trial = false WHERE user_id = test.u('f5');
SELECT test.owner();
SELECT test.expect_err($q$SELECT public.platform_friend_offer_save(0, 30, 3, 12, 'too little')$q$, '22023', 'out of range', 'sensible numbers');
SELECT test.expect_err('SELECT public.platform_friend_offer_save(7, 30, 3, 12, NULL)', '22023', 'reason', 'and a reason');
SELECT test.ok((SELECT v -> 'friend_days' = '7' AND v -> 'reward_days' = '0' FROM public.platform_friend_offer_save(7, 0, 2, 5, 'Ramadan offer') AS v), 'changed');
SELECT test.ok((SELECT v -> 'tracking' -> 'friends' ->> 'invited' = '6' AND v -> 'tracking' -> 'friends' -> 'came_from_friend' = 'false' FROM public.platform_customer_detail(test.u('f0')) AS v), 'one customer''s numbers');
SELECT test.back();
SELECT test.ok((SELECT details -> 'before' -> 'friend_days' = '14' AND details ->> 'reason' = 'Ramadan offer' FROM public.platform_audit_log WHERE action = 'set_friend_offer'), 'written down');
SELECT test.ok((SELECT tracking_state = 'free' AND friend_until IS NOT NULL AND free_active IS NOT TRUE FROM public.platform_customer_facts() WHERE user_id = test.u('f1')), 'free days are free access, not the owner''s gift');
SELECT test.owner();
SELECT test.ok((SELECT r -> 'tracking' ->> 'state' = 'free' AND r -> 'tracking' ->> 'friend_until' IS NOT NULL AND r -> 'tracking' ->> 'free_until' IS NULL
                FROM jsonb_array_elements(public.platform_list_customers(NULL, 'free', 'email_asc', 100, 0) -> 'rows') AS r WHERE r ->> 'user_id' = test.u('f1')::text), 'the list says when they end');
SELECT test.back();
SELECT test.become(test.u('f9'));
SELECT test.ok((SELECT v -> 'days' = '7' FROM public.invite_use(test.v('mine') ->> 'code') AS v), 'the new number holds from now');
SELECT test.back();
SELECT test.ok((SELECT body_en = 'They have 7 days free.' FROM public.app_notices WHERE user_id = test.u('f0') AND dedupe_key = 'friend_joined:' || test.u('f9')), 'with no reward, none is promised');

-- --------------------------------------------------------------------------
-- Their own copy, leaving, and what is closed
-- --------------------------------------------------------------------------
SELECT test.become(test.u('f0'));
SELECT test.ok((SELECT v ->> 'your_code' = test.v('mine') ->> 'code' AND jsonb_array_length(v -> 'friends_joined') = 7 AND v::text NOT LIKE '%friend1%' AND v::text NOT LIKE '%' || test.u('f1') || '%' FROM (SELECT public.portal_export() -> 'friend_invites' AS v) AS x), 'their copy has the dates and nobody''s name');
SELECT test.expect_err('SELECT * FROM public.friend_days', '42501', NULL, 'the tables are closed');
SELECT test.expect_err(format('INSERT INTO public.friend_days (user_id, reason, days, starts_at, ends_at) VALUES (%L, ''invited'', 90, now(), now() + interval ''90 days'')', test.u('f0')), '42501', NULL, 'nobody gives themselves days');
SELECT test.expect_err('SELECT * FROM public.business_invites', '42501', NULL, 'a business''s link is closed');
SELECT test.expect_err('SELECT * FROM public.friend_invites', '42501', NULL, 'and who invited whom');
SELECT set_config('request.jwt.claims', (current_setting('request.jwt.claims')::jsonb || '{"client_id": "chatgpt"}')::text, true);
SELECT test.expect_err('SELECT public.my_friends()', '42501', NULL, 'an AI app''s token cannot');
SELECT test.expect_err('SELECT public.friend_days_start()', '42501', NULL, 'start days');
SELECT test.expect_err(format('SELECT public.invite_use(%L)', test.v('new') ->> 'code'), '42501', NULL, 'or use a code');
SELECT test.become_anon();
SELECT test.expect_err('SELECT public.my_friends()', '42501', NULL, 'nor somebody signed out');
SELECT test.back();
SELECT test.ok((SELECT string_agg(p.proname, ',' ORDER BY p.proname) FROM pg_proc AS p
                WHERE p.pronamespace = 'public'::regnamespace AND has_function_privilege('anon', p.oid, 'EXECUTE') AND (p.proname LIKE '%invite%' OR p.proname LIKE '%friend%'))
  = 'invite_open', 'only opening is for everybody');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
  AND p.proname IN ('invite_find', 'invite_new_code', 'invite_count', 'invite_business', 'business_invite_works', 'friend_standing', 'business_connect', 'friend_join', 'friend_days_until', 'friend_active_days', 'friend_rewards_left', 'friend_rewards_check', 'friend_rewards_run', 'platform_customer_facts')), 'the helpers are not for the browser');
DELETE FROM auth.users WHERE id = test.u('f0');
SELECT test.ok((SELECT count(*) = 7 AND bool_and(inviter_id IS NULL) FROM public.friend_invites) AND public.fitness_tracking_via(test.u('f6')) = 'friends' AND NOT EXISTS (SELECT 1 FROM public.friend_codes WHERE user_id = test.u('f0')), 'an inviter who leaves takes nothing from their friends');
DELETE FROM public.tenants WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.business_invites WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'the link goes with the business');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
