-- Booking rules that are really applied, and a waitlist people can join themselves.
--
--   * The rules are the business's: gym_settings.metadata.booking, written by
--     booking_rules_save(). A class can have its own opening, closing and cancellation times
--     and its own waitlist setting (classes.metadata.booking). They used to be a form on each
--     branch that nothing read.
--   * They bind people booking for themselves (the portal_* functions). The front desk can
--     always book, cancel and promote: the roster shows the rule, the desk decides.
--   * Cancelling after the cut-off still works (the place is worth more to the next person
--     than to an empty mat), but counts as a late cancellation. Late cancellations and
--     no-shows are strikes; with a limit set, reaching it pauses booking for some days.
--     Strikes are worked out from the bookings, never stored, and staff can excuse one.
--   * Customers join and leave a full class's waitlist in the app. A place that comes free,
--     or is added by raising the capacity, goes to the first of them who can take it.
--
-- Nothing is switched on for anybody by this file, except where a gym had changed the
-- branch form away from its defaults. See DEPLOYMENT.md, "Booking rules and the waitlist".

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. The rules
-- ---------------------------------------------------------------------------

-- A whole number within its limits, or the fallback: metadata is a free-form column, and
-- a mistake in it must not stop people booking.
CREATE OR REPLACE FUNCTION public.booking_rule_int(p_value jsonb, p_min integer, p_max integer, p_fallback integer)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN jsonb_typeof(p_value) = 'number'
              THEN LEAST(GREATEST(trunc((p_value #>> '{}')::numeric), p_min), p_max)::integer
              ELSE p_fallback END;
$$;

-- The rules in force: the business's, with a class's own on top. 0 always means "no rule".
--   open_days      booking opens this many days before the class
--   close_hours    booking closes this many hours before it starts
--   cancel_hours   cancelling later than this counts as late
--   per_day        most classes one person may hold on one day
--   waitlist       customers may join the waitlist; waitlist_max its length
--   promote_hours  nobody is moved up later than this before the start
--   strike_limit   strikes within strike_days that pause booking for block_days
CREATE OR REPLACE FUNCTION public.booking_rules_of(p_saved jsonb, p_class jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'open_days', public.booking_rule_int(p_class -> 'open_days', 0, 365, public.booking_rule_int(p_saved -> 'open_days', 0, 365, 0)),
    'close_hours', public.booking_rule_int(p_class -> 'close_hours', 0, 168, public.booking_rule_int(p_saved -> 'close_hours', 0, 168, 0)),
    'cancel_hours', public.booking_rule_int(p_class -> 'cancel_hours', 0, 168, public.booking_rule_int(p_saved -> 'cancel_hours', 0, 168, 0)),
    'per_day', public.booking_rule_int(p_saved -> 'per_day', 0, 20, 0),
    'waitlist', CASE WHEN jsonb_typeof(p_class -> 'waitlist') = 'boolean' THEN (p_class ->> 'waitlist')::boolean
                     WHEN jsonb_typeof(p_saved -> 'waitlist') = 'boolean' THEN (p_saved ->> 'waitlist')::boolean
                     ELSE true END,
    'waitlist_max', public.booking_rule_int(p_class -> 'waitlist_max', 0, 200, public.booking_rule_int(p_saved -> 'waitlist_max', 0, 200, 0)),
    'promote_hours', public.booking_rule_int(p_saved -> 'promote_hours', 0, 72, 0),
    'strike_limit', public.booking_rule_int(p_saved -> 'strike_limit', 0, 20, 0),
    'strike_days', public.booking_rule_int(p_saved -> 'strike_days', 1, 365, 30),
    'block_days', public.booking_rule_int(p_saved -> 'block_days', 1, 90, 7),
    -- When the limit was switched on (seconds since 1970): what came before does not count.
    'strikes_from', public.booking_rule_int(p_saved -> 'strikes_from', 0, 2147483647, 0));
$$;

CREATE OR REPLACE FUNCTION public.class_booking_rules(p_class public.classes)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.booking_rules_of(
    (SELECT g.metadata -> 'booking' FROM public.gym_settings AS g WHERE g.tenant_id = p_class.tenant_id),
    p_class.metadata -> 'booking');
$$;

CREATE OR REPLACE FUNCTION public.booking_rules_save(p_rules jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
  v_old jsonb;
  v_new jsonb;
  v_key text;
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'admin') THEN
    RAISE EXCEPTION 'Only an admin can change the booking rules' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_rules) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Unknown booking rules' USING ERRCODE = '22023';
  END IF;
  v_new := public.booking_rules_of(p_rules);
  -- Refuse what would have been read as something else, rather than saving it silently.
  FOR v_key IN SELECT k FROM jsonb_object_keys(p_rules) AS k WHERE k <> 'strikes_from' LOOP
    IF NOT (v_new ? v_key) OR (p_rules -> v_key) IS DISTINCT FROM (v_new -> v_key) THEN
      RAISE EXCEPTION 'The booking rule % is not valid', v_key USING ERRCODE = '22023', HINT = v_key;
    END IF;
  END LOOP;

  SELECT public.booking_rules_of(g.metadata -> 'booking') INTO v_old
  FROM public.gym_settings AS g WHERE g.tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Save the business details first' USING ERRCODE = 'P0002';
  END IF;
  v_new := v_new || jsonb_build_object('strikes_from', CASE
    WHEN (v_new ->> 'strike_limit')::integer > 0 AND (v_old ->> 'strike_limit')::integer = 0 THEN floor(extract(epoch FROM now()))::bigint
    ELSE (v_old ->> 'strikes_from')::bigint END);
  UPDATE public.gym_settings AS g
  SET metadata = COALESCE(g.metadata, '{}'::jsonb) || jsonb_build_object('booking', v_new)
  WHERE g.tenant_id = v_tenant;
  RETURN v_new;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. What the rules mean for one class and one person
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.class_booking_opens_at(p_class public.classes, p_rules jsonb)
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  -- Midnight in the business's own zone, so a whole day opens at once.
  SELECT CASE WHEN (p_rules ->> 'open_days')::integer > 0 THEN (
    SELECT (((p_class.start_time AT TIME ZONE z.tz)::date - (p_rules ->> 'open_days')::integer)::timestamp AT TIME ZONE z.tz)
    FROM (SELECT public.fitness_time_zone((SELECT g.metadata #>> '{general,timezone}' FROM public.gym_settings AS g
                                           WHERE g.tenant_id = p_class.tenant_id)) AS tz) AS z) END;
$$;

-- The last moment a booking can be cancelled without it counting as late; NULL when there
-- is no such moment: no rule, or the place came from the waitlist after it had passed.
CREATE OR REPLACE FUNCTION public.class_cancel_free_until(p_class public.classes, p_rules jsonb, p_booking_metadata jsonb)
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN x.hours > 0
               AND NOT COALESCE((p_booking_metadata ->> 'promoted_at')::timestamptz > p_class.start_time - make_interval(hours => x.hours), false)
              THEN p_class.start_time - make_interval(hours => x.hours) END
  FROM (SELECT (p_rules ->> 'cancel_hours')::integer AS hours) AS x;
$$;

-- Strikes that still count, and until when booking is paused (NULL: it is not).
CREATE OR REPLACE FUNCTION public.member_booking_strikes(p_member_id uuid, p_rules jsonb)
RETURNS TABLE (strikes integer, blocked_until timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH rules AS (
    SELECT (p_rules ->> 'strike_limit')::integer AS lim, make_interval(days => (p_rules ->> 'strike_days')::integer) AS span,
           make_interval(days => (p_rules ->> 'block_days')::integer) AS pause, to_timestamp((p_rules ->> 'strikes_from')::bigint) AS since
  ),
  struck AS (
    SELECT CASE WHEN b.status = 'no_show' THEN c.start_time ELSE (b.metadata ->> 'cancelled_at')::timestamptz END AS at
    FROM public.class_bookings AS b JOIN public.classes AS c ON c.id = b.class_id
    WHERE b.member_id = p_member_id
      AND (b.status = 'no_show' OR (b.status = 'cancelled' AND b.metadata ->> 'late_cancel' = 'true'))
      AND b.metadata ->> 'excused' IS DISTINCT FROM 'true'
  ),
  counted AS (
    SELECT s.at, (SELECT count(*) FROM struck AS e WHERE e.at <= s.at AND e.at > s.at - r.span AND e.at >= r.since) AS n
    FROM struck AS s CROSS JOIN rules AS r
    WHERE r.lim > 0 AND s.at >= r.since AND s.at > now() - GREATEST(r.span, r.pause)
  )
  SELECT (SELECT count(*)::integer FROM counted AS k WHERE k.at > now() - r.span),
         (SELECT max(k.at + r.pause) FROM counted AS k WHERE k.n >= r.lim AND k.at + r.pause > now())
  FROM rules AS r;
$$;

-- The places a person holds on the class's day, without this class.
CREATE OR REPLACE FUNCTION public.member_places_that_day(p_member_id uuid, p_class public.classes)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT count(*)::integer
  FROM public.class_bookings AS b JOIN public.classes AS c ON c.id = b.class_id
  WHERE b.member_id = p_member_id AND b.status IN ('booked', 'checked_in', 'completed')
    AND c.id <> p_class.id AND c.tenant_id = p_class.tenant_id AND c.status <> 'cancelled'
    AND c.start_time BETWEEN p_class.start_time - interval '1 day' AND p_class.start_time + interval '1 day'
    AND public.attendance_local_date(c.tenant_id, c.start_time) = public.attendance_local_date(p_class.tenant_id, p_class.start_time);
$$;

-- ---------------------------------------------------------------------------
-- 3. The waitlist
-- ---------------------------------------------------------------------------

-- The next person waiting who may take the place: first in, first out, passing over a
-- lapsed membership, someone frozen or gone by the day of the class, and someone who
-- already has as many classes that day as the rules allow. They keep their turn.
CREATE OR REPLACE FUNCTION public.class_waitlist_next(p_class_id uuid)
RETURNS public.class_waitlist
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH this AS MATERIALIZED (
    SELECT c.id, c AS class, (public.class_booking_rules(c) ->> 'per_day')::integer AS per_day,
           public.attendance_local_date(c.tenant_id, now()) AS today,
           public.attendance_local_date(c.tenant_id, c.start_time) AS day
    FROM public.classes AS c WHERE c.id = p_class_id
  )
  SELECT w.*
  FROM this AS t
  JOIN public.class_waitlist AS w ON w.class_id = t.id AND w.status IN ('waiting', 'notified')
  JOIN public.members AS m ON m.id = w.member_id AND m.tenant_id = w.tenant_id
  WHERE public.member_can_book_on(m, t.today) AND NOT public.member_away_on(m, t.day)
    AND (t.per_day = 0 OR public.member_places_that_day(m.id, t.class) < t.per_day)
  ORDER BY w.position, w.created_at, w.id
  LIMIT 1;
$$;

-- Fills the free places of a class that has not started, until nobody can take one or it
-- is too close to the start to spring a place on somebody. The caller holds the class row.
CREATE OR REPLACE FUNCTION public.class_waitlist_fill(p_class public.classes)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_next public.class_waitlist;
BEGIN
  IF p_class.status <> 'scheduled'
     OR p_class.start_time - make_interval(hours => (public.class_booking_rules(p_class) ->> 'promote_hours')::integer) <= now()
     OR NOT public.is_tenant_entitled(p_class.tenant_id) THEN
    RETURN;
  END IF;
  WHILE public.class_places_taken(p_class.id) < p_class.capacity LOOP
    v_next := public.class_waitlist_next(p_class.id);
    EXIT WHEN v_next.id IS NULL;
    PERFORM public.class_waitlist_give_place(v_next);
  END LOOP;
END;
$$;

-- As before; what happens to a free place is now class_waitlist_fill()'s.
CREATE OR REPLACE FUNCTION public.class_bookings_keep_roster()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.class_bookings;
  v_had boolean := false;
  v_has boolean := false;
  v_class public.classes;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    v_had := COALESCE(OLD.status IN ('booked', 'checked_in', 'completed'), false);
    v_row := OLD;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    v_has := COALESCE(NEW.status IN ('booked', 'checked_in', 'completed'), false);
    v_row := NEW;
  END IF;
  IF v_had = v_has THEN
    RETURN NULL;
  END IF;

  -- Nothing to keep when the class (or its whole business) is being deleted, and a
  -- booking pointed at another business's class must not touch it.
  SELECT * INTO v_class FROM public.classes AS c
  WHERE c.id = v_row.class_id AND c.tenant_id = v_row.tenant_id
    AND EXISTS (SELECT 1 FROM public.tenants AS t WHERE t.id = c.tenant_id)
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_has THEN
    -- Someone with a place is no longer waiting for one.
    DELETE FROM public.class_waitlist AS w WHERE w.class_id = v_class.id AND w.member_id = v_row.member_id;
  ELSE
    PERFORM public.class_waitlist_fill(v_class);
  END IF;

  PERFORM public.class_recount_bookings(v_class.id);
  RETURN NULL;
END;
$$;

-- A bigger room is free places too, as is a cancelled class that is on again.
CREATE OR REPLACE FUNCTION public.classes_fill_from_waitlist()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.class_waitlist_fill(NEW);
  RETURN NULL;
END;
$$;
CREATE TRIGGER classes_fill_from_waitlist
  AFTER UPDATE OF capacity, status ON public.classes
  FOR EACH ROW WHEN (NEW.capacity > OLD.capacity OR (NEW.status = 'scheduled' AND OLD.status = 'cancelled'))
  EXECUTE FUNCTION public.classes_fill_from_waitlist();

-- A booking that changes starts clean: what was noted about the old state (cancelled late,
-- excused, moved up from the waitlist) says nothing about the new one.
CREATE OR REPLACE FUNCTION public.class_bookings_clear_notes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.metadata := COALESCE(NEW.metadata, '{}'::jsonb) - 'excused';
  IF NEW.status <> 'cancelled' THEN
    NEW.metadata := NEW.metadata - 'late_cancel' - 'cancelled_by' - 'cancelled_at';
    IF OLD.status = 'cancelled' AND NEW.metadata -> 'promoted_at' IS NOT DISTINCT FROM OLD.metadata -> 'promoted_at' THEN
      NEW.metadata := NEW.metadata - 'promoted_at';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER class_bookings_clear_notes
  BEFORE UPDATE OF status ON public.class_bookings
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.class_bookings_clear_notes();

-- ---------------------------------------------------------------------------
-- 4. Booking for oneself, under the rules
-- ---------------------------------------------------------------------------

-- Refuses whoever may not book in this class for themselves, and says why. The HINT is
-- for the apps to word it in the reader's language.
CREATE OR REPLACE FUNCTION public.portal_booking_check(p_member public.members, p_class public.classes, p_rules jsonb)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_day date := public.attendance_local_date(p_class.tenant_id, p_class.start_time);
  v_opens timestamptz := public.class_booking_opens_at(p_class, p_rules);
  v_blocked timestamptz;
BEGIN
  IF p_class.status <> 'scheduled' OR p_class.start_time <= now() THEN
    RAISE EXCEPTION 'This class can no longer be booked' USING ERRCODE = '55000', HINT = 'class_gone';
  END IF;
  IF v_day BETWEEN p_member.freeze_from AND p_member.freeze_until THEN
    RAISE EXCEPTION 'Your membership is frozen on that day' USING ERRCODE = '55000', HINT = 'frozen';
  END IF;
  IF v_day > p_member.cancel_at THEN
    RAISE EXCEPTION 'Your membership ends before this class' USING ERRCODE = '55000', HINT = 'leaving';
  END IF;
  SELECT s.blocked_until INTO v_blocked FROM public.member_booking_strikes(p_member.id, p_rules) AS s;
  IF v_blocked IS NOT NULL THEN
    RAISE EXCEPTION 'Booking is paused after late cancellations or missed classes' USING ERRCODE = '55000', HINT = 'blocked';
  END IF;
  IF v_opens > now() THEN
    RAISE EXCEPTION 'Booking for this class is not open yet' USING ERRCODE = '55000', HINT = 'not_open';
  END IF;
  IF p_class.start_time - make_interval(hours => (p_rules ->> 'close_hours')::integer) <= now() THEN
    RAISE EXCEPTION 'Booking for this class has closed' USING ERRCODE = '55000', HINT = 'closed';
  END IF;
  IF (p_rules ->> 'per_day')::integer > 0
     AND public.member_places_that_day(p_member.id, p_class) >= (p_rules ->> 'per_day')::integer THEN
    RAISE EXCEPTION 'You have booked as many classes as allowed on that day' USING ERRCODE = '55000', HINT = 'day_limit';
  END IF;
END;
$$;

-- The member, locked, when they may book here at all today.
CREATE OR REPLACE FUNCTION public.portal_booking_member(p_member_id uuid)
RETURNS public.members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.portal_my_member(p_member_id);
BEGIN
  IF NOT public.check_rate_limit('portal_book:' || (SELECT auth.uid())::text, 60, 3600) THEN
    RAISE EXCEPTION 'Too many bookings, try again later' USING ERRCODE = '54000';
  END IF;
  IF NOT public.is_tenant_entitled(v_member.tenant_id)
     OR EXISTS (SELECT 1 FROM public.platform_suspensions AS s WHERE s.tenant_id = v_member.tenant_id) THEN
    RAISE EXCEPTION 'Online booking is not available here right now' USING ERRCODE = '55000';
  END IF;
  -- Two bookings at once must not both be the last one the day allows.
  SELECT * INTO v_member FROM public.members AS m WHERE m.id = v_member.id FOR NO KEY UPDATE;
  IF v_member.freeze_from <= public.attendance_local_date(v_member.tenant_id, now()) AND NOT public.portal_member_can_book(v_member) THEN
    RAISE EXCEPTION 'Your membership is frozen' USING ERRCODE = '55000', HINT = 'frozen';
  END IF;
  IF NOT public.portal_member_can_book(v_member) THEN
    RAISE EXCEPTION 'Your membership is not active, renew it to book' USING ERRCODE = '55000', HINT = 'not_active';
  END IF;
  RETURN v_member;
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_book_class(p_member_id uuid, p_class_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.portal_booking_member(p_member_id);
  v_class public.classes;
  v_booking public.class_bookings;
BEGIN
  SELECT * INTO v_class FROM public.classes AS c
  WHERE c.id = p_class_id AND c.tenant_id = v_member.tenant_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_booking FROM public.class_bookings AS b
  WHERE b.class_id = v_class.id AND b.member_id = v_member.id;
  IF FOUND AND v_booking.status IN ('booked', 'checked_in', 'completed') AND v_class.status = 'scheduled' AND v_class.start_time > now() THEN
    RETURN v_booking.id;
  END IF;
  PERFORM public.portal_booking_check(v_member, v_class, public.class_booking_rules(v_class));
  IF public.class_places_taken(v_class.id) >= v_class.capacity THEN
    RAISE EXCEPTION 'This class is full' USING ERRCODE = '55000', HINT = 'class_full';
  END IF;

  INSERT INTO public.class_bookings AS b (tenant_id, class_id, member_id, status, metadata)
  VALUES (v_member.tenant_id, v_class.id, v_member.id, 'booked', jsonb_build_object('source', 'customer_app'))
  ON CONFLICT (class_id, member_id) DO UPDATE
  SET status = 'booked', check_in_time = NULL, check_out_time = NULL,
      metadata = COALESCE(b.metadata, '{}'::jsonb) || EXCLUDED.metadata || jsonb_build_object('rebooked_at', now())
  RETURNING b.id INTO v_booking.id;
  RETURN v_booking.id;
END;
$$;

-- Answers whether it was late and what that means, so the app can say so. (It answered
-- nothing before; an app that ignores the answer still cancels.)
DROP FUNCTION public.portal_cancel_booking(uuid);
CREATE FUNCTION public.portal_cancel_booking(p_booking_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_booking public.class_bookings;
  v_class public.classes;
  v_rules jsonb;
  v_late boolean;
  v_strikes record;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  SELECT b.* INTO v_booking FROM public.class_bookings AS b
  JOIN public.members AS m ON m.id = b.member_id
  WHERE b.id = p_booking_id AND m.user_id = (SELECT auth.uid())
  FOR UPDATE OF b;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_class FROM public.classes AS c WHERE c.id = v_booking.class_id FOR UPDATE;
  IF v_booking.status <> 'booked' OR v_class.start_time <= now() THEN
    RAISE EXCEPTION 'This booking can no longer be cancelled' USING ERRCODE = '55000', HINT = 'booking_gone';
  END IF;
  v_rules := public.class_booking_rules(v_class);
  -- Nobody is late for a class the business called off.
  v_late := v_class.status = 'scheduled' AND COALESCE(public.class_cancel_free_until(v_class, v_rules, v_booking.metadata) < now(), false);
  UPDATE public.class_bookings AS b
  SET status = 'cancelled',
      metadata = COALESCE(b.metadata, '{}'::jsonb) || jsonb_build_object('cancelled_by', 'customer', 'cancelled_at', now(), 'late_cancel', v_late)
  WHERE b.id = v_booking.id;
  SELECT * INTO v_strikes FROM public.member_booking_strikes(v_booking.member_id, v_rules);
  RETURN jsonb_build_object('late', v_late, 'strikes', v_strikes.strikes, 'strike_limit', (v_rules ->> 'strike_limit')::integer,
                            'blocked_until', v_strikes.blocked_until);
END;
$$;

CREATE OR REPLACE FUNCTION public.class_waitlist_position(p_class_id uuid, p_member_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT x.n::integer FROM (
    SELECT w.member_id, row_number() OVER (ORDER BY w.position, w.created_at, w.id) AS n
    FROM public.class_waitlist AS w WHERE w.class_id = p_class_id AND w.status IN ('waiting', 'notified')
  ) AS x WHERE x.member_id = p_member_id;
$$;

CREATE OR REPLACE FUNCTION public.portal_waitlist_join(p_member_id uuid, p_class_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.portal_booking_member(p_member_id);
  v_class public.classes;
  v_rules jsonb;
  v_max integer;
BEGIN
  SELECT * INTO v_class FROM public.classes AS c
  WHERE c.id = p_class_id AND c.tenant_id = v_member.tenant_id
  FOR UPDATE;
  -- A 1:1 session someone else has booked is not on offer, so there is nothing to wait for.
  IF NOT FOUND OR v_class.capacity <= 1 THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.class_bookings AS b WHERE b.class_id = v_class.id AND b.member_id = v_member.id
               AND b.status IN ('booked', 'checked_in', 'completed')) THEN
    RAISE EXCEPTION 'You are already booked in this class' USING ERRCODE = '55000', HINT = 'already_booked';
  END IF;
  IF public.class_waitlist_position(v_class.id, v_member.id) IS NULL THEN
    v_rules := public.class_booking_rules(v_class);
    v_max := (v_rules ->> 'waitlist_max')::integer;
    PERFORM public.portal_booking_check(v_member, v_class, v_rules);
    IF NOT (v_rules ->> 'waitlist')::boolean THEN
      RAISE EXCEPTION 'This class has no waitlist' USING ERRCODE = '55000', HINT = 'no_waitlist';
    END IF;
    IF public.class_places_taken(v_class.id) < v_class.capacity THEN
      RAISE EXCEPTION 'This class still has places: book it' USING ERRCODE = '55000', HINT = 'has_places';
    END IF;
    IF v_max > 0 AND (SELECT count(*) FROM public.class_waitlist AS w WHERE w.class_id = v_class.id AND w.status IN ('waiting', 'notified')) >= v_max THEN
      RAISE EXCEPTION 'The waitlist is full' USING ERRCODE = '55000', HINT = 'waitlist_full';
    END IF;
    INSERT INTO public.class_waitlist (tenant_id, class_id, member_id, position, status, metadata)
    VALUES (v_class.tenant_id, v_class.id, v_member.id,
            (SELECT COALESCE(max(w.position), 0) + 1 FROM public.class_waitlist AS w WHERE w.class_id = v_class.id),
            'waiting', jsonb_build_object('source', 'customer_app'))
    ON CONFLICT (class_id, member_id) DO UPDATE
    SET status = 'waiting', position = EXCLUDED.position, created_at = now(), notified_at = NULL, metadata = EXCLUDED.metadata;
  END IF;
  RETURN jsonb_build_object('position', public.class_waitlist_position(v_class.id, v_member.id));
END;
$$;

-- Leaving is always possible, whatever became of the membership or the class.
CREATE OR REPLACE FUNCTION public.portal_waitlist_leave(p_member_id uuid, p_class_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.portal_my_member(p_member_id);
BEGIN
  DELETE FROM public.class_waitlist AS w WHERE w.class_id = p_class_id AND w.member_id = v_member.id;
END;
$$;

-- As before, plus what the rules mean for each class: when booking opens and closes, until
-- when this person's booking can be cancelled freely, and the waitlist.
DROP FUNCTION public.portal_classes(uuid, integer);
CREATE FUNCTION public.portal_classes(p_member_id uuid, p_days integer DEFAULT 14)
RETURNS TABLE (
  class_id uuid, name text, description text, start_time timestamptz, end_time timestamptz, room text, trainer_name text,
  capacity integer, spots_left integer, booking_id uuid, booking_status text,
  opens_at timestamptz, closes_at timestamptz, cancel_free_until timestamptz,
  waitlist_open boolean, waitlist_count integer, waitlist_position integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.portal_my_member(p_member_id);
  v_days integer := LEAST(GREATEST(COALESCE(p_days, 14), 1), 60);
BEGIN
  RETURN QUERY
    SELECT c.id, c.name, c.description, c.start_time, c.end_time, c.room,
           (SELECT concat_ws(' ', tr.first_name, tr.last_name) FROM public.trainers AS tr WHERE tr.id = c.trainer_id),
           c.capacity, GREATEST(c.capacity - public.class_places_taken(c.id), 0),
           mine.id, mine.status,
           public.class_booking_opens_at(c, r.rules),
           c.start_time - make_interval(hours => (r.rules ->> 'close_hours')::integer),
           CASE WHEN mine.status = 'booked' THEN public.class_cancel_free_until(c, r.rules, mine.metadata) END,
           c.capacity > 1 AND (r.rules ->> 'waitlist')::boolean
             AND ((r.rules ->> 'waitlist_max')::integer = 0 OR q.n < (r.rules ->> 'waitlist_max')::integer),
           q.n, public.class_waitlist_position(c.id, v_member.id)
    FROM public.classes AS c
    CROSS JOIN LATERAL (SELECT public.class_booking_rules(c) AS rules OFFSET 0) AS r
    CROSS JOIN LATERAL (SELECT count(*)::integer AS n FROM public.class_waitlist AS w
                        WHERE w.class_id = c.id AND w.status IN ('waiting', 'notified')) AS q
    LEFT JOIN public.class_bookings AS mine ON mine.class_id = c.id AND mine.member_id = v_member.id
    WHERE c.tenant_id = v_member.tenant_id
      AND c.status = 'scheduled'
      AND c.start_time > now()
      AND c.start_time < now() + make_interval(days => v_days)
      -- A 1:1 session that belongs to someone else is not on offer.
      AND (c.capacity > 1 OR mine.id IS NOT NULL OR NOT EXISTS (
            SELECT 1 FROM public.class_bookings AS b WHERE b.class_id = c.id AND b.status IN ('booked', 'checked_in', 'completed')))
    ORDER BY c.start_time
    LIMIT 200;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. The front desk: the rules on the roster, and excusing a strike
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.class_roster_json(p_class_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'class', jsonb_build_object(
      'id', c.id, 'name', c.name, 'status', c.status, 'room', c.room,
      'start_time', c.start_time, 'end_time', c.end_time, 'capacity', c.capacity,
      'rules', r.rules - 'strikes_from',
      'taken', t.n, 'spots_left', GREATEST(c.capacity - t.n, 0),
      'trainer', (SELECT NULLIF(btrim(concat_ws(' ', tr.first_name, tr.last_name)), '')
                  FROM public.trainers AS tr WHERE tr.id = c.trainer_id AND tr.tenant_id = c.tenant_id)),
    'bookings', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', b.id, 'member_id', m.id, 'first_name', m.first_name, 'last_name', m.last_name, 'phone', m.phone,
               'status', b.status, 'check_in_time', b.check_in_time, 'booked_at', b.created_at,
               'from_waitlist', b.metadata ->> 'source' = 'waitlist',
               'late_cancel', COALESCE(b.status = 'cancelled' AND b.metadata ->> 'late_cancel' = 'true', false),
               'excused', COALESCE(b.metadata ->> 'excused' = 'true', false),
               'strikes', s.strikes, 'blocked_until', s.blocked_until,
               'plan', m.membership_type, 'expiry_date', m.expiry_date,
               'can_book', public.member_can_book_on(m, day.today) AND NOT public.member_away_on(m, day.that_day))
             ORDER BY m.first_name, m.last_name, b.id)
      FROM public.class_bookings AS b
      JOIN public.members AS m ON m.id = b.member_id AND m.tenant_id = b.tenant_id
      -- Strikes are looked up only where a limit gives them a meaning.
      LEFT JOIN LATERAL public.member_booking_strikes(m.id, r.rules) AS s ON (r.rules ->> 'strike_limit')::integer > 0
      WHERE b.class_id = c.id AND b.tenant_id = c.tenant_id), '[]'::jsonb),
    'waitlist', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', w.id, 'member_id', m.id, 'first_name', m.first_name, 'last_name', m.last_name, 'phone', m.phone,
               'joined_at', w.created_at, 'plan', m.membership_type, 'expiry_date', m.expiry_date,
               'can_book', public.member_can_book_on(m, day.today) AND NOT public.member_away_on(m, day.that_day))
             ORDER BY w.position, w.created_at, w.id)
      FROM public.class_waitlist AS w
      JOIN public.members AS m ON m.id = w.member_id AND m.tenant_id = w.tenant_id
      WHERE w.class_id = c.id AND w.tenant_id = c.tenant_id AND w.status IN ('waiting', 'notified')), '[]'::jsonb))
  FROM public.classes AS c
  CROSS JOIN LATERAL (SELECT public.class_places_taken(c.id) AS n) AS t
  CROSS JOIN LATERAL (SELECT public.class_booking_rules(c) AS rules OFFSET 0) AS r
  -- OFFSET 0 keeps this a step of its own: worked out once, not for every person.
  CROSS JOIN LATERAL (SELECT public.attendance_local_date(c.tenant_id, now()) AS today,
                             public.attendance_local_date(c.tenant_id, c.start_time) AS that_day OFFSET 0) AS day
  WHERE c.id = p_class_id;
$function$;

-- A late cancellation or a no-show with a good reason does not count.
CREATE OR REPLACE FUNCTION public.class_booking_excuse(p_booking_id uuid, p_excused boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.class_roster_writer();
  v_class uuid;
BEGIN
  UPDATE public.class_bookings AS b
  SET metadata = (COALESCE(b.metadata, '{}'::jsonb) - 'excused') || CASE WHEN p_excused IS FALSE THEN '{}'::jsonb ELSE '{"excused": true}'::jsonb END
  WHERE b.id = p_booking_id AND b.tenant_id = v_tenant
    AND (b.status = 'no_show' OR (b.status = 'cancelled' AND b.metadata ->> 'late_cancel' = 'true'))
  RETURNING b.class_id INTO v_class;
  IF v_class IS NULL THEN
    RAISE EXCEPTION 'There is no strike on this booking' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.class_roster_json(v_class);
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. What customers see: freezes, cancellations, waitlists
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.portal_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_memberships jsonb;
  v_upcoming jsonb;
  v_invoices jsonb;
  v_requests jsonb;
  v_joins jsonb;
  v_waitlists jsonb;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.tenant_name), '[]'::jsonb) INTO v_memberships
  FROM (
    SELECT m.id AS member_id, t.id AS tenant_id, t.name AS tenant_name, t.kind AS tenant_kind,
           g.currency,
           m.first_name, m.last_name, m.status, m.membership_status,
           m.plan_id, m.membership_type AS plan_name, m.join_date, m.expiry_date,
           CASE WHEN m.expiry_date IS NULL THEN NULL
                ELSE m.expiry_date - public.attendance_local_date(m.tenant_id, now()) END AS days_left,
           public.portal_member_can_book(m) AS can_book,
           m.cancel_at,
           CASE WHEN m.freeze_from IS NOT NULL THEN jsonb_build_object(
             'from', m.freeze_from, 'until', m.freeze_until, 'active', m.status = 'suspended') END AS freeze,
           public.booking_rules_of(g.metadata -> 'booking') - 'strikes_from' AS booking_rules,
           st.strikes, st.blocked_until AS booking_blocked_until,
           (SELECT concat_ws(' ', tr.first_name, tr.last_name) FROM public.trainers AS tr WHERE tr.id = m.trainer_id) AS trainer_name,
           (SELECT COALESCE(sum(GREATEST(COALESCE(i.total, i.amount) - COALESCE(i.paid_amount, 0), 0)), 0)
              FROM public.invoices AS i
             WHERE i.member_id = m.id AND i.status IN ('pending', 'overdue')) AS amount_due,
           (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', pl.id, 'name', pl.name, 'price', pl.price,
                                                         'duration_days', pl.duration) ORDER BY pl.price), '[]'::jsonb)
              FROM public.plans AS pl WHERE pl.tenant_id = m.tenant_id AND pl.status = 'active') AS plans,
           (SELECT COALESCE(jsonb_agg(r.kind), '[]'::jsonb) FROM public.membership_requests AS r
             WHERE r.member_id = m.id AND r.status = 'pending') AS pending_requests,
           public.is_tenant_entitled(m.tenant_id)
             AND NOT EXISTS (SELECT 1 FROM public.platform_suspensions AS s WHERE s.tenant_id = m.tenant_id) AS tenant_active
    FROM public.members AS m
    JOIN public.tenants AS t ON t.id = m.tenant_id
    LEFT JOIN public.gym_settings AS g ON g.tenant_id = m.tenant_id
    LEFT JOIN LATERAL public.member_booking_strikes(m.id, public.booking_rules_of(g.metadata -> 'booking')) AS st ON true
    WHERE m.user_id = v_user
  ) AS x;

  SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.start_time), '[]'::jsonb) INTO v_upcoming
  FROM (
    SELECT b.id AS booking_id, b.status, b.member_id,
           -- Moved up from the waitlist: the app tells them they have a place.
           COALESCE(b.metadata ->> 'source' = 'waitlist', false) AS from_waitlist, b.metadata ->> 'promoted_at' AS promoted_at,
           CASE WHEN b.status = 'booked' THEN public.class_cancel_free_until(c, public.class_booking_rules(c), b.metadata) END AS cancel_free_until,
           c.id AS class_id, c.name, c.start_time, c.end_time, c.room,
           t.id AS tenant_id, t.name AS tenant_name, t.kind AS tenant_kind,
           (SELECT concat_ws(' ', tr.first_name, tr.last_name) FROM public.trainers AS tr WHERE tr.id = c.trainer_id) AS trainer_name
    FROM public.class_bookings AS b
    JOIN public.members AS m ON m.id = b.member_id AND m.user_id = v_user
    JOIN public.classes AS c ON c.id = b.class_id
    JOIN public.tenants AS t ON t.id = c.tenant_id
    WHERE b.status IN ('booked', 'checked_in')
      AND c.status <> 'cancelled'
      AND c.end_time > now()
    ORDER BY c.start_time
    LIMIT 50
  ) AS x;

  SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.start_time), '[]'::jsonb) INTO v_waitlists
  FROM (
    SELECT w.member_id, c.id AS class_id, c.name, c.start_time, c.end_time, c.room,
           t.id AS tenant_id, t.name AS tenant_name, t.kind AS tenant_kind,
           public.class_waitlist_position(c.id, w.member_id) AS position
    FROM public.class_waitlist AS w
    JOIN public.members AS m ON m.id = w.member_id AND m.user_id = v_user
    JOIN public.classes AS c ON c.id = w.class_id
    JOIN public.tenants AS t ON t.id = c.tenant_id
    WHERE w.status IN ('waiting', 'notified') AND c.status = 'scheduled' AND c.start_time > now()
    ORDER BY c.start_time
    LIMIT 50
  ) AS x;

  SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.issued DESC), '[]'::jsonb) INTO v_invoices
  FROM (
    SELECT i.id, i.member_id, t.name AS tenant_name, i.type, i.status,
           COALESCE(i.issue_date, i.created_at::date) AS issued, i.due_date, i.paid_date,
           COALESCE(i.total, i.amount) AS total, COALESCE(i.paid_amount, 0) AS paid_amount, i.currency,
           i.metadata ->> 'invoice_number' AS invoice_number
    FROM public.invoices AS i
    JOIN public.members AS m ON m.id = i.member_id AND m.user_id = v_user
    JOIN public.tenants AS t ON t.id = i.tenant_id
    WHERE i.status <> 'draft'
    ORDER BY COALESCE(i.issue_date, i.created_at::date) DESC
    LIMIT 50
  ) AS x;

  SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.created_at DESC), '[]'::jsonb) INTO v_requests
  FROM (
    SELECT r.id, r.member_id, t.name AS tenant_name, r.kind, r.status, r.note, r.response_note,
           r.freeze_from, r.freeze_until,
           r.created_at, r.resolved_at,
           (SELECT pl.name FROM public.plans AS pl WHERE pl.id = r.plan_id) AS plan_name
    FROM public.membership_requests AS r
    JOIN public.members AS m ON m.id = r.member_id AND m.user_id = v_user
    JOIN public.tenants AS t ON t.id = r.tenant_id
    ORDER BY r.created_at DESC
    LIMIT 30
  ) AS x;

  SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.created_at DESC), '[]'::jsonb) INTO v_joins
  FROM (
    SELECT j.id, j.tenant_id, t.name AS tenant_name, t.kind AS tenant_kind, j.status, j.response_note,
           j.created_at, j.resolved_at,
           (SELECT pl.name FROM public.plans AS pl WHERE pl.id = j.plan_id) AS plan_name
    FROM public.join_requests AS j
    JOIN public.tenants AS t ON t.id = j.tenant_id
    WHERE j.user_id = v_user
    ORDER BY j.created_at DESC
    LIMIT 30
  ) AS x;

  RETURN jsonb_build_object(
    'memberships', v_memberships,
    'upcoming', v_upcoming,
    'waitlists', v_waitlists,
    'invoices', v_invoices,
    'requests', v_requests,
    'join_requests', v_joins
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.portal_export()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_account jsonb;
  v_fitness jsonb;
  v_businesses jsonb;
  v_communities jsonb;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'email', u.email,
    'name', COALESCE(u.raw_user_meta_data ->> 'name', u.raw_user_meta_data ->> 'full_name'),
    'created_at', u.created_at,
    'personal_tracking', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('status', e.status, 'product', e.product_id, 'store', e.store,
                                          'purchased_at', e.purchased_at, 'expires_at', e.expires_at))
      FROM public.app_entitlements AS e WHERE e.user_id = v_user), '[]'::jsonb),
    'free_tracking', (SELECT jsonb_build_object('since', g.created_at, 'until', g.until)
                      FROM public.platform_tracking_grants AS g WHERE g.user_id = v_user)
  ) INTO v_account
  FROM auth.users AS u WHERE u.id = v_user;

  v_fitness := jsonb_build_object(
    'profile', (SELECT to_jsonb(p) - 'user_id' FROM public.fitness_profiles AS p WHERE p.user_id = v_user),
    'goal', (SELECT to_jsonb(g) - 'user_id' FROM public.fitness_goals AS g WHERE g.user_id = v_user),
    'goal_history', COALESCE((SELECT jsonb_agg(to_jsonb(h) - 'user_id' - 'id' ORDER BY h.created_at)
      FROM public.fitness_goal_history AS h WHERE h.user_id = v_user), '[]'::jsonb),
    'weekly_goals', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.week_start)
      FROM public.fitness_goal_weeks AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'weekly_check_ins', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.week_start)
      FROM public.fitness_checkin_weeks AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'daily_check_ins', COALESCE((SELECT jsonb_agg(to_jsonb(c) - 'user_id' ORDER BY c.day)
      FROM public.fitness_checkins AS c WHERE c.user_id = v_user), '[]'::jsonb),
    'weights', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.day)
      FROM public.fitness_weights AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'measurements', COALESCE((SELECT jsonb_agg(to_jsonb(m) - 'user_id' ORDER BY m.day)
      FROM public.fitness_measurements AS m WHERE m.user_id = v_user), '[]'::jsonb),
    'water', COALESCE((SELECT jsonb_agg(to_jsonb(w) - 'user_id' ORDER BY w.day)
      FROM public.fitness_water AS w WHERE w.user_id = v_user), '[]'::jsonb),
    'food', COALESCE((SELECT jsonb_agg(to_jsonb(f) - 'user_id' - 'id' ORDER BY f.eaten_on, f.created_at)
      FROM public.fitness_food AS f WHERE f.user_id = v_user), '[]'::jsonb),
    'saved_meals', COALESCE((SELECT jsonb_agg(to_jsonb(m) - 'user_id' - 'id' ORDER BY m.created_at)
      FROM public.fitness_meals AS m WHERE m.user_id = v_user), '[]'::jsonb),
    -- Their own workouts, and the sessions a gym or coach logged for them.
    'workouts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'day', w.performed_on, 'title', w.title, 'notes', w.notes, 'duration_min', w.duration_min,
        'calories_burned', w.calories_burned, 'logged_by', w.business, 'created_at', w.created_at,
        'sets', COALESCE((SELECT jsonb_agg(jsonb_build_object('exercise', s.exercise, 'reps', s.reps, 'weight_kg', s.weight_kg,
                                                     'rpe', s.rpe, 'warmup', s.warmup, 'note', s.note, 'swapped_from', s.swapped_from) ORDER BY s.position)
                          FROM public.fitness_sets AS s WHERE s.workout_id = w.id), '[]'::jsonb)
      ) ORDER BY w.performed_on, w.created_at)
      FROM (
        SELECT x.id, x.performed_on, x.title, x.notes, x.duration_min, x.calories_burned, x.created_at, NULL::text AS business
        FROM public.fitness_workouts AS x WHERE x.user_id = v_user
        UNION ALL
        SELECT x.id, x.performed_on, x.title, x.notes, x.duration_min, x.calories_burned, x.created_at, t.name
        FROM public.fitness_workouts AS x
        JOIN public.members AS m ON m.id = x.member_id AND m.user_id = v_user
        JOIN public.tenants AS t ON t.id = m.tenant_id
      ) AS w), '[]'::jsonb),
    'badges', COALESCE((SELECT jsonb_agg(to_jsonb(b) - 'user_id' ORDER BY b.earned_at, b.badge)
      FROM public.fitness_badges AS b WHERE b.user_id = v_user), '[]'::jsonb)
  );

  v_businesses := jsonb_build_object(
    'memberships', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'business', t.name, 'kind', t.kind,
        'first_name', m.first_name, 'last_name', m.last_name, 'email', m.email, 'phone', m.phone,
        'plan', m.membership_type, 'membership_status', m.membership_status,
        'join_date', m.join_date, 'expiry_date', m.expiry_date,
        'cancelled_from', m.cancel_at, 'frozen_from', m.freeze_from, 'frozen_until', m.freeze_until,
        -- What happened to the membership; staff notes stay with the business, as elsewhere.
        'history', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('event', h.event, 'on', h.effective_on, 'until', h.until_on, 'days', h.days,
                                              'reason', h.reason, 'recorded_at', h.created_at) ORDER BY h.created_at)
          FROM public.member_status_history AS h WHERE h.member_id = m.id), '[]'::jsonb),
        'coach', (SELECT concat_ws(' ', tr.first_name, tr.last_name) FROM public.trainers AS tr WHERE tr.id = m.trainer_id),
        'log_shared_since', (SELECT s.created_at FROM public.fitness_shares AS s WHERE s.member_id = m.id AND s.user_id = v_user),
        'bookings', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('class', c.name, 'starts_at', c.start_time, 'status', b.status,
                                              'checked_in_at', b.check_in_time, 'checked_out_at', b.check_out_time,
                                              'cancelled_late', COALESCE(b.status = 'cancelled' AND b.metadata ->> 'late_cancel' = 'true', false))
                           ORDER BY COALESCE(c.start_time, b.check_in_time, b.created_at))
          FROM public.class_bookings AS b LEFT JOIN public.classes AS c ON c.id = b.class_id
          WHERE b.member_id = m.id), '[]'::jsonb),
        'waitlists', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('class', c.name, 'starts_at', c.start_time, 'status', w.status, 'joined_at', w.created_at)
                           ORDER BY w.created_at)
          FROM public.class_waitlist AS w LEFT JOIN public.classes AS c ON c.id = w.class_id
          WHERE w.member_id = m.id), '[]'::jsonb),
        'visits', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('at', a.occurred_at, 'direction', a.direction, 'method', a.method, 'status', a.status)
                           ORDER BY a.occurred_at)
          FROM public.attendance_events AS a WHERE a.member_id = m.id), '[]'::jsonb),
        'invoices', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'number', i.metadata ->> 'invoice_number', 'type', i.type, 'status', i.status,
            'issued', COALESCE(i.issue_date, i.created_at::date), 'due_date', i.due_date, 'paid_date', i.paid_date,
            'total', COALESCE(i.total, i.amount), 'paid_amount', COALESCE(i.paid_amount, 0), 'currency', i.currency)
            ORDER BY COALESCE(i.issue_date, i.created_at::date), i.created_at)
          FROM public.invoices AS i WHERE i.member_id = m.id AND i.status <> 'draft'), '[]'::jsonb),
        'purchases', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'number', s.sale_number, 'bought_at', s.created_at, 'status', s.status, 'total', s.total, 'currency', s.currency,
            'payment_method', s.payment_method,
            'items', COALESCE((SELECT jsonb_agg(jsonb_build_object('product', i.product_name, 'quantity', i.quantity,
                                                                   'returned', i.returned_quantity, 'total', i.line_total) ORDER BY i.product_name, i.id)
                               FROM public.pos_sale_items AS i WHERE i.sale_id = s.id), '[]'::jsonb)
          ) ORDER BY s.created_at)
          FROM public.pos_sales AS s WHERE s.member_id = m.id), '[]'::jsonb),
        'goals', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'goal_type', g.goal_type, 'start_weight_kg', g.start_weight_kg, 'target_weight_kg', g.target_weight_kg,
            'target_date', g.target_date, 'weekly_sessions_target', g.weekly_sessions_target, 'notes', g.notes,
            'status', g.status, 'started_on', g.started_on, 'ended_on', g.ended_on) ORDER BY g.started_on, g.created_at)
          FROM public.member_main_goals AS g WHERE g.member_id = m.id), '[]'::jsonb),
        'measurements', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('day', x.measured_on, 'what', x.what, 'value', x.value, 'unit', x.unit,
                                              'source', r.source, 'note', r.note) ORDER BY x.measured_on, x.what)
          FROM public.client_measurements(m.id) AS x LEFT JOIN public.member_measurements AS r ON r.id = x.id), '[]'::jsonb),
        -- The client file (20261228090000): what the customer can see or filled in. The
        -- coach's notes, injury log and photos are the business's own records.
        'targets', (SELECT COALESCE(jsonb_agg(g - 'id'), '[]'::jsonb) FROM jsonb_array_elements(public.client_goals_json(m.id)) AS g),
        'questionnaire', (SELECT jsonb_build_object('answers', f.parq, 'detail', f.parq_detail, 'answered_at', f.parq_at, 'cleared_on', f.parq_cleared_on)
                          FROM public.member_files AS f WHERE f.member_id = m.id AND f.parq IS NOT NULL),
        'waiver', (SELECT jsonb_build_object('text', f.waiver_text, 'signed_as', f.waiver_name, 'signed_at', f.waiver_at)
                   FROM public.member_files AS f WHERE f.member_id = m.id AND f.waiver_at IS NOT NULL),
        'programmes', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'name', p.name, 'description', p.description, 'plan', p.blocks, 'starts_on', pa.starts_on, 'ended_at', pa.ended_at,
            'sessions_done', COALESCE((SELECT jsonb_agg(jsonb_build_object('day', d.done_on, 'session', d.day_name) ORDER BY d.position)
                                       FROM public.programme_completions AS d WHERE d.assignment_id = pa.id), '[]'::jsonb)
          ) ORDER BY pa.starts_on, pa.created_at)
          FROM public.programme_assignments AS pa JOIN public.programmes AS p ON p.id = pa.programme_id
          WHERE pa.member_id = m.id), '[]'::jsonb),
        'requests', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('kind', r.kind, 'note', r.note, 'status', r.status,
                                              'freeze_from', r.freeze_from, 'freeze_until', r.freeze_until,
                                              'response', r.response_note, 'created_at', r.created_at, 'resolved_at', r.resolved_at)
                           ORDER BY r.created_at)
          FROM public.membership_requests AS r WHERE r.member_id = m.id AND r.user_id = v_user), '[]'::jsonb)
      ) ORDER BY t.name, m.id)
      FROM public.members AS m JOIN public.tenants AS t ON t.id = m.tenant_id
      WHERE m.user_id = v_user), '[]'::jsonb),
    'join_requests', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'business', t.name, 'first_name', j.first_name, 'last_name', j.last_name, 'email', j.email, 'phone', j.phone,
        'message', j.message, 'status', j.status, 'response', j.response_note,
        'created_at', j.created_at, 'resolved_at', j.resolved_at) ORDER BY j.created_at)
      FROM public.join_requests AS j JOIN public.tenants AS t ON t.id = j.tenant_id
      WHERE j.user_id = v_user), '[]'::jsonb),
    'ratings', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('business', t.name, 'stars', r.rating, 'updated_at', r.updated_at) ORDER BY r.created_at)
      FROM public.marketplace_ratings AS r JOIN public.tenants AS t ON t.id = r.tenant_id
      WHERE r.user_id = v_user), '[]'::jsonb)
  );

  v_communities := jsonb_build_object(
    'communities', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'role', m.role, 'joined_at', m.joined_at) ORDER BY m.joined_at)
      FROM public.community_members AS m JOIN public.communities AS c ON c.id = m.community_id
      WHERE m.user_id = v_user), '[]'::jsonb),
    'posts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'community', c.name, 'kind', p.kind, 'title', p.title, 'body', p.body, 'starts_at', p.starts_at,
        'ends_at', p.ends_at, 'location', p.location, 'created_at', p.created_at) ORDER BY p.created_at)
      FROM public.community_posts AS p JOIN public.communities AS c ON c.id = p.community_id
      WHERE p.author_id = v_user), '[]'::jsonb),
    'reactions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'post', p.title, 'reaction', r.emoji, 'created_at', r.created_at) ORDER BY r.created_at)
      FROM public.community_reactions AS r
      JOIN public.community_posts AS p ON p.id = r.post_id JOIN public.communities AS c ON c.id = p.community_id
      WHERE r.user_id = v_user), '[]'::jsonb),
    'events', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'event', p.title, 'starts_at', p.starts_at,
                                          'answer', r.status, 'created_at', r.created_at) ORDER BY r.created_at)
      FROM public.community_rsvps AS r
      JOIN public.community_posts AS p ON p.id = r.post_id JOIN public.communities AS c ON c.id = p.community_id
      WHERE r.user_id = v_user), '[]'::jsonb),
    'challenges', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('community', c.name, 'challenge', ch.title, 'starts_on', ch.starts_on,
                                          'ends_on', ch.ends_on, 'name_shown', e.show_name, 'joined_at', e.joined_at) ORDER BY e.joined_at)
      FROM public.community_challenge_entries AS e
      JOIN public.community_challenges AS ch ON ch.id = e.challenge_id JOIN public.communities AS c ON c.id = ch.community_id
      WHERE e.user_id = v_user), '[]'::jsonb),
    'reports', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('reason', r.reason, 'note', r.note, 'created_at', r.created_at) ORDER BY r.created_at)
      FROM public.community_reports AS r WHERE r.reporter_id = v_user), '[]'::jsonb)
  );

  RETURN jsonb_build_object(
    'exported_at', now(),
    'account', v_account,
    'fitness', v_fitness,
    'businesses', v_businesses,
    'community', v_communities
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 7. The rules typed into a branch before anything read them
-- ---------------------------------------------------------------------------

-- Every branch saved with the form carries its defaults, which nobody chose. Only rules
-- somebody changed are taken over, from the oldest such branch.
WITH typed AS (
  SELECT DISTINCT ON (b.tenant_id) b.tenant_id, b.metadata -> 'booking_policies' AS p
  FROM public.branches AS b
  WHERE jsonb_typeof(b.metadata -> 'booking_policies') = 'object'
    AND (public.booking_rule_int(b.metadata #> '{booking_policies,min_booking_hours}', 0, 168, 1),
         public.booking_rule_int(b.metadata #> '{booking_policies,max_advance_booking_days}', 0, 365, 14),
         public.booking_rule_int(b.metadata #> '{booking_policies,cancellation_hours}', 0, 168, 4),
         public.booking_rule_int(b.metadata #> '{booking_policies,max_waitlist_size}', 0, 200, 5),
         public.booking_rule_int(b.metadata #> '{booking_policies,max_bookings_per_day}', 0, 20, 3),
         public.booking_rule_int(b.metadata #> '{booking_policies,no_show_penalty_days}', 0, 90, 0),
         COALESCE(b.metadata #>> '{booking_policies,enable_waitlist}', 'true')) IS DISTINCT FROM (1, 14, 4, 5, 3, 0, 'true')
  ORDER BY b.tenant_id, b.created_at, b.id
)
UPDATE public.gym_settings AS g
SET metadata = COALESCE(g.metadata, '{}'::jsonb) || jsonb_build_object('booking', public.booking_rules_of(jsonb_build_object(
      'close_hours', t.p -> 'min_booking_hours', 'open_days', t.p -> 'max_advance_booking_days',
      'cancel_hours', t.p -> 'cancellation_hours', 'per_day', t.p -> 'max_bookings_per_day',
      'waitlist', t.p -> 'enable_waitlist', 'waitlist_max', t.p -> 'max_waitlist_size',
      'strike_limit', CASE WHEN public.booking_rule_int(t.p -> 'no_show_penalty_days', 0, 90, 0) > 0 THEN 1 ELSE 0 END,
      'block_days', CASE WHEN public.booking_rule_int(t.p -> 'no_show_penalty_days', 0, 90, 0) > 0 THEN t.p -> 'no_show_penalty_days' END,
      'strikes_from', floor(extract(epoch FROM now()))::bigint)))
FROM typed AS t
WHERE t.tenant_id = g.tenant_id AND NOT COALESCE(g.metadata ? 'booking', false);

UPDATE public.branches SET metadata = metadata - 'booking_policies' WHERE metadata ? 'booking_policies';

-- ---------------------------------------------------------------------------
-- 8. Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.booking_rule_int(jsonb, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.booking_rules_of(jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_booking_rules(public.classes) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_booking_opens_at(public.classes, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_cancel_free_until(public.classes, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_booking_strikes(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_places_that_day(uuid, public.classes) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_waitlist_fill(public.classes) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.classes_fill_from_waitlist() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_bookings_clear_notes() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_booking_check(public.members, public.classes, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_booking_member(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_waitlist_position(uuid, uuid) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.booking_rules_save(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_booking_excuse(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_cancel_booking(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_classes(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_waitlist_join(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_waitlist_leave(uuid, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.booking_rules_save(jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.class_booking_excuse(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_cancel_booking(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_classes(uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_waitlist_join(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_waitlist_leave(uuid, uuid) TO authenticated;

COMMIT;
