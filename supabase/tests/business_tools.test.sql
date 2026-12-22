-- Tests for 20261229090000_business_tools.sql (repeating invoices, reports,
-- insights, client links, calendar feeds and signed-in devices).
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/business_tools.test.sql
-- Everything runs in one transaction that is rolled back.

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO PUBLIC;
CREATE TABLE test.counter (n integer NOT NULL);
INSERT INTO test.counter VALUES (0);
GRANT ALL ON test.counter TO PUBLIC;
CREATE TABLE test.ids (k text PRIMARY KEY, id uuid);
GRANT ALL ON test.ids TO PUBLIC;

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

CREATE FUNCTION test.as_service() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
END;
$$;

CREATE FUNCTION test.id(p_k text) RETURNS uuid
LANGUAGE sql AS $$ SELECT id FROM test.ids WHERE k = p_k $$;

-- --------------------------------------------------------------------------
-- Fixtures
--   Delta PT (trainer, entitled): admin d1; members c1 (linked), c2 (linked), U (not linked)
--   Alpha Gym (entitled): admin a1; member c1 (linked)
--   Bravo Gym (entitled): admin b1
--   Cobalt Gym (not entitled): admin x1; member c2 (linked)
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000b1', 'admin@bravo.dev'),
  ('00000000-0000-0000-0000-0000000000d1', 'delta@coach.dev'),
  ('00000000-0000-0000-0000-0000000000e1', 'x@cobalt.dev'),
  ('00000000-0000-0000-0000-0000000000c1', 'c1@mail.dev'),
  ('00000000-0000-0000-0000-0000000000c2', 'c2@mail.dev'),
  ('00000000-0000-0000-0000-0000000000c3', 'c3@mail.dev');

-- Everyone here has bought the tracking unlock (20261218090000; tested in tracking_unlock.test.sql).
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id)
SELECT id, 'tracking', 'active', 'test' FROM auth.users;

INSERT INTO public.tenants (id, name, kind) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Alpha Gym', 'gym'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Bravo Gym', 'gym'),
  ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'Cobalt Gym', 'gym'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Delta PT', 'trainer');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'admin'),
  ('00000000-0000-0000-0000-0000000000b1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'admin'),
  ('00000000-0000-0000-0000-0000000000e1', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'admin'),
  ('00000000-0000-0000-0000-0000000000d1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'admin');
SELECT test.as_service();
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end) VALUES
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'active', 'pro', 89, 'USD', 'paddle', 'sub_a', now() + interval '20 days'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'active', 'pro', 89, 'USD', 'paddle', 'sub_b', now() + interval '20 days'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'active', 'pro', 30, 'USD', 'apple', 'rc_d', now() + interval '20 days');

INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, user_id) VALUES
  ('22222222-0000-0000-0000-0000000000d1', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'C', 'One',   'c1@mail.dev', 'PT', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000c1'),
  ('22222222-0000-0000-0000-0000000000d2', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'C', 'Two',   'c2@mail.dev', 'PT', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000c2'),
  ('22222222-0000-0000-0000-0000000000d3', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'U', 'Nolink', 'u@mail.dev', 'PT', current_date, 'active', 'active', NULL),
  ('22222222-0000-0000-0000-0000000000a1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'C', 'One',   'c1@mail.dev', 'Monthly', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000c1'),
  ('22222222-0000-0000-0000-0000000000e2', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'C', 'Two',   'c2@mail.dev', 'Monthly', current_date, 'active', 'active', '00000000-0000-0000-0000-0000000000c2');
RESET ROLE;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000d2', 'limited@coach.dev'), ('00000000-0000-0000-0000-0000000000d3', 'coach2@coach.dev');
INSERT INTO public.tenant_roles (id, tenant_id, name, base_role, permissions)
VALUES ('99999999-0000-4000-8000-000000000001', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Viewer', 'employee', '{billing.view}');
INSERT INTO public.memberships (user_id, tenant_id, role, custom_role_id) VALUES
  ('00000000-0000-0000-0000-0000000000d2', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'employee', '99999999-0000-4000-8000-000000000001'),
  ('00000000-0000-0000-0000-0000000000d3', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'trainer', NULL);
DELETE FROM public.gym_settings WHERE tenant_id = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
INSERT INTO public.gym_settings (tenant_id, currency, vat_rate, vat_enabled, metadata)
VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'BHD', 10, true, '{"general": {"timezone": "Asia/Bahrain"}}');
CREATE FUNCTION test.today() RETURNS date LANGUAGE sql AS $$ SELECT (now() AT TIME ZONE 'Asia/Bahrain')::date $$;

-- ==========================================================================
-- 1. Schedules
-- ==========================================================================
SELECT test.ok(public.recurring_next('2026-01-31', 'monthly', 1, NULL, '2026-02-01') = '2026-02-28', 'the 31st is the last day of a short month');
SELECT test.ok(public.recurring_next('2026-01-31', 'monthly', 1, NULL, '2026-03-01') = '2026-03-31', 'and the 31st again after it');
SELECT test.ok(public.recurring_next('2026-01-15', 'monthly', 3, NULL, '2026-04-16') = '2026-07-15', 'every three months');
SELECT test.ok(public.recurring_next('2026-01-01', 'weekly', 2, NULL, '2026-01-02') = '2026-01-15', 'every two weeks');
SELECT test.ok(public.recurring_next('2026-01-01', 'weekly', 1, NULL, '2026-01-08') = '2026-01-08', 'a date that is due counts');
SELECT test.ok(public.recurring_next('2026-01-01', 'weekly', 1, '2026-01-20', '2026-01-16') IS NULL, 'nothing after the end');

-- ==========================================================================
-- 2. Repeating invoices
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
INSERT INTO test.ids VALUES ('r', public.recurring_invoice_save(NULL, '22222222-0000-0000-0000-0000000000d1', ' Coaching ', 50, 'monthly', 1, test.today()));
INSERT INTO test.ids VALUES ('r2', public.recurring_invoice_save(NULL, '22222222-0000-0000-0000-0000000000d2', 'Old plan', 20, 'weekly', 1, test.today() - 70, NULL, true, 0));
INSERT INTO test.ids VALUES ('r3', public.recurring_invoice_save(NULL, '22222222-0000-0000-0000-0000000000d3', 'Paused', 20, 'weekly', 1, test.today(), NULL, false, 7, true));
SELECT test.expect_err($q$SELECT public.recurring_invoice_save(NULL, '22222222-0000-0000-0000-0000000000a1', 'x', 5, 'weekly', 1, current_date)$q$, 'P0002', 'Client not found', 'only for its own clients');
SELECT test.expect_err($q$SELECT public.recurring_invoice_save(NULL, '22222222-0000-0000-0000-0000000000d1', 'x', 0, 'weekly', 1, current_date)$q$, '22023', 'price', 'it has a price');
SELECT test.expect_err($q$SELECT public.recurring_invoice_save(NULL, '22222222-0000-0000-0000-0000000000d1', 'x', 5, 'daily', 1, current_date)$q$, '22023', 'how often', 'weekly or monthly');
SELECT test.expect_err($q$SELECT public.recurring_invoices_run()$q$, '42501', NULL, 'nobody runs the job by hand');
RESET ROLE;
SELECT test.ok(public.recurring_invoices_run() = 2, 'the job makes what is due, not what is paused');
SELECT test.ok(public.recurring_invoices_run() = 0, 'and never twice');
SELECT test.ok((SELECT status = 'draft' AND amount = 50 AND vat_total = 5 AND total = 55 AND currency = 'BHD' AND due_date = test.today() + 7 AND type = 'personal_training'
                FROM public.invoices WHERE metadata ->> 'recurring_id' = test.id('r')::text), 'a draft, with tax, due in a week');
SELECT test.ok((SELECT count(*) = 1 AND min(status) = 'pending' FROM public.invoices WHERE metadata ->> 'recurring_id' = test.id('r2')::text), 'an old start bills once, not the past, and issues itself when told to');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok((SELECT (r ->> 'next_on')::date > test.today() FROM jsonb_array_elements(public.recurring_invoice_list()) AS r WHERE r ->> 'id' = test.id('r')::text), 'it moves to the next month');
SELECT public.recurring_invoice_save(test.id('r'), '22222222-0000-0000-0000-0000000000d1', 'Coaching', 60, 'monthly', 1, test.today());
SELECT test.ok((SELECT (r ->> 'next_on')::date > test.today() FROM jsonb_array_elements(public.recurring_invoice_list()) AS r WHERE r ->> 'id' = test.id('r')::text), 'editing it does not bill today again');
SELECT public.recurring_invoice_save(test.id('r3'), '22222222-0000-0000-0000-0000000000d3', 'Resumed', 20, 'weekly', 1, test.today());
RESET ROLE;
UPDATE public.members SET status = 'inactive' WHERE id = '22222222-0000-0000-0000-0000000000d3';
SELECT test.ok(public.recurring_invoices_run() = 0, 'an inactive client is not billed');
SELECT test.ok((SELECT problem FROM public.recurring_invoices WHERE id = test.id('r3')) = 'client_inactive', 'and the list says why');
UPDATE public.members SET status = 'active' WHERE id = '22222222-0000-0000-0000-0000000000d3';
SELECT test.ok(public.recurring_invoices_run() = 1, 'until they are back');
SELECT test.ok((SELECT problem IS NULL FROM public.recurring_invoices WHERE id = test.id('r3')), 'and it clears');
SELECT test.become('00000000-0000-0000-0000-0000000000d2');
SELECT test.ok(jsonb_array_length(public.recurring_invoice_list()) = 3, 'billing.view can look');
SELECT test.expect_err(format($q$SELECT public.recurring_invoice_delete(%L)$q$, test.id('r3')), '42501', 'billing', 'but not stop one');
SELECT test.become('00000000-0000-0000-0000-0000000000d3');
SELECT test.expect_err($q$SELECT public.recurring_invoice_list()$q$, '42501', 'billing', 'a trainer does not see money');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT public.recurring_invoice_delete(test.id('r3'));
SELECT test.ok(jsonb_array_length(public.recurring_invoice_list()) = 2, 'stopping removes it');

-- ==========================================================================
-- 3. Report
-- ==========================================================================
RESET ROLE;
DELETE FROM public.invoices;
INSERT INTO public.invoices (id, tenant_id, member_id, status, issue_date, due_date, paid_date, payment_method, amount, vat_total, total, paid_amount, currency, metadata, items) VALUES
  ('66666666-0000-4000-8000-000000000001', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', '22222222-0000-0000-0000-0000000000d1', 'paid', test.today(), test.today(), test.today(), 'cash', 100, 10, 110, 110, 'BHD', '{"invoice_number": "INV-1"}', '[{"description": "Ten sessions", "quantity": 1, "unit_price": 100, "total": 100, "secret": "x"}]'),
  ('66666666-0000-4000-8000-000000000002', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', '22222222-0000-0000-0000-0000000000d1', 'pending', test.today() - 60, test.today() - 40, NULL, NULL, 50, 5, 55, 15, 'BHD', '{}', '[]'),
  ('66666666-0000-4000-8000-000000000003', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', '22222222-0000-0000-0000-0000000000d2', 'draft', test.today(), test.today(), NULL, NULL, 70, 0, 70, 0, 'BHD', '{}', '[]'),
  ('66666666-0000-4000-8000-000000000004', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', '22222222-0000-0000-0000-0000000000d2', 'paid', test.today(), test.today(), test.today(), 'card', 9, 0, 9, 9, 'USD', '{}', '[]'),
  ('66666666-0000-4000-8000-000000000005', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '22222222-0000-0000-0000-0000000000a1', 'paid', test.today(), test.today(), test.today(), 'cash', 999, 0, 999, 999, 'BHD', '{}', '[]');
INSERT INTO public.expenses (tenant_id, title, description, amount, category, date, status) VALUES
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Rent', 'Rent', 30, 'Rent', test.today(), 'approved'),
  ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'No', 'No', 500, 'Rent', test.today(), 'cancelled');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
CREATE TEMP TABLE rep AS SELECT public.business_report(test.today() - 100, test.today()) AS r;
SELECT test.ok((SELECT (r ->> 'earned')::numeric = 100 AND (r ->> 'tax')::numeric = 10 AND (r ->> 'collected')::numeric = 110 FROM rep), 'tax is not income');
SELECT test.ok((SELECT (r ->> 'expenses')::numeric = 30 AND (r ->> 'profit')::numeric = 70 FROM rep), 'profit is what was earned less what was spent');
SELECT test.ok((SELECT (r #>> '{owed,total}')::numeric = 40 AND (r #>> '{owed,to_60}')::numeric = 40 FROM rep), 'what is owed is less what was part paid, by how late it is');
SELECT test.ok((SELECT (r ->> 'drafts')::int = 1 AND (r ->> 'other_currency')::int = 1 AND r ->> 'currency' = 'BHD' FROM rep), 'drafts and other currencies are counted, not added');
SELECT test.ok((SELECT (m ->> 'earned')::numeric = 100 FROM rep, jsonb_array_elements(r -> 'months') AS m WHERE m ->> 'month' = to_char(test.today(), 'YYYY-MM')), 'by month');
SELECT test.expect_err($q$SELECT public.business_report(current_date - 400, current_date)$q$, '22023', 'a year', 'up to a year');
SELECT test.become('00000000-0000-0000-0000-0000000000d2');
SELECT test.ok(public.business_report(current_date, current_date) IS NOT NULL, 'billing.view reads reports');
SELECT test.become('00000000-0000-0000-0000-0000000000d3');
SELECT test.expect_err($q$SELECT public.business_report(current_date, current_date)$q$, '42501', 'billing', 'a trainer does not');

-- ==========================================================================
-- 4. Insights
-- ==========================================================================
RESET ROLE;
INSERT INTO public.trainers (id, tenant_id, first_name, last_name, email) VALUES
  ('55555555-0000-4000-8000-000000000001', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'D', 'One', 'delta@coach.dev'),
  ('55555555-0000-4000-8000-000000000003', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'D', 'Three', 'Coach2@coach.dev');
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity, status)
SELECT ('44444444-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'PT ' || n, '55555555-0000-4000-8000-000000000001',
       ((test.today() - n) + time '18:00') AT TIME ZONE 'Asia/Bahrain', ((test.today() - n) + time '19:00') AT TIME ZONE 'Asia/Bahrain', 5, 'completed'
FROM generate_series(1, 60) AS n;
-- d1: 4 visits in the four weeks before, 1 since. d2: last seen 40 days ago.
INSERT INTO public.class_bookings (tenant_id, class_id, member_id, status)
SELECT 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', ('44444444-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid, m::uuid, s
FROM (VALUES (30, '22222222-0000-0000-0000-0000000000d1', 'completed'), (35, '22222222-0000-0000-0000-0000000000d1', 'completed'),
             (40, '22222222-0000-0000-0000-0000000000d1', 'checked_in'), (45, '22222222-0000-0000-0000-0000000000d1', 'completed'),
             (5, '22222222-0000-0000-0000-0000000000d1', 'completed'), (6, '22222222-0000-0000-0000-0000000000d1', 'no_show'),
             (40, '22222222-0000-0000-0000-0000000000d2', 'completed'), (3, '22222222-0000-0000-0000-0000000000d2', 'booked')) AS v(n, m, s);
INSERT INTO public.plans (id, tenant_id, name, price, metadata) VALUES ('33333333-0000-4000-8000-000000000001', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Pack', 10, '{"sessions_included": 6}');
UPDATE public.members SET plan_id = '33333333-0000-4000-8000-000000000001', expiry_date = test.today() + 90, metadata = jsonb_build_object('plan_start', test.today() - 50)
WHERE id = '22222222-0000-0000-0000-0000000000d1';
SELECT test.become('00000000-0000-0000-0000-0000000000d3');
CREATE TEMP TABLE ins AS SELECT public.business_insights() AS i;
SELECT test.ok((SELECT jsonb_array_length(i -> 'quiet') = 1 AND i #>> '{quiet,0,name}' = 'C Two' AND (i #>> '{quiet,0,days}')::int = 40 FROM ins), 'who has gone quiet');
SELECT test.ok((SELECT jsonb_array_length(i -> 'falling') = 1 AND (i #>> '{falling,0,recent}')::int = 1 AND (i #>> '{falling,0,before}')::int = 4 FROM ins), 'who comes less often');
SELECT test.ok((SELECT jsonb_array_length(i -> 'ending') = 1 AND (i #>> '{ending,0,sessions_left}')::int = 1 FROM ins), 'who is about to run out of sessions');
SELECT test.ok((SELECT (i #>> '{last_30_days,no_shows}')::int = 1 AND (i #>> '{last_30_days,unmarked}')::int = 1 AND (i #>> '{last_30_days,attended}')::int = 1 FROM ins), 'the last 30 days');
SELECT test.ok((SELECT (i #>> '{busiest,0,hour}')::int = 18 AND jsonb_array_length(i -> 'returning') = 6 FROM ins), 'the busiest hour is the business''s own clock');
SELECT test.become('00000000-0000-0000-0000-0000000000d2');
SELECT test.expect_err($q$SELECT public.business_insights()$q$, '42501', 'manage members', 'a role without members.manage does not');

-- ==========================================================================
-- 5. Links
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT public.member_workout_save('22222222-0000-0000-0000-0000000000d1', NULL, current_date - 60, 'Before', '[{"exercise": "Squat", "reps": 5, "weight_kg": 100}]');
INSERT INTO test.ids VALUES ('w', public.member_workout_save('22222222-0000-0000-0000-0000000000d1', NULL, current_date, 'Legs',
  '[{"exercise": "Squat", "reps": 5, "weight_kg": 60, "warmup": true}, {"exercise": "Squat", "reps": 3, "weight_kg": 110, "note": "secretnote"}]', 'private words'));
SELECT public.member_note_save('22222222-0000-0000-0000-0000000000d1', NULL, current_date, 'privatefile');
SELECT public.member_measurement_save('22222222-0000-0000-0000-0000000000d1', current_date, 'weight', 80, 'kg');
SELECT public.member_goal_save('22222222-0000-0000-0000-0000000000d1', NULL, 'measurement', 'weight', '', 85, 78, current_date);
CREATE TEMP TABLE tok AS SELECT 'w' AS k, public.share_workout(test.id('w'), 'ar') AS t
  UNION ALL SELECT 'm', public.share_month('22222222-0000-0000-0000-0000000000d1', current_date, 'en', 'Well done', false)
  UNION ALL SELECT 'i', public.share_invoice('66666666-0000-4000-8000-000000000001');
GRANT SELECT ON tok TO PUBLIC;
SELECT test.expect_err($q$SELECT public.share_invoice('66666666-0000-4000-8000-000000000003')$q$, '55000', 'Issue', 'a draft is not sent');
SELECT test.expect_err($q$SELECT public.share_invoice('66666666-0000-4000-8000-000000000005')$q$, 'P0002', NULL, 'nor another business''s invoice');
RESET ROLE;
INSERT INTO public.fitness_workouts (id, user_id, performed_on) VALUES ('77777777-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000000c1', current_date);
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.expect_err($q$SELECT public.share_workout('77777777-0000-4000-8000-000000000001')$q$, 'P0002', NULL, 'nor a client''s own log');
SELECT test.become_anon();
CREATE FUNCTION pg_temp.o(p text) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.share_open(t) FROM tok WHERE k = p $$;
SELECT test.ok(pg_temp.o('w') ->> 'lang' = 'ar' AND pg_temp.o('w') ->> 'first_name' = 'C' AND pg_temp.o('w') ->> 'business' = 'Delta PT', 'anyone with the link opens the page');
SELECT test.ok(jsonb_array_length(pg_temp.o('w') #> '{page,sets}') = 1 AND (pg_temp.o('w') #>> '{page,sets,0,record}')::boolean, 'without warm-ups, with the records');
SELECT test.ok(pg_temp.o('w')::text !~ 'secretnote|private|One|mail' AND pg_temp.o('m')::text !~ 'secretnote|private|One|mail', 'never a note, a surname or an address');
SELECT test.ok(pg_temp.o('m') #>> '{page,comment}' = 'Well done' AND (pg_temp.o('m') #>> '{page,lifts,0,before_kg}')::numeric = 100, 'a month shows the lifts and how they moved');
SELECT test.ok(pg_temp.o('m') #> '{page,measurements}' = '[]'::jsonb AND pg_temp.o('m') #> '{page,goals}' = '[]'::jsonb, 'measurements can be left out, and goals about them go too');
SELECT test.ok(pg_temp.o('i') #>> '{page,number}' = 'INV-1' AND (pg_temp.o('i') #>> '{page,total}')::numeric = 110 AND pg_temp.o('i')::text NOT LIKE '%secret%', 'an invoice shows its figures only');
SELECT test.ok(public.share_open(repeat('a', 64)) IS NULL AND public.share_open('x') IS NULL AND public.share_open(NULL) IS NULL, 'a wrong link opens nothing');
SELECT test.expect_err($q$SELECT * FROM public.share_links$q$, '42501', NULL, 'the table is closed');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(jsonb_array_length(public.share_list('22222222-0000-0000-0000-0000000000d1')) = 3, 'the trainer sees what was sent');
SELECT public.share_workout(test.id('w'), 'en', true);
SELECT test.ok(pg_temp.o('w') IS NULL, 'sending again closes the earlier page');
SELECT public.share_revoke((SELECT (s ->> 'id')::uuid FROM jsonb_array_elements(public.share_list('22222222-0000-0000-0000-0000000000d1')) AS s WHERE s ->> 'kind' = 'month'));
SELECT test.ok(pg_temp.o('m') IS NULL, 'and one can be closed');
RESET ROLE;
UPDATE public.invoices SET status = 'cancelled' WHERE id = '66666666-0000-4000-8000-000000000001';
SELECT test.ok(pg_temp.o('i') IS NULL, 'a cancelled invoice''s page closes');
UPDATE public.share_links SET expires_at = now() - interval '1 day';
SELECT public.recurring_invoices_run();
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.share_links), 'expired pages are erased');

-- ==========================================================================
-- 6. Calendar
-- ==========================================================================
UPDATE public.classes SET trainer_id = '55555555-0000-4000-8000-000000000003' WHERE id = '44444444-0000-4000-8000-000000000005';
SELECT test.become('00000000-0000-0000-0000-0000000000d3');
SELECT test.ok(public.calendar_feed_get() IS NULL, 'no feed until one is made');
CREATE TEMP TABLE cal AS SELECT 'coach' AS k, public.calendar_feed_create(true) AS t;
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
RESET ROLE;
GRANT ALL ON cal TO PUBLIC;
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
INSERT INTO cal VALUES ('admin', public.calendar_feed_create());
SELECT test.expect_err($q$SELECT public.calendar_feed_events('x')$q$, '42501', NULL, 'only the server reads feeds');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err($q$SELECT public.calendar_feed_create()$q$, '42501', 'staff', 'customers have none');
RESET ROLE;
CREATE FUNCTION pg_temp.ev(p text) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.calendar_feed_events(t) FROM cal WHERE k = p $$;
SELECT test.ok(jsonb_array_length(pg_temp.ev('coach') -> 'events') = 1 AND pg_temp.ev('coach') #>> '{events,0,clients}' = 'C One', 'a coach gets the sessions they teach, with names when asked');
SELECT test.ok(jsonb_array_length(pg_temp.ev('admin') -> 'events') >= 29 AND pg_temp.ev('admin')::text NOT LIKE '%C One%', 'an admin gets them all, without names');
DELETE FROM public.memberships WHERE user_id = '00000000-0000-0000-0000-0000000000d3';
SELECT test.ok(pg_temp.ev('coach') IS NULL, 'the address stops when they leave');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT public.calendar_feed_delete();
RESET ROLE;
SELECT test.ok(pg_temp.ev('admin') IS NULL, 'or when it is deleted');

-- ==========================================================================
-- 7. Devices
-- ==========================================================================
INSERT INTO auth.sessions (id, user_id, user_agent) VALUES
  ('88888888-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'MTDRBGo/1 iPhone'),
  ('88888888-0000-4000-8000-000000000002', '00000000-0000-0000-0000-0000000000c1', 'Safari'),
  ('88888888-0000-4000-8000-000000000003', '00000000-0000-0000-0000-0000000000c2', 'Other');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(jsonb_array_length(public.account_sessions()) = 2, 'a person sees their own devices');
SELECT public.account_session_end('88888888-0000-4000-8000-000000000002');
SELECT test.ok(jsonb_array_length(public.account_sessions()) = 1, 'and signs one out');
SELECT test.expect_err($q$SELECT public.account_session_end('88888888-0000-4000-8000-000000000003')$q$, 'P0002', NULL, 'never someone else''s');
SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.account_sessions()$q$, '42501', NULL, 'signed-out people see none');

RESET ROLE;
DO $$ BEGIN RAISE NOTICE 'ALL PASSED: % checks', (SELECT n FROM test.counter); END $$;
ROLLBACK;
