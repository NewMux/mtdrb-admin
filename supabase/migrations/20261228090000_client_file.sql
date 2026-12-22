-- The client file in MTDRB Go: dated notes, injuries, tags, goals, measurements,
-- the health questionnaire (PAR-Q), the waiver and progress photos.
--
-- All of it is private to the business and to the people there who train
-- (trainer tier + members.manage). The customer sees their own goals and
-- measurements, and fills in and signs their own questionnaire and waiver. They
-- never see the trainer's notes, injuries, tags or photos.
--
-- Every table is closed; staff use member_*, customers portal_intake* and
-- portal_client_progress. Photos live in the private client-photos bucket under
-- photos/<tenant id>/<member id>/. A photo whose row goes (also when the member
-- is deleted) is queued in storage_cleanup for the platform-alerts job to remove.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE public.member_files (
  member_id uuid PRIMARY KEY REFERENCES public.members(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  tags text[] NOT NULL DEFAULT '{}',
  -- the seven PAR-Q answers, by question
  parq jsonb,
  parq_detail text NOT NULL DEFAULT '' CHECK (char_length(parq_detail) <= 1000),
  parq_at timestamptz,
  parq_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  parq_cleared_on date,
  -- the text exactly as it was signed
  waiver_text text,
  waiver_name text CHECK (char_length(waiver_name) BETWEEN 2 AND 120),
  waiver_at timestamptz,
  waiver_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX member_files_tenant ON public.member_files (tenant_id);
CREATE INDEX member_files_parq_by ON public.member_files (parq_by);
CREATE INDEX member_files_waiver_by ON public.member_files (waiver_by);

CREATE TABLE public.business_waivers (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) BETWEEN 20 AND 8000),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.member_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  author_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  noted_on date NOT NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  pinned boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX member_notes_member ON public.member_notes (member_id, noted_on DESC);
CREATE INDEX member_notes_tenant ON public.member_notes (tenant_id);
CREATE INDEX member_notes_author ON public.member_notes (author_id);

CREATE TABLE public.member_injuries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  area text NOT NULL CHECK (char_length(area) BETWEEN 1 AND 40),
  detail text NOT NULL DEFAULT '' CHECK (char_length(detail) <= 1000),
  severity text NOT NULL CHECK (severity IN ('mild', 'moderate', 'severe')),
  -- movement patterns to avoid (the app's exercise library groups exercises by them)
  avoid text[] NOT NULL DEFAULT '{}',
  since date,
  resolved_on date,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX member_injuries_member ON public.member_injuries (member_id);
CREATE INDEX member_injuries_tenant ON public.member_injuries (tenant_id);

CREATE TABLE public.member_measurements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  measured_on date NOT NULL,
  -- 'weight', 'body_fat', or a place on the body in the trainer's words
  what text NOT NULL CHECK (char_length(what) BETWEEN 1 AND 40),
  value numeric(6, 2) NOT NULL CHECK (value > 0 AND value <= 500),
  unit text NOT NULL CHECK (unit IN ('kg', '%', 'cm')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX member_measurements_one_a_day ON public.member_measurements (member_id, lower(what), measured_on);
CREATE INDEX member_measurements_tenant ON public.member_measurements (tenant_id);

CREATE TABLE public.member_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  -- measurement: what = the measurement; lift: what = the exercise, in kg;
  -- sessions: sessions attended since the start; other: words, ticked by hand
  kind text NOT NULL CHECK (kind IN ('measurement', 'lift', 'sessions', 'other')),
  what text NOT NULL DEFAULT '' CHECK (char_length(what) <= 60),
  title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 120),
  start_value numeric(8, 2),
  target_value numeric(8, 2),
  started_on date NOT NULL,
  target_on date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'reached', 'stopped')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_goals_dates CHECK (target_on >= started_on)
);
CREATE INDEX member_goals_member ON public.member_goals (member_id);
CREATE INDEX member_goals_tenant ON public.member_goals (tenant_id);

CREATE TABLE public.member_photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  taken_on date NOT NULL,
  pose text NOT NULL CHECK (pose IN ('front', 'side', 'back')),
  path text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX member_photos_member ON public.member_photos (member_id, taken_on DESC);
CREATE INDEX member_photos_tenant ON public.member_photos (tenant_id);

-- Files whose row is gone. Only the service role reads and empties it.
CREATE TABLE public.storage_cleanup (
  bucket text NOT NULL,
  path text NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bucket, path)
);

ALTER TABLE public.member_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_waivers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_injuries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_measurements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_cleanup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.member_files, public.business_waivers, public.member_notes, public.member_injuries,
  public.member_measurements, public.member_goals, public.member_photos, public.storage_cleanup
  FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON TABLE public.storage_cleanup TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Photos: a private bucket for the people who may open the client file
-- ---------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('client-photos', 'client-photos', false, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp']::text[])
ON CONFLICT (id) DO UPDATE
SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Trainers can upload client photos" ON storage.objects;
CREATE POLICY "Trainers can upload client photos" ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = 'client-photos' AND (storage.foldername(name))[1] = 'photos'
  AND public.storage_tenant_id(name) = public.get_user_tenant_id()
  AND public.has_tenant_role(public.get_user_tenant_id(), 'trainer')
  AND public.has_permission(public.get_user_tenant_id(), 'members.manage')
  AND public.is_tenant_entitled(public.get_user_tenant_id())
);
DROP POLICY IF EXISTS "Trainers can read client photos" ON storage.objects;
CREATE POLICY "Trainers can read client photos" ON storage.objects FOR SELECT TO authenticated
USING (
  bucket_id = 'client-photos' AND (storage.foldername(name))[1] = 'photos'
  AND public.storage_tenant_id(name) = public.get_user_tenant_id()
  AND public.has_tenant_role(public.get_user_tenant_id(), 'trainer')
  AND public.has_permission(public.get_user_tenant_id(), 'members.manage')
);
DROP POLICY IF EXISTS "Trainers can delete client photos" ON storage.objects;
CREATE POLICY "Trainers can delete client photos" ON storage.objects FOR DELETE TO authenticated
USING (
  bucket_id = 'client-photos' AND (storage.foldername(name))[1] = 'photos'
  AND public.storage_tenant_id(name) = public.get_user_tenant_id()
  AND public.has_tenant_role(public.get_user_tenant_id(), 'trainer')
  AND public.has_permission(public.get_user_tenant_id(), 'members.manage')
);

CREATE OR REPLACE FUNCTION public.member_photos_cleanup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.storage_cleanup (bucket, path) VALUES ('client-photos', OLD.path) ON CONFLICT DO NOTHING;
  RETURN OLD;
END;
$$;
CREATE TRIGGER member_photos_cleanup AFTER DELETE ON public.member_photos
  FOR EACH ROW EXECUTE FUNCTION public.member_photos_cleanup();

-- ---------------------------------------------------------------------------
-- 3. Internal helpers
-- ---------------------------------------------------------------------------

-- The member, for a change: the caller's own business, with a plan.
CREATE OR REPLACE FUNCTION public.client_file_member(p_member_id uuid)
RETURNS public.members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
BEGIN
  IF NOT public.is_tenant_entitled(v_member.tenant_id) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  PERFORM public.fitness_rate_limit(v_member.tenant_id::text);
  RETURN v_member;
END;
$$;

CREATE OR REPLACE FUNCTION public.client_file_text(p_text text, p_max integer, p_label text, p_required boolean DEFAULT true)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v text := btrim(COALESCE(p_text, ''));
BEGIN
  IF p_required AND v = '' THEN
    RAISE EXCEPTION '% can''t be empty', p_label USING ERRCODE = '22023';
  END IF;
  IF char_length(v) > p_max THEN
    RAISE EXCEPTION '% is too long (up to % characters)', p_label, p_max USING ERRCODE = '22023';
  END IF;
  RETURN v;
END;
$$;

-- The seven answers, all present, all yes or no.
CREATE OR REPLACE FUNCTION public.parq_clean(p_answers jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_key text;
  v_out jsonb := '{}'::jsonb;
BEGIN
  FOREACH v_key IN ARRAY ARRAY['heart_condition', 'chest_pain_activity', 'chest_pain_rest', 'loses_balance_dizziness',
                               'bone_joint_problem', 'blood_pressure_medication', 'other_reason'] LOOP
    IF COALESCE(jsonb_typeof(p_answers -> v_key), '') <> 'boolean' THEN
      RAISE EXCEPTION 'Answer every health question' USING ERRCODE = '22023';
    END IF;
    v_out := v_out || jsonb_build_object(v_key, p_answers -> v_key);
  END LOOP;
  RETURN v_out;
END;
$$;

CREATE OR REPLACE FUNCTION public.client_intake_json(p_member_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'parq', f.parq,
    'parq_detail', COALESCE(f.parq_detail, ''),
    'parq_at', f.parq_at,
    'needs_clearance', COALESCE((SELECT bool_or(a.value = 'true'::jsonb) FROM jsonb_each(f.parq) AS a), false) AND f.parq_cleared_on IS NULL,
    'cleared_on', f.parq_cleared_on,
    'waiver_text', f.waiver_text,
    'waiver_name', f.waiver_name,
    'waiver_at', f.waiver_at
  )
  FROM (SELECT 1) AS one LEFT JOIN public.member_files AS f ON f.member_id = p_member_id;
$$;

-- Measurements, newest first. The older ones typed as words ("82 kg") in the
-- member's metadata come too when they start with a number, with no id: they are
-- read-only here.
CREATE OR REPLACE FUNCTION public.client_measurements(p_member_id uuid)
RETURNS TABLE (id uuid, measured_on date, what text, value numeric, unit text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT m.id, m.measured_on, m.what, m.value, m.unit
  FROM public.member_measurements AS m WHERE m.member_id = p_member_id
  UNION ALL
  SELECT NULL, left(e ->> 'date', 10)::date, left(btrim(e ->> 'label'), 40),
         round(substring(e ->> 'value' FROM '^\s*([0-9]{1,3}(\.[0-9]{1,2})?)')::numeric, 2),
         CASE WHEN e ->> 'value' ~* 'kg' OR e ->> 'label' ~* 'weight' THEN 'kg' WHEN e ->> 'value' ~ '%' THEN '%' ELSE 'cm' END
  FROM public.members AS mb
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(mb.metadata -> 'measurements') = 'array' THEN mb.metadata -> 'measurements' ELSE '[]'::jsonb END) AS e
  WHERE mb.id = p_member_id AND jsonb_typeof(e) = 'object'
    AND e ->> 'date' ~ '^(19|20)[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|1[0-9]|2[0-8])'
    AND e ->> 'value' ~ '^\s*[0-9]{1,3}(\.[0-9]{1,2})?([^0-9.]|$)'
    AND btrim(COALESCE(e ->> 'label', '')) <> '';
$$;

-- Goals with where the person is now. A lift counts the sessions logged with the
-- trainer, and the person's own log only while they share it.
CREATE OR REPLACE FUNCTION public.client_goals_json(p_member_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', g.id, 'kind', g.kind, 'what', g.what, 'title', g.title, 'start', g.start_value, 'target', g.target_value,
    'started_on', g.started_on, 'target_on', g.target_on, 'status', g.status,
    'current', CASE g.kind
      WHEN 'measurement' THEN (
        SELECT m.value FROM public.client_measurements(p_member_id) AS m
        WHERE lower(m.what) = lower(g.what) AND m.measured_on >= g.started_on
        ORDER BY m.measured_on DESC, m.id NULLS LAST LIMIT 1)
      WHEN 'lift' THEN (
        SELECT max(s.weight_kg) FROM public.fitness_sets AS s
        JOIN public.fitness_workouts AS w ON w.id = s.workout_id
        WHERE lower(s.exercise) = lower(g.what) AND NOT s.warmup AND w.performed_on >= g.started_on
          AND (w.member_id = p_member_id OR w.user_id = (
            SELECT sh.user_id FROM public.fitness_shares AS sh
            JOIN public.members AS mb ON mb.id = sh.member_id AND mb.user_id = sh.user_id
            WHERE sh.member_id = p_member_id)))
      WHEN 'sessions' THEN (
        SELECT count(*) FROM public.class_bookings AS b JOIN public.classes AS c ON c.id = b.class_id
        WHERE b.member_id = p_member_id AND b.status IN ('checked_in', 'completed')
          AND c.start_time >= g.started_on::timestamptz AND c.start_time <= now())
    END
  ) ORDER BY (g.status = 'active') DESC, g.target_on NULLS LAST, g.created_at DESC), '[]'::jsonb)
  FROM public.member_goals AS g WHERE g.member_id = p_member_id;
$$;

-- ---------------------------------------------------------------------------
-- 4. Staff
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.member_file(p_member_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
BEGIN
  RETURN jsonb_build_object(
    'member_id', v_member.id,
    'tags', COALESCE((SELECT to_jsonb(f.tags) FROM public.member_files AS f WHERE f.member_id = v_member.id), '[]'::jsonb),
    'intake', public.client_intake_json(v_member.id),
    'goals', public.client_goals_json(v_member.id),
    'measurements', COALESCE((
      SELECT jsonb_agg(to_jsonb(m) ORDER BY m.measured_on DESC, m.what) FROM public.client_measurements(v_member.id) AS m), '[]'::jsonb),
    'notes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', n.id, 'day', n.noted_on, 'body', n.body, 'pinned', n.pinned,
        'mine', n.author_id = (SELECT auth.uid())) ORDER BY n.pinned DESC, n.noted_on DESC, n.created_at DESC)
      FROM public.member_notes AS n WHERE n.member_id = v_member.id), '[]'::jsonb),
    'injuries', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', i.id, 'area', i.area, 'detail', i.detail, 'severity', i.severity,
        'avoid', to_jsonb(i.avoid), 'since', i.since, 'resolved_on', i.resolved_on)
        ORDER BY (i.resolved_on IS NULL) DESC, i.created_at DESC)
      FROM public.member_injuries AS i WHERE i.member_id = v_member.id), '[]'::jsonb),
    'photos', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', p.id, 'day', p.taken_on, 'pose', p.pose, 'path', p.path)
        ORDER BY p.taken_on DESC, p.pose, p.created_at)
      FROM public.member_photos AS p WHERE p.member_id = v_member.id), '[]'::jsonb)
  );
END;
$$;

-- For the clients list: tags, and what is missing or needs care before training.
CREATE OR REPLACE FUNCTION public.member_file_flags()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
BEGIN
  RETURN COALESCE((
    SELECT jsonb_object_agg(m.id, jsonb_build_object(
      'tags', COALESCE(to_jsonb(f.tags), '[]'::jsonb),
      'parq', f.parq_at IS NOT NULL,
      'waiver', f.waiver_at IS NOT NULL,
      'needs_clearance', COALESCE((SELECT bool_or(a.value = 'true'::jsonb) FROM jsonb_each(f.parq) AS a), false) AND f.parq_cleared_on IS NULL,
      'injuries', (SELECT count(*) FROM public.member_injuries AS i WHERE i.member_id = m.id AND i.resolved_on IS NULL)))
    FROM public.members AS m LEFT JOIN public.member_files AS f ON f.member_id = m.id
    WHERE m.tenant_id = v_tenant
  ), '{}'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.member_tags_set(p_member_id uuid, p_tags text[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.client_file_member(p_member_id);
  v_tags text[];
BEGIN
  SELECT COALESCE(array_agg(x.tag ORDER BY x.ord), '{}') INTO v_tags
  FROM (
    SELECT DISTINCT ON (lower(btrim(t.tag))) btrim(t.tag) AS tag, t.ord
    FROM unnest(COALESCE(p_tags, '{}')) WITH ORDINALITY AS t(tag, ord)
    WHERE btrim(COALESCE(t.tag, '')) <> '' ORDER BY lower(btrim(t.tag)), t.ord
  ) AS x;
  IF cardinality(v_tags) > 10 OR EXISTS (SELECT 1 FROM unnest(v_tags) AS t WHERE char_length(t) > 24) THEN
    RAISE EXCEPTION 'Up to 10 tags of 24 characters' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.member_files AS f (member_id, tenant_id, tags) VALUES (v_member.id, v_member.tenant_id, v_tags)
  ON CONFLICT (member_id) DO UPDATE SET tags = EXCLUDED.tags, updated_at = now();
END;
$$;

CREATE OR REPLACE FUNCTION public.member_note_save(p_member_id uuid, p_id uuid, p_day date, p_body text, p_pinned boolean DEFAULT false)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.client_file_member(p_member_id);
  v_body text := public.client_file_text(p_body, 2000, 'The note');
  v_id uuid;
BEGIN
  PERFORM public.fitness_check_day(p_day);
  IF p_id IS NULL THEN
    INSERT INTO public.member_notes (tenant_id, member_id, author_id, noted_on, body, pinned)
    VALUES (v_member.tenant_id, v_member.id, (SELECT auth.uid()), p_day, v_body, COALESCE(p_pinned, false)) RETURNING id INTO v_id;
  ELSE
    UPDATE public.member_notes AS n SET noted_on = p_day, body = v_body, pinned = COALESCE(p_pinned, false), updated_at = now()
    WHERE n.id = p_id AND n.member_id = v_member.id RETURNING n.id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Note not found' USING ERRCODE = 'P0002'; END IF;
  END IF;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.member_injury_save(
  p_member_id uuid, p_id uuid, p_area text, p_severity text, p_detail text DEFAULT NULL,
  p_avoid text[] DEFAULT '{}', p_since date DEFAULT NULL, p_resolved_on date DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.client_file_member(p_member_id);
  v_area text := public.client_file_text(p_area, 40, 'The area');
  v_detail text := public.client_file_text(p_detail, 1000, 'The detail', false);
  v_avoid text[] := ARRAY(SELECT DISTINCT a FROM unnest(COALESCE(p_avoid, '{}')) AS a ORDER BY a);
  v_id uuid;
BEGIN
  IF p_severity IS NULL OR p_severity NOT IN ('mild', 'moderate', 'severe') THEN
    RAISE EXCEPTION 'Severity is mild, moderate or severe' USING ERRCODE = '22023';
  END IF;
  IF NOT v_avoid <@ ARRAY['squat', 'hinge', 'lunge', 'horizontal_push', 'vertical_push', 'horizontal_pull', 'vertical_pull',
                          'carry', 'core', 'olympic', 'conditioning', 'mobility', 'other'] THEN
    RAISE EXCEPTION 'Unknown movement to avoid' USING ERRCODE = '22023';
  END IF;
  IF p_since > current_date + 1 OR p_resolved_on > current_date + 1 OR p_resolved_on < p_since THEN
    RAISE EXCEPTION 'Check the injury''s dates' USING ERRCODE = '22023';
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.member_injuries (tenant_id, member_id, area, detail, severity, avoid, since, resolved_on)
    VALUES (v_member.tenant_id, v_member.id, v_area, v_detail, p_severity, v_avoid, p_since, p_resolved_on) RETURNING id INTO v_id;
  ELSE
    UPDATE public.member_injuries AS i
    SET area = v_area, detail = v_detail, severity = p_severity, avoid = v_avoid, since = p_since, resolved_on = p_resolved_on, updated_at = now()
    WHERE i.id = p_id AND i.member_id = v_member.id RETURNING i.id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Injury not found' USING ERRCODE = 'P0002'; END IF;
  END IF;
  RETURN v_id;
END;
$$;

-- One reading per place and day: saving again corrects it.
CREATE OR REPLACE FUNCTION public.member_measurement_save(p_member_id uuid, p_day date, p_what text, p_value numeric, p_unit text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.client_file_member(p_member_id);
  v_what text := public.client_file_text(p_what, 40, 'The measurement');
  v_id uuid;
BEGIN
  PERFORM public.fitness_check_day(p_day);
  IF p_unit IS NULL OR p_unit NOT IN ('kg', '%', 'cm') OR p_value IS NULL OR p_value <= 0
     OR p_value > (CASE p_unit WHEN '%' THEN 80 WHEN 'cm' THEN 300 ELSE 500 END) THEN
    RAISE EXCEPTION 'Check the measurement''s value and unit' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.member_measurements AS m (tenant_id, member_id, measured_on, what, value, unit)
  VALUES (v_member.tenant_id, v_member.id, p_day, v_what, round(p_value, 2), p_unit)
  ON CONFLICT (member_id, lower(what), measured_on) DO UPDATE SET value = EXCLUDED.value, unit = EXCLUDED.unit
  RETURNING m.id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.member_goal_save(
  p_member_id uuid, p_id uuid, p_kind text, p_what text, p_title text, p_start numeric, p_target numeric,
  p_started_on date, p_target_on date DEFAULT NULL, p_status text DEFAULT 'active')
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.client_file_member(p_member_id);
  v_what text := public.client_file_text(p_what, 60, 'What the goal measures', p_kind IN ('measurement', 'lift'));
  v_title text := public.client_file_text(p_title, 120, 'The goal', p_kind = 'other');
  v_id uuid;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('measurement', 'lift', 'sessions', 'other')
     OR p_status IS NULL OR p_status NOT IN ('active', 'reached', 'stopped') THEN
    RAISE EXCEPTION 'Unknown kind of goal' USING ERRCODE = '22023';
  END IF;
  IF p_kind <> 'other' AND (p_target IS NULL OR p_target <= 0 OR p_target > 1000 OR p_start < 0 OR p_start > 1000) THEN
    RAISE EXCEPTION 'Set a target from 1 to 1000' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fitness_check_day(p_started_on);
  IF p_target_on < p_started_on OR p_target_on > current_date + 1830 THEN
    RAISE EXCEPTION 'The target date comes after the start, within five years' USING ERRCODE = '22023';
  END IF;
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM public.member_goals AS g WHERE g.member_id = v_member.id AND g.status = 'active') >= 20 THEN
      RAISE EXCEPTION 'Up to 20 goals at a time' USING ERRCODE = '54000';
    END IF;
    INSERT INTO public.member_goals (tenant_id, member_id, kind, what, title, start_value, target_value, started_on, target_on, status)
    VALUES (v_member.tenant_id, v_member.id, p_kind, v_what, v_title, p_start, p_target, p_started_on, p_target_on, p_status) RETURNING id INTO v_id;
  ELSE
    UPDATE public.member_goals AS g
    SET kind = p_kind, what = v_what, title = v_title, start_value = p_start, target_value = p_target,
        started_on = p_started_on, target_on = p_target_on, status = p_status, updated_at = now()
    WHERE g.id = p_id AND g.member_id = v_member.id RETURNING g.id INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'Goal not found' USING ERRCODE = 'P0002'; END IF;
  END IF;
  RETURN v_id;
END;
$$;

-- Records a photo already uploaded to photos/<tenant>/<member>/<file>.
CREATE OR REPLACE FUNCTION public.member_photo_add(p_member_id uuid, p_day date, p_pose text, p_path text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.client_file_member(p_member_id);
  v_id uuid;
BEGIN
  PERFORM public.fitness_check_day(p_day);
  IF p_pose IS NULL OR p_pose NOT IN ('front', 'side', 'back') THEN
    RAISE EXCEPTION 'A photo is front, side or back' USING ERRCODE = '22023';
  END IF;
  IF p_path IS NULL OR p_path !~ ('^photos/' || v_member.tenant_id || '/' || v_member.id || '/[A-Za-z0-9_-]{8,64}\.(jpg|jpeg|png|webp)$')
     OR NOT EXISTS (SELECT 1 FROM storage.objects AS o WHERE o.bucket_id = 'client-photos' AND o.name = p_path) THEN
    RAISE EXCEPTION 'Upload the photo first' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM public.member_photos AS p WHERE p.member_id = v_member.id) >= 300 THEN
    RAISE EXCEPTION 'Up to 300 photos per client. Delete some first' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.member_photos (tenant_id, member_id, taken_on, pose, path)
  VALUES (v_member.tenant_id, v_member.id, p_day, p_pose, p_path) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

-- Deleting works without a plan too: removing someone's data is never held back.
CREATE OR REPLACE FUNCTION public.member_file_delete(p_member_id uuid, p_kind text, p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
  v_count integer;
BEGIN
  CASE p_kind
    WHEN 'note' THEN DELETE FROM public.member_notes AS x WHERE x.id = p_id AND x.member_id = v_member.id;
    WHEN 'injury' THEN DELETE FROM public.member_injuries AS x WHERE x.id = p_id AND x.member_id = v_member.id;
    WHEN 'measurement' THEN DELETE FROM public.member_measurements AS x WHERE x.id = p_id AND x.member_id = v_member.id;
    WHEN 'goal' THEN DELETE FROM public.member_goals AS x WHERE x.id = p_id AND x.member_id = v_member.id;
    WHEN 'photo' THEN DELETE FROM public.member_photos AS x WHERE x.id = p_id AND x.member_id = v_member.id;
    ELSE RAISE EXCEPTION 'Unknown entry' USING ERRCODE = '22023';
  END CASE;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count = 0 THEN
    RAISE EXCEPTION 'Not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.client_intake_write(p_member public.members, p_parq jsonb, p_detail text, p_waiver_name text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_parq jsonb := CASE WHEN p_parq IS NOT NULL THEN public.parq_clean(p_parq) END;
  v_detail text := public.client_file_text(p_detail, 1000, 'The detail', false);
  v_name text := NULLIF(public.client_file_text(p_waiver_name, 120, 'The name', false), '');
  v_body text;
BEGIN
  IF v_parq IS NULL AND v_name IS NULL THEN
    RAISE EXCEPTION 'Nothing to save' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.member_files (member_id, tenant_id) VALUES (p_member.id, p_member.tenant_id) ON CONFLICT DO NOTHING;
  IF v_parq IS NOT NULL THEN
    -- New answers need a new clearance.
    UPDATE public.member_files AS f
    SET parq = v_parq, parq_detail = v_detail, parq_at = now(), parq_by = (SELECT auth.uid()), parq_cleared_on = NULL, updated_at = now()
    WHERE f.member_id = p_member.id;
  END IF;
  IF v_name IS NOT NULL THEN
    IF char_length(v_name) < 2 THEN
      RAISE EXCEPTION 'Sign with your full name' USING ERRCODE = '22023';
    END IF;
    SELECT w.body INTO v_body FROM public.business_waivers AS w WHERE w.tenant_id = p_member.tenant_id;
    IF v_body IS NULL THEN
      RAISE EXCEPTION 'There is no waiver to sign yet' USING ERRCODE = '55000';
    END IF;
    UPDATE public.member_files AS f
    SET waiver_text = v_body, waiver_name = v_name, waiver_at = now(), waiver_by = (SELECT auth.uid()), updated_at = now()
    WHERE f.member_id = p_member.id;
  END IF;
END;
$$;

-- The trainer's side: with the client next to them.
CREATE OR REPLACE FUNCTION public.member_intake_save(p_member_id uuid, p_parq jsonb, p_detail text DEFAULT NULL, p_waiver_name text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.client_intake_write(public.client_file_member(p_member_id), p_parq, p_detail, p_waiver_name);
END;
$$;

-- A doctor cleared them on this day (NULL takes it back).
CREATE OR REPLACE FUNCTION public.member_clearance_set(p_member_id uuid, p_day date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.client_file_member(p_member_id);
BEGIN
  IF p_day IS NOT NULL THEN
    PERFORM public.fitness_check_day(p_day);
  END IF;
  UPDATE public.member_files AS f SET parq_cleared_on = p_day, updated_at = now() WHERE f.member_id = v_member.id AND f.parq IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fill in the health questionnaire first' USING ERRCODE = '55000';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.business_waiver_get()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
BEGIN
  RETURN (SELECT w.body FROM public.business_waivers AS w WHERE w.tenant_id = v_tenant);
END;
$$;

-- The admin's to word. Waivers already signed keep the text they were signed on.
CREATE OR REPLACE FUNCTION public.business_waiver_set(p_body text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
  v_body text := public.client_file_text(p_body, 8000, 'The waiver', false);
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'admin') THEN
    RAISE EXCEPTION 'Only an admin can change the waiver' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_tenant_entitled(v_tenant) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  IF v_body = '' THEN
    DELETE FROM public.business_waivers AS w WHERE w.tenant_id = v_tenant;
    RETURN;
  END IF;
  IF char_length(v_body) < 20 THEN
    RAISE EXCEPTION 'Write the waiver''s full text' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.business_waivers (tenant_id, body) VALUES (v_tenant, v_body)
  ON CONFLICT (tenant_id) DO UPDATE SET body = EXCLUDED.body, updated_at = now();
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. The customer
-- ---------------------------------------------------------------------------

-- What each gym or coach has on file from them, and the waiver to sign.
CREATE OR REPLACE FUNCTION public.portal_intake()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('member_id', m.id, 'business', t.name, 'waiver', w.body,
                                        'intake', public.client_intake_json(m.id)) ORDER BY t.name, m.id)
    FROM public.members AS m
    JOIN public.tenants AS t ON t.id = m.tenant_id
    LEFT JOIN public.business_waivers AS w ON w.tenant_id = m.tenant_id
    WHERE m.user_id = v_user
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_intake_save(p_member_id uuid, p_parq jsonb, p_detail text DEFAULT NULL, p_waiver_name text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_member public.members;
BEGIN
  SELECT * INTO v_member FROM public.members AS m WHERE m.id = p_member_id AND m.user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Membership not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);
  PERFORM public.client_intake_write(v_member, p_parq, p_detail, p_waiver_name);
END;
$$;

-- Their goals and measurements with each gym or coach.
CREATE OR REPLACE FUNCTION public.portal_client_progress()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('member_id', m.id, 'business', t.name,
      'goals', public.client_goals_json(m.id),
      'measurements', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('measured_on', x.measured_on, 'what', x.what, 'value', x.value, 'unit', x.unit)
                         ORDER BY x.measured_on DESC, x.what)
        FROM public.client_measurements(m.id) AS x), '[]'::jsonb)) ORDER BY t.name, m.id)
    FROM public.members AS m JOIN public.tenants AS t ON t.id = m.tenant_id
    WHERE m.user_id = v_user
  ), '[]'::jsonb);
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Privileges
-- ---------------------------------------------------------------------------
DO $do$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN (
      'member_photos_cleanup', 'client_file_member', 'client_file_text', 'parq_clean', 'client_intake_json', 'client_measurements',
      'client_goals_json', 'client_intake_write',
      'member_file', 'member_file_flags', 'member_tags_set', 'member_note_save', 'member_injury_save', 'member_measurement_save',
      'member_goal_save', 'member_photo_add', 'member_file_delete', 'member_intake_save', 'member_clearance_set',
      'business_waiver_get', 'business_waiver_set', 'portal_intake', 'portal_intake_save', 'portal_client_progress')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    IF f.proname NOT LIKE 'client\_%' AND f.proname NOT IN ('member_photos_cleanup', 'parq_clean') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    END IF;
  END LOOP;
END
$do$;

COMMIT;
