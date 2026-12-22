-- Tests for 20270110090000_member_freeze_and_cancellation.sql: freezing, unfreezing,
-- cancelling now or at the end of the period, the scheduled job, the door, plans, the
-- customer's request, the history, permissions and isolation.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/member_freeze.test.sql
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
INSERT INTO public.plans (id, tenant_id, name, price, duration) VALUES
  ('b0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Gold', 30, 30);
-- m1 has the app (c1). All run to 20 days from now, except m4 (ran out) and m5 (on trial).
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, expiry_date, user_id) VALUES
  ('11111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N1', 'm1@a.dev', 'Gold', current_date - 100, 'active', 'active', current_date + 20, '00000000-0000-0000-0000-0000000000c1'),
  ('11111111-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N2', 'm2@a.dev', 'Gold', current_date - 100, 'active', 'active', current_date + 20, NULL),
  ('11111111-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N3', 'm3@a.dev', 'Gold', current_date - 100, 'active', 'active', current_date + 20, NULL),
  ('11111111-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N4', 'm4@a.dev', 'Gold', current_date - 100, 'active', 'expired', current_date - 5, NULL),
  ('11111111-0000-0000-0000-000000000005', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N5', 'm5@a.dev', 'Gold', current_date - 100, 'active', 'trial', current_date + 20, NULL),
  ('11111111-0000-0000-0000-000000000006', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'N6', 'm6@a.dev', 'Gold', current_date - 100, 'active', 'active', NULL, NULL),
  ('22222222-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', 'B', 'One', 'mb@b.dev', 'basic', current_date, 'active', 'active', NULL, NULL);
-- Classes of one place, at noon 2, 6 and 25 days from now.
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity, status) VALUES
  ('c0000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'Soon', 'd0000000-0000-0000-0000-000000000001', current_date + 2 + interval '12 hours', current_date + 2 + interval '13 hours', 1, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000006', 'aaaaaaaa-0000-0000-0000-000000000001', 'Later', 'd0000000-0000-0000-0000-000000000001', current_date + 6 + interval '12 hours', current_date + 6 + interval '13 hours', 1, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000025', 'aaaaaaaa-0000-0000-0000-000000000001', 'After', 'd0000000-0000-0000-0000-000000000001', current_date + 25 + interval '12 hours', current_date + 25 + interval '13 hours', 1, 'scheduled');

CREATE FUNCTION test.m(p_n integer) RETURNS public.members LANGUAGE sql SECURITY DEFINER AS
$$ SELECT m FROM public.members AS m WHERE m.id = ('11111111-0000-0000-0000-00000000000' || p_n)::uuid $$;
CREATE FUNCTION test.st(p_class integer, p_n integer) RETURNS text LANGUAGE sql SECURITY DEFINER AS
$$ SELECT status FROM public.class_bookings WHERE class_id = ('c0000000-0000-0000-0000-' || lpad(p_class::text, 12, '0'))::uuid AND member_id = ('11111111-0000-0000-0000-00000000000' || p_n)::uuid $$;
CREATE FUNCTION test.door(p_n integer, p_day integer) RETURNS text LANGUAGE sql SECURITY DEFINER AS
$$ SELECT public.attendance_decide_access('aaaaaaaa-0000-0000-0000-000000000001', ('11111111-0000-0000-0000-00000000000' || p_n)::uuid, now() + make_interval(days => p_day)) ->> 'reason' $$;
CREATE FUNCTION test.events(p_n integer) RETURNS text LANGUAGE sql SECURITY DEFINER AS
$$ SELECT string_agg(event, ',' ORDER BY created_at) FROM public.member_status_history WHERE member_id = ('11111111-0000-0000-0000-00000000000' || p_n)::uuid $$;
-- The job as pg_cron runs it: as nobody.
CREATE FUNCTION test.job() RETURNS integer LANGUAGE plpgsql AS
$$ BEGIN PERFORM set_config('request.jwt.claims', '', true); RETURN public.member_lifecycle_run(); END $$;
-- Moves a freeze or a cancellation into the past, as if the days had gone by.
CREATE FUNCTION test.pass_days(p_n integer, p_days integer) RETURNS void LANGUAGE sql SECURITY DEFINER AS
$$ UPDATE public.members SET freeze_from = freeze_from - p_days, freeze_until = freeze_until - p_days,
          expiry_date = expiry_date - p_days, cancel_at = cancel_at - p_days
   WHERE id = ('11111111-0000-0000-0000-00000000000' || p_n)::uuid $$;

-- ==========================================================================
-- 1. Freezing from today
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000001');
SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000006', '11111111-0000-0000-0000-000000000001');
SELECT public.class_waitlist_add('c0000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000003');
SELECT test.expect_err($q$SELECT public.member_freeze('11111111-0000-0000-0000-000000000001', current_date, current_date + 4, 'bored')$q$, '22023', 'reason', 'a reason from the list');
SELECT test.expect_err($q$SELECT public.member_freeze('11111111-0000-0000-0000-000000000001', current_date - 1, current_date + 4, 'travel')$q$, '22023', 'between today', 'not in the past');
SELECT test.expect_err($q$SELECT public.member_freeze('11111111-0000-0000-0000-000000000001', current_date + 4, current_date, 'travel')$q$, '22023', 'last day', 'not backwards');
SELECT test.expect_err($q$SELECT public.member_freeze('11111111-0000-0000-0000-000000000001', current_date, current_date + 365, 'travel')$q$, '22023', 'at most a year', 'not for more than a year');
SELECT test.expect_err($q$SELECT public.member_freeze('11111111-0000-0000-0000-000000000001', current_date + 21, current_date + 25, 'travel')$q$, '55000', 'ends before', 'not after the membership');
SELECT test.expect_err($q$SELECT public.member_freeze('11111111-0000-0000-0000-000000000004', current_date, current_date + 4, 'travel')$q$, '55000', 'current membership', 'not one that has run out');
SELECT test.put('f', public.member_freeze('11111111-0000-0000-0000-000000000001', current_date, current_date + 4, 'travel', '  Away  '));
SELECT test.ok(test.v('f') ->> 'status' = 'suspended' AND test.v('f') #> '{freeze,active}' = 'true' AND (test.v('f') ->> 'cancelled_bookings')::integer = 1, 'the answer says they are frozen');
SELECT test.ok((test.m(1)).status = 'suspended' AND (test.m(1)).membership_status = 'suspended' AND (test.m(1)).expiry_date = current_date + 25, 'suspended, and the period moves out by the five days');
SELECT test.ok(test.st(2, 1) = 'cancelled' AND test.st(6, 1) = 'booked', 'only the class inside the freeze is given back');
SELECT test.ok(test.st(2, 3) = 'booked', 'and goes to the person waiting');
SELECT test.ok(test.door(1, 0) = 'suspended' AND test.door(1, 4) = 'suspended' AND test.door(1, 5) = 'ok' AND test.door(1, 25) = 'ok' AND test.door(1, 26) = 'expired', 'the door follows the days, both included');
SELECT test.expect_err($q$SELECT public.member_freeze('11111111-0000-0000-0000-000000000001', current_date + 9, current_date + 10, 'travel')$q$, '55000', 'already has a freeze', 'one freeze at a time');
SELECT test.expect_err($q$UPDATE public.members SET status = 'active', membership_status = 'active' WHERE id = '11111111-0000-0000-0000-000000000001'$q$, '55000', 'end it first', 'nobody is unfrozen by editing the status');
SELECT test.expect_err($q$UPDATE public.members SET freeze_from = NULL, freeze_until = NULL WHERE id = '11111111-0000-0000-0000-000000000001'$q$, '42501', 'own functions', 'or by editing the dates');
SELECT test.expect_err($q$UPDATE public.members SET cancel_at = current_date WHERE id = '11111111-0000-0000-0000-000000000001'$q$, '42501', 'own functions', 'nor cancelled');
SELECT test.expect_err($q$INSERT INTO public.members (tenant_id, first_name, last_name, email, membership_type, join_date, cancel_at) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'x', 'y', 'xy@a.dev', 'Gold', current_date, current_date)$q$, '42501', 'own functions', 'nor made so');
UPDATE public.members SET phone = '123' WHERE id = '11111111-0000-0000-0000-000000000001';
SELECT test.ok((test.m(1)).phone = '123', 'everything else can still be edited');

-- Coming back early: three of the five days were used.
RESET ROLE; SELECT test.pass_days(1, 3); SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok((public.member_unfreeze('11111111-0000-0000-0000-000000000001') ->> 'frozen_days')::integer = 3, 'back after three days');
SELECT test.ok((test.m(1)).status = 'active' AND (test.m(1)).membership_status = 'active' AND (test.m(1)).freeze_from IS NULL
  AND (test.m(1)).expiry_date = current_date + 20 - 3 + 3, 'the paid period keeps exactly the three days');
SELECT test.expect_err($q$SELECT public.member_unfreeze('11111111-0000-0000-0000-000000000001')$q$, '55000', 'not frozen', 'and only once');
SELECT test.ok(test.events(1) = 'frozen,unfrozen', 'both are in the history');
-- Frozen and unfrozen on the same day costs and adds nothing; a trial comes back a trial.
SELECT public.member_freeze('11111111-0000-0000-0000-000000000005', current_date, current_date + 9, 'health');
SELECT public.member_unfreeze('11111111-0000-0000-0000-000000000005');
SELECT test.ok((test.m(5)).expiry_date = current_date + 20 AND (test.m(5)).membership_status = 'trial', 'undone the same day, all is as it was');
-- A membership with no end date can be frozen too.
SELECT public.member_freeze('11111111-0000-0000-0000-000000000006', current_date, current_date + 1, 'other');
SELECT test.ok((test.m(6)).expiry_date IS NULL AND test.door(6, 0) = 'suspended' AND test.door(6, 2) = 'ok', 'an open-ended membership stays open-ended');

-- ==========================================================================
-- 2. A planned freeze, and the job
-- ==========================================================================
SELECT public.member_freeze('11111111-0000-0000-0000-000000000002', current_date + 5, current_date + 7, 'work', 'Site');
SELECT test.ok((test.m(2)).status = 'active' AND (test.m(2)).expiry_date = current_date + 20 AND test.door(2, 4) = 'ok' AND test.door(2, 5) = 'suspended' AND test.door(2, 8) = 'ok', 'nothing changes until it starts');
SELECT public.member_unfreeze('11111111-0000-0000-0000-000000000002');
SELECT test.ok((test.m(2)).freeze_from IS NULL AND test.events(2) = 'freeze_scheduled,freeze_called_off', 'it can be called off');
SELECT public.member_freeze('11111111-0000-0000-0000-000000000002', current_date + 5, current_date + 7, 'work', 'Site');
RESET ROLE;
SELECT test.ok(test.job() = 0, 'the job has nothing to do yet');
SELECT test.pass_days(2, 5);
SELECT test.ok(test.job() = 1 AND (test.m(2)).status = 'suspended' AND (test.m(2)).expiry_date = current_date + 18, 'on the day it starts by itself');
SELECT test.ok((SELECT reason = 'work' AND note = 'Site' AND created_by IS NULL FROM public.member_status_history WHERE member_id = '11111111-0000-0000-0000-000000000002' AND event = 'frozen'), 'with the reason it was planned with');
SELECT test.ok(test.job() = 0, 'once');
SELECT test.pass_days(2, 3);
SELECT test.ok(test.door(2, 0) = 'ok', 'the door lets them in the day after, before the job has run');
SELECT test.ok(test.job() = 1 AND (test.m(2)).status = 'active' AND (test.m(2)).expiry_date = current_date + 15, 'and the job puts the status back');
-- A job that was down for days starts and ends a freeze in one go.
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT public.member_freeze('11111111-0000-0000-0000-000000000002', current_date + 1, current_date + 2, 'travel');
RESET ROLE; SELECT test.pass_days(2, 6);
SELECT test.ok(test.job() = 2 AND (test.m(2)).status = 'active' AND (test.m(2)).expiry_date = current_date + 15 - 6 + 2, 'a late job still adds the days');
-- One whose member left before it began is dropped.
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT public.member_freeze('11111111-0000-0000-0000-000000000002', current_date + 1, current_date + 2, 'travel');
RESET ROLE; SELECT test.pass_days(2, 1);
UPDATE public.members SET status = 'inactive', membership_status = 'inactive' WHERE id = '11111111-0000-0000-0000-000000000002';
SELECT test.ok(test.job() = 1 AND (test.m(2)).freeze_from IS NULL AND (test.m(2)).status = 'inactive', 'a freeze nobody needs is dropped');

-- ==========================================================================
-- 3. Plans around a freeze
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT public.member_freeze('11111111-0000-0000-0000-000000000001', current_date, current_date + 9, 'travel');
SELECT test.expect_err($q$SELECT public.assign_member_plan('11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', false, NULL, NULL, false)$q$, '55000', 'frozen until', 'a new plan is not started while frozen');
SELECT public.assign_member_plan('11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', true, NULL, NULL, false);
SELECT test.ok((test.m(1)).expiry_date = current_date + 20 + 10 + 30 AND (test.m(1)).status = 'suspended', 'a renewal follows the moved period, and they stay frozen');
SELECT public.member_unfreeze('11111111-0000-0000-0000-000000000001');
SELECT test.ok((test.m(1)).expiry_date = current_date + 50, 'and coming straight back leaves the thirty days bought');

-- ==========================================================================
-- 4. Cancelling
-- ==========================================================================
SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000025', '11111111-0000-0000-0000-000000000003');
SELECT test.expect_err($q$SELECT public.member_cancel('11111111-0000-0000-0000-000000000003', 'whenever', 'financial')$q$, '22023', 'immediately', 'one of the two endings');
SELECT test.expect_err($q$SELECT public.member_cancel('11111111-0000-0000-0000-000000000003', 'immediate', 'x')$q$, '22023', 'reason', 'a reason from the list');
SELECT test.expect_err($q$SELECT public.member_cancel('11111111-0000-0000-0000-000000000006', 'end_of_period', 'financial')$q$, '55000', 'no paid period', 'an open-ended one has no period to run out');
SELECT test.put('c', public.member_cancel('11111111-0000-0000-0000-000000000003', 'end_of_period', 'relocation', 'Moving to Dubai'));
SELECT test.ok((test.v('c') ->> 'last_day')::date = current_date + 20 AND (test.v('c') ->> 'cancelled_bookings')::integer = 1, 'the last day, and what was given back');
SELECT test.ok((test.m(3)).status = 'active' AND (test.m(3)).cancel_at = current_date + 20 AND test.st(2, 3) = 'booked' AND test.st(25, 3) = 'cancelled', 'they stay, and keep the classes before it');
SELECT test.ok(test.door(3, 20) = 'ok' AND test.door(3, 21) = 'inactive', 'the last day is included');
SELECT public.member_cancel_undo('11111111-0000-0000-0000-000000000003');
SELECT test.ok((test.m(3)).cancel_at IS NULL, 'it can be taken back');
SELECT test.expect_err($q$SELECT public.member_cancel_undo('11111111-0000-0000-0000-000000000003')$q$, '55000', 'not cancelled', 'only when there is one');
SELECT public.member_cancel('11111111-0000-0000-0000-000000000003', 'end_of_period', 'relocation', 'Moving to Dubai');
-- Freezing moves the last day too: the days are paid for.
SELECT public.member_freeze('11111111-0000-0000-0000-000000000003', current_date, current_date + 1, 'travel');
SELECT test.ok((test.m(3)).cancel_at = current_date + 22 AND (test.m(3)).expiry_date = current_date + 22, 'a freeze moves the last day with the period');
SELECT public.member_unfreeze('11111111-0000-0000-0000-000000000003');
SELECT test.ok((test.m(3)).cancel_at = current_date + 20, 'and back');
RESET ROLE; SELECT test.pass_days(3, 21);
SELECT test.ok(test.job() = 1 AND (test.m(3)).status = 'inactive' AND (test.m(3)).membership_status = 'inactive' AND (test.m(3)).cancel_at IS NULL AND (test.m(3)).expiry_date = current_date - 1, 'the day after, the job ends it');
SELECT test.ok((SELECT reason = 'relocation' AND note = 'Moving to Dubai' AND effective_on = current_date - 1 FROM public.member_status_history WHERE member_id = '11111111-0000-0000-0000-000000000003' AND event = 'cancelled'), 'with its reason and last day');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_err($q$SELECT public.member_cancel('11111111-0000-0000-0000-000000000003', 'immediate', 'other')$q$, '55000', 'already ended', 'only once');

-- Now: m5 is booked, and frozen from tomorrow.
SELECT public.class_staff_book('c0000000-0000-0000-0000-000000000025', '11111111-0000-0000-0000-000000000005');
SELECT public.member_freeze('11111111-0000-0000-0000-000000000005', current_date + 1, current_date + 2, 'travel');
SELECT test.put('c', public.member_cancel('11111111-0000-0000-0000-000000000005', 'immediate', 'financial'));
SELECT test.ok((test.v('c') ->> 'last_day')::date = current_date AND (test.v('c') ->> 'cancelled_bookings')::integer = 1, 'cancelling now ends it today');
SELECT test.ok((test.m(5)).status = 'inactive' AND (test.m(5)).expiry_date = current_date AND (test.m(5)).freeze_from IS NULL AND test.door(5, 0) = 'inactive' AND test.st(25, 5) = 'cancelled', 'nothing is left over');
SELECT public.member_cancel('11111111-0000-0000-0000-000000000004', 'immediate', 'inactivity');
SELECT test.ok((test.m(4)).expiry_date = current_date - 5, 'one that had run out keeps the day it ended');
SELECT public.member_cancel('11111111-0000-0000-0000-000000000006', 'immediate', 'violation');
SELECT test.ok((test.m(6)).expiry_date = current_date AND (test.m(6)).status = 'inactive', 'a frozen, open-ended membership can be cancelled');

-- A renewal takes a waiting cancellation back.
SELECT public.member_cancel('11111111-0000-0000-0000-000000000001', 'end_of_period', 'dissatisfied');
SELECT public.assign_member_plan('11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', true, NULL, NULL, false);
SELECT test.ok((test.m(1)).cancel_at IS NULL AND (test.m(1)).expiry_date = current_date + 80 AND test.events(1) LIKE '%cancel_scheduled,cancel_called_off', 'renewing means staying');

-- ==========================================================================
-- 5. The customer's request, and what the customer sees
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err($q$SELECT public.portal_request_freeze('11111111-0000-0000-0000-000000000001', current_date + 3, current_date + 1)$q$, '22023', 'at most a year', 'a request needs real dates');
SELECT test.expect_err($q$SELECT public.portal_request_freeze('11111111-0000-0000-0000-000000000002', current_date, current_date + 1)$q$, 'P0002', 'Membership not found', 'and one''s own membership');
SELECT test.put('r', to_jsonb(public.portal_request_freeze('11111111-0000-0000-0000-000000000001', current_date, current_date + 6, 'Holiday')));
SELECT test.ok((SELECT r ->> 'freeze_until' = (current_date + 6)::text AND r ->> 'note' = 'Holiday' FROM jsonb_array_elements(public.portal_overview() -> 'requests') AS r LIMIT 1), 'the customer sees the days they asked for');
SELECT test.expect_err($q$SELECT public.member_freeze('11111111-0000-0000-0000-000000000001', current_date, current_date + 6, 'travel')$q$, '42501', 'manage members', 'a customer cannot freeze themselves');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_err(format($q$SELECT public.member_freeze('11111111-0000-0000-0000-000000000001', current_date, current_date + 6, 'travel', NULL, %L)$q$, '00000000-0000-0000-0000-00000000dead'), 'P0002', 'Request not found', 'an unknown request');
SELECT test.ok((test.m(1)).freeze_from IS NULL, 'freezes nobody');
SELECT test.expect_err(format($q$SELECT public.member_cancel('11111111-0000-0000-0000-000000000001', 'immediate', 'other', NULL, %L)$q$, test.v('r') #>> '{}'), 'P0002', 'Request not found', 'a freeze request does not approve a cancellation');
SELECT public.member_freeze('11111111-0000-0000-0000-000000000001', current_date, current_date + 6, 'travel', 'Passport seen', (test.v('r') #>> '{}')::uuid, 'Have a good trip');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((SELECT r ->> 'status' = 'approved' AND r ->> 'response_note' = 'Have a good trip' FROM jsonb_array_elements(public.portal_overview() -> 'requests') AS r LIMIT 1), 'the request is approved in the same step');
SELECT test.ok((SELECT m #> '{freeze,active}' = 'true' AND m #>> '{freeze,until}' = (current_date + 6)::text AND NOT (m ->> 'can_book')::boolean FROM jsonb_array_elements(public.portal_overview() -> 'memberships') AS m), 'and the app shows the freeze');
SELECT test.ok(public.portal_export()::text LIKE '%"frozen_until"%' AND public.portal_export()::text NOT LIKE '%Passport seen%', 'the data export has it, without the staff note');
SELECT test.expect_err($q$SELECT public.member_history('11111111-0000-0000-0000-000000000001')$q$, '42501', 'manage members', 'nor can a customer read the staff history');

-- ==========================================================================
-- 6. History, reasons, permissions, isolation
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok((SELECT h #>> '{events,0,event}' = 'frozen' AND h #>> '{events,0,note}' = 'Passport seen' AND h #> '{events,0,automatic}' = 'false' AND h #>> '{freeze,until}' = (current_date + 6)::text
  FROM public.member_history('11111111-0000-0000-0000-000000000001') AS h), 'the front desk reads the history, newest first');
SELECT test.ok((SELECT (s ->> 'total')::integer = 4 AND jsonb_array_length(s -> 'reasons') = 4 AND (s ->> 'frozen')::integer = 1 AND (s ->> 'leaving')::integer = 0
  FROM public.member_cancellation_summary(30) AS s), 'why people left, by reason');
SELECT test.ok(test.rls_refused('SELECT * FROM public.member_status_history'), 'the table itself is closed');
SELECT test.ok(test.rls_refused('SELECT public.member_lifecycle_run()'), 'and the job is not for the browser');
SELECT test.become('00000000-0000-0000-0000-0000000000a4');
SELECT test.expect_err($q$SELECT public.member_unfreeze('11111111-0000-0000-0000-000000000001')$q$, '42501', 'manage members', 'a cashier cannot unfreeze');
SELECT test.expect_err($q$SELECT public.member_cancellation_summary()$q$, '42501', 'manage members', 'or see why people left');
SELECT test.become('00000000-0000-0000-0000-0000000000a3');
SELECT test.expect_err($q$SELECT public.member_cancel('11111111-0000-0000-0000-000000000001', 'immediate', 'other')$q$, '42501', 'manage members', 'nor can a coach');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.expect_err($q$SELECT public.member_unfreeze('11111111-0000-0000-0000-000000000001')$q$, 'P0002', 'Member not found', 'another gym cannot reach the member');
SELECT test.expect_err($q$SELECT public.member_history('11111111-0000-0000-0000-000000000001')$q$, 'P0002', 'Member not found', 'or the history');
RESET ROLE;

-- ==========================================================================
-- 7. The business's own calendar
-- ==========================================================================
-- Kiritimati (UTC+14) and Pago Pago (UTC-11) are never on the same day, so whatever the
-- time this runs at, at least one of them is not on the server's date.
CREATE FUNCTION test.zone_freeze(p_zone text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_today date := (now() AT TIME ZONE p_zone)::date;
  v_member uuid := '33333333-0000-0000-0000-000000000001';
BEGIN
  RESET ROLE;
  UPDATE public.gym_settings SET metadata = metadata || jsonb_build_object('general', jsonb_build_object('timezone', p_zone))
  WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
  DELETE FROM public.members WHERE id = v_member;
  INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, expiry_date)
  VALUES (v_member, 'aaaaaaaa-0000-0000-0000-000000000001', 'Z', 'One', 'z1@a.dev', 'Gold', v_today - 9, 'active', 'active', v_today + 5);
  PERFORM test.become('00000000-0000-0000-0000-0000000000a2');
  PERFORM test.expect_err(format('SELECT public.member_freeze(%L, %L, %L, %L)', v_member, v_today - 1, v_today, 'travel'), '22023', 'between today', 'yesterday is the gym''s yesterday: ' || p_zone);
  PERFORM test.ok(public.member_freeze(v_member, v_today, v_today, 'travel') #> '{freeze,active}' = 'true', 'a freeze from the gym''s today runs at once: ' || p_zone);
  RESET ROLE;
  PERFORM test.ok(test.job() = 0, 'and is not over before the gym''s day is: ' || p_zone);
  UPDATE public.members SET freeze_from = v_today - 1, freeze_until = v_today - 1 WHERE id = v_member;
  PERFORM test.ok(test.job() = 1, 'the job ends it on the gym''s next day: ' || p_zone);
  UPDATE public.members SET cancel_at = v_today, expiry_date = v_today WHERE id = v_member;
  PERFORM test.ok(test.job() = 0, 'the last paid day is the gym''s own, to its end: ' || p_zone);
  UPDATE public.members SET cancel_at = v_today - 1, expiry_date = v_today - 1 WHERE id = v_member;
  PERFORM test.ok(test.job() = 1, 'and the membership ends the day after: ' || p_zone);
END;
$$;
SELECT test.zone_freeze('Pacific/Kiritimati');
SELECT test.zone_freeze('Pacific/Pago_Pago');
UPDATE public.gym_settings SET metadata = metadata || '{"general": {"timezone": "UTC"}}' WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';

-- ==========================================================================
-- 8. A gym without a plan
-- ==========================================================================
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.platform_subscriptions SET status = 'cancelled' WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT set_config('request.jwt.claims', '', true);
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.expect_err($q$SELECT public.member_unfreeze('11111111-0000-0000-0000-000000000001')$q$, '42501', 'active subscription', 'a gym without a plan changes nothing');
RESET ROLE; SELECT test.pass_days(1, 7);
SELECT test.ok(test.job() = 1 AND (test.m(1)).status = 'active', 'but nobody stays frozen because of it');

SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('member_freeze', 'member_unfreeze', 'member_cancel', 'member_cancel_undo', 'member_history', 'member_cancellation_summary', 'portal_request_freeze')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR NOT has_function_privilege('authenticated', p.oid, 'EXECUTE'))
), 'the entry points are for signed-in people only');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('member_away_on', 'member_lifecycle_member', 'member_history_add', 'member_release_classes', 'member_freeze_start', 'member_freeze_end',
                      'member_end', 'member_lifecycle_json', 'member_lifecycle_answer', 'member_lifecycle_run', 'members_lifecycle_guard')
    AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))
), 'the helpers are for nobody');
DELETE FROM public.classes; DELETE FROM public.tenants WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.member_status_history), 'the history goes with the gym');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
