-- One answer to "what day is it at this business" when it has saved no time zone (or one
-- that does not exist): Asia/Riyadh, through fitness_time_zone(). attendance_local_date()
-- fell back to UTC, so booking, door access, membership expiry and the class roster
-- changed day three hours after member activity, goals and the customer's log did.
-- The dashboard's own fallback is the same (DEFAULT_TIMEZONE, src/config/runtimeConfig.ts).
--
-- The two functions that turn a visit into a day also work the time zone out exactly once
-- now. Their "zones" CTE was used once, so Postgres could fold it into the join and check
-- the zone again for every visit whenever its row estimates favoured a nested loop. That
-- depended on when autovacuum had last looked at the tables, and is why
-- supabase/tests/progress_performance.test.sql failed now and then.

BEGIN;

CREATE OR REPLACE FUNCTION public.attendance_local_date(p_tenant uuid, p_at timestamptz)
RETURNS date
LANGUAGE sql
STABLE
SET search_path TO ''
AS $$
  SELECT (p_at AT TIME ZONE public.fitness_time_zone(
    (SELECT gs.metadata #>> '{general,timezone}' FROM public.gym_settings AS gs WHERE gs.tenant_id = p_tenant)))::date;
$$;

-- Same as in 20261227090000_progress_performance.sql, except AS MATERIALIZED.
CREATE OR REPLACE FUNCTION public.fitness_workout_days(p_user uuid, p_from date, p_to date)
RETURNS TABLE (day date, workouts integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH logged AS (
    SELECT w.performed_on AS d, count(*)::integer AS n
    FROM public.fitness_workouts AS w
    WHERE w.performed_on BETWEEN p_from AND p_to AND w.created_at::date <= w.performed_on + 7
      AND (w.user_id = p_user OR w.member_id IN (SELECT m.id FROM public.members AS m WHERE m.user_id = p_user))
    GROUP BY w.performed_on
  ),
  zones AS MATERIALIZED (
    -- Each linked gym's own time zone (a valid one), for the date of a visit.
    SELECT DISTINCT m.tenant_id,
           public.fitness_time_zone((SELECT gs.metadata #>> '{general,timezone}'
                                     FROM public.gym_settings AS gs WHERE gs.tenant_id = m.tenant_id)) AS tz
    FROM public.members AS m
    WHERE m.user_id = p_user
  ),
  marked AS (
    SELECT c.day AS d FROM public.fitness_checkins AS c
    WHERE c.user_id = p_user AND c.day BETWEEN p_from AND p_to
    UNION
    SELECT (a.occurred_at AT TIME ZONE z.tz)::date
    FROM public.attendance_events AS a
    JOIN public.members AS m ON m.id = a.member_id AND m.user_id = p_user
    JOIN zones AS z ON z.tenant_id = a.tenant_id
    WHERE a.status = 'accepted' AND a.direction IN ('check_in', 'access')
      AND a.occurred_at >= (p_from - 1)::timestamp AT TIME ZONE 'UTC'
      AND a.occurred_at < (p_to + 2)::timestamp AT TIME ZONE 'UTC'
  )
  SELECT l.d, l.n FROM logged AS l
  UNION ALL
  SELECT k.d, 1 FROM marked AS k
  WHERE k.d BETWEEN p_from AND p_to AND NOT EXISTS (SELECT 1 FROM logged AS l WHERE l.d = k.d);
$$;

-- Same as in 20270101090000_member_goals.sql, except AS MATERIALIZED.
CREATE OR REPLACE FUNCTION public.member_goals_session_days(p_member public.members, p_from date, p_to date, p_with_own boolean)
RETURNS SETOF date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH zone AS MATERIALIZED (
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

COMMIT;
