-- Tests for 20270121090000_public_pages.sql: names, when a page can be seen, what it shows
-- and never shows, enquiries that become leads, visits, who may look and change.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/public_pages.test.sql
-- Everything runs in one transaction that is rolled back.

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


CREATE FUNCTION test.expect_hint(p_sql text, p_hint text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE v_hint text;
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION 'TEST FAILED: % (expected %, got no error)', p_label, p_hint;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'TEST FAILED:%' THEN RAISE; END IF;
  GET STACKED DIAGNOSTICS v_hint = PG_EXCEPTION_HINT;
  IF v_hint IS DISTINCT FROM p_hint THEN RAISE EXCEPTION 'TEST FAILED: % (expected %, got % "%")', p_label, p_hint, v_hint, SQLERRM; END IF;
  UPDATE test.counter SET n = n + 1;
END;
$$;


-- Whoever asks without an account, from one address.
CREATE FUNCTION test.visitor(p_ip text DEFAULT '9.9.9.9') RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM test.become_anon();
  PERFORM set_config('request.headers', jsonb_build_object('x-forwarded-for', p_ip || ', 10.0.0.1')::text, true);
END;
$$;
CREATE FUNCTION test.keys(p_v jsonb) RETURNS text
LANGUAGE sql AS $$ SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(p_v) AS k $$;

-- --------------------------------------------------------------------------
-- Fixtures: Alpha Gym (a1 admin, a2 front desk, a3 coach, a4 cashier), Bravo, a trainer
-- (b1), Charlie with no plan (d1), a second gym called Alpha Gym (f1); customer c1.
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev', '{}'), ('00000000-0000-0000-0000-0000000000a2', 'desk@alpha.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000a3', 'coach@alpha.dev', '{}'), ('00000000-0000-0000-0000-0000000000a4', 'till@alpha.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000b1', 'pt@bravo.dev', '{}'), ('00000000-0000-0000-0000-0000000000d1', 'admin@charlie.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000f1', 'admin@second.dev', '{}'), ('00000000-0000-0000-0000-0000000000c1', 'c1@mail.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000e1', 'owner@mtdrb.dev', '{}');
INSERT INTO public.platform_admins (user_id) VALUES ('00000000-0000-0000-0000-0000000000e1');
INSERT INTO public.tenants (id, name, kind) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Gym', 'gym'),
  ('bbbbbbbb-0000-0000-0000-000000000001', 'مدرب خالد', 'trainer'), ('dddddddd-0000-0000-0000-000000000001', 'Charlie Gym', 'gym'),
  ('ffffffff-0000-0000-0000-000000000001', 'Alpha Gym', 'gym');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000a2', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  ('00000000-0000-0000-0000-0000000000a3', 'aaaaaaaa-0000-0000-0000-000000000001', 'trainer'),
  ('00000000-0000-0000-0000-0000000000a4', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  ('00000000-0000-0000-0000-0000000000b1', 'bbbbbbbb-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000d1', 'dddddddd-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000f1', 'ffffffff-0000-0000-0000-000000000001', 'admin');
INSERT INTO public.gym_settings (tenant_id, currency, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'BHD', '{"general": {"timezone": "Asia/Bahrain"}}'), ('bbbbbbbb-0000-0000-0000-000000000001', 'AED', '{}'),
  ('dddddddd-0000-0000-0000-000000000001', 'BHD', '{}'), ('ffffffff-0000-0000-0000-000000000001', 'BHD', '{}');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end)
SELECT x.id::uuid, 'active', 'pro', 30, 'USD', 'apple', 'rc_' || x.id, now() + interval '20 days'
FROM unnest(ARRAY['aaaaaaaa-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', 'ffffffff-0000-0000-0000-000000000001']) AS x (id);
SELECT set_config('request.jwt.claims', '', true);
INSERT INTO public.trainers (id, tenant_id, first_name, last_name, email, phone, status, specialties, metadata) VALUES
  ('d0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Hala', 'Secretsurname', 'hala@alpha.dev', '+97339990000', 'active', ARRAY['Boxing'], '{}'),
  ('d0000000-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000001', 'Khaled', 'PT', 'pt@bravo.dev', NULL, 'active', '{}', '{"is_owner": true}');
INSERT INTO public.plans (id, tenant_id, name, price, duration, status) VALUES
  ('e0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Gold', 30, 30, 'active'),
  ('e0000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'Old plan', 10, 30, 'inactive'),
  ('e0000000-0000-0000-0000-000000000009', 'bbbbbbbb-0000-0000-0000-000000000001', 'Ten sessions', 900, 60, 'active');
INSERT INTO public.classes (id, tenant_id, name, trainer_id, start_time, end_time, capacity, status) VALUES
  ('c0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Boxing', 'd0000000-0000-0000-0000-000000000001', now() + interval '1 day', now() + interval '25 hours', 2, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000001', 'PT with Sara Ali', 'd0000000-0000-0000-0000-000000000001', now() + interval '1 day', now() + interval '25 hours', 1, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'Called off', 'd0000000-0000-0000-0000-000000000001', now() + interval '1 day', now() + interval '25 hours', 9, 'cancelled'),
  ('c0000000-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001', 'Next month', 'd0000000-0000-0000-0000-000000000001', now() + interval '20 days', now() + interval '481 hours', 9, 'scheduled'),
  ('c0000000-0000-0000-0000-000000000009', 'bbbbbbbb-0000-0000-0000-000000000001', 'Session with Noor', 'd0000000-0000-0000-0000-000000000002', now() + interval '1 day', now() + interval '25 hours', 4, 'scheduled');
DELETE FROM public.branches;
INSERT INTO public.branches (tenant_id, name, address, phone, is_active, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Seef', 'Road 2819, Seef', '+97317000000', true,
   '{"manager_name": "Private Person", "business_hours": {"sunday": {"is_open": true, "open_time": "06:00", "close_time": "22:00"}, "friday": {"is_open": false, "open_time": "09:00"}, "monday": {"is_open": true, "open_time": "<b>", "close_time": "22:00"}}}'),
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Closed one', 'Nowhere', NULL, false, '{}');
CREATE FUNCTION test.mid(p_n integer) RETURNS uuid LANGUAGE sql AS $$ SELECT ('11111111-0000-0000-0000-' || lpad(p_n::text, 12, '0'))::uuid $$;
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, phone, membership_type, join_date, status, membership_status)
SELECT test.mid(n), 'aaaaaaaa-0000-0000-0000-000000000001', 'Member' || n, 'Privatename', 'p' || n || '@a.dev', '+97333000' || lpad(n::text, 3, '0'), 'Gold', current_date - 100, 'active', 'active'
FROM generate_series(1, 2) AS n;
INSERT INTO public.class_bookings (tenant_id, class_id, member_id, status)
SELECT 'aaaaaaaa-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', test.mid(n), 'booked' FROM generate_series(1, 2) AS n;
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
CREATE TEMP TABLE r_role AS SELECT public.staff_role_save(NULL, 'Cashier', 'employee', ARRAY['pos.use', 'billing.view']) AS r;
SELECT public.staff_set_role('00000000-0000-0000-0000-0000000000a4', 'employee', (SELECT (r->>'id')::uuid FROM r_role));

-- --------------------------------------------------------------------------
-- Names
-- --------------------------------------------------------------------------
RESET ROLE;
SELECT test.ok(public.page_slug('Gold''s Gym') = 'golds-gym' AND public.page_slug('نادي القوة') = 'nady-alqwa' AND public.page_slug('  Café  Fit & Co. ') = 'cafe-fit-co'
  AND public.page_slug('مُحَمَّد') = 'mhmd' AND public.page_slug('!!') IS NULL AND public.page_slug(NULL) IS NULL, 'a name as an address, in either language');
SELECT test.ok(length(public.page_slug(repeat('long name ', 9))) <= 30 AND public.page_slug(repeat('long name ', 9)) !~ '-$', 'cut to size, and never ending in a dash');
SELECT test.ok(public.page_name_reserved('mtdrb') AND public.page_name_reserved('mtdrb-official') AND public.page_name_reserved('support') AND NOT public.page_name_reserved('alpha-gym'), 'names that look like ours');

-- --------------------------------------------------------------------------
-- Publishing the listing makes the page
-- --------------------------------------------------------------------------
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok((SELECT p ->> 'state' = 'none' AND p -> 'handle' = 'null' AND p ->> 'suggested' = 'alpha-gym' AND p -> 'can_edit' = 'true' FROM public.my_page() AS p), 'no page yet, and a name to start with');
INSERT INTO public.marketplace_profiles (tenant_id, published, city, headline, bio) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', false, 'Manama', 'Boxing and strength', 'We open early.');
SELECT test.ok(public.my_page() ->> 'state' = 'none', 'a listing kept to oneself makes none');
UPDATE public.marketplace_profiles SET published = true WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.ok((SELECT p ->> 'state' = 'live' AND p ->> 'handle' = 'alpha-gym' AND p -> 'suggested' = 'null' FROM public.my_page() AS p), 'published: the page is there, under the gym''s name');
SELECT test.become('00000000-0000-0000-0000-0000000000f1');
INSERT INTO public.marketplace_profiles (tenant_id, published, city) VALUES ('ffffffff-0000-0000-0000-000000000001', true, 'Riffa');
SELECT test.ok(public.my_page() ->> 'handle' = 'alpha-gym-riffa', 'a second gym of that name gets its city');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok(public.my_page() ->> 'suggested' = 'mdrb-khald', 'an Arabic name is written in letters an address can have');
SELECT test.ok((SELECT p ->> 'state' = 'live' AND p ->> 'handle' = 'mdrb-khald' AND p -> 'listed' = 'false' FROM public.my_page_save(true, NULL, NULL, false, false) AS p), 'a page without being in the marketplace');

-- --------------------------------------------------------------------------
-- What anyone sees
-- --------------------------------------------------------------------------
SELECT test.visitor();
SELECT test.put('page', public.public_page('Alpha-Gym '));
SELECT test.ok((SELECT p ->> 'name' = 'Alpha Gym' AND p ->> 'handle' = 'alpha-gym' AND p -> 'listed' = 'true' AND p ->> 'headline' = 'Boxing and strength' AND p ->> 'city' = 'Manama'
                  AND p ->> 'currency' = 'BHD' AND p ->> 'time_zone' = 'Asia/Bahrain' AND (p ->> 'price_from')::numeric = 30 FROM (SELECT test.v('page') AS p) AS x), 'the page, however the name is typed');
SELECT test.ok(test.keys(test.v('page')) = 'accepting,bio,city,classes,country_code,cover_path,currency,handle,headline,instagram,kind,languages,listed,locations,logo_path,name,offer,offers_in_person,offers_online,plans,price_from,rating_avg,rating_count,specialties,team,tenant_id,time_zone,whatsapp',
  'exactly these, so nothing new becomes public unnoticed');
SELECT test.ok(jsonb_array_length(test.v('page') -> 'plans') = 1 AND test.v('page') -> 'plans' -> 0 ->> 'name' = 'Gold' AND test.v('page') -> 'team' = '[{"first_name": "Hala", "specialties": ["Boxing"]}]'::jsonb, 'plans on sale, and first names');
SELECT test.ok(test.v('page') -> 'classes' = '[]'::jsonb AND test.v('page') -> 'locations' = '[]'::jsonb AND test.v('page') -> 'whatsapp' = 'null'::jsonb, 'nothing an admin has not said yes to');
SELECT test.ok((SELECT p -> 'classes' = '[]'::jsonb AND p -> 'team' = '[]'::jsonb AND p -> 'listed' = 'false' AND p ->> 'kind' = 'trainer' FROM public.public_page('mdrb-khald') AS p), 'a trainer''s sessions are never on their page');
SELECT test.ok(public.public_page('nobody') IS NULL AND public.public_page(NULL) IS NULL AND public.public_page('') IS NULL, 'a name nobody has');

SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok((SELECT p ->> 'whatsapp' = '97333112200' AND p ->> 'instagram' = 'alpha.gym' AND p -> 'show_classes' = 'true' FROM public.my_page_save(true, '+٩٧٣ 3311 2200', 'https://www.instagram.com/Alpha.Gym/?hl=en', true, true) AS p), 'a number and an account however they are typed');
SELECT test.ok((SELECT p ->> 'whatsapp' = '97333112200' FROM public.my_page_save(true, '3311 2200', 'alpha.gym', true, true) AS p), 'a number typed the local way gets the gym''s country code');
RESET ROLE;
SELECT test.ok((SELECT string_agg(COALESCE(public.page_phone(x.t::uuid, x.n), '-'), ' ' ORDER BY x.i) FROM (VALUES
  (1, 'bbbbbbbb-0000-0000-0000-000000000001', '050 123 4567'), (2, 'bbbbbbbb-0000-0000-0000-000000000001', '0044 7700 900123'), (3, 'bbbbbbbb-0000-0000-0000-000000000001', '+44 7700 900123'),
  (4, 'bbbbbbbb-0000-0000-0000-000000000001', '971501234567'), (5, 'cccccccc-0000-0000-0000-000000000001', '0501234567'), (6, 'aaaaaaaa-0000-0000-0000-000000000001', ' ')) AS x (i, t, n))
  = '971501234567 447700900123 447700900123 971501234567 0501234567 -', 'and a whole one stays as it is: a business with no country is asked for the code');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.visitor();
SELECT test.put('page', public.public_page('alpha-gym'));
SELECT test.ok((SELECT jsonb_array_length(p -> 'classes') = 1 AND p -> 'classes' -> 0 ->> 'name' = 'Boxing' AND p -> 'classes' -> 0 ->> 'coach' = 'Hala' AND p -> 'classes' -> 0 -> 'full' = 'true' FROM (SELECT test.v('page') AS p) AS x), 'group classes of the week: not one-to-one, called off or far away');
SELECT test.ok((SELECT jsonb_array_length(p -> 'locations') = 1 AND p -> 'locations' -> 0 ->> 'address' = 'Road 2819, Seef' AND p -> 'locations' -> 0 -> 'hours' -> 'sunday' = '{"open": "06:00", "close": "22:00"}'::jsonb
                  AND p -> 'locations' -> 0 -> 'hours' -> 'friday' = 'null'::jsonb AND p -> 'locations' -> 0 -> 'hours' -> 'monday' = 'null'::jsonb FROM (SELECT test.v('page') AS p) AS x), 'open locations and their hours, and only times that are times');
SELECT test.ok(test.v('page')::text !~* '(Privatename|Member1|Secretsurname|hala@|admin@|3999|17000000|Private Person|Sara Ali)', 'and never a member, a surname, or a way to reach anybody that was not chosen');

-- When it cannot be seen
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok(public.my_page_save(false, '97333112200', NULL, true, true) ->> 'state' = 'off', 'switched off');
UPDATE public.marketplace_profiles SET published = false WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
UPDATE public.marketplace_profiles SET published = true WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.ok(public.my_page() ->> 'state' = 'off', 'publishing again does not switch it back on');
SELECT test.visitor();
SELECT test.ok(public.public_page('alpha-gym') IS NULL, 'off is off');
SELECT test.expect_hint($q$SELECT public.public_enquiry('alpha-gym', 'Noor', '33001122')$q$, 'page_gone', 'and takes no enquiries');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT public.my_page_save(true, '97333112200', NULL, true, true);
RESET ROLE;
UPDATE public.platform_switches SET enabled = false WHERE key = 'public_pages';
SELECT test.ok(public.page_state('aaaaaaaa-0000-0000-0000-000000000001') = 'paused' AND public.public_page('alpha-gym') IS NULL, 'every page can be paused');
UPDATE public.platform_switches SET enabled = true WHERE key = 'public_pages';
INSERT INTO public.marketplace_blocks (tenant_id, reason, hidden_by) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Not a gym', '00000000-0000-0000-0000-0000000000e1');
SELECT test.ok(public.page_state('aaaaaaaa-0000-0000-0000-000000000001') = 'hidden' AND public.public_page('alpha-gym') IS NULL, 'a listing MTDRB hid hides the page');
DELETE FROM public.marketplace_blocks;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
UPDATE public.platform_subscriptions SET current_period_end = now() - interval '1 day' WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.ok(public.page_state('aaaaaaaa-0000-0000-0000-000000000001') = 'no_plan' AND public.public_page('alpha-gym') IS NULL, 'no plan, no page');
UPDATE public.platform_subscriptions SET current_period_end = now() + interval '9 days' WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.ok(public.public_page('alpha-gym') IS NOT NULL, 'and it is back with the plan');

-- --------------------------------------------------------------------------
-- The name
-- --------------------------------------------------------------------------
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.expect_hint($q$SELECT public.my_page_link('ab')$q$, 'page_name_bad', 'too short');
SELECT test.expect_hint($q$SELECT public.my_page_link('alpha gym')$q$, 'page_name_bad', 'no spaces');
SELECT test.expect_hint($q$SELECT public.my_page_link('-alpha-')$q$, 'page_name_bad', 'no dash at an end');
SELECT test.expect_hint($q$SELECT public.my_page_link('نادي')$q$, 'page_name_bad', 'letters an address can have');
SELECT test.expect_hint($q$SELECT public.my_page_link('mtdrb-help')$q$, 'page_name_reserved', 'not ours');
SELECT test.expect_hint($q$SELECT public.my_page_link('alpha-gym-riffa')$q$, 'page_name_taken', 'not somebody else''s');
SELECT test.ok((SELECT p ->> 'handle' = 'alpha' AND p -> 'old_links' = '["alpha-gym"]'::jsonb FROM public.my_page_link(' Alpha ') AS p), 'a new name');
SELECT test.visitor();
SELECT test.ok(public.public_page('alpha-gym') ->> 'handle' = 'alpha', 'the old one still opens the page, and says the new one');
SELECT test.become('00000000-0000-0000-0000-0000000000f1');
SELECT test.expect_hint($q$SELECT public.my_page_link('alpha-gym')$q$, 'page_name_taken', 'and nobody else can take it');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok((SELECT p ->> 'handle' = 'alpha-gym' AND p -> 'old_links' = '["alpha"]'::jsonb FROM public.my_page_link('alpha-gym') AS p), 'back to the old one');
SELECT public.my_page_link('alpha-' || n) FROM generate_series(1, 4) AS n;
SELECT test.expect_hint($q$SELECT public.my_page_link('alpha-5')$q$, 'page_name_limit', 'six names at most');
SELECT test.ok(public.my_page_link('alpha-gym') ->> 'handle' = 'alpha-gym', 'going back is always possible');
SELECT test.expect_hint($q$SELECT public.my_page_save(true, '33', NULL, true, true)$q$, 'page_whatsapp', 'a whole WhatsApp number');
SELECT test.expect_hint($q$SELECT public.my_page_save(true, NULL, 'not a name!', true, true)$q$, 'page_instagram', 'an Instagram name');

-- --------------------------------------------------------------------------
-- Enquiries
-- --------------------------------------------------------------------------
SELECT test.visitor();
SELECT test.expect_hint($q$SELECT public.public_enquiry('alpha-gym', '  ', '33001122')$q$, 'lead_name', 'a name');
SELECT test.expect_hint($q$SELECT public.public_enquiry('alpha-gym', 'Buy at http://x.co', '33001122')$q$, 'lead_name', 'not an address');
SELECT test.expect_hint($q$SELECT public.public_enquiry('alpha-gym', 'Noor')$q$, 'lead_contact', 'some way to reach them');
SELECT test.expect_hint($q$SELECT public.public_enquiry('alpha-gym', 'Noor', '12')$q$, 'lead_phone', 'a whole number');
SELECT test.expect_hint($q$SELECT public.public_enquiry('alpha-gym', 'Noor', 'call me maybe 33001122')$q$, 'lead_phone', 'only a number');
SELECT test.expect_hint($q$SELECT public.public_enquiry('alpha-gym', 'Noor', NULL, 'a@b')$q$, 'lead_email', 'a whole email address');
SELECT test.expect_hint($q$SELECT public.public_enquiry('alpha-gym', 'Noor', '33001122', NULL, NULL, NULL, repeat('x', 501))$q$, 'lead_note', 'a message that fits');
SELECT test.expect_hint($q$SELECT public.public_enquiry('alpha-gym', 'Noor', '33001122', NULL, NULL, NULL, 'see www.spam.example')$q$, 'page_links', 'no links');
SELECT test.expect_hint($q$SELECT public.public_enquiry('alpha-gym', 'Noor', '33001122', NULL, 'e0000000-0000-0000-0000-000000000002')$q$, 'page_choice', 'a plan on the page, not one put away');
SELECT test.expect_hint($q$SELECT public.public_enquiry('alpha-gym', 'Noor', '33001122', NULL, NULL, 'c0000000-0000-0000-0000-000000000002')$q$, 'page_choice', 'nor a private session');
SELECT test.expect_hint($q$SELECT public.public_enquiry('alpha-gym', 'Noor', '33001122', NULL, 'e0000000-0000-0000-0000-000000000009')$q$, 'page_choice', 'nor another business''s plan');
SELECT test.ok(public.public_enquiry('alpha-gym', ' Noor   Al  Khalifa ', '٣٣٠٠١١٢٢', ' Noor@Mail.dev ', 'e0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', E'Is there a ladies'' class?\nThank you', 'instagram') = '{"sent": true}'::jsonb, 'sent');
RESET ROLE;
SELECT test.ok((SELECT l.first_name = 'Noor' AND l.last_name = 'Al Khalifa' AND l.phone = '33001122' AND l.email = 'noor@mail.dev' AND l.source = 'instagram' AND l.stage = 'new' AND l.from_page
                  AND l.created_by IS NULL AND l.note IS NULL AND l.message = E'Is there a ladies'' class?\nThank you' AND l.plan_id = 'e0000000-0000-0000-0000-000000000001'
                FROM public.leads AS l WHERE l.tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'a lead, with where they came from');
SELECT test.ok((SELECT array_agg(n.user_id ORDER BY n.user_id) FROM public.app_notices AS n WHERE n.kind = 'lead')
  = ARRAY['00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2']::uuid[], 'whoever looks after leads is told, and nobody else');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok((SELECT i ->> 'message' LIKE 'Is there%' AND i -> 'from_page' = 'true' AND i ->> 'class' = 'Boxing' AND i ->> 'class_at' IS NOT NULL AND i ->> 'plan' = 'Gold' FROM jsonb_array_elements(public.lead_list() -> 'items') AS i), 'the front desk reads it');
SELECT public.lead_move((SELECT (i ->> 'id')::uuid FROM jsonb_array_elements(public.lead_list() -> 'items') AS i), 'contacted', NULL, current_date + 9);

SELECT test.visitor('8.8.8.8');
SELECT test.ok(public.public_enquiry('alpha-gym', 'Somebody', '+973 3300 1122', 'other@mail.dev', NULL, NULL, 'Any news?', 'qr') = '{"sent": true}'::jsonb, 'the same answer when they are on the list already');
RESET ROLE;
SELECT test.ok((SELECT count(*) = 1 AND bool_and(l.message = E'Any news?\nIs there a ladies'' class?\nThank you' AND l.next_on = public.attendance_local_date(l.tenant_id, now()) AND l.stage = 'contacted'
                  AND l.first_name = 'Noor' AND l.email = 'noor@mail.dev' AND l.source = 'instagram') FROM public.leads AS l WHERE l.tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001'),
  'not a second entry: to answer today, and how to reach them is as it was');
SELECT test.visitor('8.8.8.8');
SELECT public.public_enquiry('alpha-1', 'Omar', NULL, 'omar@mail.dev', NULL, NULL, NULL, 'a poster');
RESET ROLE;
SELECT test.ok((SELECT l.source = 'website' AND l.last_name = '' AND l.message IS NULL FROM public.leads AS l WHERE l.email = 'omar@mail.dev'), 'by an old name too, from somewhere else');

-- The door is shut
UPDATE public.marketplace_profiles SET accepting_clients = false WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.visitor();
SELECT test.ok(public.public_page('alpha-gym') -> 'accepting' = 'false', 'the page says it is full');
SELECT test.expect_hint($q$SELECT public.public_enquiry('alpha-gym', 'Zed', '33001199')$q$, 'page_closed', 'and takes nobody');
RESET ROLE;
UPDATE public.marketplace_profiles SET accepting_clients = true WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';

-- Limits
SELECT test.visitor('7.7.7.7');
SELECT public.public_enquiry('mdrb-khald', 'P' || n, '5012' || lpad(n::text, 5, '0')) FROM generate_series(1, 20) AS n;
SELECT test.expect_hint($q$SELECT public.public_enquiry('mdrb-khald', 'P21', '501200021')$q$, 'page_busy', 'twenty an hour from one address');
SELECT test.visitor('7.7.7.8');
SELECT test.ok(public.public_enquiry('mdrb-khald', 'P22', '501200022') IS NOT NULL, 'another address may');
RESET ROLE;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.rate_limits AS r WHERE r.key LIKE '%7.7.7%'), 'no address is kept');

-- --------------------------------------------------------------------------
-- Visits
-- --------------------------------------------------------------------------
SELECT test.visitor('6.6.6.6');
SELECT public.public_page_seen('alpha-gym', 'Instagram');
SELECT public.public_page_seen('alpha-gym');
SELECT public.public_page_seen('alpha-gym', 'instagram', true);
SELECT public.public_page_seen('alpha-gym', 'javascript:alert(1)');
SELECT public.public_page_seen('nobody', 'qr');
SELECT test.become('00000000-0000-0000-0000-0000000000a3');
SELECT public.public_page_seen('alpha-gym', 'qr');
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.ok((SELECT p -> 'views' = '3' AND p -> 'contacts' = '1' AND p -> 'enquiries' = '2' AND p -> 'can_edit' = 'false' FROM public.my_page() AS p), 'three visits, one tap and two enquiries: its own staff are not visitors');
SELECT test.ok((SELECT p -> 'sources' @> '[{"source": "instagram", "views": 1, "contacts": 1, "enquiries": 1}, {"source": "direct", "views": 1}, {"source": "other", "views": 1, "enquiries": 1}]'::jsonb FROM public.my_page() AS p), 'and where they came from');
SELECT public.lead_convert((SELECT (i ->> 'id')::uuid FROM jsonb_array_elements(public.lead_list() -> 'items') AS i WHERE i ->> 'first_name' = 'Omar'));
SELECT test.ok(public.my_page() -> 'joined' = '1', 'one of them joined');
SELECT public.lead_convert((SELECT (i ->> 'id')::uuid FROM jsonb_array_elements(public.lead_list() -> 'items') AS i WHERE i ->> 'first_name' = 'Noor'), test.mid(1));
RESET ROLE;
ALTER TABLE public.members DISABLE TRIGGER USER;
UPDATE public.members SET user_id = '00000000-0000-0000-0000-0000000000c1' WHERE id = test.mid(1);
ALTER TABLE public.members ENABLE TRIGGER USER;
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.ok((SELECT jsonb_array_length(x) = 1 AND x -> 0 ->> 'business' = 'Alpha Gym' AND x -> 0 ->> 'message' LIKE 'Any news?%' AND x -> 0 ->> 'class' = 'Boxing' AND x -> 0 ->> 'came_from' = 'instagram'
                FROM (SELECT public.portal_export() -> 'page_enquiries' AS x) AS e), 'what somebody wrote is in their own download');
SELECT test.visitor('6.6.6.7');
SELECT count(public.public_page_seen('alpha-gym', 'tiktok')) FROM generate_series(1, 70);
RESET ROLE;
SELECT test.ok((SELECT d.views = 60 FROM public.business_page_days AS d WHERE d.source = 'tiktok'), 'one address cannot make a page look busy');
INSERT INTO public.business_page_days (tenant_id, day, source, views) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', current_date - 500, 'qr', 5), ('aaaaaaaa-0000-0000-0000-000000000001', current_date - 300, 'qr', 5);
SELECT public.page_count('aaaaaaaa-0000-0000-0000-000000000001', 'qr', 1, 0, 0);
SELECT test.ok((SELECT count(*) = 2 FROM public.business_page_days AS d WHERE d.source = 'qr'), 'a year is kept');

-- --------------------------------------------------------------------------
-- The directory, the sitemap and the marketplace
-- --------------------------------------------------------------------------
SELECT test.visitor();
SELECT test.ok((SELECT string_agg(i ->> 'handle', ',' ORDER BY i ->> 'handle') = 'alpha-gym,alpha-gym-riffa' AND d -> 'next' = 'null' FROM public.page_directory() AS d, jsonb_array_elements(d -> 'items') AS i GROUP BY d), 'who is in the marketplace and has a page');
SELECT test.ok((SELECT i ->> 'handle' = 'alpha-gym' AND i -> 'tenant_id' IS NULL FROM jsonb_array_elements(public.page_directory(NULL, 'gym', NULL, 'manama') -> 'items') AS i), 'by city');
SELECT test.ok(public.page_directory('boxing') #>> '{items,0,handle}' = 'alpha-gym' AND public.page_directory(NULL, 'trainer') -> 'items' = '[]'::jsonb, 'by words and by kind: a page outside the marketplace is not listed');
SELECT test.ok((SELECT string_agg(h.handle, ',' ORDER BY h.handle) FROM public.page_handles() AS h) = 'alpha-gym,alpha-gym-riffa', 'the same ones for search engines');
SELECT test.ok(public.marketplace_profile('aaaaaaaa-0000-0000-0000-000000000001') ->> 'handle' = 'alpha-gym', 'the app has a link to share');
SELECT test.become('00000000-0000-0000-0000-0000000000f1');
SELECT public.my_page_save(false, NULL, NULL, false, false);
SELECT test.visitor();
SELECT test.ok(public.page_directory(NULL, NULL, NULL, 'riffa') -> 'items' = '[]'::jsonb AND public.marketplace_profile('ffffffff-0000-0000-0000-000000000001') -> 'handle' = 'null'::jsonb, 'a page that is off is in neither');

-- --------------------------------------------------------------------------
-- Who may
-- --------------------------------------------------------------------------
SELECT test.become('00000000-0000-0000-0000-0000000000a2');
SELECT test.expect_err($q$SELECT public.my_page_save(false, NULL, NULL, false, false)$q$, '42501', NULL, 'the front desk does not change the page');
SELECT test.expect_err($q$SELECT public.my_page_link('mine-now')$q$, '42501', NULL, 'nor its name');
SELECT test.become('00000000-0000-0000-0000-0000000000a3');
SELECT test.expect_err('SELECT public.my_page()', '42501', NULL, 'not a gym''s coach');
SELECT test.become('00000000-0000-0000-0000-0000000000a4');
SELECT test.expect_err('SELECT public.my_page()', '42501', NULL, 'not a role without members');
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err('SELECT public.my_page()', '42501', NULL, 'not a customer');
SELECT test.become('00000000-0000-0000-0000-0000000000d1');
SELECT test.ok(public.my_page_link('charlie') ->> 'state' = 'no_plan', 'without a plan the page can be made ready');
SELECT test.become('00000000-0000-0000-0000-0000000000b1');
SELECT test.ok((SELECT p -> 'views' = '0' AND p -> 'enquiries' = '21' FROM public.my_page() AS p), 'each business sees its own numbers');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT set_config('request.jwt.claims', (current_setting('request.jwt.claims')::jsonb || '{"client_id": "chatgpt"}')::text, true);
SELECT test.expect_err('SELECT public.my_page()', '42501', NULL, 'an AI app''s token does not open it');
SELECT test.expect_err($q$SELECT public.my_page_link('robot')$q$, '42501', NULL, 'nor change it');
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.expect_err('SELECT * FROM public.business_pages', '42501', NULL, 'the tables are closed');
SELECT test.expect_err($q$INSERT INTO public.business_links (handle, tenant_id) VALUES ('stolen', 'aaaaaaaa-0000-0000-0000-000000000001')$q$, '42501', NULL, 'to writing');
SELECT test.expect_err('SELECT * FROM public.business_page_days', '42501', NULL, 'and to counting');
SELECT test.become_anon();
SELECT test.expect_err('SELECT public.my_page()', '42501', NULL, 'nobody without signing in');
RESET ROLE;
SELECT test.ok((SELECT string_agg(p.proname, ',' ORDER BY p.proname) FROM pg_proc AS p
                WHERE p.pronamespace = 'public'::regnamespace AND has_function_privilege('anon', p.oid, 'EXECUTE') AND (p.proname LIKE 'page\_%' OR p.proname LIKE 'public\_%' OR p.proname LIKE 'my\_page%'))
  = 'page_directory,page_handles,public_enquiry,public_page,public_page_seen', 'what is open to everyone');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM pg_proc AS p WHERE p.pronamespace = 'public'::regnamespace AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
  AND p.proname IN ('page_name_reserved', 'page_slug', 'page_free_name', 'page_state', 'page_start', 'page_from_listing', 'page_caller', 'page_source', 'page_count', 'page_admin_tenant')), 'the helpers are not for the browser');
DELETE FROM public.tenants WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.business_links AS l WHERE l.handle LIKE 'alpha-gym') AND NOT EXISTS (SELECT 1 FROM public.business_page_days AS d WHERE d.tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'it all goes with the business');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
