-- Tests for 20270111090000_booking_rules_and_waitlist.sql: the business's booking rules and
-- a class's own, late cancellations and strikes, the waitlist customers join themselves,
-- who gets a free place, permissions and isolation.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/booking_rules.test.sql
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
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000c2', 'c2@mail.dev', '{}'), ('00000000-0000-0000-0000-0000000000c3', 'c3@mail.dev', '{}');
-- m1, m2 and m3 have the app (c1, c2, c3); m4 has not.
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, expiry_date, user_id) VALUES
  ('11111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N1', 'm1@a.dev', 'Gold', current_date - 100, 'active', 'active', NULL, '00000000-0000-0000-0000-0000000000c1'),
  ('11111111-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N2', 'm2@a.dev', 'Gold', current_date - 100, 'active', 'active', NULL, '00000000-0000-0000-0000-0000000000c2'),
  ('11111111-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N3', 'm3@a.dev', 'Gold', current_date - 100, 'active', 'active', NULL, '00000000-0000-0000-0000-0000000000c3'),
  ('11111111-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N4', 'm4@a.dev', 'Gold', current_date - 100, 'active', 'active', NULL, NULL);
-- 1: noon in 3 days, 2 places. 2: 13:00 the same day, 5 places. 3: noon in 10 days, 5 places.
-- 4: in 90 minutes, 5 places. 5: a 1:1 session. 6: yesterday. 7: Bravo's.
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity, status) VALUES
  ('c0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Yoga', 'd0000000-0000-0000-0000-000000000001', current_date + 3 + interval '12 hours', current_date + 3 + interval '13 hours', 2, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'Core', 'd0000000-0000-0000-0000-000000000001', current_date + 3 + interval '13 hours', current_date + 3 + interval '14 hours', 5, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'Spin', 'd0000000-0000-0000-0000-000000000001', current_date + 10 + interval '12 hours', current_date + 10 + interval '13 hours', 5, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001', 'Box', 'd0000000-0000-0000-0000-000000000001', now() + interval '90 minutes', now() + interval '150 minutes', 5, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000005', 'aaaaaaaa-0000-0000-0000-000000000001', '1:1', 'd0000000-0000-0000-0000-000000000001', current_date + 3 + interval '15 hours', current_date + 3 + interval '16 hours', 1, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000006', 'aaaaaaaa-0000-0000-0000-000000000001', 'Past', 'd0000000-0000-0000-0000-000000000001', now() - interval '26 hours', now() - interval '25 hours', 5, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000007', 'bbbbbbbb-0000-0000-0000-000000000001', 'Theirs', 'd0000000-0000-0000-0000-000000000002', current_date + 3 + interval '12 hours', current_date + 3 + interval '13 hours', 5, 'scheduled');

CREATE FUNCTION test.c(p_n integer) RETURNS uuid LANGUAGE sql AS $$ SELECT ('c0000000-0000-0000-0000-00000000000' || p_n)::uuid $$;
CREATE FUNCTION test.m(p_n integer) RETURNS uuid LANGUAGE sql AS $$ SELECT ('11111111-0000-0000-0000-00000000000' || p_n)::uuid $$;
CREATE FUNCTION test.bid(p_class integer, p_member integer) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS
$$ SELECT id FROM public.class_bookings WHERE class_id = test.c(p_class) AND member_id = test.m(p_member) $$;
CREATE FUNCTION test.st(p_class integer, p_member integer) RETURNS text LANGUAGE sql SECURITY DEFINER AS
$$ SELECT status FROM public.class_bookings WHERE class_id = test.c(p_class) AND member_id = test.m(p_member) $$;
CREATE FUNCTION test.waiting(p_class integer) RETURNS text LANGUAGE sql SECURITY DEFINER AS
$$ SELECT COALESCE(string_agg(right(member_id::text, 1), ',' ORDER BY position), '') FROM public.class_waitlist WHERE class_id = test.c(p_class) $$;
-- Sets rules straight in the settings, as a test shortcut.
CREATE FUNCTION test.rules(p_rules jsonb) RETURNS void LANGUAGE sql SECURITY DEFINER AS
$$ UPDATE public.gym_settings SET metadata = metadata || jsonb_build_object('booking', p_rules) WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001' $$;
CREATE FUNCTION test.hint(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_hint text;
BEGIN
  EXECUTE p_sql;
  RETURN 'none';
EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
  RETURN COALESCE(NULLIF(v_hint, ''), SQLSTATE);
END;
$$;
CREATE FUNCTION test.book(p_n integer, p_class integer) RETURNS text LANGUAGE sql AS
$$ SELECT test.hint(format('SELECT public.portal_book_class(%L, %L)', test.m(p_n), test.c(p_class))) $$;
CREATE FUNCTION test.wait(p_n integer, p_class integer) RETURNS text LANGUAGE sql AS
$$ SELECT test.hint(format('SELECT public.portal_waitlist_join(%L, %L)', test.m(p_n), test.c(p_class))) $$;

-- ==========================================================================
-- 1. Saving the rules
-- ==========================================================================
SELECT test.ok((SELECT r ->> 'open_days' = '0' AND r ->> 'close_hours' = '0' AND r ->> 'cancel_hours' = '0' AND r ->> 'per_day' = '0' AND r -> 'waitlist' = 'true' AND r ->> 'strike_limit' = '0'
  FROM public.booking_rules_of(NULL) AS r), 'with nothing saved nothing is restricted, and waiting is allowed');
SELECT test.ok((SELECT r ->> 'open_days' = '0' AND r ->> 'per_day' = '20' AND r ->> 'close_hours' = '0' AND r -> 'waitlist' = 'true' AND r ->> 'strike_days' = '30'
  FROM public.booking_rules_of('{"open_days": "soon", "per_day": 9999999999999, "close_hours": -4, "waitlist": "no", "strike_days": null}') AS r), 'a mistake in the settings never stops booking');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_err($q$SELECT public.booking_rules_save('{"open_days": 7}')$q$, '42501', 'Only an admin', 'the front desk cannot change the rules');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.expect_err($q$SELECT public.booking_rules_save('{"open_days": 999}')$q$, '22023', 'open_days', 'a figure out of range is refused, not quietly changed');
SELECT test.expect_err($q$SELECT public.booking_rules_save('{"free_towels": 1}')$q$, '22023', 'free_towels', 'an unknown rule');
SELECT test.expect_err($q$SELECT public.booking_rules_save('[]')$q$, '22023', NULL, 'something else entirely');
SELECT test.ok((public.booking_rules_save('{"open_days": 7, "close_hours": 2, "cancel_hours": 12, "waitlist": true}') ->> 'strikes_from') = '0', 'the admin saves the rules');
SELECT test.ok((SELECT metadata #>> '{general,timezone}' = 'UTC' AND metadata #>> '{booking,open_days}' = '7' FROM public.gym_settings WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'beside the other settings');
SELECT test.ok((public.booking_rules_save('{"strike_limit": 2}') ->> 'strikes_from')::bigint > 0, 'switching strikes on notes the day');
SELECT test.put('since', public.booking_rules_save('{"strike_limit": 3}') -> 'strikes_from');
SELECT test.ok(test.v('since') = (SELECT metadata #> '{booking,strikes_from}' FROM public.gym_settings WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'changing the limit keeps it');
RESET ROLE;

-- ==========================================================================
-- 2. When booking opens and closes, and how many a day
-- ==========================================================================
SELECT test.rules('{"open_days": 7, "close_hours": 2, "cancel_hours": 12, "per_day": 1}');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(test.book(1, 3) = 'not_open', 'ten days ahead is too early for seven');
SELECT test.ok(test.book(1, 4) = 'closed', 'ninety minutes before is too late for two hours');
SELECT test.ok(test.book(1, 1) = 'none' AND test.st(1, 1) = 'booked', 'three days ahead is fine');
SELECT test.ok(test.book(1, 1) = 'none', 'booking it again is not a second class');
SELECT test.ok(test.book(1, 2) = 'day_limit', 'one class a day');
SELECT test.ok((SELECT opens_at = (current_date + 3)::timestamp AT TIME ZONE 'UTC' AND closes_at = start_time - interval '2 hours' AND cancel_free_until IS NULL AND booking_id IS NULL
  FROM public.portal_classes(test.m(1), 14) WHERE class_id = test.c(3)), 'the list says when booking opens and closes');
SELECT test.ok((SELECT cancel_free_until = start_time - interval '12 hours' FROM public.portal_classes(test.m(1), 14) WHERE class_id = test.c(1)), 'and until when a booking is free to cancel');
RESET ROLE;
UPDATE public.classes SET metadata = '{"type": "x", "booking": {"open_days": 30, "close_hours": 0}}' WHERE id IN (test.c(3), test.c(4));
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(test.book(1, 3) = 'none' AND test.book(1, 4) = 'none', 'a class can have its own times');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok(public.class_staff_book(test.c(2), test.m(1)) #>> '{class,rules,per_day}' = '1', 'the front desk books past the rules, and sees them');
SELECT public.class_booking_set_status(test.bid(2, 1), 'cancelled');
SELECT test.ok((SELECT NOT (b ->> 'late_cancel')::boolean FROM jsonb_array_elements(public.class_roster(test.c(2)) -> 'bookings') AS b), 'and cancelling at the desk is never a late cancellation');

-- ==========================================================================
-- 3. The waitlist
-- ==========================================================================
SELECT public.class_staff_book(test.c(1), test.m(4));
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok(test.book(2, 1) = 'class_full', 'a full class');
SELECT test.ok(test.wait(2, 2) = 'has_places', 'there is no waiting for a class with places');
SELECT test.ok(test.wait(2, 5) = 'P0002', 'or for a 1:1 session');
SELECT test.ok(test.wait(2, 7) = 'P0002', 'or another gym''s class');
SELECT test.ok(test.hint(format('SELECT public.portal_waitlist_join(%L, %L)', test.m(1), test.c(1))) = 'P0002', 'or as somebody else');
SELECT test.ok(public.portal_waitlist_join(test.m(2), test.c(1)) = '{"position": 1}', 'first in line');
SELECT test.ok(public.portal_waitlist_join(test.m(2), test.c(1)) = '{"position": 1}', 'asking twice changes nothing');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(test.wait(1, 1) = 'already_booked', 'someone with a place does not wait');
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT test.ok(public.portal_waitlist_join(test.m(3), test.c(1)) = '{"position": 2}', 'second in line');
SELECT test.ok((SELECT waitlist_open AND waitlist_count = 2 AND waitlist_position = 2 FROM public.portal_classes(test.m(3), 14) WHERE class_id = test.c(1)), 'the list says where they stand');
SELECT test.ok((SELECT NOT waitlist_open FROM public.portal_classes(test.m(3), 14) WHERE class_id = test.c(5)), 'and that a 1:1 has no line');
SELECT test.ok((SELECT w ->> 'position' = '2' AND w ->> 'name' = 'Yoga' FROM jsonb_array_elements(public.portal_overview() -> 'waitlists') AS w), 'and so does the home screen');
SELECT public.portal_waitlist_leave(test.m(3), test.c(1)); SELECT public.portal_waitlist_leave(test.m(3), test.c(1));
SELECT test.ok(test.waiting(1) = '2', 'leaving, twice, is fine');
SELECT test.ok((SELECT waitlist_position IS NULL FROM public.portal_classes(test.m(3), 14) WHERE class_id = test.c(1)), 'and they are out of the line');
RESET ROLE; SELECT test.rules('{"waitlist_max": 1}');
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT test.ok(test.wait(3, 1) = 'waitlist_full' AND (SELECT NOT waitlist_open FROM public.portal_classes(test.m(3), 14) WHERE class_id = test.c(1)), 'a waitlist can be full');
RESET ROLE; SELECT test.rules('{"waitlist_max": 5}'); UPDATE public.classes SET metadata = '{"booking": {"waitlist_max": 1}}' WHERE id = test.c(1);
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT test.ok(test.wait(3, 1) = 'waitlist_full', 'and one class can have a shorter one');
RESET ROLE; UPDATE public.classes SET metadata = '{}' WHERE id = test.c(1);
RESET ROLE; SELECT test.rules('{"waitlist": false}');
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT test.ok(test.wait(3, 1) = 'no_waitlist', 'or switched off');
RESET ROLE; UPDATE public.classes SET metadata = '{"booking": {"waitlist": true}}' WHERE id = test.c(1);
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT test.ok(test.wait(3, 1) = 'none' AND test.waiting(1) = '2,3', 'but on for one class');

-- A place comes free: m2 is first.
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(public.portal_cancel_booking(test.bid(1, 1)) @> '{"late": false}', 'cancelling with no rule is never late');
SELECT test.ok(test.st(1, 2) = 'booked' AND test.waiting(1) = '3', 'the first in line has the place');
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok((SELECT (u ->> 'from_waitlist')::boolean AND u ->> 'promoted_at' IS NOT NULL FROM jsonb_array_elements(public.portal_overview() -> 'upcoming') AS u), 'and the app can tell them');
SELECT test.ok((SELECT u ->> 'time_zone' = 'UTC' FROM jsonb_array_elements(public.portal_overview() -> 'upcoming') AS u), 'and in which time zone the class is');

-- More places: a bigger room lets the next one in, and stops when nobody is left.
RESET ROLE; UPDATE public.classes SET capacity = 5 WHERE id = test.c(1);
SELECT test.ok(test.st(1, 3) = 'booked' AND test.waiting(1) = '' AND (SELECT current_bookings = 3 FROM public.classes WHERE id = test.c(1)), 'raising the capacity moves the line up');

-- Who is passed over: frozen that day, gone by then, or at the day's limit.
UPDATE public.classes SET capacity = 1, metadata = '{}' WHERE id = test.c(3);
DELETE FROM public.class_bookings WHERE class_id = test.c(3);
SELECT test.rules('{"per_day": 1}');
INSERT INTO public.class_bookings (tenant_id, class_id, member_id) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', test.c(3), test.m(4));
INSERT INTO public.class_waitlist (tenant_id, class_id, member_id, position, status) SELECT 'aaaaaaaa-0000-0000-0000-000000000001', test.c(3), test.m(n), n, 'waiting' FROM generate_series(1, 3) AS n;
UPDATE public.members SET freeze_from = current_date + 9, freeze_until = current_date + 11 WHERE id = test.m(1);
UPDATE public.members SET cancel_at = current_date + 9 WHERE id = test.m(2);
UPDATE public.class_bookings SET status = 'cancelled' WHERE class_id = test.c(3) AND member_id = test.m(4);
SELECT test.ok(test.st(3, 3) = 'booked' AND test.waiting(3) = '1,2', 'someone away that day is passed over, and keeps their turn');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(test.book(1, 3) = 'frozen', 'a class inside a planned freeze cannot be booked');
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok(test.book(2, 3) = 'leaving', 'nor one after the last day');
RESET ROLE;
UPDATE public.members SET freeze_from = NULL, freeze_until = NULL, cancel_at = NULL WHERE id IN (test.m(1), test.m(2));
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity, status) VALUES
  (test.c(8), 'aaaaaaaa-0000-0000-0000-000000000001', 'Same day', 'd0000000-0000-0000-0000-000000000001', current_date + 10 + interval '18 hours', current_date + 10 + interval '19 hours', 5, 'scheduled');
INSERT INTO public.class_bookings (tenant_id, class_id, member_id) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', test.c(8), test.m(1));
UPDATE public.class_bookings SET status = 'cancelled' WHERE class_id = test.c(3) AND member_id = test.m(3);
SELECT test.ok(test.st(3, 2) = 'booked' AND test.waiting(3) = '1', 'and so is someone who has their class for that day');
-- Nobody is moved up at the last minute when the gym says so.
SELECT test.rules('{"promote_hours": 72}');
UPDATE public.classes SET start_time = current_date + 2 + interval '1 hour', end_time = current_date + 2 + interval '2 hours' WHERE id = test.c(3);
UPDATE public.class_bookings SET status = 'cancelled' WHERE class_id = test.c(3) AND member_id = test.m(2);
SELECT test.ok(test.waiting(3) = '1', 'too close to the start, the place stays free');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(test.book(1, 3) = 'none' AND test.waiting(3) = '', 'whoever is waiting can book it themselves, and is off the list');
RESET ROLE;

-- ==========================================================================
-- 4. Late cancellations and strikes
-- ==========================================================================
DELETE FROM public.class_bookings; DELETE FROM public.class_waitlist;
SELECT test.rules(jsonb_build_object('cancel_hours', 100, 'strike_limit', 2, 'strike_days', 30, 'block_days', 5, 'strikes_from', floor(extract(epoch FROM now() - interval '2 days'))));
INSERT INTO public.class_bookings (tenant_id, class_id, member_id, status) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', test.c(6), test.m(1), 'no_show');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((SELECT m ->> 'strikes' = '1' AND m ->> 'booking_blocked_until' IS NULL FROM jsonb_array_elements(public.portal_overview() -> 'memberships') AS m), 'a missed class is a strike');
SELECT test.ok(test.book(1, 1) = 'none', 'one is not enough');
SELECT test.put('late', public.portal_cancel_booking(test.bid(1, 1)));
SELECT test.ok(test.v('late') @> '{"late": true, "strikes": 2, "strike_limit": 2}' AND (test.v('late') ->> 'blocked_until')::timestamptz = now() + interval '5 days', 'cancelling late is the second, and pauses booking');
SELECT test.ok(test.book(1, 1) = 'blocked' AND test.wait(1, 1) = 'blocked', 'booking and waiting are paused');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok((SELECT (b ->> 'late_cancel')::boolean AND b ->> 'strikes' = '2' AND b ->> 'blocked_until' IS NOT NULL FROM jsonb_array_elements(public.class_roster(test.c(1)) -> 'bookings') AS b), 'the roster shows it');
SELECT test.ok((SELECT (b ->> 'excused')::boolean AND b ->> 'strikes' = '1' AND b ->> 'blocked_until' IS NULL FROM jsonb_array_elements(public.class_booking_excuse(test.bid(1, 1)) -> 'bookings') AS b), 'the desk excuses it');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(test.book(1, 2) = 'none', 'and they book again');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT public.class_booking_excuse(test.bid(1, 1), false);
SELECT test.expect_err(format('SELECT public.class_booking_excuse(%L)', test.bid(2, 1)), 'P0002', 'no strike', 'there is nothing to excuse on a booking that stands');
SELECT public.class_staff_book(test.c(1), test.m(1));
SELECT test.ok((SELECT NOT COALESCE((b ->> 'late_cancel')::boolean, false) AND b ->> 'strikes' = '1' FROM jsonb_array_elements(public.class_roster(test.c(1)) -> 'bookings') AS b), 'the desk books them back in, and the late cancellation is gone');
RESET ROLE;
-- A place sprung on someone after the cut-off can be given back freely.
INSERT INTO public.class_bookings (tenant_id, class_id, member_id, metadata) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', test.c(1), test.m(2), jsonb_build_object('source', 'waitlist', 'promoted_at', now()));
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok(public.portal_cancel_booking(test.bid(1, 2)) @> '{"late": false, "strikes": 0}', 'moved up after the cut-off, cancelling is not late');
RESET ROLE;
-- What happened before the limit was switched on does not count, nor what is long past.
SELECT test.rules(jsonb_build_object('strike_limit', 1, 'strikes_from', floor(extract(epoch FROM now() - interval '1 hour'))));
SELECT test.ok((SELECT s.strikes = 0 AND s.blocked_until IS NULL FROM public.member_booking_strikes(test.m(1), public.booking_rules_of((SELECT metadata -> 'booking' FROM public.gym_settings WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001'))) AS s), 'old no-shows do not count');
SELECT test.ok((SELECT s.strikes = 1 AND s.blocked_until > now() + interval '1 day' FROM public.member_booking_strikes(test.m(1), public.booking_rules_of('{"strike_limit": 1, "block_days": 7}')) AS s), 'a limit of one pauses from the class that was missed');
SELECT test.ok((SELECT s.strikes = 1 AND s.blocked_until IS NULL FROM public.member_booking_strikes(test.m(1), public.booking_rules_of('{"strike_limit": 1, "block_days": 1}')) AS s), 'and the pause ends');
SELECT test.ok((SELECT s.strikes = 0 AND s.blocked_until IS NULL FROM public.member_booking_strikes(test.m(1), public.booking_rules_of('{}')) AS s), 'with no limit there are no strikes');

-- ==========================================================================
-- The day is the business's own
-- ==========================================================================
-- 21:30 UTC is 00:30 the next day in Riyadh, so a class then belongs to that next day:
-- booking opens at the Riyadh midnight, and it counts against that day's limit.
UPDATE public.gym_settings SET metadata = metadata || '{"general": {"timezone": "Asia/Riyadh"}}' WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity, status) VALUES
  (test.c(9), 'aaaaaaaa-0000-0000-0000-000000000001', 'Late', 'd0000000-0000-0000-0000-000000000001', (current_date + 12 + time '21:30') AT TIME ZONE 'UTC', (current_date + 12 + time '22:30') AT TIME ZONE 'UTC', 5, 'scheduled');
SELECT test.ok((SELECT public.class_booking_opens_at(c, '{"open_days": 2}') = (current_date + 11)::timestamp AT TIME ZONE 'Asia/Riyadh' FROM public.classes AS c WHERE c.id = test.c(9)), 'booking opens at the gym''s own midnight');
INSERT INTO public.class_bookings (tenant_id, class_id, member_id) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', test.c(9), test.m(4));
UPDATE public.classes SET start_time = (current_date + 13 + time '15:00') AT TIME ZONE 'UTC', end_time = (current_date + 13 + time '16:00') AT TIME ZONE 'UTC' WHERE id = test.c(8);
SELECT test.ok((SELECT public.member_places_that_day(test.m(4), c) = 1 FROM public.classes AS c WHERE c.id = test.c(8)), 'and a class after its midnight counts for the new day');
UPDATE public.classes SET start_time = (current_date + 12 + time '15:00') AT TIME ZONE 'UTC', end_time = (current_date + 12 + time '16:00') AT TIME ZONE 'UTC' WHERE id = test.c(8);
SELECT test.ok((SELECT public.member_places_that_day(test.m(4), c) = 0 FROM public.classes AS c WHERE c.id = test.c(8)), 'not for the day before');

-- ==========================================================================
-- 5. Who may
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000a4');
SELECT test.expect_err(format('SELECT public.class_booking_excuse(%L)', test.bid(6, 1)), '42501', 'manage classes or members', 'a cashier cannot excuse');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.expect_err(format('SELECT public.class_booking_excuse(%L)', test.bid(6, 1)), 'P0002', NULL, 'nor another gym');
SELECT test.ok(test.hint(format('SELECT public.portal_waitlist_leave(%L, %L)', test.m(1), test.c(1))) = 'P0002', 'staff have no membership of their own to act for');
SELECT test.become_anon();
SELECT test.ok(test.rls_refused(format('SELECT public.portal_waitlist_join(%L, %L)', test.m(1), test.c(1))), 'nor has a visitor');
RESET ROLE;
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('booking_rules_save', 'class_booking_excuse', 'portal_cancel_booking', 'portal_classes', 'portal_book_class', 'portal_waitlist_join', 'portal_waitlist_leave')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE'))
), 'the entry points are for signed-in people only');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('booking_rule_int', 'booking_rules_of', 'class_booking_rules', 'class_booking_opens_at', 'class_cancel_free_until', 'member_booking_strikes',
                      'member_places_that_day', 'class_waitlist_fill', 'classes_fill_from_waitlist', 'class_bookings_clear_notes', 'portal_booking_check',
                      'portal_booking_member', 'class_waitlist_position')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
), 'the helpers are for nobody');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
