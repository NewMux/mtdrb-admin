-- Invites: one address for every code, mtdrb.net/j/<code>. It opens MTDRB Go when that is on
-- the phone and goes on in the browser when it is not, so somebody with an Android phone can
-- join as well.
--
--   * Four kinds of code share it. A member's own code (member_app_invites, one person, one
--     use, 14 days); a business's standing link for the people it already has; a community's
--     join code; and a customer's friend code. invite_open() says what a code is, signed in or
--     not, and never names a member. invite_use() does it.
--   * The business link connects an account to the member who has the same email address, when
--     the account's address is confirmed and exactly one member not yet connected has it.
--     Otherwise the person asks (invite_ask()), and staff choose the member: accepting a
--     request can connect somebody who is on the list already, and join_request_matches()
--     says who that probably is, so nobody ends up on the list twice.
--   * A friend: somebody new who joins with a customer's code gets free days of the personal
--     tracker at once, without a card. Whoever invited them earns free days when that friend
--     has logged on a few different days. Earned days wait until they are started, are never
--     lost to a subscription that is running, and are kept in friend_days: not in
--     app_entitlements (what Apple sold) and not in platform_tracking_grants (what the owner
--     gave). They are never XP. An inviter sees numbers, never who joined.
--   * The owner can pause friend invites (platform_switches) and set the days (friend_offer).
--   * invite_counts keeps how many links were opened and used, by day and kind, and nobody's
--     name or address.
--
-- The tables are closed: everything goes through the functions here.
-- See DEPLOYMENT.md, "Invites and friends".

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. What is kept
-- ---------------------------------------------------------------------------
-- One standing link for each business: on a poster at the desk, in a WhatsApp group.
CREATE TABLE public.business_invites (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants (id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  link_on boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.friend_codes (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-HJ-NP-Z2-9]{8}$'),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.friend_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Stays, without a name, when whoever invited them deletes their account.
  inviter_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  -- One friend's code for each person, once.
  friend_id uuid NOT NULL UNIQUE REFERENCES auth.users (id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  -- When they had logged on enough different days.
  active_at timestamptz,
  CHECK (inviter_id IS DISTINCT FROM friend_id)
);
CREATE INDEX friend_invites_inviter_idx ON public.friend_invites (inviter_id);
CREATE INDEX friend_invites_waiting_idx ON public.friend_invites (joined_at) WHERE active_at IS NULL;

-- Free days of the personal tracker: saved until they are started, then from one time to
-- another. Days started while others run begin where those end.
CREATE TABLE public.friend_days (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (reason IN ('joined', 'invited')),
  days integer NOT NULL CHECK (days BETWEEN 1 AND 90),
  earned_at timestamptz NOT NULL DEFAULT now(),
  starts_at timestamptz,
  ends_at timestamptz,
  CHECK ((starts_at IS NULL) = (ends_at IS NULL)),
  CHECK (ends_at > starts_at)
);
CREATE INDEX friend_days_user_idx ON public.friend_days (user_id, ends_at);
CREATE INDEX friend_days_ends_idx ON public.friend_days (ends_at) WHERE ends_at IS NOT NULL;

-- The offer, one row. The owner changes it in the console.
CREATE TABLE public.friend_offer (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  -- For the friend, at once.
  friend_days integer NOT NULL DEFAULT 14 CHECK (friend_days BETWEEN 1 AND 60),
  -- For whoever invited them, when the friend has logged on this many different days.
  reward_days integer NOT NULL DEFAULT 30 CHECK (reward_days BETWEEN 0 AND 60),
  needed_days integer NOT NULL DEFAULT 3 CHECK (needed_days BETWEEN 1 AND 14),
  -- Rewards one person can earn in any 365 days.
  yearly_rewards integer NOT NULL DEFAULT 12 CHECK (yearly_rewards BETWEEN 1 AND 50),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.friend_offer DEFAULT VALUES;

CREATE TABLE public.invite_counts (
  day date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('member', 'business', 'community', 'friend')),
  opened integer NOT NULL DEFAULT 0,
  used integer NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind)
);

ALTER TABLE public.business_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friend_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friend_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friend_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.friend_offer ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invite_counts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_invites, public.friend_codes, public.friend_invites, public.friend_days, public.friend_offer, public.invite_counts
  FROM PUBLIC, anon, authenticated;

-- A request sent from a business's own link: the person says they are a member already.
ALTER TABLE public.join_requests
  ADD COLUMN via text NOT NULL DEFAULT 'marketplace' CHECK (via IN ('marketplace', 'link'));

ALTER TABLE public.platform_switches DROP CONSTRAINT platform_switches_key_check;
ALTER TABLE public.platform_switches ADD CONSTRAINT platform_switches_key_check
  CHECK (key IN ('gym_signups', 'trainer_signups', 'marketplace', 'communities', 'ai_connector', 'reminders', 'notifications', 'public_pages', 'friend_invites'));
INSERT INTO public.platform_switches (key) VALUES ('friend_invites');

-- ---------------------------------------------------------------------------
-- 2. Codes
-- ---------------------------------------------------------------------------
-- What a code is: with or without its hyphen, in any case.
CREATE FUNCTION public.invite_find(p_code text)
RETURNS TABLE (kind text, id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH c AS (SELECT upper(regexp_replace(left(COALESCE(p_code, ''), 40), '[^A-Za-z0-9]', '', 'g')) AS code)
  SELECT x.kind, x.id
  FROM (
    SELECT 1 AS place, 'member'::text AS kind, i.id FROM c JOIN public.member_app_invites AS i ON i.code_hash = public.app_invite_code_hash(c.code)
    UNION ALL
    SELECT 2, 'business', b.tenant_id FROM c JOIN public.business_invites AS b ON b.code = c.code
    UNION ALL
    SELECT 3, 'community', m.id FROM c JOIN public.communities AS m ON m.join_code = c.code
    UNION ALL
    SELECT 4, 'friend', f.user_id FROM c JOIN public.friend_codes AS f ON f.code = c.code
  ) AS x
  ORDER BY x.place
  LIMIT 1;
$$;

-- Eight letters and digits that are hard to mistake for each other.
CREATE FUNCTION public.invite_new_code()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
BEGIN
  LOOP
    SELECT string_agg(substr(v_alphabet, 1 + (get_byte(b.bytes, i.n) % 32), 1), '') INTO v_code
    FROM (SELECT extensions.gen_random_bytes(8) AS bytes) AS b CROSS JOIN generate_series(0, 7) AS i (n);
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.invite_find(v_code));
  END LOOP;
  RETURN v_code;
END;
$$;

CREATE FUNCTION public.invite_count(p_kind text, p_opened integer, p_used integer)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.invite_counts AS c (day, kind, opened, used)
  VALUES ((now() AT TIME ZONE 'Asia/Riyadh')::date, p_kind, p_opened, p_used)
  ON CONFLICT (day, kind) DO UPDATE SET opened = c.opened + EXCLUDED.opened, used = c.used + EXCLUDED.used;
$$;

-- Whose invite it is: what the business shows anybody, never a member.
CREATE FUNCTION public.invite_business(p_tenant uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object('business', t.name, 'business_kind', t.kind, 'logo_path', p.logo_path, 'cover_path', p.cover_path)
  FROM public.tenants AS t
  LEFT JOIN public.marketplace_profiles AS p
    ON p.tenant_id = t.id AND NOT EXISTS (SELECT 1 FROM public.marketplace_blocks AS b WHERE b.tenant_id = t.id)
  WHERE t.id = p_tenant;
$$;

CREATE FUNCTION public.business_invite_works(p_tenant uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT b.link_on FROM public.business_invites AS b WHERE b.tenant_id = p_tenant), false)
     AND public.is_tenant_entitled(p_tenant)
     AND NOT EXISTS (SELECT 1 FROM public.platform_suspensions AS s WHERE s.tenant_id = p_tenant);
$$;

-- ---------------------------------------------------------------------------
-- 3. Opening an invite
-- ---------------------------------------------------------------------------
-- Whether somebody can still take a friend's offer: a new customer, once.
CREATE FUNCTION public.friend_standing(p_user uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.friend_invites AS i WHERE i.friend_id = p_user) THEN 'used'
    WHEN EXISTS (SELECT 1 FROM public.memberships AS m WHERE m.user_id = p_user)
      OR EXISTS (SELECT 1 FROM public.app_entitlements AS e WHERE e.user_id = p_user)
      OR NOT EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = p_user AND u.created_at > now() - interval '14 days') THEN 'not_new'
    ELSE 'open'
  END;
$$;

-- For anybody who has the code, signed in or not. NULL: no such code. p_count is for the
-- page a person sees, not for the previews chat apps ask for.
CREATE FUNCTION public.invite_open(p_code text, p_count boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_kind text;
  v_id uuid;
  v_invite public.member_app_invites;
  v_community public.communities;
BEGIN
  -- About the load, not about guessing: there are a million million codes.
  IF NOT public.check_rate_limit('invite_open:' || COALESCE(public.page_caller(), ''), 600, 3600) THEN
    RAISE EXCEPTION 'Too many tries, try again later' USING ERRCODE = '54000';
  END IF;
  SELECT f.kind, f.id INTO v_kind, v_id FROM public.invite_find(p_code) AS f;
  IF v_kind IS NULL THEN
    RETURN NULL;
  END IF;
  IF COALESCE(p_count, false) THEN
    PERFORM public.invite_count(v_kind, 1, 0);
  END IF;

  IF v_kind = 'member' THEN
    SELECT * INTO v_invite FROM public.member_app_invites AS i WHERE i.id = v_id;
    RETURN public.invite_business(v_invite.tenant_id) || jsonb_build_object('kind', 'member', 'state', CASE
      WHEN EXISTS (SELECT 1 FROM public.members AS m WHERE m.id = v_invite.member_id AND m.user_id = v_user) THEN 'yours'
      WHEN v_invite.claimed_at IS NOT NULL THEN 'used'
      WHEN v_invite.expires_at <= now() THEN 'expired'
      ELSE 'open' END);

  ELSIF v_kind = 'business' THEN
    RETURN public.invite_business(v_id) || jsonb_build_object('kind', 'business', 'state', CASE
      WHEN EXISTS (SELECT 1 FROM public.members AS m WHERE m.tenant_id = v_id AND m.user_id = v_user) THEN 'yours'
      WHEN NOT public.business_invite_works(v_id) THEN 'closed'
      WHEN EXISTS (SELECT 1 FROM public.join_requests AS j WHERE j.tenant_id = v_id AND j.user_id = v_user AND j.status = 'pending') THEN 'asked'
      ELSE 'open' END);

  ELSIF v_kind = 'community' THEN
    SELECT * INTO v_community FROM public.communities AS c WHERE c.id = v_id;
    RETURN jsonb_build_object('kind', 'community', 'name', v_community.name, 'city', v_community.city,
      'members', (SELECT count(*) FROM public.community_members AS m WHERE m.community_id = v_id),
      'state', CASE
        WHEN NOT public.feature_is_on('communities') THEN 'closed'
        WHEN EXISTS (SELECT 1 FROM public.community_members AS m WHERE m.community_id = v_id AND m.user_id = v_user) THEN 'yours'
        WHEN EXISTS (SELECT 1 FROM public.community_bans AS b WHERE b.community_id = v_id AND b.user_id = v_user) THEN 'closed'
        ELSE 'open' END);
  END IF;

  RETURN jsonb_build_object('kind', 'friend', 'days', (SELECT o.friend_days FROM public.friend_offer AS o), 'state', CASE
    WHEN v_id = v_user THEN 'own'
    WHEN v_user IS NOT NULL AND public.friend_standing(v_user) <> 'open' THEN public.friend_standing(v_user)
    WHEN NOT public.feature_is_on('friend_invites') THEN 'closed'
    ELSE 'open' END);
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Using one
-- ---------------------------------------------------------------------------
-- A business's own link: the member with the account's confirmed address, if there is one.
CREATE FUNCTION public.business_connect(p_tenant uuid, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant public.tenants;
  v_email text;
  v_member uuid;
  v_ids uuid[];
  v_result text;
BEGIN
  SELECT * INTO v_tenant FROM public.tenants AS t WHERE t.id = p_tenant;
  SELECT m.id INTO v_member FROM public.members AS m WHERE m.tenant_id = p_tenant AND m.user_id = p_user;
  IF v_member IS NOT NULL THEN
    v_result := 'already';
  ELSE
    IF NOT public.business_invite_works(p_tenant) THEN
      RAISE EXCEPTION 'This link is not in use any more' USING ERRCODE = 'P0002', HINT = 'link_closed';
    END IF;
    SELECT lower(btrim(u.email)) INTO v_email FROM auth.users AS u WHERE u.id = p_user AND u.email_confirmed_at IS NOT NULL;
    -- Two members with one address (a parent's, for two children) is for staff to sort out.
    SELECT array_agg(x.id) INTO v_ids FROM (
      SELECT m.id FROM public.members AS m
      WHERE m.tenant_id = p_tenant AND m.user_id IS NULL AND v_email <> '' AND lower(btrim(m.email)) = v_email
      LIMIT 2 FOR UPDATE) AS x;
    IF cardinality(v_ids) = 1 THEN
      v_member := v_ids[1];
      UPDATE public.members SET user_id = p_user WHERE id = v_member;
      -- They asked before staff wrote down their address.
      UPDATE public.join_requests AS j SET status = 'accepted', member_id = v_member, resolved_at = now()
      WHERE j.tenant_id = p_tenant AND j.user_id = p_user AND j.status = 'pending';
      v_result := 'connected';
    ELSIF EXISTS (SELECT 1 FROM public.join_requests AS j WHERE j.tenant_id = p_tenant AND j.user_id = p_user AND j.status = 'pending') THEN
      v_result := 'asked';
    ELSE
      v_result := 'unmatched';
    END IF;
  END IF;
  RETURN jsonb_build_object('kind', 'business', 'result', v_result, 'member_id', v_member,
                            'tenant_id', v_tenant.id, 'tenant_name', v_tenant.name, 'tenant_kind', v_tenant.kind);
END;
$$;

CREATE FUNCTION public.friend_join(p_inviter uuid, p_user uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_offer public.friend_offer;
  v_standing text := public.friend_standing(p_user);
  v_until timestamptz;
  v_more boolean;
BEGIN
  IF p_inviter = p_user THEN
    RAISE EXCEPTION 'This is your own invite. Send it to a friend.' USING ERRCODE = '22023', HINT = 'friend_own';
  END IF;
  IF v_standing = 'used' THEN
    RAISE EXCEPTION 'You have used a friend''s invite already' USING ERRCODE = '23505', HINT = 'friend_used';
  END IF;
  IF v_standing <> 'open' THEN
    RAISE EXCEPTION 'A friend''s invite is for new accounts' USING ERRCODE = '55000', HINT = 'friend_not_new';
  END IF;
  IF NOT public.feature_is_on('friend_invites') THEN
    RAISE EXCEPTION 'Friend invites are paused for now. Please try again later.' USING ERRCODE = 'P0001', HINT = 'paused';
  END IF;
  SELECT * INTO v_offer FROM public.friend_offer;

  INSERT INTO public.friend_invites (inviter_id, friend_id) VALUES (p_inviter, p_user);
  -- Saved for later when something else opens the tracker for them already.
  IF public.fitness_tracking_via(p_user) IS NULL THEN
    v_until := now() + make_interval(days => v_offer.friend_days);
  END IF;
  INSERT INTO public.friend_days (user_id, reason, days, starts_at, ends_at)
  VALUES (p_user, 'joined', v_offer.friend_days, CASE WHEN v_until IS NOT NULL THEN now() END, v_until);

  v_more := v_offer.reward_days > 0 AND public.friend_rewards_left(p_inviter) > 0;
  PERFORM public.notice_add('friend_joined', ARRAY[p_inviter], 'friend_joined:' || p_user, NULL, NULL,
    'A friend joined', 'انضم صديق لك',
    'They have ' || public.automation_days_text(v_offer.friend_days, 'en') || ' free.'
      || CASE WHEN v_more THEN ' You get ' || public.automation_days_text(v_offer.reward_days, 'en') || ' when they have logged on '
                               || public.automation_days_text(v_offer.needed_days, 'en') || '.' ELSE '' END,
    'لديه ' || public.automation_days_text(v_offer.friend_days, 'ar') || ' مجانًا.'
      || CASE WHEN v_more THEN ' وستحصل أنت على ' || public.automation_days_text(v_offer.reward_days, 'ar') || ' عندما يسجّل نشاطه في '
                               || public.automation_days_text(v_offer.needed_days, 'ar') || '.' ELSE '' END);
  RETURN jsonb_build_object('kind', 'friend', 'result', CASE WHEN v_until IS NULL THEN 'saved' ELSE 'started' END,
                            'days', v_offer.friend_days, 'until', v_until);
END;
$$;

CREATE FUNCTION public.invite_use(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.notice_me();
  v_kind text;
  v_id uuid;
  v_done jsonb;
BEGIN
  IF NOT public.check_rate_limit('invite_use:' || v_user::text, 30, 3600) THEN
    RAISE EXCEPTION 'Too many attempts, try again later' USING ERRCODE = '54000';
  END IF;
  SELECT f.kind, f.id INTO v_kind, v_id FROM public.invite_find(p_code) AS f;
  IF v_kind IS NULL THEN
    RAISE EXCEPTION 'This code is not valid or has expired' USING ERRCODE = 'P0002';
  END IF;

  IF v_kind = 'member' THEN
    -- The same link opened twice by the person it was for.
    SELECT jsonb_build_object('kind', 'member', 'result', 'already', 'member_id', m.id, 'tenant_id', t.id, 'tenant_name', t.name, 'tenant_kind', t.kind)
    INTO v_done
    FROM public.member_app_invites AS i
    JOIN public.members AS m ON m.id = i.member_id AND m.user_id = v_user
    JOIN public.tenants AS t ON t.id = m.tenant_id
    WHERE i.id = v_id;
    v_done := COALESCE(v_done, public.portal_claim_invite(p_code) || jsonb_build_object('kind', 'member', 'result', 'connected'));
  ELSIF v_kind = 'business' THEN
    v_done := public.business_connect(v_id, v_user);
  ELSIF v_kind = 'community' THEN
    v_done := jsonb_build_object('result', CASE WHEN EXISTS (SELECT 1 FROM public.community_members AS m WHERE m.community_id = v_id AND m.user_id = v_user)
                                                THEN 'already' ELSE 'joined' END);
    v_done := v_done || public.community_join_with_code(p_code) || jsonb_build_object('kind', 'community');
  ELSE
    v_done := public.friend_join(v_id, v_user);
  END IF;

  IF v_done ->> 'result' IN ('connected', 'joined', 'started', 'saved') THEN
    PERFORM public.invite_count(v_kind, 0, 1);
  END IF;
  RETURN v_done;
END;
$$;

-- Nobody at the business has this address: staff are asked to find them.
CREATE FUNCTION public.invite_ask(p_code text, p_first_name text, p_last_name text DEFAULT '', p_phone text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.notice_me();
  v_kind text;
  v_tenant uuid;
  v_done jsonb;
  v_email text;
  v_first text := btrim(COALESCE(p_first_name, ''));
  v_last text := btrim(COALESCE(p_last_name, ''));
  v_phone text := NULLIF(btrim(COALESCE(p_phone, '')), '');
BEGIN
  IF NOT public.check_rate_limit('invite_use:' || v_user::text, 30, 3600) THEN
    RAISE EXCEPTION 'Too many attempts, try again later' USING ERRCODE = '54000';
  END IF;
  SELECT f.kind, f.id INTO v_kind, v_tenant FROM public.invite_find(p_code) AS f;
  IF v_kind IS DISTINCT FROM 'business' THEN
    RAISE EXCEPTION 'This code is not valid or has expired' USING ERRCODE = 'P0002';
  END IF;
  -- Staff may have written the address down a minute ago.
  v_done := public.business_connect(v_tenant, v_user);
  IF v_done ->> 'result' <> 'unmatched' THEN
    IF v_done ->> 'result' = 'connected' THEN
      PERFORM public.invite_count('business', 0, 1);
    END IF;
    RETURN v_done;
  END IF;
  IF length(v_first) = 0 OR length(v_first) > 80 OR length(v_last) > 80 THEN
    RAISE EXCEPTION 'Please enter your name' USING ERRCODE = '22023';
  END IF;
  IF length(v_phone) > 40 THEN
    RAISE EXCEPTION 'Phone number is too long' USING ERRCODE = '22023';
  END IF;
  IF NOT public.check_rate_limit('join_request:' || v_user::text, 10, 86400) THEN
    RAISE EXCEPTION 'Too many requests today, try again tomorrow' USING ERRCODE = '54000';
  END IF;
  SELECT lower(btrim(u.email)) INTO v_email FROM auth.users AS u WHERE u.id = v_user;
  IF COALESCE(v_email, '') = '' THEN
    RAISE EXCEPTION 'Your account has no email address' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.join_requests (tenant_id, user_id, first_name, last_name, email, phone, via)
  VALUES (v_tenant, v_user, v_first, v_last, v_email, v_phone, 'link');
  RETURN v_done || jsonb_build_object('result', 'asked');
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. The business's side
-- ---------------------------------------------------------------------------
-- The link, and how many of the people on a plan now are in the app. For whoever may
-- manage members; made the first time somebody looks.
CREATE FUNCTION public.business_invite()
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
  v_today date;
  v_link public.business_invites;
  v_people integer;
  v_connected integer;
  v_no_email integer;
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'employee') OR NOT public.has_permission(v_tenant, 'members.manage') THEN
    RAISE EXCEPTION 'Inviting a member to the app requires permission to manage members' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.business_invites (tenant_id, code) SELECT v_tenant, public.invite_new_code()
  WHERE NOT EXISTS (SELECT 1 FROM public.business_invites AS b WHERE b.tenant_id = v_tenant)
  ON CONFLICT DO NOTHING;
  SELECT * INTO v_link FROM public.business_invites AS b WHERE b.tenant_id = v_tenant;

  v_today := public.attendance_local_date(v_tenant, now());
  SELECT count(*), count(*) FILTER (WHERE m.user_id IS NOT NULL),
         count(*) FILTER (WHERE m.user_id IS NULL AND btrim(COALESCE(m.email, '')) !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$')
  INTO v_people, v_connected, v_no_email
  FROM public.members AS m WHERE m.tenant_id = v_tenant AND public.member_can_book_on(m, v_today);

  RETURN jsonb_build_object(
    'code', v_link.code, 'on', v_link.link_on, 'works', public.business_invite_works(v_tenant),
    'can_edit', public.has_tenant_role(v_tenant, 'admin'),
    'people', v_people, 'connected', v_connected, 'no_email', v_no_email,
    'waiting', (SELECT count(*) FROM public.join_requests AS j WHERE j.tenant_id = v_tenant AND j.via = 'link' AND j.status = 'pending'));
END;
$$;

CREATE FUNCTION public.business_invite_save(p_on boolean)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'admin') THEN
    RAISE EXCEPTION 'Only an admin can change the link' USING ERRCODE = '42501';
  END IF;
  IF p_on IS NULL THEN
    RAISE EXCEPTION 'Choose on or off' USING ERRCODE = '22023';
  END IF;
  PERFORM public.business_invite();
  UPDATE public.business_invites AS b SET link_on = p_on, updated_at = now() WHERE b.tenant_id = v_tenant;
  RETURN public.business_invite();
END;
$$;

-- A new address; what was printed or sent before stops working.
CREATE FUNCTION public.business_invite_renew()
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'admin') THEN
    RAISE EXCEPTION 'Only an admin can change the link' USING ERRCODE = '42501';
  END IF;
  IF NOT public.check_rate_limit('business_invite:' || v_tenant::text, 10, 86400) THEN
    RAISE EXCEPTION 'Too many changes, try again later' USING ERRCODE = '54000';
  END IF;
  PERFORM public.business_invite();
  UPDATE public.business_invites AS b SET code = public.invite_new_code(), updated_at = now() WHERE b.tenant_id = v_tenant;
  RETURN public.business_invite();
END;
$$;

-- The members somebody who asks to join probably is, the surest first: none of them is
-- connected to an account yet.
CREATE FUNCTION public.join_request_matches(p_request_id uuid)
RETURNS TABLE (member_id uuid, first_name text, last_name text, email text, phone text, plan_name text, expiry_date date, same text[])
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
  v_request public.join_requests;
  v_phone text;
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'employee') OR NOT public.has_permission(v_tenant, 'members.manage') THEN
    RAISE EXCEPTION 'Accepting requests requires permission to manage members' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_request FROM public.join_requests AS j WHERE j.id = p_request_id AND j.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Request not found or already answered' USING ERRCODE = 'P0002';
  END IF;
  -- The end of the number: with or without the country code, it is the same phone.
  v_phone := right(regexp_replace(COALESCE(v_request.phone, ''), '[^0-9]', '', 'g'), 8);
  RETURN QUERY
    SELECT x.id, x.first_name, x.last_name, x.email, x.phone, public.member_plan_name(x.m), x.expiry_date, x.same
    FROM (
      SELECT m AS m, m.id, m.first_name, m.last_name, m.email, m.phone, m.expiry_date,
             array_remove(ARRAY[
               CASE WHEN lower(btrim(m.email)) = lower(btrim(v_request.email)) THEN 'email' END,
               CASE WHEN length(v_phone) = 8 AND right(regexp_replace(COALESCE(m.phone, ''), '[^0-9]', '', 'g'), 8) = v_phone THEN 'phone' END,
               CASE WHEN lower(btrim(m.first_name)) = lower(btrim(v_request.first_name))
                     AND (btrim(v_request.last_name) = '' OR lower(btrim(m.last_name)) = lower(btrim(v_request.last_name))) THEN 'name' END], NULL) AS same
      FROM public.members AS m
      WHERE m.tenant_id = v_tenant AND m.user_id IS NULL
    ) AS x
    WHERE cardinality(x.same) > 0
    ORDER BY 'email' = ANY (x.same) DESC, 'phone' = ANY (x.same) DESC, cardinality(x.same) DESC, x.expiry_date DESC NULLS LAST, x.first_name, x.id
    LIMIT 5;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Friends: earning and using free days
-- ---------------------------------------------------------------------------
-- When the days running now end, those started to follow them included. NULL: none running.
CREATE FUNCTION public.friend_days_until(p_user uuid)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT max(d.ends_at) FROM public.friend_days AS d
  WHERE d.user_id = p_user AND d.ends_at > now()
    AND EXISTS (SELECT 1 FROM public.friend_days AS r WHERE r.user_id = p_user AND r.starts_at <= now() AND r.ends_at > now());
$$;

-- What opens somebody's tracker, the first that does: their own subscription, their work, the
-- owner's gift, free days from a friend. (As before, with the last one new.)
CREATE OR REPLACE FUNCTION public.fitness_tracking_via(p_user uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.app_entitlements AS e
                 WHERE e.user_id = p_user AND e.entitlement = 'tracking' AND e.status = 'active'
                   AND (e.expires_at IS NULL OR e.expires_at > now())) THEN 'purchase'
    WHEN EXISTS (SELECT 1 FROM public.memberships AS m
                 WHERE m.user_id = p_user AND public.is_tenant_entitled(m.tenant_id)) THEN 'business'
    WHEN EXISTS (SELECT 1 FROM public.platform_tracking_grants AS g
                 WHERE g.user_id = p_user AND (g.until IS NULL OR g.until > now())) THEN 'complimentary'
    WHEN public.friend_days_until(p_user) IS NOT NULL THEN 'friends'
  END;
$$;

-- As before; free days from a friend show like the owner's gift to apps that do not know
-- them, and free_from says which it is.
CREATE OR REPLACE FUNCTION public.portal_tracking_status(p_today date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_via text := public.fitness_tracking_via(v_user);
BEGIN
  IF p_today IS NULL OR p_today < current_date - 1 OR p_today > current_date + 1 THEN
    RAISE EXCEPTION 'Use today''s date' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object(
    'unlocked', v_via IS NOT NULL,
    -- Apps that know only 'purchase' and 'business' show free access like a purchase:
    -- unlocked, nothing to buy.
    'via', CASE WHEN v_via IN ('complimentary', 'friends') THEN 'purchase' ELSE v_via END,
    'free_access', COALESCE(v_via IN ('complimentary', 'friends'), false),
    'free_access_until', CASE v_via
      WHEN 'complimentary' THEN (SELECT g.until FROM public.platform_tracking_grants AS g WHERE g.user_id = v_user)
      WHEN 'friends' THEN public.friend_days_until(v_user) END,
    'free_from', CASE v_via WHEN 'complimentary' THEN 'mtdrb' WHEN 'friends' THEN 'friends' END,
    -- Free days earned and not started yet.
    'saved_days', (SELECT COALESCE(sum(d.days), 0) FROM public.friend_days AS d WHERE d.user_id = v_user AND d.starts_at IS NULL),
    -- Their own App Store subscription: a month or a year, whether it is still the free
    -- trial, when this period ends, and whether it goes on after that.
    'subscription', CASE WHEN v_via = 'purchase' THEN
      (SELECT jsonb_build_object('period', e.billing_period, 'trial', e.is_trial,
                                 'until', e.expires_at, 'renews', e.cancel_at IS NULL)
       FROM public.app_entitlements AS e WHERE e.user_id = v_user AND e.entitlement = 'tracking') END,
    'checked_in_today', EXISTS (SELECT 1 FROM public.fitness_checkins AS c WHERE c.user_id = v_user AND c.day = p_today),
    'checked_in_yesterday', EXISTS (SELECT 1 FROM public.fitness_checkins AS c WHERE c.user_id = v_user AND c.day = p_today - 1)
  );
END;
$$;

-- On how many different days they made an entry of their own: the day they made it, not the
-- day they put on it, so nobody fills in three days in one evening.
CREATE FUNCTION public.friend_active_days(p_user uuid, p_from timestamptz)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT count(DISTINCT (x.created_at AT TIME ZONE 'Asia/Riyadh')::date)::integer
  FROM (
    SELECT f.created_at FROM public.fitness_food AS f WHERE f.user_id = p_user
    UNION ALL SELECT w.created_at FROM public.fitness_workouts AS w WHERE w.user_id = p_user
    UNION ALL SELECT c.created_at FROM public.fitness_checkins AS c WHERE c.user_id = p_user
  ) AS x
  WHERE x.created_at >= p_from;
$$;

CREATE FUNCTION public.friend_rewards_left(p_user uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT GREATEST(o.yearly_rewards - (SELECT count(*) FROM public.friend_days AS d
                                      WHERE d.user_id = p_user AND d.reason = 'invited' AND d.earned_at > now() - interval '365 days'), 0)::integer
  FROM public.friend_offer AS o;
$$;

-- Rewards that are due: everybody's, or one inviter's when they open the screen. A friend has
-- 30 days to get going.
CREATE FUNCTION public.friend_rewards_check(p_inviter uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_offer public.friend_offer;
  v public.friend_invites;
  v_given integer := 0;
BEGIN
  SELECT * INTO v_offer FROM public.friend_offer;
  FOR v IN
    SELECT i.* FROM public.friend_invites AS i
    WHERE i.active_at IS NULL AND i.joined_at > now() - interval '30 days' AND i.inviter_id IS NOT NULL
      AND (p_inviter IS NULL OR i.inviter_id = p_inviter)
      AND public.friend_active_days(i.friend_id, i.joined_at) >= v_offer.needed_days
    ORDER BY i.joined_at, i.id
    FOR UPDATE OF i SKIP LOCKED
  LOOP
    BEGIN
      -- One inviter at a time, so two friends at once cannot go past the year's limit.
      PERFORM pg_advisory_xact_lock(hashtextextended('friend_days:' || v.inviter_id, 0));
      UPDATE public.friend_invites AS i SET active_at = now() WHERE i.id = v.id;
      IF v_offer.reward_days > 0 AND public.friend_rewards_left(v.inviter_id) > 0 THEN
        INSERT INTO public.friend_days (user_id, reason, days) VALUES (v.inviter_id, 'invited', v_offer.reward_days);
        v_given := v_given + 1;
        PERFORM public.notice_add('friend_days', ARRAY[v.inviter_id], 'friend_days:' || v.id, NULL, NULL,
          'You earned ' || public.automation_days_text(v_offer.reward_days, 'en') || ' free',
          'حصلت على ' || public.automation_days_text(v_offer.reward_days, 'ar') || ' مجانًا',
          'A friend you invited is under way. Start your free days whenever you like.',
          'صديق دعوته بدأ يسجّل نشاطه. ابدأ أيامك المجانية متى شئت.');
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'No reward for invite %: %', v.id, SQLERRM;
    END;
  END LOOP;
  RETURN v_given;
END;
$$;

-- Every 15 minutes: rewards, and a word two days before free days run out.
CREATE FUNCTION public.friend_rewards_run()
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v record;
  v_day date;
BEGIN
  FOR v IN
    SELECT d.user_id, max(d.ends_at) AS until,
           (SELECT COALESCE(sum(s.days), 0)::integer FROM public.friend_days AS s WHERE s.user_id = d.user_id AND s.starts_at IS NULL) AS saved
    FROM public.friend_days AS d WHERE d.ends_at > now()
    GROUP BY d.user_id HAVING max(d.ends_at) <= now() + interval '48 hours'
  LOOP
    BEGIN
      CONTINUE WHEN public.fitness_tracking_via(v.user_id) IS DISTINCT FROM 'friends';
      v_day := (v.until AT TIME ZONE 'Asia/Riyadh')::date;
      PERFORM public.notice_add('free_days_ending', ARRAY[v.user_id], 'free_days_ending:' || v_day, NULL, NULL,
        'Your free days end on ' || public.automation_date_text(v_day, 'en'),
        'تنتهي أيامك المجانية في ' || public.automation_date_text(v_day, 'ar'),
        'Everything you logged stays yours.'
          || CASE WHEN v.saved > 0 THEN ' You have ' || public.automation_days_text(v.saved, 'en') || ' more saved.' ELSE '' END,
        'يبقى لك كل ما سجّلته.'
          || CASE WHEN v.saved > 0 THEN ' ولديك أيضًا ' || public.automation_days_text(v.saved, 'ar') || ' محفوظة.' ELSE '' END);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'No notice for the free days of %: %', v.user_id, SQLERRM;
    END;
  END LOOP;
  RETURN public.friend_rewards_check();
END;
$$;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron is not available here; friend rewards are not given on their own';
    RETURN;
  END IF;
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.unschedule(j.jobid) FROM cron.job AS j WHERE j.jobname = 'friend-rewards';
  PERFORM cron.schedule('friend-rewards', '9-59/15 * * * *', 'select public.friend_rewards_run()');
END
$do$;

-- The customer's own screen. Numbers only: never who joined.
CREATE FUNCTION public.my_friends()
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.notice_me();
  v_offer public.friend_offer;
  v_via text;
BEGIN
  PERFORM public.fitness_rate_limit(v_user::text);
  INSERT INTO public.friend_codes (user_id, code) SELECT v_user, public.invite_new_code()
  WHERE NOT EXISTS (SELECT 1 FROM public.friend_codes AS c WHERE c.user_id = v_user)
  ON CONFLICT DO NOTHING;
  PERFORM public.friend_rewards_check(v_user);
  SELECT * INTO v_offer FROM public.friend_offer;
  v_via := public.fitness_tracking_via(v_user);
  RETURN jsonb_build_object(
    'on', public.feature_is_on('friend_invites'),
    'code', (SELECT c.code FROM public.friend_codes AS c WHERE c.user_id = v_user),
    'friend_days', v_offer.friend_days, 'reward_days', v_offer.reward_days, 'needed_days', v_offer.needed_days,
    'yearly_rewards', v_offer.yearly_rewards, 'rewards_left', public.friend_rewards_left(v_user),
    'joined', (SELECT count(*) FROM public.friend_invites AS i WHERE i.inviter_id = v_user),
    'under_way', (SELECT count(*) FROM public.friend_invites AS i WHERE i.inviter_id = v_user AND i.active_at IS NULL AND i.joined_at > now() - interval '30 days'),
    'earned', (SELECT count(*) FROM public.friend_days AS d WHERE d.user_id = v_user AND d.reason = 'invited'),
    'saved', (SELECT COALESCE(jsonb_agg(d.days ORDER BY d.earned_at, d.id), '[]'::jsonb) FROM public.friend_days AS d WHERE d.user_id = v_user AND d.starts_at IS NULL),
    'running_until', public.friend_days_until(v_user),
    -- Something else opens the tracker now, so there is no reason to start them.
    'open_anyway', COALESCE(v_via IN ('purchase', 'business', 'complimentary'), false));
END;
$$;

-- Starts the days earned first: now, or when the ones running end.
CREATE FUNCTION public.friend_days_start()
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.notice_me();
  v_days public.friend_days;
  v_from timestamptz;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('friend_days:' || v_user, 0));
  IF public.fitness_tracking_via(v_user) IN ('purchase', 'business', 'complimentary') THEN
    RAISE EXCEPTION 'Your tracker is open already. Your free days stay saved.' USING ERRCODE = '55000', HINT = 'days_not_needed';
  END IF;
  SELECT * INTO v_days FROM public.friend_days AS d WHERE d.user_id = v_user AND d.starts_at IS NULL ORDER BY d.earned_at, d.id LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'You have no free days saved' USING ERRCODE = 'P0002', HINT = 'days_none';
  END IF;
  v_from := COALESCE(public.friend_days_until(v_user), now());
  UPDATE public.friend_days AS d SET starts_at = v_from, ends_at = v_from + make_interval(days => d.days) WHERE d.id = v_days.id;
  RETURN public.my_friends();
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Notices
-- ---------------------------------------------------------------------------
-- As before, and three about friends, which a person can switch off on their own.

CREATE OR REPLACE FUNCTION public.notice_kinds()
 RETURNS TABLE(kind text, side text, category text, min_rank integer, needs text[])
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  VALUES
    ('message', 'customer', 'messages', 0, NULL::text[]),
    ('free_tracking', 'customer', 'messages', 0, NULL),
    ('booked', 'customer', 'bookings', 0, NULL),
    ('place_free', 'customer', 'bookings', 0, NULL),
    ('booking_cancelled', 'customer', 'bookings', 0, NULL),
    ('class_cancelled', 'customer', 'bookings', 0, NULL),
    ('class_back', 'customer', 'bookings', 0, NULL),
    ('class_moved', 'customer', 'bookings', 0, NULL),
    ('class_soon', 'customer', 'bookings', 0, NULL),
    ('programme', 'customer', 'coaching', 0, NULL),
    ('goal', 'customer', 'coaching', 0, NULL),
    ('join_accepted', 'customer', 'requests', 0, NULL),
    ('join_declined', 'customer', 'requests', 0, NULL),
    ('request_approved', 'customer', 'requests', 0, NULL),
    ('request_declined', 'customer', 'requests', 0, NULL),
    ('community_post', 'customer', 'community', 0, NULL),
    ('community_event', 'customer', 'community', 0, NULL),
    ('event_cancelled', 'customer', 'community', 0, NULL),
    ('event_back', 'customer', 'community', 0, NULL),
    ('event_moved', 'customer', 'community', 0, NULL),
    ('event_place', 'customer', 'community', 0, NULL),
    ('event_soon', 'customer', 'community', 0, NULL),
    ('friend_joined', 'customer', 'friends', 0, NULL),
    ('friend_days', 'customer', 'friends', 0, NULL),
    ('free_days_ending', 'customer', 'friends', 0, NULL),
    ('lead', 'business', 'enquiries', 2, ARRAY['members.manage']),
    ('join_request', 'business', 'enquiries', 2, ARRAY['members.manage']),
    ('membership_request', 'business', 'enquiries', 2, ARRAY['members.manage']),
    ('client_booked', 'business', 'schedule', 1, ARRAY['classes.manage', 'members.manage']),
    ('client_cancelled', 'business', 'schedule', 1, ARRAY['classes.manage', 'members.manage']),
    ('day_ahead', 'business', 'schedule', 1, ARRAY['classes.manage', 'members.manage']),
    ('programme_done', 'business', 'clients', 1, ARRAY['members.manage']),
    ('form_filled', 'business', 'clients', 1, ARRAY['members.manage']),
    ('client_linked', 'business', 'clients', 1, ARRAY['members.manage']),
    ('task', 'business', 'tasks', 1, NULL);
$function$;

-- As before, with words for somebody who says they are a member already.
CREATE OR REPLACE FUNCTION public.notice_from_join_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_name text := public.automation_business(NEW.tenant_id);
  v_person text := public.notice_person(NEW.first_name, NEW.last_name);
  v_about jsonb := jsonb_build_object('request', NEW.id, 'business', NEW.tenant_id);
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'pending' THEN
      IF NEW.via = 'link' THEN
        PERFORM public.notice_add('join_request', public.notice_staff(NEW.tenant_id, 'join_request'), 'join_request:' || NEW.id, NEW.tenant_id, NULL,
          'Is this one of yours?', 'هل هذا أحد أعضائك؟',
          v_person || ' says they are with you already. Connect them in Requests.', v_person || ' يقول إنه مسجّل لديك. اربط حسابه من الطلبات.', v_about);
      ELSE
        PERFORM public.notice_add('join_request', public.notice_staff(NEW.tenant_id, 'join_request'), 'join_request:' || NEW.id, NEW.tenant_id, NULL,
          'Request to join', 'طلب انضمام',
          v_person || ' wants to join. Accept or decline in the app.', 'طلب انضمام من ' || v_person || '. يمكنك قبوله أو رفضه في التطبيق.', v_about);
      END IF;
    END IF;
    RETURN NULL;
  END IF;
  PERFORM public.notice_dealt_with(NEW.tenant_id, 'join_request', 'request', NEW.id);
  IF NEW.status = 'accepted' THEN
    PERFORM public.notice_add('join_accepted', ARRAY[NEW.user_id], 'join_answer:' || NEW.id, NEW.tenant_id, NEW.member_id,
      CASE WHEN NEW.via = 'link' THEN 'You are connected' ELSE 'You are in' END,
      CASE WHEN NEW.via = 'link' THEN 'تم ربط حسابك' ELSE 'تم قبول طلبك' END,
      CASE WHEN NEW.via = 'link' THEN v_name || ' found you. Everything you have there is in the app now.'
           ELSE v_name || ' accepted your request. Book your first visit in the app.' END,
      CASE WHEN NEW.via = 'link' THEN 'تم ربط حسابك لدى ' || v_name || '. ستجد كل ما يخصك في التطبيق الآن.'
           ELSE 'تم قبول انضمامك إلى ' || v_name || '. احجز زيارتك الأولى من التطبيق.' END,
      v_about || jsonb_strip_nulls(jsonb_build_object('member', NEW.member_id)));
  ELSIF NEW.status = 'declined' THEN
    PERFORM public.notice_add('join_declined', ARRAY[NEW.user_id], 'join_answer:' || NEW.id, NEW.tenant_id, NULL,
      'About your request', 'بخصوص طلبك',
      CASE WHEN NEW.via = 'link' THEN v_name || ' could not find you on their list. Ask them which email address they have for you.'
           ELSE v_name || ' could not accept your request to join.' END,
      CASE WHEN NEW.via = 'link' THEN 'لم يُعثر عليك في قائمة ' || v_name || '. اسألهم عن البريد الإلكتروني المسجّل لديهم.'
           ELSE 'تعذّر قبول طلب انضمامك إلى ' || v_name || '.' END, v_about);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for join request %: %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 8. Where somebody new came from
-- ---------------------------------------------------------------------------
-- As before; a member added from the business's own link says so.
CREATE OR REPLACE FUNCTION public.join_request_accept(p_request_id uuid, p_member_id uuid DEFAULT NULL::uuid, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
  v_request public.join_requests;
  v_member_id uuid;
  v_trainer uuid;
  v_kind text;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'employee')
     OR NOT public.has_permission(v_tenant, 'members.manage') THEN
    RAISE EXCEPTION 'Accepting requests requires permission to manage members' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_tenant_entitled(v_tenant) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_request FROM public.join_requests
  WHERE id = p_request_id AND tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND OR v_request.status <> 'pending' THEN
    RAISE EXCEPTION 'Request not found or already answered' USING ERRCODE = 'P0002';
  END IF;
  IF v_request.user_id IS NULL THEN
    RAISE EXCEPTION 'This person has deleted their account' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.members AS m WHERE m.tenant_id = v_tenant AND m.user_id = v_request.user_id) THEN
    RAISE EXCEPTION 'This person is already connected to a member here' USING ERRCODE = '23505';
  END IF;

  IF p_member_id IS NOT NULL THEN
    SELECT m.id INTO v_member_id FROM public.members AS m
    WHERE m.id = p_member_id AND m.tenant_id = v_tenant AND m.user_id IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Member not found or already connected' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.members SET user_id = v_request.user_id WHERE id = v_member_id;
  ELSE
    SELECT t.kind INTO v_kind FROM public.tenants AS t WHERE t.id = v_tenant;
    IF v_kind = 'trainer' THEN
      SELECT tr.id INTO v_trainer FROM public.trainers AS tr
      WHERE tr.tenant_id = v_tenant AND tr.status = 'active'
      ORDER BY (tr.metadata ->> 'is_owner') = 'true' DESC NULLS LAST, tr.created_at
      LIMIT 1;
    END IF;
    INSERT INTO public.members (tenant_id, first_name, last_name, email, phone, status, membership_type,
                                membership_status, join_date, trainer_id, user_id, metadata)
    VALUES (v_tenant, v_request.first_name, v_request.last_name, v_request.email, v_request.phone, 'pending',
            COALESCE((SELECT pl.name FROM public.plans AS pl WHERE pl.id = v_request.plan_id), 'New'),
            'inactive', public.attendance_local_date(v_tenant, now()), v_trainer, v_request.user_id,
            jsonb_build_object('source', CASE WHEN v_request.via = 'link' THEN 'app_link' ELSE 'marketplace' END, 'join_request_id', v_request.id,
                               'requested_plan_id', v_request.plan_id))
    RETURNING id INTO v_member_id;
  END IF;

  UPDATE public.join_requests
  SET status = 'accepted', member_id = v_member_id, response_note = v_note,
      resolved_at = now(), resolved_by = (SELECT auth.uid())
  WHERE id = v_request.id;

  RETURN v_member_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 9. The owner console
-- ---------------------------------------------------------------------------
-- As before; free days from a friend count as free access too, and friend_until says when they
-- end. free_until, free_active and free_given_at stay about the owner's own gift.
DROP FUNCTION public.platform_customer_facts();
CREATE FUNCTION public.platform_customer_facts()
 RETURNS TABLE(user_id uuid, email text, created_at timestamp with time zone, last_sign_in_at timestamp with time zone, banned_until timestamp with time zone, tracking_state text, purchase_status text, purchase_product_id text, purchase_sandbox boolean, purchase_purchased_at timestamp with time zone, purchase_expires_at timestamp with time zone, purchase_period text, purchase_trial boolean, purchase_cancel_at timestamp with time zone, free_until timestamp with time zone, free_active boolean, free_given_at timestamp with time zone, links integer, friend_until timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT
    u.id,
    u.email::text,
    u.created_at,
    u.last_sign_in_at,
    u.banned_until,
    CASE
      WHEN e.status = 'active' AND (e.expires_at IS NULL OR e.expires_at > now()) AND NOT e.sandbox THEN
        CASE WHEN e.is_trial THEN 'trial' ELSE 'subscribed' END
      WHEN e.status = 'active' AND (e.expires_at IS NULL OR e.expires_at > now()) THEN 'test'
      WHEN g.user_id IS NOT NULL AND (g.until IS NULL OR g.until > now()) THEN 'free'
      WHEN f.until IS NOT NULL THEN 'free'
      WHEN e.user_id IS NOT NULL OR g.user_id IS NOT NULL THEN 'lapsed'
      ELSE 'none'
    END,
    e.status,
    e.product_id,
    e.sandbox,
    e.purchased_at,
    e.expires_at,
    e.billing_period,
    e.is_trial,
    e.cancel_at,
    g.until,
    (g.user_id IS NOT NULL AND (g.until IS NULL OR g.until > now())),
    g.created_at,
    (SELECT count(*)::integer FROM public.members AS m WHERE m.user_id = u.id),
    f.until
  FROM auth.users AS u
  LEFT JOIN public.app_entitlements AS e ON e.user_id = u.id AND e.entitlement = 'tracking'
  LEFT JOIN public.platform_tracking_grants AS g ON g.user_id = u.id
  CROSS JOIN LATERAL (SELECT public.friend_days_until(u.id) AS until) AS f
  WHERE u.deleted_at IS NULL
    AND NOT COALESCE(u.is_anonymous, false)
    AND NOT EXISTS (SELECT 1 FROM public.memberships AS ms WHERE ms.user_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM public.platform_admins AS pa WHERE pa.user_id = u.id);
$function$;

-- As before; the list says when free days from a friend end too.
CREATE OR REPLACE FUNCTION public.platform_list_customers(p_search text DEFAULT NULL::text, p_filter text DEFAULT 'all'::text, p_sort text DEFAULT 'created_desc'::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
DECLARE
  v_search text := NULLIF(lower(btrim(COALESCE(p_search, ''))), '');
  v_filter text := COALESCE(p_filter, 'all');
  v_sort text := COALESCE(p_sort, 'created_desc');
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_result jsonb;
BEGIN
  PERFORM public.require_platform_admin();

  IF v_search IS NOT NULL AND length(v_search) > 100 THEN
    RAISE EXCEPTION 'Search text is too long' USING ERRCODE = '22023';
  END IF;
  IF v_filter NOT IN ('all', 'subscribed', 'trial', 'free', 'test', 'lapsed', 'none', 'banned') THEN
    RAISE EXCEPTION 'Unknown filter' USING ERRCODE = '22023';
  END IF;
  IF v_sort NOT IN ('created_desc', 'created_asc', 'email_asc', 'last_sign_in_desc') THEN
    RAISE EXCEPTION 'Unknown sort' USING ERRCODE = '22023';
  END IF;

  WITH c AS (
    SELECT * FROM public.platform_customer_facts()
  ),
  f AS (
    SELECT c.*
    FROM c
    WHERE (v_search IS NULL OR strpos(lower(COALESCE(c.email, '')), v_search) > 0)
      AND (
        v_filter = 'all'
        OR (v_filter = 'banned' AND c.banned_until > now())
        OR c.tracking_state = v_filter
      )
  ),
  ranked AS (
    SELECT
      f.*,
      row_number() OVER (
        ORDER BY
          CASE WHEN v_sort = 'created_desc' THEN f.created_at END DESC NULLS LAST,
          CASE WHEN v_sort = 'created_asc' THEN f.created_at END ASC NULLS LAST,
          CASE WHEN v_sort = 'email_asc' THEN lower(f.email) END ASC NULLS LAST,
          CASE WHEN v_sort = 'last_sign_in_desc' THEN f.last_sign_in_at END DESC NULLS LAST,
          f.user_id
      ) AS ord
    FROM f
  ),
  page AS (
    SELECT * FROM ranked ORDER BY ord LIMIT v_limit OFFSET v_offset
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM f),
    -- Every customer, whatever the search, for the filter chips.
    'counts', (
      SELECT jsonb_build_object(
        'all', count(*),
        'subscribed', count(*) FILTER (WHERE c.tracking_state = 'subscribed'),
        'trial', count(*) FILTER (WHERE c.tracking_state = 'trial'),
        'free', count(*) FILTER (WHERE c.tracking_state = 'free'),
        'test', count(*) FILTER (WHERE c.tracking_state = 'test'),
        'lapsed', count(*) FILTER (WHERE c.tracking_state = 'lapsed'),
        'none', count(*) FILTER (WHERE c.tracking_state = 'none'),
        'banned', count(*) FILTER (WHERE c.banned_until > now())
      )
      FROM c
    ),
    'rows', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'user_id', p.user_id,
          'email', p.email,
          'created_at', p.created_at,
          'last_sign_in_at', p.last_sign_in_at,
          'banned', COALESCE(p.banned_until > now(), false),
          'tracking', jsonb_build_object(
            'state', p.tracking_state,
            'expires_at', p.purchase_expires_at,
            'cancel_at', p.purchase_cancel_at,
            'free_until', p.free_until,
            'free_active', p.free_active,
            'friend_until', p.friend_until
          ),
          'links', p.links
        )
        ORDER BY p.ord
      )
      FROM page AS p
    ), '[]'::jsonb)
  )
  INTO v_result;

  RETURN v_result;
END;
$function$;

-- As before, with what friends gave them.
CREATE OR REPLACE FUNCTION public.platform_customer_detail(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_c record;
BEGIN
  PERFORM public.require_platform_admin();

  SELECT * INTO v_c FROM public.platform_customer_facts() AS c WHERE c.user_id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer not found' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object(
    'customer', jsonb_build_object(
      'user_id', v_c.user_id,
      'email', v_c.email,
      'created_at', v_c.created_at,
      'last_sign_in_at', v_c.last_sign_in_at,
      'banned', COALESCE(v_c.banned_until > now(), false),
      'email_confirmed', EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = p_user_id AND u.email_confirmed_at IS NOT NULL),
      'mfa_factors', (SELECT count(*) FROM auth.mfa_factors AS f WHERE f.user_id = p_user_id AND f.status = 'verified')
    ),
    'tracking', jsonb_build_object(
      'state', v_c.tracking_state,
      'purchase', CASE WHEN v_c.purchase_status IS NULL THEN NULL ELSE jsonb_build_object(
        'status', v_c.purchase_status,
        'product_id', v_c.purchase_product_id,
        'sandbox', v_c.purchase_sandbox,
        'purchased_at', v_c.purchase_purchased_at,
        'expires_at', v_c.purchase_expires_at,
        'billing_period', v_c.purchase_period,
        'is_trial', v_c.purchase_trial,
        'cancel_at', v_c.purchase_cancel_at
      ) END,
      'free_access', CASE WHEN v_c.free_given_at IS NULL THEN NULL ELSE jsonb_build_object(
        'until', v_c.free_until,
        'active', v_c.free_active,
        'given_at', v_c.free_given_at
      ) END,
      -- Numbers only: never who invited whom.
      'friends', jsonb_build_object(
        'until', v_c.friend_until,
        'saved_days', (SELECT COALESCE(sum(d.days), 0) FROM public.friend_days AS d WHERE d.user_id = p_user_id AND d.starts_at IS NULL),
        'came_from_friend', EXISTS (SELECT 1 FROM public.friend_invites AS i WHERE i.friend_id = p_user_id),
        'invited', (SELECT count(*) FROM public.friend_invites AS i WHERE i.inviter_id = p_user_id),
        'earned', (SELECT count(*) FROM public.friend_days AS d WHERE d.user_id = p_user_id AND d.reason = 'invited')
      )
    ),
    -- The gyms and coaches this customer is a member or client of.
    'links', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'tenant_id', t.id,
          'name', t.name,
          'kind', CASE WHEN t.kind = 'trainer' THEN 'trainer' ELSE 'gym' END,
          'member_status', m.status
        )
        ORDER BY t.name
      )
      FROM public.members AS m
      JOIN public.tenants AS t ON t.id = m.tenant_id
      WHERE m.user_id = p_user_id
    ), '[]'::jsonb),
    -- Counts only: never a community's name, posts or members.
    'communities', jsonb_build_object(
      'owner', (SELECT count(*) FROM public.community_members AS cm WHERE cm.user_id = p_user_id AND cm.role = 'owner'),
      'admin', (SELECT count(*) FROM public.community_members AS cm WHERE cm.user_id = p_user_id AND cm.role = 'admin'),
      'member', (SELECT count(*) FROM public.community_members AS cm WHERE cm.user_id = p_user_id AND cm.role = 'member')
    ),
    'audit', COALESCE((
      SELECT jsonb_agg(z ORDER BY z.created_at DESC, z.id DESC)
      FROM (
        SELECT l.id, l.created_at, l.actor_email, l.action, l.tenant_id, l.tenant_name, l.details
        FROM public.platform_audit_log AS l
        WHERE l.details ->> 'user_id' = p_user_id::text
        ORDER BY l.created_at DESC, l.id DESC
        LIMIT 20
      ) AS z
    ), '[]'::jsonb)
  );
END;
$function$;

-- One more thing the owner's history can say.
ALTER TABLE public.platform_audit_log DROP CONSTRAINT IF EXISTS platform_audit_log_action_check;
ALTER TABLE public.platform_audit_log ADD CONSTRAINT platform_audit_log_action_check
  CHECK (action IN (
    'grant_access', 'revoke_access', 'note',
    'suspend_gym', 'unsuspend_gym', 'delete_gym',
    'ban_user', 'unban_user', 'reset_mfa', 'change_role', 'delete_user',
    'create_gym',
    'self_delete_gym', 'self_delete_user',
    'create_trainer',
    'grant_tracking', 'revoke_tracking',
    'save_cost', 'delete_cost', 'hide_item', 'unhide_item',
    'dismiss_report', 'remove_post', 'delete_community',
    'hide_listing', 'show_listing',
    'set_switch', 'set_friend_offer',
    'save_announcement', 'end_announcement',
    'update_business',
    'confirm_email', 'send_reset_email', 'send_confirmation_email'
  ));

-- The offer and how it is doing.
CREATE FUNCTION public.platform_friend_offer()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '5s'
AS $$
BEGIN
  PERFORM public.require_platform_admin();
  RETURN (SELECT jsonb_build_object(
    'friend_days', o.friend_days, 'reward_days', o.reward_days, 'needed_days', o.needed_days, 'yearly_rewards', o.yearly_rewards, 'updated_at', o.updated_at,
    'on', public.feature_is_on('friend_invites'),
    'codes', (SELECT count(*) FROM public.friend_codes),
    'joined', (SELECT count(*) FROM public.friend_invites),
    'joined_30', (SELECT count(*) FROM public.friend_invites AS i WHERE i.joined_at > now() - interval '30 days'),
    'active', (SELECT count(*) FROM public.friend_invites AS i WHERE i.active_at IS NOT NULL),
    -- A free trial is not buying.
    'bought', (SELECT count(*) FROM public.friend_invites AS i
               JOIN public.app_entitlements AS e ON e.user_id = i.friend_id AND e.entitlement = 'tracking' AND NOT e.sandbox AND NOT e.is_trial),
    'running', (SELECT count(DISTINCT d.user_id) FROM public.friend_days AS d WHERE d.starts_at <= now() AND d.ends_at > now()),
    'saved_days', (SELECT COALESCE(sum(d.days), 0) FROM public.friend_days AS d WHERE d.starts_at IS NULL))
    FROM public.friend_offer AS o);
END;
$$;

CREATE FUNCTION public.platform_friend_offer_save(p_friend_days integer, p_reward_days integer, p_needed_days integer, p_yearly_rewards integer, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text;
  v_old public.friend_offer;
BEGIN
  PERFORM public.require_platform_admin();
  v_reason := public.platform_reason(p_reason);
  IF p_friend_days IS NULL OR p_friend_days NOT BETWEEN 1 AND 60 OR p_reward_days IS NULL OR p_reward_days NOT BETWEEN 0 AND 60
     OR p_needed_days IS NULL OR p_needed_days NOT BETWEEN 1 AND 14 OR p_yearly_rewards IS NULL OR p_yearly_rewards NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'A number is out of range' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_old FROM public.friend_offer FOR UPDATE;
  UPDATE public.friend_offer
  SET friend_days = p_friend_days, reward_days = p_reward_days, needed_days = p_needed_days, yearly_rewards = p_yearly_rewards, updated_at = now();
  PERFORM public.platform_write_audit('set_friend_offer', NULL, NULL, jsonb_build_object(
    'friend_days', p_friend_days, 'reward_days', p_reward_days, 'needed_days', p_needed_days, 'yearly_rewards', p_yearly_rewards,
    'before', jsonb_build_object('friend_days', v_old.friend_days, 'reward_days', v_old.reward_days,
                                 'needed_days', v_old.needed_days, 'yearly_rewards', v_old.yearly_rewards),
    'reason', v_reason));
  RETURN public.platform_friend_offer();
END;
$$;

-- ---------------------------------------------------------------------------
-- 10. The customer's own copy
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.portal_export_more(p_user uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'notifications', jsonb_build_object(
      'phones', COALESCE((SELECT jsonb_agg(jsonb_build_object('language', d.language, 'time_zone', d.timezone, 'app_version', d.app_version,
                                                              'added_at', d.created_at, 'last_seen_at', d.seen_at) ORDER BY d.created_at)
                          FROM public.push_devices AS d WHERE d.user_id = p_user), '[]'::jsonb),
      'switched_off', COALESCE((SELECT to_jsonb(s.muted) FROM public.push_preferences AS s WHERE s.user_id = p_user), '[]'::jsonb),
      'received', COALESCE((SELECT jsonb_agg(jsonb_build_object('title', n.title_en, 'text', n.body_en, 'at', n.created_at, 'read_at', n.read_at,
                                                                'sent_to_phone', n.push = 'sent') ORDER BY n.created_at)
                            FROM public.notices_of(p_user) AS n), '[]'::jsonb)),
    'page_enquiries', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('business', t.name, 'message', l.message, 'plan', p.name, 'class', c.name, 'came_from', l.source, 'asked_at', l.created_at) ORDER BY l.created_at)
      FROM public.leads AS l
      JOIN public.members AS m ON m.id = l.member_id AND m.user_id = p_user
      JOIN public.tenants AS t ON t.id = l.tenant_id
      LEFT JOIN public.plans AS p ON p.id = l.plan_id
      LEFT JOIN public.classes AS c ON c.id = l.class_id
      WHERE l.from_page), '[]'::jsonb),
    'friend_invites', jsonb_build_object(
      'your_code', (SELECT c.code FROM public.friend_codes AS c WHERE c.user_id = p_user),
      'came_from_a_friend_at', (SELECT i.joined_at FROM public.friend_invites AS i WHERE i.friend_id = p_user),
      'friends_joined', COALESCE((SELECT jsonb_agg(jsonb_build_object('joined_at', i.joined_at, 'under_way_at', i.active_at) ORDER BY i.joined_at)
                                  FROM public.friend_invites AS i WHERE i.inviter_id = p_user), '[]'::jsonb),
      'free_days', COALESCE((SELECT jsonb_agg(jsonb_build_object('for', d.reason, 'days', d.days, 'earned_at', d.earned_at, 'starts_at', d.starts_at, 'ends_at', d.ends_at) ORDER BY d.earned_at)
                             FROM public.friend_days AS d WHERE d.user_id = p_user), '[]'::jsonb)));
$function$;

-- ---------------------------------------------------------------------------
-- 11. Who may call what
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.invite_find(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.invite_new_code() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.invite_count(text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.invite_business(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_invite_works(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.friend_standing(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_connect(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.friend_join(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.friend_days_until(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.friend_active_days(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.friend_rewards_left(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.friend_rewards_check(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.friend_rewards_run() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.platform_customer_facts() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.invite_open(text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.invite_use(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.invite_ask(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_invite() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_invite_save(boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.business_invite_renew() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.join_request_matches(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.my_friends() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.friend_days_start() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.platform_friend_offer() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.platform_friend_offer_save(integer, integer, integer, integer, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.invite_open(text, boolean) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.invite_use(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.invite_ask(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.business_invite() TO authenticated;
GRANT EXECUTE ON FUNCTION public.business_invite_save(boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.business_invite_renew() TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_request_matches(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_friends() TO authenticated;
GRANT EXECUTE ON FUNCTION public.friend_days_start() TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_friend_offer() TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_friend_offer_save(integer, integer, integer, integer, text) TO authenticated;

COMMIT;
