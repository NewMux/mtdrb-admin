-- Progress that loads quickly however long someone has been logging.
--
-- portal_progress() (20261216090000_progress_and_challenges.sql, with workouts
-- from 20261218090000_tracking_unlock_and_checkins.sql) asked the log the same
-- questions over and over: fitness_xp() twelve times (lifetime, this week, the
-- season, eight past seasons and last week), and every one of those re-ran
-- fitness_prs() over the whole history and fitness_workout_days() twice, which
-- read the list of time zones from disk each time. fitness_prs() itself rescanned
-- every set for every record day. For someone with one to two years of logs that
-- took 3 to 34 seconds, past Supabase's 8 second statement timeout, so the most
-- engaged people (beginners first: they set a record most sessions) could no
-- longer open Progress or ask the AI connector for it.
--
-- This keeps every rule and the exact output and changes only how it is worked
-- out:
--   * fitness_xp_facts() reads the log once for a range of days: active days,
--     workouts per day, personal records (one fitness_prs() call), weeks the
--     goal was met, events gone to and challenges finished.
--   * fitness_xp_tally() turns those facts into the XP for any range inside
--     them without reading a table, so portal_progress() reads the history once
--     and tallies its twelve ranges from memory. fitness_xp() is now the two
--     together, for one range.
--   * fitness_prs() picks each exercise's best set per day with DISTINCT ON
--     (heaviest, then logged in time, then most reps, then the name), the same
--     choice the per-day rescan made.
--   * fitness_time_zone() checks a gym's time zone without listing every zone
--     on disk (pg_timezone_names), and accepts exactly the names that list holds.
--   * fitness_streak_count() is the streak loop on a list of days, so
--     portal_progress() can hand it the days it already has.
-- XP is still worked out from the log every time, with its daily caps and the
-- 7-day entry window; nothing is stored as a balance.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. A gym's time zone, checked cheaply
-- ---------------------------------------------------------------------------

-- p_name if it is a time zone name Postgres knows (exactly as pg_timezone_names
-- lists it: case and all, no abbreviations such as 'GST', no POSIX rules such as
-- 'UTC+3'), otherwise Asia/Riyadh. Setting TimeZone is how Postgres itself
-- checks a name and gives back its proper spelling; the SET clause puts the
-- caller's time zone back when this returns, and only this function's own
-- setting is ever changed.
CREATE OR REPLACE FUNCTION public.fitness_time_zone(p_name text)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = ''
SET TimeZone = 'UTC'
AS $$
BEGIN
  IF p_name IS NULL
     OR (p_name !~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)+$'
         AND p_name !~ '^[A-Za-z]+$'
         AND p_name NOT IN ('EST5EDT', 'CST6CDT', 'MST7MDT', 'PST8PDT')) THEN
    RETURN 'Asia/Riyadh';
  END IF;
  IF pg_catalog.set_config('TimeZone', p_name, true) = p_name THEN
    RETURN p_name;
  END IF;
  RETURN 'Asia/Riyadh';
EXCEPTION WHEN invalid_parameter_value THEN
  RETURN 'Asia/Riyadh';
END;
$$;

-- Same as in 20261218090000_tracking_unlock_and_checkins.sql, except that each
-- gym's time zone is checked by fitness_time_zone().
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
  zones AS (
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

-- ---------------------------------------------------------------------------
-- 2. Personal records in one pass
-- ---------------------------------------------------------------------------

-- Same rule as in 20261216090000_progress_and_challenges.sql: the days an
-- exercise's heaviest set beat every earlier day's. Late logs still count as the
-- bar to beat, but a record itself needs its workout logged in time. Each day's
-- best set is picked once (DISTINCT ON) instead of rescanning every set for every
-- record day.
CREATE OR REPLACE FUNCTION public.fitness_prs(p_user uuid)
RETURNS TABLE (exercise text, day date, weight_kg numeric, reps integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH sets AS (
    SELECT lower(btrim(s.exercise)) AS ex, btrim(s.exercise) AS label, w.performed_on AS d, s.weight_kg AS kg, s.reps AS n,
           w.created_at::date <= w.performed_on + 7 AS on_time
    FROM public.fitness_sets AS s
    JOIN public.fitness_workouts AS w ON w.id = s.workout_id
    WHERE s.weight_kg > 0
      AND (w.user_id = p_user OR w.member_id IN (SELECT m.id FROM public.members AS m WHERE m.user_id = p_user))
  ),
  best AS (
    SELECT DISTINCT ON (x.ex, x.d) x.ex, x.d, x.label, x.kg AS top, x.n, x.on_time
    FROM sets AS x
    ORDER BY x.ex, x.d, x.kg DESC, x.on_time DESC, x.n DESC, x.label
  ),
  ranked AS (
    SELECT b.ex, b.d, b.label, b.top, b.n, b.on_time,
           max(b.top) OVER (PARTITION BY b.ex ORDER BY b.d ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS before
    FROM best AS b
  )
  SELECT r.label, r.d, r.top, r.n::integer
  FROM ranked AS r
  WHERE r.before IS NOT NULL AND r.top > r.before AND r.on_time;
$$;

-- ---------------------------------------------------------------------------
-- 3. Streak from a list of days
-- ---------------------------------------------------------------------------

-- The loop fitness_streak() always ran (one rest day a week, today not over
-- yet), on days the caller already has. Only days from p_today - 400 to p_today
-- matter.
CREATE OR REPLACE FUNCTION public.fitness_streak_count(p_days date[], p_today date)
RETURNS integer
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_day date;
  v_count integer := 0;
  v_rest_week date;
  v_week date;
BEGIN
  IF p_days IS NULL OR cardinality(p_days) = 0 THEN
    RETURN 0;
  END IF;
  FOR i IN 0..400 LOOP
    v_day := p_today - i;
    IF v_day = ANY (p_days) THEN
      v_count := v_count + 1;
    ELSIF i = 0 THEN
      CONTINUE; -- today is not over yet
    ELSE
      v_week := date_trunc('week', v_day)::date;
      IF v_rest_week IS DISTINCT FROM v_week THEN
        v_rest_week := v_week; -- this week's rest day
      ELSE
        EXIT;
      END IF;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.fitness_streak(p_user uuid, p_today date)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.fitness_streak_count(ARRAY(SELECT d FROM public.fitness_active_days(p_user, p_today - 400, p_today) AS d), p_today);
$$;

-- ---------------------------------------------------------------------------
-- 4. XP: read the log once, tally any range
-- ---------------------------------------------------------------------------

-- Everything XP is made of, for things dated from p_from to p_to, read once:
--   active_days     days with food or a workout logged in time, a check-in or a gym visit
--   food_days       days with food logged in time
--   workout_days    days with a workout, and workout_counts how many that day
--   pr_days         one element per personal record (the day), prs the records themselves
--   goal_weeks      weeks the weekly goal was met
--   event_days      one element per event gone to that has started (its day)
--   challenge_ends  one element per challenge finished (its last day)
CREATE OR REPLACE FUNCTION public.fitness_xp_facts(p_user uuid, p_from date, p_to date)
RETURNS TABLE (
  active_days date[],
  food_days date[],
  workout_days date[],
  workout_counts integer[],
  pr_days date[],
  prs jsonb,
  goal_weeks date[],
  event_days date[],
  challenge_ends date[]
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH wd AS MATERIALIZED (
    SELECT d.day, d.workouts FROM public.fitness_workout_days(p_user, p_from, p_to) AS d
  ),
  food AS MATERIALIZED (
    SELECT DISTINCT f.eaten_on AS day FROM public.fitness_food AS f
    WHERE f.user_id = p_user AND f.eaten_on BETWEEN p_from AND p_to AND f.created_at::date <= f.eaten_on + 7
  ),
  pr AS MATERIALIZED (
    SELECT p.exercise, p.day, p.weight_kg, p.reps FROM public.fitness_prs(p_user) AS p
    WHERE p.day BETWEEN p_from AND p_to
  )
  SELECT
    ARRAY(SELECT x.day FROM food AS x UNION SELECT y.day FROM wd AS y ORDER BY 1),
    ARRAY(SELECT x.day FROM food AS x ORDER BY 1),
    ARRAY(SELECT y.day FROM wd AS y ORDER BY y.day),
    ARRAY(SELECT y.workouts FROM wd AS y ORDER BY y.day),
    ARRAY(SELECT r.day FROM pr AS r ORDER BY r.day),
    COALESCE((SELECT jsonb_agg(jsonb_build_object('exercise', r.exercise, 'day', r.day, 'weight_kg', r.weight_kg, 'reps', r.reps)
                               ORDER BY r.day DESC, r.exercise)
              FROM pr AS r), '[]'::jsonb),
    ARRAY(SELECT g.week_start FROM public.fitness_goal_weeks AS g
          WHERE g.user_id = p_user AND g.week_start BETWEEN p_from AND p_to ORDER BY 1),
    ARRAY(SELECT p.starts_at::date FROM public.community_rsvps AS r
          JOIN public.community_posts AS p ON p.id = r.post_id
          WHERE r.user_id = p_user AND r.status = 'going' AND p.kind = 'event' AND p.cancelled_at IS NULL
            AND p.starts_at <= now() AND p.starts_at::date BETWEEN p_from AND p_to
          ORDER BY 1),
    ARRAY(SELECT c.ends_on FROM public.community_challenge_entries AS e
          JOIN public.community_challenges AS c ON c.id = e.challenge_id
          WHERE e.user_id = p_user AND c.ends_on BETWEEN p_from AND p_to
            AND public.community_challenge_progress(c.metric, c.starts_on, c.ends_on, p_user) >= c.target
          ORDER BY 1);
$$;

-- The XP for things dated from p_from to p_to, from facts read by
-- fitness_xp_facts() over a range that holds it. Reads no table.
CREATE OR REPLACE FUNCTION public.fitness_xp_tally(
  p_active_days date[],
  p_workout_days date[],
  p_workout_counts integer[],
  p_pr_days date[],
  p_goal_weeks date[],
  p_event_days date[],
  p_challenge_ends date[],
  p_from date,
  p_to date
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH n AS (
    SELECT
      (SELECT count(*) FROM unnest(p_active_days) AS a(d) WHERE a.d BETWEEN p_from AND p_to)::integer AS days,
      COALESCE((SELECT sum(LEAST(w.n, 2)) FROM unnest(p_workout_days, p_workout_counts) AS w(d, n)
                WHERE w.d BETWEEN p_from AND p_to), 0)::integer AS workouts,
      COALESCE((
        SELECT sum(LEAST(x.n, 3)) FROM (
          SELECT count(*) AS n FROM unnest(p_pr_days) AS p(d) WHERE p.d BETWEEN p_from AND p_to GROUP BY p.d
        ) AS x
      ), 0)::integer AS prs,
      (SELECT count(*) FROM unnest(p_goal_weeks) AS g(d) WHERE g.d BETWEEN p_from AND p_to)::integer AS goals,
      (SELECT count(DISTINCT e.d) FROM unnest(p_event_days) AS e(d) WHERE e.d BETWEEN p_from AND p_to)::integer AS events,
      (SELECT count(DISTINCT date_trunc('week', c.d)) FROM unnest(p_challenge_ends) AS c(d)
       WHERE c.d BETWEEN p_from AND p_to)::integer AS challenges
  )
  SELECT jsonb_build_object(
    'total', 10 * n.days + 20 * n.workouts + 30 * n.prs + 50 * n.goals + 40 * n.events + 100 * n.challenges,
    'days', n.days, 'workouts', n.workouts, 'prs', n.prs, 'goals', n.goals, 'events', n.events, 'challenges', n.challenges
  )
  FROM n;
$$;

-- XP earned for things dated from p_from to p_to, with what it is made of. Same
-- rules and output as before (10 a day, 20 a workout with 2 a day, 30 a record
-- with 3 a day, 50 a goal week, 40 an event day, 100 a challenge week).
CREATE OR REPLACE FUNCTION public.fitness_xp(p_user uuid, p_from date, p_to date)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.fitness_xp_tally(f.active_days, f.workout_days, f.workout_counts, f.pr_days,
                                 f.goal_weeks, f.event_days, f.challenge_ends, p_from, p_to)
  FROM public.fitness_xp_facts(p_user, p_from, p_to) AS f;
$$;

-- ---------------------------------------------------------------------------
-- 5. The customer's progress, from one read of the log
-- ---------------------------------------------------------------------------

-- Same output and rules as in 20261216090000_progress_and_challenges.sql: streak,
-- this week against the goal, XP, recent records, last week's recap and badges.
-- Records a met weekly goal and awards any badge newly earned, and says which are
-- new. p_today is the phone's date (a day either side of the server's).
CREATE OR REPLACE FUNCTION public.portal_progress(p_today date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
  v_today date := p_today;
  v_week_start date;
  v_last_start date;
  v_season_start date;
  v_season_end date;
  v_goal smallint;
  v_streak integer;
  v_week_workouts integer;
  v_last_workouts integer;
  v_total integer;
  v_goal_now boolean := false;
  v_rows integer;
  v_xp jsonb;
  v_new text[];
  f record;
  v_goal_weeks date[];
BEGIN
  IF v_today IS NULL OR v_today < current_date - 1 OR v_today > current_date + 1 THEN
    RAISE EXCEPTION 'Use today''s date' USING ERRCODE = '22023';
  END IF;
  v_week_start := date_trunc('week', v_today)::date;
  v_last_start := v_week_start - 7;
  v_season_start := date_trunc('quarter', v_today)::date;
  v_season_end := (v_season_start + interval '3 months' - interval '1 day')::date;
  SELECT g.weekly_workouts INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_user;

  -- The whole history, once.
  SELECT * INTO f FROM public.fitness_xp_facts(v_user, DATE '2000-01-01', DATE '2999-12-31');

  SELECT COALESCE(sum(w.n) FILTER (WHERE w.d BETWEEN v_week_start AND v_today), 0)::integer,
         COALESCE(sum(w.n) FILTER (WHERE w.d BETWEEN v_last_start AND v_week_start - 1), 0)::integer,
         COALESCE(sum(w.n) FILTER (WHERE w.d <= v_today), 0)::integer
  INTO v_week_workouts, v_last_workouts, v_total
  FROM unnest(f.workout_days, f.workout_counts) AS w(d, n);
  v_streak := public.fitness_streak_count(
    ARRAY(SELECT a.d FROM unnest(f.active_days) AS a(d) WHERE a.d BETWEEN v_today - 400 AND v_today), v_today);

  IF v_goal IS NOT NULL AND v_last_workouts >= v_goal THEN
    INSERT INTO public.fitness_goal_weeks (user_id, week_start, goal) VALUES (v_user, v_last_start, v_goal)
    ON CONFLICT (user_id, week_start) DO NOTHING;
  END IF;
  IF v_goal IS NOT NULL AND v_week_workouts >= v_goal THEN
    INSERT INTO public.fitness_goal_weeks (user_id, week_start, goal) VALUES (v_user, v_week_start, v_goal)
    ON CONFLICT (user_id, week_start) DO NOTHING;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_goal_now := v_rows > 0;
  END IF;
  -- Read again: the weeks just recorded count too.
  v_goal_weeks := ARRAY(SELECT g.week_start FROM public.fitness_goal_weeks AS g WHERE g.user_id = v_user ORDER BY 1);

  v_xp := public.fitness_xp_tally(f.active_days, f.workout_days, f.workout_counts, f.pr_days,
                                  v_goal_weeks, f.event_days, f.challenge_ends, DATE '2000-01-01', DATE '2999-12-31');

  WITH earned AS (
    SELECT x.badge FROM (VALUES
      ('first_workout', v_total >= 1),
      ('workouts_10', v_total >= 10),
      ('workouts_50', v_total >= 50),
      ('workouts_100', v_total >= 100),
      ('first_pr', (v_xp ->> 'prs')::integer > 0),
      ('streak_7', v_streak >= 7),
      ('streak_30', v_streak >= 30),
      ('weekly_goal', (v_xp ->> 'goals')::integer > 0),
      ('first_event', (v_xp ->> 'events')::integer > 0),
      ('food_week', cardinality(f.food_days) >= 7),
      ('first_challenge', (v_xp ->> 'challenges')::integer > 0)
    ) AS x(badge, ok)
    WHERE x.ok
  ), inserted AS (
    INSERT INTO public.fitness_badges (user_id, badge)
    SELECT v_user, e.badge FROM earned AS e
    ON CONFLICT (user_id, badge) DO NOTHING
    RETURNING badge
  )
  SELECT array_agg(i.badge ORDER BY i.badge) INTO v_new FROM inserted AS i;

  RETURN jsonb_build_object(
    'today', v_today,
    'streak', v_streak,
    'weekly_goal', v_goal,
    'week_workouts', v_week_workouts,
    'week_active_days', (SELECT count(*) FROM unnest(f.active_days) AS a(d) WHERE a.d BETWEEN v_week_start AND v_today),
    'goal_met_now', v_goal_now,
    'total_workouts', v_total,
    'xp', (v_xp ->> 'total')::integer,
    'xp_parts', v_xp - 'total',
    'xp_week', (public.fitness_xp_tally(f.active_days, f.workout_days, f.workout_counts, f.pr_days, v_goal_weeks,
                                        f.event_days, f.challenge_ends, v_week_start, DATE '2999-12-31') ->> 'total')::integer,
    'season', jsonb_build_object(
      'from', v_season_start,
      'to', v_season_end,
      'xp', (public.fitness_xp_tally(f.active_days, f.workout_days, f.workout_counts, f.pr_days, v_goal_weeks,
                                     f.event_days, f.challenge_ends, v_season_start, v_season_end) ->> 'total')::integer
    ),
    'past_seasons', COALESCE((
      -- MATERIALIZED: each season is tallied once, not again for the filter.
      WITH q AS MATERIALIZED (
        SELECT b.from_day, b.to_day,
               (public.fitness_xp_tally(f.active_days, f.workout_days, f.workout_counts, f.pr_days, v_goal_weeks,
                                        f.event_days, f.challenge_ends, b.from_day, b.to_day) ->> 'total')::integer AS xp
        FROM (
          SELECT (v_season_start - make_interval(months => 3 * n))::date AS from_day,
                 (v_season_start - make_interval(months => 3 * (n - 1)) - interval '1 day')::date AS to_day
          FROM generate_series(1, 8) AS n
        ) AS b
      )
      SELECT jsonb_agg(jsonb_build_object('from', q.from_day, 'to', q.to_day, 'xp', q.xp) ORDER BY q.from_day DESC)
      FROM q
      WHERE q.xp > 0
    ), '[]'::jsonb),
    'recent_prs', COALESCE((
      SELECT jsonb_agg(p.e ORDER BY (p.e ->> 'day')::date DESC, p.e ->> 'exercise')
      FROM jsonb_array_elements(f.prs) AS p(e) WHERE (p.e ->> 'day')::date >= v_today - 13
    ), '[]'::jsonb),
    'last_week', jsonb_build_object(
      'from', v_last_start,
      'to', v_week_start - 1,
      'workouts', v_last_workouts,
      'active_days', (SELECT count(*) FROM unnest(f.active_days) AS a(d) WHERE a.d BETWEEN v_last_start AND v_week_start - 1),
      'prs', (SELECT count(*) FROM unnest(f.pr_days) AS p(d) WHERE p.d BETWEEN v_last_start AND v_week_start - 1),
      'events', (SELECT count(*) FROM unnest(f.event_days) AS e(d) WHERE e.d BETWEEN v_last_start AND v_week_start - 1),
      'goal_met', v_last_start = ANY (v_goal_weeks),
      'xp', (public.fitness_xp_tally(f.active_days, f.workout_days, f.workout_counts, f.pr_days, v_goal_weeks,
                                     f.event_days, f.challenge_ends, v_last_start, v_week_start - 1) ->> 'total')::integer
    ),
    'badges', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('badge', b.badge, 'earned_at', b.earned_at) ORDER BY b.earned_at, b.badge)
      FROM public.fitness_badges AS b WHERE b.user_id = v_user
    ), '[]'::jsonb),
    'new_badges', to_jsonb(COALESCE(v_new, '{}'::text[]))
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Privileges: the helpers are internal
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.fitness_time_zone(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_workout_days(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_prs(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_streak_count(date[], date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_streak(uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_xp_facts(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_xp_tally(date[], date[], integer[], date[], date[], date[], date[], date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_xp(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_progress(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_progress(date) TO authenticated;

COMMIT;
