-- Tests for 20270120090000_phone_notifications.sql: who is told what, that nobody is told
-- about their own doing or about a business they may not see, the wording, the list, phones
-- and switched-off groups, quiet hours, and the sender's claim, report and receipts.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/phone_notifications.test.sql
-- Everything runs in one transaction that is rolled back.

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO PUBLIC;
CREATE TABLE test.counter (n integer NOT NULL);
INSERT INTO test.counter VALUES (0);
GRANT ALL ON test.counter TO PUBLIC;
CREATE TABLE test.ids (k text PRIMARY KEY, v uuid);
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

CREATE FUNCTION test.become(p_user uuid, p_ai boolean DEFAULT false) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', (jsonb_build_object(
    'sub', p_user, 'role', 'authenticated', 'aal', 'aal1',
    'email', (SELECT email FROM auth.users WHERE id = p_user)
  ) || CASE WHEN p_ai THEN '{"client_id": "an-ai-app"}'::jsonb ELSE '{}'::jsonb END)::text, true);
  SET LOCAL ROLE authenticated;
END;
$$;

-- The database itself: what a scheduled job sees.
CREATE FUNCTION test.system() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
END;
$$;

CREATE FUNCTION test.u(p_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-0000-0000-0000000000' || p_k)::uuid $$;
CREATE FUNCTION test.id(p_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT v FROM test.ids WHERE k = p_k $$;
-- What somebody was told, newest last: "kind" or "kind|title|body".
-- The order they were made in: everything here happens at the same now().
ALTER TABLE public.app_notices ADD COLUMN test_seq bigserial;
CREATE FUNCTION test.told(p_user text, p_full boolean DEFAULT false) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT COALESCE(string_agg(CASE WHEN p_full THEN n.kind || '|' || n.title_en || '|' || n.body_en ELSE n.kind END, ',' ORDER BY n.dedupe_key ~ ':[0-9.]+$', n.test_seq), '')
  FROM public.app_notices AS n WHERE n.user_id = test.u(p_user) $$;
CREATE FUNCTION test.arabic(p_user text) RETURNS text LANGUAGE sql SECURITY DEFINER AS $$
  SELECT string_agg(n.title_ar || '|' || n.body_ar, ',') FROM public.app_notices AS n WHERE n.user_id = test.u(p_user) $$;
CREATE FUNCTION test.clear() RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ DELETE FROM public.app_notices $$;

-- --------------------------------------------------------------------------
-- Fixtures
--   Alpha Gym: a1 admin, a2 front desk (custom role: members.manage), a3 coach Tara (her
--     trainer record has her email), a4 till (custom role: pos.use only).
--   Coach Ali: b1, a personal trainer. Customers: c1 Sara, c2 Omar, c3 Lina.
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email) VALUES
  (test.u('a1'), 'admin@alpha.dev'), (test.u('a2'), 'desk@alpha.dev'), (test.u('a3'), 'tara@alpha.dev'), (test.u('a4'), 'till@alpha.dev'),
  (test.u('b1'), 'ali@coach.dev'), (test.u('c1'), 'sara@mail.dev'), (test.u('c2'), 'omar@mail.dev'), (test.u('c3'), 'lina@mail.dev');
INSERT INTO public.tenants (id, name, kind) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Gym', 'gym'), ('bbbbbbbb-0000-0000-0000-000000000001', 'Coach Ali', 'trainer');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  (test.u('a1'), 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'), (test.u('a2'), 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  (test.u('a3'), 'aaaaaaaa-0000-0000-0000-000000000001', 'trainer'), (test.u('a4'), 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  (test.u('b1'), 'bbbbbbbb-0000-0000-0000-000000000001', 'admin');
INSERT INTO public.gym_settings (tenant_id, currency, metadata)
SELECT t.id, 'BHD', '{"general": {"timezone": "Asia/Bahrain"}}'::jsonb FROM public.tenants AS t;
SELECT test.system();
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'active', 'pro', 25, 'USD', 'apple', 'rc_a', now() + interval '20 days'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'active', 'pro', 13, 'USD', 'apple', 'rc_b', now() + interval '20 days');
INSERT INTO public.trainers (id, tenant_id, first_name, last_name, email) VALUES
  ('d0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Tara', 'Coach', ' Tara@Alpha.dev '),
  ('d0000000-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000001', 'Ali', 'Coach', 'ali@coach.dev'),
  ('d0000000-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001', 'Nadia', 'No login', 'nadia@alpha.dev');
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, trainer_id, user_id) VALUES
  ('11111111-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-000000000001', 'Sara', 'Ahmed', 'sara@mail.dev', 'Gold', current_date - 30, 'active', 'active', 'd0000000-0000-0000-0000-000000000001', test.u('c1')),
  ('11111111-0000-0000-0000-0000000000c2', 'aaaaaaaa-0000-0000-0000-000000000001', 'Omar', '', 'omar@mail.dev', 'Gold', current_date - 30, 'active', 'active', NULL, test.u('c2')),
  ('11111111-0000-0000-0000-0000000000f9', 'aaaaaaaa-0000-0000-0000-000000000001', 'No', 'App', 'noapp@mail.dev', 'Gold', current_date - 30, 'active', 'active', NULL, NULL),
  ('22222222-0000-0000-0000-0000000000c3', 'bbbbbbbb-0000-0000-0000-000000000001', 'Lina', 'Hassan', 'lina@mail.dev', 'PT', current_date - 30, 'active', 'active', 'd0000000-0000-0000-0000-000000000002', NULL);
SELECT test.become(test.u('a1'));
INSERT INTO test.ids SELECT 'desk', (public.staff_role_save(NULL, 'Front desk', 'employee', ARRAY['members.manage']) ->> 'id')::uuid
  UNION ALL SELECT 'till', (public.staff_role_save(NULL, 'Cashier', 'employee', ARRAY['pos.use']) ->> 'id')::uuid;
SELECT public.staff_set_role(test.u('a2'), 'employee', test.id('desk'));
SELECT public.staff_set_role(test.u('a4'), 'employee', test.id('till'));
SELECT test.system();
-- Monday 4 January 2100 at 18:00 in Bahrain, and one two hours from now.
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity, status) VALUES
  ('c0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Yoga', 'd0000000-0000-0000-0000-000000000001', '2100-01-04 15:00+00', '2100-01-04 16:00+00', 1, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'Box', 'd0000000-0000-0000-0000-000000000001', now() + interval '2 hours', now() + interval '3 hours', 5, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000003', 'bbbbbbbb-0000-0000-0000-000000000001', 'PT session', 'd0000000-0000-0000-0000-000000000002', '2100-01-04 15:00+00', '2100-01-04 16:00+00', 1, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001', 'Core', 'd0000000-0000-0000-0000-000000000004', '2100-01-05 15:00+00', '2100-01-05 16:00+00', 5, 'scheduled');
CREATE FUNCTION test.k(p_n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('c0000000-0000-0000-0000-00000000000' || p_n)::uuid $$;
CREATE FUNCTION test.m(p_k text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT (CASE WHEN p_k = 'c3' THEN '22222222' ELSE '11111111' END || '-0000-0000-0000-0000000000' || p_k)::uuid $$;
CREATE FUNCTION test.booking(p_class integer, p_member text) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS $$
  SELECT b.id FROM public.class_bookings AS b WHERE b.class_id = test.k(p_class) AND b.member_id = test.m(p_member) $$;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.app_notices), 'setting up a gym tells nobody anything');

-- --------------------------------------------------------------------------
-- 1. Who sees what
-- --------------------------------------------------------------------------
SELECT test.ok(public.notice_staff('aaaaaaaa-0000-0000-0000-000000000001', 'lead') @> ARRAY[test.u('a1'), test.u('a2')]
  AND cardinality(public.notice_staff('aaaaaaaa-0000-0000-0000-000000000001', 'lead')) = 2, 'enquiries: the admin and the front desk, not the coach or the till');
SELECT test.ok(public.notice_allowed(test.u('a3'), 'client_booked', 'aaaaaaaa-0000-0000-0000-000000000001')
  AND NOT public.notice_allowed(test.u('a4'), 'client_booked', 'aaaaaaaa-0000-0000-0000-000000000001')
  AND public.notice_allowed(test.u('a4'), 'task', 'aaaaaaaa-0000-0000-0000-000000000001'), 'bookings need classes or members; a task is for anyone');
SELECT test.ok(NOT public.notice_allowed(test.u('b1'), 'lead', 'aaaaaaaa-0000-0000-0000-000000000001') AND NOT public.notice_allowed(test.u('c1'), 'lead', 'aaaaaaaa-0000-0000-0000-000000000001'),
  'nobody hears about another business');
SELECT test.ok(public.notice_allowed(test.u('c1'), 'booked', 'aaaaaaaa-0000-0000-0000-000000000001') AND public.notice_allowed(test.u('a3'), 'booked', 'bbbbbbbb-0000-0000-0000-000000000001')
  AND NOT public.notice_allowed(test.u('c1'), 'no_such_kind', NULL), 'a customer''s are their own, also when they work somewhere');
SELECT test.ok(public.notice_coach('aaaaaaaa-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001') = ARRAY[test.u('a3')], 'a coach is found by the email on their record');
UPDATE public.trainers SET metadata = jsonb_build_object('user_id', test.u('a1')) WHERE id = 'd0000000-0000-0000-0000-000000000001';
SELECT test.ok(public.notice_coach('aaaaaaaa-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001') = ARRAY[test.u('a1')], 'or by the login it is linked to, which wins');
UPDATE public.trainers SET metadata = '{}' WHERE id = 'd0000000-0000-0000-0000-000000000001';
INSERT INTO public.trainers (id, tenant_id, first_name, last_name, email) VALUES ('d0000000-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'Tara', 'Again', 'tara@alpha.dev');
SELECT test.ok(public.notice_coach('aaaaaaaa-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000001') = '{}', 'two records with one email are nobody''s');
DELETE FROM public.trainers WHERE id = 'd0000000-0000-0000-0000-000000000003';
SELECT test.ok(public.notice_coach('bbbbbbbb-0000-0000-0000-000000000001', NULL) = ARRAY[test.u('b1')], 'a personal trainer''s business is its owner');
SELECT test.ok(public.notice_person('Sara', 'Ahmed') = 'Sara A.' AND public.notice_person(' Omar ', '') = 'Omar' AND public.notice_person(NULL, NULL) = '', 'a first name and a letter');
SELECT test.ok(public.notice_when('aaaaaaaa-0000-0000-0000-000000000001', '2100-01-04 15:00+00', 'en') = 'Monday 4 January, 18:00'
  AND public.notice_when('aaaaaaaa-0000-0000-0000-000000000001', '2100-01-04 15:00+00', 'ar') = 'الاثنين 4 يناير، 18:00', 'times are the business''s');

-- --------------------------------------------------------------------------
-- 2. Bookings
-- --------------------------------------------------------------------------
-- The coach books Sara; Omar waits; Sara gives the place up and it goes to Omar.
SELECT test.become(test.u('a3'));
SELECT public.class_staff_book(test.k(1), test.m('c1'));
SELECT test.ok(test.told('c1', true) = 'booked|You are booked|Alpha Gym booked you in: Yoga, Monday 4 January, 18:00.', 'booked by the gym: the member hears it');
SELECT test.ok(test.arabic('c1') = 'لديك حجز جديد|حجز جديد لدى Alpha Gym: Yoga، الاثنين 4 يناير، 18:00.', 'in Arabic too');
SELECT test.ok(test.told('a3') = '' AND test.told('a1') = '', 'the coach who did it does not, nor does the front office');
SELECT public.class_waitlist_add(test.k(1), test.m('c2'));
SELECT test.clear();
SELECT test.become(test.u('c1'));
SELECT public.portal_cancel_booking(test.booking(1, 'c1'));
SELECT test.ok(test.told('a3', true) = 'client_cancelled|Booking cancelled|Sara A.: Yoga, Monday 4 January, 18:00.', 'the class''s coach hears who dropped out');
SELECT test.ok(test.told('c2', true) = 'place_free|You have a place|You got a place from the waitlist: Yoga, Monday 4 January, 18:00.', 'and whoever was waiting hears they are in');
SELECT test.ok(test.told('c1') = '' AND test.told('a1') = '' AND test.told('a2') = '', 'and nobody else does');
SELECT test.clear();

-- Booking and dropping, by the member.
SELECT public.portal_book_class(test.m('c1'), test.k(4));
SELECT test.ok(test.told('a1') = '' AND test.told('a3') = '', 'a class whose coach has no login: nobody to tell');
SELECT public.portal_book_class(test.m('c1'), test.k(2));
SELECT test.ok(test.told('a3') = 'client_booked', 'booked in the app: the coach');
SELECT public.portal_cancel_booking(test.booking(2, 'c1'));
SELECT test.ok(test.told('a3') = '', 'dropped again before anyone was told: there is nothing to tell');
SELECT public.portal_book_class(test.m('c1'), test.k(2));
SELECT test.system();
UPDATE public.app_notices SET push = 'sent';
SELECT test.become(test.u('c1'));
SELECT public.portal_cancel_booking(test.booking(2, 'c1'));
SELECT test.ok(test.told('a3') = 'client_booked,client_cancelled', 'dropped after they were told: they are told that too');
SELECT test.system();
UPDATE public.gym_settings SET metadata = metadata || '{"booking": {"cancel_hours": 5}}' WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.clear();
SELECT test.become(test.u('c2'));
SELECT public.portal_book_class(test.m('c2'), test.k(2));
SELECT test.system();
UPDATE public.app_notices SET read_at = now();
SELECT test.become(test.u('c2'));
SELECT public.portal_cancel_booking(test.booking(2, 'c2'));
SELECT test.ok(test.told('a3', true) LIKE '%client_cancelled|Late cancellation|Omar: Box, %', 'a late one says so');
SELECT test.clear();

-- At the door, and changes of mind at the desk.
SELECT test.become(test.u('a3'));
SELECT public.class_staff_book(test.k(2), test.m('c1'), true);
SELECT test.ok(test.told('c1') = '', 'checked in at the door: they are standing there');
SELECT public.class_staff_book(test.k(4), test.m('c2'));
SELECT public.class_booking_set_status(test.booking(4, 'c2'), 'cancelled');
SELECT test.ok(test.told('c2') = '', 'booked and taken out again in a moment: no word of it');
SELECT public.class_booking_set_status(test.booking(4, 'c1'), 'cancelled');
SELECT test.ok(test.told('c1', true) = 'booking_cancelled|Booking cancelled|Alpha Gym cancelled your booking: Core, Tuesday 5 January, 18:00.', 'taken out by the gym: the member hears it');
SELECT public.class_staff_book(test.k(4), test.m('f9'));
SELECT test.ok((SELECT count(*) FROM public.my_notices('en')) = 1 AND test.told('a3') = '', 'a member without the app is nobody to tell');
SELECT test.clear();

-- The class itself.
SELECT test.become(test.u('a1'));
UPDATE public.classes SET start_time = '2100-01-04 16:00+00', end_time = '2100-01-04 17:00+00' WHERE id = test.k(1);
SELECT test.ok(test.told('c2', true) = 'class_moved|New time|Yoga is now on Monday 4 January, 19:00.', 'another time: whoever is booked hears it');
UPDATE public.classes SET start_time = '2100-01-04 17:00+00', end_time = '2100-01-04 18:00+00' WHERE id = test.k(1);
SELECT test.ok(test.told('c2', true) = 'class_moved|New time|Yoga is now on Monday 4 January, 20:00.', 'changed twice in a row: only the last');
UPDATE public.classes SET room = 'B', name = 'Yoga' WHERE id = test.k(1);
SELECT test.ok(test.told('c2') = 'class_moved' AND test.told('c1') = '', 'another room is not another time');
SELECT test.clear();
UPDATE public.classes SET status = 'cancelled' WHERE id = test.k(1);
SELECT test.ok(test.told('c2', true) = 'class_cancelled|Class cancelled|Yoga, Monday 4 January, 20:00, is not taking place.', 'called off: whoever was booked hears it');
UPDATE public.classes SET status = 'scheduled' WHERE id = test.k(1);
SELECT test.ok(test.told('c2') = '', 'put back at once: no word of it');
UPDATE public.classes SET status = 'cancelled' WHERE id = test.k(1);
SELECT test.system();
UPDATE public.app_notices SET push = 'sent';
SELECT test.become(test.u('a1'));
UPDATE public.classes SET status = 'scheduled' WHERE id = test.k(1);
SELECT test.ok(test.told('c2') = 'class_cancelled,class_back', 'put back later: they hear their place is there again');
SELECT test.clear();
-- A freeze gives places back: the freeze is the news, not each place.
UPDATE public.classes SET start_time = now() + interval '3 days', end_time = now() + interval '3 days 1 hour' WHERE id = test.k(1);
SELECT test.clear();
SELECT public.member_freeze(test.m('c2'), current_date, current_date + 10, 'travel');
SELECT test.ok(test.told('c2') = '', 'a freeze does not send one for every class');
SELECT test.system();
SELECT test.ok((SELECT b.status FROM public.class_bookings AS b WHERE b.id = test.booking(1, 'c2')) = 'cancelled', 'though the place is given back');
SELECT test.clear();
-- A trainer's words.
UPDATE public.members SET user_id = test.u('c3') WHERE id = test.m('c3');
SELECT test.ok(test.told('b1', true) = 'client_linked|Now in the app with you|Lina H. connected to you in MTDRB Go.', 'a trainer hears that a client is in the app');
SELECT test.clear();
SELECT test.become(test.u('b1'));
SELECT public.class_staff_book(test.k(3), test.m('c3'));
UPDATE public.classes SET status = 'cancelled' WHERE id = test.k(3);
SELECT test.ok(test.told('c3', true) LIKE '%class_cancelled|Session cancelled|PT session, %', 'a trainer has sessions, not classes');
SELECT test.clear();

-- --------------------------------------------------------------------------
-- 3. Requests, enquiries, programmes, goals, forms, tasks
-- --------------------------------------------------------------------------
SELECT test.system();
INSERT INTO public.marketplace_profiles (tenant_id, published, headline, city, country_code) VALUES ('bbbbbbbb-0000-0000-0000-000000000001', true, 'PT', 'Manama', 'BH');
UPDATE public.marketplace_profiles SET published = true WHERE tenant_id = 'bbbbbbbb-0000-0000-0000-000000000001';
SELECT test.become(test.u('c1'));
INSERT INTO test.ids SELECT 'join', x.id FROM (SELECT public.marketplace_request_join('bbbbbbbb-0000-0000-0000-000000000001', 'Sara', 'Ahmed') AS r) AS y,
  LATERAL (SELECT COALESCE((to_jsonb(y.r) ->> 'id')::uuid, (to_jsonb(y.r) #>> '{}')::uuid) AS id) AS x;
SELECT test.ok(test.told('b1', true) = 'join_request|Request to join|Sara A. wants to join. Accept or decline in the app.' AND test.told('c1') = '', 'a request to join: the business');
SELECT test.become(test.u('b1'));
SELECT public.join_request_accept(test.id('join'));
SELECT test.ok(test.told('c1', true) = 'join_accepted|You are in|Coach Ali accepted your request. Book your first visit in the app.', 'the answer: the person');
SELECT test.ok((public.my_notices('en', 'business') ->> 'unread')::integer = 0 AND test.told('b1') = 'join_request', 'and the request is no longer new for the business; joining by request is not told twice');
SELECT test.clear();
SELECT test.become(test.u('c1'));
SELECT public.portal_request_change(test.m('c1'), 'freeze', 'Travelling');
SELECT test.ok(test.told('a1', true) = 'membership_request|Freeze request|Sara A. is waiting for your answer.' AND test.told('a2') = 'membership_request'
  AND test.told('a3') = '' AND test.told('a4') = '', 'a request from a member: the people who can answer it');
SELECT test.become(test.u('a2'));
SELECT public.membership_request_resolve((SELECT r.id FROM public.membership_requests AS r WHERE r.member_id = test.m('c1')), false, 'Private reason');
SELECT test.ok(test.told('c1', true) = 'request_declined|About your request|Alpha Gym declined your freeze request. Their answer is in the app.', 'declined: they are told where to read why, not why');
SELECT test.become(test.u('a1'));
SELECT test.ok(public.my_notices('en', 'business') -> 'items' -> 0 ->> 'member_name' = 'Sara Ahmed', 'staff see who it is about');
SELECT test.ok(public.my_notices_unread() = 0, 'answered by one colleague, it is not new for the other');
SELECT test.clear();

SELECT test.become(test.u('a2'));
INSERT INTO test.ids SELECT 'own_lead', public.lead_save(NULL, 'Walk', 'In', '+97333000000', NULL, 'walk_in');
SELECT test.ok(test.told('a1') = '', 'an enquiry a colleague typed in is no news');
SELECT test.system();
INSERT INTO public.leads (id, tenant_id, first_name, last_name, phone, source) VALUES ('1ead0000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Noor', 'Saleh', '+97334000000', 'website');
SELECT test.ok(test.told('a1', true) = 'lead|New enquiry|Noor S. is asking about Alpha Gym.' AND test.told('a2') = 'lead' AND test.told('a3') = '', 'one from outside is');
SELECT test.become(test.u('a2'));
SELECT public.lead_move('1ead0000-0000-0000-0000-000000000001', 'contacted');
SELECT test.system();
SELECT test.ok((SELECT count(*) = 2 FROM public.app_notices WHERE kind = 'lead' AND read_at IS NOT NULL), 'contacted: not new for anybody');
DELETE FROM public.leads WHERE id = '1ead0000-0000-0000-0000-000000000001';
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.app_notices WHERE kind = 'lead'), 'deleted: their name goes from the notices too');

SELECT test.become(test.u('a3'));
INSERT INTO test.ids SELECT 'p', public.programme_save(NULL, 'Strength', '', '[{"name": "Base", "weeks": 1, "days": [{"name": "Day A", "exercises": []}, {"name": "Day B", "exercises": []}]}]');
SELECT public.programme_assign(test.id('p'), test.m('c1'), current_date);
SELECT test.ok(test.told('c1', true) = 'programme|New programme|Alpha Gym has a programme for you: Strength.', 'a programme');
SELECT public.member_main_goal_save(test.m('c1'), 'lose_weight', 70, NULL, 3, NULL, 80);
SELECT test.ok(test.told('c1', true) LIKE '%,goal|A new goal|Alpha Gym set a goal with you. Open it to see it.' AND position('70' IN test.told('c1', true)) = 0, 'a goal, without the weight');
SELECT test.become(test.u('c1'));
SELECT public.portal_programme_done((public.portal_programmes() -> 0 ->> 'assignment_id')::uuid, 0, current_date);
SELECT test.ok(test.told('a3', true) = 'programme_done|Training done|Sara A. finished Day A.' AND test.told('a1') = '', 'a day done: the coach who set it');
SELECT test.system();
DELETE FROM public.memberships WHERE user_id = test.u('a3');
SELECT test.ok(test.told('a3') = '', 'a coach who leaves keeps nothing about the clients');
SELECT test.become(test.u('c1'));
SELECT public.portal_programme_done((public.portal_programmes() -> 0 ->> 'assignment_id')::uuid, 1, current_date);
SELECT test.ok(test.told('a3') = '', 'and hears no more of them');
SELECT test.system();
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES (test.u('a3'), 'aaaaaaaa-0000-0000-0000-000000000001', 'trainer');
SELECT test.clear();

SELECT test.become(test.u('c1'));
SELECT public.portal_intake_save(test.m('c1'), '{"heart_condition": false, "chest_pain_activity": false, "chest_pain_rest": false, "loses_balance_dizziness": false,
  "bone_joint_problem": false, "blood_pressure_medication": false, "other_reason": false}');
SELECT test.ok(test.told('a3', true) = 'form_filled|Health form filled in|Sara A. filled in the health form. Read it before you train together.', 'the health form: their coach, and nothing that is in it');
SELECT test.become(test.u('a1'));
INSERT INTO public.tasks (tenant_id, title, type, priority, status, assigned_to, created_by) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Fix the treadmill', 'maintenance', 'medium', 'pending', test.u('a4'), test.u('a1')),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Mine', 'admin', 'medium', 'pending', test.u('a1'), test.u('a1'));
SELECT test.ok(test.told('a4', true) = 'task|New task for you|Fix the treadmill' AND test.told('a1') = '', 'a task from a colleague, not one''s own');
SELECT test.clear();

-- --------------------------------------------------------------------------
-- 4. Communities, messages from a business, a gift
-- --------------------------------------------------------------------------
SELECT test.become(test.u('c1'));
INSERT INTO test.ids SELECT 'club', public.community_create('Run Club', '', NULL, NULL, true);
SELECT test.become(test.u('c2'));
SELECT public.community_join(test.id('club'));
SELECT test.become(test.u('c3'));
SELECT public.community_join(test.id('club'));
SELECT test.become(test.u('c1'));
SELECT public.community_post_save(NULL, test.id('club'), 'update', '', E'Trail shoes are  in.\nCome and see');
SELECT test.ok(test.told('c2', true) = 'community_post|Run Club|Trail shoes are in. Come and see' AND test.told('c3') = 'community_post' AND test.told('c1') = '', 'a post: everyone but its author');
INSERT INTO test.ids SELECT 'event', public.community_post_save(NULL, test.id('club'), 'event', 'Sunrise run', '', now() + interval '5 days', NULL, NULL, 1);
SELECT test.ok(test.told('c2', true) LIKE '%,community_event|Run Club|New event: Sunrise run', 'an event');
SELECT test.clear();
SELECT test.become(test.u('c2'));
SELECT public.community_rsvp(test.id('event'), true);
SELECT test.become(test.u('c3'));
SELECT public.community_rsvp(test.id('event'), true);
SELECT test.become(test.u('c2'));
SELECT public.community_rsvp(test.id('event'), false);
SELECT test.ok(test.told('c3', true) = 'event_place|Run Club|You have a place: Sunrise run' AND test.told('c2') = '', 'off the waiting list and in');
SELECT test.become(test.u('c1'));
SELECT public.community_event_cancel(test.id('event'), true);
SELECT public.community_event_cancel(test.id('event'), false);
SELECT public.community_post_save(test.id('event'), test.id('club'), 'event', 'Sunrise run', '', now() + interval '6 days', NULL, NULL, 1);
SELECT test.ok(test.told('c3') = 'event_place,event_cancelled,event_back,event_moved' AND test.told('c2') = '', 'called off, back on, and another time: whoever is going');
SELECT public.community_post_save(NULL, test.id('club'), 'update', 'Three', 'x');
SELECT test.system();
SELECT public.push_device_save('ExponentPushToken[zero]', 'en') WHERE false;
INSERT INTO public.push_devices (token, user_id, language, timezone) VALUES ('ExponentPushToken[lina]', test.u('c3'), 'en', 'Asia/Bahrain');
SELECT test.become(test.u('c1'));
SELECT public.community_post_save(NULL, test.id('club'), 'update', 'Four', 'x');
SELECT test.system();
SELECT test.ok((SELECT push FROM public.app_notices WHERE user_id = test.u('c3') AND body_en = 'Four') = 'none', 'a fourth post in a day is in the list, not on the phone');
DELETE FROM public.push_devices;
SELECT test.clear();

INSERT INTO public.automation_deliveries (tenant_id, member_id, kind, period_key, channel, status, in_app, language, title, body, sent_at) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', test.m('c1'), 'welcome', 'w', 'app', 'sent', true, 'en', 'Welcome', 'Welcome to Alpha Gym, Sara!', now()),
  ('aaaaaaaa-0000-0000-0000-000000000001', test.m('c1'), 'overdue_invoice', 'i', 'app', 'sent', true, 'en', 'A payment is due', 'A payment of 25.000 BHD is due.', now()),
  ('aaaaaaaa-0000-0000-0000-000000000001', test.m('c2'), 'welcome', 'w', 'email', 'queued', true, 'en', 'Welcome', 'Welcome to Alpha Gym, Omar!', NULL),
  ('aaaaaaaa-0000-0000-0000-000000000001', test.m('f9'), 'welcome', 'w', 'staff', 'todo', false, 'en', 'Welcome', 'Welcome!', NULL);
SELECT test.ok(test.told('c1', true) = 'message|Alpha Gym|Welcome to Alpha Gym, Sara!,message|Alpha Gym|A payment is due', 'a message in the app''s inbox, without what is owed');
SELECT test.ok(test.told('c2') = '', 'not before it is sent');
UPDATE public.automation_deliveries SET status = 'sent', sent_at = now() WHERE member_id = test.m('c2');
SELECT test.ok(test.told('c2') = 'message', 'then it is');
SELECT test.become(test.u('c1'));
SELECT public.portal_inbox_read(ARRAY[(public.portal_inbox() -> 'messages' -> 0 ->> 'id')::uuid]);
SELECT test.ok(public.my_notices_unread() = 1, 'read in the inbox is read in the list');
SELECT public.my_notices_read();
SELECT test.ok((public.portal_inbox() ->> 'unread')::integer = 0, 'and read in the list is read in the inbox');
SELECT test.system();
INSERT INTO public.platform_tracking_grants (user_id, until) VALUES (test.u('c2'), '2100-03-01 12:00+00'), (test.u('c3'), NULL);
SELECT test.ok(test.told('c2', true) LIKE '%free_tracking|A gift from MTDRB|Your personal tracker is free until 1 March 2100.' AND test.told('c3', true) LIKE '%free_tracking|A gift from MTDRB|Your personal tracker is free.', 'the owner''s gift, for a while or for good');
UPDATE public.platform_tracking_grants SET until = '2100-02-01 12:00+00' WHERE user_id = test.u('c2');
SELECT test.ok(test.told('c2') = 'message,free_tracking', 'made shorter: nothing to announce');
DELETE FROM public.platform_tracking_grants;

-- --------------------------------------------------------------------------
-- 5. The list
-- --------------------------------------------------------------------------
SELECT test.become(test.u('c2'));
SELECT test.ok(public.my_notices('en') -> 'items' -> 0 ->> 'title' IS NOT NULL AND jsonb_array_length(public.my_notices('en', 'customer', 1) -> 'items') = 1 AND (public.my_notices('en', 'customer', 1) ->> 'unread')::integer = 2, 'the list, and how many are new');
SELECT test.ok(public.my_notices('en') -> 'items' -> 1 -> 'member_name' = 'null'::jsonb, 'a customer is not told their own name');
SELECT test.ok(public.my_notices('ar')::text LIKE '%هدية من MTDRB%' AND public.my_notices('en')::text NOT LIKE '%هدية%', 'in the reader''s language');
SELECT public.my_notices_read(ARRAY[(SELECT (x ->> 'id')::uuid FROM jsonb_array_elements(public.my_notices('en') -> 'items') AS x WHERE x ->> 'kind' = 'message')]);
SELECT test.ok(public.my_notices_unread() = 1, 'one read');
SELECT test.become(test.u('c1'));
SELECT test.ok(NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.my_notices('en') -> 'items') AS x WHERE x ->> 'kind' = 'free_tracking'), 'only one''s own');
SELECT test.become(test.u('c1'), true);
SELECT test.expect_err('SELECT public.my_notices(''en'')', '42501', 'Sign in first', 'not for an AI app');
SELECT test.system();
INSERT INTO public.leads (id, tenant_id, first_name, last_name, phone, source) VALUES ('1ead0000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'Noor', 'Saleh', '+97334000000', 'website');
SELECT test.become(test.u('a2'));
SELECT test.ok(public.my_notices_unread() = 1, 'the front desk sees the enquiry');
SELECT test.become(test.u('a1'));
SELECT public.staff_set_role(test.u('a2'), 'employee', test.id('till'));
SELECT test.become(test.u('a2'));
SELECT test.ok(public.my_notices_unread() = 0 AND public.my_notices('en', 'business') -> 'items' = '[]', 'and not once they may not manage members');
SELECT test.become(test.u('a1'));
SELECT public.staff_set_role(test.u('a2'), 'employee', test.id('desk'));
-- One login on both sides: the coach is a client of Coach Ali too.
SELECT test.system();
SELECT test.clear();
SELECT public.notice_add('programme', ARRAY[test.u('a3')], 'mine', 'bbbbbbbb-0000-0000-0000-000000000001', NULL, 'Yours', 'Yours', 'B', 'B'),
       public.notice_add('task', ARRAY[test.u('a3')], 'work', 'aaaaaaaa-0000-0000-0000-000000000001', NULL, 'Work', 'Work', 'B', 'B'),
       public.notice_add('task', ARRAY[test.u('a3')], 'work2', 'aaaaaaaa-0000-0000-0000-000000000001', NULL, 'Work 2', 'Work 2', 'B', 'B');
SELECT test.become(test.u('a3'));
SELECT test.ok(jsonb_path_query_array(public.my_notices('en'), '$.items[*].title') = '["Yours"]' AND public.my_notices('en') @> '{"unread": 1, "unread_all": 3}'
  AND jsonb_array_length(public.my_notices('en', 'business') -> 'items') = 2 AND public.my_notices('en', 'business') @> '{"unread": 2, "unread_all": 3}' AND public.my_notices_unread() = 3,
  'each side has its own list; the number on the icon counts both');
SELECT public.my_notices_read(NULL, 'business');
SELECT test.ok(public.my_notices('en') @> '{"unread": 1, "unread_all": 1}' AND public.my_notices('en', 'business') @> '{"unread": 0}', 'and is read by itself');
SELECT test.clear();

-- --------------------------------------------------------------------------
-- 6. Phones, switched-off groups, quiet hours
-- --------------------------------------------------------------------------
SELECT test.become(test.u('c1'));
SELECT test.expect_err('SELECT public.push_device_save(''hello'', ''en'')', '22023', 'not a phone', 'a phone''s address looks like one');
SELECT test.expect_err($q$SELECT public.push_device_save('ExponentPushToken[a b]', 'en')$q$, '22023', 'not a phone', 'with nothing else in it');
SELECT public.push_device_save('ExponentPushToken[sara]', 'ar', 'Asia/Dubai', '1.4.0');
SELECT test.system();
SELECT test.ok((SELECT user_id = test.u('c1') AND language = 'ar' AND timezone = 'Asia/Dubai' AND app_version = '1.4.0' FROM public.push_devices), 'a phone is kept');
SELECT test.become(test.u('c2'));
SELECT public.push_device_forget('ExponentPushToken[sara]');
SELECT test.system();
SELECT test.ok((SELECT count(*) = 1 FROM public.push_devices), 'nobody forgets another person''s phone');
SELECT test.become(test.u('c2'));
SELECT public.push_device_save('ExponentPushToken[sara]', 'xx', 'Mars/Olympus');
SELECT test.system();
SELECT test.ok((SELECT count(*) = 1 AND bool_and(user_id = test.u('c2') AND language = 'en' AND timezone = 'Asia/Riyadh') FROM public.push_devices), 'a phone is whoever''s is signed in on it; a language or a zone that is none falls back');
SELECT test.become(test.u('c2'));
SELECT public.push_device_forget('ExponentPushToken[sara]');
SELECT public.push_device_save('ExponentPushToken[p' || n || ']', 'en') FROM generate_series(1, 12) AS n;
SELECT test.system();
SELECT test.ok((SELECT count(*) = 10 FROM public.push_devices), 'ten phones at most');
DELETE FROM public.push_devices;
SELECT test.clear();

SELECT test.become(test.u('c1'));
SELECT test.ok(public.push_settings() = '{"phones": 0, "reached": false, "categories": [{"key": "messages", "side": "customer", "on": true}, {"key": "bookings", "side": "customer", "on": true},
  {"key": "coaching", "side": "customer", "on": true}, {"key": "requests", "side": "customer", "on": true}, {"key": "community", "side": "customer", "on": true},
  {"key": "friends", "side": "customer", "on": true}]}',
  'a customer''s groups');
SELECT test.become(test.u('a4'));
SELECT test.ok(jsonb_path_query_array(public.push_settings(), '$.categories[*] ? (@.side == "business").key') = '["tasks"]', 'at work, the till can only be sent tasks');
SELECT test.become(test.u('a1'));
SELECT test.ok(jsonb_path_query_array(public.push_settings(), '$.categories[*] ? (@.side == "business").key') = '["enquiries", "schedule", "clients", "tasks"]', 'an admin''s groups');
SELECT test.expect_err('SELECT public.push_setting_save(''nothing'', false)', '22023', 'Unknown', 'only groups there are');

SELECT test.system();
-- Noon in one zone is midnight in the other.
CREATE FUNCTION test.zone(p_hour integer) RETURNS text LANGUAGE sql AS $$
  SELECT CASE WHEN o = 0 THEN 'UTC' WHEN o > 0 THEN 'Etc/GMT+' || o ELSE 'Etc/GMT' || o END
  FROM (SELECT CASE WHEN x.d > 12 THEN x.d - 24 WHEN x.d < -12 THEN x.d + 24 ELSE x.d END AS o
        FROM (SELECT extract(hour FROM now() AT TIME ZONE 'UTC')::integer - p_hour AS d) AS x) AS y $$;
INSERT INTO public.push_devices (token, user_id, language, timezone) VALUES
  ('ExponentPushToken[day]', test.u('c1'), 'ar', test.zone(12)), ('ExponentPushToken[night]', test.u('c2'), 'en', test.zone(23));
SELECT test.ok(public.notice_send_after(test.u('c1'), false) = now() AND public.notice_send_after(test.u('c2'), true) = now(), 'by day, or when it cannot wait: at once');
SELECT test.ok(extract(hour FROM public.notice_send_after(test.u('c2'), false) AT TIME ZONE test.zone(23)) = 8
  AND public.notice_send_after(test.u('c2'), false) BETWEEN now() + interval '8 hours' AND now() + interval '9 hours', 'at night: eight in the morning, where the phone is');
UPDATE public.push_devices SET timezone = test.zone(5) WHERE user_id = test.u('c2');
SELECT test.ok(public.notice_send_after(test.u('c2'), false) BETWEEN now() + interval '2 hours' AND now() + interval '3 hours', 'before dawn: the same morning');
UPDATE public.push_devices SET timezone = test.zone(12) WHERE user_id = test.u('c2');

SELECT test.become(test.u('c2'));
SELECT public.push_setting_save('community', false);
SELECT test.ok(public.push_settings() -> 'categories' -> 4 = '{"key": "community", "side": "customer", "on": false}', 'switched off');
SELECT test.become(test.u('c1'));
SELECT public.community_post_save(NULL, test.id('club'), 'update', 'Five', 'x');
SELECT test.system();
SELECT test.ok((SELECT push = 'none' FROM public.app_notices WHERE user_id = test.u('c2')), 'a group that is off: in the list, not on the phone');
SELECT test.clear();
SELECT public.notice_add('programme', ARRAY[test.u('c2'), test.u('c2'), NULL], 'x', 'aaaaaaaa-0000-0000-0000-000000000001', test.m('c2'), 'T', 'ت', 'B', 'ب');
SELECT test.ok((SELECT count(*) = 1 AND bool_and(push = 'queued') FROM public.app_notices), 'another group still goes');
SELECT test.become(test.u('c2'));
SELECT public.push_setting_save('coaching', false);
SELECT test.system();
SELECT test.ok((SELECT push = 'none' FROM public.app_notices), 'and switching it off stops what was waiting');
SELECT test.become(test.u('c2'));
SELECT public.push_setting_save('coaching', true), public.push_setting_save('community', true);
SELECT test.ok(public.push_settings() -> 'categories' @> '[{"key": "community", "on": true}, {"key": "coaching", "on": true}]', 'on again');
SELECT test.system();
SELECT test.clear();
SELECT test.expect_err($q$SELECT public.notice_add('nonsense', NULL, 'x', NULL, NULL, 'a', 'a', 'a', 'a')$q$, '22023', 'Unknown notice', 'only kinds there are');

-- --------------------------------------------------------------------------
-- 6b. What comes round by itself
-- --------------------------------------------------------------------------
DELETE FROM public.push_devices;
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity, status) VALUES
  (test.k(5), 'aaaaaaaa-0000-0000-0000-000000000001', 'Spin', 'd0000000-0000-0000-0000-000000000001', now() + interval '50 minutes', now() + interval '2 hours', 5, 'scheduled'),
  (test.k(6), 'aaaaaaaa-0000-0000-0000-000000000001', 'Swim', 'd0000000-0000-0000-0000-000000000001', now() + interval '50 minutes', now() + interval '2 hours', 5, 'cancelled'),
  (test.k(7), 'bbbbbbbb-0000-0000-0000-000000000001', 'PT session', 'd0000000-0000-0000-0000-000000000002', now() + interval '1 hour', now() + interval '2 hours', 5, 'scheduled'),
  (test.k(8), 'aaaaaaaa-0000-0000-0000-000000000001', 'Row', 'd0000000-0000-0000-0000-000000000001', now() + interval '61 minutes', now() + interval '2 hours', 5, 'scheduled');
INSERT INTO public.class_bookings (tenant_id, class_id, member_id, status, created_at, metadata)
SELECT c.tenant_id, c.id, x.member, x.status, now() - x.ago, x.metadata
FROM (VALUES (test.k(5), test.m('c1'), 'booked', interval '1 day', '{}'::jsonb), (test.k(5), test.m('c2'), 'booked', interval '5 minutes', '{}'), (test.k(5), test.m('f9'), 'booked', interval '1 day', '{}'),
             (test.k(6), test.m('c1'), 'booked', interval '1 day', '{}'), (test.k(7), test.m('c3'), 'booked', interval '1 day', '{}'), (test.k(8), test.m('c1'), 'booked', interval '1 day', '{}')) AS x (class, member, status, ago, metadata)
JOIN public.classes AS c ON c.id = x.class;
UPDATE public.community_posts SET starts_at = now() + interval '30 minutes', cancelled_at = NULL WHERE id = test.id('event');
INSERT INTO public.community_rsvps (post_id, user_id, status, created_at) VALUES (test.id('event'), test.u('c1'), 'going', now() - interval '1 day')
  ON CONFLICT (post_id, user_id) DO UPDATE SET status = 'going', created_at = EXCLUDED.created_at;
INSERT INTO public.push_devices (token, user_id, language, timezone) VALUES ('ExponentPushToken[late]', test.u('c1'), 'en', test.zone(23));
SELECT test.clear();
SELECT public.notices_on_time();
SELECT test.ok(test.told('c1', true) = 'class_soon|Your class starts at ' || to_char((now() + interval '50 minutes') AT TIME ZONE 'Asia/Bahrain', 'HH24:MI') || '|Spin, Alpha Gym,event_soon|Run Club|Starting within the hour: Sunrise run',
  'an hour before: whoever is booked or going, not for what is called off or further away');
SELECT test.ok(test.arabic('c1') LIKE 'حصتك تبدأ الساعة %|Spin، Alpha Gym,%', 'in Arabic too');
SELECT test.ok(test.told('c2') = '', 'whoever booked just now knows');
SELECT test.ok(test.told('c3', true) LIKE 'class_soon|Your session starts at %|PT session, Coach Ali', 'a trainer has sessions');
SELECT test.ok((SELECT count(*) = 2 AND bool_and(push = 'queued' AND send_after = now()) FROM public.app_notices WHERE user_id = test.u('c1')), 'these cannot wait for the morning');
SELECT public.notices_on_time();
SELECT test.ok(test.told('c1') = 'class_soon,event_soon', 'once each');
UPDATE public.classes SET start_time = now() - interval '10 minutes' WHERE id = test.k(5);
UPDATE public.app_notices SET created_at = now() - interval '71 minutes' WHERE kind = 'class_soon' AND user_id = test.u('c1');
DELETE FROM public.app_notices WHERE kind = 'class_moved';
SELECT public.notices_on_time();
SELECT test.ok(test.told('c1') = 'event_soon', 'and gone once it has begun');
UPDATE public.class_bookings SET metadata = '{"rebooked_at": "nonsense"}' WHERE class_id = test.k(7);
SELECT test.clear();
SET LOCAL client_min_messages = error;
SELECT public.notices_on_time();
RESET client_min_messages;
SELECT test.ok(test.told('c3') = '' AND test.told('c1') = 'event_soon', 'trouble with one does not stop the others');

-- In the evening: tomorrow, for whoever teaches it.
CREATE FUNCTION test.at(p_zone text, p_clock text) RETURNS timestamptz LANGUAGE sql AS $$ SELECT ((now() AT TIME ZONE p_zone)::date + 1 + p_clock::time) AT TIME ZONE p_zone $$;
UPDATE public.gym_settings SET metadata = jsonb_set(metadata, '{general,timezone}', to_jsonb(test.zone(20)));
UPDATE public.classes SET start_time = test.at(test.zone(20), '18:00'), end_time = test.at(test.zone(20), '19:00'), status = 'scheduled' WHERE id IN (test.k(5), test.k(7));
UPDATE public.classes SET start_time = test.at(test.zone(20), '09:00'), end_time = test.at(test.zone(20), '10:00'), status = 'scheduled' WHERE id = test.k(8);
UPDATE public.classes SET start_time = test.at(test.zone(20), '07:00'), end_time = test.at(test.zone(20), '08:00'), status = 'cancelled' WHERE id = test.k(6);
UPDATE public.classes SET start_time = test.at(test.zone(20), '08:00') + interval '1 day', end_time = test.at(test.zone(20), '09:00') + interval '1 day' WHERE id = test.k(2);
SELECT test.clear();
SELECT public.notices_on_time();
SELECT test.ok(test.told('a3', true) = 'day_ahead|Tomorrow: 2 classes|The first is at 09:00: Row.', 'a gym''s coach: their own classes tomorrow, called off ones left out');
SELECT test.ok(test.arabic('a3') = 'حصص الغد: 2|أولها الساعة 09:00: Row.', 'in Arabic too');
SELECT test.ok(test.told('b1', true) = 'day_ahead|Tomorrow: 1 session|At 18:00: PT session.' AND test.told('a1') = '', 'a personal trainer: theirs, and nobody else');
SELECT public.notices_on_time();
SELECT test.ok(test.told('a3') = 'day_ahead', 'once an evening');
SELECT test.clear();
UPDATE public.platform_subscriptions SET current_period_end = now() - interval '40 days', status = 'cancelled' WHERE tenant_id = 'bbbbbbbb-0000-0000-0000-000000000001';
SELECT public.notices_on_time();
SELECT test.ok(test.told('b1') = '' AND test.told('a3') = 'day_ahead', 'not for a business whose plan has ended');
UPDATE public.platform_subscriptions SET current_period_end = now() + interval '20 days', status = 'active' WHERE tenant_id = 'bbbbbbbb-0000-0000-0000-000000000001';
SELECT test.clear();
UPDATE public.gym_settings SET metadata = jsonb_set(metadata, '{general,timezone}', to_jsonb(test.zone(18)));
SELECT public.notices_on_time();
SELECT test.ok(test.told('a3') = '' AND test.told('b1') = '', 'and not in the afternoon');
UPDATE public.gym_settings SET metadata = jsonb_set(metadata, '{general,timezone}', '"Asia/Bahrain"');
DELETE FROM public.push_devices;
INSERT INTO public.push_devices (token, user_id, language, timezone) VALUES
  ('ExponentPushToken[day]', test.u('c1'), 'ar', test.zone(12)), ('ExponentPushToken[night]', test.u('c2'), 'en', test.zone(12));
-- The job asks for them every few minutes.
UPDATE public.classes SET start_time = now() + interval '20 minutes', end_time = now() + interval '2 hours' WHERE id = test.k(5);
SELECT test.clear();
SELECT public.push_run();
SELECT test.ok(test.told('c1') LIKE '%class_soon%', 'raised by the job');
SELECT test.clear();
SELECT public.push_run();
SELECT test.ok(test.told('c1') = '', 'not every minute');
DELETE FROM public.classes WHERE id IN (test.k(5), test.k(6), test.k(7), test.k(8));
UPDATE public.community_posts SET starts_at = now() + interval '6 days' WHERE id = test.id('event');
SELECT test.clear();

-- --------------------------------------------------------------------------
-- 7. The sender
-- --------------------------------------------------------------------------
SELECT test.ok(NOT public.push_run(), 'nothing to send: nothing is called');
SELECT public.notice_add('programme', ARRAY[test.u('c1'), test.u('c2')], 'one', 'aaaaaaaa-0000-0000-0000-000000000001', test.m('c1'), 'Title', 'عنوان', 'Body', 'نص', '{"class": "1"}');
INSERT INTO public.push_devices (token, user_id, language, timezone) VALUES ('ExponentPushToken[day2]', test.u('c1'), 'en', test.zone(12));
UPDATE public.platform_switches SET enabled = false WHERE key = 'notifications';
SELECT test.ok(public.push_claim(10) = '[]' AND (SELECT count(*) = 2 FROM public.app_notices WHERE push = 'queued'), 'paused by the owner: it waits');
UPDATE public.platform_switches SET enabled = true WHERE key = 'notifications';
CREATE TEMP TABLE claimed AS SELECT public.push_claim(10) AS v;
SELECT test.ok((SELECT jsonb_array_length(v) = 3 FROM claimed), 'one for each phone');
SELECT test.ok((SELECT count(*) = 1 FROM claimed, jsonb_array_elements(v) AS x WHERE x ->> 'token' = 'ExponentPushToken[day]' AND x ->> 'title' = 'عنوان' AND x ->> 'body' = 'نص'
  AND (x ->> 'badge')::integer = 1 AND x -> 'about' = '{"class": "1"}' AND x ->> 'kind' = 'programme' AND x ->> 'member' = test.m('c1')::text), 'in that phone''s language, with what to open and how many are new');
SELECT test.ok(public.push_claim(10) = '[]', 'nothing is handed out twice');
-- Sara's: one phone took it, the other no longer has the app. Omar's: the service is down.
SELECT public.push_report((SELECT jsonb_agg(jsonb_build_object('notice', x ->> 'notice', 'token', x ->> 'token')
  || CASE x ->> 'token' WHEN 'ExponentPushToken[day]' THEN '{"outcome": "sent", "ticket": "t1"}'::jsonb WHEN 'ExponentPushToken[day2]' THEN '{"outcome": "gone", "error": "DeviceNotRegistered"}'
     ELSE '{"outcome": "later", "error": "Expo answered 503"}' END) FROM claimed, jsonb_array_elements(v) AS x));
SELECT test.ok((SELECT push = 'sent' AND pushed_at IS NOT NULL AND error IS NULL FROM public.app_notices WHERE user_id = test.u('c1')), 'sent when one phone took it');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.push_devices WHERE token = 'ExponentPushToken[day2]') AND (SELECT token = 'ExponentPushToken[day]' FROM public.push_tickets WHERE ticket = 't1'), 'a phone without the app is forgotten; the other has a ticket');
SELECT test.ok((SELECT push = 'queued' AND send_after = now() + interval '1 minute' AND error = 'Expo answered 503' FROM public.app_notices WHERE user_id = test.u('c2')), 'one that was not taken waits a little longer each time');
SELECT test.ok(public.push_claim(10) = '[]', 'and is not tried before then');
UPDATE public.app_notices SET send_after = now() WHERE user_id = test.u('c2');
SELECT test.ok(jsonb_array_length(public.push_claim(10)) = 1, 'then it is');
SELECT public.push_report(jsonb_build_array(jsonb_build_object('notice', n.id, 'token', 'ExponentPushToken[night]', 'outcome', 'failed', 'error', 'MessageTooBig'))) FROM public.app_notices AS n WHERE n.user_id = test.u('c2');
SELECT test.ok((SELECT push = 'failed' AND error = 'MessageTooBig' AND attempts = 2 FROM public.app_notices WHERE user_id = test.u('c2')), 'one that never will go is not tried again');
SELECT public.push_report(jsonb_build_array(jsonb_build_object('notice', n.id, 'token', 'ExponentPushToken[night]', 'outcome', 'sent', 'ticket', 't9'))) FROM public.app_notices AS n WHERE n.user_id = test.u('c2');
SELECT test.ok((SELECT push = 'failed' FROM public.app_notices WHERE user_id = test.u('c2')), 'a report about one that is not being sent changes nothing');
SELECT test.expect_err('SELECT public.push_report(''{}'')', '22023', NULL, 'a report is a list');

-- What changes between queueing and sending.
SELECT test.clear();
SELECT public.notice_add('programme', ARRAY[test.u('c1')], 'read', 'aaaaaaaa-0000-0000-0000-000000000001', test.m('c1'), 'T', 'T', 'B', 'B'),
       public.notice_add('programme', ARRAY[test.u('c1')], 'old', 'aaaaaaaa-0000-0000-0000-000000000001', test.m('c1'), 'T', 'T', 'B', 'B'),
       public.notice_add('programme', ARRAY[test.u('c1')], 'lost', 'aaaaaaaa-0000-0000-0000-000000000001', test.m('c1'), 'T', 'T', 'B', 'B');
UPDATE public.app_notices SET read_at = now() WHERE dedupe_key = 'read';
UPDATE public.app_notices SET created_at = now() - interval '25 hours' WHERE dedupe_key = 'old';
UPDATE public.app_notices SET push = 'sending', claimed_at = now() - interval '11 minutes' WHERE dedupe_key = 'lost';
SELECT test.ok(public.push_claim(10) = '[]', 'none of these is handed out');
SELECT test.ok((SELECT string_agg(n.dedupe_key || ' ' || n.push, ',' ORDER BY n.dedupe_key) FROM public.app_notices AS n) = 'lost failed,old late,read none',
  'read already, a day old, or handed over and never heard of again: not sent');
SELECT test.clear();
INSERT INTO public.push_devices (token, user_id, language, timezone) VALUES ('ExponentPushToken[desk]', test.u('a2'), 'en', test.zone(12));
SELECT public.notice_add('lead', ARRAY[test.u('a2')], 'l', 'aaaaaaaa-0000-0000-0000-000000000001', NULL, 'T', 'T', 'Noor S.', 'B');
SELECT test.become(test.u('a1'));
SELECT public.staff_set_role(test.u('a2'), 'employee', test.id('till'));
SELECT test.system();
SELECT test.ok(public.push_claim(10) = '[]', 'a permission taken away in the meantime: not sent');
SELECT test.ok((SELECT push = 'none' FROM public.app_notices WHERE dedupe_key = 'l'), 'and not tried again');

-- Receipts.
SELECT test.ok(public.push_receipts_due() = '{}', 'nothing to ask about yet');
UPDATE public.push_tickets SET created_at = now() - interval '16 minutes';
SELECT test.ok(public.push_receipts_due() = '{}', 'and Expo is asked every ten minutes at most');
UPDATE public.push_status SET receipts_at = now() - interval '11 minutes';
INSERT INTO public.push_tickets (ticket, token, created_at) VALUES ('t2', 'ExponentPushToken[night]', now() - interval '20 minutes'), ('t3', 'ExponentPushToken[night]', now() - interval '24 hours');
SELECT test.ok(public.push_receipts_due() = ARRAY['t2', 't1', 't9'], 'after a quarter of an hour, oldest first, a late report''s too; a day later there is no answer');
SELECT public.push_receipts_report('[{"ticket": "t1", "gone": false}, {"ticket": "t9", "gone": false}, {"ticket": "t2", "gone": true}, {"ticket": "unknown", "gone": true}]');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.push_tickets) AND (SELECT string_agg(token, ',' ORDER BY token) FROM public.push_devices) = 'ExponentPushToken[day],ExponentPushToken[desk]', 'answered, and the phone that is gone is forgotten');
SELECT public.push_problem('Apple refuses the push key');
SELECT test.ok((SELECT problem = 'Apple refuses the push key' AND problem_at = now() FROM public.push_status), 'what stops everyone''s is kept for the owner');
SELECT test.become(test.u('c1'));
SELECT test.ok(public.push_settings() ->> 'reached' = 'false', 'the app is told that nothing arrives');
SELECT test.system();
SELECT public.push_problem(NULL);
SELECT test.ok((SELECT problem IS NULL AND problem_at IS NULL AND working_at = now() FROM public.push_status), 'until it is solved');
SELECT test.become(test.u('c1'));
SELECT test.ok(public.push_settings() ->> 'reached' = 'true', 'and that it does');
SELECT test.become(test.u('c3'));
SELECT test.ok(public.push_settings() ->> 'reached' = 'false', 'not for somebody with no phone saved');
SELECT test.system();
UPDATE public.platform_switches SET enabled = false WHERE key = 'notifications';
SELECT test.become(test.u('c1'));
SELECT test.ok(public.push_settings() ->> 'reached' = 'false', 'nor while the owner has paused them');
SELECT test.system();
UPDATE public.platform_switches SET enabled = true WHERE key = 'notifications';

-- The job calls the function next to the alert job's, and only when something waits.
CREATE SCHEMA vault;
CREATE TABLE vault.decrypted_secrets (name text PRIMARY KEY, decrypted_secret text);
CREATE SCHEMA net;
CREATE TABLE net.calls (url text, headers jsonb);
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000)
RETURNS bigint LANGUAGE sql AS $$ INSERT INTO net.calls VALUES ($1, $4); SELECT 1::bigint $$;
SELECT test.clear();
SELECT public.notice_add('programme', ARRAY[test.u('c1')], 'job', 'aaaaaaaa-0000-0000-0000-000000000001', test.m('c1'), 'T', 'T', 'B', 'B');
SELECT test.ok(NOT public.push_run(), 'no address, no call');
INSERT INTO vault.decrypted_secrets VALUES ('platform_alerts_url', 'https://staging.test/functions/v1/platform-alerts'), ('platform_alerts_cron_secret', 'sesame');
SELECT test.ok(public.push_run(), 'something waiting: it is called');
SELECT test.ok((SELECT count(*) = 1 AND bool_and(url = 'https://staging.test/functions/v1/push-send' AND headers ->> 'x-cron-secret' = 'sesame') FROM net.calls), 'at this project''s own address, with the shared secret');
UPDATE public.app_notices SET send_after = now() + interval '1 hour';
SELECT test.ok(NOT public.push_run(), 'what waits for the morning is not called for');
INSERT INTO public.push_tickets (ticket, token, created_at) VALUES ('t5', 'ExponentPushToken[day]', now() - interval '16 minutes');
UPDATE public.push_status SET receipts_at = now() - interval '11 minutes';
SELECT test.ok(public.push_run(), 'a receipt to ask for is');
SELECT test.ok(NOT public.call_edge_job('../other') AND NOT public.call_edge_job(NULL), 'a function''s name is a name');

-- The daily tidy.
UPDATE public.app_notices SET created_at = now() - interval '61 days';
UPDATE public.push_devices SET seen_at = now() - interval '271 days' WHERE token = 'ExponentPushToken[desk]';
SELECT public.push_run();
SELECT test.ok(EXISTS (SELECT 1 FROM public.app_notices), 'tidied once a day');
UPDATE public.push_status SET tidied_at = now() - interval '25 hours';
SELECT public.push_run();
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.app_notices) AND (SELECT count(*) = 1 FROM public.push_devices), 'old notices and phones nobody uses go');

-- --------------------------------------------------------------------------
-- 8. The customer's own copy, and who may call what
-- --------------------------------------------------------------------------
SELECT public.notice_add('programme', ARRAY[test.u('c1')], 'copy', 'aaaaaaaa-0000-0000-0000-000000000001', test.m('c1'), 'New programme', 'T', 'Strength', 'B');
SELECT test.become(test.u('c1'));
SELECT test.ok(public.portal_export() #>> '{notifications,received,0,title}' = 'New programme' AND jsonb_array_length(public.portal_export() #> '{notifications,phones}') = 1
  AND public.portal_export()::text NOT LIKE '%ExponentPushToken%' AND public.portal_export() ? 'fitness', 'it is in the customer''s copy, without the phone''s address');
SELECT test.system();
SELECT test.ok((SELECT count(*) = 5 FROM pg_class AS c WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ('app_notices', 'push_devices', 'push_preferences', 'push_tickets', 'push_status')
  AND c.relrowsecurity AND NOT has_table_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE, DELETE') AND NOT has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE')), 'the tables are closed');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('my_notices', 'my_notices_unread', 'my_notices_read', 'push_device_save', 'push_device_forget', 'push_settings', 'push_setting_save')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE'))), 'the entry points are for signed-in people only');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
    AND (p.proname LIKE 'notice%' OR p.proname IN ('push_run', 'push_claim', 'push_report', 'push_problem', 'push_receipts_due', 'push_receipts_report', 'call_edge_job', 'portal_export_more'))
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))), 'the helpers, the job and the sender''s functions are not for the browser');
SELECT test.ok(has_function_privilege('service_role', 'public.push_claim(integer)', 'EXECUTE') AND NOT has_function_privilege('service_role', 'public.push_run()', 'EXECUTE')
  AND NOT has_function_privilege('service_role', 'public.call_edge_job(text)', 'EXECUTE'), 'the sender takes and reports, and does not run the job');

-- A notice that cannot be made never stops what raised it.
ALTER TABLE public.app_notices RENAME TO app_notices_away;
SELECT test.become(test.u('a1'));
SET LOCAL client_min_messages = error;
SELECT public.class_staff_book(test.k(4), test.m('c1'));
RESET client_min_messages;
SELECT test.system();
SELECT test.ok((SELECT b.status FROM public.class_bookings AS b WHERE b.id = test.booking(4, 'c1')) = 'booked', 'a notice that fails does not stop the booking');
ALTER TABLE public.app_notices_away RENAME TO app_notices;

DELETE FROM auth.users WHERE id = test.u('c1');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.app_notices WHERE user_id = test.u('c1')) AND NOT EXISTS (SELECT 1 FROM public.push_devices WHERE user_id = test.u('c1')), 'it all goes with the account');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
