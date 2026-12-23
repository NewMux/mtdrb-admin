-- Tests for 20270102090000_class_roster.sql: the class roster: booking, check-in, no-show,
-- cancelling, the waitlist, the visit a check-in records, permissions and isolation.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/class_roster.test.sql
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

CREATE FUNCTION test.rls_refused(p_sql text) RETURNS boolean
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RETURN false;
EXCEPTION WHEN insufficient_privilege THEN
  RETURN true;
END;
$$;

-- --------------------------------------------------------------------------
-- Fixtures
--   Alpha Gym (entitled, UTC): a1 admin, a2 front desk (members.manage), a3 coach
--     (classes.manage), a4 cashier (neither). Bravo Gym: b1 admin.
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000a2', 'desk@alpha.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000a3', 'coach@alpha.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000a4', 'till@alpha.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000b1', 'admin@bravo.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000c1', 'c1@mail.dev', '{}');
INSERT INTO public.tenants (id, name) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Gym'), ('bbbbbbbb-0000-0000-0000-000000000001', 'Bravo Gym');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000a2', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  ('00000000-0000-0000-0000-0000000000a3', 'aaaaaaaa-0000-0000-0000-000000000001', 'trainer'),
  ('00000000-0000-0000-0000-0000000000a4', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  ('00000000-0000-0000-0000-0000000000b1', 'bbbbbbbb-0000-0000-0000-000000000001', 'admin');
INSERT INTO public.gym_settings (tenant_id, currency, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'BHD', '{"general": {"timezone": "UTC"}}'), ('bbbbbbbb-0000-0000-0000-000000000001', 'BHD', '{"general": {"timezone": "UTC"}}');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'active', 'pro', 30, 'USD', 'apple', 'rc_a', now() + interval '20 days'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'active', 'pro', 30, 'USD', 'apple', 'rc_b', now() + interval '20 days');
SELECT set_config('request.jwt.claims', '', true);
INSERT INTO public.trainers (id, tenant_id, first_name, last_name, email) VALUES
  ('d0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Tara', 'Coach', 't@a.dev'),
  ('d0000000-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000001', 'Ben', 'Coach', 'b@b.dev');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
CREATE TEMP TABLE r_roles AS SELECT 'desk' AS k, public.staff_role_save(NULL, 'Front desk', 'employee', ARRAY['members.manage', 'attendance.manage']) AS r
  UNION ALL SELECT 'coach', public.staff_role_save(NULL, 'Coach', 'trainer', ARRAY['classes.manage'])
  UNION ALL SELECT 'till', public.staff_role_save(NULL, 'Cashier', 'employee', ARRAY['pos.use']);
SELECT public.staff_set_role('00000000-0000-0000-0000-0000000000a2', 'employee', (SELECT (r->>'id')::uuid FROM r_roles WHERE k = 'desk'));
SELECT public.staff_set_role('00000000-0000-0000-0000-0000000000a3', 'trainer', (SELECT (r->>'id')::uuid FROM r_roles WHERE k = 'coach'));
SELECT public.staff_set_role('00000000-0000-0000-0000-0000000000a4', 'employee', (SELECT (r->>'id')::uuid FROM r_roles WHERE k = 'till'));
RESET ROLE;
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, expiry_date, user_id) VALUES
  ('11111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N1', 'm1@a.dev', 'Gold', current_date - 100, 'active', 'active', NULL, '00000000-0000-0000-0000-0000000000c1'),
  ('11111111-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N2', 'm2@a.dev', 'Gold', current_date - 100, 'active', 'active', NULL, NULL),
  ('11111111-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N3', 'm3@a.dev', 'Gold', current_date - 100, 'active', 'active', NULL, NULL),
  ('11111111-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N4', 'm4@a.dev', 'Gold', current_date - 100, 'active', 'expired', current_date - 5, NULL),
  ('11111111-0000-0000-0000-000000000005', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N5', 'm5@a.dev', 'Gold', current_date - 100, 'active', 'active', NULL, NULL),
  ('11111111-0000-0000-0000-000000000006', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N6', 'm6@a.dev', 'Gold', current_date - 100, 'active', 'active', NULL, NULL),
  ('11111111-0000-0000-0000-000000000007', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N7', 'm7@a.dev', 'Gold', current_date - 100, 'active', 'active', NULL, NULL),
  ('22222222-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', 'B', 'One', 'mb@b.dev', 'basic', current_date, 'active', 'active', NULL, NULL);
-- c1 tomorrow with 2 places; c2 running now with 2; c3 ended two days ago; c4 cancelled; c5 Bravo's.
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity, status, current_bookings) VALUES
  ('c0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Yoga', 'd0000000-0000-0000-0000-000000000001', now() + interval '24 hours', now() + interval '25 hours', 2, 'scheduled', 0),
  ('c0000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'Spin', 'd0000000-0000-0000-0000-000000000001', now() - interval '10 minutes', now() + interval '50 minutes', 2, 'scheduled', 0),
  ('c0000000-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'Box', 'd0000000-0000-0000-0000-000000000001', now() - interval '49 hours', now() - interval '48 hours', 5, 'scheduled', 0),
  ('c0000000-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001', 'Off', 'd0000000-0000-0000-0000-000000000001', now() + interval '24 hours', now() + interval '25 hours', 5, 'cancelled', 0),
  ('c0000000-0000-0000-0000-000000000005', 'bbbbbbbb-0000-0000-0000-000000000001', 'Theirs', 'd0000000-0000-0000-0000-000000000002', now() + interval '24 hours', now() + interval '25 hours', 5, 'scheduled', 0);

CREATE FUNCTION test.bid(p_class uuid, p_member uuid) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS
$$ SELECT id FROM public.class_bookings WHERE class_id = p_class AND member_id = p_member $$;
CREATE FUNCTION test.st(p_class uuid, p_member uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS
$$ SELECT status FROM public.class_bookings WHERE class_id = p_class AND member_id = p_member $$;
CREATE FUNCTION test.cur(p_class uuid) RETURNS integer LANGUAGE sql SECURITY DEFINER AS
$$ SELECT current_bookings FROM public.classes WHERE id = p_class $$;
CREATE FUNCTION test.waiting(p_class uuid) RETURNS text LANGUAGE sql SECURITY DEFINER AS
$$ SELECT COALESCE(string_agg(right(member_id::text, 1), ',' ORDER BY position), '') FROM public.class_waitlist WHERE class_id = p_class $$;
CREATE FUNCTION test.visits(p_member uuid) RETURNS integer LANGUAGE sql SECURITY DEFINER AS
$$ SELECT count(*)::integer FROM public.attendance_events WHERE member_id = p_member $$;

-- ==========================================================================
-- 1. Booking
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.put('r', public.class_staff_book('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001'));
SELECT test.ok(jsonb_array_length(test.v('r') -> 'bookings') = 1 AND test.v('r') #>> '{bookings,0,status}' = 'booked' AND test.v('r') #>> '{bookings,0,plan}' = 'Gold'
  AND (test.v('r') #>> '{class,taken}')::int = 1 AND (test.v('r') #>> '{class,spots_left}')::int = 1 AND test.v('r') #>> '{class,trainer}' = 'Tara Coach', 'the front desk books a member and gets the roster back');
SELECT test.ok(test.cur('c0000000-0000-0000-0000-000000000001') = 1, 'the class count follows');
SELECT test.expect_err($q$SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001')$q$, '55000', 'already in this class', 'not twice');
SELECT test.expect_err($q$SELECT public.class_waitlist_add('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000003')$q$, '55000', 'still has places', 'no waitlist while there is room');
SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000002');
SELECT test.expect_err($q$SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000003')$q$, '55000', 'full', 'a full class takes nobody else');
SELECT test.expect_err($q$SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000004', '11111111-0000-0000-0000-000000000003')$q$, '55000', 'cancelled', 'nor does a cancelled one');
SELECT test.expect_err($q$SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000003')$q$, '55000', 'ended', 'nor one that has ended');
SELECT test.expect_err($q$SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000005', '11111111-0000-0000-0000-000000000003')$q$, 'P0002', 'Class not found', 'another gym''s class is not found');
SELECT test.expect_err($q$SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000002', '22222222-0000-0000-0000-000000000001')$q$, 'P0002', 'Member not found', 'nor another gym''s member');

-- ==========================================================================
-- 2. The waitlist: first in, first out, passing over a lapsed membership
-- ==========================================================================
SELECT public.class_waitlist_add('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000004');
SELECT public.class_waitlist_add('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000003');
SELECT public.class_waitlist_add('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000005');
SELECT test.ok(test.waiting('c0000000-0000-0000-0000-000000000001') = '4,3,5', 'people queue in the order they were added');
SELECT test.expect_err($q$SELECT public.class_waitlist_add('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000003')$q$, '55000', 'already on the waitlist', 'nobody queues twice');
SELECT test.expect_err($q$SELECT public.class_waitlist_add('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001')$q$, '55000', 'already in this class', 'nor while booked');
SELECT test.expect_err($q$SELECT public.class_waitlist_promote('c0000000-0000-0000-0000-000000000001')$q$, '55000', 'full', 'no place to give');
SELECT test.ok((public.class_roster('c0000000-0000-0000-0000-000000000001') #>> '{waitlist,0,can_book}') = 'false' AND (public.class_roster('c0000000-0000-0000-0000-000000000001') #>> '{waitlist,1,can_book}') = 'true', 'the roster says who may not book');
SELECT test.put('r', public.class_booking_set_status(test.bid('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000002'), 'cancelled'));
SELECT test.ok(test.st('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000002') = 'cancelled' AND test.st('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000003') = 'booked' AND test.waiting('c0000000-0000-0000-0000-000000000001') = '4,5', 'cancelling gives the place to the next person who may book');
SELECT test.ok(test.cur('c0000000-0000-0000-0000-000000000001') = 2 AND (SELECT (e ->> 'from_waitlist')::boolean FROM jsonb_array_elements(test.v('r') -> 'bookings') AS e WHERE e ->> 'member_id' = '11111111-0000-0000-0000-000000000003'), 'and the class is full again, with the booking marked as from the waitlist');
SELECT test.expect_err($q$SELECT public.class_booking_set_status(test.bid('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000002'), 'booked')$q$, '55000', 'full', 'a cancelled booking comes back only when there is room');
RESET ROLE;
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_cancel_booking(test.bid('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001'));
SELECT test.ok(test.st('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000005') = 'booked' AND test.waiting('c0000000-0000-0000-0000-000000000001') = '4' AND test.cur('c0000000-0000-0000-0000-000000000001') = 2, 'a customer cancelling in the app fills the place too');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT public.class_booking_set_status(test.bid('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000005'), 'cancelled');
SELECT test.ok(test.waiting('c0000000-0000-0000-0000-000000000001') = '4' AND test.cur('c0000000-0000-0000-0000-000000000001') = 1, 'nobody eligible: the place stays free');
SELECT test.expect_err($q$SELECT public.class_waitlist_promote('c0000000-0000-0000-0000-000000000001')$q$, 'P0002', 'Nobody on the waitlist', 'the automatic turn finds nobody');
SELECT public.class_waitlist_promote('c0000000-0000-0000-0000-000000000001', (SELECT id FROM public.class_waitlist WHERE member_id = '11111111-0000-0000-0000-000000000004'));
SELECT test.ok(test.st('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000004') = 'booked' AND test.waiting('c0000000-0000-0000-0000-000000000001') = '', 'the front desk can still choose them');
SELECT public.class_waitlist_add('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000006');
SELECT public.class_waitlist_add('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000007');
SELECT public.class_waitlist_remove((SELECT id FROM public.class_waitlist WHERE member_id = '11111111-0000-0000-0000-000000000006'));
SELECT test.ok(test.waiting('c0000000-0000-0000-0000-000000000001') = '7', 'someone can be taken off the waitlist');
SELECT test.expect_err($q$SELECT public.class_waitlist_remove('00000000-0000-0000-0000-00000000dead')$q$, 'P0002', 'no longer on the waitlist', 'an entry that is gone');
DELETE FROM public.class_bookings WHERE class_id = 'c0000000-0000-0000-0000-000000000001' AND member_id = '11111111-0000-0000-0000-000000000003';
SELECT test.ok(test.st('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000007') = 'booked' AND test.cur('c0000000-0000-0000-0000-000000000001') = 2, 'a deleted booking fills the place as well');

-- ==========================================================================
-- 3. Check-in, no-show and the visit
-- ==========================================================================
SELECT test.expect_err($q$SELECT public.class_booking_set_status(test.bid('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000007'), 'checked_in')$q$, '55000', '12 hours', 'check-in is for today''s classes');
SELECT test.expect_err($q$SELECT public.class_booking_set_status(test.bid('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000007'), 'no_show')$q$, '55000', 'not started', 'nobody is a no-show before the class');
SELECT test.expect_err($q$SELECT public.class_booking_set_status(test.bid('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000007'), 'attended')$q$, '22023', 'Unknown booking status', 'only the real statuses');
SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001', true);
SELECT test.ok(test.st('c0000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001') = 'checked_in' AND (SELECT count(*) FROM public.attendance_events WHERE member_id = '11111111-0000-0000-0000-000000000001' AND method = 'staff' AND direction = 'check_in' AND status = 'accepted' AND metadata ->> 'source' = 'class_roster') = 1, 'a walk-in is booked, checked in, and the visit recorded');
SELECT public.class_booking_set_status(test.bid('c0000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001'), 'booked');
SELECT test.ok(test.visits('11111111-0000-0000-0000-000000000001') = 0 AND (SELECT check_in_time FROM public.class_bookings WHERE id = test.bid('c0000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001')) IS NULL, 'undoing it takes the visit back');
INSERT INTO public.attendance_events (tenant_id, member_id, external_event_id, occurred_at) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'door-1', now() - interval '1 second');
SELECT public.class_booking_set_status(test.bid('c0000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001'), 'checked_in');
SELECT test.ok(test.visits('11111111-0000-0000-0000-000000000001') = 1, 'someone the door let in is not counted twice');
SELECT public.class_booking_set_status(test.bid('c0000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001'), 'no_show');
SELECT test.ok(test.visits('11111111-0000-0000-0000-000000000001') = 1 AND test.cur('c0000000-0000-0000-0000-000000000002') = 0, 'a no-show frees the place and leaves the door''s record alone');
SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000006', true);
SELECT test.ok((SELECT direction = 'access' AND occurred_at = (SELECT start_time FROM public.classes WHERE id = 'c0000000-0000-0000-0000-000000000003') FROM public.attendance_events WHERE member_id = '11111111-0000-0000-0000-000000000006'), 'ticking someone off after the class records the day they came');
SELECT public.class_booking_set_status(test.bid('c0000000-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000006'), 'completed');
SELECT test.ok(test.visits('11111111-0000-0000-0000-000000000006') = 1, 'completing it does not add another visit');

-- Two classes in one day are one visit; taking the first check-in back leaves the other's.
RESET ROLE;
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity) VALUES
  ('c0000000-0000-0000-0000-000000000006', 'aaaaaaaa-0000-0000-0000-000000000001', 'Core', 'd0000000-0000-0000-0000-000000000001', now() - interval '49 hours', now() - interval '48 hours', 5);
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000006', '11111111-0000-0000-0000-000000000006', true);
SELECT test.ok(test.visits('11111111-0000-0000-0000-000000000006') = 1, 'a second class that day is the same visit');
SELECT public.class_booking_set_status(test.bid('c0000000-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000006'), 'no_show');
SELECT test.ok(test.visits('11111111-0000-0000-0000-000000000006') = 1, 'the visit stays while the other class still has them');
SELECT public.class_booking_set_status(test.bid('c0000000-0000-0000-0000-000000000006', '11111111-0000-0000-0000-000000000006'), 'no_show');
SELECT test.ok(test.visits('11111111-0000-0000-0000-000000000006') = 0, 'and goes with it');

-- Every answer is a whole roster, so the days are worked out once, not once a person.
RESET ROLE;
SET LOCAL track_functions = 'all';
UPDATE public.members SET expiry_date = current_date + 30 WHERE id IN ('11111111-0000-0000-0000-000000000004', '11111111-0000-0000-0000-000000000007');
CREATE FUNCTION test.day_calls() RETURNS bigint LANGUAGE sql AS
$$ SELECT COALESCE(sum(s.calls), 0)::bigint FROM pg_stat_xact_user_functions AS s WHERE s.schemaname = 'public' AND s.funcname = 'attendance_local_date' $$;
SELECT test.put('calls', to_jsonb(test.day_calls()));
SELECT test.ok(jsonb_array_length(public.class_roster_json('c0000000-0000-0000-0000-000000000001') -> 'bookings') >= 5, 'a roster of several people');
SELECT test.ok(test.day_calls() - (test.v('calls') #>> '{}')::bigint = 2, 'works out the gym''s day, and the class''s, once each');
SET LOCAL track_functions = 'none';

-- membership_type can't be empty: for somebody on no plan it is one of three words that aren't one.
CREATE FUNCTION test.plan_shown(p_plan uuid, p_type text) RETURNS text LANGUAGE sql AS
$$ SELECT public.member_plan_name(jsonb_populate_record(NULL::public.members, to_jsonb(m) || jsonb_build_object('plan_id', p_plan, 'membership_type', p_type))) FROM public.members AS m LIMIT 1 $$;
SELECT test.ok((SELECT bool_and(test.plan_shown(NULL, w) IS NULL) FROM unnest(ARRAY['Standard', 'personal_training', 'New']) AS w), 'nobody on no plan is shown a placeholder as one');
SELECT test.ok(test.plan_shown(NULL, 'Old Gold') = 'Old Gold' AND test.plan_shown(gen_random_uuid(), 'Standard') = 'Standard', 'a plan typed in, or one that is called Standard, keeps its name');

-- ==========================================================================
-- 4. Who may, and only in their own gym
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000a3');
SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000005');
SELECT test.ok(public.class_booking_set_status(test.bid('c0000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000005'), 'checked_in') #>> '{class,taken}' = '1' AND test.visits('11111111-0000-0000-0000-000000000005') = 1, 'a coach (classes.manage) books and checks in');
SELECT test.become('00000000-0000-0000-0000-0000000000a4');
SELECT test.expect_err($q$SELECT public.class_roster('c0000000-0000-0000-0000-000000000001')$q$, '42501', 'class roster needs permission', 'a cashier cannot call class_roster');
SELECT test.expect_err($q$SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000002')$q$, '42501', 'class roster needs permission', 'a cashier cannot call class_staff_book');
SELECT test.expect_err($q$SELECT public.class_booking_set_status('00000000-0000-0000-0000-00000000dead', 'booked')$q$, '42501', 'class roster needs permission', 'a cashier cannot call class_booking_set_status');
SELECT test.expect_err($q$SELECT public.class_waitlist_add('c0000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000002')$q$, '42501', 'class roster needs permission', 'a cashier cannot call class_waitlist_add');
SELECT test.expect_err($q$SELECT public.class_waitlist_remove('00000000-0000-0000-0000-00000000dead')$q$, '42501', 'class roster needs permission', 'a cashier cannot call class_waitlist_remove');
SELECT test.expect_err($q$SELECT public.class_waitlist_promote('c0000000-0000-0000-0000-000000000001')$q$, '42501', 'class roster needs permission', 'a cashier cannot call class_waitlist_promote');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.expect_err($q$SELECT public.class_roster('c0000000-0000-0000-0000-000000000001')$q$, 'P0002', 'Class not found', 'another gym cannot read the roster');
SELECT test.expect_err($q$SELECT public.class_booking_set_status(test.bid('c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000007'), 'cancelled')$q$, 'P0002', 'Booking not found', 'or change it');
SELECT test.expect_err($q$SELECT public.class_waitlist_promote('c0000000-0000-0000-0000-000000000001')$q$, 'P0002', 'Class not found', 'or promote on it');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err($q$SELECT public.class_roster('c0000000-0000-0000-0000-000000000001')$q$, '42501', 'class roster needs permission', 'a customer cannot read a roster');
RESET ROLE;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.platform_subscriptions SET status = 'cancelled' WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT set_config('request.jwt.claims', '', true);
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.expect_err($q$SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000002')$q$, '42501', 'active subscription', 'a gym without a plan cannot change a roster');
SELECT test.ok(jsonb_typeof(public.class_roster('c0000000-0000-0000-0000-000000000001') -> 'bookings') = 'array', 'but can still read it');
RESET ROLE;
-- A booking pointed at another gym's class leaves that class alone.
INSERT INTO public.class_bookings (tenant_id, class_id, member_id) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000005', '11111111-0000-0000-0000-000000000002');
SELECT test.ok(test.cur('c0000000-0000-0000-0000-000000000005') = 0, 'a stray booking does not touch another gym''s class');
DELETE FROM public.classes WHERE id = 'c0000000-0000-0000-0000-000000000002';
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.class_bookings WHERE class_id = 'c0000000-0000-0000-0000-000000000002'), 'a class with bookings can be deleted');
DELETE FROM public.classes; DELETE FROM public.tenants WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.ok((SELECT count(*) FROM public.tenants WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0, 'and so can a gym');

SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('class_roster', 'class_staff_book', 'class_booking_set_status', 'class_waitlist_add', 'class_waitlist_remove', 'class_waitlist_promote')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE'))
), 'the entry points are for signed-in people only');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('class_roster_tenant', 'class_roster_writer', 'class_places_taken', 'member_can_book_on', 'class_waitlist_give_place', 'class_waitlist_next',
                      'class_bookings_keep_roster', 'class_roster_json', 'class_booking_record_visit', 'class_booking_forget_visit', 'class_booking_change')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
), 'the helpers are for nobody');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
