-- Tests for 20270103090000_member_activity.sql: last visits, who needs attention and the
-- lists behind the counts, permissions and isolation.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/member_activity.test.sql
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
  ('11111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'Steady', 'm1@a.dev', 'Gold', current_date - 200, 'active', 'active', current_date + 100, NULL),
  ('11111111-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'Quiet', 'm2@a.dev', 'Gold', current_date - 200, 'active', 'active', NULL, NULL),
  ('11111111-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'Slowing', 'm3@a.dev', 'Gold', current_date - 200, 'active', 'active', current_date + 40, NULL),
  ('11111111-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'Newbie', 'm4@a.dev', 'Gold', current_date - 20, 'active', 'active', current_date + 5, NULL),
  ('11111111-0000-0000-0000-000000000005', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'Lapsed', 'm5@a.dev', 'Gold', current_date - 200, 'active', 'active', current_date - 3, NULL),
  ('11111111-0000-0000-0000-000000000006', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'Paused', 'm6@a.dev', 'Gold', current_date - 200, 'suspended', 'suspended', current_date - 3, NULL),
  ('11111111-0000-0000-0000-000000000007', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'Logger', 'm7@a.dev', 'Gold', current_date - 200, 'active', 'active', NULL, '00000000-0000-0000-0000-0000000000c1'),
  ('11111111-0000-0000-0000-000000000008', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'Fresh', 'm8@a.dev', 'Gold', current_date - 2, 'active', 'active', NULL, NULL),
  ('22222222-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', 'B', 'One', 'mb@b.dev', 'basic', current_date - 100, 'active', 'active', NULL, NULL);
CREATE FUNCTION test.act(p_member uuid) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.member_activity(ARRAY[p_member]) -> 0 $$;
CREATE FUNCTION test.seg(p_segment text, p_days integer DEFAULT NULL) RETURNS text LANGUAGE sql AS
$$ SELECT COALESCE(string_agg(last_name, ',' ORDER BY id), '') FROM public.members_in_segment(p_segment, p_days) $$;

-- ==========================================================================
-- 1. A gym that records no visits accuses nobody
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok((public.member_attention() ->> 'tracking') = 'false' AND (public.member_attention() ->> 'no_visit_14')::int = 0 AND test.seg('no_visit') = '', 'no visits recorded: nobody is missing');
SELECT test.ok(test.act('11111111-0000-0000-0000-000000000002') -> 'reasons' = '[]' AND test.act('11111111-0000-0000-0000-000000000002') -> 'quiet_days' = 'null'::jsonb, 'and nobody is at risk for it');
RESET ROLE;
-- ==========================================================================
-- 2. Visits: check-ins, classes attended and coached sessions
-- ==========================================================================
-- Steady: every third day. Quiet: last came 20 days ago. Slowing: 6 days, then 2.
INSERT INTO public.attendance_events (tenant_id, member_id, external_event_id, occurred_at)
SELECT 'aaaaaaaa-0000-0000-0000-000000000001'::uuid, '11111111-0000-0000-0000-000000000001'::uuid, 's' || k, now() - k * interval '3 days' FROM generate_series(0, 19) AS k
UNION ALL SELECT 'aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000002', 'q1', now() - interval '20 days'
UNION ALL SELECT 'aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000003', 'w' || k, now() - k * interval '1 day' FROM unnest(ARRAY[2, 9, 33, 36, 40, 44, 48, 52]) AS k;
INSERT INTO public.attendance_events (tenant_id, member_id, external_event_id, occurred_at, direction, status) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'again', now() - interval '1 minute', 'check_in', 'accepted'),
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000002', 'out', now() - interval '3 days', 'check_out', 'accepted'),
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000002', 'refused', now() - interval '3 days', 'access', 'rejected'),
  ('bbbbbbbb-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000001', 'theirs', now(), 'check_in', 'accepted');
-- The customer's own check-in and log in the app.
INSERT INTO public.fitness_checkins (user_id, day) VALUES ('00000000-0000-0000-0000-0000000000c1', current_date);
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok((test.act('11111111-0000-0000-0000-000000000001') ->> 'last_visit_on')::date = current_date AND (test.act('11111111-0000-0000-0000-000000000001') ->> 'visits_30')::int = 10 AND (test.act('11111111-0000-0000-0000-000000000001') ->> 'quiet_days')::int = 0, 'visits are counted as days, once each');
SELECT test.ok(test.act('11111111-0000-0000-0000-000000000001') -> 'reasons' = '[]', 'a steady member is not at risk');
SELECT test.ok((test.act('11111111-0000-0000-0000-000000000002') ->> 'quiet_days')::int = 20 AND test.act('11111111-0000-0000-0000-000000000002') -> 'reasons' = '["no_visit"]', 'a check-out or a refused entry is not a visit');
SELECT test.ok(test.act('11111111-0000-0000-0000-000000000003') -> 'reasons' = '["visits_down"]' AND (test.act('11111111-0000-0000-0000-000000000003') ->> 'visits_prev_30')::int = 6, 'coming much less than last month is noticed');
SELECT test.ok(test.act('11111111-0000-0000-0000-000000000004') -> 'reasons' = '["no_visit", "expiring"]', 'someone new who never came, with a plan about to end');
SELECT test.ok(test.act('11111111-0000-0000-0000-000000000007') -> 'last_visit_on' = 'null'::jsonb AND test.act('11111111-0000-0000-0000-000000000007') -> 'reasons' = '["no_visit"]', 'a customer''s own check-in in the app is theirs: staff see no visit');
SELECT test.ok(test.act('11111111-0000-0000-0000-000000000008') -> 'reasons' = '[]', 'someone who joined two days ago is not at risk');
SELECT test.ok((test.act('11111111-0000-0000-0000-000000000005') ->> 'lapsed') = 'true' AND test.act('11111111-0000-0000-0000-000000000005') -> 'reasons' = '[]', 'a lapsed member is in their own list, not at risk');
SELECT test.ok(test.act('22222222-0000-0000-0000-000000000001') IS NULL, 'another gym''s member is left out');
SELECT test.expect_err($q$SELECT public.member_activity(array_fill(gen_random_uuid(), ARRAY[201]))$q$, '22023', '200 members', 'a bounded request');
RESET ROLE;
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity) VALUES
  ('c0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Yoga', 'd0000000-0000-0000-0000-000000000001', now() - interval '26 hours', now() - interval '25 hours', 10),
  ('c0000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'Spin', 'd0000000-0000-0000-0000-000000000001', now() + interval '24 hours', now() + interval '25 hours', 10);
INSERT INTO public.class_bookings (tenant_id, class_id, member_id, status) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000002', 'checked_in'), ('aaaaaaaa-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000004', 'no_show'), ('aaaaaaaa-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000002', 'booked');
INSERT INTO public.fitness_workouts (tenant_id, member_id, performed_on, title) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000004', current_date - 1, 'Intro');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok((test.act('11111111-0000-0000-0000-000000000002') ->> 'quiet_days')::int IN (1, 2) AND test.act('11111111-0000-0000-0000-000000000002') ->> 'next_class_name' = 'Spin' AND test.act('11111111-0000-0000-0000-000000000002') -> 'reasons' = '[]', 'a class attended is a visit, and the next booking shows');
SELECT test.ok((test.act('11111111-0000-0000-0000-000000000004') ->> 'quiet_days')::int = 1 AND test.act('11111111-0000-0000-0000-000000000004') -> 'reasons' = '["new_quiet", "expiring"]', 'a coached session is a visit; a no-show is not; one visit in three weeks is few for a newcomer');

-- ==========================================================================
-- 3. The lists and the counts agree
-- ==========================================================================
SELECT test.ok(test.seg('at_risk') = 'Slowing,Newbie,Logger', 'at risk');
SELECT test.ok(test.seg('no_visit') = 'Logger' AND test.seg('no_visit', 30) = 'Logger' AND test.seg('no_visit', 90) = '', 'no visit in N days, counted from when visits began');
SELECT test.ok(test.seg('expiring', 7) = 'Newbie' AND test.seg('expiring', 60) = 'Slowing,Newbie', 'plans about to end');
SELECT test.ok(test.seg('lapsed') = 'Lapsed', 'lapsed, without the paused member');
SELECT test.ok(test.seg('regulars') = 'Steady', 'regulars came 8 days or more in the last 30');
SELECT test.ok((SELECT (a ->> 'at_risk')::int = (SELECT count(*) FROM public.members_in_segment('at_risk')) AND (a ->> 'no_visit_14')::int = (SELECT count(*) FROM public.members_in_segment('no_visit', 14)) AND (a ->> 'expiring_7')::int = (SELECT count(*) FROM public.members_in_segment('expiring', 7)) AND (a ->> 'expiring_30')::int = (SELECT count(*) FROM public.members_in_segment('expiring', 30)) AND (a ->> 'lapsed')::int = 1 AND (a ->> 'regulars')::int = 1 AND (a ->> 'current')::int = 6 AND a ->> 'tracking' = 'true' AND jsonb_array_length(a -> 'people') = 3 FROM public.member_attention() AS a), 'every count matches its list');
SELECT test.expect_err($q$SELECT * FROM public.members_in_segment('everyone')$q$, '22023', 'Unknown member list', 'an unknown list');
SELECT test.expect_err($q$SELECT * FROM public.members_in_segment('no_visit', 0)$q$, '22023', '1 to 365', 'a silly number of days');

-- ==========================================================================
-- 4. Money only for those who may see it
-- ==========================================================================
RESET ROLE;
INSERT INTO public.invoices (tenant_id, member_id, status, due_date, amount, total, paid_amount, currency) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'pending', current_date - 5, 30, 33, 10, 'BHD'),
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'pending', current_date + 5, 30, 33, 0, 'BHD'),
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'paid', current_date - 50, 30, 33, 33, 'BHD');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok(test.act('11111111-0000-0000-0000-000000000001') -> 'overdue_count' = 'null'::jsonb AND test.act('11111111-0000-0000-0000-000000000001') -> 'reasons' = '[]' AND public.member_attention() -> 'overdue' = 'null'::jsonb, 'the front desk without billing access sees no money');
SELECT test.expect_err($q$SELECT * FROM public.members_in_segment('overdue')$q$, '42501', 'billing access', 'and no overdue list');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok((test.act('11111111-0000-0000-0000-000000000001') ->> 'overdue_amount')::numeric = 23 AND (test.act('11111111-0000-0000-0000-000000000001') ->> 'overdue_count')::int = 1 AND test.act('11111111-0000-0000-0000-000000000001') -> 'reasons' = '["overdue_invoice"]', 'an admin sees what is left of the late invoice');
SELECT test.ok(test.seg('overdue') = 'Steady' AND (public.member_attention() ->> 'overdue')::int = 1, 'and the list');
SELECT test.become('00000000-0000-0000-0000-0000000000a3');
SELECT test.expect_err($q$SELECT public.member_attention()$q$, '42501', 'manage members', 'a coach without members.manage cannot call member_attention');
SELECT test.expect_err($q$SELECT public.member_activity(ARRAY['11111111-0000-0000-0000-000000000001']::uuid[])$q$, '42501', 'manage members', 'a coach without members.manage cannot call member_activity');
SELECT test.expect_err($q$SELECT * FROM public.members_in_segment('at_risk')$q$, '42501', 'manage members', 'or members_in_segment');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok(test.seg('at_risk') = '' AND (public.member_attention() ->> 'current')::int = 1, 'another gym sees only its own');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err($q$SELECT public.member_attention()$q$, '42501', 'manage members', 'a customer sees none of it');
RESET ROLE;
SELECT test.ok((SELECT bool_and(NOT has_function_privilege('anon', p.oid, 'EXECUTE')
                 AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = (p.proname IN ('member_activity', 'members_in_segment', 'member_attention')))
                 AND count(*) = 7
  FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN
    ('member_activity', 'members_in_segment', 'member_attention', 'member_activity_sees_money', 'member_activity_since', 'member_activity_facts', 'member_segment_ids')),
  'only the three entry points, for signed-in people only');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
