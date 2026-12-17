-- MTDRB Go pricing, the database side.
--
--   * Customers: the marketplace, communities and everything about their gym or
--     trainer membership stay free. Personal tracking (their own workout and food
--     log, saved meals, and with them Log by chat and the AI connector) is a
--     one-time Apple in-app purchase. apple-subscription-sync records it in
--     app_entitlements (entitlement 'tracking'); nothing else writes that table.
--     Staff of a business with an active plan (a gym's team, a personal trainer)
--     have it as part of that plan.
--   * The lock is here, not only in the app: a trigger refuses NEW personal
--     entries (fitness_food, fitness_workouts with user_id, fitness_meals) from
--     anyone without it, so the app, Log by chat and the AI connector all meet
--     the same rule. Reading, editing and deleting one's own entries never needs
--     it (a refund never locks anyone out of their own data), and the entries a
--     trainer logs for a client (member_id) are the trainer's, not gated.
--   * So that communities and progress work for everyone, a free daily check-in
--     ("I trained today", no detail) and a gym visit (an accepted check-in in
--     the gym's attendance, for a member linked to the app) each count as one
--     workout on a day with no logged workout. Streaks, weekly goals, XP, badges
--     and challenge counts all read workouts through fitness_workout_days(), so
--     they include them. XP keeps its caps and is still worked out from the log.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Purchases recorded from the App Store
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.app_entitlements (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  entitlement text NOT NULL CHECK (entitlement IN ('tracking')),
  status text NOT NULL CHECK (status IN ('active', 'revoked')),
  product_id text NOT NULL DEFAULT '' CHECK (char_length(product_id) <= 120),
  store text NOT NULL DEFAULT 'app_store' CHECK (char_length(store) <= 40),
  sandbox boolean NOT NULL DEFAULT false,
  purchased_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, entitlement)
);
ALTER TABLE public.app_entitlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.app_entitlements FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.app_entitlements IS
  'One-time App Store purchases a person holds (the tracking unlock). Written only by apple-subscription-sync with the service role.';

-- 'purchase' (bought the unlock), 'business' (staff of a business with an
-- active plan) or NULL (locked).
CREATE OR REPLACE FUNCTION public.fitness_tracking_via(p_user uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM public.app_entitlements AS e
                 WHERE e.user_id = p_user AND e.entitlement = 'tracking' AND e.status = 'active') THEN 'purchase'
    WHEN EXISTS (SELECT 1 FROM public.memberships AS m
                 WHERE m.user_id = p_user AND public.is_tenant_entitled(m.tenant_id)) THEN 'business'
  END;
$$;

-- Refuses a new personal entry from someone without the unlock.
CREATE OR REPLACE FUNCTION public.fitness_tracking_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.user_id IS NOT NULL AND public.fitness_tracking_via(NEW.user_id) IS NULL THEN
    RAISE EXCEPTION 'Logging your own workouts and food is part of MTDRB Go''s tracking unlock'
      USING ERRCODE = '42501', HINT = 'tracking_locked';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fitness_food_tracking_gate ON public.fitness_food;
CREATE TRIGGER fitness_food_tracking_gate
  BEFORE INSERT ON public.fitness_food
  FOR EACH ROW EXECUTE FUNCTION public.fitness_tracking_gate();

DROP TRIGGER IF EXISTS fitness_workouts_tracking_gate ON public.fitness_workouts;
CREATE TRIGGER fitness_workouts_tracking_gate
  BEFORE INSERT ON public.fitness_workouts
  FOR EACH ROW EXECUTE FUNCTION public.fitness_tracking_gate();

DROP TRIGGER IF EXISTS fitness_meals_tracking_gate ON public.fitness_meals;
CREATE TRIGGER fitness_meals_tracking_gate
  BEFORE INSERT ON public.fitness_meals
  FOR EACH ROW EXECUTE FUNCTION public.fitness_tracking_gate();

-- ---------------------------------------------------------------------------
-- 2. The free daily check-in
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.fitness_checkins (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (user_id, day)
);
ALTER TABLE public.fitness_checkins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.fitness_checkins FROM PUBLIC, anon, authenticated;

-- "I trained today" (or yesterday, for a late tap). p_day is the phone's date.
CREATE OR REPLACE FUNCTION public.portal_checkin(p_day date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  IF p_day IS NULL OR p_day < current_date - 2 OR p_day > current_date + 1 THEN
    RAISE EXCEPTION 'Check in for today or yesterday' USING ERRCODE = '22023';
  END IF;
  PERFORM public.fitness_rate_limit(v_user::text);
  INSERT INTO public.fitness_checkins (user_id, day) VALUES (v_user, p_day)
  ON CONFLICT (user_id, day) DO NOTHING;
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_checkin_undo(p_day date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  DELETE FROM public.fitness_checkins WHERE user_id = v_user AND day = p_day;
END;
$$;

-- What the app needs to show the right buttons: whether personal tracking is
-- unlocked (and how), and the check-ins on the phone's today and yesterday.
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
    'via', v_via,
    'checked_in_today', EXISTS (SELECT 1 FROM public.fitness_checkins AS c WHERE c.user_id = v_user AND c.day = p_today),
    'checked_in_yesterday', EXISTS (SELECT 1 FROM public.fitness_checkins AS c WHERE c.user_id = v_user AND c.day = p_today - 1)
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Counting workouts: logged, or a check-in / gym visit on a day without one
-- ---------------------------------------------------------------------------

-- One row per day from p_from to p_to with at least one workout: the workouts
-- logged in time (own, and those a trainer logged for a linked membership), or
-- 1 for a day with only a check-in or a gym visit.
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
           COALESCE((SELECT z.name FROM pg_catalog.pg_timezone_names AS z
                     WHERE z.name = (SELECT gs.metadata #>> '{general,timezone}'
                                     FROM public.gym_settings AS gs WHERE gs.tenant_id = m.tenant_id)
                     LIMIT 1), 'Asia/Riyadh') AS tz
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

-- Days with something logged in time, a check-in or a gym visit.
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
  SELECT d.day FROM public.fitness_workout_days(p_user, p_from, p_to) AS d;
$$;

CREATE OR REPLACE FUNCTION public.fitness_workout_count(p_user uuid, p_from date, p_to date)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(sum(d.workouts), 0)::integer FROM public.fitness_workout_days(p_user, p_from, p_to) AS d;
$$;

-- Same as in 20261216090000_progress_and_challenges.sql, except that workouts
-- come from fitness_workout_days() (still at most 2 a day).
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
      COALESCE((SELECT sum(LEAST(d.workouts, 2)) FROM public.fitness_workout_days(p_user, p_from, p_to) AS d), 0)::integer AS workouts,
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

-- ---------------------------------------------------------------------------
-- 4. Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.fitness_tracking_via(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_tracking_gate() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_workout_days(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_active_days(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_workout_count(uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fitness_xp(uuid, date, date) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.portal_checkin(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_checkin_undo(date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_tracking_status(date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.portal_checkin(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_checkin_undo(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_tracking_status(date) TO authenticated;

COMMIT;
