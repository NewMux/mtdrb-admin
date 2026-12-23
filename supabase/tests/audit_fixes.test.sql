-- Tests for 20270118090000_audit_fixes.sql: who may list and open uploaded files, the day
-- and amount of a paid invoice, and a listing's currency.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/audit_fixes.test.sql
-- Everything runs in one transaction that is rolled back.

\set ON_ERROR_STOP on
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

CREATE FUNCTION test.today() RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Bahrain')::date $$;
CREATE FUNCTION test.inv(p_id text) RETURNS public.invoices LANGUAGE sql AS $$ SELECT i FROM public.invoices AS i WHERE i.id = p_id::uuid $$;

-- ==========================================================================
-- Two businesses. a1 runs the first, a2 is its front desk, a3 a trainer there, a4 has a
-- role without trainers.manage; b1 runs the second.
-- ==========================================================================
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'a1@x.dev'), ('00000000-0000-0000-0000-0000000000a2', 'a2@x.dev'),
  ('00000000-0000-0000-0000-0000000000a3', 'a3@x.dev'), ('00000000-0000-0000-0000-0000000000a4', 'a4@x.dev'),
  ('00000000-0000-0000-0000-0000000000b1', 'b1@x.dev');
INSERT INTO public.tenants (id, name) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Alpha'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Beta');
SELECT set_config('request.jwt.claims', '{"role": "service_role"}', true);
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'active', 'pro'), ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'active', 'pro')
ON CONFLICT (tenant_id) DO UPDATE SET status = EXCLUDED.status, plan_tier = EXCLUDED.plan_tier;
INSERT INTO public.gym_settings (tenant_id, currency, metadata) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'BHD', '{"general": {"timezone": "Asia/Bahrain"}}'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'SAR', '{}')
ON CONFLICT (tenant_id) DO UPDATE SET currency = EXCLUDED.currency, metadata = EXCLUDED.metadata;
INSERT INTO public.tenant_roles (id, tenant_id, name, base_role, permissions) VALUES
  ('cccccccc-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Desk', 'employee', ARRAY['members.manage']);
INSERT INTO public.memberships (user_id, tenant_id, role, custom_role_id) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin', NULL),
  ('00000000-0000-0000-0000-0000000000a2', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'employee', NULL),
  ('00000000-0000-0000-0000-0000000000a3', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'trainer', NULL),
  ('00000000-0000-0000-0000-0000000000a4', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'employee', 'cccccccc-0000-4000-8000-000000000001'),
  ('00000000-0000-0000-0000-0000000000b1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'admin', NULL);
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date) VALUES
  ('22222222-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Sara', 'Ali', 'sara@x.dev', 'Monthly', current_date);

-- ==========================================================================
-- 1 and 2. Uploaded files
-- ==========================================================================
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('gym-logos', 'logos/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/logo.png'),
  ('gym-logos', 'logos/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/logo.png'),
  ('profile-pictures', 'profile-pictures/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/a1.png'),
  ('trainer-documents', 'documents/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/national-ids/id.pdf');

RESET ROLE;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);
SET LOCAL ROLE anon;
SELECT test.ok((SELECT count(*) FROM storage.objects) = 0, 'a visitor lists no files');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok((SELECT string_agg(name, ' ' ORDER BY name) FROM storage.objects WHERE bucket_id = 'gym-logos') = 'logos/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/logo.png', 'an admin sees their own logo only');
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'profile-pictures') = 1, 'and their own pictures');
UPDATE storage.objects SET metadata = '{"size": 1}' WHERE bucket_id = 'profile-pictures';
SELECT test.ok((SELECT metadata ->> 'size' FROM storage.objects WHERE bucket_id = 'profile-pictures') = '1', 'which they can replace');
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'trainer-documents') = 1, 'the admin opens a trainer''s papers');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'trainer-documents') = 1, 'so does staff who manages trainers');
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'gym-logos') = 0, 'but does not list the logos');
SELECT test.become('00000000-0000-0000-0000-0000000000a3');
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'trainer-documents') = 0, 'a trainer does not open a colleague''s ID');
SELECT test.become('00000000-0000-0000-0000-0000000000a4');
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'trainer-documents') = 0, 'nor does a role without trainers.manage');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'trainer-documents') = 0, 'nor another business');

-- ==========================================================================
-- 3. The day and amount of a paid invoice, as staff save it from the website
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
INSERT INTO public.invoices (id, tenant_id, member_id, status, issue_date, due_date, amount, vat_total, total, currency, paid_date, paid_amount) VALUES
  ('33333333-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-0000-0000-0000-000000000001', 'pending', test.today() - 40, test.today() - 10, 20, 2, 22, 'BHD', NULL, 0),
  ('33333333-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-0000-0000-0000-000000000001', 'paid', test.today() - 40, test.today() - 10, 20, 2, 22, 'BHD', NULL, 0),
  ('33333333-0000-0000-0000-000000000003', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-0000-0000-0000-000000000001', 'paid', test.today() + 5, test.today() + 5, 20, 0, NULL, 'BHD', NULL, NULL),
  ('33333333-0000-0000-0000-000000000004', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-0000-0000-0000-000000000001', 'paid', test.today() - 9, test.today(), 20, 0, 20, 'BHD', test.today() - 3, 20);
SELECT test.ok((test.inv('33333333-0000-0000-0000-000000000001')).paid_date IS NULL AND (test.inv('33333333-0000-0000-0000-000000000001')).paid_amount = 0, 'an unpaid one has neither');
SELECT test.ok((test.inv('33333333-0000-0000-0000-000000000002')).paid_date = test.today() - 40 AND (test.inv('33333333-0000-0000-0000-000000000002')).paid_amount = 22, 'one written down as paid was paid on its day, in full');
SELECT test.ok((test.inv('33333333-0000-0000-0000-000000000003')).paid_date = test.today() AND (test.inv('33333333-0000-0000-0000-000000000003')).paid_amount = 20, 'never on a day to come');
SELECT test.ok((test.inv('33333333-0000-0000-0000-000000000004')).paid_date = test.today() - 3, 'a day that was given is kept');

UPDATE public.invoices SET status = 'paid', paid_amount = 0 WHERE id = '33333333-0000-0000-0000-000000000001';
SELECT test.ok((test.inv('33333333-0000-0000-0000-000000000001')).paid_date = test.today() AND (test.inv('33333333-0000-0000-0000-000000000001')).paid_amount = 22, 'marked paid: today, in full');
UPDATE public.invoices SET due_date = test.today() + 1 WHERE id = '33333333-0000-0000-0000-000000000002';
SELECT test.ok((test.inv('33333333-0000-0000-0000-000000000002')).paid_date = test.today() - 40, 'another change does not move the day');
UPDATE public.invoices SET amount = 30, vat_total = 3, total = 33 WHERE id = '33333333-0000-0000-0000-000000000002';
SELECT test.ok((test.inv('33333333-0000-0000-0000-000000000002')).paid_amount = 33 AND (test.inv('33333333-0000-0000-0000-000000000002')).paid_date = test.today() - 40, 'a corrected total is still paid in full');
UPDATE public.invoices SET status = 'pending' WHERE id = '33333333-0000-0000-0000-000000000002';
SELECT test.ok((test.inv('33333333-0000-0000-0000-000000000002')).paid_date IS NULL AND (test.inv('33333333-0000-0000-0000-000000000002')).paid_amount = 0, 'no longer paid: owed again');
UPDATE public.invoices SET paid_amount = 10 WHERE id = '33333333-0000-0000-0000-000000000002';
UPDATE public.invoices SET status = 'overdue' WHERE id = '33333333-0000-0000-0000-000000000002';
SELECT test.ok((test.inv('33333333-0000-0000-0000-000000000002')).paid_amount = 10, 'a part payment stays');
UPDATE public.invoices SET status = 'paid', paid_date = test.today() - 1, paid_amount = 33 WHERE id = '33333333-0000-0000-0000-000000000002';
SELECT test.ok((test.inv('33333333-0000-0000-0000-000000000002')).paid_date = test.today() - 1, 'the app''s own day is kept');
UPDATE public.invoices SET status = 'cancelled' WHERE id = '33333333-0000-0000-0000-000000000002';
SELECT test.ok((test.inv('33333333-0000-0000-0000-000000000002')).paid_date IS NULL, 'a cancelled one was not paid');

-- ==========================================================================
-- 4. A listing's currency
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
INSERT INTO public.marketplace_profiles (tenant_id, currency, price_from) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'BHD', 20);
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
INSERT INTO public.marketplace_profiles (tenant_id, currency, price_from) VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'USD', 20);
UPDATE public.gym_settings SET currency = 'AED' WHERE tenant_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
SELECT test.ok((SELECT currency FROM public.marketplace_profiles) = 'USD', 'a currency chosen on purpose stays');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
UPDATE public.gym_settings SET vat_rate = 10 WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
UPDATE public.gym_settings SET currency = 'KWD' WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SELECT test.ok((SELECT currency FROM public.marketplace_profiles) = 'KWD', 'the listing follows the business');

-- ==========================================================================
-- 6. A cancelled class and the people coming to it
-- ==========================================================================
RESET ROLE;
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000c1', 'c1@x.dev');
INSERT INTO public.trainers (id, tenant_id, first_name, last_name, email) VALUES
  ('77777777-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Spin', 'Coach', 'spin@x.dev');
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity, status) VALUES
  ('55555555-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Spin', '77777777-0000-0000-0000-000000000001', now() + interval '1 day', now() + interval '25 hours', 5, 'scheduled');
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date) VALUES
  ('66666666-0000-0000-0000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Left', 'Early', 'left@x.dev', 'Basic', test.today()),
  ('66666666-0000-0000-0000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Coming', 'Along', 'c1@x.dev', 'Basic', test.today());
SET LOCAL session_replication_role = replica;
UPDATE public.members SET user_id = '00000000-0000-0000-0000-0000000000c1' WHERE id = '66666666-0000-0000-0000-000000000002';
SET LOCAL session_replication_role = origin;
INSERT INTO public.class_bookings (tenant_id, class_id, member_id, status, metadata) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '55555555-0000-0000-0000-000000000001', '66666666-0000-0000-0000-000000000001', 'cancelled', '{"cancelled_by":"member"}'),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '55555555-0000-0000-0000-000000000001', '66666666-0000-0000-0000-000000000002', 'booked', '{}');

SELECT test.become('00000000-0000-0000-0000-0000000000a1');
UPDATE public.classes SET status = 'cancelled' WHERE id = '55555555-0000-0000-0000-000000000001';
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(jsonb_array_length(public.portal_overview() -> 'upcoming') = 0 AND public.portal_overview() #>> '{cancelled,0,name}' = 'Spin', 'the member sees that the class was cancelled');
RESET ROLE;
SELECT test.ok((SELECT count(*) FROM public.class_bookings WHERE class_id = '55555555-0000-0000-0000-000000000001' AND status = 'booked') = 0
               AND (SELECT current_bookings FROM public.classes WHERE id = '55555555-0000-0000-0000-000000000001') = 0, 'nobody has a place in a cancelled class');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
UPDATE public.classes SET status = 'scheduled' WHERE id = '55555555-0000-0000-0000-000000000001';
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(jsonb_array_length(public.portal_overview() -> 'upcoming') = 1 AND jsonb_array_length(public.portal_overview() -> 'cancelled') = 0, 'back on: they have their place again');
RESET ROLE;
SELECT test.ok((SELECT status FROM public.class_bookings WHERE member_id = '66666666-0000-0000-0000-000000000001') = 'cancelled', 'somebody who had left does not');
UPDATE public.classes SET status = 'cancelled' WHERE id = '55555555-0000-0000-0000-000000000001';
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok(jsonb_array_length(public.portal_overview() -> 'cancelled') = 0, 'nobody else sees it');

-- ==========================================================================
-- 7. One name for a business
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
UPDATE public.gym_settings SET metadata = jsonb_set(COALESCE(metadata, '{}'), '{general}', '{"gym_name": " New Name ", "country": "BH"}') WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SELECT test.ok((SELECT name FROM public.tenants WHERE id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = 'New Name', 'renamed on the website: customers see it');
UPDATE public.tenants SET name = 'From The App' WHERE id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SELECT test.ok((SELECT metadata -> 'general' FROM public.gym_settings WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = '{"gym_name": "From The App", "country": "BH"}', 'renamed in the app: the website shows it, and the rest stays');
UPDATE public.gym_settings SET metadata = metadata #- '{general,gym_name}' WHERE tenant_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SELECT test.ok((SELECT name FROM public.tenants WHERE id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa') = 'From The App', 'no name in Settings leaves the business its own');

-- ==========================================================================
-- 8. A plan somebody is on
-- ==========================================================================
INSERT INTO public.plans (id, tenant_id, name, price, duration, status) VALUES
  ('77777777-0000-4000-8000-000000000001', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Monthly', 25, 30, 'active'),
  ('77777777-0000-4000-8000-000000000002', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Unused', 25, 30, 'active');
UPDATE public.members SET plan_id = '77777777-0000-4000-8000-000000000001' WHERE id = '22222222-0000-0000-0000-000000000001';
SELECT test.expect_err($$DELETE FROM public.plans WHERE id = '77777777-0000-4000-8000-000000000001'$$, '23503', NULL, 'a plan somebody is on is not deleted');
SELECT test.ok((SELECT plan_id FROM public.members WHERE id = '22222222-0000-0000-0000-000000000001') = '77777777-0000-4000-8000-000000000001', 'and they keep it');
DELETE FROM public.plans WHERE id = '77777777-0000-4000-8000-000000000002';
SELECT test.ok((SELECT count(*) FROM public.plans WHERE id = '77777777-0000-4000-8000-000000000002') = 0, 'one nobody is on goes');
RESET ROLE;
SAVEPOINT gone;
DELETE FROM public.tenants WHERE id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
SELECT test.ok((SELECT count(*) FROM public.plans WHERE id = '77777777-0000-4000-8000-000000000001') = 0
               AND (SELECT count(*) FROM public.members WHERE id = '22222222-0000-0000-0000-000000000001') = 0, 'a business still goes with its plans and members');
ROLLBACK TO SAVEPOINT gone;

RESET ROLE;
SELECT test.ok(NOT has_function_privilege('authenticated', 'public.business_name_follows()', 'EXECUTE'), 'nor is the name trigger');
SELECT test.ok(NOT has_function_privilege('authenticated', 'public.classes_bookings_follow()', 'EXECUTE'), 'the bookings trigger is nobody''s to call');
SELECT test.ok(NOT has_function_privilege('anon', 'public.invoices_paid_day()', 'EXECUTE') AND NOT has_function_privilege('authenticated', 'public.invoices_paid_day()', 'EXECUTE')
               AND NOT has_function_privilege('authenticated', 'public.marketplace_currency_follows()', 'EXECUTE'), 'the trigger functions are nobody''s to call');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
