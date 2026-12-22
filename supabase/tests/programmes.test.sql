-- Tests for 20261227090000_programmes_and_logger.sql (workout programmes and set details).
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/programmes.test.sql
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

-- A trainer-tier custom role in Delta without members.manage, and c2 without the tracker.
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000d2', 'limited@coach.dev');
INSERT INTO public.tenant_roles (id, tenant_id, name, base_role, permissions)
VALUES ('99999999-0000-4000-8000-000000000001', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Viewer', 'trainer', '{}');
INSERT INTO public.memberships (user_id, tenant_id, role, custom_role_id)
VALUES ('00000000-0000-0000-0000-0000000000d2', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'trainer', '99999999-0000-4000-8000-000000000001');
DELETE FROM public.app_entitlements WHERE user_id = '00000000-0000-0000-0000-0000000000c2';

CREATE FUNCTION test.doc() RETURNS jsonb LANGUAGE sql AS $$
  SELECT '[
    {"name": "Base", "weeks": 2, "junk": 1, "days": [
      {"name": "Day A", "exercises": [{"name": " Back Squat ", "sets": 4, "reps_min": 5, "reps_max": 8, "weight_kg": 80, "rpe": 7.6, "rest_seconds": 120, "tempo": "3-1-1", "superset": "A", "notes": "Brace"}]},
      {"name": "Day B", "notes": "Easy", "exercises": [{"name": "Bench Press"}]}]},
    {"name": "Peak", "weeks": 1, "days": [{"name": "Day C", "exercises": []}]}]'::jsonb $$;

CREATE FUNCTION test.p() RETURNS jsonb LANGUAGE sql AS $$ SELECT public.programme_get(test.id('p')) $$;
CREATE FUNCTION test.m() RETURNS jsonb LANGUAGE sql AS $$ SELECT public.member_programme('22222222-0000-0000-0000-0000000000d1') $$;
CREATE FUNCTION test.c() RETURNS jsonb LANGUAGE sql AS $$ SELECT public.portal_programmes() -> 0 $$;
CREATE FUNCTION test.s() RETURNS jsonb LANGUAGE sql AS $$ SELECT x -> 'sets' FROM jsonb_array_elements(public.portal_fitness_day(current_date) -> 'workouts') AS x WHERE x ->> 'title' = 'Day A' $$;

-- ==========================================================================
-- 1. Building
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
INSERT INTO test.ids VALUES ('p', public.programme_save(NULL, '  Strength  ', 'Three weeks', test.doc()));
SELECT test.ok(test.p() ->> 'name' = 'Strength', 'names are trimmed');
SELECT test.ok(test.p() #>> '{blocks,0,days,0,exercises,0,name}' = 'Back Squat', 'exercises too');
SELECT test.ok((test.p() #>> '{blocks,0,days,0,exercises,0,rpe}')::numeric = 7.5, 'effort is kept to a half');
SELECT test.ok((test.p() #>> '{blocks,0,days,1,exercises,0,sets}')::int = 3, 'three sets unless told otherwise');
SELECT test.ok(test.p() #> '{blocks,0,junk}' IS NULL, 'unknown fields are dropped');
SELECT test.ok((public.programme_list() #>> '{0,weeks}')::int = 3 AND (public.programme_list() #>> '{0,days}')::int = 3, 'the list adds it up');
SELECT test.expect_err($q$SELECT public.programme_save(NULL, ' ', '', test.doc())$q$, '22023', 'Name the programme', 'a programme needs a name');
SELECT test.expect_err($q$SELECT public.programme_save(NULL, 'X', '', '[]')$q$, '22023', '1 to 12 blocks', 'and a block');
SELECT test.expect_err($q$SELECT public.programme_save(NULL, 'X', '', '[{"weeks": 1}]')$q$, '22023', '7 training days', 'a block lists its days');
SELECT test.expect_err($q$SELECT public.programme_save(NULL, 'X', '', '[{"weeks": 0, "days": []}]')$q$, '22023', 'Weeks is 1 to 52', 'weeks are checked');
SELECT test.expect_err($q$SELECT public.programme_save(NULL, 'X', '', '[{"weeks": 1, "days": [{"exercises": [{"name": ""}]}]}]')$q$, '22023', 'needs a name', 'an exercise needs a name');
SELECT test.expect_err($q$SELECT public.programme_save(NULL, 'X', '', '[{"weeks": 1, "days": [{"exercises": [{"name": "A", "reps_min": 9, "reps_max": 8}]}]}]')$q$, '22023', 'lower number', 'a rep range runs upwards');
SELECT test.expect_err($q$SELECT public.programme_save(NULL, 'X', '', '[{"weeks": 1, "days": [{"exercises": [{"name": "A", "sets": 2.5}]}]}]')$q$, '22023', 'Sets is 1 to 20', 'sets are whole');
SELECT test.expect_err($q$SELECT public.programme_save(NULL, 'X', '', '[{"weeks": 1, "days": [{"exercises": [{"name": "A", "rpe": "hard"}]}]}]')$q$, '22023', 'Effort', 'effort is a number');
INSERT INTO test.ids VALUES ('empty', public.programme_save(NULL, 'Empty', NULL, '[{"weeks": 1, "days": []}]'));

-- ==========================================================================
-- 2. Following
-- ==========================================================================
SELECT test.expect_err(format($q$SELECT public.programme_assign(%L, '22222222-0000-0000-0000-0000000000d1', current_date)$q$, test.id('empty')), '55000', 'Add a training day', 'an empty programme cannot be followed');
SELECT test.ok(public.member_programme('22222222-0000-0000-0000-0000000000d1') IS NULL, 'nobody starts on one');
INSERT INTO test.ids VALUES ('a', public.programme_assign(test.id('p'), '22222222-0000-0000-0000-0000000000d1', current_date));
SELECT public.programme_assign(test.id('p'), '22222222-0000-0000-0000-0000000000d2', current_date);
SELECT test.ok((test.m() ->> 'planned')::int = 5 AND (test.m() ->> 'done')::int = 0, 'two weeks of two days and one of one is five sessions');
SELECT test.ok(test.m() #>> '{next,day,name}' = 'Day A' AND (test.m() #>> '{next,week}')::int = 1, 'it starts with the first day');
SELECT test.ok(jsonb_array_length(test.p() -> 'members') = 2, 'the programme lists who follows it');

-- The customer reads it and marks a session done.
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(test.c() ->> 'business' = 'Delta PT' AND test.c() #>> '{next,day,exercises,0,notes}' = 'Brace', 'the customer sees their programme');
INSERT INTO test.ids VALUES ('w', public.portal_workout_save(NULL, current_date, 'Day A',
  '[{"exercise": "Leg Press", "reps": 10, "weight_kg": 200, "warmup": true},
    {"exercise": "Leg Press", "reps": 8, "weight_kg": 120, "rpe": 8, "note": " Felt good ", "swapped_from": "Back Squat"}]'));
SELECT public.portal_programme_done(test.id('a'), 0, current_date, test.id('w'));
SELECT public.portal_programme_done(test.id('a'), 0, current_date, test.id('w'));
SELECT test.ok((test.c() ->> 'done')::int = 1 AND test.c() #>> '{next,day,name}' = 'Day B', 'a double tap counts once');
SELECT test.expect_err(format($q$SELECT public.portal_programme_done(%L, 3, current_date)$q$, test.id('a')), '22023', 'before this one', 'sessions go in order');
SELECT test.expect_err(format($q$SELECT public.portal_programme_done(%L, 1, current_date + 9)$q$, test.id('a')), '22023', 'not in the future', 'not ahead of time');
SELECT test.expect_err(format($q$SELECT public.portal_programme_done(%L, 1, current_date, gen_random_uuid())$q$, test.id('a')), 'P0002', 'Workout not found', 'only with one of their own workouts');

-- Without the tracker: reading and marking done are free, logging sets is not.
SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.ok(jsonb_array_length(public.portal_programmes()) = 1, 'a customer without the tracker sees their programme');
SELECT test.ok((public.portal_programme_done((public.portal_programmes() #>> '{0,assignment_id}')::uuid, 0, current_date) ->> 'done')::int = 1, 'and marks a session done');
SELECT test.expect_err($q$SELECT public.portal_workout_save(NULL, current_date, 'x', '[{"exercise": "A", "reps": 1}]')$q$, '42501', 'personal tracker', 'but logging sets still needs it');
SELECT test.expect_err(format($q$SELECT public.portal_programme_done(%L, 1, current_date)$q$, test.id('a')), 'P0002', 'Programme not found', 'and cannot touch someone else''s');
SELECT test.expect_err($q$SELECT public.programme_list()$q$, '42501', NULL, 'customers cannot use the builder');

-- The trainer carries on, to the end and back.
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
INSERT INTO test.ids VALUES ('cw', public.member_workout_save('22222222-0000-0000-0000-0000000000d1', NULL, current_date, 'Day B', '[{"exercise": "Bench Press", "reps": 5, "weight_kg": 60, "note": "Pause"}]'));
SELECT public.member_programme_done('22222222-0000-0000-0000-0000000000d1', 1, current_date, test.id('cw'));
SELECT test.ok(test.m() #>> '{next,day,name}' = 'Day A' AND (test.m() #>> '{next,week}')::int = 2, 'week two repeats the days');
SELECT test.expect_err(format($q$SELECT public.member_programme_done('22222222-0000-0000-0000-0000000000d1', 2, current_date, %L)$q$, test.id('w')), 'P0002', 'Workout not found', 'a customer''s own workout is not the trainer''s to use');
SELECT public.member_programme_done('22222222-0000-0000-0000-0000000000d1', n, current_date) FROM generate_series(2, 4) AS n;
SELECT test.ok((test.m() ->> 'finished')::boolean AND test.m() -> 'next' = 'null'::jsonb, 'it finishes');
SELECT test.expect_err($q$SELECT public.member_programme_done('22222222-0000-0000-0000-0000000000d1', 5, current_date)$q$, '55000', 'finished', 'with nothing after the end');
SELECT test.ok(public.member_programme_undo('22222222-0000-0000-0000-0000000000d1') #>> '{next,day,name}' = 'Day C', 'the last one can be taken back');
SELECT test.ok(jsonb_array_length(test.m() -> 'history') = 4, 'the history lists what was done');

-- Editing, archiving, replacing, stopping.
SELECT public.programme_save(test.id('p'), 'Strength 2', '', '[{"name": "Only", "weeks": 1, "days": [{"name": "Z", "exercises": []}]}]');
SELECT test.ok((test.m() ->> 'finished')::boolean, 'a programme cut shorter than the sessions done is finished, not broken');
SELECT public.programme_archive(test.id('p'));
SELECT test.ok(jsonb_array_length(public.programme_list()) = 1 AND test.m() ->> 'name' = 'Strength 2', 'archiving hides it but people keep following it');
SELECT test.expect_err(format($q$SELECT public.programme_assign(%L, '22222222-0000-0000-0000-0000000000d3', current_date)$q$, test.id('p')), 'P0002', 'Programme not found', 'an archived programme takes nobody new');
INSERT INTO test.ids VALUES ('p2', public.programme_save(NULL, 'Next', '', test.doc()));
SELECT public.programme_assign(test.id('p2'), '22222222-0000-0000-0000-0000000000d1', current_date);
SELECT test.ok(test.m() ->> 'name' = 'Next' AND (test.m() ->> 'done')::int = 0, 'a new programme replaces the old one');
SELECT public.programme_unassign('22222222-0000-0000-0000-0000000000d1');
SELECT test.ok(test.m() IS NULL, 'and can be stopped');

-- ==========================================================================
-- 3. The logger
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((test.s() #>> '{1,rpe}')::numeric = 8 AND test.s() #>> '{1,note}' = 'Felt good' AND test.s() #>> '{1,swapped_from}' = 'Back Squat', 'effort, note and swap are kept');
SELECT test.ok((test.s() #>> '{0,warmup}')::boolean AND NOT (test.s() #>> '{1,warmup}')::boolean, 'and warm-ups marked');
SELECT test.ok((public.portal_exercise_history('leg press') #>> '{best,weight_kg}')::numeric = 120, 'a warm-up is never the best set');
SELECT test.ok(public.portal_exercise_history('Leg Press') ->> 'last_note' = 'Felt good', 'the last note comes back');
SELECT test.expect_err($q$SELECT public.portal_workout_save(NULL, current_date, 'x', '[{"exercise": "A", "reps": 1, "rpe": 11}]')$q$, '22023', 'Effort is 1 to 10', 'effort is checked');
SELECT test.expect_err(format($q$SELECT public.portal_workout_save(NULL, current_date, 'x', '[{"exercise": "A", "reps": 1, "note": "%s"}]')$q$, repeat('n', 201)), '22023', '200 characters', 'notes are short');
SELECT test.expect_err($q$SELECT public.portal_workout_save(NULL, current_date, 'x', '[{"exercise": "A"}]')$q$, '22023', 'Reps are', 'reps are required');

SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(jsonb_array_length(public.member_exercise_history('22222222-0000-0000-0000-0000000000d1', 'Leg Press') -> 'sessions') = 0, 'a trainer does not see an unshared log''s history');
SELECT test.ok(public.member_exercise_history('22222222-0000-0000-0000-0000000000d1', 'Bench Press') ->> 'last_note' = 'Pause', 'but sees the sessions they logged');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_fitness_share('22222222-0000-0000-0000-0000000000d1', true);
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(jsonb_array_length(public.member_exercise_history('22222222-0000-0000-0000-0000000000d1', 'Leg Press') -> 'sessions') = 1, 'until it is shared');

-- ==========================================================================
-- 4. Who may
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.expect_err(format($q$SELECT public.programme_get(%L)$q$, test.id('p2')), 'P0002', NULL, 'another business cannot open it');
SELECT test.expect_err(format($q$SELECT public.programme_save(%L, 'Mine', '', test.doc())$q$, test.id('p2')), 'P0002', NULL, 'or change it');
SELECT test.expect_err($q$SELECT public.member_programme('22222222-0000-0000-0000-0000000000d1')$q$, 'P0002', 'Member not found', 'or see its members');
SELECT test.become('00000000-0000-0000-0000-0000000000d2');
SELECT test.expect_err($q$SELECT public.programme_list()$q$, '42501', 'manage members', 'a role without members.manage is refused');
SELECT test.become('00000000-0000-0000-0000-0000000000e1');
SELECT test.ok(jsonb_array_length(public.programme_list()) = 0, 'a business without a plan can look');
SELECT test.expect_err($q$SELECT public.programme_save(NULL, 'X', '', test.doc())$q$, '42501', 'subscription', 'but not build');
SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.portal_programmes()$q$, '42501', NULL, 'signed-out people see nothing');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.expect_err($q$SELECT * FROM public.programmes$q$, '42501', NULL, 'the tables are closed');
SELECT test.expect_err($q$SELECT public.programme_state('22222222-0000-0000-0000-0000000000d1')$q$, '42501', NULL, 'and so are the helpers');

RESET ROLE;
DO $$ BEGIN RAISE NOTICE 'ALL PASSED: % checks', (SELECT n FROM test.counter); END $$;
ROLLBACK;
