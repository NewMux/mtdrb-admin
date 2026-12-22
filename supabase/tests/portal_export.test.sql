-- Tests for 20270109090000_portal_export.sql: a customer downloads their own data.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/portal_export.test.sql
-- Everything runs in one transaction that is rolled back.

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO PUBLIC;
CREATE TABLE test.counter (n integer NOT NULL);
INSERT INTO test.counter VALUES (0);
GRANT ALL ON test.counter TO PUBLIC;
CREATE TABLE test.vars (k text PRIMARY KEY, v text);
GRANT ALL ON test.vars TO PUBLIC;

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

-- Billing rows are written by the service role only (paddle-webhook / console).
CREATE FUNCTION test.as_service() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '{"role":"service_role"}', true);
END;
$$;

CREATE FUNCTION test.set(p_k text, p_v text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO test.vars VALUES (p_k, p_v) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v
$$;
CREATE FUNCTION test.get(p_k text) RETURNS text LANGUAGE sql AS $$ SELECT v FROM test.vars WHERE k = p_k $$;

-- c1 is a member of Alpha (m1, linked) with a log; c2 is another customer, m2 another member.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000c1', 'c1@mail.dev', '{"name":"Cee One"}'),
  ('00000000-0000-0000-0000-0000000000c2', 'secret-two@mail.dev', '{"name":"Secret Two"}');
INSERT INTO public.tenants (id, name) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Gym');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin');
INSERT INTO public.trainers (id, tenant_id, first_name, last_name, email, status) VALUES
  ('f0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Rana', 'Coach', 'rana@alpha.dev', 'active');
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status, trainer_id, metadata) VALUES
  ('11111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Cee', 'One', 'c1@mail.dev', 'Monthly', current_date, 'active', 'active',
   'f0000000-0000-0000-0000-000000000001', '{"notes":"secret staff note"}'),
  ('11111111-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'Secret', 'Two', 'secret-two@mail.dev', 'Monthly', current_date, 'active', 'active', NULL, '{}');
ALTER TABLE public.members DISABLE TRIGGER USER;
UPDATE public.members SET user_id = '00000000-0000-0000-0000-0000000000c1' WHERE id = '11111111-0000-0000-0000-000000000001';
UPDATE public.members SET user_id = '00000000-0000-0000-0000-0000000000c2' WHERE id = '11111111-0000-0000-0000-000000000002';
ALTER TABLE public.members ENABLE TRIGGER USER;
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity, status) VALUES
  ('c1a55000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'HIIT', 'f0000000-0000-0000-0000-000000000001', now() + interval '1 day', now() + interval '25 hours', 9, 'scheduled');
INSERT INTO public.class_bookings (tenant_id, class_id, member_id, status)
SELECT tenant_id, 'c1a55000-0000-0000-0000-000000000001', id, 'booked' FROM public.members;
INSERT INTO public.attendance_events (tenant_id, member_id, external_event_id)
SELECT tenant_id, id, 'visit-' || id FROM public.members;
INSERT INTO public.invoices (tenant_id, member_id, status, due_date, amount, total, paid_amount, currency, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'paid', current_date, 25, 25, 25, 'BHD', '{"invoice_number":"INV-1"}'),
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'draft', current_date, 99, 99, 0, 'BHD', '{"invoice_number":"secret draft"}'),
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000002', 'paid', current_date, 30, 30, 30, 'BHD', '{"invoice_number":"secret-inv"}');
INSERT INTO public.class_waitlist (tenant_id, class_id, member_id)
SELECT tenant_id, 'c1a55000-0000-0000-0000-000000000001', id FROM public.members;
INSERT INTO public.pos_sales (id, tenant_id, sale_number, member_id, cashier_id, subtotal, total, currency, payment_method, notes) VALUES
  ('5a1e0000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'S-1', '11111111-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', 1.25, 1.25, 'BHD', 'cash', 'secret till note'),
  ('5a1e0000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'secret-sale', '11111111-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', 2, 2, 'BHD', 'cash', NULL);
INSERT INTO public.pos_sale_items (tenant_id, sale_id, product_name, sku, unit_price, quantity, line_subtotal, line_total) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '5a1e0000-0000-0000-0000-000000000001', 'Water', 'W', 1.25, 1, 1.25, 1.25),
  ('aaaaaaaa-0000-0000-0000-000000000001', '5a1e0000-0000-0000-0000-000000000002', 'secret snack', 'X', 2, 1, 2, 2);
INSERT INTO public.member_measurements (tenant_id, member_id, measured_on, what, value, unit, recorded_by)
SELECT tenant_id, id, current_date, 'weight', 80, 'kg', '00000000-0000-0000-0000-0000000000a1' FROM public.members;
-- The client file: the customer's own answers, waiver, targets and programme are in;
-- the coach's notes and injuries are not, nor another client's anything.
INSERT INTO public.member_files (tenant_id, member_id, parq, parq_detail, parq_at, waiver_text, waiver_name, waiver_at)
SELECT tenant_id, id, '{"heart": true}', CASE WHEN id = '11111111-0000-0000-0000-000000000001' THEN 'my knee' ELSE 'secret knee' END,
       now(), 'I train at my own risk.', 'Cee One', now() FROM public.members;
INSERT INTO public.member_goals (tenant_id, member_id, kind, what, target_value, started_on)
SELECT tenant_id, id, 'measurement', CASE WHEN id = '11111111-0000-0000-0000-000000000001' THEN 'waist' ELSE 'secret waist' END, 80, current_date FROM public.members;
INSERT INTO public.member_notes (tenant_id, member_id, noted_on, body) SELECT tenant_id, id, current_date, 'secret note' FROM public.members;
INSERT INTO public.member_injuries (tenant_id, member_id, area, severity) SELECT tenant_id, id, 'secret knee injury', 'mild' FROM public.members;
INSERT INTO public.programmes (id, tenant_id, name, blocks) VALUES
  ('90000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Strength 1', '[]'),
  ('90000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'secret plan', '[]');
INSERT INTO public.programme_assignments (id, tenant_id, programme_id, member_id, starts_on) VALUES
  ('91000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', current_date),
  ('91000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000002', current_date);
INSERT INTO public.programme_completions (assignment_id, position, done_on, day_name) VALUES ('91000000-0000-0000-0000-000000000001', 0, current_date, 'Lower');

ALTER TABLE public.fitness_food DISABLE TRIGGER USER;
INSERT INTO public.fitness_profiles (user_id, birth_date, height_cm) VALUES ('00000000-0000-0000-0000-0000000000c1', '1990-05-01', 175);
INSERT INTO public.fitness_food (user_id, eaten_on, meal, name, calories) VALUES
  ('00000000-0000-0000-0000-0000000000c1', current_date - 400, 'lunch', 'Machboos', 600),
  ('00000000-0000-0000-0000-0000000000c1', current_date, 'lunch', 'Salad', 300),
  ('00000000-0000-0000-0000-0000000000c2', current_date, 'lunch', 'secret soup', 200);
INSERT INTO public.fitness_checkins (user_id, day) VALUES ('00000000-0000-0000-0000-0000000000c1', current_date);
ALTER TABLE public.fitness_workouts DISABLE TRIGGER USER;
INSERT INTO public.fitness_workouts (id, user_id, performed_on, title) VALUES
  ('30000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', current_date, 'Legs'),
  ('30000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c2', current_date, 'secret legs');
INSERT INTO public.fitness_workouts (tenant_id, member_id, logged_by, performed_on, title) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a1', current_date, 'Coach session'),
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000a1', current_date, 'secret session');
INSERT INTO public.fitness_sets (workout_id, position, exercise, reps, weight_kg) VALUES
  ('30000000-0000-0000-0000-000000000001', 1, 'Squat', 8, 60);
INSERT INTO public.app_entitlements (user_id, entitlement, status, product_id, store, purchased_at, expires_at) VALUES
  ('00000000-0000-0000-0000-0000000000c1', 'tracking', 'active', 'tracking_yearly', 'app_store', now(), now() + interval '1 year');

SELECT test.become('00000000-0000-0000-0000-0000000000c2');
SELECT test.set('community', public.community_create('Runners', '', NULL, NULL, true)::text);
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT public.community_join(test.get('community')::uuid);

SELECT test.set('x', public.portal_export()::text);
SELECT test.ok(test.get('x')::jsonb #>> '{account,email}' = 'c1@mail.dev' AND test.get('x')::jsonb #>> '{account,name}' = 'Cee One', 'the account');
SELECT test.ok(jsonb_array_length(test.get('x')::jsonb #> '{account,personal_tracking}') = 1, 'the tracking subscription');
SELECT test.ok(test.get('x')::jsonb #>> '{fitness,profile,birth_date}' = '1990-05-01', 'the profile');
SELECT test.ok(jsonb_array_length(test.get('x')::jsonb #> '{fitness,food}') = 2
               AND test.get('x')::jsonb #>> '{fitness,food,0,name}' = 'Machboos', 'the whole food log, oldest first');
SELECT test.ok(jsonb_array_length(test.get('x')::jsonb #> '{fitness,daily_check_ins}') = 1, 'check-ins');
SELECT test.ok((SELECT jsonb_object_agg(w ->> 'title', w -> 'logged_by') FROM jsonb_array_elements(test.get('x')::jsonb #> '{fitness,workouts}') AS w)
               = '{"Legs":null,"Coach session":"Alpha Gym"}'::jsonb, 'their workouts and the ones their gym logged for them');
SELECT test.ok(test.get('x') LIKE '%"Squat"%', 'with the sets');
SELECT test.set('m', (test.get('x')::jsonb #> '{businesses,memberships,0}')::text);
SELECT test.ok(jsonb_array_length(test.get('x')::jsonb #> '{businesses,memberships}') = 1
               AND test.get('m')::jsonb ->> 'business' = 'Alpha Gym' AND test.get('m')::jsonb ->> 'coach' = 'Rana Coach', 'the membership');
SELECT test.ok(jsonb_array_length(test.get('m')::jsonb -> k) = 1, 'the membership''s ' || k)
FROM unnest(ARRAY['bookings', 'waitlists', 'visits', 'invoices', 'purchases', 'measurements', 'targets', 'programmes']) AS k;
SELECT test.ok(test.get('m')::jsonb #>> '{purchases,0,items,0,product}' = 'Water' AND (test.get('m')::jsonb #>> '{purchases,0,total}')::numeric = 1.25, 'with what was bought');
SELECT test.ok(test.get('m')::jsonb #>> '{questionnaire,detail}' = 'my knee' AND test.get('m')::jsonb #>> '{waiver,signed_as}' = 'Cee One'
               AND test.get('m')::jsonb #>> '{targets,0,what}' = 'waist' AND test.get('m')::jsonb #>> '{measurements,0,value}' = '80.00'
               AND test.get('m')::jsonb #>> '{programmes,0,name}' = 'Strength 1' AND test.get('m')::jsonb #>> '{programmes,0,sessions_done,0,session}' = 'Lower',
               'and what their coach keeps with them: answers, waiver, targets, readings and programme');
SELECT test.ok(test.get('x')::jsonb #>> '{community,communities,0,community}' = 'Runners', 'communities');

SELECT test.ok(position('secret' IN lower(test.get('x'))) = 0, 'nothing of another customer''s, no draft and no staff note');
SELECT test.ok(position('00000000-0000-0000-0000-0000000000a1' IN test.get('x')) = 0, 'nor who on the staff wrote a row');

-- Someone with nothing kept still gets a complete, empty document.
RESET ROLE;
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000c3', 'c3@mail.dev');
SELECT test.become('00000000-0000-0000-0000-0000000000c3');
SELECT test.ok(public.portal_export() #> '{fitness,food}' = '[]'::jsonb AND public.portal_export() #> '{businesses,memberships}' = '[]'::jsonb, 'an empty account');
SELECT test.become_anon();
SELECT test.expect_err('SELECT public.portal_export()', '42501', NULL, 'not signed out');
RESET ROLE;

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
