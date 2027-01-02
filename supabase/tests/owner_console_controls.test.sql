-- Tests for 20270113090000_owner_console_controls.sql: community reports, marketplace
-- listings, switches, announcements, business details and account help from the owner console.
-- Same setup as the other platform tests (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/owner_console_controls.test.sql
-- Everything runs in one transaction that is rolled back.

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO PUBLIC;
CREATE TABLE test.counter (n integer NOT NULL);
INSERT INTO test.counter VALUES (0);
GRANT ALL ON test.counter TO PUBLIC;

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

CREATE FUNCTION test.become(p_user uuid, p_aal text, p_session uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'role', 'authenticated', 'aal', p_aal, 'session_id', p_session,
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

CREATE FUNCTION test.owner() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM test.become('00000000-0000-0000-0000-0000000000a1', 'aal2', '11111111-1111-1111-1111-111111111111');
END;
$$;

-- --------------------------------------------------------------------------
-- Fixtures: the owner (a1), a gym's admin (b1), a trainer (b2), and customers c1 (owns the
-- community), c2 (its admin, wrote the post), c3 (a member who reports), c4 (unconfirmed).
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, created_at, last_sign_in_at, email_confirmed_at) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'owner@test.dev',   now() - interval '90 days', now(), now()),
  ('00000000-0000-0000-0000-0000000000b1', 'gym@test.dev',     now() - interval '80 days', now(), now()),
  ('00000000-0000-0000-0000-0000000000b2', 'trainer@test.dev', now() - interval '80 days', now(), now()),
  ('00000000-0000-0000-0000-0000000000c1', 'host@test.dev',    now() - interval '60 days', now(), now()),
  ('00000000-0000-0000-0000-0000000000c2', 'writer@test.dev',  now() - interval '50 days', now(), now()),
  ('00000000-0000-0000-0000-0000000000c3', 'reader@test.dev',  now() - interval '40 days', now(), now()),
  ('00000000-0000-0000-0000-0000000000c4', 'waiting@test.dev', now() - interval '1 day', NULL, NULL),
  ('00000000-0000-0000-0000-0000000000d1', 'newgym@test.dev',  now(), now(), now()),
  ('00000000-0000-0000-0000-0000000000d2', 'newcoach@test.dev', now(), now(), now());
INSERT INTO auth.sessions (id, user_id, aal) VALUES
  ('11111111-1111-1111-1111-111111111111', '00000000-0000-0000-0000-0000000000a1', 'aal2');
INSERT INTO auth.mfa_factors (user_id, friendly_name, factor_type, status) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'owner phone', 'totp', 'verified');
INSERT INTO public.platform_admins (user_id, note) VALUES ('00000000-0000-0000-0000-0000000000a1', 'owner');

INSERT INTO public.tenants (id, name, kind) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Gym', 'gym'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'Coach Bee', 'trainer');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000b1', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000b2', 'aaaaaaaa-0000-0000-0000-000000000002', 'admin');
INSERT INTO public.gym_settings (tenant_id, currency, vat_enabled, vat_rate, metadata) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'BHD', true, 10,
   '{"general": {"gym_name": "Alpha Gym", "country": "BH", "timezone": "Asia/Bahrain", "logo_url": "x"}, "tax": {"name": "VAT"}}');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions (tenant_id, plan_tier, status, payment_provider, amount, currency, current_period_end) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'pro', 'active', 'manual', 0, 'USD', NULL);
SELECT set_config('request.jwt.claims', '', true);
INSERT INTO public.marketplace_profiles (tenant_id, published, headline, bio, city, country_code) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', true, 'Lift with us', 'A gym', 'Manama', 'BH'),
  ('aaaaaaaa-0000-0000-0000-000000000002', false, 'Coaching', NULL, 'Riffa', 'BH');

INSERT INTO public.communities (id, owner_id, name, description, is_public, join_code) VALUES
  ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'Dawn Runners', 'We run', true, 'ABCDEFG2'),
  ('cccccccc-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c2', 'Quiet Club', '', false, 'ABCDEFG3');
INSERT INTO public.community_members (community_id, user_id, role) VALUES
  ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'owner'),
  ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c2', 'admin'),
  ('cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c3', 'member'),
  ('cccccccc-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c2', 'owner');
INSERT INTO public.community_posts (id, community_id, author_id, kind, body) VALUES
  ('dddddddd-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c2', 'update', 'Buy my miracle pills'),
  ('dddddddd-0000-0000-0000-000000000002', 'cccccccc-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', 'update', 'See you at six'),
  ('dddddddd-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000c2', 'update', 'Private words');
INSERT INTO public.community_reports (id, reporter_id, community_id, post_id, reason, note, created_at) VALUES
  ('eeeeeeee-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c3', 'cccccccc-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000001', 'spam', 'Selling things', now() - interval '3 hours'),
  ('eeeeeeee-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000b1', 'cccccccc-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000001', 'other', NULL, now() - interval '2 hours'),
  ('eeeeeeee-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000c3', 'cccccccc-0000-0000-0000-000000000001', NULL, 'harassment', NULL, now() - interval '1 hour');

-- --------------------------------------------------------------------------
-- 1. Closed to everyone but the owner
-- --------------------------------------------------------------------------
SELECT test.ok((SELECT bool_and(c.relrowsecurity) FROM pg_class c WHERE c.oid IN (
  'public.marketplace_blocks'::regclass, 'public.platform_switches'::regclass, 'public.platform_announcements'::regclass)), 'new tables: RLS on');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM unnest(ARRAY['marketplace_blocks', 'platform_switches', 'platform_announcements']) AS t(n),
                unnest(ARRAY['anon', 'authenticated']) AS r(n), unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE']) AS p(n)
  WHERE has_table_privilege(r.n, 'public.' || t.n, p.n)), 'new tables: nobody reaches them directly');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM unnest(ARRAY['public.platform_reason(text)', 'public.feature_is_on(text)', 'public.community_me()',
                             'public.marketplace_is_listed(uuid)', 'public.tenant_has_money(uuid)', 'public.tenants_signups_guard()']) AS f(n),
                unnest(ARRAY['anon', 'authenticated']) AS r(n)
  WHERE has_function_privilege(r.n, f.n, 'EXECUTE')), 'helpers stay internal');
SELECT test.ok(has_function_privilege('anon', 'public.app_switches()', 'EXECUTE')
               AND NOT has_function_privilege('anon', 'public.my_announcements()', 'EXECUTE')
               AND NOT has_function_privilege('anon', 'public.marketplace_listing_notice()', 'EXECUTE'), 'anon may only ask what is switched on');

DO $$
DECLARE
  c text;
  who uuid;
BEGIN
  FOREACH who IN ARRAY ARRAY['00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000c1']::uuid[] LOOP
    FOREACH c IN ARRAY ARRAY[
      $q$SELECT public.platform_list_switches()$q$,
      $q$SELECT public.platform_reminders_summary()$q$,
      $q$SELECT public.platform_set_switch('communities', false, 'because')$q$,
      $q$SELECT public.platform_list_reports()$q$,
      $q$SELECT public.platform_resolve_report('eeeeeeee-0000-0000-0000-000000000001', 'remove_post', 'because')$q$,
      $q$SELECT public.platform_list_communities()$q$,
      $q$SELECT public.platform_delete_community('cccccccc-0000-0000-0000-000000000001', 'Dawn Runners', 'because')$q$,
      $q$SELECT public.platform_list_listings()$q$,
      $q$SELECT public.platform_hide_listing('aaaaaaaa-0000-0000-0000-000000000001', 'because')$q$,
      $q$SELECT public.platform_show_listing('aaaaaaaa-0000-0000-0000-000000000001', 'because')$q$,
      $q$SELECT public.platform_list_announcements()$q$,
      $q$SELECT public.platform_save_announcement(NULL, 'everyone', 'info', 'Hello all', 'مرحبا بكم')$q$,
      $q$SELECT public.platform_end_announcement('eeeeeeee-0000-0000-0000-000000000001')$q$,
      $q$SELECT public.platform_business_settings('aaaaaaaa-0000-0000-0000-000000000001')$q$,
      $q$SELECT public.platform_update_business('aaaaaaaa-0000-0000-0000-000000000001', 'because', 'Mine now')$q$,
      $q$SELECT public.platform_confirm_email('00000000-0000-0000-0000-0000000000c4', 'because')$q$,
      $q$SELECT public.platform_record_sign_in_email('00000000-0000-0000-0000-0000000000c1', 'reset')$q$,
      $q$SELECT public.platform_list_owners()$q$
    ] LOOP
      PERFORM test.become(who, 'aal2', NULL);
      PERFORM test.expect_err(c, '42501', 'forbidden', 'only the owner: ' || c);
    END LOOP;
  END LOOP;
  RESET ROLE;
END;
$$;

-- --------------------------------------------------------------------------
-- 2. Community reports
-- --------------------------------------------------------------------------
SELECT test.owner();
SELECT test.ok((public.platform_list_reports() ->> 'total')::int = 3, 'three open reports');
SELECT test.ok(public.platform_list_reports() #>> '{rows,0,id}' = 'eeeeeeee-0000-0000-0000-000000000001', 'the oldest comes first');
SELECT test.ok(public.platform_list_reports() #>> '{rows,0,post,body}' = 'Buy my miracle pills', 'the reported post is shown');
SELECT test.ok(public.platform_list_reports() #>> '{rows,0,post,author_email}' = 'writer@test.dev', 'and who wrote it');
SELECT test.ok(public.platform_list_reports()::text NOT LIKE '%reader@test.dev%' AND public.platform_list_reports()::text NOT LIKE '%gym@test.dev%', 'never who reported it');
SELECT test.ok(public.platform_list_reports()::text NOT LIKE '%See you at six%' AND public.platform_list_reports()::text NOT LIKE '%Private words%', 'never a post nobody reported');
SELECT test.expect_err($$SELECT public.platform_list_reports('everything')$$, '22023', NULL, 'an unknown status is refused');
SELECT test.expect_err($$SELECT public.platform_resolve_report('eeeeeeee-0000-0000-0000-000000000001', 'remove_post', 'x')$$, '22023', 'reason', 'a reason is needed');
SELECT test.expect_err($$SELECT public.platform_resolve_report('eeeeeeee-0000-0000-0000-000000000001', 'burn', 'because')$$, '22023', NULL, 'an unknown action is refused');
SELECT test.expect_err($$SELECT public.platform_resolve_report('eeeeeeee-0000-0000-0000-000000000003', 'remove_post', 'because')$$, '55000', NULL, 'a report about a community has no post to remove');
SELECT test.ok((public.platform_resolve_report('eeeeeeee-0000-0000-0000-000000000001', 'remove_post', 'Selling pills') ->> 'closed')::int = 2, 'removing the post closes both reports about it');
SELECT test.ok((public.platform_list_reports() ->> 'total')::int = 1, 'one left');
SELECT test.ok((public.platform_list_reports('closed') ->> 'total')::int = 2 AND public.platform_list_reports('closed') #>> '{rows,0,resolution}' = 'post_removed', 'the closed ones say how');
SELECT test.expect_err($$SELECT public.platform_resolve_report('eeeeeeee-0000-0000-0000-000000000001', 'dismiss', 'again')$$, '55000', 'already closed', 'a closed report stays closed');
SELECT test.ok((public.platform_resolve_report('eeeeeeee-0000-0000-0000-000000000003', 'dismiss', 'Nothing wrong') ->> 'closed')::int = 1, 'the other is dismissed');
RESET ROLE;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.community_posts WHERE id = 'dddddddd-0000-0000-0000-000000000001')
               AND EXISTS (SELECT 1 FROM public.community_posts WHERE id = 'dddddddd-0000-0000-0000-000000000002'), 'only the reported post is gone');
SELECT test.ok((SELECT count(*) FROM public.platform_audit_log WHERE action = 'remove_post' AND details ->> 'reason' = 'Selling pills') = 1, 'and it is in the audit log');

-- --------------------------------------------------------------------------
-- 3. Communities
-- --------------------------------------------------------------------------
SELECT test.owner();
SELECT test.ok((public.platform_list_communities() ->> 'total')::int = 2, 'both communities are listed');
SELECT test.ok((public.platform_list_communities('dawn') #>> '{rows,0,members}')::int = 3, 'found by name, with how many members');
SELECT test.ok((public.platform_list_communities('writer@') #>> '{rows,0,name}') = 'Quiet Club', 'found by the owner''s email');
SELECT test.ok((public.platform_list_communities(NULL, 'private') ->> 'total')::int = 1 AND (public.platform_list_communities(NULL, 'reported') ->> 'total')::int = 0, 'the filters work');
SELECT test.ok(public.platform_list_communities()::text NOT LIKE '%Private words%' AND public.platform_list_communities()::text NOT LIKE '%ABCDEFG%', 'no posts and no invite codes');
SELECT test.expect_err($$SELECT public.platform_delete_community('cccccccc-0000-0000-0000-000000000002', 'quiet club', 'because')$$, '22023', 'does not match', 'the exact name is needed');
SELECT test.ok((public.platform_delete_community('cccccccc-0000-0000-0000-000000000002', 'Quiet Club', 'Breaks the rules') ->> 'deleted')::boolean, 'a community is deleted');
SELECT test.ok(public.platform_customer_detail('00000000-0000-0000-0000-0000000000c2') #>> '{audit,0,action}' = 'delete_community', 'and it shows on its owner''s page');
RESET ROLE;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.community_posts WHERE id = 'dddddddd-0000-0000-0000-000000000003'), 'with its posts');

-- --------------------------------------------------------------------------
-- 4. Marketplace listings
-- --------------------------------------------------------------------------
SELECT test.ok(public.marketplace_is_listed('aaaaaaaa-0000-0000-0000-000000000001'), 'Alpha Gym is listed');
SELECT test.owner();
SELECT test.ok((public.platform_list_listings() #>> '{counts,live}')::int = 1 AND (public.platform_list_listings() #>> '{counts,off}')::int = 1, 'one live, one not published');
SELECT test.expect_err($$SELECT public.platform_show_listing('aaaaaaaa-0000-0000-0000-000000000001', 'because')$$, '55000', 'not hidden', 'nothing to show again yet');
SELECT test.ok((public.platform_hide_listing('aaaaaaaa-0000-0000-0000-000000000001', 'The photo is not yours') ->> 'hidden')::boolean, 'the listing is taken down');
SELECT test.ok(public.platform_list_listings(NULL, 'hidden') #>> '{rows,0,hidden_reason}' = 'The photo is not yours', 'the console says why');
SELECT test.ok((public.platform_business_settings('aaaaaaaa-0000-0000-0000-000000000001') #>> '{listing,hidden}')::boolean, 'and so does the business''s page');
RESET ROLE;
SELECT test.ok(NOT public.marketplace_is_listed('aaaaaaaa-0000-0000-0000-000000000001'), 'nobody finds it any more');
SELECT test.become('00000000-0000-0000-0000-0000000000b1', 'aal1', NULL);
SELECT test.ok(public.marketplace_listing_notice() ->> 'reason' = 'The photo is not yours', 'the business is told why');
UPDATE public.marketplace_profiles SET published = true, headline = 'Back again' WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT test.expect_err($$DELETE FROM public.marketplace_blocks$$, '42501', NULL, 'and cannot lift it');
SELECT test.become('00000000-0000-0000-0000-0000000000b2', 'aal1', NULL);
SELECT test.ok(NOT (public.marketplace_listing_notice() ->> 'hidden')::boolean, 'another business sees nothing hidden');
SELECT test.become('00000000-0000-0000-0000-0000000000c1', 'aal1', NULL);
SELECT test.ok(public.marketplace_listing_notice() IS NULL, 'a customer has no listing');
RESET ROLE;
SELECT test.ok(NOT public.marketplace_is_listed('aaaaaaaa-0000-0000-0000-000000000001'), 'publishing again does not bring it back');
SELECT test.owner();
SELECT public.platform_show_listing('aaaaaaaa-0000-0000-0000-000000000001', 'Photo replaced');
RESET ROLE;
SELECT test.ok(public.marketplace_is_listed('aaaaaaaa-0000-0000-0000-000000000001'), 'the owner brings it back');

-- --------------------------------------------------------------------------
-- 5. Switches
-- --------------------------------------------------------------------------
SELECT test.become_anon();
SELECT test.ok(public.app_switches() = '{"gym_signups": true, "trainer_signups": true, "marketplace": true, "communities": true, "ai_connector": true, "reminders": true, "notifications": true, "public_pages": true, "friend_invites": true, "recipes": true}'::jsonb, 'everything starts on, and says nothing else');
SELECT test.owner();
SELECT test.ok(public.platform_reminders_summary() @> '{"email_ready": false, "businesses": 0, "emailed_7d": 0, "waiting_email": 0}', 'reminders: counts, and that email is not set up');
SELECT test.expect_err($$SELECT public.platform_set_switch('everything', false, 'because')$$, '22023', NULL, 'an unknown switch is refused');
SELECT public.platform_set_switch('marketplace', false, 'Checking listings');
SELECT public.platform_set_switch('communities', false, 'Cleaning up');
SELECT public.platform_set_switch('gym_signups', false, 'Full');
SELECT public.platform_set_switch('gym_signups', false, 'Full');
RESET ROLE;
SELECT test.ok((SELECT count(*) FROM public.platform_audit_log WHERE action = 'set_switch') = 3, 'setting it to what it was records nothing');
SELECT test.ok(NOT public.marketplace_is_listed('aaaaaaaa-0000-0000-0000-000000000001'), 'marketplace off: nothing is listed');
SELECT test.become('00000000-0000-0000-0000-0000000000c1', 'aal1', NULL);
SELECT test.expect_err($$SELECT public.community_mine()$$, 'P0001', 'paused', 'communities off: they are paused');
SELECT test.ok(jsonb_typeof(public.portal_export()) = 'object', 'the customer''s own copy still works');
SELECT test.become('00000000-0000-0000-0000-0000000000d1', 'aal1', NULL);
SELECT test.expect_err($$SELECT public.create_tenant_with_membership('New Gym')$$, 'P0001', 'paused', 'gym sign-ups off: no new gym');
SELECT test.become('00000000-0000-0000-0000-0000000000d2', 'aal1', NULL);
SELECT test.ok(public.create_trainer_workspace('New Coach') IS NOT NULL, 'trainers still sign up');
SELECT test.owner();
SELECT public.platform_set_switch('trainer_signups', false, 'Full too');
SELECT public.platform_set_switch('gym_signups', true, 'Open again');
SELECT public.platform_set_switch('communities', true, 'Done');
SELECT public.platform_set_switch('marketplace', true, 'Done');
SELECT test.become('00000000-0000-0000-0000-0000000000c3', 'aal1', NULL);
SELECT test.expect_err($$SELECT public.create_trainer_workspace('Third Coach')$$, 'P0001', 'paused', 'trainer sign-ups off: no new trainer');
SELECT test.ok(jsonb_typeof(public.community_mine()) = 'array', 'communities are back');
SELECT test.become('00000000-0000-0000-0000-0000000000d1', 'aal1', NULL);
SELECT test.ok(public.create_tenant_with_membership('New Gym') IS NOT NULL, 'gyms sign up again');
RESET ROLE;

-- --------------------------------------------------------------------------
-- 6. Announcements
-- --------------------------------------------------------------------------
SELECT test.owner();
SELECT test.expect_err($$SELECT public.platform_save_announcement(NULL, 'gyms', 'info', 'English only', '')$$, '22023', 'Arabic', 'both languages are needed');
SELECT test.expect_err($$SELECT public.platform_save_announcement(NULL, 'gyms', 'info', 'Too late', 'متأخر', NULL, now() - interval '1 hour')$$, '22023', NULL, 'it cannot end in the past');
SELECT public.platform_save_announcement(NULL, 'gyms', 'info', 'For gyms', 'للصالات');
SELECT public.platform_save_announcement(NULL, 'everyone', 'warning', 'For all', 'للجميع');
SELECT public.platform_save_announcement(NULL, 'customers', 'info', 'Later', 'لاحقا', now() + interval '1 day');
SELECT test.ok(jsonb_array_length(public.platform_list_announcements()) = 3, 'three are kept');
SELECT test.ok(public.my_announcements() = '[]'::jsonb, 'the owner sees none');
SELECT test.expect_err($$SELECT public.platform_save_announcement((SELECT (a ->> 'id')::uuid FROM jsonb_array_elements(public.platform_list_announcements()) AS a WHERE a ->> 'message_en' = 'Later'), 'customers', 'info', 'Later', 'لاحقا', NULL, now() + interval '2 hours')$$, '22023', 'end after it starts', 'nor before the start it already has');
SELECT test.become('00000000-0000-0000-0000-0000000000b1', 'aal1', NULL);
SELECT test.ok(jsonb_array_length(public.my_announcements()) = 2 AND public.my_announcements() #>> '{0,message_en}' = 'For all', 'a gym sees both, the warning first');
SELECT test.ok(NOT (public.my_announcements() -> 0) ? 'created_by', 'and not who wrote it');
SELECT test.become('00000000-0000-0000-0000-0000000000b2', 'aal1', NULL);
SELECT test.ok(jsonb_array_length(public.my_announcements()) = 1, 'a trainer sees the one for everyone');
SELECT test.become('00000000-0000-0000-0000-0000000000c1', 'aal1', NULL);
SELECT test.ok(jsonb_array_length(public.my_announcements()) = 1, 'a customer does not see tomorrow''s yet');
SELECT test.owner();
SELECT public.platform_end_announcement((SELECT (a ->> 'id')::uuid FROM jsonb_array_elements(public.platform_list_announcements()) AS a WHERE a ->> 'message_en' = 'For all'));
SELECT public.platform_end_announcement((SELECT (a ->> 'id')::uuid FROM jsonb_array_elements(public.platform_list_announcements()) AS a WHERE a ->> 'message_en' = 'Later'));
SELECT test.ok(jsonb_array_length(public.platform_list_announcements()) = 2, 'one that never started is removed, an ended one is kept');
SELECT test.expect_err($$SELECT public.platform_save_announcement((SELECT (a ->> 'id')::uuid FROM jsonb_array_elements(public.platform_list_announcements()) AS a WHERE a ->> 'state' = 'ended'), 'gyms', 'info', 'Again', 'مرة أخرى')$$, '55000', NULL, 'an ended one cannot be changed');
SELECT test.become('00000000-0000-0000-0000-0000000000c1', 'aal1', NULL);
SELECT test.ok(public.my_announcements() = '[]'::jsonb, 'and customers no longer see it');

-- --------------------------------------------------------------------------
-- 7. A business's details
-- --------------------------------------------------------------------------
SELECT test.owner();
SELECT test.ok(public.platform_business_settings('aaaaaaaa-0000-0000-0000-000000000001') @> '{"country": "BH", "currency": "BHD", "timezone": "Asia/Bahrain", "currency_locked": false}', 'the settings are shown');
SELECT test.expect_err($$SELECT public.platform_update_business('aaaaaaaa-0000-0000-0000-000000000001', 'because', NULL, NULL, 'Mars/Base')$$, '22023', 'time zone', 'an unknown time zone is refused');
SELECT test.expect_err($$SELECT public.platform_update_business('aaaaaaaa-0000-0000-0000-000000000001', 'because')$$, '22023', 'Nothing', 'nothing to change is said');
SELECT public.platform_update_business('aaaaaaaa-0000-0000-0000-000000000001', 'They moved', 'Alpha Fitness', 'sa', 'Asia/Riyadh', 'sar');
RESET ROLE;
SELECT test.ok((SELECT name FROM public.tenants WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001') = 'Alpha Fitness', 'the name changes');
SELECT test.ok((SELECT metadata = '{"general": {"gym_name": "Alpha Fitness", "country": "SA", "timezone": "Asia/Riyadh", "logo_url": "x"}, "tax": {"name": "VAT"}}'::jsonb AND currency = 'SAR' AND vat_rate = 10
                FROM public.gym_settings WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000001'), 'the rest of the settings are kept');
SELECT test.ok((SELECT details #>> '{changes,currency,1}' FROM public.platform_audit_log WHERE action = 'update_business') = 'SAR', 'the audit log keeps before and after');
INSERT INTO public.expenses (tenant_id, category, amount, date, description) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Rent', 100, current_date, 'Rent');
SELECT test.owner();
SELECT test.expect_err($$SELECT public.platform_update_business('aaaaaaaa-0000-0000-0000-000000000001', 'because', NULL, NULL, NULL, 'USD')$$, '55000', 'currency', 'no new currency once money is recorded');
SELECT test.ok((public.platform_business_settings('aaaaaaaa-0000-0000-0000-000000000001') ->> 'currency_locked')::boolean, 'and the page knows');
SELECT public.platform_update_business('aaaaaaaa-0000-0000-0000-000000000002', 'Set up for them', NULL, 'BH', 'Asia/Bahrain', 'BHD');
RESET ROLE;
SELECT test.ok((SELECT currency FROM public.gym_settings WHERE tenant_id = 'aaaaaaaa-0000-0000-0000-000000000002') = 'BHD', 'a business with no settings yet gets them');

-- --------------------------------------------------------------------------
-- 8. Accounts and owners
-- --------------------------------------------------------------------------
SELECT test.owner();
SELECT test.ok(NOT (public.platform_customer_detail('00000000-0000-0000-0000-0000000000c4') #>> '{customer,email_confirmed}')::boolean, 'an unconfirmed email shows');
SELECT test.ok(public.platform_record_sign_in_email('00000000-0000-0000-0000-0000000000c4', 'confirmation') = 'waiting@test.dev', 'the confirmation email can be sent again');
SELECT public.platform_confirm_email('00000000-0000-0000-0000-0000000000c4', 'Checked by phone');
SELECT test.ok((public.platform_customer_detail('00000000-0000-0000-0000-0000000000c4') #>> '{customer,email_confirmed}')::boolean, 'or confirmed by hand');
SELECT test.expect_err($$SELECT public.platform_confirm_email('00000000-0000-0000-0000-0000000000c4', 'again')$$, '55000', 'already', 'once');
SELECT test.expect_err($$SELECT public.platform_record_sign_in_email('00000000-0000-0000-0000-0000000000c4', 'confirmation')$$, '55000', 'already', 'and no more confirmation emails');
SELECT test.expect_err($$SELECT public.platform_record_sign_in_email('00000000-0000-0000-0000-0000000000a1', 'reset')$$, '55000', NULL, 'never for an owner''s own account');
SELECT test.ok((public.platform_tenant_detail('aaaaaaaa-0000-0000-0000-000000000001') #>> '{staff,0,email_confirmed}')::boolean, 'staff show it too');
SELECT test.ok((public.platform_delete_user('00000000-0000-0000-0000-0000000000c4', 'waiting@test.dev', 'Asked by email') ->> 'deleted')::boolean, 'a customer who asks is deleted');
SELECT test.ok(jsonb_array_length(public.platform_list_owners()) = 1 AND public.platform_list_owners() #>> '{0,email}' = 'owner@test.dev'
               AND (public.platform_list_owners() #>> '{0,authenticators}')::int = 1, 'who has owner access');
RESET ROLE;

SELECT 'ALL PASSED: ' || n || ' checks' FROM test.counter;
ROLLBACK;
