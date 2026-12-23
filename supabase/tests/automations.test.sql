-- Tests for 20270115090000_automations_and_follow_ups.sql: who each automation is about,
-- one message per period, the wording, the ways out (email, app, staff), the sender's
-- claim and report, the follow-ups list, reminder consent, permissions and isolation.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/automations.test.sql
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


-- --------------------------------------------------------------------------
-- Fixtures
--   Alpha Gym (entitled): a1 admin, a2 front desk (members.manage, no invoices), a3 coach,
--     a4 cashier. Bravo Gym: b1 admin. Charlie: no plan.
--   Both are in the zone where it is noon now: messages only go out by day, and noon is
--   the same date there as in UTC.
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000a2', 'desk@alpha.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000a3', 'coach@alpha.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000a4', 'till@alpha.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000b1', 'admin@bravo.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000d1', 'admin@charlie.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000c1', 'c1@mail.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000c2', 'c2@mail.dev', '{}');
INSERT INTO public.tenants (id, name) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Gym'), ('bbbbbbbb-0000-0000-0000-000000000001', 'Bravo Gym'),
  ('dddddddd-0000-0000-0000-000000000001', 'Charlie Gym');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000a2', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  ('00000000-0000-0000-0000-0000000000a3', 'aaaaaaaa-0000-0000-0000-000000000001', 'trainer'),
  ('00000000-0000-0000-0000-0000000000a4', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  ('00000000-0000-0000-0000-0000000000b1', 'bbbbbbbb-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000d1', 'dddddddd-0000-0000-0000-000000000001', 'admin');
CREATE FUNCTION test.noon() RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN o = 0 THEN 'UTC' WHEN o > 0 THEN 'Etc/GMT+' || o ELSE 'Etc/GMT' || o END
  FROM (SELECT extract(hour FROM now() AT TIME ZONE 'UTC')::integer - 12 AS o) AS x $$;
INSERT INTO public.gym_settings (tenant_id, currency, metadata)
SELECT t.id, 'BHD', jsonb_build_object('general', jsonb_build_object('timezone', test.noon())) FROM public.tenants AS t;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'active', 'pro', 30, 'USD', 'apple', 'rc_a', now() + interval '20 days'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'active', 'pro', 30, 'USD', 'apple', 'rc_b', now() + interval '20 days');
SELECT set_config('request.jwt.claims', '', true);
INSERT INTO public.trainers (id, tenant_id, first_name, last_name, email) VALUES
  ('d0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Tara', 'Coach', 't@a.dev');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
CREATE TEMP TABLE r_roles AS SELECT 'desk' AS k, public.staff_role_save(NULL, 'Front desk', 'employee', ARRAY['members.manage']) AS r
  UNION ALL SELECT 'till', public.staff_role_save(NULL, 'Cashier', 'employee', ARRAY['pos.use']);
SELECT public.staff_set_role('00000000-0000-0000-0000-0000000000a2', 'employee', (SELECT (r->>'id')::uuid FROM r_roles WHERE k = 'desk'));
SELECT public.staff_set_role('00000000-0000-0000-0000-0000000000a4', 'employee', (SELECT (r->>'id')::uuid FROM r_roles WHERE k = 'till'));
RESET ROLE;

CREATE FUNCTION test.mid(p_n integer) RETURNS uuid LANGUAGE sql AS $$ SELECT ('11111111-0000-0000-0000-' || lpad(p_n::text, 12, '0'))::uuid $$;
CREATE FUNCTION test.person(p_n integer, p_expiry date, p_joined date DEFAULT current_date - 200, p_more jsonb DEFAULT '{}', p_status text DEFAULT 'active', p_user uuid DEFAULT NULL)
RETURNS void LANGUAGE sql AS $$
  INSERT INTO public.members (id, tenant_id, first_name, last_name, email, phone, membership_type, join_date, status, membership_status, expiry_date, metadata, user_id)
  VALUES (test.mid(p_n), 'aaaaaaaa-0000-0000-0000-000000000001', 'P' || p_n, 'X', 'p' || p_n || '@a.dev', '+97330000000', 'Gold', p_joined,
          CASE p_status WHEN 'suspended' THEN 'suspended' WHEN 'gone' THEN 'inactive' ELSE 'active' END,
          CASE p_status WHEN 'gone' THEN 'expired' ELSE p_status END, p_expiry, p_more, p_user) $$;
CREATE FUNCTION test.due(p_kind text, p_days integer) RETURNS text LANGUAGE sql AS $$
  SELECT COALESCE(string_agg(ltrim(right(d.member_id::text, 12), '0'), ',' ORDER BY d.member_id), '')
  FROM public.automation_due('aaaaaaaa-0000-0000-0000-000000000001', p_kind, p_days) AS d $$;
CREATE FUNCTION test.row(p_kind text, p_n integer) RETURNS public.automation_deliveries LANGUAGE sql SECURITY DEFINER AS $$
  SELECT d FROM public.automation_deliveries AS d WHERE d.kind = p_kind AND d.member_id = test.mid(p_n) ORDER BY d.created_at DESC, d.period_key DESC LIMIT 1 $$;
CREATE FUNCTION test.build() RETURNS integer LANGUAGE sql SECURITY DEFINER AS $$ SELECT public.automation_build('aaaaaaaa-0000-0000-0000-000000000001') $$;
CREATE FUNCTION test.save(p_kind text, p_days integer, p_via text[] DEFAULT ARRAY['email', 'app', 'staff'], p_on boolean DEFAULT true, p_en text DEFAULT NULL, p_ar text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql AS $$ SELECT public.automation_rule_save(p_kind, p_on, p_days, p_via, p_en, p_ar) $$;

-- --------------------------------------------------------------------------
-- 1. Who is due
-- --------------------------------------------------------------------------
SELECT test.person(1, current_date + 7), test.person(2, current_date + 8), test.person(3, current_date), test.person(4, current_date + 3, p_status => 'suspended'),
       test.person(5, current_date - 3), test.person(6, current_date - 2, p_status => 'expired'), test.person(7, current_date - 10, p_status => 'expired'),
       test.person(8, current_date - 11), test.person(9, current_date - 5, p_status => 'gone'), test.person(10, current_date + 2), test.person(11, current_date + 2);
UPDATE public.members SET cancel_at = current_date + 2 WHERE id = test.mid(10);
UPDATE public.members SET reminders_ok = false WHERE id = test.mid(11);
SELECT test.ok(test.due('renewal', 7) = '1,3', 'renewal: from seven days before to the last day; not frozen, leaving or opted out');
SELECT test.ok(test.due('expired', 3) = '5,7', 'expired: from three days after, for a week; not somebody who cancelled');
DELETE FROM public.members;

SELECT test.person(1, NULL, p_more => jsonb_build_object('date_of_birth', to_char(current_date, '"1990"-MM-DD'))),
       test.person(2, NULL, p_more => jsonb_build_object('date_of_birth', (current_date + 1 - interval '30 years')::date)),
       test.person(3, NULL, p_more => '{"date_of_birth": "not a date"}'), test.person(4, NULL, p_more => '{"date_of_birth": "1990-13-45"}'),
       test.person(5, current_date - 1, p_more => jsonb_build_object('date_of_birth', to_char(current_date, '"1990"-MM-DD')));
SELECT test.ok(test.due('birthday', 0) = '1', 'birthday: on the day, current members, and a bad date is nobody''s');
SELECT test.ok(test.due('birthday', 1) = '1,2', 'birthday: or a day before');
SELECT test.ok(public.automation_birthday('2000-02-29', 2027) = '2027-02-28' AND public.automation_birthday('2000-02-29', 2028) = '2028-02-29', 'a leap-day birthday is kept every year');
SELECT test.ok(public.automation_birthday('2001-02-30', 2027) IS NULL AND public.automation_birthday(NULL, 2027) IS NULL, 'a date that does not exist is none');
DELETE FROM public.members;

SELECT test.person(1, NULL, current_date), test.person(2, NULL, current_date - 7), test.person(3, NULL, current_date - 8),
       test.person(4, NULL, current_date, '{"imported": true}'), test.person(5, NULL, current_date + 3);
SELECT test.ok(test.due('welcome', 0) = '1,2', 'welcome: from the day they join, for a week; not imported people or ones yet to start');
SELECT test.ok(test.due('welcome', 2) = '2,3', 'welcome: or some days later');
DELETE FROM public.members;

-- Attendance: 1 and 2 last came 14 and 13 days ago, 3 thirty, 4 never but joined 20 days
-- ago, 5 has a class booked, 6 is just back from a freeze.
SELECT test.person(n, NULL, CASE n WHEN 4 THEN current_date - 20 ELSE current_date - 200 END) FROM generate_series(1, 6) AS n;
INSERT INTO public.attendance_events (tenant_id, member_id, external_event_id, method, direction, status, occurred_at)
SELECT 'aaaaaaaa-0000-0000-0000-000000000001', test.mid(x.n), x.n || '-' || x.ago, 'staff', 'check_in', 'accepted', now() - make_interval(days => x.ago)
FROM (VALUES (1, 14), (2, 13), (3, 30), (3, 90), (5, 15), (6, 20)) AS x(n, ago);
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity, status) VALUES
  ('c0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Yoga', 'd0000000-0000-0000-0000-000000000001', now() + interval '1 day', now() + interval '25 hours', 10, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'Spin', 'd0000000-0000-0000-0000-000000000001', now() + interval '2 days', now() + interval '49 hours', 10, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'Box', 'd0000000-0000-0000-0000-000000000001', now() + interval '1 day', now() + interval '25 hours', 10, 'cancelled');
INSERT INTO public.class_bookings (tenant_id, class_id, member_id, status, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', test.mid(5), 'booked', now() - interval '3 days'),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', test.mid(1), 'cancelled', now() - interval '3 days'),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003', test.mid(2), 'booked', now() - interval '3 days');
INSERT INTO public.member_status_history (tenant_id, member_id, event, effective_on) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', test.mid(6), 'unfrozen', current_date - 2);
SELECT test.ok(test.due('inactive', 14) = '1,4', 'inactive: two weeks away, for two weeks; not with a class booked or just back from a freeze');
INSERT INTO public.class_bookings (tenant_id, class_id, member_id, status, created_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', test.mid(4), 'booked', now()),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000002', test.mid(4), 'booked', now() - interval '3 days');
SELECT test.ok(test.due('class_reminder', 1) = '5', 'class: the day before; not a cancelled class or booking, nor one booked that same day');
SELECT test.ok(test.due('class_reminder', 2) = '4,5', 'class: or two days before');
DELETE FROM public.classes; DELETE FROM public.members;

SELECT test.person(n, NULL) FROM generate_series(1, 4) AS n;
INSERT INTO public.invoices (tenant_id, member_id, status, due_date, amount, total, paid_amount, currency) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', test.mid(1), 'pending', current_date - 3, 20, 22, 2, 'BHD'),
  ('aaaaaaaa-0000-0000-0000-000000000001', test.mid(1), 'overdue', current_date - 60, 5.5, NULL, 0, 'BHD'),
  ('aaaaaaaa-0000-0000-0000-000000000001', test.mid(2), 'pending', current_date - 2, 20, 20, 0, 'BHD'),
  ('aaaaaaaa-0000-0000-0000-000000000001', test.mid(3), 'paid', current_date - 5, 20, 20, 20, 'BHD'),
  ('aaaaaaaa-0000-0000-0000-000000000001', test.mid(4), 'draft', current_date - 5, 20, 20, 0, 'BHD');
SELECT test.ok(test.due('overdue_invoice', 3) = '1', 'invoice: three days late; not paid ones or drafts');
SELECT test.ok((SELECT amount = 25.5 AND currency = 'BHD' FROM public.automation_due('aaaaaaaa-0000-0000-0000-000000000001', 'overdue_invoice', 3)), 'invoice: everything they still owe, after part payments');
SELECT test.expect_err($q$SELECT * FROM public.automation_due('aaaaaaaa-0000-0000-0000-000000000001', 'nonsense', 1)$q$, '22023', NULL, 'an unknown kind');

-- --------------------------------------------------------------------------
-- 2. Settings: admins only, checked, nothing on by itself
-- --------------------------------------------------------------------------
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.put('s', public.automation_settings());
SELECT test.ok(jsonb_array_length(test.v('s') -> 'rules') = 7 AND NOT test.v('s') @> '{"rules": [{"enabled": true}]}', 'seven automations, all off');
SELECT test.ok(test.v('s') -> 'email_ready' = 'false', 'email is not available until the sender says so');
SELECT test.ok(public.automation_due_count('overdue_invoice', 3) = 1, 'how many it would be about');
SELECT test.expect_err($q$SELECT public.automation_due_count('renewal', 0)$q$, '22023', 'out of range', 'days below the limit');
SELECT test.expect_err($q$SELECT test.save('renewal', 61)$q$, '22023', 'out of range', 'days above the limit');
SELECT test.expect_err($q$SELECT test.save('renewal', NULL)$q$, '22023', 'out of range', 'no days');
SELECT test.expect_err($q$SELECT test.save('spam', 1)$q$, '22023', 'Unknown', 'an unknown automation');
SELECT test.expect_err($q$SELECT test.save('renewal', 7, '{}')$q$, '22023', 'at least one way', 'no way to send it');
SELECT test.expect_err($q$SELECT test.save('renewal', 7, ARRAY['sms'])$q$, '22023', 'at least one way', 'a way we do not have');
SELECT test.expect_err($q$SELECT test.save('renewal', 7, p_en => 'You owe {amount}')$q$, '22023', 'field', 'a field this message has no value for');
SELECT test.expect_err($q$SELECT test.save('renewal', 7, p_ar => 'مرحبًا {الاسم}')$q$, '22023', 'field', 'an unknown field, in either language');
SELECT test.expect_err($q$SELECT test.save('renewal', 7, p_en => repeat('a', 601))$q$, '22023', 'too long', 'a message that is too long');
SELECT test.expect_err($q$SELECT count(*) FROM public.automation_rules$q$, '42501', NULL, 'the rules table is closed');
SELECT test.expect_err($q$SELECT count(*) FROM public.automation_deliveries$q$, '42501', NULL, 'the messages table is closed');
SELECT test.expect_err($q$SELECT count(*) FROM public.automation_status$q$, '42501', NULL, 'the status table is closed');
SELECT test.put('s', test.save('overdue_invoice', 3, p_en => v ->> 'default_en', p_ar => 'لديك {amount}')) FROM jsonb_array_elements(test.v('s') -> 'rules') AS v WHERE v ->> 'kind' = 'overdue_invoice';
RESET ROLE;
SELECT test.ok((SELECT template_en IS NULL AND template_ar = 'لديك {amount}' FROM public.automation_rules), 'MTDRB''s own words are not copied into the rule');
SELECT test.ok(test.v('s') @> '{"rules": [{"kind": "overdue_invoice", "enabled": true, "template_ar": "لديك {amount}"}]}', 'and the answer is the new settings');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.expect_err($q$SELECT test.save('renewal', 7)$q$, '42501', 'subscription', 'not without a plan');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_err($q$SELECT public.automation_settings()$q$, '42501', 'Only an admin', 'the front desk cannot read the settings');
SELECT test.expect_err($q$SELECT test.save('renewal', 7)$q$, '42501', 'Only an admin', 'nor change them');
SELECT test.expect_err($q$SELECT public.automation_due_count('renewal', 7)$q$, '42501', 'Only an admin', 'nor count with them');
RESET ROLE;

-- --------------------------------------------------------------------------
-- 3. The message, once per period
-- --------------------------------------------------------------------------
SELECT test.ok((test.row('overdue_invoice', 1)).status = 'todo' AND (test.row('overdue_invoice', 1)).channel = 'staff', 'without email or the app it waits for staff');
SELECT test.ok((test.row('overdue_invoice', 1)).body = 'Hi P1, this is Alpha Gym. A payment of 25.500 BHD has been due since '
  || public.automation_date_text(current_date - 3, 'en') || '. If you have already paid, please ignore this message.', 'the words, with BHD''s three decimals');
SELECT test.ok(test.build() = 0 AND (SELECT count(*) = 1 FROM public.automation_deliveries), 'running it again adds nothing');
UPDATE public.members SET metadata = '{"language": "Arabic"}' WHERE id = test.mid(1);
SELECT test.ok(test.build() = 0 AND (test.row('overdue_invoice', 1)).body = 'لديك 25.500 BHD' AND (test.row('overdue_invoice', 1)).language = 'ar', 'what is waiting follows the member''s language');
UPDATE public.invoices SET status = 'paid', paid_amount = 22 WHERE member_id = test.mid(1) AND due_date = current_date - 3;
SELECT test.ok(test.build() = 0 AND (test.row('overdue_invoice', 1)).status = 'expired', 'paid: it goes');
UPDATE public.invoices SET status = 'pending', paid_amount = 0 WHERE member_id = test.mid(1) AND due_date = current_date - 3;
SELECT test.ok(test.build() = 0, 'and the same invoice is never chased twice');
UPDATE public.gym_settings SET metadata = jsonb_set(metadata, '{general,gym_name}', '"Alpha Riyadh"') WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.ok(public.automation_business('aaaaaaaa-0000-0000-0000-000000000001') = 'Alpha Riyadh', 'the business goes by the name in its settings');
UPDATE public.gym_settings SET metadata = metadata #- '{general,gym_name}' WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.ok(public.automation_business('aaaaaaaa-0000-0000-0000-000000000001') = 'Alpha Riyadh', 'or the one customers see, which is the same (business_name_follows)');
UPDATE public.tenants SET name = 'Alpha Gym' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.ok(public.automation_date_text('2027-01-05', 'en') = '5 January 2027' AND public.automation_date_text('2027-01-05', 'ar') = '5 يناير 2027', 'dates in both languages');
SELECT test.ok(public.automation_days_text(1, 'en') = '1 day' AND public.automation_days_text(5, 'en') = '5 days' AND public.automation_days_text(1, 'ar') = 'يوم واحد'
  AND public.automation_days_text(2, 'ar') = 'يومين' AND public.automation_days_text(7, 'ar') = '7 أيام' AND public.automation_days_text(14, 'ar') = '14 يومًا', 'days in both languages');
SELECT test.ok(public.automation_words('Your membership ends', true) = 'Your package ends' AND public.automation_words('Your membership ends', false) = 'Your membership ends', 'a trainer''s words');
DELETE FROM public.invoices; DELETE FROM public.members;

-- --------------------------------------------------------------------------
-- 4. By email, through the sender
-- --------------------------------------------------------------------------
-- p1 has the app; p3's address is not one; p4 is Bravo's.
SELECT test.person(1, current_date + 5, p_user => '00000000-0000-0000-0000-0000000000c1'), test.person(2, current_date + 5), test.person(3, current_date + 5);
UPDATE public.members SET email = 'none' WHERE id = test.mid(3);
INSERT INTO public.branches (tenant_id, name, address, email) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Main', '1 Road', 'hello@alpha.dev');
SELECT test.ok(public.member_automations_claim(true) = '[]'::jsonb, 'the sender says it is ready');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok(test.save('renewal', 7) @> '{"email_ready": true}', 'and settings knows');
RESET ROLE;
SELECT test.ok((test.row('renewal', 1)).status = 'queued' AND (test.row('renewal', 1)).in_app AND (test.row('renewal', 2)).status = 'queued' AND NOT (test.row('renewal', 2)).in_app
  AND (test.row('renewal', 3)).status = 'todo', 'email for two, one of them also in the app, and staff for no address');
UPDATE public.members SET expiry_date = current_date + 100 WHERE id = test.mid(2);
SELECT test.put('c', public.member_automations_claim(true));
SELECT test.ok(jsonb_array_length(test.v('c')) = 1 AND test.v('c') @> '[{"to": "p1@a.dev", "business": "Alpha Gym", "reply_to": "hello@alpha.dev", "language": "en", "title": "Your membership ends soon"}]'
  AND (test.row('renewal', 2)).status = 'expired', 'the one who renewed in the meantime is not written to');
SELECT test.ok(public.member_automations_claim(true) = '[]'::jsonb, 'nothing is handed out twice');
SELECT public.member_automations_report((test.v('c') -> 0 ->> 'id')::uuid, 'later', 'busy');
SELECT test.ok((test.row('renewal', 1)).status = 'queued' AND (test.row('renewal', 1)).attempts = 0, 'later: it goes back, and is not a try');
SELECT test.ok(jsonb_array_length(public.member_automations_claim(true)) = 1, 'and is handed out again');
SELECT public.member_automations_report((test.v('c') -> 0 ->> 'id')::uuid, 'sent');
SELECT test.ok((test.row('renewal', 1)).status = 'sent' AND (test.row('renewal', 1)).sent_at IS NOT NULL, 'sent');
SELECT test.ok((SELECT count(*) = 1 FROM public.activities WHERE title = 'Reminder Sent' AND description = 'A reminder was sent to P1 X'), 'and noted, without what it said');
SELECT public.member_automations_report((test.v('c') -> 0 ->> 'id')::uuid, 'refused', 'late news');
SELECT test.ok((test.row('renewal', 1)).status = 'sent' AND test.build() = 0 AND public.member_automations_claim(true) = '[]'::jsonb, 'a late report changes nothing, and it is never sent again');

UPDATE public.members SET expiry_date = current_date + 6 WHERE id = test.mid(2);
SELECT test.ok(test.build() = 1, 'a new expiry date is a new period');
SELECT test.put('id', to_jsonb((test.row('renewal', 2)).id)) WHERE (test.row('renewal', 2)).period_key = (current_date + 6)::text;
SELECT public.member_automations_claim(true), public.member_automations_report((test.v('id') #>> '{}')::uuid, 'retry', 'HTTP 500');
SELECT test.ok((test.row('renewal', 2)).status = 'queued' AND (test.row('renewal', 2)).attempts = 1, 'a server error is tried again');
UPDATE public.members SET first_name = 'Changed' WHERE id = test.mid(2);
SELECT test.build();
SELECT test.ok((test.row('renewal', 2)).body LIKE 'Hi P2,%', 'with the same words');
-- Handed over and never reported: again after a quarter of an hour, three times in all.
SELECT public.member_automations_claim(true);
UPDATE public.automation_deliveries SET claimed_at = now() - interval '20 minutes' WHERE status = 'sending';
SELECT test.ok(jsonb_array_length(public.member_automations_claim(true)) = 1, 'a sender that vanished is replaced');
UPDATE public.automation_deliveries SET claimed_at = now() - interval '20 minutes' WHERE status = 'sending';
SELECT test.ok(public.member_automations_claim(true) = '[]'::jsonb, 'three tries at most');
SELECT public.member_automations_report((test.v('id') #>> '{}')::uuid, 'retry', 'HTTP 500');
SELECT test.ok((test.row('renewal', 2)).status = 'todo' AND (test.row('renewal', 2)).channel = 'staff' AND (test.row('renewal', 2)).error = 'HTTP 500', 'then staff have it');
DELETE FROM public.automation_deliveries WHERE status = 'expired';
UPDATE public.automation_deliveries SET status = 'sending', channel = 'email', created_at = now() - interval '21 hours' WHERE id = (test.v('id') #>> '{}')::uuid;
SELECT test.build();
SELECT test.ok((test.row('renewal', 2)).status = 'failed', 'one that may have arrived is given to nobody');
UPDATE public.automation_deliveries SET status = 'queued', channel = 'email' WHERE id = (test.v('id') #>> '{}')::uuid;
SELECT test.build();
SELECT test.ok((test.row('renewal', 2)).status = 'todo', 'one that never left in 20 hours is given to staff');
SELECT test.expect_err($q$SELECT public.member_automations_report(NULL, 'maybe')$q$, '22023', NULL, 'an unknown outcome');

-- By night nothing goes, and a sender that went quiet does not count as email.
SELECT test.ok(public.automation_awake('aaaaaaaa-0000-0000-0000-000000000001') AND NOT public.automation_awake('aaaaaaaa-0000-0000-0000-000000000001', now() + interval '9 hours')
  AND NOT public.automation_awake('aaaaaaaa-0000-0000-0000-000000000001', now() - interval '4 hours'), 'awake from nine to eight in the evening there');
UPDATE public.automation_status SET seen_at = now() - interval '4 hours';
SELECT test.ok(NOT public.automation_email_ready(), 'a sender silent for hours cannot send');
SELECT test.ok(public.member_automations_claim(false) = '[]'::jsonb AND NOT public.automation_email_ready(), 'nor one without its key');
SELECT test.person(5, current_date + 5, p_user => '00000000-0000-0000-0000-0000000000c2');
SELECT test.ok(test.build() = 1 AND (test.row('renewal', 5)).status = 'sent' AND (test.row('renewal', 5)).channel = 'app', 'without email, the app is enough');

-- --------------------------------------------------------------------------
-- 5. The job
-- --------------------------------------------------------------------------
CREATE SCHEMA vault;
CREATE TABLE vault.decrypted_secrets (name text PRIMARY KEY, decrypted_secret text);
CREATE SCHEMA net;
CREATE TABLE net.calls (url text, headers jsonb);
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000)
RETURNS bigint LANGUAGE sql AS $$ INSERT INTO net.calls VALUES ($1, $4); SELECT 1::bigint $$;
SELECT test.ok(NOT public.automation_call_sender(), 'no address, no call');
INSERT INTO vault.decrypted_secrets VALUES ('platform_alerts_url', 'https://elsewhere.test/hook');
SELECT test.ok(NOT public.automation_call_sender(), 'nor to an address that is not the alert function''s');
UPDATE vault.decrypted_secrets SET decrypted_secret = 'https://staging.test/functions/v1/platform-alerts';
INSERT INTO vault.decrypted_secrets VALUES ('platform_alerts_cron_secret', 'sesame');
SELECT test.person(6, current_date + 1);
SELECT test.ok(public.member_automations_run() = 1, 'the job finds the new one');
SELECT test.ok((SELECT url = 'https://staging.test/functions/v1/member-automations' AND headers ->> 'x-cron-secret' = 'sesame' FROM net.calls), 'and calls the function beside the alert one');
SELECT test.person(7, current_date + 1);
SELECT test.ok(public.member_automations_run() = 0, 'the lists are made once an hour');
SELECT test.ok((SELECT count(*) = 2 FROM net.calls), 'the sender is called each time');
UPDATE public.automation_status SET built_at = now() - interval '1 hour';
UPDATE public.gym_settings SET metadata = jsonb_set(metadata, '{general,timezone}', to_jsonb((SELECT z.name FROM pg_timezone_names AS z
  WHERE z.name LIKE 'Etc/GMT%' AND extract(hour FROM now() AT TIME ZONE z.name) IN (2, 3) LIMIT 1))) WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.ok(public.member_automations_run() = 0, 'nothing at night');
UPDATE public.gym_settings SET metadata = jsonb_set(metadata, '{general,timezone}', to_jsonb(test.noon()));
UPDATE public.automation_status SET built_at = now() - interval '1 hour';
INSERT INTO public.automation_deliveries (tenant_id, member_id, kind, period_key, channel, status, language, title, body, created_at)
VALUES ('aaaaaaaa-0000-0000-0000-000000000001', test.mid(7), 'renewal', 'old', 'staff', 'done', 'en', 't', 'b', now() - interval '401 days');
SELECT test.ok(public.member_automations_run() = 1, 'by day again');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.automation_deliveries WHERE period_key = 'old'), 'and messages older than 400 days go');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.platform_subscriptions SET status = 'cancelled', current_period_end = now() - interval '40 days' WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.person(8, current_date + 1);
SELECT test.ok(test.build() = 0, 'nothing without a plan');
UPDATE public.platform_subscriptions SET status = 'active', current_period_end = now() + interval '20 days' WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
-- The platform owner's switch: nothing is made or sent while it is off, and the gym is told.
UPDATE public.platform_switches SET enabled = false WHERE key = 'reminders';
SELECT test.ok(test.build() = 0, 'nothing is made while the owner has paused reminders');
UPDATE public.automation_deliveries SET status = 'queued', channel = 'email' WHERE id = (test.row('renewal', 7)).id;
SELECT test.ok(public.member_automations_claim(true) = '[]'::jsonb AND (test.row('renewal', 7)).status = 'queued', 'and what was waiting stays where it is');
SELECT public.member_automations_claim(false);
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok(public.automation_settings() ->> 'paused' = 'true', 'the settings screen says so');
RESET ROLE;
UPDATE public.platform_switches SET enabled = true WHERE key = 'reminders';
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT test.ok(test.build() = 1, 'and it goes on where it was');
SELECT set_config('request.jwt.claims', '', true);

-- --------------------------------------------------------------------------
-- 6. Follow-ups
-- --------------------------------------------------------------------------
DELETE FROM public.members;
SELECT test.person(1, current_date + 5), test.person(2, current_date + 6);
INSERT INTO public.invoices (tenant_id, member_id, status, due_date, amount, currency) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', test.mid(1), 'pending', current_date - 4, 20, 'BHD');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok((public.followups_list() ->> 'total')::integer = 3, 'the admin sees all three, made on opening');
SELECT test.ok(public.followups_waiting() = 3, 'and their number');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.put('l', public.followups_list());
SELECT test.ok((test.v('l') ->> 'total')::integer = 2 AND public.followups_waiting() = 2 AND NOT test.v('l') @> '{"items": [{"kind": "overdue_invoice"}]}', 'someone who may not see invoices is not told of them');
SELECT test.ok(test.v('l') @> '{"active_rules": 2, "items": [{"name": "P1 X", "phone": "+97330000000", "kind": "renewal", "language": "en"}]}', 'who, how and what');
SELECT test.expect_err(format('SELECT public.followup_done(%L)', (test.row('overdue_invoice', 1)).id), 'P0002', NULL, 'nor can they deal with one');
SELECT public.followup_done((test.row('renewal', 1)).id);
SELECT test.ok((test.row('renewal', 1)).status = 'done' AND (test.row('renewal', 1)).handled_by = '00000000-0000-0000-0000-0000000000a2', 'sent by hand, by whom');
SELECT test.expect_err(format('SELECT public.followup_done(%L)', (test.row('renewal', 1)).id), '55000', 'colleague', 'a second colleague is told');
SELECT public.followup_done((test.row('renewal', 2)).id, false);
SELECT test.ok((test.row('renewal', 2)).status = 'skipped' AND (public.followups_list() ->> 'total')::integer = 0, 'skipped, and the list is empty');
SELECT test.ok((SELECT count(*) = 2 AND bool_and((i ->> 'can_undo')::boolean) FROM jsonb_array_elements(public.followups_list('history') -> 'items') AS i), 'both are in the history');
SELECT public.followup_undo((test.row('renewal', 2)).id);
SELECT test.ok((test.row('renewal', 2)).status = 'todo' AND public.followups_waiting() = 1, 'put back');
SELECT test.expect_err(format('SELECT public.followup_undo(%L)', (test.row('renewal', 2)).id), '55000', NULL, 'only once');
SELECT test.expect_err($q$SELECT public.followups_list('all')$q$, '22023', NULL, 'an unknown list');
RESET ROLE;
UPDATE public.automation_deliveries SET sent_at = now() - interval '2 days' WHERE id = (test.row('renewal', 1)).id;
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.expect_err(format('SELECT public.followup_undo(%L)', (test.row('renewal', 1)).id), '55000', NULL, 'not after a day');
SELECT test.save('renewal', 7, p_on => false);
SELECT test.ok(public.followups_waiting() = 1 AND (test.row('renewal', 2)).id IS NULL, 'turned off: what was waiting goes');
SELECT test.save('renewal', 7);
SELECT test.ok((test.row('renewal', 2)).status = 'todo' AND (test.row('renewal', 1)).status = 'done', 'on again: it is back, and the one sent is not');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok((public.followups_list() ->> 'total')::integer = 0 AND (public.followups_list('history') ->> 'total')::integer = 0, 'another gym sees none of it');
SELECT test.expect_err(format('SELECT public.followup_done(%L)', (test.row('renewal', 2)).id), 'P0002', NULL, 'nor can it touch one');
SELECT test.become('00000000-0000-0000-0000-0000000000a3');
SELECT test.expect_err($q$SELECT public.followups_list()$q$, '42501', 'manage members', 'not a coach');
SELECT test.become('00000000-0000-0000-0000-0000000000a4');
SELECT test.expect_err($q$SELECT public.followups_waiting()$q$, '42501', 'manage members', 'nor a cashier');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err($q$SELECT public.followups_list()$q$, '42501', NULL, 'nor a customer');
RESET ROLE;

-- --------------------------------------------------------------------------
-- 7. The member's say, and their inbox
-- --------------------------------------------------------------------------
DELETE FROM public.members;
SELECT test.person(1, current_date + 5, p_user => '00000000-0000-0000-0000-0000000000c1'), test.person(2, current_date + 5, p_user => '00000000-0000-0000-0000-0000000000c2'), test.person(3, current_date + 5);
SELECT test.build();
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.put('i', public.portal_inbox());
SELECT test.ok(test.v('i') @> '{"unread": 1, "messages": [{"business": "Alpha Gym", "kind": "renewal", "read": false}], "reminders": [{"business": "Alpha Gym", "on": true}]}'
  AND jsonb_array_length(test.v('i') -> 'messages') = 1, 'their own message, unread');
SELECT public.portal_inbox_read(ARRAY[(test.row('renewal', 2)).id]);
SELECT test.ok((test.row('renewal', 2)).read_at IS NULL AND (public.portal_inbox() ->> 'unread')::integer = 1, 'nobody reads another person''s message');
SELECT public.portal_inbox_read();
SELECT test.ok((public.portal_inbox() ->> 'unread')::integer = 0, 'read');
SELECT test.ok(public.portal_export() #> '{businesses,memberships,0}' @> '{"reminders_on": true, "messages": [{"title": "Your membership ends soon", "sent_by": "app"}]}', 'and in their own copy of their data');
SELECT test.expect_err(format('SELECT public.portal_reminders_set(%L, false)', test.mid(2)), 'P0002', NULL, 'nobody changes another person''s reminders');
SELECT test.expect_err(format('SELECT public.portal_reminders_set(%L, NULL)', test.mid(1)), '22023', NULL, 'on or off');
SELECT public.portal_reminders_set(test.mid(1), false);
SELECT test.ok(public.portal_inbox() #> '{reminders,0,on}' = 'false', 'off');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_err(format('UPDATE public.members SET reminders_ok = true WHERE id = %L', test.mid(1)), '42501', 'themselves', 'staff cannot turn it back on');
UPDATE public.members SET reminders_ok = false WHERE id = test.mid(3);
SELECT test.ok((SELECT reminders_off_by = 'staff' FROM public.members WHERE id = test.mid(3)), 'they can turn it off for someone who asks');
UPDATE public.members SET reminders_off_by = NULL WHERE id = test.mid(1);
SELECT test.ok((SELECT reminders_off_by = 'member' FROM public.members WHERE id = test.mid(1)), 'and cannot pretend it was not the member');
SELECT test.ok((public.followups_list() ->> 'total')::integer = 0, 'p3''s follow-up went with it');
UPDATE public.members SET reminders_ok = true WHERE id = test.mid(3);
SELECT test.ok((SELECT reminders_ok AND reminders_off_by IS NULL FROM public.members WHERE id = test.mid(3)), 'and on again');
RESET ROLE;
SELECT test.ok((test.row('renewal', 3)).status = 'expired', 'without another copy');
SELECT test.put('id', to_jsonb((test.row('renewal', 2)).id));
SELECT test.become_anon();
SELECT test.ok(public.member_reminders_link((test.v('id') #>> '{}')::uuid) = '{"business": "Alpha Gym", "on": true}', 'the link in an email names the gym and nothing about the person');
SELECT test.ok(public.member_reminders_link((test.v('id') #>> '{}')::uuid, false) ->> 'on' = 'false', 'turns them off');
SELECT test.ok(public.member_reminders_link('00000000-0000-0000-0000-00000000dead', false) IS NULL, 'a made-up link does nothing');
SELECT test.expect_err($q$SELECT public.portal_inbox()$q$, '42501', NULL, 'an inbox needs a sign-in');
RESET ROLE;
SELECT test.ok((SELECT NOT reminders_ok AND reminders_off_by = 'member' FROM public.members WHERE id = test.mid(2)), 'as the member''s own choice');
DO $$ BEGIN FOR i IN 1..19 LOOP PERFORM public.member_reminders_link((test.v('id') #>> '{}')::uuid, false); END LOOP; END $$;
SELECT test.expect_err($q$SELECT public.member_reminders_link((test.v('id') #>> '{}')::uuid, true)$q$, '54000', NULL, 'and not over and over');

-- --------------------------------------------------------------------------
-- 8. Who can call what
-- --------------------------------------------------------------------------
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('automation_settings', 'automation_due_count', 'automation_rule_save', 'followups_list', 'followups_waiting', 'followup_done', 'followup_undo', 'portal_inbox', 'portal_inbox_read', 'portal_reminders_set')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE'))
), 'the entry points are for signed-in people only');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
    AND (p.proname LIKE 'automation\_%' OR p.proname LIKE 'member\_automations%' OR p.proname IN ('followup_tenant', 'followup_row', 'member_reminders_set', 'members_reminders_guard'))
    AND p.proname NOT IN ('automation_settings', 'automation_due_count', 'automation_rule_save')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
), 'the helpers, the job and the sender''s functions are not for the browser');
SELECT test.ok(has_function_privilege('service_role', 'public.member_automations_claim(boolean, integer)', 'EXECUTE') AND has_function_privilege('service_role', 'public.member_automations_report(uuid, text, text)', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'public.member_automations_run()', 'EXECUTE'), 'the sender takes and reports, and does not run the job');
DELETE FROM public.tenants WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.automation_deliveries) AND NOT EXISTS (SELECT 1 FROM public.automation_rules), 'it all goes with the gym');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
