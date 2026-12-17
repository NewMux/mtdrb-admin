-- Tests for 20261215090000_communities.sql (MTDRB Go communities).
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/communities.test.sql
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

CREATE FUNCTION test.id(p_k text) RETURNS uuid
LANGUAGE sql AS $$ SELECT id FROM test.ids WHERE k = p_k $$;

CREATE FUNCTION test.v(p_k text) RETURNS jsonb
LANGUAGE sql AS $$ SELECT v FROM test.vals WHERE k = p_k $$;

-- The post as the caller sees it in community_view.
CREATE FUNCTION test.post(p_community uuid, p_post uuid) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT p FROM jsonb_array_elements(public.community_view(p_community) -> 'posts') AS p WHERE (p ->> 'id')::uuid = p_post
$$;

-- --------------------------------------------------------------------------
-- Fixtures: owner o1, members m1..m3, outsider x9. Nobody is gym staff: a
-- community needs no gym or trainer.
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'o1@mail.dev', '{"first_name":"Omar","last_name":"Haddad"}'),
  ('00000000-0000-0000-0000-0000000000b1', 'm1@mail.dev', '{"first_name":"Lina","last_name":"Farouk"}'),
  ('00000000-0000-0000-0000-0000000000b2', 'm2@mail.dev', '{"full_name":"Sara Ali"}'),
  ('00000000-0000-0000-0000-0000000000b3', 'm3@mail.dev', '{}'),
  ('00000000-0000-0000-0000-0000000000c9', 'x9@mail.dev', '{"first_name":"Yusuf"}');
INSERT INTO test.ids VALUES
  ('o1', '00000000-0000-0000-0000-0000000000a1'),
  ('m1', '00000000-0000-0000-0000-0000000000b1'),
  ('m2', '00000000-0000-0000-0000-0000000000b2'),
  ('m3', '00000000-0000-0000-0000-0000000000b3'),
  ('x9', '00000000-0000-0000-0000-0000000000c9');

-- ==========================================================================
-- 1. Creating a community
-- ==========================================================================
SELECT test.become_anon();
SELECT test.expect_err($$SELECT public.community_create('Anon club')$$, '42501', NULL, 'anon cannot create a community');

SELECT test.become(test.id('o1'));
SELECT test.expect_err($$SELECT public.community_create('X')$$, '22023', 'name of 2 to 60', 'a name needs 2 characters');
SELECT test.expect_err($$SELECT public.community_create('Club', '', '', 'Bahrain')$$, '22023', 'two-letter', 'country is a code');
INSERT INTO test.ids VALUES ('club', public.community_create('  Corniche Runners  ', 'Saturday long runs', 'Manama', 'bh', false));
INSERT INTO test.vals VALUES ('club', public.community_view(test.id('club')));
SELECT test.ok(test.v('club') ->> 'name' = 'Corniche Runners', 'the name is trimmed');
SELECT test.ok(test.v('club') ->> 'role' = 'owner', 'the creator is the owner');
SELECT test.ok((test.v('club') ->> 'member_count')::int = 1, 'the owner counts as a member');
SELECT test.ok((test.v('club') ->> 'is_public')::boolean = false, 'private by default');
SELECT test.ok(test.v('club') ->> 'join_code' ~ '^[A-Z2-9]{8}$', 'the owner sees an 8-character invite code');
SELECT test.ok(test.v('club') ->> 'country_code' = 'BH', 'country upper-cased');

-- ==========================================================================
-- 2. A private community: only with the code
-- ==========================================================================
SELECT test.become(test.id('x9'));
SELECT test.expect_err(format('SELECT public.community_view(%L)', test.id('club')), 'P0002', 'not found', 'an outsider cannot see a private community');
SELECT test.expect_err(format('SELECT public.community_join(%L)', test.id('club')), 'P0002', 'not found', 'a private community cannot be joined without the code');
SELECT test.ok(jsonb_array_length(public.community_discover()) = 0, 'a private community is not listed');
SELECT test.expect_err($$SELECT public.community_join_with_code('ZZZZ-ZZZZ')$$, 'P0002', 'not valid', 'a wrong code is refused');

SELECT test.become(test.id('m1'));
SELECT test.ok((public.community_join_with_code(lower(substr(test.v('club') ->> 'join_code', 1, 4) || '-' || substr(test.v('club') ->> 'join_code', 5)))
                ->> 'community_id')::uuid = test.id('club'), 'the code joins, typed in lower case with a dash');
SELECT test.ok(public.community_view(test.id('club')) ->> 'role' = 'member', 'm1 is a member');
SELECT test.ok(public.community_view(test.id('club')) -> 'join_code' = 'null'::jsonb, 'members do not see the invite code');
SELECT test.ok((public.community_join_with_code(test.v('club') ->> 'join_code') ->> 'name') = 'Corniche Runners', 'joining twice is harmless');
SELECT test.become(test.id('m2'));
SELECT public.community_join_with_code(test.v('club') ->> 'join_code');
SELECT test.become(test.id('m3'));
SELECT public.community_join_with_code(test.v('club') ->> 'join_code');

-- ==========================================================================
-- 3. Posting: owner and admins only
-- ==========================================================================
SELECT test.become(test.id('m1'));
SELECT test.expect_err(format($$SELECT public.community_post_save(NULL, %L, 'update', '', 'Hi all')$$, test.id('club')), '42501', 'admins', 'a member cannot post');
SELECT test.expect_err(format('SELECT public.community_members_list(%L)', test.id('club')), '42501', 'admins', 'a member cannot see the member list');

SELECT test.become(test.id('o1'));
SELECT test.expect_err(format($$SELECT public.community_post_save(NULL, %L, 'update', 'Title', '   ')$$, test.id('club')), '22023', 'Write the update', 'an update needs a message');
SELECT test.expect_err(format($$SELECT public.community_post_save(NULL, %L, 'event', '', 'x', now() + interval '1 day')$$, test.id('club')), '22023', 'title', 'an event needs a title');
SELECT test.expect_err(format($$SELECT public.community_post_save(NULL, %L, 'event', 'Run', '', NULL)$$, test.id('club')), '22023', 'starts', 'an event needs a start');
SELECT test.expect_err(format($$SELECT public.community_post_save(NULL, %L, 'event', 'Run', '', now() - interval '1 hour')$$, test.id('club')), '22023', 'future', 'a new event cannot be in the past');
SELECT test.expect_err(format($$SELECT public.community_post_save(NULL, %L, 'event', 'Run', '', now() + interval '2 hours', now() + interval '1 hour')$$, test.id('club')), '22023', 'end after', 'an event ends after it starts');
SELECT test.expect_err(format($$SELECT public.community_post_save(NULL, %L, 'event', 'Run', '', now() + interval '1 day', NULL, NULL, 0)$$, test.id('club')), '22023', 'Places', 'capacity is at least 1');
INSERT INTO test.ids VALUES ('update', public.community_post_save(NULL, test.id('club'), 'update', '', 'Welcome! Shoes, water, sunscreen.'));
INSERT INTO test.ids VALUES ('run', public.community_post_save(NULL, test.id('club'), 'event', 'Saturday 10 km', 'Meet at the flag.',
                                                                 now() + interval '2 days', now() + interval '2 days 2 hours', 'Corniche flag', 2));
SELECT test.ok(test.post(test.id('club'), test.id('run')) ->> 'location' = 'Corniche flag', 'the event keeps its place');
SELECT test.ok((test.post(test.id('club'), test.id('update')) -> 'starts_at') = 'null'::jsonb, 'an update has no time');

-- Unread: m1 has two new posts, then none once read.
SELECT test.become(test.id('m1'));
SELECT test.ok((public.community_mine() -> 0 ->> 'unread')::int = 2, 'two unread posts for m1');
SELECT public.community_mark_read(test.id('club'));
SELECT test.ok((public.community_mine() -> 0 ->> 'unread')::int = 0, 'nothing unread after reading');
SELECT test.ok(public.community_mine() -> 0 -> 'next_event' ->> 'title' = 'Saturday 10 km', 'the next event is listed');

-- ==========================================================================
-- 4. Reactions
-- ==========================================================================
SELECT public.community_react(test.id('update'), '🔥');
SELECT public.community_react(test.id('update'), '💪');
SELECT test.ok(test.post(test.id('club'), test.id('update')) -> 'reactions' = '{"💪": 1}'::jsonb, 'one reaction per person: the second replaces the first');
SELECT test.ok(test.post(test.id('club'), test.id('update')) ->> 'my_reaction' = '💪', 'my reaction is shown');
SELECT test.expect_err(format($$SELECT public.community_react(%L, '💩')$$, test.id('update')), '22023', 'Unknown reaction', 'only the five reactions');
SELECT test.become(test.id('m2'));
SELECT public.community_react(test.id('update'), '💪');
SELECT test.ok(test.post(test.id('club'), test.id('update')) -> 'reactions' = '{"💪": 2}'::jsonb, 'reactions are counted');
SELECT public.community_react(test.id('update'), NULL);
SELECT test.ok(test.post(test.id('club'), test.id('update')) -> 'reactions' = '{"💪": 1}'::jsonb, 'a reaction can be taken back');

-- ==========================================================================
-- 5. Events: capacity, waiting list, moving up
-- ==========================================================================
SELECT test.become(test.id('m1'));
SELECT test.ok(public.community_rsvp(test.id('run'), true) ->> 'my_rsvp' = 'going', 'm1 is going');
SELECT test.ok(public.community_rsvp(test.id('run'), true) ->> 'my_rsvp' = 'going', 'joining twice changes nothing');
SELECT test.become(test.id('m2'));
SELECT test.ok(public.community_rsvp(test.id('run'), true) ->> 'my_rsvp' = 'going', 'm2 takes the last place');
SELECT test.become(test.id('m3'));
INSERT INTO test.vals VALUES ('m3wait', public.community_rsvp(test.id('run'), true));
SELECT test.ok(test.v('m3wait') ->> 'my_rsvp' = 'waitlist', 'the event is full: m3 waits');
SELECT test.ok((test.v('m3wait') ->> 'my_position')::int = 1, 'm3 is first in line');
SELECT test.ok((test.v('m3wait') ->> 'going')::int = 2 AND (test.v('m3wait') ->> 'waitlist')::int = 1, 'counts: 2 going, 1 waiting');
SELECT test.become(test.id('m1'));
SELECT test.ok((test.post(test.id('club'), test.id('run')) -> 'my_position') = 'null'::jsonb, 'no position for someone going');
SELECT test.ok(public.community_rsvp(test.id('run'), false) -> 'my_rsvp' = 'null'::jsonb, 'm1 gives up the place');
SELECT test.become(test.id('m3'));
SELECT test.ok(test.post(test.id('club'), test.id('run')) ->> 'my_rsvp' = 'going', 'm3 moved up from the waiting list');
SELECT test.ok((public.community_mine() -> 0 -> 'my_next_event' ->> 'status') = 'going', 'm3 sees the event as their next one');
SELECT test.become(test.id('m1'));
SELECT test.ok(public.community_rsvp(test.id('run'), true) ->> 'my_rsvp' = 'waitlist', 'm1 now waits');

-- More places: the waiting list moves up.
SELECT test.become(test.id('o1'));
SELECT public.community_post_save(test.id('run'), test.id('club'), 'event', 'Saturday 10 km', 'Meet at the flag.',
                                  now() + interval '2 days', NULL, 'Corniche flag', 3);
SELECT test.become(test.id('m1'));
SELECT test.ok(test.post(test.id('club'), test.id('run')) ->> 'my_rsvp' = 'going', 'a bigger capacity lets m1 in');
SELECT test.become(test.id('o1'));
SELECT test.expect_err(format($$SELECT public.community_post_save(%L, %L, 'update', '', 'x')$$, test.id('run'), test.id('club')), '22023', 'can''t become', 'an event stays an event');
SELECT test.ok((public.community_event_people(test.id('run')) -> 'going' -> 0 ->> 'name') = 'Sara Ali', 'admins see who is going, first to join first');
SELECT test.ok(jsonb_array_length(public.community_event_people(test.id('run')) -> 'going') = 3, 'three going');
SELECT test.become(test.id('m2'));
SELECT test.expect_err(format('SELECT public.community_event_people(%L)', test.id('run')), '42501', 'admins', 'members do not see who is going');

-- Cancelling: nobody new can join; it can be brought back.
SELECT test.become(test.id('o1'));
SELECT public.community_event_cancel(test.id('run'), true);
SELECT test.become(test.id('x9'));
SELECT test.expect_err(format('SELECT public.community_rsvp(%L, true)', test.id('run')), '42501', 'Join the community', 'outsiders cannot join an event');
SELECT test.become(test.id('m2'));
SELECT test.ok(test.post(test.id('club'), test.id('run')) -> 'cancelled_at' <> 'null'::jsonb, 'members see the event is cancelled');
SELECT public.community_rsvp(test.id('run'), false);
SELECT test.expect_err(format('SELECT public.community_rsvp(%L, true)', test.id('run')), '55000', 'cancelled', 'a cancelled event cannot be joined');
SELECT test.become(test.id('o1'));
SELECT public.community_event_cancel(test.id('run'), false);
SELECT test.become(test.id('m2'));
SELECT test.ok(public.community_rsvp(test.id('run'), true) ->> 'my_rsvp' = 'going', 'joinable again once brought back');

-- ==========================================================================
-- 6. Members: admins, removing, leaving
-- ==========================================================================
SELECT test.become(test.id('o1'));
INSERT INTO test.vals VALUES ('members', public.community_members_list(test.id('club')));
SELECT test.ok(jsonb_array_length(test.v('members')) = 4, 'four members');
SELECT test.ok(test.v('members') -> 0 ->> 'role' = 'owner' AND test.v('members') -> 0 ->> 'name' = 'Omar H.', 'the owner first, first name and last initial');
SELECT test.ok(EXISTS (SELECT 1 FROM jsonb_array_elements(test.v('members')) AS m WHERE m ->> 'name' IS NULL), 'no name on the account: null (the app shows "Member")');

SELECT public.community_set_admin(test.id('club'), test.id('m1'), true);
SELECT test.become(test.id('m1'));
SELECT test.ok(public.community_post_save(NULL, test.id('club'), 'update', '', 'Water stop at km 5.') IS NOT NULL, 'an admin can post');
SELECT test.ok(public.community_view(test.id('club')) ->> 'join_code' IS NOT NULL, 'an admin sees the invite code');
SELECT test.expect_err(format('SELECT public.community_remove_member(%L, %L)', test.id('club'), test.id('o1')), '42501', 'owner can''t', 'nobody removes the owner');
SELECT test.expect_err(format('SELECT public.community_set_admin(%L, %L, true)', test.id('club'), test.id('m2')), '42501', 'Only the owner', 'only the owner chooses admins');
SELECT test.expect_err(format('SELECT public.community_delete(%L)', test.id('club')), '42501', 'Only the owner', 'an admin cannot delete the community');

-- Removing m2 (going to the run) bans them and frees their place.
SELECT test.become(test.id('m3'));
SELECT public.community_rsvp(test.id('run'), false);
SELECT public.community_rsvp(test.id('run'), true);
SELECT test.ok(test.post(test.id('club'), test.id('run')) ->> 'my_rsvp' = 'going', 'm3 back in (a place was free)');
RESET ROLE;
UPDATE public.community_posts SET capacity = 2 WHERE id = test.id('run');
SELECT test.become(test.id('m3'));
SELECT public.community_rsvp(test.id('run'), false);
SELECT public.community_rsvp(test.id('run'), true);
SELECT test.ok(test.post(test.id('club'), test.id('run')) ->> 'my_rsvp' = 'waitlist', 'with 2 places m3 waits again');
SELECT test.become(test.id('m1'));
SELECT public.community_remove_member(test.id('club'), test.id('m2'));
SELECT test.become(test.id('m3'));
SELECT test.ok(test.post(test.id('club'), test.id('run')) ->> 'my_rsvp' = 'going', 'removing m2 moved m3 up');
SELECT test.become(test.id('m2'));
SELECT test.expect_err(format('SELECT public.community_view(%L)', test.id('club')), 'P0002', 'not found', 'a removed member cannot see the community');
SELECT test.expect_err(format($$SELECT public.community_join_with_code(%L)$$, test.v('club') ->> 'join_code'), '42501', 'can''t join', 'a removed member cannot rejoin with the code');

SELECT test.become(test.id('m3'));
SELECT public.community_leave(test.id('club'));
SELECT test.ok(jsonb_array_length(public.community_mine()) = 0, 'm3 left');
RESET ROLE;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.community_rsvps WHERE user_id = test.id('m3')), 'leaving gives up upcoming events');
SELECT test.become(test.id('o1'));
SELECT test.expect_err(format('SELECT public.community_leave(%L)', test.id('club')), '55000', 'delete it instead', 'the owner cannot leave');

-- ==========================================================================
-- 7. Public communities, preview, reports
-- ==========================================================================
SELECT public.community_update(test.id('club'), 'Corniche Runners', 'Saturday long runs', 'Manama', 'BH', true);
SELECT test.become(test.id('x9'));
SELECT test.ok(public.community_discover() -> 0 ->> 'name' = 'Corniche Runners', 'a public community is listed');
SELECT test.ok(jsonb_array_length(public.community_discover('runners')) = 1 AND jsonb_array_length(public.community_discover('padel')) = 0, 'search by name');
SELECT test.ok(public.community_view(test.id('club')) -> 'role' = 'null'::jsonb, 'an outsider previews a public community');
SELECT test.ok(public.community_view(test.id('club')) -> 'join_code' = 'null'::jsonb, 'no code in a preview');
SELECT test.expect_err(format($$SELECT public.community_react(%L, '👍')$$, test.id('update')), '42501', 'Join the community', 'outsiders cannot react');
SELECT public.community_report(test.id('club'), test.id('update'), 'spam', 'Selling shoes');
SELECT test.expect_err(format($$SELECT public.community_report(%L, NULL, 'boring')$$, test.id('club')), '22023', 'reason', 'reports need a known reason');
SELECT public.community_join(test.id('club'));
SELECT test.ok(public.community_view(test.id('club')) ->> 'role' = 'member', 'x9 joined from the list');
SELECT test.become(test.id('m2'));
SELECT test.ok(jsonb_array_length(public.community_discover()) = 0, 'a removed member does not see it listed');
SELECT test.expect_err(format('SELECT public.community_join(%L)', test.id('club')), '42501', 'can''t join', 'nor join it from the list');
RESET ROLE;
SELECT test.ok((SELECT count(*) FROM public.community_reports WHERE reason = 'spam' AND post_id = test.id('update')) = 1, 'the report is kept for the platform owner');

-- A new code: the old one stops working.
SELECT test.become(test.id('o1'));
INSERT INTO test.vals VALUES ('newcode', to_jsonb(public.community_new_join_code(test.id('club'))));
SELECT test.ok(test.v('newcode') #>> '{}' <> test.v('club') ->> 'join_code', 'a different code');
SELECT test.become(test.id('m3'));
SELECT test.expect_err(format($$SELECT public.community_join_with_code(%L)$$, test.v('club') ->> 'join_code'), 'P0002', 'not valid', 'the old code no longer works');

-- ==========================================================================
-- 8. Deleting
-- ==========================================================================
SELECT test.become(test.id('o1'));
SELECT public.community_post_delete(test.id('update'));
SELECT test.ok(test.post(test.id('club'), test.id('update')) IS NULL, 'a post can be deleted');
SELECT public.community_delete(test.id('club'));
RESET ROLE;
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.communities WHERE id = test.id('club')), 'the owner deleted the community');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.community_posts WHERE community_id = test.id('club')), 'its posts went with it');

-- Deleting an account deletes the communities it owns.
SELECT test.become(test.id('x9'));
INSERT INTO test.ids VALUES ('x9club', public.community_create('Padel Tuesdays'));
RESET ROLE;
DELETE FROM auth.users WHERE id = test.id('x9');
SELECT test.ok(NOT EXISTS (SELECT 1 FROM public.communities WHERE id = test.id('x9club')), 'an owner''s deleted account takes their communities');

-- ==========================================================================
-- 9. Privileges
-- ==========================================================================
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'community\_%'
    AND has_function_privilege('anon', p.oid, 'EXECUTE')
), 'anon can run no community function');
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc AS p
  WHERE p.pronamespace = 'public'::regnamespace
    AND p.proname IN ('community_me', 'community_role', 'community_can_view', 'community_require_admin', 'community_new_code',
                      'community_person_name', 'community_promote_waitlist', 'community_drop_rsvps', 'community_check_fields',
                      'community_post_json')
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
), 'the helpers are internal');
SELECT test.ok(NOT has_table_privilege('authenticated', 'public.communities', 'SELECT')
           AND NOT has_table_privilege('authenticated', 'public.community_members', 'SELECT')
           AND NOT has_table_privilege('authenticated', 'public.community_posts', 'INSERT')
           AND NOT has_table_privilege('anon', 'public.community_reports', 'SELECT'), 'the tables are closed to the browser');
SELECT test.ok((SELECT bool_and(c.relrowsecurity) FROM pg_class AS c
                WHERE c.relnamespace = 'public'::regnamespace
                  AND c.relname IN ('communities', 'community_members', 'community_bans', 'community_posts',
                                    'community_reactions', 'community_rsvps', 'community_reports')), 'row level security is on for every community table');

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
