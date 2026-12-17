-- Progress for MTDRB Go customers: streaks, a weekly workout goal, personal
-- records, badges, XP and last week's recap; and challenges in communities.
--
-- Everything is worked out from what people already log in Track (food and
-- workouts, their own and the ones a trainer logs with them) and from the
-- community events they went to. Nothing rewards eating less: progress counts
-- logging days, workouts, records, goals, events and challenges, never calories.
--
--   * A log counts towards progress only if it was entered within 7 days of
--     the day it is for, so a year of history cannot be typed in afterwards.
--   * A streak counts days with something logged, back from today. Today still
--     being empty does not break it, and each week (Monday to Sunday) allows one
--     rest day; a second missed day in the same week ends it.
--   * A personal record is a day whose heaviest set of an exercise beats every
--     earlier day's for that exercise (the first time an exercise is logged is
--     not a record).
--   * XP is a score, worked out from the log every time it is asked for, so
--     deleting a log takes its XP away again:
--       10 for each day with something logged
--       20 for each workout (2 a day at most)
--       30 for each personal record (3 a day at most)
--       50 for each week the weekly goal was met
--       40 for each community event you went to (1 a day at most)
--      100 for each challenge you finished (1 a week at most)
--     XP is never lost for missing a day, cannot be bought or spent, and is
--     shown to no one else: the app only lets people share it themselves.
--   * Badges are kept in fitness_badges once earned, and weeks the goal was met
--     in fitness_goal_weeks (with the goal at the time). portal_progress() awards
--     both and says what is new, so the app can celebrate once.
--   * Seasons are calendar quarters. Levels (Bronze to Elite, set in the app) run
--     on the XP earned in the current season, so everyone starts again from Bronze
--     every three months; portal_progress() also returns the last eight seasons'
--     XP, worked out from the log like the rest. Lifetime XP, badges and records
--     never reset.
--   * Challenges belong to a community: its admins set a target of workouts or
--     active days between two dates. Joining one is opt-in and shares only your
--     count for it, with the community, on its leaderboard; your first name
--     shows only if you choose (otherwise you are "Member"), for admins too.
--
-- As with the rest of the fitness and community data, every table is closed
-- and the app goes through the functions below (signed-in people only).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------

ALTER TABLE public.fitness_goals
  ADD COLUMN IF NOT EXISTS weekly_workouts smallint CHECK (weekly_workouts IS NULL OR weekly_workouts BETWEEN 1 AND 14);

CREATE TABLE IF NOT EXISTS public.fitness_badges (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  badge text NOT NULL CHECK (badge IN ('first_workout', 'workouts_10', 'workouts_50', 'workouts_100', 'first_pr',
                                       'streak_7', 'streak_30', 'weekly_goal', 'first_event', 'food_week',
                                       'first_challenge')),
  earned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, badge)
);

CREATE TABLE IF NOT EXISTS public.fitness_goal_weeks (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  week_start date NOT NULL CHECK (extract(isodow FROM week_start) = 1),
  goal smallint NOT NULL CHECK (goal BETWEEN 1 AND 14),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, week_start)
);

CREATE TABLE IF NOT EXISTS public.community_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  community_id uuid NOT NULL REFERENCES public.communities(id) ON DELETE CASCADE,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 2 AND 80),
  metric text NOT NULL CHECK (metric IN ('workouts', 'active_days')),
  target integer NOT NULL CHECK (target BETWEEN 1 AND 1000),
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT community_challenges_dates CHECK (ends_on >= starts_on AND ends_on - starts_on <= 92)
);
CREATE INDEX IF NOT EXISTS community_challenges_community ON public.community_challenges (community_id, ends_on DESC);
CREATE INDEX IF NOT EXISTS community_challenges_created_by ON public.community_challenges (created_by) WHERE created_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.community_challenge_entries (
  challenge_id uuid NOT NULL REFERENCES public.community_challenges(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  show_name boolean NOT NULL DEFAULT false,
  joined_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (challenge_id, user_id)
);
CREATE INDEX IF NOT EXISTS community_challenge_entries_user ON public.community_challenge_entries (user_id);

ALTER TABLE public.fitness_badges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fitness_goal_weeks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_challenge_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.fitness_badges, public.fitness_goal_weeks,
                    public.community_challenges, public.community_challenge_entries
  FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Internal helpers (no one can call these directly)
-- ---------------------------------------------------------------------------

-- Days with something logged in time: own food, own workouts, and workouts a
-- trainer logged for one of the person's linked memberships.
CREATE OR REPLACE FUNCTION public.fitness_active_days(p_user uuid, p_from date, p_to date)
RETURNS SETOF date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT f.eaten_on FROM public.fitness_food AS f
  WHERE f.user_id = p_user AND f.eaten_on BETWEEN p_from AND p_to AND f.created_at::date <= f.eaten_on + 7
  UNION
  SELECT w.performed_on FROM public.fitness_workouts AS w
  WHERE w.performed_on BETWEEN p_from AND p_to AND w.created_at::date <= w.performed_on + 7
    AND (w.user_id = p_user OR w.member_id IN (SELECT m.id FROM public.members AS m WHERE m.user_id = p_user));
$$;

CREATE OR REPLACE FUNCTION public.fitness_workout_count(p_user uuid, p_from date, p_to date)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT count(*)::integer FROM public.fitness_workouts AS w
  WHERE w.performed_on BETWEEN p_from AND p_to AND w.created_at::date <= w.performed_on + 7
    AND (w.user_id = p_user OR w.member_id IN (SELECT m.id FROM public.members AS m WHERE m.user_id = p_user));
$$;

-- Consecutive active days back from p_today, with one rest day per week.
CREATE OR REPLACE FUNCTION public.fitness_streak(p_user uuid, p_today date)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_days date[];
  v_day date;
  v_count integer := 0;
  v_rest_week date;
  v_week date;
BEGIN
  SELECT array_agg(d) INTO v_days FROM public.fitness_active_days(p_user, p_today - 400, p_today) AS d;
  IF v_days IS NULL THEN
    RETURN 0;
  END IF;
  FOR i IN 0..400 LOOP
    v_day := p_today - i;
    IF v_day = ANY (v_days) THEN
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

-- Personal records: the days an exercise's heaviest set beat every earlier
-- day's. Late logs still count as the bar to beat, but a record itself needs
-- its workout logged in time.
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
  daily AS (
    SELECT x.ex, x.d, max(x.kg) AS top FROM sets AS x GROUP BY x.ex, x.d
  ),
  ranked AS (
    SELECT y.ex, y.d, y.top,
           max(y.top) OVER (PARTITION BY y.ex ORDER BY y.d ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS before
    FROM daily AS y
  )
  SELECT best.label, r.d, r.top, best.n::integer
  FROM ranked AS r
  CROSS JOIN LATERAL (
    SELECT z.label, z.n, z.on_time FROM sets AS z
    WHERE z.ex = r.ex AND z.d = r.d AND z.kg = r.top
    ORDER BY z.on_time DESC, z.n DESC, z.label
    LIMIT 1
  ) AS best
  WHERE r.before IS NOT NULL AND r.top > r.before AND best.on_time;
$$;

-- A person's count for a challenge so far.
CREATE OR REPLACE FUNCTION public.community_challenge_progress(p_metric text, p_starts_on date, p_ends_on date, p_user uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE p_metric
    WHEN 'workouts' THEN public.fitness_workout_count(p_user, p_starts_on, p_ends_on)
    ELSE (SELECT count(*)::integer FROM public.fitness_active_days(p_user, p_starts_on, p_ends_on))
  END;
$$;

-- XP earned for things dated from p_from to p_to, with what it is made of.
CREATE OR REPLACE FUNCTION public.fitness_xp(p_user uuid, p_from date, p_to date)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH n AS (
    SELECT
      (SELECT count(*) FROM public.fitness_active_days(p_user, p_from, p_to))::integer AS days,
      COALESCE((
        SELECT sum(LEAST(x.n, 2)) FROM (
          SELECT count(*) AS n FROM public.fitness_workouts AS w
          WHERE w.performed_on BETWEEN p_from AND p_to AND w.created_at::date <= w.performed_on + 7
            AND (w.user_id = p_user OR w.member_id IN (SELECT m.id FROM public.members AS m WHERE m.user_id = p_user))
          GROUP BY w.performed_on
        ) AS x
      ), 0)::integer AS workouts,
      COALESCE((
        SELECT sum(LEAST(x.n, 3)) FROM (
          SELECT count(*) AS n FROM public.fitness_prs(p_user) AS p WHERE p.day BETWEEN p_from AND p_to GROUP BY p.day
        ) AS x
      ), 0)::integer AS prs,
      (SELECT count(*) FROM public.fitness_goal_weeks AS g
       WHERE g.user_id = p_user AND g.week_start BETWEEN p_from AND p_to)::integer AS goals,
      (SELECT count(DISTINCT p.starts_at::date) FROM public.community_rsvps AS r
       JOIN public.community_posts AS p ON p.id = r.post_id
       WHERE r.user_id = p_user AND r.status = 'going' AND p.kind = 'event' AND p.cancelled_at IS NULL
         AND p.starts_at <= now() AND p.starts_at::date BETWEEN p_from AND p_to)::integer AS events,
      (SELECT count(DISTINCT date_trunc('week', c.ends_on)) FROM public.community_challenge_entries AS e
       JOIN public.community_challenges AS c ON c.id = e.challenge_id
       WHERE e.user_id = p_user AND c.ends_on BETWEEN p_from AND p_to
         AND public.community_challenge_progress(c.metric, c.starts_on, c.ends_on, p_user) >= c.target)::integer AS challenges
  )
  SELECT jsonb_build_object(
    'total', 10 * n.days + 20 * n.workouts + 30 * n.prs + 50 * n.goals + 40 * n.events + 100 * n.challenges,
    'days', n.days, 'workouts', n.workouts, 'prs', n.prs, 'goals', n.goals, 'events', n.events, 'challenges', n.challenges
  )
  FROM n;
$$;

-- Leaving (or being removed from) a community takes you out of its challenges.
CREATE OR REPLACE FUNCTION public.community_members_challenge_cleanup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.community_challenge_entries AS e
  USING public.community_challenges AS c
  WHERE c.id = e.challenge_id AND c.community_id = OLD.community_id AND e.user_id = OLD.user_id;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS community_members_challenge_cleanup ON public.community_members;
CREATE TRIGGER community_members_challenge_cleanup
  AFTER DELETE ON public.community_members
  FOR EACH ROW EXECUTE FUNCTION public.community_members_challenge_cleanup();

-- ---------------------------------------------------------------------------
-- 3. The customer's progress
-- ---------------------------------------------------------------------------

-- 1 to 14 workouts a week, or NULL to have no weekly goal.
CREATE OR REPLACE FUNCTION public.portal_weekly_goal_set(p_workouts integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  IF p_workouts IS NOT NULL AND (p_workouts < 1 OR p_workouts > 14) THEN
    RAISE EXCEPTION 'A weekly goal is 1 to 14 workouts' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);
  INSERT INTO public.fitness_goals (user_id, weekly_workouts, updated_at)
  VALUES (v_user, p_workouts, now())
  ON CONFLICT (user_id) DO UPDATE SET weekly_workouts = EXCLUDED.weekly_workouts, updated_at = now();
END;
$$;

-- Streak, this week against the goal, XP, recent records, last week's recap
-- and badges. Records a met weekly goal and awards any badge newly earned, and
-- says which are new. p_today is the phone's date (a day either side of the
-- server's).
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
  v_goal smallint;
  v_streak integer;
  v_week_workouts integer;
  v_last_workouts integer;
  v_total integer;
  v_goal_now boolean := false;
  v_rows integer;
  v_xp jsonb;
  v_food_days integer;
  v_season_start date;
  v_new text[];
BEGIN
  IF v_today IS NULL OR v_today < current_date - 1 OR v_today > current_date + 1 THEN
    RAISE EXCEPTION 'Use today''s date' USING ERRCODE = '22023';
  END IF;
  v_week_start := date_trunc('week', v_today)::date;
  v_last_start := v_week_start - 7;
  v_season_start := date_trunc('quarter', v_today)::date;
  SELECT g.weekly_workouts INTO v_goal FROM public.fitness_goals AS g WHERE g.user_id = v_user;
  v_streak := public.fitness_streak(v_user, v_today);
  v_week_workouts := public.fitness_workout_count(v_user, v_week_start, v_today);
  v_last_workouts := public.fitness_workout_count(v_user, v_last_start, v_week_start - 1);
  v_total := public.fitness_workout_count(v_user, DATE '2000-01-01', v_today);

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

  v_xp := public.fitness_xp(v_user, DATE '2000-01-01', DATE '2999-12-31');
  SELECT count(DISTINCT f.eaten_on)::integer INTO v_food_days
  FROM public.fitness_food AS f WHERE f.user_id = v_user AND f.created_at::date <= f.eaten_on + 7;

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
      ('food_week', v_food_days >= 7),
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
    'week_active_days', (SELECT count(*) FROM public.fitness_active_days(v_user, v_week_start, v_today)),
    'goal_met_now', v_goal_now,
    'total_workouts', v_total,
    'xp', (v_xp ->> 'total')::integer,
    'xp_parts', v_xp - 'total',
    'xp_week', (public.fitness_xp(v_user, v_week_start, DATE '2999-12-31') ->> 'total')::integer,
    'season', jsonb_build_object(
      'from', v_season_start,
      'to', (v_season_start + interval '3 months' - interval '1 day')::date,
      'xp', (public.fitness_xp(v_user, v_season_start, (v_season_start + interval '3 months' - interval '1 day')::date) ->> 'total')::integer
    ),
    'past_seasons', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('from', q.from_day, 'to', q.to_day, 'xp', q.xp) ORDER BY q.from_day DESC)
      FROM (
        SELECT b.from_day, b.to_day, (public.fitness_xp(v_user, b.from_day, b.to_day) ->> 'total')::integer AS xp
        FROM (
          SELECT (v_season_start - make_interval(months => 3 * n))::date AS from_day,
                 (v_season_start - make_interval(months => 3 * (n - 1)) - interval '1 day')::date AS to_day
          FROM generate_series(1, 8) AS n
        ) AS b
      ) AS q
      WHERE q.xp > 0
    ), '[]'::jsonb),
    'recent_prs', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('exercise', p.exercise, 'day', p.day, 'weight_kg', p.weight_kg, 'reps', p.reps)
                       ORDER BY p.day DESC, p.exercise)
      FROM public.fitness_prs(v_user) AS p WHERE p.day >= v_today - 13
    ), '[]'::jsonb),
    'last_week', jsonb_build_object(
      'from', v_last_start,
      'to', v_week_start - 1,
      'workouts', v_last_workouts,
      'active_days', (SELECT count(*) FROM public.fitness_active_days(v_user, v_last_start, v_week_start - 1)),
      'prs', (SELECT count(*) FROM public.fitness_prs(v_user) AS p WHERE p.day BETWEEN v_last_start AND v_week_start - 1),
      'events', (SELECT count(*) FROM public.community_rsvps AS r
                 JOIN public.community_posts AS p ON p.id = r.post_id
                 WHERE r.user_id = v_user AND r.status = 'going' AND p.kind = 'event' AND p.cancelled_at IS NULL
                   AND p.starts_at <= now() AND p.starts_at::date BETWEEN v_last_start AND v_week_start - 1),
      'goal_met', EXISTS (SELECT 1 FROM public.fitness_goal_weeks AS g WHERE g.user_id = v_user AND g.week_start = v_last_start),
      'xp', (public.fitness_xp(v_user, v_last_start, v_week_start - 1) ->> 'total')::integer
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
-- 4. Community challenges
-- ---------------------------------------------------------------------------

-- Creates (p_id NULL) or edits a challenge. Owner and admins only.
CREATE OR REPLACE FUNCTION public.community_challenge_save(
  p_id uuid,
  p_community uuid,
  p_title text,
  p_metric text,
  p_target integer,
  p_starts_on date,
  p_ends_on date
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_require_admin(p_community);
  v_title text := btrim(COALESCE(p_title, ''));
  v_id uuid;
BEGIN
  IF char_length(v_title) NOT BETWEEN 2 AND 80 THEN
    RAISE EXCEPTION 'Give the challenge a name of 2 to 80 characters' USING ERRCODE = '22023';
  END IF;
  IF p_metric IS NULL OR p_metric NOT IN ('workouts', 'active_days') THEN
    RAISE EXCEPTION 'Count workouts or active days' USING ERRCODE = '22023';
  END IF;
  IF p_target IS NULL OR p_target < 1 OR p_target > 1000 THEN
    RAISE EXCEPTION 'The target is 1 to 1000' USING ERRCODE = '22023';
  END IF;
  IF p_starts_on IS NULL OR p_ends_on IS NULL OR p_ends_on < p_starts_on OR p_ends_on - p_starts_on > 92 THEN
    RAISE EXCEPTION 'Pick an end date after the start, at most 3 months later' USING ERRCODE = '22023';
  END IF;
  IF p_metric = 'active_days' AND p_target > p_ends_on - p_starts_on + 1 THEN
    RAISE EXCEPTION 'The target is more days than the challenge lasts' USING ERRCODE = '22023';
  END IF;
  IF NOT public.check_rate_limit('community_challenge:' || p_community::text, 20, 86400) THEN
    RAISE EXCEPTION 'Too many changes today, try again tomorrow' USING ERRCODE = '54000';
  END IF;

  IF p_id IS NULL THEN
    IF p_ends_on < current_date THEN
      RAISE EXCEPTION 'Pick an end date that has not passed' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.community_challenges (community_id, created_by, title, metric, target, starts_on, ends_on)
    VALUES (p_community, v_user, v_title, p_metric, p_target, p_starts_on, p_ends_on)
    RETURNING id INTO v_id;
    RETURN v_id;
  END IF;

  UPDATE public.community_challenges
  SET title = v_title, metric = p_metric, target = p_target, starts_on = p_starts_on, ends_on = p_ends_on
  WHERE id = p_id AND community_id = p_community
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Challenge not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.community_challenge_delete(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_community uuid;
BEGIN
  PERFORM public.community_me();
  SELECT c.community_id INTO v_community FROM public.community_challenges AS c WHERE c.id = p_id;
  IF v_community IS NULL THEN
    RAISE EXCEPTION 'Challenge not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.community_require_admin(v_community);
  DELETE FROM public.community_challenges WHERE id = p_id;
END;
$$;

-- Joins a challenge, or changes whether your name shows on its leaderboard.
CREATE OR REPLACE FUNCTION public.community_challenge_join(p_id uuid, p_show_name boolean DEFAULT false)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
  v_challenge public.community_challenges;
BEGIN
  SELECT * INTO v_challenge FROM public.community_challenges AS c WHERE c.id = p_id;
  IF NOT FOUND OR public.community_role(v_challenge.community_id, v_user) IS NULL THEN
    RAISE EXCEPTION 'Join the community to take part' USING ERRCODE = '42501';
  END IF;
  IF v_challenge.ends_on < current_date - 1 THEN
    RAISE EXCEPTION 'This challenge has ended' USING ERRCODE = '55000';
  END IF;
  IF NOT public.check_rate_limit('community_challenge_join:' || v_user::text, 60, 3600) THEN
    RAISE EXCEPTION 'Too many changes, try again later' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.community_challenge_entries (challenge_id, user_id, show_name)
  VALUES (p_id, v_user, COALESCE(p_show_name, false))
  ON CONFLICT (challenge_id, user_id) DO UPDATE SET show_name = EXCLUDED.show_name;
END;
$$;

CREATE OR REPLACE FUNCTION public.community_challenge_leave(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
BEGIN
  DELETE FROM public.community_challenge_entries WHERE challenge_id = p_id AND user_id = v_user;
END;
$$;

-- A community's current challenges and those that ended in the last 30 days,
-- with the caller's count and place, and the top ten. A name shows only for
-- those who chose to show it.
CREATE OR REPLACE FUNCTION public.community_challenge_list(p_community uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.community_me();
BEGIN
  IF NOT public.community_can_view(p_community, v_user) THEN
    RAISE EXCEPTION 'Community not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'title', c.title,
        'metric', c.metric,
        'target', c.target,
        'starts_on', c.starts_on,
        'ends_on', c.ends_on,
        'participants', lb.participants,
        'joined', lb.my_rank IS NOT NULL,
        'show_name', lb.my_show_name,
        'my_progress', lb.my_progress,
        'my_rank', lb.my_rank,
        'finishers', lb.finishers,
        'leaderboard', lb.top
      )
      ORDER BY c.ends_on < current_date, c.ends_on, c.created_at
    )
    FROM (
      SELECT * FROM public.community_challenges AS c0
      WHERE c0.community_id = p_community AND c0.ends_on >= current_date - 30
      ORDER BY c0.ends_on < current_date, c0.ends_on, c0.created_at
      LIMIT 20
    ) AS c
    CROSS JOIN LATERAL (
      SELECT count(*)::integer AS participants,
             count(*) FILTER (WHERE b.progress >= c.target)::integer AS finishers,
             max(b.rn) FILTER (WHERE b.user_id = v_user) AS my_rank,
             max(b.progress) FILTER (WHERE b.user_id = v_user) AS my_progress,
             bool_or(b.show_name) FILTER (WHERE b.user_id = v_user) AS my_show_name,
             COALESCE(jsonb_agg(jsonb_build_object(
               'rank', b.rn,
               'name', CASE WHEN b.show_name THEN public.community_person_name(b.user_id) END,
               'progress', b.progress,
               'is_me', b.user_id = v_user
             ) ORDER BY b.rn) FILTER (WHERE b.rn <= 10), '[]'::jsonb) AS top
      FROM (
        SELECT e.user_id, e.show_name, pr.progress,
               row_number() OVER (ORDER BY pr.progress DESC, e.joined_at, e.user_id)::integer AS rn
        FROM public.community_challenge_entries AS e
        CROSS JOIN LATERAL (SELECT public.community_challenge_progress(c.metric, c.starts_on, c.ends_on, e.user_id) AS progress) AS pr
        WHERE e.challenge_id = c.id
      ) AS b
    ) AS lb
  ), '[]'::jsonb);
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.fitness_active_days(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_workout_count(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_streak(uuid, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_prs(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_xp(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_challenge_progress(text, date, date, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_members_challenge_cleanup() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.portal_weekly_goal_set(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_progress(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_challenge_save(uuid, uuid, text, text, integer, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_challenge_delete(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_challenge_join(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_challenge_leave(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.community_challenge_list(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.portal_weekly_goal_set(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_progress(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_challenge_save(uuid, uuid, text, text, integer, date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_challenge_delete(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_challenge_join(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_challenge_leave(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.community_challenge_list(uuid) TO authenticated;

COMMIT;
