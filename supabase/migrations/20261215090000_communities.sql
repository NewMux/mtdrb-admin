-- Communities for MTDRB Go: a running club, a training group, a gym's 6am crew.
--
-- Anyone signed in can create a community and becomes its owner. People join with
-- the community's invite code, or straight from the list if the owner made it
-- public. It is not a chat: only the owner and the admins they name post. A post
-- is an update (a message) or an event (date, time, place, optional capacity).
-- Members react to posts with one of five emoji and join events; when an event
-- is full they join its waiting list, and the first person waiting moves in
-- when someone drops out (or the capacity goes up).
--
-- Privacy: members see counts, never each other. The owner and admins see the
-- names of members and of who is going. Communities are not tenant data and have
-- nothing to do with gym memberships; none of this is reachable from the
-- marketplace or by anon.
--
-- Every table is closed (RLS on, no privileges for anon or authenticated); the
-- app goes through the community_* functions below. Removing a member also bans
-- them, so a removed person cannot come back with the code. Anyone who can see a
-- community can report it or one of its posts; reports wait in
-- community_reports for the platform owner.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.communities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Deleting the owner's account deletes their communities.
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 60),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  city text CHECK (city IS NULL OR char_length(city) <= 80),
  country_code text CHECK (country_code IS NULL OR country_code ~ '^[A-Z]{2}$'),
  is_public boolean NOT NULL DEFAULT false,
  join_code text NOT NULL UNIQUE CHECK (join_code ~ '^[A-Z2-9]{8}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS communities_owner ON public.communities (owner_id);
CREATE INDEX IF NOT EXISTS communities_public ON public.communities (created_at DESC) WHERE is_public;

CREATE TABLE IF NOT EXISTS public.community_members (
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  last_read_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (community_id, user_id)
);
CREATE INDEX IF NOT EXISTS community_members_user ON public.community_members (user_id);

CREATE TABLE IF NOT EXISTS public.community_bans (
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  banned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  banned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (community_id, user_id)
);
CREATE INDEX IF NOT EXISTS community_bans_user ON public.community_bans (user_id);
CREATE INDEX IF NOT EXISTS community_bans_banned_by ON public.community_bans (banned_by) WHERE banned_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.community_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  author_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('update', 'event')),
  title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 120),
  body text NOT NULL DEFAULT '' CHECK (char_length(body) <= 4000),
  starts_at timestamptz,
  ends_at timestamptz,
  location text CHECK (location IS NULL OR char_length(location) <= 200),
  capacity integer CHECK (capacity IS NULL OR capacity BETWEEN 1 AND 10000),
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT community_posts_shape CHECK (
    (kind = 'update' AND starts_at IS NULL AND ends_at IS NULL AND capacity IS NULL
      AND cancelled_at IS NULL AND char_length(body) >= 1)
    OR (kind = 'event' AND starts_at IS NOT NULL AND char_length(title) >= 1
      AND (ends_at IS NULL OR ends_at > starts_at))
  )
);
CREATE INDEX IF NOT EXISTS community_posts_feed ON public.community_posts (community_id, created_at DESC);
CREATE INDEX IF NOT EXISTS community_posts_events ON public.community_posts (community_id, starts_at) WHERE kind = 'event';
CREATE INDEX IF NOT EXISTS community_posts_author ON public.community_posts (author_id) WHERE author_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.community_reactions (
  post_id uuid NOT NULL REFERENCES public.community_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  emoji text NOT NULL CHECK (emoji IN ('👍', '🔥', '💪', '❤️', '🎉')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX IF NOT EXISTS community_reactions_user ON public.community_reactions (user_id);

CREATE TABLE IF NOT EXISTS public.community_rsvps (
  post_id uuid NOT NULL REFERENCES public.community_posts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('going', 'waitlist')),
  -- clock_timestamp(): the waiting list keeps the order people joined it in.
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (post_id, user_id)
);
CREATE INDEX IF NOT EXISTS community_rsvps_queue ON public.community_rsvps (post_id, status, created_at);
CREATE INDEX IF NOT EXISTS community_rsvps_user ON public.community_rsvps (user_id);

CREATE TABLE IF NOT EXISTS public.community_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  post_id uuid REFERENCES public.community_posts(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (reason IN ('spam', 'harassment', 'inappropriate', 'other')),
  note text CHECK (note IS NULL OR char_length(note) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);
CREATE INDEX IF NOT EXISTS community_reports_open ON public.community_reports (created_at) WHERE resolved_at IS NULL;
CREATE INDEX IF NOT EXISTS community_reports_community ON public.community_reports (community_id);
CREATE INDEX IF NOT EXISTS community_reports_post ON public.community_reports (post_id) WHERE post_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS community_reports_reporter ON public.community_reports (reporter_id) WHERE reporter_id IS NOT NULL;

ALTER TABLE public.communities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_bans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_rsvps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.communities, public.community_members, public.community_bans, public.community_posts,
  public.community_reactions, public.community_rsvps, public.community_reports FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Internal helpers (no one can call these directly)
-- ---------------------------------------------------------------------------

-- The signed-in person, or an error.
CREATE OR REPLACE FUNCTION public.community_me()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (SELECT auth.uid());
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  RETURN v_user;
END;
$$;

CREATE OR REPLACE FUNCTION public.community_role(p_community uuid, p_user uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT m.role FROM public.community_members AS m WHERE m.community_id = p_community AND m.user_id = p_user;
$$;

-- A member, or anyone not banned when the community is public.
CREATE OR REPLACE FUNCTION public.community_can_view(p_community uuid, p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.community_members AS m WHERE m.community_id = p_community AND m.user_id = p_user)
      OR (EXISTS (SELECT 1 FROM public.communities AS c WHERE c.id = p_community AND c.is_public)
          AND NOT EXISTS (SELECT 1 FROM public.community_bans AS b WHERE b.community_id = p_community AND b.user_id = p_user));
$$;

-- The caller, if they are the community's owner or an admin.
CREATE OR REPLACE FUNCTION public.community_require_admin(p_community uuid)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
BEGIN
  IF COALESCE(public.community_role(p_community, v_user), '') NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'Only the community''s admins can do that' USING ERRCODE = '42501';
  END IF;
  RETURN v_user;
END;
$$;

-- A fresh invite code: 8 characters without look-alikes (no 0/O, 1/I).
CREATE OR REPLACE FUNCTION public.community_new_code()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
  v_i integer;
BEGIN
  LOOP
    v_code := '';
    FOR v_i IN 1..8 LOOP
      v_code := v_code || substr(v_alphabet, 1 + (get_byte(extensions.gen_random_bytes(1), 0) % 32), 1);
    END LOOP;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.communities AS c WHERE c.join_code = v_code);
  END LOOP;
  RETURN v_code;
END;
$$;

-- What admins see for a person: first name and last initial from their account,
-- or null (the app shows "Member").
CREATE OR REPLACE FUNCTION public.community_person_name(p_user uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    NULLIF(btrim(concat_ws(' ',
      NULLIF(btrim(u.raw_user_meta_data ->> 'first_name'), ''),
      CASE WHEN NULLIF(btrim(u.raw_user_meta_data ->> 'last_name'), '') IS NOT NULL
           THEN left(btrim(u.raw_user_meta_data ->> 'last_name'), 1) || '.' END)), ''),
    NULLIF(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(btrim(u.raw_user_meta_data ->> 'name'), ''))
  FROM auth.users AS u WHERE u.id = p_user;
$$;

-- Fills free places from the waiting list, oldest first. The caller holds the
-- event's row lock.
CREATE OR REPLACE FUNCTION public.community_promote_waitlist(p_post uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_capacity integer;
  v_going integer;
BEGIN
  SELECT p.capacity INTO v_capacity FROM public.community_posts AS p WHERE p.id = p_post;
  IF v_capacity IS NULL THEN
    UPDATE public.community_rsvps SET status = 'going' WHERE post_id = p_post AND status = 'waitlist';
    RETURN;
  END IF;
  SELECT count(*) INTO v_going FROM public.community_rsvps AS r WHERE r.post_id = p_post AND r.status = 'going';
  IF v_going < v_capacity THEN
    UPDATE public.community_rsvps AS r SET status = 'going'
    WHERE r.post_id = p_post AND r.user_id IN (
      SELECT w.user_id FROM public.community_rsvps AS w
      WHERE w.post_id = p_post AND w.status = 'waitlist'
      ORDER BY w.created_at, w.user_id
      LIMIT v_capacity - v_going
    );
  END IF;
END;
$$;

-- Gives up a person's places in the community's upcoming events (when they leave
-- or are removed), so the waiting lists move up.
CREATE OR REPLACE FUNCTION public.community_drop_rsvps(p_community uuid, p_user uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_post uuid;
BEGIN
  FOR v_post IN
    SELECT p.id FROM public.community_posts AS p
    WHERE p.community_id = p_community AND p.kind = 'event' AND p.starts_at > now()
      AND EXISTS (SELECT 1 FROM public.community_rsvps AS r WHERE r.post_id = p.id AND r.user_id = p_user)
    ORDER BY p.id
    FOR UPDATE OF p
  LOOP
    DELETE FROM public.community_rsvps WHERE post_id = v_post AND user_id = p_user;
    PERFORM public.community_promote_waitlist(v_post);
  END LOOP;
END;
$$;

-- Checks the community fields shared by create and update.
CREATE OR REPLACE FUNCTION public.community_check_fields(p_name text, p_description text, p_city text, p_country text)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
  IF char_length(btrim(COALESCE(p_name, ''))) NOT BETWEEN 2 AND 60 THEN
    RAISE EXCEPTION 'Give the community a name of 2 to 60 characters' USING ERRCODE = '22023';
  END IF;
  IF char_length(btrim(COALESCE(p_description, ''))) > 1000 THEN
    RAISE EXCEPTION 'Keep the description under 1000 characters' USING ERRCODE = '22023';
  END IF;
  IF char_length(btrim(COALESCE(p_city, ''))) > 80 THEN
    RAISE EXCEPTION 'Keep the city under 80 characters' USING ERRCODE = '22023';
  END IF;
  IF NULLIF(btrim(COALESCE(p_country, '')), '') IS NOT NULL AND upper(btrim(p_country)) !~ '^[A-Z]{2}$' THEN
    RAISE EXCEPTION 'Country must be a two-letter code' USING ERRCODE = '22023';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Creating, editing and joining communities
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.community_create(
  p_name text,
  p_description text DEFAULT '',
  p_city text DEFAULT NULL,
  p_country text DEFAULT NULL,
  p_public boolean DEFAULT false
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
  v_id uuid;
BEGIN
  PERFORM public.community_check_fields(p_name, p_description, p_city, p_country);
  IF NOT public.check_rate_limit('community_create:' || v_user::text, 5, 86400) THEN
    RAISE EXCEPTION 'Too many new communities today, try again tomorrow' USING ERRCODE = '54000';
  END IF;
  IF (SELECT count(*) FROM public.communities AS c WHERE c.owner_id = v_user) >= 20 THEN
    RAISE EXCEPTION 'You can own up to 20 communities' USING ERRCODE = '54000';
  END IF;

  INSERT INTO public.communities (owner_id, name, description, city, country_code, is_public, join_code)
  VALUES (v_user, btrim(p_name), btrim(COALESCE(p_description, '')), NULLIF(btrim(COALESCE(p_city, '')), ''),
          NULLIF(upper(btrim(COALESCE(p_country, ''))), ''), COALESCE(p_public, false), public.community_new_code())
  RETURNING id INTO v_id;
  INSERT INTO public.community_members (community_id, user_id, role) VALUES (v_id, v_user, 'owner');
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.community_update(
  p_id uuid,
  p_name text,
  p_description text,
  p_city text,
  p_country text,
  p_public boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.community_require_admin(p_id);
  PERFORM public.community_check_fields(p_name, p_description, p_city, p_country);
  UPDATE public.communities
  SET name = btrim(p_name), description = btrim(COALESCE(p_description, '')),
      city = NULLIF(btrim(COALESCE(p_city, '')), ''), country_code = NULLIF(upper(btrim(COALESCE(p_country, ''))), ''),
      is_public = COALESCE(p_public, false), updated_at = now()
  WHERE id = p_id;
END;
$$;

-- Owner only: the community, its posts and everything on them go.
CREATE OR REPLACE FUNCTION public.community_delete(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
BEGIN
  IF COALESCE(public.community_role(p_id, v_user), '') <> 'owner' THEN
    RAISE EXCEPTION 'Only the owner can delete the community' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.communities WHERE id = p_id;
END;
$$;

-- A new invite code; the old one stops working.
CREATE OR REPLACE FUNCTION public.community_new_join_code(p_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_code text;
BEGIN
  PERFORM public.community_require_admin(p_id);
  UPDATE public.communities SET join_code = public.community_new_code(), updated_at = now()
  WHERE id = p_id
  RETURNING join_code INTO v_code;
  RETURN v_code;
END;
$$;

CREATE OR REPLACE FUNCTION public.community_join_with_code(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
  v_code text := upper(regexp_replace(COALESCE(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_community public.communities;
BEGIN
  IF NOT public.check_rate_limit('community_code:' || v_user::text, 20, 3600) THEN
    RAISE EXCEPTION 'Too many attempts, try again later' USING ERRCODE = '54000';
  END IF;
  SELECT * INTO v_community FROM public.communities AS c WHERE c.join_code = v_code;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This code is not valid' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.community_bans AS b WHERE b.community_id = v_community.id AND b.user_id = v_user) THEN
    RAISE EXCEPTION 'You can''t join this community' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.community_members (community_id, user_id) VALUES (v_community.id, v_user)
  ON CONFLICT (community_id, user_id) DO NOTHING;
  RETURN jsonb_build_object('community_id', v_community.id, 'name', v_community.name);
END;
$$;

-- Joining a public community from the list.
CREATE OR REPLACE FUNCTION public.community_join(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.communities AS c WHERE c.id = p_id AND c.is_public) THEN
    RAISE EXCEPTION 'Community not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.community_bans AS b WHERE b.community_id = p_id AND b.user_id = v_user) THEN
    RAISE EXCEPTION 'You can''t join this community' USING ERRCODE = '42501';
  END IF;
  IF NOT public.check_rate_limit('community_join:' || v_user::text, 30, 3600) THEN
    RAISE EXCEPTION 'Too many attempts, try again later' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.community_members (community_id, user_id) VALUES (p_id, v_user)
  ON CONFLICT (community_id, user_id) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.community_leave(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
  v_role text := public.community_role(p_id, v_user);
BEGIN
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'You are not in this community' USING ERRCODE = 'P0002';
  END IF;
  IF v_role = 'owner' THEN
    RAISE EXCEPTION 'You own this community: delete it instead' USING ERRCODE = '55000';
  END IF;
  PERFORM public.community_drop_rsvps(p_id, v_user);
  DELETE FROM public.community_members WHERE community_id = p_id AND user_id = v_user;
END;
$$;

-- Removes and bans a member; they lose their places in upcoming events.
CREATE OR REPLACE FUNCTION public.community_remove_member(p_id uuid, p_user uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin uuid := public.community_require_admin(p_id);
  v_role text := public.community_role(p_id, p_user);
BEGIN
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Member not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_role = 'owner' THEN
    RAISE EXCEPTION 'The owner can''t be removed' USING ERRCODE = '42501';
  END IF;
  IF v_role = 'admin' AND public.community_role(p_id, v_admin) <> 'owner' THEN
    RAISE EXCEPTION 'Only the owner can remove an admin' USING ERRCODE = '42501';
  END IF;
  PERFORM public.community_drop_rsvps(p_id, p_user);
  DELETE FROM public.community_members WHERE community_id = p_id AND user_id = p_user;
  INSERT INTO public.community_bans (community_id, user_id, banned_by) VALUES (p_id, p_user, v_admin)
  ON CONFLICT (community_id, user_id) DO NOTHING;
END;
$$;

-- Owner only: lets a member post and manage the community, or stops it.
CREATE OR REPLACE FUNCTION public.community_set_admin(p_id uuid, p_user uuid, p_admin boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
  v_role text := public.community_role(p_id, p_user);
BEGIN
  IF COALESCE(public.community_role(p_id, v_user), '') <> 'owner' THEN
    RAISE EXCEPTION 'Only the owner can choose admins' USING ERRCODE = '42501';
  END IF;
  IF v_role IS NULL OR v_role = 'owner' THEN
    RAISE EXCEPTION 'Member not found' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.community_members SET role = CASE WHEN p_admin THEN 'admin' ELSE 'member' END
  WHERE community_id = p_id AND user_id = p_user;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Reading
-- ---------------------------------------------------------------------------

-- One event as the app reads it, from the caller's point of view.
CREATE OR REPLACE FUNCTION public.community_post_json(p_post public.community_posts, p_user uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', p_post.id,
    'kind', p_post.kind,
    'title', p_post.title,
    'body', p_post.body,
    'starts_at', p_post.starts_at,
    'ends_at', p_post.ends_at,
    'location', p_post.location,
    'capacity', p_post.capacity,
    'cancelled_at', p_post.cancelled_at,
    'created_at', p_post.created_at,
    'edited', p_post.updated_at > p_post.created_at + interval '1 minute',
    'reactions', COALESCE((SELECT jsonb_object_agg(x.emoji, x.n) FROM (
                   SELECT r.emoji, count(*) AS n FROM public.community_reactions AS r
                   WHERE r.post_id = p_post.id GROUP BY r.emoji) AS x), '{}'::jsonb),
    'my_reaction', (SELECT r.emoji FROM public.community_reactions AS r WHERE r.post_id = p_post.id AND r.user_id = p_user),
    'going', (SELECT count(*) FROM public.community_rsvps AS r WHERE r.post_id = p_post.id AND r.status = 'going'),
    'waitlist', (SELECT count(*) FROM public.community_rsvps AS r WHERE r.post_id = p_post.id AND r.status = 'waitlist'),
    'my_rsvp', (SELECT r.status FROM public.community_rsvps AS r WHERE r.post_id = p_post.id AND r.user_id = p_user),
    -- 1 = next in line; null unless the caller is waiting.
    'my_position', (SELECT 1 + count(w.user_id) FROM public.community_rsvps AS me
                    LEFT JOIN public.community_rsvps AS w
                      ON w.post_id = me.post_id AND w.status = 'waitlist'
                     AND (w.created_at, w.user_id) < (me.created_at, me.user_id)
                    WHERE me.post_id = p_post.id AND me.user_id = p_user AND me.status = 'waitlist'
                    GROUP BY me.user_id)
  );
$$;

-- The communities the caller is in, with what is new and what is next.
CREATE OR REPLACE FUNCTION public.community_mine()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(x.j ORDER BY x.last_activity DESC NULLS LAST, x.name)
    FROM (
      SELECT c.name,
             GREATEST(m.joined_at, (SELECT max(p.created_at) FROM public.community_posts AS p WHERE p.community_id = c.id)) AS last_activity,
             jsonb_build_object(
               'id', c.id,
               'name', c.name,
               'description', c.description,
               'city', c.city,
               'is_public', c.is_public,
               'role', m.role,
               'member_count', (SELECT count(*) FROM public.community_members AS mm WHERE mm.community_id = c.id),
               'unread', (SELECT count(*) FROM public.community_posts AS p
                          WHERE p.community_id = c.id AND p.created_at > m.last_read_at
                            AND p.author_id IS DISTINCT FROM v_user),
               'last_post_at', (SELECT max(p.created_at) FROM public.community_posts AS p WHERE p.community_id = c.id),
               'next_event', (SELECT jsonb_build_object('id', p.id, 'title', p.title, 'starts_at', p.starts_at, 'location', p.location)
                              FROM public.community_posts AS p
                              WHERE p.community_id = c.id AND p.kind = 'event' AND p.cancelled_at IS NULL AND p.starts_at > now()
                              ORDER BY p.starts_at LIMIT 1),
               'my_next_event', (SELECT jsonb_build_object('id', p.id, 'title', p.title, 'starts_at', p.starts_at,
                                                           'location', p.location, 'status', r.status)
                                 FROM public.community_posts AS p
                                 JOIN public.community_rsvps AS r ON r.post_id = p.id AND r.user_id = v_user
                                 WHERE p.community_id = c.id AND p.cancelled_at IS NULL AND p.starts_at > now()
                                 ORDER BY p.starts_at LIMIT 1)
             ) AS j
      FROM public.community_members AS m
      JOIN public.communities AS c ON c.id = m.community_id
      WHERE m.user_id = v_user
    ) AS x
  ), '[]'::jsonb);
END;
$$;

-- Public communities to join, busiest first.
CREATE OR REPLACE FUNCTION public.community_discover(p_query text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
  v_query text := NULLIF(btrim(COALESCE(p_query, '')), '');
  v_pattern text;
BEGIN
  IF v_query IS NOT NULL THEN
    v_pattern := '%' || replace(replace(replace(left(v_query, 80), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(x.j ORDER BY x.members DESC, x.created_at DESC)
    FROM (
      SELECT c.created_at,
             (SELECT count(*) FROM public.community_members AS mm WHERE mm.community_id = c.id) AS members,
             jsonb_build_object(
               'id', c.id,
               'name', c.name,
               'description', c.description,
               'city', c.city,
               'member_count', (SELECT count(*) FROM public.community_members AS mm WHERE mm.community_id = c.id),
               'is_member', EXISTS (SELECT 1 FROM public.community_members AS mm WHERE mm.community_id = c.id AND mm.user_id = v_user),
               'next_event', (SELECT jsonb_build_object('id', p.id, 'title', p.title, 'starts_at', p.starts_at)
                              FROM public.community_posts AS p
                              WHERE p.community_id = c.id AND p.kind = 'event' AND p.cancelled_at IS NULL AND p.starts_at > now()
                              ORDER BY p.starts_at LIMIT 1)
             ) AS j
      FROM public.communities AS c
      WHERE c.is_public
        AND NOT EXISTS (SELECT 1 FROM public.community_bans AS b WHERE b.community_id = c.id AND b.user_id = v_user)
        AND (v_pattern IS NULL OR c.name ILIKE v_pattern OR c.description ILIKE v_pattern OR c.city ILIKE v_pattern)
      ORDER BY members DESC, c.created_at DESC
      LIMIT 50
    ) AS x
  ), '[]'::jsonb);
END;
$$;

-- One community: its details and latest posts. Members see everything; anyone
-- may preview a public community before joining.
CREATE OR REPLACE FUNCTION public.community_view(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
  v_community public.communities;
  v_role text;
BEGIN
  IF NOT public.community_can_view(p_id, v_user) THEN
    RAISE EXCEPTION 'Community not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_community FROM public.communities AS c WHERE c.id = p_id;
  v_role := public.community_role(p_id, v_user);
  RETURN jsonb_build_object(
    'id', v_community.id,
    'name', v_community.name,
    'description', v_community.description,
    'city', v_community.city,
    'country_code', v_community.country_code,
    'is_public', v_community.is_public,
    'role', v_role,
    'member_count', (SELECT count(*) FROM public.community_members AS m WHERE m.community_id = p_id),
    'join_code', CASE WHEN v_role IN ('owner', 'admin') THEN v_community.join_code END,
    'posts', COALESCE((
      SELECT jsonb_agg(public.community_post_json(p, v_user) ORDER BY p.created_at DESC)
      FROM (SELECT * FROM public.community_posts AS q WHERE q.community_id = p_id
            ORDER BY q.created_at DESC LIMIT 100) AS p
    ), '[]'::jsonb)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.community_mark_read(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
BEGIN
  UPDATE public.community_members SET last_read_at = clock_timestamp()
  WHERE community_id = p_id AND user_id = v_user;
END;
$$;

-- Admins: the members, with names.
CREATE OR REPLACE FUNCTION public.community_members_list(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.community_require_admin(p_id);
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', public.community_person_name(m.user_id),
                                        'role', m.role, 'joined_at', m.joined_at)
                     ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, m.joined_at)
    FROM public.community_members AS m WHERE m.community_id = p_id
  ), '[]'::jsonb);
END;
$$;

-- Admins: who is going to an event and who is waiting, in order.
CREATE OR REPLACE FUNCTION public.community_event_people(p_post uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_community uuid;
BEGIN
  SELECT p.community_id INTO v_community FROM public.community_posts AS p WHERE p.id = p_post AND p.kind = 'event';
  IF v_community IS NULL THEN
    PERFORM public.community_me();
    RAISE EXCEPTION 'Event not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.community_require_admin(v_community);
  RETURN jsonb_build_object(
    'going', COALESCE((SELECT jsonb_agg(jsonb_build_object('user_id', r.user_id, 'name', public.community_person_name(r.user_id))
                                        ORDER BY r.created_at, r.user_id)
                       FROM public.community_rsvps AS r WHERE r.post_id = p_post AND r.status = 'going'), '[]'::jsonb),
    'waitlist', COALESCE((SELECT jsonb_agg(jsonb_build_object('user_id', r.user_id, 'name', public.community_person_name(r.user_id))
                                           ORDER BY r.created_at, r.user_id)
                          FROM public.community_rsvps AS r WHERE r.post_id = p_post AND r.status = 'waitlist'), '[]'::jsonb)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Posting (owner and admins)
-- ---------------------------------------------------------------------------

-- Creates (p_id NULL) or edits an update or an event.
CREATE OR REPLACE FUNCTION public.community_post_save(
  p_id uuid,
  p_community uuid,
  p_kind text,
  p_title text,
  p_body text,
  p_starts_at timestamptz DEFAULT NULL,
  p_ends_at timestamptz DEFAULT NULL,
  p_location text DEFAULT NULL,
  p_capacity integer DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_require_admin(p_community);
  v_title text := btrim(COALESCE(p_title, ''));
  v_body text := btrim(COALESCE(p_body, ''));
  v_location text := NULLIF(btrim(COALESCE(p_location, '')), '');
  v_old public.community_posts;
  v_id uuid;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('update', 'event') THEN
    RAISE EXCEPTION 'A post is an update or an event' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_title) > 120 THEN
    RAISE EXCEPTION 'Keep the title under 120 characters' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_body) > 4000 THEN
    RAISE EXCEPTION 'Keep the message under 4000 characters' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'update' AND v_body = '' THEN
    RAISE EXCEPTION 'Write the update first' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'event' THEN
    IF v_title = '' THEN
      RAISE EXCEPTION 'Give the event a title' USING ERRCODE = '22023';
    END IF;
    IF p_starts_at IS NULL THEN
      RAISE EXCEPTION 'Pick when the event starts' USING ERRCODE = '22023';
    END IF;
    IF p_ends_at IS NOT NULL AND p_ends_at <= p_starts_at THEN
      RAISE EXCEPTION 'The event must end after it starts' USING ERRCODE = '22023';
    END IF;
    IF p_capacity IS NOT NULL AND (p_capacity < 1 OR p_capacity > 10000) THEN
      RAISE EXCEPTION 'Places are 1 to 10000, or leave it empty for no limit' USING ERRCODE = '22023';
    END IF;
    IF char_length(COALESCE(v_location, '')) > 200 THEN
      RAISE EXCEPTION 'Keep the place under 200 characters' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF NOT public.check_rate_limit('community_post:' || p_community::text, 100, 86400) THEN
    RAISE EXCEPTION 'Too many posts today, try again tomorrow' USING ERRCODE = '54000';
  END IF;

  IF p_id IS NULL THEN
    IF p_kind = 'event' AND p_starts_at <= now() THEN
      RAISE EXCEPTION 'Pick a start time in the future' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.community_posts (community_id, author_id, kind, title, body, starts_at, ends_at, location, capacity)
    VALUES (p_community, v_user, p_kind, v_title, v_body,
            CASE WHEN p_kind = 'event' THEN p_starts_at END, CASE WHEN p_kind = 'event' THEN p_ends_at END,
            CASE WHEN p_kind = 'event' THEN v_location END, CASE WHEN p_kind = 'event' THEN p_capacity END)
    RETURNING id INTO v_id;
    RETURN v_id;
  END IF;

  SELECT * INTO v_old FROM public.community_posts AS p WHERE p.id = p_id AND p.community_id = p_community FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Post not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.kind <> p_kind THEN
    RAISE EXCEPTION 'An update can''t become an event, or the other way round' USING ERRCODE = '22023';
  END IF;
  UPDATE public.community_posts
  SET title = v_title, body = v_body,
      starts_at = CASE WHEN p_kind = 'event' THEN p_starts_at END,
      ends_at = CASE WHEN p_kind = 'event' THEN p_ends_at END,
      location = CASE WHEN p_kind = 'event' THEN v_location END,
      capacity = CASE WHEN p_kind = 'event' THEN p_capacity END,
      updated_at = now()
  WHERE id = p_id;
  -- More places (or no limit now): the waiting list moves up. Fewer places keep
  -- everyone already going; new people wait.
  IF p_kind = 'event' THEN
    PERFORM public.community_promote_waitlist(p_id);
  END IF;
  RETURN p_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.community_post_delete(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_community uuid;
BEGIN
  SELECT p.community_id INTO v_community FROM public.community_posts AS p WHERE p.id = p_id;
  IF v_community IS NULL THEN
    PERFORM public.community_me();
    RAISE EXCEPTION 'Post not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.community_require_admin(v_community);
  DELETE FROM public.community_posts WHERE id = p_id;
END;
$$;

-- Cancels an event (everyone sees it is off) or brings it back.
CREATE OR REPLACE FUNCTION public.community_event_cancel(p_id uuid, p_cancel boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_community uuid;
BEGIN
  SELECT p.community_id INTO v_community FROM public.community_posts AS p WHERE p.id = p_id AND p.kind = 'event';
  IF v_community IS NULL THEN
    PERFORM public.community_me();
    RAISE EXCEPTION 'Event not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.community_require_admin(v_community);
  UPDATE public.community_posts SET cancelled_at = CASE WHEN p_cancel THEN now() END, updated_at = now()
  WHERE id = p_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. What members do: react, join events, report
-- ---------------------------------------------------------------------------

-- One reaction per person per post; NULL takes it back.
CREATE OR REPLACE FUNCTION public.community_react(p_post uuid, p_emoji text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
  v_community uuid;
BEGIN
  SELECT p.community_id INTO v_community FROM public.community_posts AS p WHERE p.id = p_post;
  IF v_community IS NULL OR public.community_role(v_community, v_user) IS NULL THEN
    RAISE EXCEPTION 'Join the community to react' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(p_emoji, '') IS NULL THEN
    DELETE FROM public.community_reactions WHERE post_id = p_post AND user_id = v_user;
    RETURN;
  END IF;
  IF p_emoji NOT IN ('👍', '🔥', '💪', '❤️', '🎉') THEN
    RAISE EXCEPTION 'Unknown reaction' USING ERRCODE = '22023';
  END IF;
  IF NOT public.check_rate_limit('community_react:' || v_user::text, 600, 3600) THEN
    RAISE EXCEPTION 'Too many changes, try again later' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.community_reactions (post_id, user_id, emoji) VALUES (p_post, v_user, p_emoji)
  ON CONFLICT (post_id, user_id) DO UPDATE SET emoji = EXCLUDED.emoji, created_at = now();
END;
$$;

-- Joins an event (or its waiting list when full), or gives the place up.
CREATE OR REPLACE FUNCTION public.community_rsvp(p_post uuid, p_going boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
  v_post public.community_posts;
  v_mine text;
  v_going integer;
BEGIN
  SELECT * INTO v_post FROM public.community_posts AS p WHERE p.id = p_post AND p.kind = 'event' FOR UPDATE;
  IF NOT FOUND OR public.community_role(v_post.community_id, v_user) IS NULL THEN
    RAISE EXCEPTION 'Join the community to go to its events' USING ERRCODE = '42501';
  END IF;
  SELECT r.status INTO v_mine FROM public.community_rsvps AS r WHERE r.post_id = p_post AND r.user_id = v_user;

  IF p_going THEN
    IF v_post.cancelled_at IS NOT NULL THEN
      RAISE EXCEPTION 'This event was cancelled' USING ERRCODE = '55000';
    END IF;
    IF v_post.starts_at <= now() THEN
      RAISE EXCEPTION 'This event has already started' USING ERRCODE = '55000';
    END IF;
    IF v_mine IS NULL THEN
      IF NOT public.check_rate_limit('community_rsvp:' || v_user::text, 120, 3600) THEN
        RAISE EXCEPTION 'Too many changes, try again later' USING ERRCODE = '54000';
      END IF;
      SELECT count(*) INTO v_going FROM public.community_rsvps AS r WHERE r.post_id = p_post AND r.status = 'going';
      INSERT INTO public.community_rsvps (post_id, user_id, status)
      VALUES (p_post, v_user, CASE WHEN v_post.capacity IS NULL OR v_going < v_post.capacity THEN 'going' ELSE 'waitlist' END);
    END IF;
  ELSIF v_mine IS NOT NULL THEN
    DELETE FROM public.community_rsvps WHERE post_id = p_post AND user_id = v_user;
    IF v_mine = 'going' AND v_post.cancelled_at IS NULL THEN
      PERFORM public.community_promote_waitlist(p_post);
    END IF;
  END IF;

  SELECT * INTO v_post FROM public.community_posts AS p WHERE p.id = p_post;
  RETURN public.community_post_json(v_post, v_user);
END;
$$;

CREATE OR REPLACE FUNCTION public.community_report(p_community uuid, p_post uuid DEFAULT NULL, p_reason text DEFAULT 'other', p_note text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF NOT public.community_can_view(p_community, v_user) THEN
    RAISE EXCEPTION 'Community not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_post IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.community_posts AS p WHERE p.id = p_post AND p.community_id = p_community
  ) THEN
    RAISE EXCEPTION 'Post not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('spam', 'harassment', 'inappropriate', 'other') THEN
    RAISE EXCEPTION 'Pick a reason' USING ERRCODE = '22023';
  END IF;
  IF char_length(COALESCE(v_note, '')) > 500 THEN
    RAISE EXCEPTION 'Keep the note under 500 characters' USING ERRCODE = '22023';
  END IF;
  IF NOT public.check_rate_limit('community_report:' || v_user::text, 20, 86400) THEN
    RAISE EXCEPTION 'Too many reports today, try again tomorrow' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.community_reports (reporter_id, community_id, post_id, reason, note)
  VALUES (v_user, p_community, p_post, p_reason, v_note);
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Privileges: revoke everything, then grant the app's functions back to
--    signed-in people only.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.community_me() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_role(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_can_view(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_require_admin(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_new_code() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_person_name(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_promote_waitlist(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_drop_rsvps(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_check_fields(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_post_json(public.community_posts, uuid) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.community_create(text, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_update(uuid, text, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_delete(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_new_join_code(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_join_with_code(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_join(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_leave(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_remove_member(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_set_admin(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_mine() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_discover(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_view(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_mark_read(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_members_list(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_event_people(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_post_save(uuid, uuid, text, text, text, timestamptz, timestamptz, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_post_delete(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_event_cancel(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_react(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_rsvp(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_report(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.community_create(text, text, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_update(uuid, text, text, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_delete(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_new_join_code(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_join_with_code(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_join(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_leave(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_remove_member(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_set_admin(uuid, uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_mine() TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_discover(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_view(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_mark_read(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_members_list(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_event_people(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_post_save(uuid, uuid, text, text, text, timestamptz, timestamptz, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_post_delete(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_event_cancel(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_react(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_rsvp(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_report(uuid, uuid, text, text) TO authenticated;

COMMIT;
