-- The owner console controls the whole product. Until now the owner could see every
-- business and customer and manage their access, but nobody could act on a community
-- report, take down a marketplace listing, pause a part of the product, tell people
-- something, correct a business's details, or help someone whose sign-in email never came.
--
-- 1. Community reports and communities: read what was reported, dismiss it, remove the
--    post or delete the community (App Store guideline 1.2 asks for this within a day).
--    The console never says who reported it.
-- 2. Marketplace: hide a listing, with the reason shown to that business, and show it again.
--    Kept apart from the business's own `published`, which it can still change.
-- 3. Switches: pause new gyms, new trainers, the marketplace, communities or the AI
--    connector. The database is the guarantee; `app_switches()` tells the apps.
-- 4. Announcements in English and Arabic, for gyms, trainers, customers or everyone.
-- 5. A business's name, country, time zone and (before any money is recorded) currency.
-- 6. Accounts: confirm an email address by hand, and a record of the sign-in emails the
--    owner sends. Deleting a customer uses the existing platform_delete_user().
-- 7. Who has owner access (read only: it is still granted in SQL).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Audit actions
-- ---------------------------------------------------------------------------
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
    'set_switch',
    'save_announcement', 'end_announcement',
    'update_business',
    'confirm_email', 'send_reset_email', 'send_confirmation_email'
  ));

-- ---------------------------------------------------------------------------
-- 2. Tables: all closed; only the functions below reach them
-- ---------------------------------------------------------------------------

-- How a report was closed. resolved_at already exists.
ALTER TABLE public.community_reports ADD COLUMN IF NOT EXISTS resolution text;
ALTER TABLE public.community_reports DROP CONSTRAINT IF EXISTS community_reports_resolution_check;
ALTER TABLE public.community_reports ADD CONSTRAINT community_reports_resolution_check
  CHECK (resolution IS NULL OR (resolved_at IS NOT NULL AND resolution IN ('dismissed', 'post_removed')));

-- A listing the owner took down. hidden_by has no foreign key: like the audit log,
-- the record outlives the account.
CREATE TABLE IF NOT EXISTS public.marketplace_blocks (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 500),
  hidden_at timestamptz NOT NULL DEFAULT now(),
  hidden_by uuid NOT NULL
);

CREATE TABLE IF NOT EXISTS public.platform_switches (
  key text PRIMARY KEY CHECK (key IN ('gym_signups', 'trainer_signups', 'marketplace', 'communities', 'ai_connector')),
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
INSERT INTO public.platform_switches (key) VALUES
  ('gym_signups'), ('trainer_signups'), ('marketplace'), ('communities'), ('ai_connector')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.platform_announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  audience text NOT NULL CHECK (audience IN ('everyone', 'gyms', 'trainers', 'customers')),
  tone text NOT NULL DEFAULT 'info' CHECK (tone IN ('info', 'warning')),
  message_en text NOT NULL CHECK (char_length(message_en) BETWEEN 3 AND 300),
  message_ar text NOT NULL CHECK (char_length(message_ar) BETWEEN 3 AND 300),
  starts_at timestamptz NOT NULL DEFAULT now(),
  ends_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL,
  CONSTRAINT platform_announcements_dates CHECK (ends_at IS NULL OR ends_at >= starts_at)
);
CREATE INDEX IF NOT EXISTS platform_announcements_dates_idx ON public.platform_announcements (starts_at DESC);

ALTER TABLE public.marketplace_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_switches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_announcements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.marketplace_blocks, public.platform_switches, public.platform_announcements
  FROM PUBLIC, anon, authenticated;

-- The reason every change needs: trimmed, 3 to 500 characters. Internal.
CREATE OR REPLACE FUNCTION public.platform_reason(p_reason text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'A reason of 3 to 500 characters is required' USING ERRCODE = '22023';
  END IF;
  RETURN v_reason;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Switches: the check, and where it bites
-- ---------------------------------------------------------------------------

-- On unless the owner turned it off (a missing row is on). Internal.
CREATE OR REPLACE FUNCTION public.feature_is_on(p_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT s.enabled FROM public.platform_switches AS s WHERE s.key = p_key), true);
$$;

-- What is on, for the website and the apps: booleans only, nothing about anybody. Callable
-- before signing in, because the sign-up page needs it.
CREATE OR REPLACE FUNCTION public.app_switches()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_object_agg(s.key, s.enabled), '{}'::jsonb) FROM public.platform_switches AS s;
$$;

-- New businesses. A trigger, so every way of making one meets it; the owner's own
-- invitations from the console still go through, and so does the service role.
CREATE OR REPLACE FUNCTION public.tenants_signups_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NOT NULL
     AND NOT public.feature_is_on(CASE WHEN NEW.kind = 'trainer' THEN 'trainer_signups' ELSE 'gym_signups' END)
     AND public.platform_admin_status() <> 'ok' THEN
    RAISE EXCEPTION 'New sign-ups are paused for now. Please try again later.'
      USING ERRCODE = 'P0001', HINT = 'paused';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS tenants_signups_guard ON public.tenants;
CREATE TRIGGER tenants_signups_guard BEFORE INSERT ON public.tenants
  FOR EACH ROW EXECUTE FUNCTION public.tenants_signups_guard();

-- Every community_* function a person calls starts here.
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
  IF NOT public.feature_is_on('communities') THEN
    RAISE EXCEPTION 'Communities are paused for now. Please try again later.'
      USING ERRCODE = 'P0001', HINT = 'paused';
  END IF;
  RETURN v_user;
END;
$$;

-- Published, not suspended, paid for, not taken down, and the marketplace is on.
CREATE OR REPLACE FUNCTION public.marketplace_is_listed(p_tenant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.marketplace_profiles AS p
    WHERE p.tenant_id = p_tenant_id AND p.published
  )
  AND NOT EXISTS (SELECT 1 FROM public.platform_suspensions AS s WHERE s.tenant_id = p_tenant_id)
  AND NOT EXISTS (SELECT 1 FROM public.marketplace_blocks AS b WHERE b.tenant_id = p_tenant_id)
  AND public.feature_is_on('marketplace')
  AND public.is_tenant_entitled(p_tenant_id);
$$;

-- Tells a business why its own listing isn't showing: { hidden, reason, hidden_at }.
-- Null for anyone who isn't staff.
CREATE OR REPLACE FUNCTION public.marketplace_listing_notice()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object('hidden', b.tenant_id IS NOT NULL, 'reason', b.reason, 'hidden_at', b.hidden_at)
  FROM (SELECT public.get_user_tenant_id() AS id) AS t
  LEFT JOIN public.marketplace_blocks AS b ON b.tenant_id = t.id
  WHERE t.id IS NOT NULL;
$$;

CREATE OR REPLACE FUNCTION public.platform_list_switches()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.require_platform_admin();
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('key', s.key, 'enabled', s.enabled, 'updated_at', s.updated_at,
                                        'changed', s.updated_by IS NOT NULL) ORDER BY s.key)
    FROM public.platform_switches AS s
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_set_switch(p_key text, p_enabled boolean, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text;
  v_was boolean;
BEGIN
  PERFORM public.require_platform_admin();
  v_reason := public.platform_reason(p_reason);
  IF p_enabled IS NULL THEN
    RAISE EXCEPTION 'Choose on or off' USING ERRCODE = '22023';
  END IF;
  SELECT s.enabled INTO v_was FROM public.platform_switches AS s WHERE s.key = p_key FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown switch' USING ERRCODE = '22023';
  END IF;
  IF v_was IS DISTINCT FROM p_enabled THEN
    UPDATE public.platform_switches
    SET enabled = p_enabled, updated_at = now(), updated_by = (SELECT auth.uid())
    WHERE key = p_key;
    PERFORM public.platform_write_audit('set_switch', NULL, NULL,
      jsonb_build_object('key', p_key, 'enabled', p_enabled, 'reason', v_reason));
  END IF;
  RETURN jsonb_build_object('key', p_key, 'enabled', p_enabled);
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Community reports and communities
-- ---------------------------------------------------------------------------

-- What was reported: the community, and the post if the report is about one. This is the
-- only place the console shows a post. Never who reported it.
CREATE OR REPLACE FUNCTION public.platform_list_reports(
  p_status text DEFAULT 'open',
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_status text := COALESCE(p_status, 'open');
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  PERFORM public.require_platform_admin();
  IF v_status NOT IN ('open', 'closed') THEN
    RAISE EXCEPTION 'Unknown status' USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM public.community_reports AS r WHERE (r.resolved_at IS NULL) = (v_status = 'open')),
    'open', (SELECT count(*) FROM public.community_reports AS r WHERE r.resolved_at IS NULL),
    'rows', COALESCE((
      SELECT jsonb_agg(z.item ORDER BY z.ord)
      FROM (
        SELECT
          row_number() OVER (ORDER BY CASE WHEN v_status = 'open' THEN r.created_at END ASC, r.resolved_at DESC, r.id) AS ord,
          jsonb_build_object(
            'id', r.id,
            'created_at', r.created_at,
            'reason', r.reason,
            'note', r.note,
            'resolved_at', r.resolved_at,
            'resolution', r.resolution,
            'community', jsonb_build_object(
              'id', c.id, 'name', c.name, 'description', c.description, 'is_public', c.is_public,
              'owner_id', c.owner_id, 'owner_email', o.email::text,
              'members', (SELECT count(*) FROM public.community_members AS m WHERE m.community_id = c.id)),
            'post', CASE WHEN p.id IS NULL THEN NULL ELSE jsonb_build_object(
              'id', p.id, 'kind', p.kind, 'title', p.title, 'body', p.body, 'location', p.location,
              'created_at', p.created_at, 'author_id', p.author_id, 'author_email', a.email::text) END
          ) AS item
        FROM public.community_reports AS r
        JOIN public.communities AS c ON c.id = r.community_id
        LEFT JOIN public.community_posts AS p ON p.id = r.post_id
        LEFT JOIN auth.users AS o ON o.id = c.owner_id
        LEFT JOIN auth.users AS a ON a.id = p.author_id
        WHERE (r.resolved_at IS NULL) = (v_status = 'open')
        ORDER BY ord
        LIMIT v_limit OFFSET v_offset
      ) AS z
    ), '[]'::jsonb)
  );
END;
$$;

-- 'dismiss' closes the one report; 'remove_post' deletes the post and closes every open
-- report about it.
CREATE OR REPLACE FUNCTION public.platform_resolve_report(p_id uuid, p_action text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text;
  v_report record;
  v_closed integer := 1;
BEGIN
  PERFORM public.require_platform_admin();
  v_reason := public.platform_reason(p_reason);
  IF p_action IS NULL OR p_action NOT IN ('dismiss', 'remove_post') THEN
    RAISE EXCEPTION 'Unknown action' USING ERRCODE = '22023';
  END IF;

  SELECT r.id, r.post_id, r.resolved_at, r.reason AS report_reason, c.id AS community_id, c.name AS community_name
  INTO v_report
  FROM public.community_reports AS r
  JOIN public.communities AS c ON c.id = r.community_id
  WHERE r.id = p_id
  FOR UPDATE OF r;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Report not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_report.resolved_at IS NOT NULL THEN
    RAISE EXCEPTION 'This report is already closed' USING ERRCODE = '55000';
  END IF;

  IF p_action = 'remove_post' THEN
    IF v_report.post_id IS NULL THEN
      RAISE EXCEPTION 'This report is not about a post, or the post is already gone' USING ERRCODE = '55000';
    END IF;
    UPDATE public.community_reports SET resolved_at = now(), resolution = 'post_removed'
    WHERE post_id = v_report.post_id AND resolved_at IS NULL;
    GET DIAGNOSTICS v_closed = ROW_COUNT;
    DELETE FROM public.community_posts WHERE id = v_report.post_id;
  ELSE
    UPDATE public.community_reports SET resolved_at = now(), resolution = 'dismissed' WHERE id = p_id;
  END IF;

  PERFORM public.platform_write_audit(
    CASE WHEN p_action = 'remove_post' THEN 'remove_post' ELSE 'dismiss_report' END, NULL, NULL,
    jsonb_build_object('reason', v_reason, 'community_id', v_report.community_id, 'name', v_report.community_name,
                       'report_reason', v_report.report_reason, 'reports', v_closed));
  RETURN jsonb_build_object('id', p_id, 'closed', v_closed);
END;
$$;

-- Communities by name, with counts. No posts and no members' names.
CREATE OR REPLACE FUNCTION public.platform_list_communities(
  p_search text DEFAULT NULL,
  p_filter text DEFAULT 'all',
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_search text := NULLIF(lower(btrim(COALESCE(p_search, ''))), '');
  v_filter text := COALESCE(p_filter, 'all');
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  PERFORM public.require_platform_admin();
  IF length(v_search) > 100 THEN
    RAISE EXCEPTION 'Search text is too long' USING ERRCODE = '22023';
  END IF;
  IF v_filter NOT IN ('all', 'public', 'private', 'reported') THEN
    RAISE EXCEPTION 'Unknown filter' USING ERRCODE = '22023';
  END IF;

  RETURN (
    WITH f AS (
      SELECT c.id, c.name, c.city, c.country_code, c.is_public, c.created_at, c.owner_id, u.email::text AS owner_email,
             (SELECT count(*) FROM public.community_reports AS r WHERE r.community_id = c.id AND r.resolved_at IS NULL) AS open_reports
      FROM public.communities AS c
      LEFT JOIN auth.users AS u ON u.id = c.owner_id
      WHERE (v_search IS NULL OR strpos(lower(c.name), v_search) > 0 OR strpos(lower(COALESCE(u.email, '')), v_search) > 0)
        AND (v_filter NOT IN ('public', 'private') OR c.is_public = (v_filter = 'public'))
    ),
    g AS (SELECT * FROM f WHERE v_filter <> 'reported' OR f.open_reports > 0),
    page AS (SELECT * FROM g ORDER BY g.open_reports DESC, g.created_at DESC, g.id LIMIT v_limit OFFSET v_offset)
    SELECT jsonb_build_object(
      'total', (SELECT count(*) FROM g),
      'rows', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', p.id, 'name', p.name, 'city', p.city, 'country', p.country_code, 'is_public', p.is_public,
          'created_at', p.created_at, 'owner_id', p.owner_id, 'owner_email', p.owner_email, 'open_reports', p.open_reports,
          'members', (SELECT count(*) FROM public.community_members AS m WHERE m.community_id = p.id),
          'posts', (SELECT count(*) FROM public.community_posts AS cp WHERE cp.community_id = p.id),
          'last_post_at', (SELECT max(cp.created_at) FROM public.community_posts AS cp WHERE cp.community_id = p.id)
        ) ORDER BY p.open_reports DESC, p.created_at DESC, p.id)
        FROM page AS p
      ), '[]'::jsonb)
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_delete_community(p_id uuid, p_confirm_name text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text;
  v_c record;
  v_members integer;
BEGIN
  PERFORM public.require_platform_admin();
  v_reason := public.platform_reason(p_reason);
  SELECT c.id, c.name, c.owner_id INTO v_c FROM public.communities AS c WHERE c.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Community not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_confirm_name IS NULL OR btrim(p_confirm_name) <> btrim(v_c.name) THEN
    RAISE EXCEPTION 'The confirmation name does not match this community' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_members FROM public.community_members AS m WHERE m.community_id = p_id;

  DELETE FROM public.communities WHERE id = p_id;

  -- user_id: the owner, so it shows on that customer's page too.
  PERFORM public.platform_write_audit('delete_community', NULL, NULL,
    jsonb_build_object('reason', v_reason, 'community_id', p_id, 'name', v_c.name, 'members', v_members, 'user_id', v_c.owner_id));
  RETURN jsonb_build_object('id', p_id, 'deleted', true);
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Marketplace listings
-- ---------------------------------------------------------------------------

-- Every listing, as the public sees it, and whether it shows: 'live', 'hidden' (taken down
-- here), 'waiting' (published, but the plan ended or the business is suspended) or 'off'
-- (not published). The rating average is shown from the first rating here, not the third.
CREATE OR REPLACE FUNCTION public.platform_list_listings(
  p_search text DEFAULT NULL,
  p_filter text DEFAULT 'all',
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_search text := NULLIF(lower(btrim(COALESCE(p_search, ''))), '');
  v_filter text := COALESCE(p_filter, 'all');
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
BEGIN
  PERFORM public.require_platform_admin();
  IF length(v_search) > 100 THEN
    RAISE EXCEPTION 'Search text is too long' USING ERRCODE = '22023';
  END IF;
  IF v_filter NOT IN ('all', 'live', 'hidden', 'waiting', 'off') THEN
    RAISE EXCEPTION 'Unknown filter' USING ERRCODE = '22023';
  END IF;

  RETURN (
    WITH f AS (
      SELECT
        t.id, t.name, CASE WHEN t.kind = 'trainer' THEN 'trainer' ELSE 'gym' END AS kind,
        p.headline, p.bio, p.offer, p.city, p.country_code, p.price_from, p.currency, p.cover_path, p.logo_path, p.updated_at,
        b.reason AS hidden_reason, b.hidden_at,
        CASE
          WHEN b.tenant_id IS NOT NULL THEN 'hidden'
          WHEN NOT p.published THEN 'off'
          WHEN EXISTS (SELECT 1 FROM public.platform_suspensions AS s WHERE s.tenant_id = t.id)
            OR NOT public.is_tenant_entitled(t.id) THEN 'waiting'
          ELSE 'live'
        END AS state
      FROM public.marketplace_profiles AS p
      JOIN public.tenants AS t ON t.id = p.tenant_id
      LEFT JOIN public.marketplace_blocks AS b ON b.tenant_id = p.tenant_id
      WHERE v_search IS NULL OR strpos(lower(t.name), v_search) > 0 OR strpos(lower(COALESCE(p.city, '')), v_search) > 0
    ),
    g AS (SELECT * FROM f WHERE v_filter = 'all' OR f.state = v_filter),
    page AS (SELECT * FROM g ORDER BY g.updated_at DESC, g.id LIMIT v_limit OFFSET v_offset)
    SELECT jsonb_build_object(
      'total', (SELECT count(*) FROM g),
      'counts', (SELECT jsonb_build_object(
        'all', count(*), 'live', count(*) FILTER (WHERE f.state = 'live'), 'hidden', count(*) FILTER (WHERE f.state = 'hidden'),
        'waiting', count(*) FILTER (WHERE f.state = 'waiting'), 'off', count(*) FILTER (WHERE f.state = 'off')) FROM f),
      'rows', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'tenant_id', x.id, 'name', x.name, 'kind', x.kind, 'state', x.state,
          'headline', x.headline, 'bio', x.bio, 'offer', x.offer, 'city', x.city, 'country', x.country_code,
          'price_from', x.price_from, 'currency', x.currency, 'cover_path', x.cover_path, 'logo_path', x.logo_path,
          'hidden_reason', x.hidden_reason, 'hidden_at', x.hidden_at, 'updated_at', x.updated_at,
          'rating_avg', (SELECT round(avg(r.rating)::numeric, 1) FROM public.marketplace_ratings AS r WHERE r.tenant_id = x.id),
          'rating_count', (SELECT count(*) FROM public.marketplace_ratings AS r WHERE r.tenant_id = x.id),
          'waiting_requests', (SELECT count(*) FROM public.join_requests AS j WHERE j.tenant_id = x.id AND j.status = 'pending')
        ) ORDER BY x.updated_at DESC, x.id)
        FROM page AS x
      ), '[]'::jsonb)
    )
  );
END;
$$;

-- Takes a listing down. The business sees the reason (marketplace_listing_notice).
CREATE OR REPLACE FUNCTION public.platform_hide_listing(p_tenant_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text;
  v_name text;
BEGIN
  PERFORM public.require_platform_admin();
  v_reason := public.platform_reason(p_reason);
  SELECT t.name INTO v_name FROM public.tenants AS t WHERE t.id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tenant not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO public.marketplace_blocks (tenant_id, reason, hidden_by)
  VALUES (p_tenant_id, v_reason, (SELECT auth.uid()))
  ON CONFLICT (tenant_id) DO UPDATE SET reason = EXCLUDED.reason, hidden_by = EXCLUDED.hidden_by;
  PERFORM public.platform_write_audit('hide_listing', p_tenant_id, v_name, jsonb_build_object('reason', v_reason));
  RETURN jsonb_build_object('tenant_id', p_tenant_id, 'hidden', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.platform_show_listing(p_tenant_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text;
BEGIN
  PERFORM public.require_platform_admin();
  v_reason := public.platform_reason(p_reason);
  DELETE FROM public.marketplace_blocks WHERE tenant_id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This listing is not hidden' USING ERRCODE = '55000';
  END IF;
  PERFORM public.platform_write_audit('show_listing', p_tenant_id,
    (SELECT t.name FROM public.tenants AS t WHERE t.id = p_tenant_id), jsonb_build_object('reason', v_reason));
  RETURN jsonb_build_object('tenant_id', p_tenant_id, 'hidden', false);
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Announcements
-- ---------------------------------------------------------------------------

-- What the signed-in person should see now: staff by their kind of business, everyone else
-- as a customer. The platform's owners see none.
CREATE OR REPLACE FUNCTION public.my_announcements()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH me AS (
    SELECT CASE
      WHEN u.id IS NULL OR EXISTS (SELECT 1 FROM public.platform_admins AS pa WHERE pa.user_id = u.id) THEN NULL
      ELSE COALESCE((
        SELECT CASE WHEN t.kind = 'trainer' THEN 'trainers' ELSE 'gyms' END
        FROM public.memberships AS m JOIN public.tenants AS t ON t.id = m.tenant_id
        WHERE m.user_id = u.id ORDER BY m.created_at, m.id LIMIT 1
      ), 'customers')
    END AS audience
    FROM (SELECT (SELECT auth.uid()) AS id) AS u
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', z.id, 'tone', z.tone, 'message_en', z.message_en, 'message_ar', z.message_ar
  ) ORDER BY z.tone DESC, z.starts_at DESC), '[]'::jsonb)
  FROM (
    SELECT a.id, a.tone, a.message_en, a.message_ar, a.starts_at
    FROM public.platform_announcements AS a, me
    WHERE me.audience IS NOT NULL
      AND a.audience IN ('everyone', me.audience)
      AND a.starts_at <= now() AND (a.ends_at IS NULL OR a.ends_at > now())
    ORDER BY a.tone DESC, a.starts_at DESC
    LIMIT 3
  ) AS z;
$$;

CREATE OR REPLACE FUNCTION public.platform_list_announcements()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.require_platform_admin();
  RETURN COALESCE((
    SELECT jsonb_agg(to_jsonb(z) ORDER BY z.starts_at DESC, z.id)
    FROM (
      SELECT a.id, a.audience, a.tone, a.message_en, a.message_ar, a.starts_at, a.ends_at, a.created_at,
             CASE WHEN a.ends_at <= now() THEN 'ended' WHEN a.starts_at > now() THEN 'scheduled' ELSE 'live' END AS state
      FROM public.platform_announcements AS a
      ORDER BY a.starts_at DESC, a.id
      LIMIT 50
    ) AS z
  ), '[]'::jsonb);
END;
$$;

-- Adds one (no id) or changes one that has not ended.
CREATE OR REPLACE FUNCTION public.platform_save_announcement(
  p_id uuid,
  p_audience text,
  p_tone text,
  p_message_en text,
  p_message_ar text,
  p_starts_at timestamptz DEFAULT NULL,
  p_ends_at timestamptz DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_en text := btrim(COALESCE(p_message_en, ''));
  v_ar text := btrim(COALESCE(p_message_ar, ''));
  v_starts timestamptz := COALESCE(p_starts_at, (SELECT a.starts_at FROM public.platform_announcements AS a WHERE a.id = p_id), now());
  v_id uuid;
BEGIN
  PERFORM public.require_platform_admin();
  IF p_audience IS NULL OR p_audience NOT IN ('everyone', 'gyms', 'trainers', 'customers') THEN
    RAISE EXCEPTION 'Choose who sees it' USING ERRCODE = '22023';
  END IF;
  IF p_tone IS NULL OR p_tone NOT IN ('info', 'warning') THEN
    RAISE EXCEPTION 'Unknown tone' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_en) NOT BETWEEN 3 AND 300 OR char_length(v_ar) NOT BETWEEN 3 AND 300 THEN
    RAISE EXCEPTION 'Write the message in English and Arabic, 3 to 300 characters each' USING ERRCODE = '22023';
  END IF;
  IF p_ends_at IS NOT NULL AND (p_ends_at <= v_starts OR p_ends_at <= now()) THEN
    RAISE EXCEPTION 'It must end after it starts, and in the future' USING ERRCODE = '22023';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.platform_announcements (audience, tone, message_en, message_ar, starts_at, ends_at, created_by)
    VALUES (p_audience, p_tone, v_en, v_ar, v_starts, p_ends_at, (SELECT auth.uid()))
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.platform_announcements AS a
    SET audience = p_audience, tone = p_tone, message_en = v_en, message_ar = v_ar,
        starts_at = COALESCE(p_starts_at, a.starts_at), ends_at = p_ends_at
    WHERE a.id = p_id AND (a.ends_at IS NULL OR a.ends_at > now())
    RETURNING a.id INTO v_id;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'This announcement has ended or is gone' USING ERRCODE = '55000';
    END IF;
  END IF;

  PERFORM public.platform_write_audit('save_announcement', NULL, NULL,
    jsonb_build_object('announcement_id', v_id, 'audience', p_audience, 'message', v_en));
  RETURN v_id;
END;
$$;

-- Takes one down now. One that had not started yet is removed.
CREATE OR REPLACE FUNCTION public.platform_end_announcement(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_a record;
BEGIN
  PERFORM public.require_platform_admin();
  SELECT a.id, a.message_en, a.starts_at, a.ends_at INTO v_a FROM public.platform_announcements AS a WHERE a.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Announcement not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_a.ends_at <= now() THEN
    RAISE EXCEPTION 'This announcement has already ended' USING ERRCODE = '55000';
  END IF;
  IF v_a.starts_at > now() THEN
    DELETE FROM public.platform_announcements WHERE id = p_id;
  ELSE
    UPDATE public.platform_announcements SET ends_at = now() WHERE id = p_id;
  END IF;
  PERFORM public.platform_write_audit('end_announcement', NULL, NULL,
    jsonb_build_object('announcement_id', p_id, 'message', v_a.message_en));
  RETURN jsonb_build_object('id', p_id, 'ended', true);
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. A business's own details
-- ---------------------------------------------------------------------------

-- Whether the business has recorded money: its currency can't be changed after that,
-- because the amounts already saved would silently change meaning. Internal.
CREATE OR REPLACE FUNCTION public.tenant_has_money(p_tenant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.invoices AS i WHERE i.tenant_id = p_tenant_id)
      OR EXISTS (SELECT 1 FROM public.expenses AS e WHERE e.tenant_id = p_tenant_id)
      OR EXISTS (SELECT 1 FROM public.pos_sales AS s WHERE s.tenant_id = p_tenant_id);
$$;

CREATE OR REPLACE FUNCTION public.platform_business_settings(p_tenant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_result jsonb;
BEGIN
  PERFORM public.require_platform_admin();
  SELECT jsonb_build_object(
    'tenant_id', t.id,
    'name', t.name,
    'country', NULLIF(gs.metadata #>> '{general,country}', ''),
    'timezone', NULLIF(gs.metadata #>> '{general,timezone}', ''),
    'currency', gs.currency,
    'currency_locked', public.tenant_has_money(t.id),
    'two_step_required', COALESCE(gs.require_staff_mfa, false),
    'listing', (
      SELECT jsonb_build_object('published', p.published, 'hidden', b.tenant_id IS NOT NULL, 'hidden_reason', b.reason, 'hidden_at', b.hidden_at)
      FROM public.marketplace_profiles AS p
      LEFT JOIN public.marketplace_blocks AS b ON b.tenant_id = p.tenant_id
      WHERE p.tenant_id = t.id
    )
  ) INTO v_result
  FROM public.tenants AS t
  LEFT JOIN public.gym_settings AS gs ON gs.tenant_id = t.id
  WHERE t.id = p_tenant_id;
  IF v_result IS NULL THEN
    RAISE EXCEPTION 'Tenant not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_result;
END;
$$;

-- A null leaves that field as it is. Merges gym_settings.metadata, never replaces it.
CREATE OR REPLACE FUNCTION public.platform_update_business(
  p_tenant_id uuid,
  p_reason text,
  p_name text DEFAULT NULL,
  p_country text DEFAULT NULL,
  p_timezone text DEFAULT NULL,
  p_currency text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text;
  v_name text := btrim(p_name);
  v_country text := upper(btrim(p_country));
  v_timezone text := btrim(p_timezone);
  v_currency text := upper(btrim(p_currency));
  v_old record;
  v_general jsonb;
  v_changes jsonb := '{}'::jsonb;
BEGIN
  PERFORM public.require_platform_admin();
  v_reason := public.platform_reason(p_reason);

  SELECT t.name, gs.currency, COALESCE(gs.metadata, '{}'::jsonb) AS metadata, gs.tenant_id IS NOT NULL AS has_settings
  INTO v_old
  FROM public.tenants AS t LEFT JOIN public.gym_settings AS gs ON gs.tenant_id = t.id
  WHERE t.id = p_tenant_id
  FOR UPDATE OF t;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tenant not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_name IS NOT NULL AND char_length(v_name) NOT BETWEEN 2 AND 120 THEN
    RAISE EXCEPTION 'The name must be 2 to 120 characters' USING ERRCODE = '22023';
  END IF;
  IF v_country IS NOT NULL AND v_country !~ '^[A-Z]{2}$' THEN
    RAISE EXCEPTION 'Country must be a two-letter code' USING ERRCODE = '22023';
  END IF;
  IF v_timezone IS NOT NULL AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names AS z WHERE z.name = v_timezone) THEN
    RAISE EXCEPTION 'Unknown time zone' USING ERRCODE = '22023';
  END IF;
  IF v_currency IS NOT NULL AND v_currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'Currency must be a three-letter code' USING ERRCODE = '22023';
  END IF;

  v_general := COALESCE(v_old.metadata -> 'general', '{}'::jsonb);
  IF v_name IS DISTINCT FROM v_old.name AND v_name IS NOT NULL THEN
    v_changes := v_changes || jsonb_build_object('name', jsonb_build_array(v_old.name, v_name));
    UPDATE public.tenants SET name = v_name WHERE id = p_tenant_id;
    -- The name printed on invoices and shown to customers, when one was saved.
    IF v_general ? 'gym_name' THEN
      v_general := v_general || jsonb_build_object('gym_name', v_name);
    END IF;
  END IF;
  IF v_country IS NOT NULL AND v_country IS DISTINCT FROM (v_general ->> 'country') THEN
    v_changes := v_changes || jsonb_build_object('country', jsonb_build_array(v_general ->> 'country', v_country));
    v_general := v_general || jsonb_build_object('country', v_country);
  END IF;
  IF v_timezone IS NOT NULL AND v_timezone IS DISTINCT FROM (v_general ->> 'timezone') THEN
    v_changes := v_changes || jsonb_build_object('timezone', jsonb_build_array(v_general ->> 'timezone', v_timezone));
    v_general := v_general || jsonb_build_object('timezone', v_timezone);
  END IF;
  IF v_currency IS NOT NULL AND v_currency IS DISTINCT FROM v_old.currency THEN
    IF public.tenant_has_money(p_tenant_id) THEN
      RAISE EXCEPTION 'This business has already recorded money, so its currency cannot be changed' USING ERRCODE = '55000';
    END IF;
    v_changes := v_changes || jsonb_build_object('currency', jsonb_build_array(v_old.currency, v_currency));
  END IF;

  IF v_changes = '{}'::jsonb THEN
    RAISE EXCEPTION 'Nothing to change' USING ERRCODE = '22023';
  END IF;

  IF v_old.has_settings THEN
    UPDATE public.gym_settings AS gs
    SET metadata = COALESCE(gs.metadata, '{}'::jsonb) || jsonb_build_object('general', v_general),
        currency = COALESCE(v_currency, gs.currency)
    WHERE gs.tenant_id = p_tenant_id;
  ELSIF v_general <> '{}'::jsonb OR v_currency IS NOT NULL THEN
    INSERT INTO public.gym_settings (tenant_id, currency, vat_enabled, vat_rate, metadata)
    VALUES (p_tenant_id, COALESCE(v_currency, 'USD'), false, 0, jsonb_build_object('general', v_general));
  END IF;

  PERFORM public.platform_write_audit('update_business', p_tenant_id, COALESCE(v_name, v_old.name),
    jsonb_build_object('reason', v_reason, 'changes', v_changes));
  RETURN jsonb_build_object('tenant_id', p_tenant_id, 'changes', v_changes);
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. Accounts
-- ---------------------------------------------------------------------------

-- For someone whose confirmation email never arrived. It says the owner has checked the
-- address is theirs, so it needs a reason like everything else.
CREATE OR REPLACE FUNCTION public.platform_confirm_email(p_user_id uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text;
  v_email text;
  v_tenant uuid;
BEGIN
  PERFORM public.require_platform_admin();
  v_reason := public.platform_reason(p_reason);
  v_email := public.platform_assert_manageable_user(p_user_id);
  UPDATE auth.users SET email_confirmed_at = now() WHERE id = p_user_id AND email IS NOT NULL AND email_confirmed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This email is already confirmed' USING ERRCODE = '55000';
  END IF;
  v_tenant := public.platform_user_single_tenant(p_user_id);
  PERFORM public.platform_write_audit('confirm_email', v_tenant, (SELECT t.name FROM public.tenants AS t WHERE t.id = v_tenant),
    jsonb_build_object('reason', v_reason, 'user_id', p_user_id, 'email', v_email));
  RETURN jsonb_build_object('user_id', p_user_id, 'confirmed', true);
END;
$$;

-- The email itself goes out through Supabase Auth from the console; this checks the account
-- may be helped and keeps the record. Returns the address to send to.
CREATE OR REPLACE FUNCTION public.platform_record_sign_in_email(p_user_id uuid, p_kind text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email text;
  v_tenant uuid;
BEGIN
  PERFORM public.require_platform_admin();
  IF p_kind IS NULL OR p_kind NOT IN ('reset', 'confirmation') THEN
    RAISE EXCEPTION 'Unknown email' USING ERRCODE = '22023';
  END IF;
  v_email := public.platform_assert_manageable_user(p_user_id);
  IF v_email IS NULL THEN
    RAISE EXCEPTION 'This account has no email address' USING ERRCODE = '55000';
  END IF;
  IF p_kind = 'confirmation' AND EXISTS (SELECT 1 FROM auth.users AS u WHERE u.id = p_user_id AND u.email_confirmed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'This email is already confirmed' USING ERRCODE = '55000';
  END IF;
  v_tenant := public.platform_user_single_tenant(p_user_id);
  PERFORM public.platform_write_audit(
    CASE WHEN p_kind = 'reset' THEN 'send_reset_email' ELSE 'send_confirmation_email' END,
    v_tenant, (SELECT t.name FROM public.tenants AS t WHERE t.id = v_tenant),
    jsonb_build_object('user_id', p_user_id, 'email', v_email));
  RETURN v_email;
END;
$$;

-- Who has owner access. Adding and removing stays in SQL, on purpose: a stolen console
-- session must not be able to make another owner.
CREATE OR REPLACE FUNCTION public.platform_list_owners()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.require_platform_admin();
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'email', u.email::text, 'note', pa.note, 'added_at', pa.created_at, 'last_sign_in_at', u.last_sign_in_at,
      'authenticators', (SELECT count(*) FROM auth.mfa_factors AS f WHERE f.user_id = pa.user_id AND f.status = 'verified'),
      'is_you', pa.user_id = (SELECT auth.uid())
    ) ORDER BY pa.created_at, pa.user_id)
    FROM public.platform_admins AS pa JOIN auth.users AS u ON u.id = pa.user_id
  ), '[]'::jsonb);
END;
$$;

-- The two account pages also say whether the email address is confirmed; nothing else in
-- them changes.
CREATE OR REPLACE FUNCTION public.platform_customer_detail(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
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
        'expires_at', v_c.purchase_expires_at
      ) END,
      'free_access', CASE WHEN v_c.free_given_at IS NULL THEN NULL ELSE jsonb_build_object(
        'until', v_c.free_until,
        'active', v_c.free_active,
        'given_at', v_c.free_given_at
      ) END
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
$$;

CREATE OR REPLACE FUNCTION public.platform_tenant_detail(p_tenant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_f record;
BEGIN
  PERFORM public.require_platform_admin();

  SELECT * INTO v_f FROM public.platform_tenant_facts() AS facts WHERE facts.id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tenant not found' USING ERRCODE = 'P0002';
  END IF;

  RETURN jsonb_build_object(
    'tenant', jsonb_build_object('id', v_f.id, 'name', v_f.name, 'created_at', v_f.created_at, 'kind', v_f.kind),
    'access_state', v_f.access_state,
    'suspension', (
      SELECT jsonb_build_object('suspended_at', s.suspended_at, 'reason', s.reason)
      FROM public.platform_suspensions AS s WHERE s.tenant_id = p_tenant_id
    ),
    'subscription', CASE WHEN v_f.sub_id IS NULL THEN NULL ELSE jsonb_build_object(
      'status', v_f.status,
      'plan_tier', v_f.plan_tier,
      'payment_provider', v_f.payment_provider,
      'payment_reference', v_f.payment_reference,
      'amount', v_f.amount,
      'currency', v_f.currency,
      'trial_end', v_f.trial_end,
      'current_period_end', v_f.current_period_end,
      'app_plan', v_f.app_plan,
      'billing_period', v_f.billing_period,
      'is_test', v_f.is_test,
      'cancel_at', v_f.cancel_at,
      'grace_until', v_f.grace_until,
      'extra_locations', v_f.extra_locations,
      'ends_at', v_f.ends_at,
      'product_id', (
        SELECT ps.metadata ->> 'product_id'
        FROM public.platform_subscriptions AS ps
        WHERE ps.id = v_f.sub_id AND ps.payment_provider = 'apple'
      )
    ) END,
    'staff', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'user_id', u.id,
          'email', u.email::text,
          'role', m.role,
          'joined_at', m.created_at,
          'last_sign_in_at', u.last_sign_in_at,
          'email_confirmed', u.email_confirmed_at IS NOT NULL,
          'banned', (u.banned_until IS NOT NULL AND u.banned_until > now()),
          'is_platform_admin', EXISTS (SELECT 1 FROM public.platform_admins AS pa WHERE pa.user_id = u.id)
        )
        ORDER BY m.created_at ASC, m.id ASC
      )
      FROM public.memberships AS m
      JOIN auth.users AS u ON u.id = m.user_id
      WHERE m.tenant_id = p_tenant_id
    ), '[]'::jsonb),
    'usage', jsonb_build_object(
      'members', (SELECT count(*) FROM public.members AS m WHERE m.tenant_id = p_tenant_id),
      'active_members', (SELECT count(*) FROM public.members AS m WHERE m.tenant_id = p_tenant_id
        AND public.member_can_book_on(m, public.attendance_local_date(p_tenant_id, now()))),
      'trainers', (SELECT count(*) FROM public.trainers AS tr WHERE tr.tenant_id = p_tenant_id),
      'branches', (SELECT count(*) FROM public.branches AS br WHERE br.tenant_id = p_tenant_id),
      'classes', (SELECT count(*) FROM public.classes AS c WHERE c.tenant_id = p_tenant_id),
      'last_activity_at', (SELECT max(a.created_at) FROM public.activities AS a WHERE a.tenant_id = p_tenant_id)
    ),
    'audit', COALESCE((
      SELECT jsonb_agg(z ORDER BY z.created_at DESC, z.id DESC)
      FROM (
        SELECT l.id, l.created_at, l.actor_email, l.action, l.tenant_id, l.tenant_name, l.details
        FROM public.platform_audit_log AS l
        WHERE l.tenant_id = p_tenant_id
        ORDER BY l.created_at DESC, l.id DESC
        LIMIT 20
      ) AS z
    ), '[]'::jsonb)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 9. Who may call what
-- ---------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION
  public.platform_reason(text),
  public.feature_is_on(text),
  public.tenants_signups_guard(),
  public.community_me(),
  public.marketplace_is_listed(uuid),
  public.tenant_has_money(uuid)
FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION
  public.app_switches(),
  public.marketplace_listing_notice(),
  public.my_announcements(),
  public.platform_list_switches(),
  public.platform_set_switch(text, boolean, text),
  public.platform_list_reports(text, integer, integer),
  public.platform_resolve_report(uuid, text, text),
  public.platform_list_communities(text, text, integer, integer),
  public.platform_delete_community(uuid, text, text),
  public.platform_list_listings(text, text, integer, integer),
  public.platform_hide_listing(uuid, text),
  public.platform_show_listing(uuid, text),
  public.platform_list_announcements(),
  public.platform_save_announcement(uuid, text, text, text, text, timestamptz, timestamptz),
  public.platform_end_announcement(uuid),
  public.platform_business_settings(uuid),
  public.platform_update_business(uuid, text, text, text, text, text),
  public.platform_confirm_email(uuid, text),
  public.platform_record_sign_in_email(uuid, text),
  public.platform_list_owners(),
  public.platform_customer_detail(uuid),
  public.platform_tenant_detail(uuid)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.app_switches() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.marketplace_listing_notice(),
  public.my_announcements(),
  public.platform_list_switches(),
  public.platform_set_switch(text, boolean, text),
  public.platform_list_reports(text, integer, integer),
  public.platform_resolve_report(uuid, text, text),
  public.platform_list_communities(text, text, integer, integer),
  public.platform_delete_community(uuid, text, text),
  public.platform_list_listings(text, text, integer, integer),
  public.platform_hide_listing(uuid, text),
  public.platform_show_listing(uuid, text),
  public.platform_list_announcements(),
  public.platform_save_announcement(uuid, text, text, text, text, timestamptz, timestamptz),
  public.platform_end_announcement(uuid),
  public.platform_business_settings(uuid),
  public.platform_update_business(uuid, text, text, text, text, text),
  public.platform_confirm_email(uuid, text),
  public.platform_record_sign_in_email(uuid, text),
  public.platform_list_owners(),
  public.platform_customer_detail(uuid),
  public.platform_tenant_detail(uuid)
TO authenticated;

COMMIT;
