-- Tests for 20261228090000_client_file.sql (notes, injuries, tags, goals,
-- measurements, questionnaire, waiver and progress photos).
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/client_file.test.sql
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

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000d2', 'limited@coach.dev'), ('00000000-0000-0000-0000-0000000000d3', 'coach2@coach.dev');
INSERT INTO public.tenant_roles (id, tenant_id, name, base_role, permissions)
VALUES ('99999999-0000-4000-8000-000000000001', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'Viewer', 'trainer', '{}');
INSERT INTO public.memberships (user_id, tenant_id, role, custom_role_id) VALUES
  ('00000000-0000-0000-0000-0000000000d2', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'trainer', '99999999-0000-4000-8000-000000000001'),
  ('00000000-0000-0000-0000-0000000000d3', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'trainer', NULL);
UPDATE public.members SET metadata = '{"measurements": [
  {"label": "Weight", "value": "84.5 kg", "date": "2026-01-10"}, {"label": "Waist", "value": "about 90", "date": "2026-01-10"},
  {"label": "Hip", "value": "99", "date": "soon"}, {"label": "Arm", "value": "38cm", "date": "2026-02-01T10:00:00Z"}]}'
WHERE id = '22222222-0000-0000-0000-0000000000d1';
CREATE FUNCTION test.f() RETURNS jsonb LANGUAGE sql AS $$ SELECT public.member_file('22222222-0000-0000-0000-0000000000d1') $$;
CREATE FUNCTION test.yes(p boolean) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_build_object('heart_condition', p, 'chest_pain_activity', false,
  'chest_pain_rest', false, 'loses_balance_dizziness', false, 'bone_joint_problem', false, 'blood_pressure_medication', false, 'other_reason', false, 'extra', 'x') $$;
CREATE FUNCTION test.goal(p text) RETURNS jsonb LANGUAGE sql AS $$ SELECT g FROM jsonb_array_elements(test.f() -> 'goals') AS g WHERE g ->> 'what' = p OR g ->> 'title' = p $$;

-- ==========================================================================
-- 1. Notes, tags, injuries
-- ==========================================================================
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(test.f() -> 'tags' = '[]'::jsonb AND test.f() -> 'notes' = '[]'::jsonb AND test.f() #> '{intake,parq}' = 'null'::jsonb, 'a new client''s file is empty');
INSERT INTO test.ids VALUES ('n1', public.member_note_save('22222222-0000-0000-0000-0000000000d1', NULL, current_date - 1, '  Slept badly ', true));
SELECT public.member_note_save('22222222-0000-0000-0000-0000000000d1', NULL, current_date, 'Good session');
SELECT test.ok(test.f() #>> '{notes,0,body}' = 'Slept badly' AND (test.f() #>> '{notes,0,mine}')::boolean, 'pinned notes come first');
SELECT public.member_note_save('22222222-0000-0000-0000-0000000000d1', test.id('n1'), current_date - 1, 'Slept well', false);
SELECT test.ok(test.f() #>> '{notes,1,body}' = 'Slept well', 'a note can be corrected');
SELECT test.expect_err($q$SELECT public.member_note_save('22222222-0000-0000-0000-0000000000d1', NULL, current_date, '  ')$q$, '22023', 'can''t be empty', 'a note says something');
SELECT test.expect_err(format($q$SELECT public.member_note_save('22222222-0000-0000-0000-0000000000d2', %L, current_date, 'x')$q$, test.id('n1')), 'P0002', 'Note not found', 'a note stays with its client');
SELECT public.member_tags_set('22222222-0000-0000-0000-0000000000d1', ARRAY[' VIP ', 'vip', '', 'Morning']);
SELECT test.ok(test.f() -> 'tags' = '["VIP", "Morning"]'::jsonb, 'tags are trimmed, in order, once each');
SELECT test.expect_err($q$SELECT public.member_tags_set('22222222-0000-0000-0000-0000000000d1', ARRAY(SELECT 't' || g FROM generate_series(1, 11) AS g))$q$, '22023', '10 tags', 'up to ten');
INSERT INTO test.ids VALUES ('i', public.member_injury_save('22222222-0000-0000-0000-0000000000d1', NULL, 'Knee', 'moderate', 'Left', ARRAY['squat', 'lunge', 'squat'], current_date - 30));
SELECT test.ok(test.f() #> '{injuries,0,avoid}' = '["lunge", "squat"]'::jsonb, 'an injury lists what to avoid');
SELECT test.expect_err($q$SELECT public.member_injury_save('22222222-0000-0000-0000-0000000000d1', NULL, 'Knee', 'bad')$q$, '22023', 'Severity', 'severity is checked');
SELECT test.expect_err($q$SELECT public.member_injury_save('22222222-0000-0000-0000-0000000000d1', NULL, 'Knee', 'mild', '', ARRAY['jumping'])$q$, '22023', 'Unknown movement', 'and the movements');
SELECT test.expect_err($q$SELECT public.member_injury_save('22222222-0000-0000-0000-0000000000d1', NULL, 'Knee', 'mild', '', '{}', current_date, current_date - 3)$q$, '22023', 'dates', 'and the dates');
SELECT test.ok((public.member_file_flags() #>> '{22222222-0000-0000-0000-0000000000d1,injuries}')::int = 1, 'the clients list counts open injuries');
SELECT public.member_injury_save('22222222-0000-0000-0000-0000000000d1', test.id('i'), 'Knee', 'mild', '', '{}', NULL, current_date);
SELECT test.ok((public.member_file_flags() #>> '{22222222-0000-0000-0000-0000000000d1,injuries}')::int = 0, 'until they heal');

-- ==========================================================================
-- 2. Measurements and goals
-- ==========================================================================
SELECT test.ok(jsonb_array_length(test.f() -> 'measurements') = 2, 'older measurements that start with a number and have a date are shown');
SELECT test.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(test.f() -> 'measurements') AS m WHERE m ->> 'what' = 'Weight' AND (m ->> 'value')::numeric = 84.5 AND m ->> 'unit' = 'kg' AND m -> 'id' = 'null'::jsonb), 'with their value and unit');
SELECT public.member_measurement_save('22222222-0000-0000-0000-0000000000d1', current_date - 1, 'weight', 82, 'kg');
SELECT public.member_measurement_save('22222222-0000-0000-0000-0000000000d1', current_date - 1, 'Weight', 81.456, 'kg');
SELECT test.ok(jsonb_array_length(test.f() -> 'measurements') = 3 AND (test.f() #>> '{measurements,0,value}')::numeric = 81.46, 'a second reading that day corrects the first');
SELECT test.expect_err($q$SELECT public.member_measurement_save('22222222-0000-0000-0000-0000000000d1', current_date, 'fat', 90, '%')$q$, '22023', 'value and unit', 'an impossible one is refused');
INSERT INTO test.ids VALUES ('g', public.member_goal_save('22222222-0000-0000-0000-0000000000d1', NULL, 'measurement', 'weight', '', 84.5, 78, current_date - 60, current_date + 60));
SELECT public.member_goal_save('22222222-0000-0000-0000-0000000000d1', NULL, 'lift', 'Bench Press', '', 50, 80, current_date - 10);
SELECT public.member_goal_save('22222222-0000-0000-0000-0000000000d1', NULL, 'sessions', '', '', NULL, 12, current_date - 10);
SELECT public.member_goal_save('22222222-0000-0000-0000-0000000000d1', NULL, 'other', '', 'Run the marathon', NULL, NULL, current_date);
SELECT public.member_workout_save('22222222-0000-0000-0000-0000000000d1', NULL, current_date, 'x', '[{"exercise": "bench press", "reps": 3, "weight_kg": 60}, {"exercise": "Bench Press", "reps": 1, "weight_kg": 99, "warmup": true}]');
SELECT test.ok((test.goal('weight') ->> 'current')::numeric = 81.46, 'a weight goal follows the latest reading');
SELECT test.ok((test.goal('Bench Press') ->> 'current')::numeric = 60, 'a lift goal follows the heaviest working set');
SELECT test.ok(test.goal('Run the marathon') IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(test.f() -> 'goals') AS g WHERE g ->> 'kind' = 'sessions' AND (g ->> 'current')::int = 0), 'other kinds are kept too');
SELECT test.expect_err($q$SELECT public.member_goal_save('22222222-0000-0000-0000-0000000000d1', NULL, 'lift', '', '', 1, 2, current_date)$q$, '22023', 'can''t be empty', 'a lift goal names the lift');
SELECT test.expect_err($q$SELECT public.member_goal_save('22222222-0000-0000-0000-0000000000d1', NULL, 'sessions', '', '', 0, NULL, current_date)$q$, '22023', 'target', 'and a goal has a target');
SELECT test.expect_err($q$SELECT public.member_goal_save('22222222-0000-0000-0000-0000000000d1', NULL, 'sessions', '', '', 0, 9, current_date, current_date - 1)$q$, '22023', 'after the start', 'in the future');
RESET ROLE;
INSERT INTO public.fitness_workouts (id, user_id, performed_on) VALUES ('77777777-0000-4000-8000-000000000001', '00000000-0000-0000-0000-0000000000c1', current_date);
INSERT INTO public.fitness_sets (workout_id, position, exercise, reps, weight_kg) VALUES ('77777777-0000-4000-8000-000000000001', 1, 'Bench Press', 1, 75);
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok((test.goal('Bench Press') ->> 'current')::numeric = 60, 'the customer''s own log stays out of it');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.portal_fitness_share('22222222-0000-0000-0000-0000000000d1', true);
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok((test.goal('Bench Press') ->> 'current')::numeric = 75, 'until they share it');

-- ==========================================================================
-- 3. Questionnaire and waiver
-- ==========================================================================
SELECT test.expect_err($q$SELECT public.member_clearance_set('22222222-0000-0000-0000-0000000000d2', current_date)$q$, '55000', 'questionnaire first', 'nothing to clear yet');
SELECT test.expect_err($q$SELECT public.member_intake_save('22222222-0000-0000-0000-0000000000d1', NULL, NULL, 'C One')$q$, '55000', 'no waiver', 'nothing to sign yet');
SELECT public.business_waiver_set('I train at my own risk and have told my coach about my health.');
SELECT test.become('00000000-0000-0000-0000-0000000000d3');
SELECT test.expect_err($q$SELECT public.business_waiver_set('Another text that is long enough')$q$, '42501', 'admin', 'only an admin words the waiver');
SELECT test.ok(public.business_waiver_get() LIKE 'I train%', 'every trainer can read it');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok(jsonb_array_length(public.portal_intake()) = 2 AND EXISTS (SELECT 1 FROM jsonb_array_elements(public.portal_intake()) AS x WHERE x ->> 'business' = 'Delta PT' AND x ->> 'waiver' LIKE 'I train%'), 'the customer sees what each business asks for');
SELECT test.expect_err($q$SELECT public.portal_intake_save('22222222-0000-0000-0000-0000000000d1', '{"heart_condition": true}')$q$, '22023', 'every health question', 'every question is answered');
SELECT public.portal_intake_save('22222222-0000-0000-0000-0000000000d1', test.yes(true), 'Murmur', 'C One');
SELECT test.expect_err($q$SELECT public.portal_intake_save('22222222-0000-0000-0000-0000000000d2', test.yes(false))$q$, 'P0002', 'Membership not found', 'only their own');
SELECT test.expect_err($q$SELECT public.member_file('22222222-0000-0000-0000-0000000000d1')$q$, '42501', NULL, 'a customer cannot open the trainer''s file');
SELECT test.ok(public.portal_client_progress()::text NOT LIKE '%Slept%' AND public.portal_client_progress()::text LIKE '%marathon%', 'they see goals and measurements, never the notes');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok((test.f() #>> '{intake,needs_clearance}')::boolean AND test.f() #>> '{intake,waiver_name}' = 'C One' AND NOT (test.f() #> '{intake,parq}') ? 'extra', 'a yes needs a doctor''s clearance');
SELECT public.member_clearance_set('22222222-0000-0000-0000-0000000000d1', current_date);
SELECT test.ok(NOT (test.f() #>> '{intake,needs_clearance}')::boolean, 'which the trainer records');
SELECT public.business_waiver_set('A brand new waiver text, agreed later.');
SELECT test.ok(test.f() #>> '{intake,waiver_text}' LIKE 'I train%', 'a signed waiver keeps the words that were signed');
SELECT public.member_intake_save('22222222-0000-0000-0000-0000000000d1', test.yes(true));
SELECT test.ok((test.f() #>> '{intake,needs_clearance}')::boolean, 'new answers need a new clearance');

-- ==========================================================================
-- 4. Photos
-- ==========================================================================
SELECT test.expect_err($q$SELECT public.member_photo_add('22222222-0000-0000-0000-0000000000d1', current_date, 'front', 'photos/dddddddd-dddd-4ddd-8ddd-dddddddddddd/22222222-0000-0000-0000-0000000000d1/abcdefgh1.jpg')$q$, '22023', 'Upload', 'a photo is uploaded first');
INSERT INTO storage.objects (bucket_id, name) VALUES ('client-photos', 'photos/dddddddd-dddd-4ddd-8ddd-dddddddddddd/22222222-0000-0000-0000-0000000000d1/abcdefgh1.jpg');
INSERT INTO test.ids VALUES ('ph', public.member_photo_add('22222222-0000-0000-0000-0000000000d1', current_date, 'front', 'photos/dddddddd-dddd-4ddd-8ddd-dddddddddddd/22222222-0000-0000-0000-0000000000d1/abcdefgh1.jpg'));
SELECT test.expect_err($q$SELECT public.member_photo_add('22222222-0000-0000-0000-0000000000d2', current_date, 'front', 'photos/dddddddd-dddd-4ddd-8ddd-dddddddddddd/22222222-0000-0000-0000-0000000000d1/abcdefgh1.jpg')$q$, '22023', NULL, 'and filed under its own client');
SELECT test.expect_err($q$INSERT INTO storage.objects (bucket_id, name) VALUES ('client-photos', 'photos/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/x/abcdefgh1.jpg')$q$, '42501', NULL, 'nobody uploads into another business');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'client-photos') = 0, 'the customer cannot list the photos');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'client-photos') = 0, 'nor can another business');
SELECT test.become('00000000-0000-0000-0000-0000000000d2');
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'client-photos') = 0, 'nor a role without members.manage');
SELECT test.expect_err($q$SELECT test.f()$q$, '42501', 'manage members', 'who cannot open the file either');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok((SELECT count(*) FROM storage.objects WHERE bucket_id = 'client-photos') = 1, 'the trainer can');
SELECT public.member_file_delete('22222222-0000-0000-0000-0000000000d1', 'photo', test.id('ph'));
SELECT test.ok(test.f() -> 'photos' = '[]'::jsonb, 'a photo can be deleted');
SELECT test.expect_err(format($q$SELECT public.member_file_delete('22222222-0000-0000-0000-0000000000d2', 'goal', %L)$q$, test.id('g')), 'P0002', NULL, 'only through its own client');
SELECT test.expect_err($q$SELECT * FROM public.member_notes$q$, '42501', NULL, 'the tables are closed');
SELECT test.expect_err($q$SELECT * FROM public.storage_cleanup$q$, '42501', NULL, 'and the clean-up list');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.expect_err($q$SELECT test.f()$q$, 'P0002', 'Member not found', 'another business sees nothing');
SELECT test.become('00000000-0000-0000-0000-0000000000e1');
SELECT test.expect_err($q$SELECT public.member_note_save('22222222-0000-0000-0000-0000000000e2', NULL, current_date, 'x')$q$, '42501', 'subscription', 'a business without a plan cannot add');
SELECT test.become_anon();
SELECT test.expect_err($q$SELECT public.portal_intake()$q$, '42501', NULL, 'signed-out people see nothing');
RESET ROLE;
SELECT test.ok((SELECT count(*) FROM public.storage_cleanup WHERE path LIKE '%abcdefgh1.jpg') = 1, 'its file is queued for removal');
INSERT INTO public.member_photos (tenant_id, member_id, taken_on, pose, path) VALUES ('dddddddd-dddd-4ddd-8ddd-dddddddddddd', '22222222-0000-0000-0000-0000000000d1', current_date, 'back', 'p2');
DELETE FROM public.members WHERE id = '22222222-0000-0000-0000-0000000000d1';
SELECT test.ok((SELECT count(*) FROM public.storage_cleanup WHERE path = 'p2') = 1 AND NOT EXISTS (SELECT 1 FROM public.member_notes), 'deleting a client deletes the file, photos included');

DO $$ BEGIN RAISE NOTICE 'ALL PASSED: % checks', (SELECT n FROM test.counter); END $$;
ROLLBACK;
