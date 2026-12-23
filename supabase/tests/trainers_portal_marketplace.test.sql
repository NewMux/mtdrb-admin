-- Tests for 20261211090000_trainers_portal_marketplace.sql: personal-trainer
-- workspaces, the customer portal (app invites, bookings, membership requests)
-- and the marketplace (listing, search, join requests).
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/trainers_portal_marketplace.test.sql
-- Everything runs in one transaction that is rolled back.

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO PUBLIC;
CREATE TABLE test.counter (n integer NOT NULL);
INSERT INTO test.counter VALUES (0);
GRANT ALL ON test.counter TO PUBLIC;
CREATE TABLE test.vars (k text PRIMARY KEY, v text);
GRANT ALL ON test.vars TO PUBLIC;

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

-- Billing rows are written by the service role only (paddle-webhook / console).
CREATE FUNCTION test.as_service() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
END;
$$;

CREATE FUNCTION test.set(p_k text, p_v text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO test.vars VALUES (p_k, p_v) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v
$$;
CREATE FUNCTION test.get(p_k text) RETURNS text LANGUAGE sql AS $$ SELECT v FROM test.vars WHERE k = p_k $$;

-- --------------------------------------------------------------------------
-- Fixtures
--   Alpha Gym  - entitled gym: admin ga, employee ge, trainer-role staff gt,
--                restricted custom-role employee gr (no members.manage)
--   Bravo Gym  - a gym with no subscription (not entitled): admin gb
--   customers  - c1, c2, c3 (no staff membership anywhere)
--   pt         - a personal trainer who creates their own workspace
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000a2', 'employee@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000a3', 'coach@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000a4', 'desk@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000b1', 'admin@bravo.dev'),
  ('00000000-0000-0000-0000-0000000000c1', 'Customer.One@mail.dev'),
  ('00000000-0000-0000-0000-0000000000c2', 'customer.two@mail.dev'),
  ('00000000-0000-0000-0000-0000000000c3', 'customer.three@mail.dev'),
  ('00000000-0000-0000-0000-0000000000d1', 'sam@coach.dev');

INSERT INTO public.tenants (id, name) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Gym'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'Bravo Gym');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000a2', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  ('00000000-0000-0000-0000-0000000000a3', 'aaaaaaaa-0000-0000-0000-000000000001', 'trainer'),
  ('00000000-0000-0000-0000-0000000000a4', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  ('00000000-0000-0000-0000-0000000000b1', 'aaaaaaaa-0000-0000-0000-000000000002', 'admin');
INSERT INTO public.gym_settings (tenant_id, currency, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'BHD', '{"general":{"timezone":"Asia/Bahrain","country":"BH"}}'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'USD', '{"general":{"timezone":"UTC"}}');
SELECT test.as_service();
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'active', 'pro', 89, 'USD', 'paddle', 'sub_alpha', now() + interval '20 days');

-- A "Front desk" role without members.manage.
INSERT INTO public.tenant_roles (id, tenant_id, name, base_role, permissions) VALUES
  ('e0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Front desk', 'employee', ARRAY['attendance.manage']);
UPDATE public.memberships SET custom_role_id = 'e0000000-0000-0000-0000-000000000001'
WHERE user_id = '00000000-0000-0000-0000-0000000000a4';

INSERT INTO public.plans (id, tenant_id, name, price, duration, status) VALUES
  ('b0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Monthly', 25, 30, 'active'),
  ('b0000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'Retired', 10, 30, 'inactive'),
  ('b0000000-0000-0000-0000-000000000009', 'aaaaaaaa-0000-0000-0000-000000000002', 'Bravo plan', 10, 30, 'active');

INSERT INTO public.trainers (id, tenant_id, first_name, last_name, email, status) VALUES
  ('f0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Rana', 'Coach', 'rana@alpha.dev', 'active');

INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, expiry_date) VALUES
  ('11111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Cee',    'One',  'customer.one@mail.dev', 'Monthly', current_date, 'active',   'active',  current_date + 20),
  ('11111111-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'Lapsed', 'Two',  'lapsed@mail.dev',       'Monthly', current_date, 'inactive', 'expired', current_date - 30),
  ('11111111-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'Other',  'Three','other@mail.dev',        'Monthly', current_date, 'active',   'active',  NULL),
  ('22222222-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000002', 'Bravo',  'Member','b@mail.dev',           'Standard', current_date, 'active',  'active',  NULL);

INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity, status) VALUES
  ('c1a55000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'HIIT',      'f0000000-0000-0000-0000-000000000001', now() + interval '1 day',  now() + interval '1 day 1 hour', 2, 'scheduled'),
  ('c1a55000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'Past yoga', 'f0000000-0000-0000-0000-000000000001', now() - interval '2 hours', now() - interval '1 hour', 10, 'scheduled'),
  ('c1a55000-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'PT 1:1',    'f0000000-0000-0000-0000-000000000001', now() + interval '2 days', now() + interval '2 days 1 hour', 1, 'scheduled'),
  ('c1a55000-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001', 'Cancelled', 'f0000000-0000-0000-0000-000000000001', now() + interval '3 days', now() + interval '3 days 1 hour', 5, 'cancelled');
-- Somebody else already has the 1:1 slot.
INSERT INTO public.class_bookings (tenant_id, class_id, member_id, status) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'c1a55000-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000003', 'booked');

INSERT INTO public.invoices (tenant_id, member_id, status, due_date, amount, total, paid_amount, currency) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'pending', current_date + 5, 25, 26.25, 0, 'BHD'),
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'draft',   current_date + 5, 99, 99, 0, 'BHD');

-- ==========================================================================
-- 1. Personal-trainer workspaces
-- ==========================================================================
SELECT test.ok((SELECT kind FROM public.tenants WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 'gym', 'existing tenants are gyms');

SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.create_trainer_workspace('Sam Lee')$q$, '42501', NULL, 'anon cannot create a workspace');

SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.expect_err($q$SELECT public.create_trainer_workspace('   ')$q$, '22023', 'valid name', 'a name is required');
SELECT test.expect_err($q$SELECT public.create_trainer_workspace('Sam Lee', '{}', 'Bahrain')$q$, '22023', 'two-letter', 'country must be ISO-2');
SELECT test.expect_err($q$SELECT public.create_trainer_workspace('Sam Lee', '{}', 'BH', 'dollars')$q$, '22023', 'three-letter', 'currency must be ISO-4217');
SELECT test.expect_err($q$SELECT public.create_trainer_workspace('Sam Lee', '{}', 'BH', 'BHD', 'Mars/Olympus')$q$, '22023', 'time zone', 'time zone must exist');
SELECT test.set('pt_tenant', public.create_trainer_workspace('Sam Lee', ARRAY['Strength', ' strength ', '', 'Mobility'], 'bh', 'bhd', 'Asia/Bahrain')::text);
SELECT test.ok(public.get_user_tenant_id()::text = test.get('pt_tenant'), 'the trainer now works in their own workspace');
SELECT test.ok(public.has_tenant_role(test.get('pt_tenant')::uuid, 'admin'), 'and is its admin');
SELECT test.expect_err($q$SELECT public.create_trainer_workspace('Second')$q$, '23505', 'already belongs', 'one workspace per login');
RESET ROLE;
SELECT test.ok((SELECT kind = 'trainer' AND has_classes AND has_plans FROM public.tenants WHERE id = test.get('pt_tenant')::uuid), 'the workspace is a trainer tenant');
SELECT test.ok((SELECT currency = 'BHD' AND NOT vat_enabled AND metadata->'general'->>'country' = 'BH' AND metadata->'general'->>'timezone' = 'Asia/Bahrain'
                FROM public.gym_settings WHERE tenant_id = test.get('pt_tenant')::uuid), 'settings carry currency, country and time zone');
SELECT test.ok((SELECT count(*) = 1 AND bool_and(first_name = 'Sam' AND last_name = 'Lee' AND email = 'sam@coach.dev' AND metadata->>'is_owner' = 'true')
                FROM public.trainers WHERE tenant_id = test.get('pt_tenant')::uuid), 'the trainer has a trainers row of their own');
SELECT test.ok((SELECT cardinality(specialties) = 3 FROM public.trainers WHERE tenant_id = test.get('pt_tenant')::uuid), 'specialties are trimmed and blanks dropped');
SELECT test.ok(NOT public.is_tenant_entitled(test.get('pt_tenant')::uuid), 'a new trainer workspace needs a subscription, like a new gym');

SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.expect_err($q$SELECT public.create_trainer_workspace('Moonlighting')$q$, '23505', 'already belongs', 'gym staff cannot open a second organization');
SELECT test.expect_err($q$UPDATE public.tenants SET kind = 'trainer' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, '42501', 'cannot be changed', 'an admin cannot change the kind of their tenant');
UPDATE public.tenants SET name = 'Alpha Gym' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.ok(true, 'other tenant updates still work');

-- The trainer's subscription starts (as the Paddle webhook / owner console would).
SELECT test.as_service();
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end)
VALUES (test.get('pt_tenant')::uuid, 'active', 'starter', 15, 'USD', 'manual', NULL, now() + interval '30 days');

-- ==========================================================================
-- 2. Linking a member to an account is server-side only
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.expect_err($q$UPDATE public.members SET user_id = '00000000-0000-0000-0000-0000000000c3' WHERE id = '11111111-0000-0000-0000-000000000003'$q$, '42501', 'app invite', 'staff cannot point a member at an account');
SELECT test.expect_err($q$INSERT INTO public.members (tenant_id, first_name, last_name, email, membership_type, join_date, user_id) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'X', 'Y', 'x@y.dev', 'Monthly', current_date, '00000000-0000-0000-0000-0000000000c3')$q$, '42501', 'app invite', 'nor create a member linked to one');

-- ==========================================================================
-- 3. App invites
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000a3');
SELECT test.expect_err($q$SELECT public.member_app_invite_create('11111111-0000-0000-0000-000000000001')$q$, '42501', 'manage members', 'trainer-role staff cannot invite');
SELECT test.become('00000000-0000-0000-0000-0000000000a4');
SELECT test.expect_err($q$SELECT public.member_app_invite_create('11111111-0000-0000-0000-000000000001')$q$, '42501', 'manage members', 'a custom role without members.manage cannot invite');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.expect_err($q$SELECT public.member_app_invite_create('22222222-0000-0000-0000-000000000001')$q$, '42501', 'subscription', 'a gym without a subscription cannot invite');
SELECT test.expect_err($q$SELECT public.member_app_invite_create('11111111-0000-0000-0000-000000000001')$q$, '42501', NULL, 'another gym cannot invite Alpha''s member');

SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.set('code_old', public.member_app_invite_create('11111111-0000-0000-0000-000000000001') ->> 'code');
SELECT test.set('code1', public.member_app_invite_create('11111111-0000-0000-0000-000000000001') ->> 'code');
SELECT test.ok(test.get('code1') ~ '^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$', 'codes look like ABCD-EFGH without ambiguous characters');
SELECT test.set('code3', public.member_app_invite_create('11111111-0000-0000-0000-000000000003') ->> 'code');
SELECT test.expect_err($q$SELECT * FROM public.member_app_invites$q$, '42501', NULL, 'invites are not readable by staff directly');
RESET ROLE;
SELECT test.ok((SELECT count(*) FROM public.member_app_invites WHERE member_id = '11111111-0000-0000-0000-000000000001') = 1, 'a new code replaces the old one');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.member_app_invites WHERE code_hash = test.get('code1')), 'only a hash is stored');

SELECT test.become_anon();
SELECT test.expect_err(format('SELECT public.portal_claim_invite(%L)', test.get('code1')), '42501', NULL, 'anon cannot claim');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err(format('SELECT public.portal_claim_invite(%L)', test.get('code_old')), 'P0002', 'not valid', 'a replaced code no longer works');
SELECT test.expect_err($q$SELECT public.portal_claim_invite('ZZZZ-ZZZZ')$q$, 'P0002', 'not valid', 'an unknown code');
SELECT test.ok((public.portal_claim_invite(lower(replace(test.get('code1'), '-', ' '))) ->> 'tenant_name') = 'Alpha Gym', 'a code typed in lower case with spaces still works');
SELECT test.expect_err(format('SELECT public.portal_claim_invite(%L)', test.get('code1')), 'P0002', 'not valid', 'a code works once');
SELECT test.expect_err(format('SELECT public.portal_claim_invite(%L)', test.get('code3')), '23505', 'another membership here', 'one account, one member per gym');
RESET ROLE;
SELECT test.ok((SELECT user_id = '00000000-0000-0000-0000-0000000000c1' FROM public.members WHERE id = '11111111-0000-0000-0000-000000000001'), 'the member is linked to the customer');

SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_err($q$SELECT public.member_app_invite_create('11111111-0000-0000-0000-000000000001')$q$, '23505', 'already connected', 'a connected member needs no invite');

-- An expired code.
SELECT test.set('code_lapsed', public.member_app_invite_create('11111111-0000-0000-0000-000000000002') ->> 'code');
RESET ROLE;
UPDATE public.member_app_invites SET expires_at = now() - interval '1 minute' WHERE member_id = '11111111-0000-0000-0000-000000000002';
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err(format('SELECT public.portal_claim_invite(%L)', test.get('code_lapsed')), 'P0002', 'expired', 'an expired code is refused');

-- ==========================================================================
-- 4. Portal: what a customer can see and do
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((SELECT count(*) FROM public.members) = 0, 'a customer has no direct access to member rows');
SELECT test.ok((SELECT count(*) FROM public.classes) = 0, 'nor to classes');
SELECT test.ok((SELECT count(*) FROM public.invoices) = 0, 'nor to invoices');
CREATE TEMP TABLE ov1 AS SELECT public.portal_overview() AS o;
SELECT test.ok((SELECT jsonb_array_length(o->'memberships') = 1 FROM ov1), 'the overview shows the one linked membership');
SELECT test.ok((SELECT o->'memberships'->0->>'tenant_name' = 'Alpha Gym' AND o->'memberships'->0->>'tenant_kind' = 'gym'
                       AND o->'memberships'->0->>'currency' = 'BHD' AND (o->'memberships'->0->>'can_book')::boolean
                       AND (o->'memberships'->0->>'tenant_active')::boolean FROM ov1), 'with gym name, kind, currency and booking state');
SELECT test.ok((SELECT (o->'memberships'->0->>'amount_due')::numeric = 26.25 FROM ov1), 'the amount due counts open invoices');
RESET ROLE;
CREATE TEMP TABLE kept AS SELECT id, plan_id, membership_type FROM public.members WHERE user_id = '00000000-0000-0000-0000-0000000000c1';
UPDATE public.members SET plan_id = NULL, membership_type = 'Standard' WHERE id IN (SELECT id FROM kept);
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((SELECT o->'memberships'->0->>'plan_name' = 'Monthly' FROM ov1) AND public.portal_overview()->'memberships'->0->>'plan_name' IS NULL, 'the plan is named, and somebody on none is not shown a placeholder');
RESET ROLE;
UPDATE public.members AS m SET plan_id = k.plan_id, membership_type = k.membership_type FROM kept AS k WHERE k.id = m.id;
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((SELECT jsonb_array_length(o->'memberships'->0->'plans') = 1 FROM ov1), 'only active plans are offered');
SELECT test.ok((SELECT jsonb_array_length(o->'invoices') = 1 FROM ov1), 'drafts are not shown to the customer');

SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok((SELECT jsonb_array_length(public.portal_overview()->'memberships')) = 0, 'another customer sees nothing');
SELECT test.expect_err($q$SELECT * FROM public.portal_classes('11111111-0000-0000-0000-000000000001')$q$, 'P0002', 'Membership not found', 'nor someone else''s classes');
SELECT test.expect_err($q$SELECT public.portal_book_class('11111111-0000-0000-0000-000000000001', 'c1a55000-0000-0000-0000-000000000001')$q$, 'P0002', 'Membership not found', 'nor book as someone else');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
CREATE TEMP TABLE cl1 AS SELECT * FROM public.portal_classes('11111111-0000-0000-0000-000000000001');
SELECT test.ok((SELECT array_agg(name ORDER BY start_time) FROM cl1) = ARRAY['HIIT'], 'only future, scheduled classes that are open to the customer are listed');
SELECT test.ok((SELECT spots_left = 2 AND booking_id IS NULL AND trainer_name = 'Rana Coach' FROM cl1), 'with spots left and the trainer');

SELECT test.set('booking1', public.portal_book_class('11111111-0000-0000-0000-000000000001', 'c1a55000-0000-0000-0000-000000000001')::text);
SELECT test.ok(public.portal_book_class('11111111-0000-0000-0000-000000000001', 'c1a55000-0000-0000-0000-000000000001')::text = test.get('booking1'), 'booking twice returns the same booking');
SELECT test.expect_err($q$SELECT public.portal_book_class('11111111-0000-0000-0000-000000000001', 'c1a55000-0000-0000-0000-000000000002')$q$, '55000', 'no longer be booked', 'a class that started cannot be booked');
SELECT test.expect_err($q$SELECT public.portal_book_class('11111111-0000-0000-0000-000000000001', 'c1a55000-0000-0000-0000-000000000004')$q$, '55000', 'no longer be booked', 'a cancelled class cannot be booked');
SELECT test.expect_err($q$SELECT public.portal_book_class('11111111-0000-0000-0000-000000000001', 'c1a55000-0000-0000-0000-000000000003')$q$, '55000', 'full', 'a taken 1:1 slot is full');
SELECT test.ok((SELECT jsonb_array_length(public.portal_overview()->'upcoming')) = 1, 'the booking shows as upcoming');
RESET ROLE;
SELECT test.ok((SELECT current_bookings = 1 FROM public.classes WHERE id = 'c1a55000-0000-0000-0000-000000000001'), 'the class count is kept up to date');
SELECT test.ok((SELECT metadata->>'source' = 'customer_app' FROM public.class_bookings WHERE id = test.get('booking1')::uuid), 'the booking says it came from the app');

-- Fill the class: the next person is refused.
INSERT INTO public.class_bookings (tenant_id, class_id, member_id, status) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'c1a55000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000003', 'booked');
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err(format('SELECT public.portal_cancel_booking(%L)', test.get('booking1')), 'P0002', 'Booking not found', 'another customer cannot cancel the booking');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_cancel_booking(test.get('booking1')::uuid);
SELECT test.ok((SELECT spots_left = 1 AND booking_status = 'cancelled' FROM public.portal_classes('11111111-0000-0000-0000-000000000001') WHERE class_id = 'c1a55000-0000-0000-0000-000000000001'), 'cancelling frees the spot');
SELECT test.expect_err(format('SELECT public.portal_cancel_booking(%L)', test.get('booking1')), '55000', 'no longer be cancelled', 'a cancelled booking cannot be cancelled again');
SELECT test.ok(public.portal_book_class('11111111-0000-0000-0000-000000000001', 'c1a55000-0000-0000-0000-000000000001')::text = test.get('booking1'), 'booking again reuses the cancelled booking');
RESET ROLE;
SELECT test.ok((SELECT current_bookings = 2 FROM public.classes WHERE id = 'c1a55000-0000-0000-0000-000000000001'), 'and is counted again');

-- A lapsed member cannot book; nor can anyone when the gym's subscription lapses.
INSERT INTO public.member_app_invites (tenant_id, member_id, code_hash, expires_at)
VALUES ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000002', public.app_invite_code_hash('LAPS-ED22'), now() + interval '1 day');
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT public.portal_claim_invite('LAPS-ED22');
SELECT test.ok(NOT (public.portal_overview()->'memberships'->0->>'can_book')::boolean, 'a lapsed membership is shown as unable to book');
SELECT test.expect_err($q$SELECT public.portal_book_class('11111111-0000-0000-0000-000000000002', 'c1a55000-0000-0000-0000-000000000001')$q$, '55000', 'not active', 'a lapsed member cannot book');

SELECT test.as_service();
UPDATE public.platform_subscriptions SET status = 'expired' WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err($q$SELECT public.portal_book_class('11111111-0000-0000-0000-000000000001', 'c1a55000-0000-0000-0000-000000000001')$q$, '55000', 'not available', 'no online booking at a gym whose subscription lapsed');
SELECT test.as_service();
UPDATE public.platform_subscriptions SET status = 'active' WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';

-- ==========================================================================
-- 5. Membership requests (renew / freeze / cancel)
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err($q$SELECT public.portal_request_change('11111111-0000-0000-0000-000000000001', 'upgrade')$q$, '22023', 'Unknown request type', 'unknown request kinds are refused');
SELECT test.expect_err($q$SELECT public.portal_request_change('11111111-0000-0000-0000-000000000001', 'renew', NULL, 'b0000000-0000-0000-0000-000000000002')$q$, 'P0002', 'Plan not found', 'an inactive plan cannot be requested');
SELECT test.expect_err($q$SELECT public.portal_request_change('11111111-0000-0000-0000-000000000001', 'renew', NULL, 'b0000000-0000-0000-0000-000000000009')$q$, 'P0002', 'Plan not found', 'nor another gym''s plan');
SELECT test.expect_err($q$SELECT public.portal_request_change('11111111-0000-0000-0000-000000000001', 'freeze', NULL, 'b0000000-0000-0000-0000-000000000001')$q$, 'P0002', 'Plan not found', 'a plan only goes with a renewal');
SELECT test.set('req_renew', public.portal_request_change('11111111-0000-0000-0000-000000000001', 'renew', 'Same again please', 'b0000000-0000-0000-0000-000000000001')::text);
SELECT test.set('req_freeze', public.portal_request_change('11111111-0000-0000-0000-000000000001', 'freeze', 'Travelling in March')::text);
SELECT test.expect_err($q$SELECT public.portal_request_change('11111111-0000-0000-0000-000000000001', 'renew')$q$, '23505', 'already have', 'one pending request of each kind');
SELECT test.ok((SELECT o->'memberships'->0->'pending_requests' @> '["renew","freeze"]'::jsonb FROM (SELECT public.portal_overview() AS o) x), 'the overview lists the pending requests');
SELECT test.ok((SELECT count(*) FROM public.membership_requests) = 0, 'customers do not read the request table directly');

SELECT test.become('00000000-0000-0000-0000-0000000000a3');
SELECT test.ok((SELECT count(*) FROM public.membership_requests) = 0, 'trainer-role staff do not see requests');
SELECT test.expect_err(format('SELECT public.membership_request_resolve(%L, true)', test.get('req_renew')), '42501', 'manage members', 'nor answer them');
SELECT test.become('00000000-0000-0000-0000-0000000000a4');
SELECT test.expect_err(format('SELECT public.membership_request_resolve(%L, true)', test.get('req_renew')), '42501', 'manage members', 'a custom role without members.manage cannot answer');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok((SELECT count(*) FROM public.membership_requests) = 0, 'another gym sees none of them');
SELECT test.expect_err(format('SELECT public.membership_request_resolve(%L, true)', test.get('req_renew')), 'P0002', 'not found', 'and cannot answer them');

SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok((SELECT count(*) FROM public.membership_requests WHERE status = 'pending') = 2, 'staff see the pending requests');
SELECT test.ok((public.customer_request_counts() ->> 'change')::int = 2, 'and the inbox count');
SELECT public.membership_request_resolve(test.get('req_renew')::uuid, true, 'Renewed at the desk');
SELECT test.expect_err(format('SELECT public.membership_request_resolve(%L, false)', test.get('req_renew')), 'P0002', 'already answered', 'a request is answered once');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((SELECT bool_or(r->>'status' = 'approved' AND r->>'response_note' = 'Renewed at the desk' AND r->>'plan_name' = 'Monthly')
                FROM jsonb_array_elements(public.portal_overview()->'requests') r), 'the customer sees the answer');
SELECT public.portal_withdraw_request(test.get('req_freeze')::uuid);
SELECT test.expect_err(format('SELECT public.portal_withdraw_request(%L)', test.get('req_freeze')), 'P0002', 'not found', 'a withdrawn request cannot be withdrawn again');
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err(format('SELECT public.portal_withdraw_request(%L)', test.get('req_renew')), 'P0002', 'not found', 'nobody else can withdraw it');

-- ==========================================================================
-- 6. Marketplace
-- ==========================================================================
-- Only an admin writes the profile.
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_err($q$INSERT INTO public.marketplace_profiles (tenant_id, published) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', true)$q$, '42501', NULL, 'an employee cannot publish the gym');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
INSERT INTO public.marketplace_profiles (tenant_id, published, headline, city, country_code, specialties, price_from, currency)
VALUES ('aaaaaaaa-0000-0000-0000-000000000001', false, 'Strength gym in Manama', 'Manama', 'BH', ARRAY['Strength', 'HIIT', ' HIIT '], 25, 'BHD');
SELECT test.ok((SELECT cardinality(specialties) = 2 FROM public.marketplace_profiles WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'duplicate specialties are folded');
SELECT test.expect_err($q$INSERT INTO public.marketplace_profiles (tenant_id, published) VALUES ('aaaaaaaa-0000-0000-0000-000000000002', true)$q$, '42501', NULL, 'nor publish someone else''s gym');
SELECT test.expect_err($q$UPDATE public.marketplace_profiles SET country_code = 'Bahrain' WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, '23514', NULL, 'country codes are validated');

SELECT test.become('00000000-0000-0000-0000-0000000000b1');
INSERT INTO public.marketplace_profiles (tenant_id, published, headline, city, country_code) VALUES ('aaaaaaaa-0000-0000-0000-000000000002', true, 'Bravo', 'Manama', 'BH');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
INSERT INTO public.marketplace_profiles (tenant_id, published, headline, city, country_code, specialties, offers_online)
VALUES (test.get('pt_tenant')::uuid, true, 'Strength coach, online or in Manama', 'Manama', 'BH', ARRAY['Strength', 'Mobility'], true);
SELECT test.ok((SELECT count(*) FROM public.marketplace_profiles) = 1, 'staff only read their own profile');

SELECT test.become_anon();
SELECT test.ok((SELECT array_agg(name ORDER BY name) FROM public.marketplace_search()) = ARRAY['Sam Lee'], 'an unpublished gym and a gym without a subscription are not listed');
SELECT test.expect_err($q$SELECT * FROM public.marketplace_profiles$q$, '42501', NULL, 'anon cannot read the profile table');
RESET ROLE;
UPDATE public.marketplace_profiles SET published = true WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.become_anon();
SELECT test.ok((SELECT count(*) FROM public.marketplace_search()) = 2, 'publishing lists the gym');
SELECT test.ok((SELECT array_agg(name) FROM public.marketplace_search(p_kind => 'trainer')) = ARRAY['Sam Lee'], 'filter by kind');
SELECT test.ok((SELECT array_agg(name) FROM public.marketplace_search(p_query => 'manama strength')) IS NULL, 'the query is one phrase');
SELECT test.ok((SELECT count(*) FROM public.marketplace_search(p_query => 'stren')) = 2, 'the query matches names, headlines and specialties');
SELECT test.ok((SELECT array_agg(name) FROM public.marketplace_search(p_specialty => 'hiit')) = ARRAY['Alpha Gym'], 'filter by specialty, case-insensitively');
SELECT test.ok((SELECT array_agg(name) FROM public.marketplace_search(p_online => true)) = ARRAY['Sam Lee'], 'filter by online coaching');
SELECT test.ok((SELECT count(*) FROM public.marketplace_search(p_country => 'ae')) = 0, 'filter by country');
SELECT test.ok((SELECT count(*) FROM public.marketplace_search(p_query => '100%_')) = 0, 'LIKE wildcards in the query are literal');
SELECT test.expect_err($q$SELECT * FROM public.marketplace_search(p_kind => 'spa')$q$, '22023', 'Unknown kind', 'unknown kinds are refused');
SELECT test.ok((SELECT plan_count = 1 FROM public.marketplace_search() WHERE name = 'Alpha Gym'), 'the plan count counts active plans');

CREATE TEMP TABLE prof AS SELECT public.marketplace_profile('aaaaaaaa-0000-0000-0000-000000000001') AS p;
SELECT test.ok((SELECT p->>'name' = 'Alpha Gym' AND jsonb_array_length(p->'plans') = 1 AND p->'plans'->0->>'name' = 'Monthly'
                       AND p->>'currency' = 'BHD' AND jsonb_array_length(p->'trainers') = 1 FROM prof), 'the public profile has active plans and trainers');
SELECT test.ok((SELECT NOT (p->'trainers'->0 ? 'email') AND NOT (p->'trainers'->0 ? 'last_name') FROM prof), 'without trainer contact details');
SELECT test.ok(public.marketplace_profile('aaaaaaaa-0000-0000-0000-000000000002') IS NULL, 'an unlisted gym has no public profile');
SELECT test.expect_err(format('SELECT public.marketplace_request_join(%L, %L)', test.get('pt_tenant'), 'Anon'), '42501', NULL, 'anon cannot send a join request');

-- A suspended tenant disappears.
RESET ROLE;
INSERT INTO public.platform_suspensions (tenant_id, suspended_by, reason) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 'test');
SELECT test.become_anon();
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.marketplace_search() WHERE name = 'Alpha Gym'), 'a suspended gym is not listed');
RESET ROLE;
DELETE FROM public.platform_suspensions WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';

-- Join requests.
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT test.expect_err($q$SELECT public.marketplace_request_join('aaaaaaaa-0000-0000-0000-000000000002', 'Cee')$q$, 'P0002', 'not available', 'an unlisted gym cannot be joined');
SELECT test.expect_err(format('SELECT public.marketplace_request_join(%L, %L)', test.get('pt_tenant'), '  '), '22023', 'your name', 'a name is required');
SELECT test.expect_err(format('SELECT public.marketplace_request_join(%L, %L, %L, NULL, %L)', test.get('pt_tenant'), 'Cee', 'Three', 'b0000000-0000-0000-0000-000000000001'), 'P0002', 'Plan not found', 'only the listing''s own plans can be requested');
SELECT test.set('join_pt', public.marketplace_request_join(test.get('pt_tenant')::uuid, 'Cee', 'Three', '+973 3000 0000', NULL, 'Looking for 2 sessions a week')::text);
SELECT test.expect_err(format('SELECT public.marketplace_request_join(%L, %L)', test.get('pt_tenant'), 'Cee'), '23505', 'already have a request', 'one pending request per listing');
SELECT test.set('join_alpha', public.marketplace_request_join('aaaaaaaa-0000-0000-0000-000000000001', 'Cee', 'Three', NULL, 'b0000000-0000-0000-0000-000000000001')::text);
SELECT test.ok((public.marketplace_profile(test.get('pt_tenant')::uuid) ->> 'viewer_request_pending')::boolean, 'the profile shows the viewer''s pending request');
SELECT test.ok((SELECT jsonb_array_length(public.portal_overview()->'join_requests')) = 2, 'the customer sees their join requests');

SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err($q$SELECT public.marketplace_request_join('aaaaaaaa-0000-0000-0000-000000000001', 'Cee')$q$, '23505', 'already a member', 'a member does not need to ask to join');

-- The trainer accepts: a new client linked to the customer.
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok((SELECT count(*) = 1 AND bool_and(email = 'customer.three@mail.dev') FROM public.join_requests), 'the trainer sees their own request, with the account''s email');
SELECT test.ok((public.customer_request_counts() ->> 'join')::int = 1, 'and the inbox count');
SELECT test.set('pt_member', public.join_request_accept(test.get('join_pt')::uuid, NULL, 'Welcome!')::text);
SELECT test.expect_err(format('SELECT public.join_request_accept(%L)', test.get('join_pt')), 'P0002', 'already answered', 'a request is accepted once');
SELECT test.ok((SELECT first_name = 'Cee' AND phone = '+973 3000 0000' AND status = 'pending' AND trainer_id IS NOT NULL AND metadata->>'source' = 'marketplace'
                FROM public.members WHERE id = test.get('pt_member')::uuid), 'the client is created with their details, assigned to the trainer');

SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT test.ok((SELECT bool_or(m->>'tenant_kind' = 'trainer' AND m->>'tenant_name' = 'Sam Lee')
                FROM jsonb_array_elements(public.portal_overview()->'memberships') m), 'the customer now sees the trainer in their memberships');
SELECT test.ok((public.marketplace_profile(test.get('pt_tenant')::uuid) ->> 'viewer_is_member')::boolean, 'and the profile knows');

-- The gym links the request to an existing member instead, or declines.
SELECT test.become('00000000-0000-0000-0000-0000000000a3');
SELECT test.expect_err(format('SELECT public.join_request_accept(%L)', test.get('join_alpha')), '42501', 'manage members', 'trainer-role staff cannot accept');
SELECT test.become('00000000-0000-0000-0000-0000000000a4');
SELECT test.expect_err(format('SELECT public.join_request_decline(%L)', test.get('join_alpha')), '42501', 'manage members', 'a custom role without members.manage cannot decline');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_err(format('SELECT public.join_request_accept(%L, %L)', test.get('join_alpha'), '11111111-0000-0000-0000-000000000001'), 'P0002', 'already connected', 'cannot link to a member who already has an account');
SELECT test.set('alpha_member', public.join_request_accept(test.get('join_alpha')::uuid, '11111111-0000-0000-0000-000000000003')::text);
RESET ROLE;
SELECT test.ok((SELECT user_id = '00000000-0000-0000-0000-0000000000c3' FROM public.members WHERE id = '11111111-0000-0000-0000-000000000003'), 'linking to an existing member connects that record');

SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.set('join_c2', public.marketplace_request_join(test.get('pt_tenant')::uuid, 'Two')::text);
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT public.join_request_decline(test.get('join_c2')::uuid, 'Fully booked');
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok((SELECT bool_or(j->>'status' = 'declined' AND j->>'response_note' = 'Fully booked')
                FROM jsonb_array_elements(public.portal_overview()->'join_requests') j), 'the customer sees the decline');
SELECT test.set('join_c2b', public.marketplace_request_join(test.get('pt_tenant')::uuid, 'Two')::text);
SELECT public.portal_withdraw_request(test.get('join_c2b')::uuid);
SELECT test.ok(true, 'a declined customer may ask again and withdraw');

-- Not accepting new clients.
RESET ROLE;
UPDATE public.marketplace_profiles SET accepting_clients = false WHERE tenant_id = test.get('pt_tenant')::uuid;
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.expect_err(format('SELECT public.marketplace_request_join(%L, %L)', test.get('pt_tenant'), 'Two'), '55000', 'Not accepting', 'a listing that is full refuses requests');

-- Customers leave on their own.
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT public.portal_unlink(test.get('pt_member')::uuid);
SELECT test.ok(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.portal_overview()->'memberships') m WHERE m->>'tenant_kind' = 'trainer'), 'a customer can disconnect a membership');
-- Staff can unlink too (clearing is allowed).
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
UPDATE public.members SET user_id = NULL WHERE id = '11111111-0000-0000-0000-000000000003';
SELECT test.ok((SELECT user_id IS NULL FROM public.members WHERE id = '11111111-0000-0000-0000-000000000003'), 'staff can disconnect a member from the app');

-- ==========================================================================
-- 7. Privileges
-- ==========================================================================
RESET ROLE;
SELECT test.ok(NOT has_table_privilege('anon', 'public.' || t, 'SELECT') AND NOT has_table_privilege('anon', 'public.' || t, 'INSERT'), t || ': nothing for anon')
FROM unnest(ARRAY['marketplace_profiles', 'join_requests', 'membership_requests', 'member_app_invites']) AS t;
SELECT test.ok(NOT has_table_privilege('authenticated', 'public.' || t, 'INSERT') AND NOT has_table_privilege('authenticated', 'public.' || t, 'UPDATE')
               AND NOT has_table_privilege('authenticated', 'public.' || t, 'DELETE'), t || ': written only through functions')
FROM unnest(ARRAY['join_requests', 'membership_requests', 'member_app_invites']) AS t;
SELECT test.ok(NOT has_table_privilege('authenticated', 'public.marketplace_profiles', 'DELETE'), 'marketplace_profiles: unpublish, do not delete');

SELECT test.ok(has_function_privilege('anon', p, 'EXECUTE') AND has_function_privilege('authenticated', p, 'EXECUTE'), p || ': public')
FROM unnest(ARRAY[
  'public.marketplace_search(text, text, text, text, text, boolean, integer, integer, text, boolean)',
  'public.marketplace_profile(uuid)'
]) AS p;
SELECT test.ok(NOT has_function_privilege('anon', p, 'EXECUTE') AND has_function_privilege('authenticated', p, 'EXECUTE'), p || ': signed-in only')
FROM unnest(ARRAY[
  'public.create_trainer_workspace(text, text[], text, text, text)',
  'public.member_app_invite_create(uuid)',
  'public.marketplace_request_join(uuid, text, text, text, uuid, text, text)',
  'public.portal_claim_invite(text)',
  'public.portal_unlink(uuid)',
  'public.portal_overview()',
  'public.portal_classes(uuid, integer)',
  'public.portal_book_class(uuid, uuid)',
  'public.portal_cancel_booking(uuid)',
  'public.portal_request_change(uuid, text, text, uuid, text)',
  'public.portal_withdraw_request(uuid)',
  'public.membership_request_resolve(uuid, boolean, text)',
  'public.join_request_accept(uuid, uuid, text)',
  'public.join_request_decline(uuid, text)',
  'public.customer_request_counts()'
]) AS p;
SELECT test.ok(NOT has_function_privilege('anon', p, 'EXECUTE') AND NOT has_function_privilege('authenticated', p, 'EXECUTE'), p || ': internal')
FROM unnest(ARRAY[
  'public.tenants_kind_guard()',
  'public.members_user_link_guard()',
  'public.marketplace_profiles_touch()',
  'public.app_invite_code_hash(text)',
  'public.marketplace_is_listed(uuid)',
  'public.portal_my_member(uuid)',
  'public.portal_member_can_book(public.members)',
  'public.class_recount_bookings(uuid)'
]) AS p;

-- --------------------------------------------------------------------------
-- Owner console: a live App Store subscription (MTDRB Go) cannot be replaced
-- by a manual grant, because Apple would keep charging whoever subscribed (a
-- trainer, or a gym's admin). A lapsed one can.
-- --------------------------------------------------------------------------
RESET ROLE;
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000f1', 'owner@platform.dev');
INSERT INTO auth.sessions (id, user_id, aal) VALUES ('f1f1f1f1-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000f1', 'aal2');
INSERT INTO auth.mfa_factors (user_id, friendly_name, factor_type, status) VALUES ('00000000-0000-0000-0000-0000000000f1', 'owner phone', 'totp', 'verified');
INSERT INTO public.platform_admins (user_id, note) VALUES ('00000000-0000-0000-0000-0000000000f1', 'owner');
SELECT test.as_service();
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end)
VALUES (test.get('pt_tenant')::uuid, 'active', 'pro', 9.99, 'USD', 'apple', 'revenuecat:00000000-0000-0000-0000-0000000000d1', now() + interval '20 days')
ON CONFLICT (tenant_id) DO UPDATE SET status = 'active', payment_provider = 'apple', payment_reference = EXCLUDED.payment_reference,
  current_period_end = EXCLUDED.current_period_end, trial_end = NULL;
-- A gym that bought its plan in MTDRB Go (Bravo Gym had no plan).
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end)
VALUES ('aaaaaaaa-0000-0000-0000-000000000002', 'active', 'starter', 0, 'USD', 'apple', 'revenuecat:00000000-0000-0000-0000-0000000000a9', now() + interval '20 days');
RESET ROLE;
SELECT set_config('request.jwt.claims', jsonb_build_object(
  'sub', '00000000-0000-0000-0000-0000000000f1', 'role', 'authenticated', 'aal', 'aal2',
  'session_id', 'f1f1f1f1-0000-0000-0000-000000000001', 'email', 'owner@platform.dev')::text, true);
SET LOCAL ROLE authenticated;
SELECT test.expect_err(format('SELECT public.platform_grant_access(%L, ''pro'', NULL, ''comp the coach'')', test.get('pt_tenant')),
  '55000', 'This business pays through the App Store', 'console: live App Store subscription cannot be replaced by a grant');
SELECT test.expect_err('SELECT public.platform_grant_access(''aaaaaaaa-0000-0000-0000-000000000002'', ''pro'', NULL, ''comp the gym'')',
  '55000', 'Only the person who subscribed can cancel it', 'console: nor can a gym''s App Store plan, and the refusal does not call the gym a trainer');
SELECT test.expect_err('SELECT public.platform_grant_access(''aaaaaaaa-0000-0000-0000-000000000001'', ''pro'', NULL, ''comp the gym'')',
  '55000', 'Paddle', 'console: live Paddle subscription still protected');
SELECT test.as_service();
UPDATE public.platform_subscriptions SET status = 'expired', current_period_end = now() - interval '1 day'
WHERE tenant_id = test.get('pt_tenant')::uuid;
RESET ROLE;
SELECT set_config('request.jwt.claims', jsonb_build_object(
  'sub', '00000000-0000-0000-0000-0000000000f1', 'role', 'authenticated', 'aal', 'aal2',
  'session_id', 'f1f1f1f1-0000-0000-0000-000000000001', 'email', 'owner@platform.dev')::text, true);
SET LOCAL ROLE authenticated;
SELECT test.ok((public.platform_grant_access(test.get('pt_tenant')::uuid, 'pro', NULL, 'comp the coach') ->> 'access_state') = 'complimentary',
  'console: a lapsed App Store subscription can be replaced by a grant');
RESET ROLE;

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
