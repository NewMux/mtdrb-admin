-- ChatGPT and Claude for personal trainers (DEPLOYMENT.md, "AI connector: personal trainers").
--
-- An AI app's token is a whole Supabase session for its owner, marked by the JWT's
-- client_id claim (Supabase Auth's OAuth server puts it on every token it gives an app,
-- and on no other). Until now staff and trainers were refused by the connector and the
-- approval page only. This migration
--   1. closes a business's data to every such token, in the helpers that all staff access
--      goes through, whatever the connector does;
--   2. opens a narrow set of coach_ai_* functions to a personal trainer's AI app: first
--      names, sessions, programmes and package dates. Never contact details, photos,
--      waivers, private notes, money, or what a client logged for themselves. Injuries only
--      if the trainer turns them on;
--   3. lets an AI app write two things: a programme draft, which nobody can be put on until
--      the trainer opens and saves it, and a session the trainer says a client did.
--
-- It also makes tenant_timezone() fall back to Asia/Riyadh, as everything else does.

-- ---------------------------------------------------------------------------
-- 1. An AI app's token opens nothing of a business
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.from_ai_app()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT auth.jwt()) ->> 'client_id', '') <> '';
$$;
COMMENT ON FUNCTION public.from_ai_app() IS
  'Whether this request carries a token Supabase Auth gave an OAuth app (ChatGPT, Claude) rather than the person''s own sign-in.';
REVOKE ALL ON FUNCTION public.from_ai_app() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.from_ai_app() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_user_tenant_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT m.tenant_id
  FROM public.memberships AS m
  WHERE m.user_id = (SELECT auth.uid()) AND NOT public.from_ai_app()
  ORDER BY m.created_at ASC, m.id ASC
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION public.has_tenant_role(p_tenant_id uuid, p_required_role text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_required_rank integer;
  v_role_rank integer;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR p_tenant_id IS NULL OR public.from_ai_app() THEN
    RETURN false;
  END IF;

  v_required_rank := CASE p_required_role
    WHEN 'trainer' THEN 1
    WHEN 'employee' THEN 2
    WHEN 'admin' THEN 3
    ELSE 99
  END;

  SELECT max(
    CASE m.role
      WHEN 'trainer' THEN 1
      WHEN 'employee' THEN 2
      WHEN 'admin' THEN 3
      ELSE 0
    END
  )
  INTO v_role_rank
  FROM public.memberships AS m
  WHERE m.user_id = (SELECT auth.uid())
    AND m.tenant_id = p_tenant_id;

  IF COALESCE(v_role_rank, 0) < v_required_rank THEN
    RETURN false;
  END IF;
  RETURN p_required_role <> 'admin' OR public.tenant_mfa_ok(p_tenant_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.has_permission(p_tenant_id uuid, p_permission text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_role_id uuid;
  v_ok boolean;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR p_tenant_id IS NULL OR p_permission IS NULL OR public.from_ai_app() THEN
    RETURN false;
  END IF;
  SELECT m.custom_role_id INTO v_role_id
  FROM public.memberships AS m
  WHERE m.user_id = (SELECT auth.uid()) AND m.tenant_id = p_tenant_id
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF v_role_id IS NULL THEN
    RETURN true;
  END IF;
  SELECT p_permission = ANY (r.permissions) INTO v_ok
  FROM public.tenant_roles AS r
  WHERE r.id = v_role_id AND r.tenant_id = p_tenant_id;
  RETURN COALESCE(v_ok, false);
END;
$function$;

CREATE OR REPLACE FUNCTION public.platform_admin_status()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_claims jsonb := (SELECT auth.jwt());
  v_session text;
BEGIN
  IF v_uid IS NULL THEN
    RETURN 'not_admin';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.platform_admins AS pa WHERE pa.user_id = v_uid) THEN
    RETURN 'not_admin';
  END IF;

  IF COALESCE(v_claims ->> 'aal', '') <> 'aal2' OR public.from_ai_app() THEN
    RETURN 'mfa_required';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM auth.mfa_factors AS f
    WHERE f.user_id = v_uid AND f.status = 'verified'
  ) THEN
    RETURN 'mfa_required';
  END IF;

  v_session := v_claims ->> 'session_id';
  IF v_session IS NULL
     OR v_session !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN 'mfa_required';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM auth.sessions AS s
    WHERE s.id = v_session::uuid AND s.user_id = v_uid AND s.aal = 'aal2'
  ) THEN
    RETURN 'mfa_required';
  END IF;

  RETURN 'ok';
END;
$function$;

-- Says who someone is and opens nothing, so it still answers an AI app: a connector that
-- has not been updated yet goes on refusing staff.
CREATE OR REPLACE FUNCTION public.my_staff_access()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_tenant uuid;
  v_m public.memberships;
  v_role public.tenant_roles;
BEGIN
  SELECT * INTO v_m FROM public.memberships AS m
  WHERE m.user_id = (SELECT auth.uid()) ORDER BY m.created_at, m.id LIMIT 1;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  v_tenant := v_m.tenant_id;
  IF v_m.custom_role_id IS NOT NULL THEN
    SELECT * INTO v_role FROM public.tenant_roles AS r WHERE r.id = v_m.custom_role_id;
  END IF;
  RETURN jsonb_build_object(
    'role', v_m.role,
    'custom_role_id', v_m.custom_role_id,
    'custom_role_name', v_role.name,
    'permissions', CASE WHEN v_m.custom_role_id IS NULL THEN NULL ELSE to_jsonb(COALESCE(v_role.permissions, '{}'::text[])) END,
    'mfa_required', NOT public.tenant_mfa_ok(v_tenant)
  );
END;
$function$;

-- The tables whose policies read memberships themselves.
DROP POLICY IF EXISTS notifications_not_for_ai_apps ON public.notifications;
CREATE POLICY notifications_not_for_ai_apps ON public.notifications AS RESTRICTIVE
  FOR ALL TO authenticated
  USING (NOT (SELECT public.from_ai_app())) WITH CHECK (NOT (SELECT public.from_ai_app()));
DROP POLICY IF EXISTS platform_subscriptions_not_for_ai_apps ON public.platform_subscriptions;
CREATE POLICY platform_subscriptions_not_for_ai_apps ON public.platform_subscriptions AS RESTRICTIVE
  FOR SELECT TO authenticated
  USING (NOT (SELECT public.from_ai_app()));

-- Nor can an AI app open a business, or change who works in one.
CREATE OR REPLACE FUNCTION public.memberships_not_by_ai_app()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF public.from_ai_app() THEN
    RAISE EXCEPTION 'An AI app can''t do that. Use MTDRB Go or mtdrb.net' USING ERRCODE = '42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
REVOKE ALL ON FUNCTION public.memberships_not_by_ai_app() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS memberships_not_by_ai_app ON public.memberships;
CREATE TRIGGER memberships_not_by_ai_app
  BEFORE INSERT OR UPDATE OR DELETE ON public.memberships
  FOR EACH ROW EXECUTE FUNCTION public.memberships_not_by_ai_app();

CREATE OR REPLACE FUNCTION public.tenant_timezone(p_tenant uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.fitness_time_zone((
    SELECT g.metadata -> 'general' ->> 'timezone' FROM public.gym_settings AS g WHERE g.tenant_id = p_tenant LIMIT 1));
$$;

-- ---------------------------------------------------------------------------
-- 2. Programme drafts
-- ---------------------------------------------------------------------------
ALTER TABLE public.programmes
  ADD COLUMN IF NOT EXISTS draft boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS draft_for uuid REFERENCES public.members(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS programmes_draft_for ON public.programmes (draft_for) WHERE draft_for IS NOT NULL;
COMMENT ON COLUMN public.programmes.draft IS
  'Written by the trainer''s AI app and not checked yet: nobody can be put on it until the trainer saves it (programme_save).';
COMMENT ON COLUMN public.programmes.draft_for IS 'The client an AI app''s draft was written for.';

-- programme_save() without the check of who is asking; the callers do that.
CREATE OR REPLACE FUNCTION public.programme_write(
  p_tenant uuid, p_id uuid, p_name text, p_description text, p_blocks jsonb, p_draft boolean, p_draft_for uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name text := btrim(COALESCE(p_name, ''));
  v_blocks jsonb;
  v_id uuid;
BEGIN
  IF NOT public.is_tenant_entitled(p_tenant) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_name) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Name the programme (up to 80 characters)' USING ERRCODE = '22023';
  END IF;
  IF char_length(btrim(COALESCE(p_description, ''))) > 500 THEN
    RAISE EXCEPTION 'Keep the description under 500 characters' USING ERRCODE = '22023';
  END IF;
  v_blocks := public.programme_clean(p_blocks);
  PERFORM public.fitness_rate_limit(p_tenant::text);
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM public.programmes AS p WHERE p.tenant_id = p_tenant AND p.archived_at IS NULL) >= 300 THEN
      RAISE EXCEPTION 'A business holds up to 300 programmes. Archive some first' USING ERRCODE = '54000';
    END IF;
    INSERT INTO public.programmes (tenant_id, name, description, blocks, created_by, draft, draft_for)
    VALUES (p_tenant, v_name, btrim(COALESCE(p_description, '')), v_blocks, (SELECT auth.uid()), p_draft,
            CASE WHEN p_draft THEN p_draft_for END)
    RETURNING id INTO v_id;
  ELSE
    -- An AI app changes its own drafts; anything the trainer has saved is theirs.
    UPDATE public.programmes AS p
    SET name = v_name, description = btrim(COALESCE(p_description, '')), blocks = v_blocks,
        archived_at = NULL, updated_at = now(), draft = p_draft,
        draft_for = CASE WHEN p_draft THEN COALESCE(p_draft_for, p.draft_for) END
    WHERE p.id = p_id AND p.tenant_id = p_tenant AND (NOT p_draft OR (p.draft AND p.archived_at IS NULL))
    RETURNING p.id INTO v_id;
    IF v_id IS NULL THEN
      RAISE EXCEPTION '%', CASE WHEN p_draft THEN 'Draft not found: a programme the trainer has saved can only be changed in MTDRB Go'
                                ELSE 'Programme not found' END USING ERRCODE = 'P0002';
    END IF;
  END IF;
  RETURN v_id;
END;
$$;
REVOKE ALL ON FUNCTION public.programme_write(uuid, uuid, text, text, jsonb, boolean, uuid) FROM PUBLIC, anon, authenticated;

-- Creates (p_id NULL) or replaces a programme. People already on it follow the new version
-- from their next session. Saving a draft is how the trainer approves it.
CREATE OR REPLACE FUNCTION public.programme_save(p_id uuid, p_name text, p_description text, p_blocks jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
BEGIN
  RETURN public.programme_write(v_tenant, p_id, p_name, p_description, p_blocks, false, NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.programme_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'description', p.description, 'updated_at', p.updated_at,
      'draft', p.draft,
      'draft_for', (SELECT btrim(m.first_name || ' ' || m.last_name) FROM public.members AS m WHERE m.id = p.draft_for),
      'weeks', (SELECT COALESCE(sum((b ->> 'weeks')::integer), 0) FROM jsonb_array_elements(p.blocks) AS b),
      'days', (SELECT COALESCE(sum(jsonb_array_length(b -> 'days')), 0) FROM jsonb_array_elements(p.blocks) AS b),
      'members', (SELECT count(*) FROM public.programme_assignments AS a WHERE a.programme_id = p.id AND a.ended_at IS NULL)
    ) ORDER BY p.draft DESC, p.updated_at DESC, p.name)
    FROM public.programmes AS p WHERE p.tenant_id = v_tenant AND p.archived_at IS NULL
  ), '[]'::jsonb);
END;
$function$;

CREATE OR REPLACE FUNCTION public.programme_get(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
  v_p public.programmes;
BEGIN
  SELECT * INTO v_p FROM public.programmes AS p WHERE p.id = p_id AND p.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Programme not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'id', v_p.id, 'name', v_p.name, 'description', v_p.description, 'blocks', v_p.blocks,
    'archived', v_p.archived_at IS NOT NULL, 'updated_at', v_p.updated_at,
    'draft', v_p.draft,
    'draft_for', (SELECT jsonb_build_object('member_id', m.id, 'name', btrim(m.first_name || ' ' || m.last_name))
                  FROM public.members AS m WHERE m.id = v_p.draft_for),
    'members', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'member_id', m.id, 'name', btrim(m.first_name || ' ' || m.last_name), 'starts_on', a.starts_on,
        'done', (SELECT count(*) FROM public.programme_completions AS c WHERE c.assignment_id = a.id)
      ) ORDER BY m.first_name, m.last_name, m.id)
      FROM public.programme_assignments AS a JOIN public.members AS m ON m.id = a.member_id
      WHERE a.programme_id = v_p.id AND a.ended_at IS NULL
    ), '[]'::jsonb)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.programme_assign(p_programme_id uuid, p_member_id uuid, p_starts_on date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
  v_p public.programmes;
  v_id uuid;
BEGIN
  IF NOT public.is_tenant_entitled(v_member.tenant_id) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_p FROM public.programmes AS p
  WHERE p.id = p_programme_id AND p.tenant_id = v_member.tenant_id AND p.archived_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Programme not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_p.draft THEN
    RAISE EXCEPTION 'Open this draft and save it first: your AI app wrote it' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.programme_sequence(v_p.blocks)) THEN
    RAISE EXCEPTION 'Add a training day to this programme first' USING ERRCODE = '55000';
  END IF;
  IF p_starts_on IS NULL OR p_starts_on < current_date - 366 OR p_starts_on > current_date + 366 THEN
    RAISE EXCEPTION 'Pick a start date within a year of today' USING ERRCODE = '22023';
  END IF;
  -- Two phones assigning at once: the second waits, then replaces the first.
  PERFORM 1 FROM public.members AS m WHERE m.id = v_member.id FOR UPDATE;
  UPDATE public.programme_assignments AS a SET ended_at = now() WHERE a.member_id = v_member.id AND a.ended_at IS NULL;
  INSERT INTO public.programme_assignments (tenant_id, programme_id, member_id, starts_on, assigned_by)
  VALUES (v_member.tenant_id, v_p.id, v_member.id, p_starts_on, (SELECT auth.uid()))
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3. The shared parts of staff functions an AI app also needs
-- ---------------------------------------------------------------------------
-- member_workout_save() without the check of who is asking.
CREATE OR REPLACE FUNCTION public.coached_workout_write(p_member public.members, p_id uuid, p_day date, p_title text, p_sets jsonb, p_notes text, p_duration_min integer, p_calories_burned integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF NOT public.is_tenant_entitled(p_member.tenant_id) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  PERFORM public.fitness_check_day(p_day);
  PERFORM public.fitness_check_workout(p_title, p_notes, p_duration_min, p_calories_burned);
  PERFORM public.fitness_rate_limit(p_member.tenant_id::text);

  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM public.fitness_workouts AS w WHERE w.member_id = p_member.id AND w.performed_on = p_day) >= 20 THEN
      RAISE EXCEPTION 'A day holds up to 20 workouts' USING ERRCODE = '54000';
    END IF;
    INSERT INTO public.fitness_workouts (tenant_id, member_id, logged_by, performed_on, title, notes, duration_min, calories_burned)
    VALUES (p_member.tenant_id, p_member.id, (SELECT auth.uid()), p_day, btrim(COALESCE(p_title, '')),
            btrim(COALESCE(p_notes, '')), p_duration_min, p_calories_burned)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.fitness_workouts AS w
    SET performed_on = p_day, title = btrim(COALESCE(p_title, '')), notes = btrim(COALESCE(p_notes, '')),
        duration_min = p_duration_min, calories_burned = p_calories_burned, updated_at = now()
    WHERE w.id = p_id AND w.member_id = p_member.id AND w.tenant_id = p_member.tenant_id
    RETURNING w.id INTO v_id;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'Workout not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  PERFORM public.fitness_write_sets(v_id, p_sets);
  RETURN v_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.coached_workout_write(public.members, uuid, date, text, jsonb, text, integer, integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.member_workout_save(
  p_member_id uuid, p_id uuid, p_day date, p_title text, p_sets jsonb,
  p_notes text DEFAULT NULL, p_duration_min integer DEFAULT NULL, p_calories_burned integer DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
BEGIN
  RETURN public.coached_workout_write(v_member, p_id, p_day, p_title, p_sets, p_notes, p_duration_min, p_calories_burned);
END;
$$;

-- business_insights() for a business, without the check of who is asking.
CREATE OR REPLACE FUNCTION public.business_insights_of(p_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '8s'
AS $function$
DECLARE
  v_tenant uuid := p_tenant;
  v_tz text := public.tenant_timezone(v_tenant);
  v_today date := (now() AT TIME ZONE v_tz)::date;
BEGIN
  RETURN (
    WITH mem AS (
      SELECT m.id, btrim(m.first_name || ' ' || m.last_name) AS name, m.expiry_date, m.plan_id, m.metadata
      FROM public.members AS m WHERE m.tenant_id = v_tenant AND public.member_can_book_on(m, v_today)
    ),
    bookings AS (
      SELECT b.member_id, b.status, (c.start_time AT TIME ZONE v_tz) AS at
      FROM public.class_bookings AS b JOIN public.classes AS c ON c.id = b.class_id
      WHERE b.tenant_id = v_tenant AND c.status <> 'cancelled' AND c.start_time <= now() AND c.start_time > now() - interval '400 days'
    ),
    visits AS (
      SELECT DISTINCT v.member_id, v.day FROM (
        SELECT member_id, at::date AS day FROM bookings WHERE status IN ('checked_in', 'completed')
        UNION ALL
        SELECT e.member_id, (e.occurred_at AT TIME ZONE v_tz)::date
        FROM public.attendance_events AS e
        WHERE e.tenant_id = v_tenant AND e.direction = 'check_in' AND e.status = 'accepted' AND e.member_id IS NOT NULL
          AND e.occurred_at > now() - interval '400 days'
      ) AS v
    ),
    per AS (
      SELECT mem.*, (SELECT max(v.day) FROM visits AS v WHERE v.member_id = mem.id) AS last_day,
        (SELECT count(*) FROM visits AS v WHERE v.member_id = mem.id AND v.day > v_today - 28) AS recent,
        (SELECT count(*) FROM visits AS v WHERE v.member_id = mem.id AND v.day <= v_today - 28 AND v.day > v_today - 56) AS before,
        CASE WHEN p.metadata ->> 'sessions_included' ~ '^[0-9]{1,4}$' THEN GREATEST((p.metadata ->> 'sessions_included')::integer - (
          SELECT count(*) FROM bookings AS b WHERE b.member_id = mem.id AND b.status IN ('checked_in', 'completed')
            AND mem.metadata ->> 'plan_start' ~ '^\d{4}-\d{2}-\d{2}$' AND b.at::date >= (mem.metadata ->> 'plan_start')::date)::integer, 0) END AS sessions_left
      FROM mem LEFT JOIN public.plans AS p ON p.id = mem.plan_id
    ),
    monthly AS (SELECT DISTINCT member_id, date_trunc('month', day)::date AS month FROM visits)
    SELECT jsonb_build_object(
      'quiet', COALESCE((SELECT jsonb_agg(jsonb_build_object('member_id', id, 'name', name, 'days', v_today - last_day) ORDER BY last_day)
                         FROM per WHERE last_day < v_today - 20), '[]'::jsonb),
      'falling', COALESCE((SELECT jsonb_agg(jsonb_build_object('member_id', id, 'name', name, 'recent', recent, 'before', before) ORDER BY before - recent DESC, name)
                           FROM per WHERE before >= 3 AND recent * 3 <= before * 2 AND last_day >= v_today - 20), '[]'::jsonb),
      'ending', COALESCE((SELECT jsonb_agg(jsonb_build_object('member_id', id, 'name', name, 'ends_on', expiry_date, 'sessions_left', sessions_left)
                                           ORDER BY expiry_date NULLS LAST, name)
                          FROM per WHERE (expiry_date IS NULL OR expiry_date >= v_today) AND (expiry_date <= v_today + 14 OR sessions_left <= 2)), '[]'::jsonb),
      'last_30_days', (SELECT jsonb_build_object(
          'attended', count(*) FILTER (WHERE status IN ('checked_in', 'completed')),
          'no_shows', count(*) FILTER (WHERE status = 'no_show'),
          'cancelled', count(*) FILTER (WHERE status = 'cancelled'),
          'unmarked', count(*) FILTER (WHERE status = 'booked'))
        FROM bookings WHERE at::date > v_today - 30),
      -- Monday is 1; the last 90 days
      'busiest', COALESCE((SELECT jsonb_agg(jsonb_build_object('weekday', x.d, 'hour', x.h, 'bookings', x.n) ORDER BY x.n DESC, x.d, x.h)
        FROM (SELECT extract(isodow FROM at)::integer AS d, extract(hour FROM at)::integer AS h, count(*) AS n
              FROM bookings WHERE status <> 'cancelled' AND at::date > v_today - 90 GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2 LIMIT 12) AS x), '[]'::jsonb),
      -- of the people who came in a month, how many came again in the next
      'returning', (SELECT jsonb_agg(jsonb_build_object('month', to_char(g.month, 'YYYY-MM'),
          'came', (SELECT count(*) FROM monthly AS a WHERE a.month = g.month),
          'came_back', (SELECT count(*) FROM monthly AS a JOIN monthly AS b ON b.member_id = a.member_id AND b.month = (g.month + interval '1 month')::date
                        WHERE a.month = g.month)) ORDER BY g.month)
        FROM (SELECT (date_trunc('month', v_today::timestamp) - make_interval(months => n))::date AS month FROM generate_series(1, 6) AS n) AS g)
    ));
END;
$function$;
REVOKE ALL ON FUNCTION public.business_insights_of(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.business_insights()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '8s'
AS $$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
BEGIN
  RETURN public.business_insights_of(v_tenant);
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Which AI apps a trainer let in, and what they may see
-- ---------------------------------------------------------------------------
-- Allowing an app on the approval page is recorded here by the trainer's own signed-in
-- session (with their code, when the business asks for one). An app somebody allowed for
-- their own food log, before they became a trainer, gets nothing of the business.
CREATE TABLE IF NOT EXISTS public.trainer_ai_apps (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id text NOT NULL CHECK (char_length(client_id) BETWEEN 1 AND 100),
  allowed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, client_id)
);
ALTER TABLE public.trainer_ai_apps ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.trainer_ai_apps FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.trainer_ai_apps IS
  'AI apps (OAuth client ids) a personal trainer allowed to help with their clients. Written by trainer_ai_allow() and trainer_ai_remove() only.';

ALTER TABLE public.gym_settings ADD COLUMN IF NOT EXISTS ai_share_injuries boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.gym_settings.ai_share_injuries IS
  'Whether a personal trainer''s AI apps may see clients'' injuries (area, severity, what to avoid). Off until the trainer turns it on.';

-- What kind of login this is, for the approval page and the connector. It opens nothing.
CREATE OR REPLACE FUNCTION public.my_ai_account()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_tenant public.tenants;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.platform_admins AS a WHERE a.user_id = v_user) THEN
    RETURN jsonb_build_object('kind', 'owner');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.memberships AS m WHERE m.user_id = v_user) THEN
    RETURN jsonb_build_object('kind', 'customer');
  END IF;
  -- A personal trainer: the admin of their own business, and of nothing else.
  SELECT t.* INTO v_tenant
  FROM public.memberships AS m JOIN public.tenants AS t ON t.id = m.tenant_id
  WHERE m.user_id = v_user AND m.role = 'admin' AND m.custom_role_id IS NULL AND t.kind = 'trainer'
    AND NOT EXISTS (SELECT 1 FROM public.memberships AS o WHERE o.user_id = v_user AND o.id <> m.id);
  IF NOT FOUND THEN
    RETURN jsonb_build_object('kind', 'staff');
  END IF;
  RETURN jsonb_build_object(
    'kind', 'trainer',
    'tenant_id', v_tenant.id,
    'business', v_tenant.name,
    'active', public.is_tenant_entitled(v_tenant.id),
    'allowed', EXISTS (SELECT 1 FROM public.trainer_ai_apps AS a
                       WHERE a.user_id = v_user AND a.client_id = (SELECT auth.jwt()) ->> 'client_id'));
END;
$$;

-- The trainer's own business, for the functions they call themselves (not an AI app).
CREATE OR REPLACE FUNCTION public.trainer_ai_tenant()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account jsonb := public.my_ai_account();
  v_tenant uuid := (v_account ->> 'tenant_id')::uuid;
BEGIN
  IF public.from_ai_app() OR v_account ->> 'kind' <> 'trainer' OR NOT public.has_tenant_role(v_tenant, 'admin') THEN
    RAISE EXCEPTION 'AI apps for clients are for personal trainers' USING ERRCODE = '42501';
  END IF;
  RETURN v_tenant;
END;
$$;

CREATE OR REPLACE FUNCTION public.trainer_ai_allow(p_client_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.trainer_ai_tenant();
  v_client text := btrim(COALESCE(p_client_id, ''));
BEGIN
  IF NOT public.is_tenant_entitled(v_tenant) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_client) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Unknown app' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM public.trainer_ai_apps AS a WHERE a.user_id = (SELECT auth.uid()) AND a.client_id <> v_client) >= 50 THEN
    RAISE EXCEPTION 'Too many AI apps. Disconnect some first' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.trainer_ai_apps AS a (user_id, client_id) VALUES ((SELECT auth.uid()), v_client)
  ON CONFLICT (user_id, client_id) DO UPDATE SET allowed_at = now();
END;
$$;

-- Anyone may take an app of theirs off, also after the business has ended.
CREATE OR REPLACE FUNCTION public.trainer_ai_remove(p_client_id text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.trainer_ai_apps AS a WHERE a.user_id = (SELECT auth.uid()) AND a.client_id = btrim(COALESCE(p_client_id, ''));
END;
$$;

CREATE OR REPLACE FUNCTION public.trainer_ai_settings()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.trainer_ai_tenant();
BEGIN
  RETURN jsonb_build_object(
    'injuries', COALESCE((SELECT g.ai_share_injuries FROM public.gym_settings AS g WHERE g.tenant_id = v_tenant LIMIT 1), false),
    -- The apps allowed to help with clients. One connected before that asks to be connected again.
    'apps', COALESCE((SELECT jsonb_agg(a.client_id ORDER BY a.client_id) FROM public.trainer_ai_apps AS a
                      WHERE a.user_id = (SELECT auth.uid())), '[]'::jsonb));
END;
$$;

CREATE OR REPLACE FUNCTION public.trainer_ai_settings_save(p_injuries boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.trainer_ai_tenant();
BEGIN
  IF p_injuries IS NULL THEN
    RAISE EXCEPTION 'Choose on or off' USING ERRCODE = '22023';
  END IF;
  UPDATE public.gym_settings AS g SET ai_share_injuries = p_injuries WHERE g.tenant_id = v_tenant;
  IF NOT FOUND THEN
    INSERT INTO public.gym_settings (tenant_id, ai_share_injuries) VALUES (v_tenant, p_injuries);
  END IF;
  RETURN public.trainer_ai_settings();
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. What a trainer's AI app can read
-- ---------------------------------------------------------------------------
-- Every coach_ai_* function starts here: an AI app's token, of a personal trainer with an
-- active plan, who allowed this very app, while the owner's switch is on.
CREATE OR REPLACE FUNCTION public.coach_ai_tenant()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_account jsonb := public.my_ai_account();
BEGIN
  IF NOT public.from_ai_app() OR v_account ->> 'kind' <> 'trainer' THEN
    RAISE EXCEPTION 'These tools are for a personal trainer''s own AI app' USING ERRCODE = '42501';
  END IF;
  IF (SELECT s.enabled FROM public.platform_switches AS s WHERE s.key = 'ai_connector') IS FALSE THEN
    RAISE EXCEPTION 'AI apps are paused for now. Please try again later.' USING ERRCODE = 'P0001', HINT = 'paused';
  END IF;
  IF NOT (v_account ->> 'active')::boolean THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501', HINT = 'locked';
  END IF;
  IF NOT (v_account ->> 'allowed')::boolean THEN
    RAISE EXCEPTION 'Disconnect this AI app and connect it again to use it with your clients' USING ERRCODE = '42501', HINT = 'reconnect';
  END IF;
  RETURN (v_account ->> 'tenant_id')::uuid;
END;
$$;

CREATE OR REPLACE FUNCTION public.coach_ai_member(p_client_id uuid)
RETURNS public.members
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.coach_ai_tenant();
  v_member public.members;
BEGIN
  SELECT * INTO v_member FROM public.members AS m WHERE m.id = p_client_id AND m.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Client not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_member;
END;
$$;

-- One client in a line: a first name, never a surname or contact details.
CREATE OR REPLACE FUNCTION public.coach_ai_client_line(p_member public.members, p_tz text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH b AS (
    SELECT k.status, c.start_time, (c.start_time AT TIME ZONE p_tz) AS at
    FROM public.class_bookings AS k JOIN public.classes AS c ON c.id = k.class_id
    WHERE k.member_id = p_member.id AND c.status <> 'cancelled' AND k.status <> 'cancelled'
  )
  SELECT jsonb_build_object(
    'client_id', p_member.id,
    'first_name', split_part(btrim(p_member.first_name), ' ', 1),
    'status', p_member.status,
    'away', CASE WHEN p_member.freeze_until >= (now() AT TIME ZONE p_tz)::date
                 THEN jsonb_build_object('from', p_member.freeze_from, 'until', p_member.freeze_until) END,
    'package', (SELECT jsonb_build_object(
        'name', p.name, 'ends_on', p_member.expiry_date,
        'sessions_left', CASE WHEN p.metadata ->> 'sessions_included' ~ '^[0-9]{1,4}$' THEN GREATEST(
          (p.metadata ->> 'sessions_included')::integer - (
            SELECT count(*) FROM b WHERE b.status IN ('checked_in', 'completed')
              AND p_member.metadata ->> 'plan_start' ~ '^\d{4}-\d{2}-\d{2}$'
              AND b.at::date >= (p_member.metadata ->> 'plan_start')::date)::integer, 0) END)
      FROM public.plans AS p WHERE p.id = p_member.plan_id),
    'last_session', (SELECT to_char(max(b.at), 'YYYY-MM-DD') FROM b WHERE b.status IN ('checked_in', 'completed') AND b.start_time <= now()),
    'next_session', (SELECT to_char(min(b.at), 'YYYY-MM-DD HH24:MI') FROM b WHERE b.status IN ('booked', 'checked_in') AND b.start_time > now()),
    'programme', (SELECT g.name FROM public.programme_assignments AS a JOIN public.programmes AS g ON g.id = a.programme_id
                  WHERE a.member_id = p_member.id AND a.ended_at IS NULL)
  );
$$;

-- p_query looks in the whole name, so "Sara Ali" finds the right Sara; only first names
-- come back.
CREATE OR REPLACE FUNCTION public.coach_ai_clients(p_query text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.coach_ai_tenant();
  v_tz text := public.tenant_timezone(v_tenant);
  v_query text := lower(btrim(COALESCE(p_query, '')));
BEGIN
  IF char_length(v_query) > 80 THEN
    RAISE EXCEPTION 'That name is too long' USING ERRCODE = '22023';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(public.coach_ai_client_line(m, v_tz) ORDER BY m.first_name, m.last_name, m.id)
    FROM (SELECT x.* FROM public.members AS x
          WHERE x.tenant_id = v_tenant AND x.status <> 'inactive'
            AND (v_query = '' OR position(v_query IN lower(btrim(x.first_name) || ' ' || btrim(x.last_name))) > 0)
          ORDER BY x.first_name, x.last_name, x.id LIMIT 100) AS m
  ), '[]'::jsonb);
END;
$$;

-- Before a session: the package, the goal, the programme and what they did last. The
-- sessions are the ones this business logged; a client's own log is never read here, even
-- when they share it with their coach.
CREATE OR REPLACE FUNCTION public.coach_ai_client(p_client_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.coach_ai_member(p_client_id);
  v_tz text := public.tenant_timezone(v_member.tenant_id);
  v_state jsonb := public.programme_state(v_member.id);
  v_injuries boolean := COALESCE((SELECT g.ai_share_injuries FROM public.gym_settings AS g WHERE g.tenant_id = v_member.tenant_id LIMIT 1), false);
BEGIN
  RETURN public.coach_ai_client_line(v_member, v_tz) || jsonb_build_object(
    'goal', (SELECT jsonb_build_object('type', g.goal_type, 'sessions_a_week', g.weekly_sessions_target, 'target_date', g.target_date)
             FROM public.member_main_goals AS g WHERE g.member_id = v_member.id AND g.status = 'active'),
    'programme', CASE WHEN v_state IS NOT NULL THEN jsonb_build_object(
      'programme_id', v_state -> 'programme_id', 'name', v_state -> 'name', 'starts_on', v_state -> 'starts_on',
      'weeks', v_state -> 'weeks', 'sessions_done', v_state -> 'done', 'sessions_planned', v_state -> 'planned',
      'finished', v_state -> 'finished', 'next', v_state -> 'next') END,
    'recent_sessions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'session_id', w.id, 'date', w.performed_on, 'title', w.title, 'duration_min', w.duration_min,
        'sets', (SELECT jsonb_agg(jsonb_build_object('exercise', s.exercise, 'reps', s.reps, 'weight_kg', s.weight_kg, 'rpe', s.rpe, 'warmup', s.warmup) ORDER BY s.position)
                 FROM public.fitness_sets AS s WHERE s.workout_id = w.id)
      ) ORDER BY w.performed_on DESC, w.created_at DESC)
      FROM (SELECT * FROM public.fitness_workouts AS x WHERE x.member_id = v_member.id AND x.tenant_id = v_member.tenant_id
            ORDER BY x.performed_on DESC, x.created_at DESC LIMIT 6) AS w), '[]'::jsonb),
    -- null: the trainer has not turned this on
    'injuries', CASE WHEN v_injuries THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object('area', i.area, 'severity', i.severity, 'avoid', to_jsonb(i.avoid), 'since', i.since) ORDER BY i.created_at DESC)
      FROM public.member_injuries AS i WHERE i.member_id = v_member.id AND i.resolved_on IS NULL), '[]'::jsonb) END
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.coach_ai_schedule(p_from date DEFAULT NULL, p_to date DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.coach_ai_tenant();
  v_tz text := public.tenant_timezone(v_tenant);
  v_from date := COALESCE(p_from, (now() AT TIME ZONE v_tz)::date);
  v_to date := COALESCE(p_to, v_from);
BEGIN
  IF v_to < v_from OR v_to > v_from + 31 THEN
    RAISE EXCEPTION 'Ask for up to a month at a time' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object('from', v_from, 'to', v_to, 'time_zone', v_tz, 'sessions', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'name', c.name,
      'starts', to_char(c.start_time AT TIME ZONE v_tz, 'YYYY-MM-DD HH24:MI'),
      'ends', to_char(c.end_time AT TIME ZONE v_tz, 'HH24:MI'),
      'status', c.status, 'places', c.capacity,
      'clients', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('client_id', m.id, 'first_name', split_part(btrim(m.first_name), ' ', 1), 'status', k.status) ORDER BY m.first_name, m.id)
        FROM public.class_bookings AS k JOIN public.members AS m ON m.id = k.member_id
        WHERE k.class_id = c.id AND k.status <> 'cancelled'), '[]'::jsonb)
    ) ORDER BY c.start_time, c.id)
    FROM (SELECT * FROM public.classes AS x
          WHERE x.tenant_id = v_tenant AND x.status <> 'cancelled'
            AND x.start_time >= (v_from::timestamp AT TIME ZONE v_tz) AND x.start_time < ((v_to + 1)::timestamp AT TIME ZONE v_tz)
          ORDER BY x.start_time, x.id LIMIT 200) AS c), '[]'::jsonb));
END;
$$;

-- Today, and who needs attention (business_insights, with first names only).
CREATE OR REPLACE FUNCTION public.coach_ai_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '8s'
AS $$
DECLARE
  v_tenant uuid := public.coach_ai_tenant();
  v_insights jsonb := public.business_insights_of(v_tenant);
  v_lists jsonb := '{}'::jsonb;
  v_key text;
BEGIN
  FOREACH v_key IN ARRAY ARRAY['quiet', 'falling', 'ending'] LOOP
    v_lists := v_lists || jsonb_build_object(v_key, COALESCE((
      SELECT jsonb_agg((e.value - 'name' - 'member_id') || jsonb_build_object('client_id', m.id, 'first_name', split_part(btrim(m.first_name), ' ', 1)) ORDER BY e.ord)
      FROM jsonb_array_elements(v_insights -> v_key) WITH ORDINALITY AS e(value, ord)
      JOIN public.members AS m ON m.id = (e.value ->> 'member_id')::uuid WHERE e.ord <= 25), '[]'::jsonb));
  END LOOP;
  RETURN v_lists || jsonb_build_object(
    'business', (SELECT t.name FROM public.tenants AS t WHERE t.id = v_tenant),
    'today', public.coach_ai_schedule(NULL, NULL),
    'active_clients', (SELECT count(*) FROM public.members AS m WHERE m.tenant_id = v_tenant AND public.member_can_book_on(m, public.attendance_local_date(v_tenant, now()))),
    'last_30_days', v_insights -> 'last_30_days',
    'requests_waiting', (SELECT count(*) FROM public.join_requests AS j WHERE j.tenant_id = v_tenant AND j.status = 'pending')
                      + (SELECT count(*) FROM public.membership_requests AS r WHERE r.tenant_id = v_tenant AND r.status = 'pending'),
    'drafts_waiting', (SELECT count(*) FROM public.programmes AS p WHERE p.tenant_id = v_tenant AND p.draft AND p.archived_at IS NULL));
END;
$$;

CREATE OR REPLACE FUNCTION public.coach_ai_programmes()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.coach_ai_tenant();
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'programme_id', p.id, 'name', p.name, 'draft', p.draft, 'updated_on', p.updated_at::date,
      'weeks', (SELECT COALESCE(sum((b ->> 'weeks')::integer), 0) FROM jsonb_array_elements(p.blocks) AS b),
      'training_days', (SELECT COALESCE(sum(jsonb_array_length(b -> 'days')), 0) FROM jsonb_array_elements(p.blocks) AS b),
      'clients', (SELECT count(*) FROM public.programme_assignments AS a WHERE a.programme_id = p.id AND a.ended_at IS NULL)
    ) ORDER BY p.draft DESC, p.updated_at DESC, p.id)
    FROM (SELECT * FROM public.programmes AS x WHERE x.tenant_id = v_tenant AND x.archived_at IS NULL
          ORDER BY x.draft DESC, x.updated_at DESC, x.id LIMIT 100) AS p
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.coach_ai_programme(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.coach_ai_tenant();
  v_p public.programmes;
BEGIN
  SELECT * INTO v_p FROM public.programmes AS p WHERE p.id = p_id AND p.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Programme not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'programme_id', v_p.id, 'name', v_p.name, 'description', v_p.description, 'draft', v_p.draft, 'blocks', v_p.blocks,
    'written_for', (SELECT jsonb_build_object('client_id', m.id, 'first_name', split_part(btrim(m.first_name), ' ', 1))
                    FROM public.members AS m WHERE m.id = v_p.draft_for));
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. The two things it can write
-- ---------------------------------------------------------------------------
-- A programme draft: a new one, or a change to a draft the trainer has not saved yet.
CREATE OR REPLACE FUNCTION public.coach_ai_programme_draft(
  p_id uuid, p_name text, p_description text, p_blocks jsonb, p_client_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.coach_ai_tenant();
  v_for uuid;
  v_id uuid;
BEGIN
  IF p_client_id IS NOT NULL THEN
    v_for := (public.coach_ai_member(p_client_id)).id;
  END IF;
  IF p_id IS NULL AND (SELECT count(*) FROM public.programmes AS p WHERE p.tenant_id = v_tenant AND p.draft AND p.archived_at IS NULL) >= 30 THEN
    RAISE EXCEPTION '30 drafts are waiting already. Check some in MTDRB Go first' USING ERRCODE = '54000';
  END IF;
  v_id := public.programme_write(v_tenant, p_id, p_name, p_description, p_blocks, true, v_for);
  RETURN public.coach_ai_programme(v_id);
END;
$$;

-- A session the trainer says a client did, as if typed on the client's page. With
-- p_session_id it corrects one this business logged in the last week, unless the trainer
-- wrote notes in it. p_programme_position marks that session of their programme done.
CREATE OR REPLACE FUNCTION public.coach_ai_session_save(
  p_client_id uuid, p_session_id uuid, p_day date, p_title text, p_sets jsonb,
  p_duration_min integer DEFAULT NULL, p_programme_position integer DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.coach_ai_member(p_client_id);
  v_a public.programme_assignments;
  v_old public.fitness_workouts;
  v_id uuid;
BEGIN
  IF p_session_id IS NOT NULL THEN
    SELECT * INTO v_old FROM public.fitness_workouts AS w
    WHERE w.id = p_session_id AND w.member_id = v_member.id AND w.tenant_id = v_member.tenant_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Session not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_old.created_at < now() - interval '7 days' OR v_old.notes <> ''
       OR EXISTS (SELECT 1 FROM public.fitness_sets AS s WHERE s.workout_id = v_old.id AND (s.note <> '' OR s.swapped_from IS NOT NULL)) THEN
      RAISE EXCEPTION 'Change this session in MTDRB Go: it has your own notes, or it was saved over a week ago' USING ERRCODE = '55000';
    END IF;
  END IF;
  -- An AI app that asks twice: the second waits here, then finds the first below.
  PERFORM 1 FROM public.members AS m WHERE m.id = v_member.id FOR UPDATE;
  v_id := public.coached_workout_write(v_member, p_session_id, p_day, p_title, p_sets, '', p_duration_min, v_old.calories_burned);
  IF p_session_id IS NULL AND EXISTS (
    SELECT 1 FROM public.fitness_workouts AS w JOIN public.fitness_workouts AS n ON n.id = v_id
    WHERE w.member_id = v_member.id AND w.id <> v_id AND w.performed_on = n.performed_on AND w.title = n.title
      AND w.created_at > now() - interval '1 hour'
      AND (SELECT jsonb_agg(to_jsonb(s) - 'workout_id' ORDER BY s.position) FROM public.fitness_sets AS s WHERE s.workout_id = w.id)
        = (SELECT jsonb_agg(to_jsonb(s) - 'workout_id' ORDER BY s.position) FROM public.fitness_sets AS s WHERE s.workout_id = v_id)
  ) THEN
    RAISE EXCEPTION 'This session is saved already' USING ERRCODE = '23505';
  END IF;
  IF p_programme_position IS NOT NULL THEN
    SELECT * INTO v_a FROM public.programme_assignments AS a WHERE a.member_id = v_member.id AND a.ended_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'This client is not on a programme' USING ERRCODE = 'P0002';
    END IF;
    PERFORM public.programme_mark(v_a, p_programme_position, p_day, v_id);
  END IF;
  RETURN jsonb_build_object('session_id', v_id) || public.coach_ai_client(v_member.id);
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Who may call what
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_fn regprocedure;
  v_open text[] := ARRAY['my_ai_account', 'trainer_ai_allow', 'trainer_ai_remove', 'trainer_ai_settings', 'trainer_ai_settings_save',
    'coach_ai_clients', 'coach_ai_client', 'coach_ai_schedule', 'coach_ai_overview', 'coach_ai_programmes', 'coach_ai_programme',
    'coach_ai_programme_draft', 'coach_ai_session_save'];
BEGIN
  FOR v_fn IN
    SELECT p.oid::regprocedure FROM pg_catalog.pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace
      AND (p.proname LIKE 'coach\_ai\_%' OR p.proname LIKE 'trainer\_ai\_%' OR p.proname = 'my_ai_account')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_fn);
    IF (SELECT p.proname FROM pg_catalog.pg_proc AS p WHERE p.oid = v_fn) = ANY (v_open) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', v_fn);
    END IF;
  END LOOP;
END;
$$;
