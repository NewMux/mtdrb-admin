-- Workout programmes, and set details in the workout logger, for MTDRB Go.
--
--   * programmes: a business's own training plans, one document each: blocks of
--     weeks, the training days that repeat in each week, and what to do on each
--     day. Exercises are names, as in fitness_sets, so history and records match.
--   * programme_assignments: the programme a member follows (one at a time).
--   * programme_completions: the planned sessions done, in order. The next
--     session is the first one not done, so a missed week skips nothing.
--   * fitness_sets gains effort (RPE), a warm-up flag, a note, and the exercise
--     it replaced when the planned one was swapped.
--
-- Reading a programme and marking a session done are free for the customer: it
-- is their coach's service. Logging its sets in their own log is the personal
-- tracker (fitness_tracking_gate), as before.
--
-- Every table is closed. Staff use programme_* / member_programme* (trainer tier
-- + members.manage, fitness_staff_tenant()), customers portal_programme*.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE public.programmes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
  blocks jsonb NOT NULL CHECK (jsonb_typeof(blocks) = 'array'),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX programmes_tenant ON public.programmes (tenant_id, updated_at DESC);
CREATE INDEX programmes_created_by ON public.programmes (created_by);

CREATE TABLE public.programme_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  programme_id uuid NOT NULL REFERENCES public.programmes(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  starts_on date NOT NULL,
  ended_at timestamptz,
  assigned_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX programme_assignments_one_active ON public.programme_assignments (member_id) WHERE ended_at IS NULL;
CREATE INDEX programme_assignments_member ON public.programme_assignments (member_id);
CREATE INDEX programme_assignments_programme ON public.programme_assignments (programme_id);
CREATE INDEX programme_assignments_tenant ON public.programme_assignments (tenant_id);
CREATE INDEX programme_assignments_assigned_by ON public.programme_assignments (assigned_by);

CREATE TABLE public.programme_completions (
  assignment_id uuid NOT NULL REFERENCES public.programme_assignments(id) ON DELETE CASCADE,
  -- 0-based place in the whole plan; the primary key makes a double tap harmless.
  position integer NOT NULL CHECK (position BETWEEN 0 AND 9999),
  done_on date NOT NULL,
  day_name text NOT NULL DEFAULT '',
  workout_id uuid REFERENCES public.fitness_workouts(id) ON DELETE SET NULL,
  marked_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (assignment_id, position)
);
CREATE INDEX programme_completions_workout ON public.programme_completions (workout_id);
CREATE INDEX programme_completions_marked_by ON public.programme_completions (marked_by);

ALTER TABLE public.programmes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.programme_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.programme_completions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.programmes, public.programme_assignments, public.programme_completions
  FROM PUBLIC, anon, authenticated;

ALTER TABLE public.fitness_sets
  ADD COLUMN rpe numeric(3, 1) CHECK (rpe BETWEEN 1 AND 10),
  ADD COLUMN warmup boolean NOT NULL DEFAULT false,
  ADD COLUMN note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  ADD COLUMN swapped_from text CHECK (char_length(swapped_from) BETWEEN 1 AND 60);

-- ---------------------------------------------------------------------------
-- 2. The logger: the new set details (all optional, so older apps still work)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fitness_write_sets(p_workout_id uuid, p_sets jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_set jsonb;
  v_pos integer := 0;
  v_exercise text;
  v_reps numeric;
  v_weight numeric;
  v_rpe numeric;
  v_note text;
  v_swapped text;
BEGIN
  IF p_sets IS NULL OR jsonb_typeof(p_sets) <> 'array' OR jsonb_array_length(p_sets) = 0 THEN
    RAISE EXCEPTION 'Add at least one set' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_sets) > 100 THEN
    RAISE EXCEPTION 'A workout holds up to 100 sets' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.fitness_sets WHERE workout_id = p_workout_id;

  FOR v_set IN SELECT value FROM jsonb_array_elements(p_sets) LOOP
    v_pos := v_pos + 1;
    IF jsonb_typeof(v_set) <> 'object' THEN
      RAISE EXCEPTION 'Each set needs an exercise and reps' USING ERRCODE = '22023';
    END IF;
    v_exercise := btrim(COALESCE(v_set ->> 'exercise', ''));
    IF char_length(v_exercise) NOT BETWEEN 1 AND 60 THEN
      RAISE EXCEPTION 'Each set needs an exercise name (up to 60 characters)' USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(v_set -> 'reps') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Reps are a whole number from 1 to 1000' USING ERRCODE = '22023';
    END IF;
    v_reps := (v_set ->> 'reps')::numeric;
    IF v_reps <> trunc(v_reps) OR v_reps < 1 OR v_reps > 1000 THEN
      RAISE EXCEPTION 'Reps are a whole number from 1 to 1000' USING ERRCODE = '22023';
    END IF;
    IF COALESCE(jsonb_typeof(v_set -> 'weight_kg'), 'null') = 'null' THEN
      v_weight := NULL;
    ELSIF jsonb_typeof(v_set -> 'weight_kg') = 'number' THEN
      v_weight := round((v_set ->> 'weight_kg')::numeric, 2);
      IF v_weight < 0 OR v_weight > 1000 THEN
        RAISE EXCEPTION 'Weight is 0 to 1000 kg' USING ERRCODE = '22023';
      END IF;
    ELSE
      RAISE EXCEPTION 'Weight is 0 to 1000 kg' USING ERRCODE = '22023';
    END IF;
    IF COALESCE(jsonb_typeof(v_set -> 'rpe'), 'null') = 'null' THEN
      v_rpe := NULL;
    ELSIF jsonb_typeof(v_set -> 'rpe') = 'number' AND (v_set ->> 'rpe')::numeric BETWEEN 1 AND 10 THEN
      v_rpe := round((v_set ->> 'rpe')::numeric * 2) / 2;
    ELSE
      RAISE EXCEPTION 'Effort is 1 to 10' USING ERRCODE = '22023';
    END IF;
    v_note := btrim(COALESCE(v_set ->> 'note', ''));
    IF char_length(v_note) > 200 THEN
      RAISE EXCEPTION 'Keep a set''s note under 200 characters' USING ERRCODE = '22023';
    END IF;
    v_swapped := NULLIF(left(btrim(COALESCE(v_set ->> 'swapped_from', '')), 60), '');
    INSERT INTO public.fitness_sets (workout_id, position, exercise, reps, weight_kg, rpe, warmup, note, swapped_from)
    VALUES (p_workout_id, v_pos, v_exercise, v_reps::smallint, v_weight, v_rpe,
            COALESCE(v_set -> 'warmup' = 'true'::jsonb, false), v_note, v_swapped);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.fitness_workout_json(p_workout public.fitness_workouts, p_source text, p_editable boolean)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', p_workout.id,
    'day', p_workout.performed_on,
    'title', p_workout.title,
    'notes', p_workout.notes,
    'duration_min', p_workout.duration_min,
    'calories_burned', p_workout.calories_burned,
    'source', COALESCE(p_source, ''),
    'editable', p_editable,
    'sets', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'exercise', s.exercise, 'reps', s.reps, 'weight_kg', s.weight_kg,
        'rpe', s.rpe, 'warmup', s.warmup, 'note', s.note, 'swapped_from', s.swapped_from
      ) ORDER BY s.position)
      FROM public.fitness_sets AS s WHERE s.workout_id = p_workout.id
    ), '[]'::jsonb)
  );
$$;

-- As before, plus effort, warm-ups and the last note; a warm-up is never the best set.
CREATE OR REPLACE FUNCTION public.portal_exercise_history(p_exercise text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  RETURN public.fitness_exercise_history(
    p_exercise, v_user, ARRAY(SELECT m.id FROM public.members AS m WHERE m.user_id = v_user));
END;
$$;

CREATE OR REPLACE FUNCTION public.fitness_exercise_history(p_exercise text, p_user uuid, p_member_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name text := lower(btrim(COALESCE(p_exercise, '')));
BEGIN
  IF v_name = '' THEN
    RAISE EXCEPTION 'Name an exercise' USING ERRCODE = '22023';
  END IF;
  RETURN (
    WITH mine AS (
      SELECT w.id, w.performed_on, w.created_at, s.position, s.reps, s.weight_kg, s.rpe, s.warmup, s.note
      FROM public.fitness_sets AS s
      JOIN public.fitness_workouts AS w ON w.id = s.workout_id
      WHERE lower(s.exercise) = v_name
        AND (w.user_id = p_user OR w.member_id = ANY (p_member_ids))
    ),
    sessions AS (
      SELECT id, performed_on, created_at,
             jsonb_agg(jsonb_build_object('reps', reps, 'weight_kg', weight_kg, 'rpe', rpe, 'warmup', warmup) ORDER BY position) AS sets,
             max(weight_kg) FILTER (WHERE NOT warmup) AS top_kg
      FROM mine GROUP BY id, performed_on, created_at
      ORDER BY performed_on DESC, created_at DESC
      LIMIT 20
    )
    SELECT jsonb_build_object(
      'exercise', btrim(p_exercise),
      'best', (SELECT jsonb_build_object('reps', b.reps, 'weight_kg', b.weight_kg, 'day', b.performed_on)
               FROM mine AS b WHERE b.weight_kg IS NOT NULL AND NOT b.warmup
               ORDER BY b.weight_kg DESC, b.reps DESC, b.performed_on LIMIT 1),
      'last_note', (SELECT n.note FROM mine AS n WHERE n.note <> ''
                    ORDER BY n.performed_on DESC, n.created_at DESC, n.position DESC LIMIT 1),
      'sessions', COALESCE((SELECT jsonb_agg(jsonb_build_object('day', performed_on, 'sets', sets, 'top_kg', top_kg)
                                             ORDER BY performed_on DESC, created_at DESC) FROM sessions), '[]'::jsonb)
    )
  );
END;
$$;

-- The same for a trainer: the sessions logged with this member, and the member's
-- own only while they share them.
CREATE OR REPLACE FUNCTION public.member_exercise_history(p_member_id uuid, p_exercise text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
BEGIN
  RETURN public.fitness_exercise_history(
    p_exercise,
    (SELECT s.user_id FROM public.fitness_shares AS s WHERE s.member_id = v_member.id AND s.user_id = v_member.user_id),
    ARRAY[v_member.id]);
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Programmes: internal helpers
-- ---------------------------------------------------------------------------

-- A whole number inside a range, or NULL when the key is missing or null.
CREATE OR REPLACE FUNCTION public.programme_int(p_obj jsonb, p_key text, p_min integer, p_max integer, p_label text)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v numeric;
BEGIN
  IF COALESCE(jsonb_typeof(p_obj -> p_key), 'null') = 'null' THEN
    RETURN NULL;
  END IF;
  IF jsonb_typeof(p_obj -> p_key) = 'number' THEN
    v := (p_obj ->> p_key)::numeric;
    IF v = trunc(v) AND v BETWEEN p_min AND p_max THEN
      RETURN v::integer;
    END IF;
  END IF;
  RAISE EXCEPTION '% is % to %', p_label, p_min, p_max USING ERRCODE = '22023';
END;
$$;

-- Checks a programme's document and returns it with only the known fields:
-- [{"name", "weeks", "days": [{"name", "notes", "exercises": [{"name", "sets",
--   "reps_min", "reps_max", "weight_kg", "rpe", "rest_seconds", "tempo",
--   "superset", "notes"}]}]}]
CREATE OR REPLACE FUNCTION public.programme_clean(p_blocks jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_block jsonb;
  v_day jsonb;
  v_ex jsonb;
  v_blocks jsonb := '[]'::jsonb;
  v_days jsonb;
  v_exercises jsonb;
  v_name text;
  v_min integer;
  v_max integer;
  v_weight numeric;
  v_rpe numeric;
  v_total integer := 0;
  v_day_total integer := 0;
BEGIN
  IF p_blocks IS NULL OR jsonb_typeof(p_blocks) <> 'array' OR jsonb_array_length(p_blocks) NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'A programme has 1 to 12 blocks' USING ERRCODE = '22023';
  END IF;
  FOR v_block IN SELECT value FROM jsonb_array_elements(p_blocks) LOOP
    IF jsonb_typeof(v_block) <> 'object' OR COALESCE(jsonb_typeof(v_block -> 'days'), '') <> 'array'
       OR jsonb_array_length(v_block -> 'days') > 7 THEN
      RAISE EXCEPTION 'A block has up to 7 training days' USING ERRCODE = '22023';
    END IF;
    v_days := '[]'::jsonb;
    FOR v_day IN SELECT value FROM jsonb_array_elements(v_block -> 'days') LOOP
      v_day_total := v_day_total + 1;
      IF jsonb_typeof(v_day) <> 'object' OR COALESCE(jsonb_typeof(v_day -> 'exercises'), '') <> 'array'
         OR jsonb_array_length(v_day -> 'exercises') > 30 THEN
        RAISE EXCEPTION 'A training day has up to 30 exercises' USING ERRCODE = '22023';
      END IF;
      v_exercises := '[]'::jsonb;
      FOR v_ex IN SELECT value FROM jsonb_array_elements(v_day -> 'exercises') LOOP
        v_total := v_total + 1;
        v_name := btrim(COALESCE(v_ex ->> 'name', ''));
        IF jsonb_typeof(v_ex) <> 'object' OR char_length(v_name) NOT BETWEEN 1 AND 60 THEN
          RAISE EXCEPTION 'Each exercise needs a name (up to 60 characters)' USING ERRCODE = '22023';
        END IF;
        v_min := public.programme_int(v_ex, 'reps_min', 1, 1000, 'Reps');
        v_max := public.programme_int(v_ex, 'reps_max', 1, 1000, 'Reps');
        IF v_min > v_max THEN
          RAISE EXCEPTION 'The lower number of reps comes first' USING ERRCODE = '22023';
        END IF;
        v_weight := NULL;
        IF COALESCE(jsonb_typeof(v_ex -> 'weight_kg'), 'null') <> 'null' THEN
          IF jsonb_typeof(v_ex -> 'weight_kg') <> 'number' OR (v_ex ->> 'weight_kg')::numeric NOT BETWEEN 0 AND 1000 THEN
            RAISE EXCEPTION 'Weight is 0 to 1000 kg' USING ERRCODE = '22023';
          END IF;
          v_weight := round((v_ex ->> 'weight_kg')::numeric, 2);
        END IF;
        v_rpe := NULL;
        IF COALESCE(jsonb_typeof(v_ex -> 'rpe'), 'null') <> 'null' THEN
          IF jsonb_typeof(v_ex -> 'rpe') <> 'number' OR (v_ex ->> 'rpe')::numeric NOT BETWEEN 1 AND 10 THEN
            RAISE EXCEPTION 'Effort is 1 to 10' USING ERRCODE = '22023';
          END IF;
          v_rpe := round((v_ex ->> 'rpe')::numeric * 2) / 2;
        END IF;
        v_exercises := v_exercises || jsonb_build_object(
          'name', v_name,
          'sets', COALESCE(public.programme_int(v_ex, 'sets', 1, 20, 'Sets'), 3),
          'reps_min', v_min, 'reps_max', v_max, 'weight_kg', v_weight, 'rpe', v_rpe,
          'rest_seconds', public.programme_int(v_ex, 'rest_seconds', 0, 900, 'Rest in seconds'),
          'tempo', left(btrim(COALESCE(v_ex ->> 'tempo', '')), 12),
          'superset', left(btrim(COALESCE(v_ex ->> 'superset', '')), 4),
          'notes', left(btrim(COALESCE(v_ex ->> 'notes', '')), 300)
        );
      END LOOP;
      v_days := v_days || jsonb_build_object(
        'name', left(btrim(COALESCE(v_day ->> 'name', '')), 60),
        'notes', left(btrim(COALESCE(v_day ->> 'notes', '')), 300),
        'exercises', v_exercises);
    END LOOP;
    v_blocks := v_blocks || jsonb_build_object(
      'name', left(btrim(COALESCE(v_block ->> 'name', '')), 60),
      'weeks', COALESCE(public.programme_int(v_block, 'weeks', 1, 52, 'Weeks'), 1),
      'days', v_days);
  END LOOP;
  IF v_total > 300 OR v_day_total > 60 THEN
    RAISE EXCEPTION 'This programme is too long: split it into two' USING ERRCODE = '54000';
  END IF;
  RETURN v_blocks;
END;
$$;

-- Every planned session in order: block by block, each week's days repeated.
CREATE OR REPLACE FUNCTION public.programme_sequence(p_blocks jsonb)
RETURNS TABLE ("position" integer, week integer, block_index integer, day_index integer, day jsonb)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  WITH b AS (
    SELECT (e.ord - 1)::integer AS bi, e.value AS block, (e.value ->> 'weeks')::integer AS weeks,
           COALESCE(sum((e.value ->> 'weeks')::integer) OVER (ORDER BY e.ord ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)::integer AS before
    FROM jsonb_array_elements(p_blocks) WITH ORDINALITY AS e(value, ord)
  )
  SELECT (row_number() OVER (ORDER BY b.bi, w, d.ord) - 1)::integer, b.before + w, b.bi, (d.ord - 1)::integer, d.value
  FROM b
  CROSS JOIN LATERAL generate_series(1, b.weeks) AS w
  CROSS JOIN LATERAL jsonb_array_elements(b.block -> 'days') WITH ORDINALITY AS d(value, ord);
$$;

-- A member's running programme as both sides read it, or NULL.
CREATE OR REPLACE FUNCTION public.programme_state(p_member_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_a public.programme_assignments;
  v_p public.programmes;
  v_done integer;
  v_planned integer;
BEGIN
  SELECT * INTO v_a FROM public.programme_assignments AS a WHERE a.member_id = p_member_id AND a.ended_at IS NULL;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_p FROM public.programmes AS p WHERE p.id = v_a.programme_id;
  SELECT count(*) INTO v_done FROM public.programme_completions AS c WHERE c.assignment_id = v_a.id;
  SELECT count(*) INTO v_planned FROM public.programme_sequence(v_p.blocks);
  RETURN jsonb_build_object(
    'assignment_id', v_a.id,
    'member_id', v_a.member_id,
    'business', (SELECT t.name FROM public.tenants AS t WHERE t.id = v_a.tenant_id),
    'programme_id', v_p.id,
    'name', v_p.name,
    'description', v_p.description,
    'blocks', v_p.blocks,
    'starts_on', v_a.starts_on,
    'weeks', (SELECT COALESCE(sum((b ->> 'weeks')::integer), 0) FROM jsonb_array_elements(v_p.blocks) AS b),
    'done', v_done,
    'planned', v_planned,
    'finished', v_planned > 0 AND v_done >= v_planned,
    'next', (SELECT jsonb_build_object('position', s."position", 'week', s.week, 'block_index', s.block_index,
                                       'day_index', s.day_index, 'day', s.day)
             FROM public.programme_sequence(v_p.blocks) AS s WHERE s."position" = v_done),
    'history', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('position', c.position, 'day', c.done_on, 'name', c.day_name) ORDER BY c.position DESC)
      FROM (SELECT * FROM public.programme_completions AS x WHERE x.assignment_id = v_a.id ORDER BY x.position DESC LIMIT 10) AS c
    ), '[]'::jsonb)
  );
END;
$$;

-- Marks the next planned session done. p_position is the one on the caller's
-- screen: a repeat of one already done changes nothing.
CREATE OR REPLACE FUNCTION public.programme_mark(p_assignment public.programme_assignments, p_position integer, p_day date, p_workout_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_done integer;
  v_name text;
BEGIN
  PERFORM public.fitness_check_day(p_day);
  -- One mark at a time per assignment.
  PERFORM 1 FROM public.programme_assignments AS a WHERE a.id = p_assignment.id FOR UPDATE;
  SELECT count(*) INTO v_done FROM public.programme_completions AS c WHERE c.assignment_id = p_assignment.id;
  IF p_position IS NULL OR p_position < 0 OR p_position > v_done THEN
    RAISE EXCEPTION 'Finish the sessions before this one first' USING ERRCODE = '22023';
  END IF;
  IF p_position < v_done THEN
    RETURN;
  END IF;
  SELECT s.day ->> 'name' INTO v_name
  FROM public.programmes AS p, LATERAL public.programme_sequence(p.blocks) AS s
  WHERE p.id = p_assignment.programme_id AND s."position" = p_position;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This programme is finished' USING ERRCODE = '55000';
  END IF;
  INSERT INTO public.programme_completions (assignment_id, position, done_on, day_name, workout_id, marked_by)
  VALUES (p_assignment.id, p_position, p_day, COALESCE(v_name, ''), p_workout_id, (SELECT auth.uid()));
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Programmes: staff
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.programme_list()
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
    SELECT jsonb_agg(jsonb_build_object(
      'id', p.id, 'name', p.name, 'description', p.description, 'updated_at', p.updated_at,
      'weeks', (SELECT COALESCE(sum((b ->> 'weeks')::integer), 0) FROM jsonb_array_elements(p.blocks) AS b),
      'days', (SELECT COALESCE(sum(jsonb_array_length(b -> 'days')), 0) FROM jsonb_array_elements(p.blocks) AS b),
      'members', (SELECT count(*) FROM public.programme_assignments AS a WHERE a.programme_id = p.id AND a.ended_at IS NULL)
    ) ORDER BY p.updated_at DESC, p.name)
    FROM public.programmes AS p WHERE p.tenant_id = v_tenant AND p.archived_at IS NULL
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.programme_get(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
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
$$;

-- Creates (p_id NULL) or replaces a programme. People already on it follow the
-- new version from their next session.
CREATE OR REPLACE FUNCTION public.programme_save(p_id uuid, p_name text, p_description text, p_blocks jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
  v_name text := btrim(COALESCE(p_name, ''));
  v_blocks jsonb;
  v_id uuid;
BEGIN
  IF NOT public.is_tenant_entitled(v_tenant) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  IF char_length(v_name) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Name the programme (up to 80 characters)' USING ERRCODE = '22023';
  END IF;
  IF char_length(btrim(COALESCE(p_description, ''))) > 500 THEN
    RAISE EXCEPTION 'Keep the description under 500 characters' USING ERRCODE = '22023';
  END IF;
  v_blocks := public.programme_clean(p_blocks);
  PERFORM public.fitness_rate_limit(v_tenant::text);
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM public.programmes AS p WHERE p.tenant_id = v_tenant AND p.archived_at IS NULL) >= 300 THEN
      RAISE EXCEPTION 'A business holds up to 300 programmes. Archive some first' USING ERRCODE = '54000';
    END IF;
    INSERT INTO public.programmes (tenant_id, name, description, blocks, created_by)
    VALUES (v_tenant, v_name, btrim(COALESCE(p_description, '')), v_blocks, (SELECT auth.uid()))
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.programmes AS p
    SET name = v_name, description = btrim(COALESCE(p_description, '')), blocks = v_blocks,
        archived_at = NULL, updated_at = now()
    WHERE p.id = p_id AND p.tenant_id = v_tenant
    RETURNING p.id INTO v_id;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'Programme not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  RETURN v_id;
END;
$$;

-- Takes a programme off the list. People on it keep following it.
CREATE OR REPLACE FUNCTION public.programme_archive(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
BEGIN
  UPDATE public.programmes AS p SET archived_at = COALESCE(p.archived_at, now()) WHERE p.id = p_id AND p.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Programme not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- Puts a member on a programme, in place of the one they were following.
CREATE OR REPLACE FUNCTION public.programme_assign(p_programme_id uuid, p_member_id uuid, p_starts_on date)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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
$$;

CREATE OR REPLACE FUNCTION public.programme_unassign(p_member_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
BEGIN
  UPDATE public.programme_assignments AS a SET ended_at = now() WHERE a.member_id = v_member.id AND a.ended_at IS NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.member_programme(p_member_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
BEGIN
  RETURN public.programme_state(v_member.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.member_programme_done(p_member_id uuid, p_position integer, p_day date, p_workout_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
  v_a public.programme_assignments;
BEGIN
  IF NOT public.is_tenant_entitled(v_member.tenant_id) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_a FROM public.programme_assignments AS a WHERE a.member_id = v_member.id AND a.ended_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This client is not on a programme' USING ERRCODE = 'P0002';
  END IF;
  IF p_workout_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.fitness_workouts AS w WHERE w.id = p_workout_id AND w.member_id = v_member.id
  ) THEN
    RAISE EXCEPTION 'Workout not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.programme_mark(v_a, p_position, p_day, p_workout_id);
  RETURN public.programme_state(v_member.id);
END;
$$;

-- Takes back the last session marked done.
CREATE OR REPLACE FUNCTION public.member_programme_undo(p_member_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
BEGIN
  DELETE FROM public.programme_completions AS c
  USING public.programme_assignments AS a
  WHERE a.id = c.assignment_id AND a.member_id = v_member.id AND a.ended_at IS NULL
    AND c.position = (SELECT max(x.position) FROM public.programme_completions AS x WHERE x.assignment_id = a.id);
  RETURN public.programme_state(v_member.id);
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Programmes: the customer
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.portal_programmes()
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
    SELECT jsonb_agg(x.s ORDER BY x.created_at DESC)
    FROM (
      SELECT public.programme_state(m.id) AS s, a.created_at
      FROM public.members AS m
      JOIN public.programme_assignments AS a ON a.member_id = m.id AND a.ended_at IS NULL
      WHERE m.user_id = v_user
    ) AS x
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_programme_done(p_assignment_id uuid, p_position integer, p_day date, p_workout_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_a public.programme_assignments;
BEGIN
  SELECT a.* INTO v_a FROM public.programme_assignments AS a
  JOIN public.members AS m ON m.id = a.member_id
  WHERE a.id = p_assignment_id AND a.ended_at IS NULL AND m.user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Programme not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_workout_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.fitness_workouts AS w WHERE w.id = p_workout_id AND w.user_id = v_user
  ) THEN
    RAISE EXCEPTION 'Workout not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);
  PERFORM public.programme_mark(v_a, p_position, p_day, p_workout_id);
  RETURN public.programme_state(v_a.member_id);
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
    SELECT p.oid::regprocedure AS sig, p.proname
    FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname IN (
        'fitness_exercise_history', 'programme_int', 'programme_clean', 'programme_sequence', 'programme_state', 'programme_mark',
        'member_exercise_history', 'programme_list', 'programme_get', 'programme_save', 'programme_archive', 'programme_assign',
        'programme_unassign', 'member_programme', 'member_programme_done', 'member_programme_undo',
        'portal_programmes', 'portal_programme_done')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    IF f.proname NOT IN ('fitness_exercise_history', 'programme_int', 'programme_clean', 'programme_sequence', 'programme_state', 'programme_mark') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    END IF;
  END LOOP;
END
$do$;

COMMIT;
