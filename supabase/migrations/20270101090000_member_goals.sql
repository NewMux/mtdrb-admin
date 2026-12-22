-- Member goals and progress for staff.
--
-- Until now a gym's record of what a member is working towards was two
-- inconsistent intake fields in members.metadata (Add Member wrote
-- primary_goals, Edit Member and the table read fitness_goal), with no way to
-- follow it. This adds the business's own record, owned by the tenant:
--
--   * member_main_goals: one active goal per member (lose weight, gain muscle,
--     maintain, get stronger, endurance, flexibility, general fitness, rehab,
--     sport) with a start and target weight, a target date and a weekly
--     sessions target. Changing the goal type closes the old one as
--     'replaced'; staff can also mark one achieved or abandoned, so the history
--     stays.
--   * member_body_checks: weigh-ins and body composition the business takes
--     (weight, body fat, muscle mass, waist; manual or an InBody print-out),
--     one row a day.
--   * member_main_goal_save / member_main_goal_close / member_body_check_save /
--     member_body_check_delete: the only writers. Trainer tier plus
--     members.manage (fitness_staff_member), an entitled business, and the
--     fitness rate limit, like member_workout_save.
--   * member_progress: the goal with how it is going (start -> current ->
--     target, on track or behind), the measurements and sessions a week against
--     the target. member_main_goal_summary: the dashboard's members-by-goal counts.
--   * portal_member_goals: the linked customer reads the goals and
--     measurements their businesses keep for them in MTDRB Go, as they read the
--     sessions a trainer logs.
--   * member_fitness (the shared view of the customer's own log) gains the
--     customer's profile summary (age, never the birth date), their own goal
--     and targets, and how that goal is going, only while fitness_shares holds.
--   * The intake goals in members.metadata become each member's first goal, and
--     member_main_goal_import does the same for members added by CSV import.
--
-- Rules kept:
--   * Staff write only through the functions; the browser can read the two
--     tables for its own business (the members list filters by goal) and a
--     RESTRICTIVE policy narrows that to members.manage, like the training log.
--   * Progress describes, it never rewards: nothing here earns XP, a badge or
--     a streak, and the customer's XP never reads these tables.
--   * A loss target faster than 1 kg (or 1% of body weight) a week, or a gain
--     faster than 0.5% a week, is refused: the same safe limits as the
--     customer's own goal (fitness_targets).
--   * Values are stored in English; the apps translate their labels. Weights
--     are kg.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.member_main_goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  goal_type text NOT NULL CHECK (goal_type IN (
    'lose_weight', 'gain_muscle', 'maintain', 'get_stronger', 'endurance',
    'flexibility', 'general_fitness', 'rehab', 'sport'
  )),
  start_weight_kg numeric(5, 2) CHECK (start_weight_kg BETWEEN 30 AND 300),
  target_weight_kg numeric(5, 2) CHECK (target_weight_kg BETWEEN 30 AND 300),
  target_date date,
  weekly_sessions_target smallint CHECK (weekly_sessions_target BETWEEN 1 AND 14),
  -- The linked customer sees the note in MTDRB Go (the screens say so).
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 500),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'achieved', 'abandoned', 'replaced')),
  started_on date NOT NULL DEFAULT current_date,
  ended_on date,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT member_main_goals_open_or_closed CHECK ((status = 'active') = (ended_on IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS member_main_goals_one_active ON public.member_main_goals (member_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS member_main_goals_member ON public.member_main_goals (member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS member_main_goals_tenant ON public.member_main_goals (tenant_id, status, goal_type);
CREATE INDEX IF NOT EXISTS member_main_goals_created_by ON public.member_main_goals (created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS member_main_goals_updated_by ON public.member_main_goals (updated_by) WHERE updated_by IS NOT NULL;

-- Weigh-ins and body composition live with the client file's readings
-- (member_measurements, 20261228090000_client_file.sql: one row per thing measured
-- and day), so what a coach records in MTDRB Go and what staff record here are one
-- record. The day's source and note go on its rows; the app's own saves leave them be.
ALTER TABLE public.member_measurements
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'inbody')),
  ADD COLUMN IF NOT EXISTS note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  ADD COLUMN IF NOT EXISTS recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS member_measurements_recorded_by ON public.member_measurements (recorded_by) WHERE recorded_by IS NOT NULL;

-- One row a day: the four readings the goal screens use. Its id is one of the day's
-- rows, which is what member_body_check_delete() is given. For the functions below
-- only: member_measurements is closed to the browser.
CREATE OR REPLACE VIEW public.member_body_checks WITH (security_invoker = true) AS
SELECT (array_agg(m.id ORDER BY m.created_at, m.id))[1] AS id,
       m.tenant_id, m.member_id, m.measured_on,
       (max(m.value) FILTER (WHERE lower(m.what) = 'weight'))::numeric(5, 2) AS weight_kg,
       (max(m.value) FILTER (WHERE lower(m.what) = 'body_fat'))::numeric(4, 1) AS body_fat_pct,
       (max(m.value) FILTER (WHERE lower(m.what) = 'muscle mass'))::numeric(5, 2) AS muscle_mass_kg,
       (max(m.value) FILTER (WHERE lower(m.what) = 'waist'))::numeric(4, 1) AS waist_cm,
       CASE WHEN bool_or(m.source = 'inbody') THEN 'inbody' ELSE 'manual' END AS source,
       max(m.note) AS note
FROM public.member_measurements AS m
WHERE (lower(m.what), m.unit) IN (('weight', 'kg'), ('body_fat', '%'), ('muscle mass', 'kg'), ('waist', 'cm'))
GROUP BY m.tenant_id, m.member_id, m.measured_on;
REVOKE ALL ON TABLE public.member_body_checks FROM PUBLIC, anon, authenticated;

ALTER TABLE public.member_main_goals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.member_main_goals FROM PUBLIC, anon, authenticated;
-- Read-only for the business's own staff (the members list filters by goal);
-- every write goes through the member_* functions below.
GRANT SELECT ON TABLE public.member_main_goals TO authenticated;

DROP POLICY IF EXISTS member_main_goals_select_staff ON public.member_main_goals;
CREATE POLICY member_main_goals_select_staff ON public.member_main_goals FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id())
         AND (SELECT public.has_tenant_role(public.get_user_tenant_id(), 'trainer')));
DROP POLICY IF EXISTS member_main_goals_perm_sel ON public.member_main_goals;
CREATE POLICY member_main_goals_perm_sel ON public.member_main_goals AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.has_permission(public.get_user_tenant_id(), 'members.manage')));

-- ---------------------------------------------------------------------------
-- 2. Internal helpers (no one can call these directly)
-- ---------------------------------------------------------------------------

-- Today in the business's own time zone (Settings -> General), so a goal set
-- late in the evening in Riyadh does not start tomorrow.
CREATE OR REPLACE FUNCTION public.member_goals_today(p_tenant uuid)
RETURNS date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (now() AT TIME ZONE public.fitness_time_zone(
           (SELECT gs.metadata #>> '{general,timezone}' FROM public.gym_settings AS gs WHERE gs.tenant_id = p_tenant)))::date;
$$;

-- The days a member trained between two dates: a session the business logged,
-- a check-in at the door (in the business's time zone) and, while the customer
-- shares their log (p_with_own), a workout they logged themselves.
CREATE OR REPLACE FUNCTION public.member_goals_session_days(p_member public.members, p_from date, p_to date, p_with_own boolean)
RETURNS SETOF date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH zone AS (
    SELECT public.fitness_time_zone((SELECT gs.metadata #>> '{general,timezone}'
                                     FROM public.gym_settings AS gs WHERE gs.tenant_id = p_member.tenant_id)) AS tz
  )
  SELECT w.performed_on FROM public.fitness_workouts AS w
  WHERE w.member_id = p_member.id AND w.performed_on BETWEEN p_from AND p_to
  UNION
  SELECT w.performed_on FROM public.fitness_workouts AS w
  WHERE p_with_own AND p_member.user_id IS NOT NULL AND w.user_id = p_member.user_id
    AND w.performed_on BETWEEN p_from AND p_to
  UNION
  SELECT d FROM (
    SELECT (a.occurred_at AT TIME ZONE z.tz)::date AS d
    FROM public.attendance_events AS a, zone AS z
    WHERE a.member_id = p_member.id AND a.tenant_id = p_member.tenant_id
      AND a.status = 'accepted' AND a.direction IN ('check_in', 'access')
      AND a.occurred_at >= (p_from - 1)::timestamp AT TIME ZONE 'UTC'
      AND a.occurred_at < (p_to + 2)::timestamp AT TIME ZONE 'UTC'
  ) AS v
  WHERE v.d BETWEEN p_from AND p_to;
$$;

-- Whether the customer behind a membership shares their own log with it.
CREATE OR REPLACE FUNCTION public.member_goals_shared(p_member public.members)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_member.user_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.fitness_shares AS s WHERE s.member_id = p_member.id AND s.user_id = p_member.user_id
  );
$$;

-- Checks a goal. Raises with an English message (the apps translate known
-- ones) when something is wrong; p_start is the starting weight the goal will
-- have, p_current the latest weigh-in of a goal already under way (the pace is
-- what is left to lose or gain, not the whole goal; NULL means p_start), p_today
-- the business's today.
CREATE OR REPLACE FUNCTION public.member_goals_check(
  p_goal_type text, p_start numeric, p_current numeric, p_target numeric, p_target_date date, p_sessions integer,
  p_notes text, p_today date, p_target_date_changed boolean
)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_from numeric := COALESCE(p_current, p_start);
  v_rate numeric;
BEGIN
  IF p_goal_type IS NULL OR p_goal_type NOT IN ('lose_weight', 'gain_muscle', 'maintain', 'get_stronger', 'endurance',
                                                'flexibility', 'general_fitness', 'rehab', 'sport') THEN
    RAISE EXCEPTION 'Pick a goal' USING ERRCODE = '22023';
  END IF;
  IF (p_start IS NOT NULL AND (p_start < 30 OR p_start > 300)) OR (p_target IS NOT NULL AND (p_target < 30 OR p_target > 300)) THEN
    RAISE EXCEPTION 'Weight is 30 to 300 kg' USING ERRCODE = '22023';
  END IF;
  IF p_sessions IS NOT NULL AND (p_sessions < 1 OR p_sessions > 14) THEN
    RAISE EXCEPTION 'Sessions a week is 1 to 14' USING ERRCODE = '22023';
  END IF;
  IF char_length(COALESCE(p_notes, '')) > 500 THEN
    RAISE EXCEPTION 'A note is up to 500 characters' USING ERRCODE = '22023';
  END IF;
  -- A date already set may have passed (the goal is then behind); a new one is ahead.
  IF p_target_date IS NOT NULL AND p_target_date_changed
     AND (p_target_date <= p_today OR p_target_date > p_today + 1826) THEN
    RAISE EXCEPTION 'Pick a target date within the next five years' USING ERRCODE = '22023';
  END IF;
  IF p_start IS NOT NULL AND p_target IS NOT NULL THEN
    IF p_goal_type = 'lose_weight' AND p_target >= p_start THEN
      RAISE EXCEPTION 'A weight-loss target is below the starting weight' USING ERRCODE = '22023';
    END IF;
    IF p_goal_type = 'gain_muscle' AND p_target <= p_start THEN
      RAISE EXCEPTION 'A muscle-gain target is above the starting weight' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- The customer's own safe limits (fitness_targets): lose at most 1 kg and
  -- 1% of body weight a week, gain at most 0.5% a week.
  IF v_from IS NOT NULL AND p_target IS NOT NULL AND p_target_date IS NOT NULL AND p_target_date_changed
     AND p_goal_type IN ('lose_weight', 'gain_muscle') THEN
    v_rate := CASE WHEN p_goal_type = 'lose_weight' THEN v_from - p_target ELSE p_target - v_from END
              / ((p_target_date - p_today) / 7.0);
    IF p_goal_type = 'lose_weight' AND v_rate > least(1.0, 0.01 * v_from) + 0.005 THEN
      RAISE EXCEPTION 'That pace is faster than is safe (at most % kg a week); pick a later target date',
        round(least(1.0, 0.01 * v_from), 1) USING ERRCODE = '22023';
    END IF;
    IF p_goal_type = 'gain_muscle' AND v_rate > 0.005 * v_from + 0.005 THEN
      RAISE EXCEPTION 'That pace is faster than is safe (at most % kg a week); pick a later target date',
        round(0.005 * v_from, 2) USING ERRCODE = '22023';
    END IF;
  END IF;
END;
$$;

-- How a goal is going, as staff and the customer see it. Never a reward.
--   kind: 'weight' (lose_weight / gain_muscle with a target weight), else
--     'sessions' (a weekly sessions target), else 'none'.
--   weight: start_kg (the goal's start weight, else its first weigh-in),
--     current_kg / current_on (the latest weigh-in since the goal started),
--     target_kg, change_kg, remaining_kg, percent (0-100 from start to
--     target), expected_percent (where a straight line to the target date
--     would be today), rate_kg_week (after two weeks of weigh-ins) and
--     projected_date (when moving towards the target at that rate).
--   sessions: average_sessions over the complete weeks since the goal
--     started (at most the last four) and weeks_counted.
--   status: reached, on_track, behind, moving_away or not_enough_data (NULL
--     for kind 'none').
-- Rules: a weight goal is on track while its percent is no more than 10
-- points under the straight line to the target date (without a date: while
-- it moves the right way), behind otherwise or once the date has passed, and
-- moving away after half a kilo the wrong way. A sessions goal is on track at
-- 75% of its weekly target or more.
CREATE OR REPLACE FUNCTION public.member_goals_progress(p_goal public.member_main_goals, p_today date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members;
  v_kind text;
  v_start numeric;
  v_start_on date;
  v_current numeric;
  v_current_on date;
  v_change numeric;
  v_remaining numeric;
  v_percent integer;
  v_expected integer;
  v_rate numeric;
  v_projected date;
  v_status text;
  v_toward numeric;
  v_first_week date;
  v_last_week date;
  v_weeks integer;
  v_avg numeric;
BEGIN
  IF p_goal.id IS NULL THEN
    RETURN NULL;
  END IF;
  -- An ended goal is read as of the day it ended: what came later is not its progress.
  p_today := least(p_today, COALESCE(p_goal.ended_on, p_today));
  v_kind := CASE
    WHEN p_goal.goal_type IN ('lose_weight', 'gain_muscle') AND p_goal.target_weight_kg IS NOT NULL THEN 'weight'
    WHEN p_goal.weekly_sessions_target IS NOT NULL THEN 'sessions'
    ELSE 'none' END;

  IF p_goal.status = 'achieved' THEN
    v_status := 'reached';
  END IF;

  IF v_kind = 'weight' THEN
    SELECT m.weight_kg, m.measured_on INTO v_current, v_current_on
    FROM public.member_body_checks AS m
    WHERE m.member_id = p_goal.member_id AND m.weight_kg IS NOT NULL
      AND m.measured_on >= p_goal.started_on AND m.measured_on <= p_today
    ORDER BY m.measured_on DESC LIMIT 1;
    IF p_goal.start_weight_kg IS NOT NULL THEN
      v_start := p_goal.start_weight_kg; v_start_on := p_goal.started_on;
    ELSE
      SELECT m.weight_kg, m.measured_on INTO v_start, v_start_on
      FROM public.member_body_checks AS m
      WHERE m.member_id = p_goal.member_id AND m.weight_kg IS NOT NULL
        AND m.measured_on >= p_goal.started_on AND m.measured_on <= p_today
      ORDER BY m.measured_on LIMIT 1;
    END IF;

    IF v_current IS NOT NULL AND v_start IS NOT NULL THEN
      v_change := v_current - v_start;
      v_remaining := p_goal.target_weight_kg - v_current;
      IF v_start <> p_goal.target_weight_kg THEN
        v_percent := least(100, greatest(0, round(100 * (v_start - v_current) / (v_start - p_goal.target_weight_kg))))::integer;
      END IF;
      IF v_current_on - v_start_on >= 14 THEN
        v_rate := round(v_change / ((v_current_on - v_start_on) / 7.0), 2);
        IF v_rate <> 0 AND sign(v_rate) = sign(v_remaining) THEN
          v_projected := v_current_on + ceil(abs(v_remaining) / abs(v_rate) * 7)::integer;
          -- Not when it is years away, or already past without a newer weigh-in.
          IF v_projected > p_today + 1826 OR v_projected <= p_today THEN v_projected := NULL; END IF;
        END IF;
      END IF;
    END IF;
    IF p_goal.target_date IS NOT NULL AND p_goal.target_date > p_goal.started_on THEN
      v_expected := least(100, greatest(0, round(100.0 * (p_today - p_goal.started_on) / (p_goal.target_date - p_goal.started_on))))::integer;
    END IF;

    -- How far it moved towards the target (negative: the wrong way).
    v_toward := CASE WHEN p_goal.goal_type = 'lose_weight' THEN -v_change ELSE v_change END;
    IF v_status IS NULL THEN
      v_status := CASE
        WHEN v_current IS NOT NULL AND ((p_goal.goal_type = 'lose_weight' AND v_current <= p_goal.target_weight_kg)
                                     OR (p_goal.goal_type = 'gain_muscle' AND v_current >= p_goal.target_weight_kg)) THEN 'reached'
        WHEN v_current IS NULL OR v_start IS NULL OR v_current_on <= v_start_on THEN
          CASE WHEN p_goal.target_date IS NOT NULL AND p_today > p_goal.target_date THEN 'behind' ELSE 'not_enough_data' END
        WHEN v_toward <= -0.5 THEN 'moving_away'
        WHEN p_goal.target_date IS NOT NULL AND p_today > p_goal.target_date THEN 'behind'
        WHEN v_expected IS NOT NULL THEN CASE WHEN v_percent >= v_expected - 10 THEN 'on_track' ELSE 'behind' END
        WHEN v_toward >= 0.1 THEN 'on_track'
        WHEN p_today - p_goal.started_on >= 28 THEN 'behind'
        ELSE 'not_enough_data' END;
    END IF;
  ELSIF v_kind = 'sessions' THEN
    -- Whole Monday-to-Sunday weeks since the goal started, the last four.
    v_first_week := date_trunc('week', p_goal.started_on)::date;
    IF v_first_week < p_goal.started_on THEN v_first_week := v_first_week + 7; END IF;
    v_last_week := date_trunc('week', p_today)::date - 7;
    v_first_week := greatest(v_first_week, v_last_week - 21);
    v_weeks := CASE WHEN v_last_week >= v_first_week THEN (v_last_week - v_first_week) / 7 + 1 ELSE 0 END;
    IF v_weeks > 0 THEN
      SELECT * INTO v_member FROM public.members AS m WHERE m.id = p_goal.member_id;
      SELECT round(count(*)::numeric / v_weeks, 1) INTO v_avg
      FROM public.member_goals_session_days(v_member, v_first_week, v_last_week + 6, public.member_goals_shared(v_member));
    END IF;
    IF v_status IS NULL THEN
      v_status := CASE WHEN v_weeks = 0 THEN 'not_enough_data'
                       WHEN v_avg >= 0.75 * p_goal.weekly_sessions_target THEN 'on_track'
                       ELSE 'behind' END;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'kind', v_kind,
    'status', CASE WHEN v_kind = 'none' AND p_goal.status <> 'achieved' THEN NULL ELSE v_status END,
    'start_kg', v_start,
    'current_kg', v_current,
    'current_on', v_current_on,
    'target_kg', p_goal.target_weight_kg,
    'change_kg', v_change,
    'remaining_kg', v_remaining,
    'percent', v_percent,
    'expected_percent', v_expected,
    'rate_kg_week', v_rate,
    'projected_date', v_projected,
    'average_sessions', v_avg,
    'weeks_counted', COALESCE(v_weeks, 0)
  );
END;
$$;

-- A goal as the apps read it, with its progress.
CREATE OR REPLACE FUNCTION public.member_goals_json(p_goal public.member_main_goals, p_today date)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN p_goal.id IS NULL THEN NULL ELSE jsonb_build_object(
    'id', p_goal.id,
    'goal_type', p_goal.goal_type,
    'start_weight_kg', p_goal.start_weight_kg,
    'target_weight_kg', p_goal.target_weight_kg,
    'target_date', p_goal.target_date,
    'weekly_sessions_target', p_goal.weekly_sessions_target,
    'notes', p_goal.notes,
    'status', p_goal.status,
    'started_on', p_goal.started_on,
    'ended_on', p_goal.ended_on,
    'updated_at', p_goal.updated_at,
    'progress', CASE WHEN p_goal.status IN ('active', 'achieved') THEN public.member_goals_progress(p_goal, p_today) END
  ) END;
$$;

CREATE OR REPLACE FUNCTION public.member_goals_measurement_json(p_row public.member_body_checks)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', p_row.id,
    'day', p_row.measured_on,
    'weight_kg', p_row.weight_kg,
    'body_fat_pct', p_row.body_fat_pct,
    'muscle_mass_kg', p_row.muscle_mass_kg,
    'waist_cm', p_row.waist_cm,
    'source', p_row.source,
    'note', p_row.note
  );
$$;

-- A member's goals, measurements and sessions, for member_progress and
-- portal_member_goals (the same facts on both sides).
CREATE OR REPLACE FUNCTION public.member_goals_view(p_member public.members)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_today date := public.member_goals_today(p_member.tenant_id);
  v_shared boolean := public.member_goals_shared(p_member);
  v_goal public.member_main_goals;
  v_week date := date_trunc('week', v_today)::date;
BEGIN
  SELECT * INTO v_goal FROM public.member_main_goals AS g WHERE g.member_id = p_member.id AND g.status = 'active';
  RETURN jsonb_build_object(
    'today', v_today,
    'goal', public.member_goals_json(v_goal, v_today),
    'history', COALESCE((
      SELECT jsonb_agg(public.member_goals_json(h, v_today) ORDER BY h.ended_on DESC, h.created_at DESC)
      FROM (SELECT * FROM public.member_main_goals AS g
            WHERE g.member_id = p_member.id AND g.status <> 'active'
            ORDER BY g.ended_on DESC, g.created_at DESC LIMIT 20) AS h
    ), '[]'::jsonb),
    -- Newest first; a year and a half of weekly weigh-ins.
    'measurements', COALESCE((
      SELECT jsonb_agg(public.member_goals_measurement_json(x) ORDER BY x.measured_on DESC)
      FROM (SELECT * FROM public.member_body_checks AS m
            WHERE m.member_id = p_member.id ORDER BY m.measured_on DESC LIMIT 80) AS x
    ), '[]'::jsonb),
    'week', jsonb_build_object(
      'start', v_week,
      'sessions', (SELECT count(*) FROM public.member_goals_session_days(p_member, v_week, v_today, v_shared)),
      'target', v_goal.weekly_sessions_target
    ),
    -- Sessions in each of the last eight weeks, oldest first (this week last).
    'weeks', (
      SELECT jsonb_agg(jsonb_build_object('start', w.s, 'sessions', (
        SELECT count(*) FROM public.member_goals_session_days(p_member, w.s, least(w.s + 6, v_today), v_shared)
      )) ORDER BY w.s)
      FROM (SELECT (v_week - 7 * n)::date AS s FROM generate_series(0, 7) AS n) AS w
    )
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Staff: read and write (trainer tier + members.manage)
-- ---------------------------------------------------------------------------

-- A member's goal, history, measurements and sessions a week.
CREATE OR REPLACE FUNCTION public.member_progress(p_member_id uuid)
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
    'linked', v_member.user_id IS NOT NULL,
    'shared', public.member_goals_shared(v_member)
  ) || public.member_goals_view(v_member);
END;
$$;

-- Sets the member's goal. The same goal type updates the active goal; another
-- type closes it as 'replaced' and starts a new one today. Without a starting
-- weight, a new goal starts from the latest weigh-in of the last 30 days.
-- p_start_weight_kg NULL keeps an existing goal's starting weight.
CREATE OR REPLACE FUNCTION public.member_main_goal_save(
  p_member_id uuid,
  p_goal_type text,
  p_target_weight_kg numeric DEFAULT NULL,
  p_target_date date DEFAULT NULL,
  p_weekly_sessions_target integer DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_start_weight_kg numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
  v_today date;
  v_active public.member_main_goals;
  v_start numeric;
  v_current numeric;
  v_row public.member_main_goals;
  v_same boolean;
BEGIN
  IF NOT public.is_tenant_entitled(v_member.tenant_id) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  v_today := public.member_goals_today(v_member.tenant_id);
  -- One goal change at a time per member.
  PERFORM 1 FROM public.members AS m WHERE m.id = v_member.id FOR UPDATE;
  SELECT * INTO v_active FROM public.member_main_goals AS g WHERE g.member_id = v_member.id AND g.status = 'active';
  v_same := v_active.id IS NOT NULL AND v_active.goal_type = p_goal_type;

  v_start := COALESCE(p_start_weight_kg, CASE WHEN v_same THEN v_active.start_weight_kg END);
  IF v_start IS NULL AND NOT v_same THEN
    SELECT m.weight_kg INTO v_start FROM public.member_body_checks AS m
    WHERE m.member_id = v_member.id AND m.weight_kg IS NOT NULL AND m.measured_on BETWEEN v_today - 30 AND v_today
    ORDER BY m.measured_on DESC LIMIT 1;
  END IF;
  IF v_same THEN
    SELECT m.weight_kg INTO v_current FROM public.member_body_checks AS m
    WHERE m.member_id = v_member.id AND m.weight_kg IS NOT NULL AND m.measured_on BETWEEN v_active.started_on AND v_today
    ORDER BY m.measured_on DESC LIMIT 1;
  END IF;
  PERFORM public.member_goals_check(
    p_goal_type, v_start, v_current, p_target_weight_kg, p_target_date, p_weekly_sessions_target, p_notes, v_today,
    NOT v_same OR p_target_date IS DISTINCT FROM v_active.target_date
      OR p_target_weight_kg IS DISTINCT FROM v_active.target_weight_kg OR v_start IS DISTINCT FROM v_active.start_weight_kg
  );
  PERFORM public.fitness_rate_limit(v_member.tenant_id::text);

  IF v_same THEN
    UPDATE public.member_main_goals AS g
    SET start_weight_kg = v_start, target_weight_kg = p_target_weight_kg, target_date = p_target_date,
        weekly_sessions_target = p_weekly_sessions_target, notes = btrim(COALESCE(p_notes, '')),
        updated_by = (SELECT auth.uid()), updated_at = now()
    WHERE g.id = v_active.id
    RETURNING * INTO v_row;
  ELSE
    IF v_active.id IS NOT NULL THEN
      UPDATE public.member_main_goals AS g
      SET status = 'replaced', ended_on = v_today, updated_by = (SELECT auth.uid()), updated_at = now()
      WHERE g.id = v_active.id;
    END IF;
    INSERT INTO public.member_main_goals (tenant_id, member_id, goal_type, start_weight_kg, target_weight_kg, target_date,
                                     weekly_sessions_target, notes, started_on, created_by, updated_by)
    VALUES (v_member.tenant_id, v_member.id, p_goal_type, v_start, p_target_weight_kg, p_target_date,
            p_weekly_sessions_target, btrim(COALESCE(p_notes, '')), v_today, (SELECT auth.uid()), (SELECT auth.uid()))
    RETURNING * INTO v_row;
  END IF;
  RETURN public.member_goals_json(v_row, v_today);
END;
$$;

-- Ends the active goal: achieved or abandoned. The history keeps it.
CREATE OR REPLACE FUNCTION public.member_main_goal_close(p_member_id uuid, p_status text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
  v_today date;
  v_row public.member_main_goals;
BEGIN
  IF NOT public.is_tenant_entitled(v_member.tenant_id) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('achieved', 'abandoned') THEN
    RAISE EXCEPTION 'A goal ends as achieved or abandoned' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fitness_rate_limit(v_member.tenant_id::text);
  v_today := public.member_goals_today(v_member.tenant_id);
  -- One goal change at a time per member, as in member_main_goal_save.
  PERFORM 1 FROM public.members AS m WHERE m.id = v_member.id FOR UPDATE;
  UPDATE public.member_main_goals AS g
  SET status = p_status, ended_on = v_today, updated_by = (SELECT auth.uid()), updated_at = now()
  WHERE g.member_id = v_member.id AND g.status = 'active'
  RETURNING * INTO v_row;
  IF v_row.id IS NULL THEN
    RAISE EXCEPTION 'This member has no active goal' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.member_goals_json(v_row, v_today);
END;
$$;

-- Records (or corrects) the day's measurements. A NULL leaves that value empty.
CREATE OR REPLACE FUNCTION public.member_body_check_save(
  p_member_id uuid,
  p_day date,
  p_weight_kg numeric DEFAULT NULL,
  p_body_fat_pct numeric DEFAULT NULL,
  p_muscle_mass_kg numeric DEFAULT NULL,
  p_waist_cm numeric DEFAULT NULL,
  p_source text DEFAULT 'manual',
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
  v_row public.member_body_checks;
BEGIN
  IF NOT public.is_tenant_entitled(v_member.tenant_id) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  PERFORM public.fitness_check_day(p_day);
  IF num_nonnulls(p_weight_kg, p_body_fat_pct, p_muscle_mass_kg, p_waist_cm) = 0 THEN
    RAISE EXCEPTION 'Enter at least one measurement' USING ERRCODE = '22023';
  END IF;
  IF p_weight_kg IS NOT NULL AND (p_weight_kg < 30 OR p_weight_kg > 300) THEN
    RAISE EXCEPTION 'Weight is 30 to 300 kg' USING ERRCODE = '22023';
  END IF;
  IF p_body_fat_pct IS NOT NULL AND (p_body_fat_pct < 3 OR p_body_fat_pct > 70) THEN
    RAISE EXCEPTION 'Body fat is 3 to 70%%' USING ERRCODE = '22023';
  END IF;
  IF p_muscle_mass_kg IS NOT NULL AND (p_muscle_mass_kg < 10 OR p_muscle_mass_kg > 150) THEN
    RAISE EXCEPTION 'Muscle mass is 10 to 150 kg' USING ERRCODE = '22023';
  END IF;
  IF p_muscle_mass_kg IS NOT NULL AND p_weight_kg IS NOT NULL AND p_muscle_mass_kg >= p_weight_kg THEN
    RAISE EXCEPTION 'Muscle mass is less than the weight' USING ERRCODE = '22023';
  END IF;
  IF p_waist_cm IS NOT NULL AND (p_waist_cm < 40 OR p_waist_cm > 250) THEN
    RAISE EXCEPTION 'Waist is 40 to 250 cm' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_source, 'manual') NOT IN ('manual', 'inbody') THEN
    RAISE EXCEPTION 'Unknown source' USING ERRCODE = '22023';
  END IF;
  IF char_length(COALESCE(p_note, '')) > 200 THEN
    RAISE EXCEPTION 'A note is up to 200 characters' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fitness_rate_limit(v_member.tenant_id::text);

  DELETE FROM public.member_measurements AS x
  WHERE x.member_id = v_member.id AND x.measured_on = p_day
    AND ((p_weight_kg IS NULL AND lower(x.what) = 'weight') OR (p_body_fat_pct IS NULL AND lower(x.what) = 'body_fat')
      OR (p_muscle_mass_kg IS NULL AND lower(x.what) = 'muscle mass') OR (p_waist_cm IS NULL AND lower(x.what) = 'waist'));
  INSERT INTO public.member_measurements AS x (tenant_id, member_id, measured_on, what, value, unit, source, note, recorded_by)
  SELECT v_member.tenant_id, v_member.id, p_day, r.what, r.value, r.unit,
         COALESCE(p_source, 'manual'), btrim(COALESCE(p_note, '')), (SELECT auth.uid())
  FROM (VALUES ('weight', round(p_weight_kg, 2), 'kg'), ('body_fat', round(p_body_fat_pct, 1), '%'),
               ('Muscle mass', round(p_muscle_mass_kg, 2), 'kg'), ('Waist', round(p_waist_cm, 1), 'cm')) AS r(what, value, unit)
  WHERE r.value IS NOT NULL
  ON CONFLICT (member_id, lower(what), measured_on) DO UPDATE
  SET value = EXCLUDED.value, unit = EXCLUDED.unit, source = EXCLUDED.source, note = EXCLUDED.note,
      recorded_by = EXCLUDED.recorded_by;
  SELECT * INTO v_row FROM public.member_body_checks AS x WHERE x.member_id = v_member.id AND x.measured_on = p_day;
  RETURN public.member_goals_measurement_json(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.member_body_check_delete(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- Permission first, so a refusal says nothing about whether the id exists.
  v_tenant uuid := public.fitness_staff_tenant();
BEGIN
  -- The day's four readings; anything else measured that day (hips, an arm) stays.
  DELETE FROM public.member_measurements AS m
  USING public.member_measurements AS d
  WHERE d.id = p_id AND d.tenant_id = v_tenant AND m.member_id = d.member_id AND m.measured_on = d.measured_on
    AND lower(m.what) IN ('weight', 'body_fat', 'muscle mass', 'waist');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Measurement not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- The dashboard's members by goal: for each goal type, how many members hold
-- it and how their progress reads. Counts only; no names.
CREATE OR REPLACE FUNCTION public.member_main_goal_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
  v_today date := public.member_goals_today(v_tenant);
BEGIN
  RETURN (
    WITH goals AS (
      SELECT g.goal_type, public.member_goals_progress(g, v_today) ->> 'status' AS status
      FROM public.member_main_goals AS g
      JOIN public.members AS m ON m.id = g.member_id
      WHERE g.tenant_id = v_tenant AND g.status = 'active' AND m.status = 'active'
    )
    SELECT jsonb_build_object(
      'active_members', (SELECT count(*) FROM public.members AS m WHERE m.tenant_id = v_tenant AND m.status = 'active'),
      'with_goal', (SELECT count(*) FROM goals),
      'by_goal', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'goal_type', x.goal_type, 'members', x.members, 'on_track', x.on_track, 'behind', x.behind,
          'reached', x.reached, 'not_enough_data', x.not_enough_data
        ) ORDER BY x.members DESC, x.goal_type)
        FROM (
          SELECT goal_type, count(*) AS members,
                 count(*) FILTER (WHERE status = 'on_track') AS on_track,
                 count(*) FILTER (WHERE status IN ('behind', 'moving_away')) AS behind,
                 count(*) FILTER (WHERE status = 'reached') AS reached,
                 count(*) FILTER (WHERE status = 'not_enough_data' OR status IS NULL) AS not_enough_data
          FROM goals GROUP BY goal_type
        ) AS x
      ), '[]'::jsonb)
    )
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. The customer: what their businesses keep for them
-- ---------------------------------------------------------------------------

-- For each membership linked to the caller's app account: the business, its
-- goal for them, the history and the measurements it took. Read-only.
CREATE OR REPLACE FUNCTION public.portal_member_goals()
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
    SELECT jsonb_agg(jsonb_build_object(
      'member_id', m.id,
      'business', t.name,
      'business_kind', t.kind
    ) || public.member_goals_view(m) ORDER BY t.name, m.id)
    FROM public.members AS m
    JOIN public.tenants AS t ON t.id = m.tenant_id
    WHERE m.user_id = v_user
  ), '[]'::jsonb);
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. The trainer's view of a shared log gains the customer's own profile
--    summary, goal and goal progress (only while shared)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.member_fitness(p_member_id uuid, p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
  v_tenant_name text;
  v_shared boolean;
  v_goal public.fitness_goals;
  v_profile public.fitness_profiles;
  v_goal_progress jsonb;
BEGIN
  PERFORM public.fitness_check_range(p_from, p_to);
  SELECT t.name INTO v_tenant_name FROM public.tenants AS t WHERE t.id = v_member.tenant_id;
  v_shared := public.member_goals_shared(v_member);
  IF v_shared THEN
    SELECT * INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_member.user_id;
    SELECT * INTO v_profile FROM public.fitness_profiles AS p WHERE p.user_id = v_member.user_id;
    -- A planned pace of zero, or 'steady' / 'drifting', on a goal to lose or gain
    -- weight only happens under maintenance (under 18, pregnant or nursing), which
    -- would tell staff of a pregnancy. The planned pace is left out, and that status
    -- reads as none.
    v_goal_progress := public.fitness_goal_progress(v_member.user_id, current_date) - 'planned_rate_kg';
    IF v_goal.goal_type IN ('lose_weight', 'gain_muscle') AND v_goal_progress ->> 'status' IN ('steady', 'drifting') THEN
      v_goal_progress := v_goal_progress || '{"status": null}'::jsonb;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'member_id', v_member.id,
    'linked', v_member.user_id IS NOT NULL,
    'shared', v_shared,
    'calorie_target', v_goal.calorie_target,
    'protein_target_g', v_goal.protein_target_g,
    'carbs_target_g', v_goal.carbs_target_g,
    'fat_target_g', v_goal.fat_target_g,
    -- What the customer told the app about themselves: the age, never the
    -- birth date; nothing about pregnancy.
    'profile', CASE WHEN v_shared AND v_profile.user_id IS NOT NULL THEN jsonb_build_object(
      'sex', v_profile.sex,
      'age', public.fitness_age(v_profile.birth_date),
      'height_cm', v_profile.height_cm,
      'activity_level', v_profile.activity_level,
      'experience', v_profile.experience,
      'training_days', v_profile.training_days,
      'session_minutes', v_profile.session_minutes,
      'equipment', to_jsonb(v_profile.equipment),
      'location', v_profile.location
    ) END,
    'goal', CASE WHEN v_shared THEN public.fitness_goal_json(v_goal) END,
    'goal_progress', v_goal_progress,
    'days', public.fitness_days(v_member.user_id, ARRAY[v_member.id], p_from, p_to, v_shared),
    'workouts', COALESCE((
      SELECT jsonb_agg(x.j ORDER BY x.performed_on DESC, x.created_at DESC)
      FROM (
        SELECT public.fitness_workout_json(w, v_tenant_name, true) AS j, w.performed_on, w.created_at
        FROM public.fitness_workouts AS w
        WHERE w.member_id = v_member.id AND w.tenant_id = v_member.tenant_id AND w.performed_on BETWEEN p_from AND p_to
        UNION ALL
        SELECT public.fitness_workout_json(w, '', false), w.performed_on, w.created_at
        FROM public.fitness_workouts AS w
        WHERE v_shared AND w.user_id = v_member.user_id AND w.performed_on BETWEEN p_from AND p_to
      ) AS x
    ), '[]'::jsonb),
    'food', CASE WHEN v_shared THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', f.id, 'day', f.eaten_on, 'meal', f.meal, 'name', f.name, 'calories', f.calories,
        'protein_g', f.protein_g, 'carbs_g', f.carbs_g, 'fat_g', f.fat_g
      ) ORDER BY f.eaten_on DESC, f.created_at)
      FROM public.fitness_food AS f
      WHERE f.user_id = v_member.user_id AND f.eaten_on BETWEEN p_from AND p_to
    ), '[]'::jsonb) ELSE '[]'::jsonb END,
    'weights', CASE WHEN v_shared THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object('day', d.day, 'weight_kg', d.weight_kg, 'body_fat_pct', d.body_fat_pct,
                                          'trend_kg', d.trend_kg) ORDER BY d.day)
      FROM public.fitness_weight_days(v_member.user_id) AS d
      WHERE d.day BETWEEN p_from AND p_to AND d.weight_kg IS NOT NULL
    ), '[]'::jsonb) ELSE '[]'::jsonb END,
    'weight', CASE WHEN v_shared THEN public.fitness_weight_status(v_member.user_id) END,
    'measurements', CASE WHEN v_shared THEN COALESCE((
      SELECT jsonb_agg(public.fitness_measurement_json(m, v_profile.sex, v_profile.height_cm) ORDER BY m.day DESC)
      FROM public.fitness_measurements AS m
      WHERE m.user_id = v_member.user_id AND m.day BETWEEN p_from AND p_to
    ), '[]'::jsonb) ELSE '[]'::jsonb END,
    'recent_exercises', COALESCE((
      SELECT jsonb_agg(x.exercise ORDER BY x.last_used DESC)
      FROM (
        SELECT * FROM (
          SELECT DISTINCT ON (lower(s.exercise)) s.exercise, w.performed_on AS last_used
          FROM public.fitness_sets AS s
          JOIN public.fitness_workouts AS w ON w.id = s.workout_id
          WHERE w.tenant_id = v_member.tenant_id
          ORDER BY lower(s.exercise), w.performed_on DESC, w.created_at DESC
        ) AS e
        ORDER BY e.last_used DESC
        LIMIT 40
      ) AS x
    ), '[]'::jsonb)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. The intake goals in members.metadata become each member's first goal
-- ---------------------------------------------------------------------------
-- Edit Member wrote metadata.fitness_goal ('Weight Loss', 'Muscle Gain', ...);
-- Add Member wrote metadata.primary_goals (['weight_loss', 'strength', ...])
-- with weight, target_weight and workout_frequency_goal; the CSV import writes
-- metadata.goals. The edited value wins; otherwise the first intake goal that
-- maps. Three sessions a week is left out: Add Member stored that default for
-- everyone without ever showing the field, so nobody chose it. Weights that are not a plain
-- 30-300 kg number, and a target on the wrong side of the start, are left out.
-- NULL when nothing maps. The metadata stays as it was (nothing reads those
-- keys any more).
CREATE OR REPLACE FUNCTION public.member_goals_from_intake(p_metadata jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_goal text;
  v_start numeric;
  v_target numeric;
  v_sessions integer;
  v_raw text;
  v_num text := '^\s*[0-9]{2,3}(\.[0-9]+)?\s*$';
BEGIN
  IF jsonb_typeof(p_metadata) IS DISTINCT FROM 'object' THEN
    RETURN NULL;
  END IF;
  FOR v_raw IN
    SELECT r.raw FROM (
      SELECT 0::bigint AS ord, p_metadata ->> 'fitness_goal' AS raw
      UNION ALL
      SELECT e.ord, e.raw FROM jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(p_metadata -> 'primary_goals') = 'array' THEN p_metadata -> 'primary_goals' ELSE '[]'::jsonb END
      ) WITH ORDINALITY AS e(raw, ord)
      UNION ALL
      SELECT 1000 + e.ord, e.raw FROM jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(p_metadata -> 'goals') = 'array' THEN p_metadata -> 'goals' ELSE '[]'::jsonb END
      ) WITH ORDINALITY AS e(raw, ord)
    ) AS r ORDER BY r.ord
  LOOP
    v_goal := CASE regexp_replace(lower(COALESCE(v_raw, '')), '[^a-z]', '', 'g')
      WHEN 'weightloss' THEN 'lose_weight' WHEN 'loseweight' THEN 'lose_weight' WHEN 'fatloss' THEN 'lose_weight'
      WHEN 'musclegain' THEN 'gain_muscle' WHEN 'gainmuscle' THEN 'gain_muscle' WHEN 'buildmuscle' THEN 'gain_muscle'
      WHEN 'strength' THEN 'get_stronger' WHEN 'strengthtraining' THEN 'get_stronger' WHEN 'getstronger' THEN 'get_stronger'
      WHEN 'endurance' THEN 'endurance' WHEN 'cardio' THEN 'endurance'
      WHEN 'flexibility' THEN 'flexibility'
      WHEN 'generalfitness' THEN 'general_fitness' WHEN 'general' THEN 'general_fitness'
      WHEN 'generalhealth' THEN 'general_fitness' WHEN 'stressrelief' THEN 'general_fitness'
      WHEN 'athleticperformance' THEN 'sport' WHEN 'sport' THEN 'sport' WHEN 'sports' THEN 'sport'
      WHEN 'rehabilitation' THEN 'rehab' WHEN 'rehab' THEN 'rehab'
      WHEN 'maintain' THEN 'maintain' WHEN 'maintenance' THEN 'maintain'
      END;
    EXIT WHEN v_goal IS NOT NULL;
  END LOOP;
  IF v_goal IS NULL THEN
    RETURN NULL;
  END IF;
  IF p_metadata ->> 'weight' ~ v_num AND btrim(p_metadata ->> 'weight')::numeric BETWEEN 30 AND 300 THEN
    v_start := round(btrim(p_metadata ->> 'weight')::numeric, 2);
  END IF;
  IF p_metadata ->> 'target_weight' ~ v_num AND btrim(p_metadata ->> 'target_weight')::numeric BETWEEN 30 AND 300 THEN
    v_target := round(btrim(p_metadata ->> 'target_weight')::numeric, 2);
  END IF;
  IF v_start IS NOT NULL AND v_target IS NOT NULL
     AND ((v_goal = 'lose_weight' AND v_target >= v_start) OR (v_goal = 'gain_muscle' AND v_target <= v_start)) THEN
    v_target := NULL;
  END IF;
  IF p_metadata ->> 'workout_frequency_goal' ~ '^\s*[0-9]{1,2}\s*$'
     AND btrim(p_metadata ->> 'workout_frequency_goal')::integer BETWEEN 1 AND 14
     AND btrim(p_metadata ->> 'workout_frequency_goal')::integer <> 3 THEN
    v_sessions := btrim(p_metadata ->> 'workout_frequency_goal')::integer;
  END IF;
  RETURN jsonb_build_object('goal_type', v_goal, 'start_weight_kg', v_start, 'target_weight_kg', v_target,
                            'weekly_sessions_target', v_sessions);
END;
$$;

INSERT INTO public.member_main_goals (tenant_id, member_id, goal_type, start_weight_kg, target_weight_kg,
                                 weekly_sessions_target, notes, started_on)
SELECT m.tenant_id, m.id, i.g ->> 'goal_type', (i.g ->> 'start_weight_kg')::numeric, (i.g ->> 'target_weight_kg')::numeric,
       (i.g ->> 'weekly_sessions_target')::smallint, '',
       LEAST(COALESCE(m.join_date, m.created_at::date, current_date), current_date)
FROM public.members AS m
CROSS JOIN LATERAL (SELECT public.member_goals_from_intake(m.metadata) AS g) AS i
WHERE i.g IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.member_main_goals AS g WHERE g.member_id = m.id);

-- The CSV import adds members in bulk with their goals as text
-- (metadata.goals); this turns them into first goals the same way. Members who
-- already have a goal are left alone. Returns how many goals were set.
CREATE OR REPLACE FUNCTION public.member_main_goal_import(p_member_ids uuid[])
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
  v_today date;
  v_count integer;
BEGIN
  IF NOT public.is_tenant_entitled(v_tenant) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  IF cardinality(p_member_ids) > 500 THEN
    RAISE EXCEPTION 'Up to 500 members at a time' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fitness_rate_limit(v_tenant::text);
  v_today := public.member_goals_today(v_tenant);
  INSERT INTO public.member_main_goals (tenant_id, member_id, goal_type, start_weight_kg, target_weight_kg,
                                   weekly_sessions_target, notes, started_on, created_by, updated_by)
  SELECT m.tenant_id, m.id, i.g ->> 'goal_type', (i.g ->> 'start_weight_kg')::numeric, (i.g ->> 'target_weight_kg')::numeric,
         (i.g ->> 'weekly_sessions_target')::smallint, '', v_today, (SELECT auth.uid()), (SELECT auth.uid())
  FROM public.members AS m
  CROSS JOIN LATERAL (SELECT public.member_goals_from_intake(m.metadata) AS g) AS i
  WHERE m.tenant_id = v_tenant AND m.id = ANY (p_member_ids) AND i.g IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.member_main_goals AS g WHERE g.member_id = m.id)
  ON CONFLICT (member_id) WHERE status = 'active' DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.member_goals_today(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_goals_session_days(public.members, date, date, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_goals_shared(public.members) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_goals_check(text, numeric, numeric, numeric, date, integer, text, date, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_goals_progress(public.member_main_goals, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_goals_json(public.member_main_goals, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_goals_measurement_json(public.member_body_checks) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_goals_view(public.members) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_goals_from_intake(jsonb) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.member_progress(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_main_goal_save(uuid, text, numeric, date, integer, text, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_main_goal_close(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_body_check_save(uuid, date, numeric, numeric, numeric, numeric, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_body_check_delete(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_main_goal_import(uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_main_goal_summary() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_member_goals() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_fitness(uuid, date, date) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.member_progress(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_main_goal_save(uuid, text, numeric, date, integer, text, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_main_goal_close(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_body_check_save(uuid, date, numeric, numeric, numeric, numeric, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_body_check_delete(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_main_goal_import(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_main_goal_summary() TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_member_goals() TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_fitness(uuid, date, date) TO authenticated;

COMMIT;
