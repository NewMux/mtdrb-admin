-- Tests for 20270116090000_leads_and_promo_codes.sql: the list of leads and its stages, who
-- a lead becomes, where people come from; codes, what they take off, when they are refused,
-- the uses a sale records and a cancelled one gives back; what a customer may ask and send;
-- permissions and isolation.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/leads_and_promo_codes.test.sql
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

-- --------------------------------------------------------------------------
-- Fixtures: Alpha Gym (a1 admin, a2 front desk, a3 coach, a4 cashier, a5 who can only
-- change members), Bravo, a trainer (b1), Charlie with no plan; customers c1, c2.
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev', '{}'), ('00000000-0000-0000-0000-0000000000a2', 'desk@alpha.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000a3', 'coach@alpha.dev', '{}'), ('00000000-0000-0000-0000-0000000000a4', 'till@alpha.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000a5', 'people@alpha.dev', '{}'), ('00000000-0000-0000-0000-0000000000b1', 'pt@bravo.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000d1', 'admin@charlie.dev', '{}'), ('00000000-0000-0000-0000-0000000000c1', 'c1@mail.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000c2', 'c2@mail.dev', '{}');
INSERT INTO public.tenants (id, name, kind) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Gym', 'gym'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'Bravo PT', 'trainer'), ('dddddddd-0000-0000-0000-000000000001', 'Charlie Gym', 'gym');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000a2', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  ('00000000-0000-0000-0000-0000000000a3', 'aaaaaaaa-0000-0000-0000-000000000001', 'trainer'),
  ('00000000-0000-0000-0000-0000000000a4', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  ('00000000-0000-0000-0000-0000000000a5', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  ('00000000-0000-0000-0000-0000000000b1', 'bbbbbbbb-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000d1', 'dddddddd-0000-0000-0000-000000000001', 'admin');
INSERT INTO public.gym_settings (tenant_id, currency, vat_enabled, vat_rate) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'BHD', true, 10), ('bbbbbbbb-0000-0000-0000-000000000001', 'AED', false, 0),
  ('dddddddd-0000-0000-0000-000000000001', 'BHD', false, 0);
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'active', 'pro', 30, 'USD', 'apple', 'rc_a', now() + interval '20 days'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'active', 'pro', 30, 'USD', 'apple', 'rc_b', now() + interval '20 days');
SELECT set_config('request.jwt.claims', '', true);
INSERT INTO public.trainers (id, tenant_id, first_name, last_name, email, status, metadata) VALUES
  ('d0000000-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000001', 'Bea', 'PT', 'pt@bravo.dev', 'active', '{"is_owner": true}');
INSERT INTO public.plans (id, tenant_id, name, price, duration, status) VALUES
  ('e0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Gold', 30, 30, 'active'),
  ('e0000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'Year', 300, 365, 'active'),
  ('e0000000-0000-0000-0000-000000000009', 'bbbbbbbb-0000-0000-0000-000000000001', 'Ten sessions', 900, 60, 'active');
CREATE FUNCTION test.mid(p_n integer) RETURNS uuid LANGUAGE sql AS $$ SELECT ('11111111-0000-0000-0000-' || lpad(p_n::text, 12, '0'))::uuid $$;
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, phone, membership_type, join_date, status, membership_status, user_id)
SELECT test.mid(n), 'aaaaaaaa-0000-0000-0000-000000000001', 'P' || n, 'X', 'p' || n || '@a.dev', '+97333000' || lpad(n::text, 3, '0'), 'Gold', current_date - 100, 'active', 'active',
       CASE n WHEN 1 THEN '00000000-0000-0000-0000-0000000000c1'::uuid END
FROM generate_series(1, 6) AS n;
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
CREATE TEMP TABLE r_roles AS SELECT 'till' AS k, public.staff_role_save(NULL, 'Cashier', 'employee', ARRAY['pos.use', 'billing.view']) AS r
  UNION ALL SELECT 'people', public.staff_role_save(NULL, 'People', 'employee', ARRAY['members.manage']);
SELECT public.staff_set_role('00000000-0000-0000-0000-0000000000a4', 'employee', (SELECT (r->>'id')::uuid FROM r_roles WHERE k = 'till'));
SELECT public.staff_set_role('00000000-0000-0000-0000-0000000000a5', 'employee', (SELECT (r->>'id')::uuid FROM r_roles WHERE k = 'people'));

-- --------------------------------------------------------------------------
-- Leads: writing one down
-- --------------------------------------------------------------------------
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.put('sara', to_jsonb(public.lead_save(NULL, ' Sara ', 'Ali', '+973 3600 1111', ' Sara@Mail.dev ', 'instagram', 'e0000000-0000-0000-0000-000000000001', 'Wants mornings', current_date + 3)));
SELECT test.put('omar', to_jsonb(public.lead_save(NULL, 'Omar', '', '٣٦٠٠٢٢٢٢', NULL, 'walk_in')));
SELECT test.put('lina', to_jsonb(public.lead_save(NULL, 'Lina', 'K', NULL, 'lina@mail.dev', 'referral', NULL, NULL, current_date - 1)));
SELECT test.ok((SELECT i ->> 'first_name' = 'Sara' AND i ->> 'email' = 'sara@mail.dev' AND i ->> 'plan' = 'Gold' AND i ->> 'stage' = 'new' AND i ->> 'note' = 'Wants mornings'
                FROM jsonb_array_elements(public.lead_list() -> 'items') AS i WHERE i -> 'id' = test.v('sara')), 'a lead is kept as written, tidied');
SELECT test.ok((SELECT string_agg(i ->> 'first_name', ',' ORDER BY n) FROM jsonb_array_elements(public.lead_list() -> 'items') WITH ORDINALITY AS x(i, n)) = 'Lina,Sara,Omar', 'whoever is due first, then the ones with no day');
SELECT test.ok(public.lead_list() -> 'counts' = '{"new": 3, "contacted": 0, "trial": 0, "due": 1}'::jsonb, 'how many are where');
SELECT test.ok((SELECT i ->> 'phone' = '36002222' FROM jsonb_array_elements(public.lead_list() -> 'items') AS i WHERE i -> 'id' = test.v('omar')), 'a phone typed in Arabic digits can be called');
SELECT test.ok(public.leads_waiting() = 2, 'waiting: Lina is due, Omar is new; Sara has a day to come');
SELECT test.expect_hint($q$SELECT public.lead_save(NULL, ' ', '', '+97336003333', NULL, 'phone')$q$, 'lead_name', 'a lead has a name');
SELECT test.expect_hint($q$SELECT public.lead_save(NULL, 'A', '', NULL, NULL, 'phone')$q$, 'lead_contact', 'and some way to reach them');
SELECT test.expect_hint($q$SELECT public.lead_save(NULL, 'A', '', '12', NULL, 'phone')$q$, 'lead_phone', 'a whole phone number');
SELECT test.expect_hint($q$SELECT public.lead_save(NULL, 'A', '', NULL, 'a@b', 'phone')$q$, 'lead_email', 'a whole email address');
SELECT test.expect_hint($q$SELECT public.lead_save(NULL, 'A', '', '+97336003333', NULL, 'phone', NULL, repeat('x', 1001))$q$, 'lead_note', 'a note that fits');
SELECT test.expect_hint($q$SELECT public.lead_save(NULL, 'A', '', '+97336003333', NULL, 'phone', NULL, NULL, current_date + 5000)$q$, 'lead_day', 'a day that is near');
SELECT test.expect_err($q$SELECT public.lead_save(NULL, 'A', '', '+97336003333', NULL, 'marketplace')$q$, '22023', NULL, 'a known source');
SELECT test.expect_err($q$SELECT public.lead_save(NULL, 'A', '', '+97336003333', NULL, 'phone', 'e0000000-0000-0000-0000-000000000009')$q$, 'P0002', NULL, 'a plan of this business');
SELECT test.expect_hint($q$SELECT public.lead_save(NULL, 'Sarah', '', '0097336001111', NULL, 'phone')$q$, 'lead_duplicate', 'the same phone however it is written');
SELECT test.expect_hint($q$SELECT public.lead_save(NULL, 'O', '', '36002222', NULL, 'phone')$q$, 'lead_duplicate', 'Arabic digits are digits');
SELECT test.expect_hint($q$SELECT public.lead_save(NULL, 'L', '', NULL, 'LINA@mail.dev', 'phone')$q$, 'lead_duplicate', 'or the same email');
SELECT public.lead_save((test.v('omar') #>> '{}')::uuid, 'Omar', 'Said', '36002222', NULL, 'whatsapp');
SELECT test.ok((SELECT i ->> 'last_name' = 'Said' AND i ->> 'source' = 'whatsapp' FROM jsonb_array_elements(public.lead_list('open', 'omar s') -> 'items') AS i), 'it can be changed, and found by name');
SELECT test.ok((public.lead_list('open', '3600 11') ->> 'total')::int = 1 AND (public.lead_list('open', 'lina@') ->> 'total')::int = 1 AND (public.lead_list('open', 'zz') ->> 'total')::int = 0, 'or by phone or email');
SELECT test.expect_hint($q$SELECT public.lead_save('99999999-0000-0000-0000-000000000001', 'A', '', '+97336003333', NULL, 'phone')$q$, 'lead_gone', 'one that is not there');

-- Stages
SELECT public.lead_move((test.v('lina') #>> '{}')::uuid, 'contacted', NULL, current_date + 2);
SELECT test.ok((SELECT i ->> 'stage' = 'contacted' AND i ->> 'contacted_at' IS NOT NULL AND (i ->> 'next_on')::date = current_date + 2
                FROM jsonb_array_elements(public.lead_list('open', 'lina') -> 'items') AS i) AND public.leads_waiting() = 1, 'contacted, with the next day to call');
SELECT public.lead_move((test.v('lina') #>> '{}')::uuid, 'lost', 'price');
SELECT test.ok((SELECT i ->> 'stage' = 'lost' AND i ->> 'lost_reason' = 'price' AND i ->> 'next_on' IS NULL AND i ->> 'closed_at' IS NOT NULL
                FROM jsonb_array_elements(public.lead_list('closed') -> 'items') AS i), 'lost, and why');
SELECT test.ok(public.lead_save(NULL, 'Lina', 'K', NULL, 'lina@mail.dev', 'phone') IS NOT NULL, 'someone who was lost can ask again');
SELECT public.lead_move((test.v('lina') #>> '{}')::uuid, 'contacted');
SELECT test.ok((public.lead_list('closed') ->> 'total')::int = 0, 'and a lost one can be opened again');
SELECT test.expect_err($q$SELECT public.lead_move((test.v('lina') #>> '{}')::uuid, 'won')$q$, '22023', NULL, 'joining makes a member, never just a stage');

-- Joining
SELECT test.put('m', to_jsonb(public.lead_convert((test.v('sara') #>> '{}')::uuid)));
RESET ROLE;
SELECT test.ok((SELECT m.first_name = 'Sara' AND m.email = 'sara@mail.dev' AND m.status = 'pending' AND m.membership_status = 'inactive' AND m.membership_type = 'Gold'
                  AND m.user_id IS NULL AND m.metadata ->> 'source' = 'lead' FROM public.members AS m WHERE m.id = (test.v('m') #>> '{}')::uuid), 'a lead that joins is a member waiting for a plan');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok((SELECT i ->> 'stage' = 'won' AND i -> 'member_id' = test.v('m') FROM jsonb_array_elements(public.lead_list('closed') -> 'items') AS i), 'and stays as where they came from');
SELECT test.expect_hint($q$SELECT public.lead_convert((test.v('sara') #>> '{}')::uuid)$q$, 'lead_joined', 'once');
SELECT test.expect_hint($q$SELECT public.lead_move((test.v('sara') #>> '{}')::uuid, 'lost')$q$, 'lead_joined', 'and not lost afterwards');
SELECT test.put('p2', to_jsonb(public.lead_save(NULL, 'P2', '', '33000002', NULL, 'phone')));
SELECT test.ok(public.lead_convert((test.v('p2') #>> '{}')::uuid) = test.mid(2), 'someone already on the member list is that member, not a second one');
SELECT test.put('p3', to_jsonb(public.lead_save(NULL, 'Friend', '', '33000003', NULL, 'referral')));
SELECT test.ok(public.lead_convert((test.v('p3') #>> '{}')::uuid, test.mid(4)) = test.mid(4), 'or the member staff point at');
SELECT test.ok((SELECT s ->> 'asked' = '6' AND s ->> 'joined' = '3' AND (s ->> 'days_to_join')::numeric = 0
                  AND s -> 'sources' @> '[{"source": "phone", "asked": 2, "joined": 1}, {"source": "instagram", "asked": 1, "joined": 1}]'
                FROM public.lead_summary(30) AS s), 'where they come from, and how many join');
SELECT public.lead_delete((test.v('omar') #>> '{}')::uuid);
SELECT test.expect_hint($q$SELECT public.lead_delete((test.v('omar') #>> '{}')::uuid)$q$, 'lead_gone', 'one can be deleted, once');

-- Who may
SELECT test.become('00000000-0000-0000-0000-0000000000a3');
SELECT test.expect_err('SELECT public.lead_list()', '42501', NULL, 'not a gym''s coach');
SELECT test.become('00000000-0000-0000-0000-0000000000a4');
SELECT test.expect_err('SELECT public.leads_waiting()', '42501', NULL, 'not a role without members');
SELECT test.expect_err('SELECT public.promo_code_list()', '42501', NULL, 'codes neither');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok((public.lead_list() ->> 'total')::int = 0, 'a gym without a plan can look at its own (empty) list');
SELECT test.expect_err($q$SELECT public.lead_save(NULL, 'A', '', '+97336003333', NULL, 'phone')$q$, '42501', 'subscription', 'and not add to it');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok((public.lead_list() ->> 'total')::int = 0 AND (public.lead_list('closed') ->> 'total')::int = 0, 'another business sees none of it');
SELECT test.expect_hint($q$SELECT public.lead_move((test.v('lina') #>> '{}')::uuid, 'lost')$q$, 'lead_gone', 'nor changes it');
SELECT test.expect_hint($q$SELECT public.lead_convert((test.v('lina') #>> '{}')::uuid)$q$, 'lead_gone', 'nor takes it');
SELECT test.put('pt', to_jsonb(public.lead_save(NULL, 'Zed', '', '+971501234567', NULL, 'instagram')));
SELECT test.expect_err($q$SELECT public.lead_convert((test.v('pt') #>> '{}')::uuid, test.mid(5))$q$, 'P0002', NULL, 'nor points at another business''s member');
SELECT test.put('ptm', to_jsonb(public.lead_convert((test.v('pt') #>> '{}')::uuid)));
RESET ROLE;
SELECT test.ok((SELECT m.trainer_id = 'd0000000-0000-0000-0000-000000000002' AND m.email = '' FROM public.members AS m WHERE m.id = (test.v('ptm') #>> '{}')::uuid), 'a trainer''s new client is their own');
SELECT set_config('request.jwt.claims', '{"sub": "00000000-0000-0000-0000-0000000000a1", "role": "authenticated", "aal": "aal1", "client_id": "chatgpt"}', true);
SET LOCAL ROLE authenticated;
SELECT test.expect_err('SELECT public.lead_list()', '42501', NULL, 'an AI app''s token does not open the leads');
SELECT test.expect_err('SELECT public.promo_code_list()', '42501', NULL, 'nor the codes');

-- --------------------------------------------------------------------------
-- Promo codes: setting one up
-- --------------------------------------------------------------------------
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.put('summer', to_jsonb(public.promo_code_save(NULL, 'summer-20', 'percent', 20, '{}', NULL, NULL, 2)));
SELECT test.put('five', to_jsonb(public.promo_code_save(NULL, 'FIVE', 'amount', 5, ARRAY['e0000000-0000-0000-0000-000000000001']::uuid[], NULL, NULL, NULL, true)));
SELECT test.put('all', to_jsonb(public.promo_code_save(NULL, 'FREE', 'percent', 100, '{}', NULL, NULL, NULL, false, false)));
SELECT test.ok((SELECT c ->> 'code' = 'SUMMER20' AND c ->> 'state' = 'on' AND (c ->> 'uses')::int = 0 AND c ->> 'in_app' = 'true'
                FROM jsonb_array_elements(public.promo_code_list()) AS c WHERE c -> 'id' = test.v('summer')), 'a code is letters and digits, however it was typed');
SELECT test.expect_hint($q$SELECT public.promo_code_save(NULL, 'Summer 20', 'percent', 10)$q$, 'promo_taken', 'one of each');
SELECT test.expect_hint($q$SELECT public.promo_code_save(NULL, 'A!', 'percent', 10)$q$, 'promo_code', 'three characters or more, no signs');
SELECT test.expect_hint($q$SELECT public.promo_code_save(NULL, 'BIG', 'percent', 101)$q$, 'promo_value', 'no more than everything');
SELECT test.expect_hint($q$SELECT public.promo_code_save(NULL, 'BIG', 'amount', 0)$q$, 'promo_value', 'and something');
SELECT test.expect_hint($q$SELECT public.promo_code_save(NULL, 'BIG', 'amount', 5, '{}', current_date, current_date - 1)$q$, 'promo_dates', 'it starts before it ends');
SELECT test.expect_hint($q$SELECT public.promo_code_save(NULL, 'BIG', 'amount', 5, '{}', NULL, NULL, 0)$q$, 'promo_uses', 'one use at least');
SELECT test.expect_err($q$SELECT public.promo_code_save(NULL, 'BIG', 'amount', 5, ARRAY['e0000000-0000-0000-0000-000000000009']::uuid[])$q$, 'P0002', NULL, 'only for its own plans');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_err($q$SELECT public.promo_code_save(NULL, 'MINE', 'percent', 90)$q$, '42501', 'admin', 'the front desk uses codes and does not make them');
SELECT test.expect_err($q$SELECT public.promo_code_delete((test.v('summer') #>> '{}')::uuid)$q$, '42501', 'admin', 'nor deletes them');

-- What it comes to
SELECT test.ok(public.promo_code_quote('summer 20', 'e0000000-0000-0000-0000-000000000001', test.mid(2)) @> '{"code": "SUMMER20", "price": 30, "final": 24, "off": 6}', 'a fifth off');
SELECT test.ok(public.promo_code_quote('five', 'e0000000-0000-0000-0000-000000000001') @> '{"final": 25, "off": 5}' AND public.promo_code_quote('FIVE', 'e0000000-0000-0000-0000-000000000001', NULL, 3) @> '{"final": 0, "off": 3}', 'five off, and never below nothing');
SELECT test.expect_hint($q$SELECT public.promo_code_quote('NOPE', 'e0000000-0000-0000-0000-000000000001')$q$, 'promo_unknown', 'a code nobody made');
SELECT test.expect_hint($q$SELECT public.promo_code_quote('FIVE', 'e0000000-0000-0000-0000-000000000002')$q$, 'promo_plan', 'a plan it is not for');

-- Selling with it
SELECT test.put('sale', public.assign_member_plan(test.mid(2), 'e0000000-0000-0000-0000-000000000001', false, NULL, NULL, true, 'cash', 'summer20'));
RESET ROLE;
SELECT test.ok((SELECT i.total = 26.4 AND i.amount = 24 AND i.vat_total = 2.4 AND i.metadata ->> 'promo_code' = 'SUMMER20' AND (i.metadata ->> 'promo_off')::numeric = 6
                  AND i.line_items -> 0 ->> 'description' LIKE '%code SUMMER20' FROM public.invoices AS i WHERE i.id = (test.v('sale') ->> 'invoice_id')::uuid), 'the invoice is for what is left, tax and all, and says why');
SELECT test.ok(test.v('sale') @> '{"price": 24, "promo_code": "SUMMER20"}' AND (SELECT (m.metadata ->> 'membership_price')::numeric = 24 FROM public.members AS m WHERE m.id = test.mid(2)), 'and so is the member''s price');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_hint($q$SELECT public.assign_member_plan(test.mid(2), 'e0000000-0000-0000-0000-000000000001', true, NULL, NULL, true, 'cash', 'SUMMER20')$q$, 'promo_used', 'once each');
SELECT test.expect_hint($q$SELECT public.assign_member_plan(test.mid(2), 'e0000000-0000-0000-0000-000000000001', true, NULL, NULL, true, 'cash', 'FIVE')$q$, 'promo_new_only', 'not for someone who has paid before');
SELECT public.assign_member_plan(test.mid(3), 'e0000000-0000-0000-0000-000000000001', false, NULL, 28, true, 'cash', 'SUMMER20');
SELECT test.expect_hint($q$SELECT public.assign_member_plan(test.mid(4), 'e0000000-0000-0000-0000-000000000001', false, NULL, NULL, true, 'cash', 'SUMMER20')$q$, 'promo_used_up', 'twice in all');
SELECT test.ok((SELECT (c ->> 'uses')::int = 2 AND (c ->> 'given')::numeric = 11.6 AND (c ->> 'sold')::numeric = 26.4 + 24.64 AND c ->> 'state' = 'used_up'
                FROM jsonb_array_elements(public.promo_code_list()) AS c WHERE c -> 'id' = test.v('summer')), 'what it brought in and what it cost');
SELECT test.ok((SELECT string_agg(p ->> 'name', ',' ORDER BY p ->> 'name') = 'P2 X,P3 X' FROM jsonb_array_elements(public.promo_code_people((test.v('summer') #>> '{}')::uuid)) AS p), 'and who used it');
UPDATE public.invoices SET status = 'cancelled' WHERE id = (test.v('sale') ->> 'invoice_id')::uuid;
SELECT test.ok((SELECT (c ->> 'uses')::int = 1 AND c ->> 'state' = 'on' FROM jsonb_array_elements(public.promo_code_list()) AS c WHERE c -> 'id' = test.v('summer')), 'a cancelled sale gives it back');
SELECT test.ok(public.assign_member_plan(test.mid(4), 'e0000000-0000-0000-0000-000000000001', false, NULL, NULL, true, 'cash', 'FREE') @> '{"price": 0, "invoice_id": null}', 'nothing left to pay: no invoice');
SELECT test.expect_hint($q$SELECT public.promo_code_quote('FREE', 'e0000000-0000-0000-0000-000000000001', test.mid(4))$q$, 'promo_used', 'and it still counts');
SELECT test.ok(public.assign_member_plan(test.mid(5), 'e0000000-0000-0000-0000-000000000001', false, NULL, NULL, true, 'cash', ' ') @> '{"price": 30, "promo_code": null}', 'no code, no discount');
SELECT test.become('00000000-0000-0000-0000-0000000000a5');
SELECT test.expect_err($q$SELECT public.assign_member_plan(test.mid(6), 'e0000000-0000-0000-0000-000000000001', false, NULL, NULL, true, 'cash', 'FREE')$q$, '42501', 'billing', 'a code is no way round recording a payment');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.expect_hint($q$SELECT public.promo_code_delete((test.v('summer') #>> '{}')::uuid)$q$, 'promo_has_uses', 'one that was used is turned off, not deleted');
SELECT public.promo_code_save((test.v('all') #>> '{}')::uuid, 'FREE', 'percent', 100, '{}', NULL, NULL, NULL, false, false, false);
SELECT test.expect_hint($q$SELECT public.promo_code_quote('FREE', 'e0000000-0000-0000-0000-000000000001')$q$, 'promo_unknown', 'turned off, it is refused');
SELECT public.promo_code_save((test.v('five') #>> '{}')::uuid, 'FIVE', 'amount', 5, '{}', current_date + 5, NULL);
SELECT test.expect_hint($q$SELECT public.promo_code_quote('FIVE', 'e0000000-0000-0000-0000-000000000001')$q$, 'promo_early', 'not yet');
SELECT public.promo_code_save((test.v('five') #>> '{}')::uuid, 'FIVE', 'amount', 5, '{}', NULL, current_date - 5);
SELECT test.expect_hint($q$SELECT public.promo_code_quote('FIVE', 'e0000000-0000-0000-0000-000000000001')$q$, 'promo_ended', 'not any more');
SELECT public.promo_code_save((test.v('five') #>> '{}')::uuid, 'FIVE', 'amount', 5);
SELECT test.expect_hint($q$SELECT public.promo_code_save('99999999-0000-0000-0000-000000000001', 'GONE', 'percent', 5)$q$, 'promo_gone', 'one that is not there');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok(public.promo_code_list() = '[]' AND public.promo_code_people((test.v('summer') #>> '{}')::uuid) = '[]', 'another business sees no codes');
SELECT test.expect_hint($q$SELECT public.promo_code_quote('FIVE', 'e0000000-0000-0000-0000-000000000009')$q$, 'promo_unknown', 'nor uses them');
SELECT test.expect_hint($q$SELECT public.promo_code_delete((test.v('five') #>> '{}')::uuid)$q$, 'promo_gone', 'nor deletes them');
SELECT test.ok(public.promo_code_save(NULL, 'FIVE', 'percent', 5) IS NOT NULL, 'and may have one with the same name');

-- --------------------------------------------------------------------------
-- Customers
-- --------------------------------------------------------------------------
RESET ROLE;
INSERT INTO public.marketplace_profiles (tenant_id, published, headline, city, country_code) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', true, 'Alpha', 'Manama', 'BH');
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok(public.portal_promo_quote('aaaaaaaa-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 'five') = '{"code": "FIVE", "price": 30, "final": 25, "off": 5, "currency": "BHD"}'::jsonb, 'a customer sees what a plan comes to with a code');
SELECT test.ok(public.portal_promo_quote('aaaaaaaa-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 'free') = '{"problem": "promo_unknown"}'::jsonb, 'a code that is for staff is no code to them');
SELECT test.ok(public.portal_promo_quote('aaaaaaaa-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000009', 'five') = '{"problem": "promo_plan_first"}'::jsonb, 'a plan of that business comes first');
SELECT test.ok(public.portal_promo_quote('dddddddd-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 'five') = '{"problem": "promo_unknown"}'::jsonb, 'nothing about a business that is not listed');
SELECT test.ok((SELECT count(*) = 16 FROM generate_series(1, 16) AS n WHERE public.portal_promo_quote('aaaaaaaa-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 'x' || n) ->> 'problem' = 'promo_unknown')
  AND public.portal_promo_quote('aaaaaaaa-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 'five') = '{"problem": "promo_slow_down"}'::jsonb, 'and nobody can try codes all day');
SELECT test.put('join', to_jsonb(public.marketplace_request_join('aaaaaaaa-0000-0000-0000-000000000001', 'Cy', 'Two', NULL, 'e0000000-0000-0000-0000-000000000001', NULL, 'fi ve')));
SELECT test.expect_err('SELECT public.promo_code_list()', '42501', NULL, 'a customer sees no list of codes');
SELECT test.expect_err('SELECT public.lead_list()', '42501', NULL, 'and no leads');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_request_change(test.mid(1), 'renew', NULL, 'e0000000-0000-0000-0000-000000000001', 'NOSUCHCODE');
SELECT public.portal_request_change(test.mid(1), 'cancel', NULL, NULL, 'FIVE');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok((SELECT j.promo_code = 'FIVE' FROM public.join_requests AS j WHERE j.id = (test.v('join') #>> '{}')::uuid)
  AND (SELECT string_agg(COALESCE(r.promo_code, '-'), ',' ORDER BY r.kind) = '-,NOSUCHCODE' FROM public.membership_requests AS r), 'staff see the code they typed, right or wrong, with a request to join or renew');
SELECT test.ok((public.lead_list() ->> 'app_requests')::int = 1, 'and that someone asked in the app');
SELECT test.put('cm', to_jsonb(public.join_request_accept((test.v('join') #>> '{}')::uuid)));
SELECT test.ok(public.promo_code_waiting((test.v('cm') #>> '{}')::uuid) = '{"code": "FIVE", "plan_id": "e0000000-0000-0000-0000-000000000001"}'::jsonb, 'it is there when the plan is sold');
SELECT test.ok(public.promo_code_waiting(test.mid(1)) IS NULL, 'one that does not work is not');
SELECT public.assign_member_plan((test.v('cm') #>> '{}')::uuid, 'e0000000-0000-0000-0000-000000000001', false, NULL, NULL, true, 'card', 'FIVE');
SELECT test.ok(public.promo_code_waiting((test.v('cm') #>> '{}')::uuid) IS NULL, 'nor one that was used');
SELECT test.ok(public.lead_summary(30) -> 'sources' @> '[{"source": "app", "asked": 1, "joined": 1}]', 'people who asked in the app count as where members come from');
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok((SELECT b #>> '{promo_codes,0,code}' = 'FIVE' AND (b #>> '{promo_codes,0,amount_off}')::numeric = 5 FROM jsonb_array_elements(public.portal_export() #> '{businesses,memberships}') AS b)
  AND public.portal_export() #>> '{businesses,join_requests,0,promo_code}' = 'FIVE', 'both are in the customer''s own copy');
RESET ROLE;
UPDATE public.leads SET member_id = test.mid(1), note = 'Private note' WHERE id = (test.v('lina') #>> '{}')::uuid;
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((SELECT b #>> '{enquiry,heard_from}' = 'referral' AND b #>> '{enquiry,email}' = 'lina@mail.dev' FROM jsonb_array_elements(public.portal_export() #> '{businesses,memberships}') AS b)
  AND public.portal_export()::text NOT LIKE '%Private note%', 'so is how they first asked, without the business''s note');

-- --------------------------------------------------------------------------
-- Closed tables, and what goes with whom
-- --------------------------------------------------------------------------
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.expect_err('SELECT * FROM public.leads', '42501', NULL, 'leads: only through the functions');
SELECT test.expect_err('SELECT * FROM public.promo_codes', '42501', NULL, 'so are codes');
SELECT test.expect_err('INSERT INTO public.promo_code_uses (tenant_id, promo_code_id, amount_off) SELECT NULL, NULL, 0', '42501', NULL, 'and their uses');
SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.portal_promo_quote('aaaaaaaa-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 'five')$q$, '42501', NULL, 'nobody asks without signing in');
RESET ROLE;
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') AND (p.proname LIKE 'lead%' OR p.proname LIKE 'promo\_%' OR p.proname LIKE 'portal\_promo%')
      OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
         AND p.proname IN ('lead_staff_tenant', 'phone_key', 'promo_code_key', 'promo_code_problem', 'promo_code_price', 'promo_admin_tenant', 'promo_code_give_back'))), 'the helpers are not for the browser');
DELETE FROM public.members WHERE id = test.mid(3);
SELECT test.ok((SELECT count(*) = 0 FROM public.promo_code_uses AS u WHERE u.member_id = test.mid(3)) , 'a deleted member''s name goes');
DELETE FROM public.tenants WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.leads AS l WHERE l.tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001')
  AND NOT EXISTS (SELECT 1 FROM public.promo_codes AS c WHERE c.tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'it all goes with the gym');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
