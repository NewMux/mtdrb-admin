-- The class roster: what the front desk does with a class (book, check in, no-show,
-- cancel, waitlist), as functions, and the rules that must hold whoever changes a booking.
--
--   * classes.current_bookings always counts the places taken. It was only recounted by
--     the MTDRB Go functions, so a booking made or cancelled on the web left it wrong.
--   * When a place comes free in a class that has not started, the first person waiting
--     who may book gets it, first in, first out. It happens in a trigger, so a customer
--     cancelling in the app fills the place just like the front desk cancelling.
--   * Checking someone in to a class also records the visit in attendance_events
--     (method 'staff'), so "last visit" and the door agree.
--
-- A place is taken by 'booked', 'checked_in' and 'completed'; 'no_show' and 'cancelled'
-- leave it free. See DEPLOYMENT.md, "Class roster".

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Who may run a roster
-- ---------------------------------------------------------------------------

-- The same rule as the row policies on class_bookings: any staff member, unless their
-- custom role lacks both classes.manage and members.manage.
CREATE OR REPLACE FUNCTION public.class_roster_tenant()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'trainer')
     OR NOT (public.has_permission(v_tenant, 'classes.manage') OR public.has_permission(v_tenant, 'members.manage')) THEN
    RAISE EXCEPTION 'The class roster needs permission to manage classes or members' USING ERRCODE = '42501';
  END IF;
  RETURN v_tenant;
END;
$$;

-- The same, for changing it: a paid plan, and a limit no front desk will meet.
CREATE OR REPLACE FUNCTION public.class_roster_writer()
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.class_roster_tenant();
BEGIN
  IF NOT public.is_tenant_entitled(v_tenant) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  IF NOT public.check_rate_limit('class_roster:' || (SELECT auth.uid())::text, 1200, 3600) THEN
    RAISE EXCEPTION 'Too many changes, try again later' USING ERRCODE = '54000';
  END IF;
  RETURN v_tenant;
END;
$$;

CREATE OR REPLACE FUNCTION public.class_places_taken(p_class_id uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT count(*)::integer FROM public.class_bookings AS b
  WHERE b.class_id = p_class_id AND b.status IN ('booked', 'checked_in', 'completed');
$$;

-- ---------------------------------------------------------------------------
-- 2. Giving a place to someone on the waitlist
-- ---------------------------------------------------------------------------

-- Gives a waiting member a place. The caller holds the class row lock and has checked
-- there is room. The waitlist row goes: the booking says where it came from.
CREATE OR REPLACE FUNCTION public.class_waitlist_give_place(p_entry public.class_waitlist)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
BEGIN
  DELETE FROM public.class_waitlist WHERE id = p_entry.id;
  INSERT INTO public.class_bookings AS b (tenant_id, class_id, member_id, status, metadata)
  VALUES (p_entry.tenant_id, p_entry.class_id, p_entry.member_id, 'booked',
          jsonb_build_object('source', 'waitlist', 'promoted_at', now()))
  ON CONFLICT (class_id, member_id) DO UPDATE
  SET status = 'booked', check_in_time = NULL, check_out_time = NULL,
      metadata = COALESCE(b.metadata, '{}'::jsonb) || EXCLUDED.metadata
  RETURNING b.id INTO v_id;
  RETURN v_id;
END;
$$;

-- Whether a membership is current on a day. portal_member_can_book() asks it about today,
-- which means checking the time zone's name; a list works the day out once and asks this.
CREATE OR REPLACE FUNCTION public.member_can_book_on(p_member public.members, p_day date)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT p_member.status = 'active'
     AND COALESCE(p_member.membership_status, 'active') IN ('active', 'trial')
     AND (p_member.expiry_date IS NULL OR p_member.expiry_date >= p_day);
$$;

CREATE OR REPLACE FUNCTION public.portal_member_can_book(p_member public.members)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.member_can_book_on(p_member, public.attendance_local_date(p_member.tenant_id, now()));
$$;

-- The next person waiting who may book: first in, first out. Someone whose membership
-- has lapsed keeps their place in the queue and is passed over.
CREATE OR REPLACE FUNCTION public.class_waitlist_next(p_class_id uuid)
RETURNS public.class_waitlist
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT w.*
  FROM public.class_waitlist AS w
  JOIN public.members AS m ON m.id = w.member_id AND m.tenant_id = w.tenant_id
  WHERE w.class_id = p_class_id AND w.status IN ('waiting', 'notified')
    AND public.member_can_book_on(m, (SELECT public.attendance_local_date(c.tenant_id, now())
                                      FROM public.classes AS c WHERE c.id = p_class_id))
  ORDER BY w.position, w.created_at, w.id
  LIMIT 1;
$$;

-- ---------------------------------------------------------------------------
-- 3. The rules that hold whoever writes a booking
-- ---------------------------------------------------------------------------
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
  v_next public.class_waitlist;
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
  ELSIF v_class.status = 'scheduled' AND v_class.start_time > now() AND public.is_tenant_entitled(v_class.tenant_id)
        AND public.class_places_taken(v_class.id) < v_class.capacity THEN
    v_next := public.class_waitlist_next(v_class.id);
    IF v_next.id IS NOT NULL THEN
      PERFORM public.class_waitlist_give_place(v_next);
    END IF;
  END IF;

  PERFORM public.class_recount_bookings(v_class.id);
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS class_bookings_keep_roster ON public.class_bookings;
CREATE TRIGGER class_bookings_keep_roster
  AFTER INSERT OR UPDATE OF status OR DELETE ON public.class_bookings
  FOR EACH ROW EXECUTE FUNCTION public.class_bookings_keep_roster();

-- What the counts should have been all along.
UPDATE public.classes AS c
SET current_bookings = public.class_places_taken(c.id)
WHERE c.current_bookings IS DISTINCT FROM public.class_places_taken(c.id);

-- ---------------------------------------------------------------------------
-- 4. Reading a roster
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.class_roster_json(p_class_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'class', jsonb_build_object(
      'id', c.id, 'name', c.name, 'status', c.status, 'room', c.room,
      'start_time', c.start_time, 'end_time', c.end_time, 'capacity', c.capacity,
      'taken', t.n, 'spots_left', GREATEST(c.capacity - t.n, 0),
      'trainer', (SELECT NULLIF(btrim(concat_ws(' ', tr.first_name, tr.last_name)), '')
                  FROM public.trainers AS tr WHERE tr.id = c.trainer_id AND tr.tenant_id = c.tenant_id)),
    'bookings', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', b.id, 'member_id', m.id, 'first_name', m.first_name, 'last_name', m.last_name, 'phone', m.phone,
               'status', b.status, 'check_in_time', b.check_in_time, 'booked_at', b.created_at,
               'from_waitlist', b.metadata ->> 'source' = 'waitlist',
               'plan', m.membership_type, 'expiry_date', m.expiry_date,
               'can_book', public.member_can_book_on(m, day.today))
             ORDER BY m.first_name, m.last_name, b.id)
      FROM public.class_bookings AS b
      JOIN public.members AS m ON m.id = b.member_id AND m.tenant_id = b.tenant_id
      WHERE b.class_id = c.id AND b.tenant_id = c.tenant_id), '[]'::jsonb),
    'waitlist', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', w.id, 'member_id', m.id, 'first_name', m.first_name, 'last_name', m.last_name, 'phone', m.phone,
               'joined_at', w.created_at, 'plan', m.membership_type, 'expiry_date', m.expiry_date,
               'can_book', public.member_can_book_on(m, day.today))
             ORDER BY w.position, w.created_at, w.id)
      FROM public.class_waitlist AS w
      JOIN public.members AS m ON m.id = w.member_id AND m.tenant_id = w.tenant_id
      WHERE w.class_id = c.id AND w.tenant_id = c.tenant_id AND w.status IN ('waiting', 'notified')), '[]'::jsonb))
  FROM public.classes AS c
  CROSS JOIN LATERAL (SELECT public.class_places_taken(c.id) AS n) AS t
  -- OFFSET 0 keeps this a step of its own: worked out once, not for every person.
  CROSS JOIN LATERAL (SELECT public.attendance_local_date(c.tenant_id, now()) AS today OFFSET 0) AS day
  WHERE c.id = p_class_id;
$$;

CREATE OR REPLACE FUNCTION public.class_roster(p_class_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.class_roster_tenant();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.classes AS c WHERE c.id = p_class_id AND c.tenant_id = v_tenant) THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.class_roster_json(p_class_id);
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. A check-in on the roster is a visit
-- ---------------------------------------------------------------------------

-- Records the visit once: someone the door already let in today is not counted again.
-- Ticking people off after the class has ended says they came when it started, and as
-- 'access', not 'check_in', so they do not show as in the gym now.
CREATE OR REPLACE FUNCTION public.class_booking_record_visit(p_booking public.class_bookings, p_class public.classes)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_late boolean := now() > p_class.end_time;
  v_at timestamptz := COALESCE(p_booking.check_in_time, CASE WHEN now() > p_class.end_time THEN p_class.start_time ELSE now() END);
  v_day date := public.attendance_local_date(p_class.tenant_id, v_at);
  v_last text;
BEGIN
  SELECT e.direction INTO v_last FROM public.attendance_events AS e
  WHERE e.tenant_id = p_class.tenant_id AND e.member_id = p_booking.member_id AND e.status = 'accepted'
    AND e.occurred_at BETWEEN v_at - interval '1 day' AND v_at + interval '1 day'
    AND public.attendance_local_date(p_class.tenant_id, e.occurred_at) = v_day
  ORDER BY e.occurred_at DESC LIMIT 1;
  -- Someone who has left and come back for the class is a new arrival; a class ticked
  -- off afterwards adds nothing to a day with a visit.
  IF v_last IN ('check_in', 'access') OR (v_late AND v_last IS NOT NULL) THEN
    RETURN;
  END IF;
  INSERT INTO public.attendance_events (tenant_id, branch_id, member_id, external_event_id, occurred_at, direction,
                                        method, source_type, status, metadata)
  SELECT p_class.tenant_id, m.assigned_branch_id, m.id, 'class-booking-' || p_booking.id, v_at,
         CASE WHEN v_late THEN 'access' ELSE 'check_in' END, 'staff', 'web', 'accepted',
         jsonb_build_object('source', 'class_roster', 'class_id', p_class.id, 'booking_id', p_booking.id,
                            'recorded_by', (SELECT auth.uid()))
  FROM public.members AS m WHERE m.id = p_booking.member_id
  ON CONFLICT (tenant_id, external_event_id) DO NOTHING;
END;
$$;

-- A check-in by mistake takes its visit back (never one the door recorded). When the same
-- member was also checked in to another class that day, that one now carries the visit.
CREATE OR REPLACE FUNCTION public.class_booking_forget_visit(p_booking public.class_bookings)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_at timestamptz;
  v_other public.class_bookings;
  v_class public.classes;
BEGIN
  DELETE FROM public.attendance_events AS e
  WHERE e.tenant_id = p_booking.tenant_id AND e.external_event_id = 'class-booking-' || p_booking.id
    AND e.metadata ->> 'source' = 'class_roster'
  RETURNING e.occurred_at INTO v_at;
  IF v_at IS NULL THEN
    RETURN;
  END IF;
  SELECT b.* INTO v_other FROM public.class_bookings AS b
  WHERE b.tenant_id = p_booking.tenant_id AND b.member_id = p_booking.member_id AND b.id <> p_booking.id
    AND b.status IN ('checked_in', 'completed')
    AND b.check_in_time BETWEEN v_at - interval '1 day' AND v_at + interval '1 day'
    AND public.attendance_local_date(b.tenant_id, b.check_in_time) = public.attendance_local_date(b.tenant_id, v_at)
  ORDER BY b.check_in_time, b.id LIMIT 1;
  IF FOUND THEN
    SELECT * INTO v_class FROM public.classes AS c WHERE c.id = v_other.class_id AND c.tenant_id = v_other.tenant_id;
    IF FOUND THEN
      PERFORM public.class_booking_record_visit(v_other, v_class);
    END IF;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Changing a roster
-- ---------------------------------------------------------------------------

-- Puts a member in the class. With p_check_in they are checked in too (a walk-in).
-- The front desk may book someone whose membership has lapsed: the screen says so first.
CREATE OR REPLACE FUNCTION public.class_staff_book(p_class_id uuid, p_member_id uuid, p_check_in boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.class_roster_writer();
  v_class public.classes;
  v_booking public.class_bookings;
BEGIN
  SELECT * INTO v_class FROM public.classes AS c WHERE c.id = p_class_id AND c.tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.members AS m WHERE m.id = p_member_id AND m.tenant_id = v_tenant) THEN
    RAISE EXCEPTION 'Member not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_class.status = 'cancelled' THEN
    RAISE EXCEPTION 'This class is cancelled' USING ERRCODE = '55000', HINT = 'class_cancelled';
  END IF;
  IF p_check_in IS NOT TRUE AND v_class.end_time <= now() THEN
    RAISE EXCEPTION 'This class has ended' USING ERRCODE = '55000', HINT = 'class_ended';
  END IF;

  SELECT * INTO v_booking FROM public.class_bookings AS b WHERE b.class_id = v_class.id AND b.member_id = p_member_id;
  IF v_booking.id IS NOT NULL AND v_booking.status IN ('booked', 'checked_in', 'completed') THEN
    RAISE EXCEPTION 'They are already in this class' USING ERRCODE = '55000', HINT = 'already_booked';
  END IF;
  IF public.class_places_taken(v_class.id) >= v_class.capacity THEN
    RAISE EXCEPTION 'This class is full' USING ERRCODE = '55000', HINT = 'class_full';
  END IF;

  INSERT INTO public.class_bookings AS b (tenant_id, class_id, member_id, status, metadata)
  VALUES (v_tenant, v_class.id, p_member_id, 'booked',
          jsonb_build_object('source', 'staff', 'booked_by', (SELECT auth.uid())))
  ON CONFLICT (class_id, member_id) DO UPDATE
  SET status = 'booked', check_in_time = NULL, check_out_time = NULL,
      metadata = COALESCE(b.metadata, '{}'::jsonb) || EXCLUDED.metadata || jsonb_build_object('rebooked_at', now())
  RETURNING * INTO v_booking;

  IF p_check_in THEN
    PERFORM public.class_booking_change(v_booking, v_class, 'checked_in');
  END IF;
  RETURN public.class_roster_json(v_class.id);
END;
$$;

-- One booking's status, under the class row lock.
CREATE OR REPLACE FUNCTION public.class_booking_change(
  p_booking public.class_bookings, p_class public.classes, p_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_was_in boolean := p_booking.status IN ('booked', 'checked_in', 'completed');
BEGIN
  IF p_booking.status = p_status THEN
    RETURN;
  END IF;
  IF p_status <> 'cancelled' AND p_class.status = 'cancelled' THEN
    RAISE EXCEPTION 'This class is cancelled' USING ERRCODE = '55000', HINT = 'class_cancelled';
  END IF;
  IF p_status IN ('checked_in', 'completed') AND p_class.start_time > now() + interval '12 hours' THEN
    RAISE EXCEPTION 'Check-in opens 12 hours before the class' USING ERRCODE = '55000', HINT = 'too_early';
  END IF;
  IF p_status = 'no_show' AND p_class.start_time > now() THEN
    RAISE EXCEPTION 'The class has not started yet' USING ERRCODE = '55000', HINT = 'not_started';
  END IF;
  IF NOT v_was_in AND p_status IN ('booked', 'checked_in', 'completed')
     AND public.class_places_taken(p_class.id) >= p_class.capacity THEN
    RAISE EXCEPTION 'This class is full' USING ERRCODE = '55000', HINT = 'class_full';
  END IF;

  UPDATE public.class_bookings AS b
  SET status = p_status,
      check_in_time = CASE
        WHEN p_status NOT IN ('checked_in', 'completed') THEN NULL
        WHEN b.check_in_time IS NOT NULL THEN b.check_in_time
        WHEN now() > p_class.end_time THEN p_class.start_time
        ELSE now() END,
      check_out_time = CASE WHEN p_status IN ('checked_in', 'completed') THEN b.check_out_time END,
      metadata = COALESCE(b.metadata, '{}'::jsonb) || CASE
        WHEN p_status = 'cancelled' THEN jsonb_build_object('cancelled_by', 'staff', 'cancelled_at', now())
        ELSE '{}'::jsonb END
  WHERE b.id = p_booking.id;

  IF p_status IN ('checked_in', 'completed') THEN
    PERFORM public.class_booking_record_visit(p_booking, p_class);
  ELSE
    PERFORM public.class_booking_forget_visit(p_booking);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.class_booking_set_status(p_booking_id uuid, p_status text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.class_roster_writer();
  v_booking public.class_bookings;
  v_class public.classes;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('booked', 'checked_in', 'completed', 'cancelled', 'no_show') THEN
    RAISE EXCEPTION 'Unknown booking status' USING ERRCODE = '22023';
  END IF;
  -- The booking, then its class: the order portal_cancel_booking() locks them in.
  SELECT * INTO v_booking FROM public.class_bookings AS b WHERE b.id = p_booking_id AND b.tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Booking not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_class FROM public.classes AS c WHERE c.id = v_booking.class_id AND c.tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.class_booking_change(v_booking, v_class, p_status);
  RETURN public.class_roster_json(v_class.id);
END;
$$;

-- Puts a member on the waitlist of a full class, at the end.
CREATE OR REPLACE FUNCTION public.class_waitlist_add(p_class_id uuid, p_member_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.class_roster_writer();
  v_class public.classes;
  v_position integer;
BEGIN
  SELECT * INTO v_class FROM public.classes AS c WHERE c.id = p_class_id AND c.tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.members AS m WHERE m.id = p_member_id AND m.tenant_id = v_tenant) THEN
    RAISE EXCEPTION 'Member not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_class.status <> 'scheduled' OR v_class.start_time <= now() THEN
    RAISE EXCEPTION 'This class has started or is cancelled' USING ERRCODE = '55000', HINT = 'class_started';
  END IF;
  IF EXISTS (SELECT 1 FROM public.class_bookings AS b WHERE b.class_id = v_class.id AND b.member_id = p_member_id
               AND b.status IN ('booked', 'checked_in', 'completed')) THEN
    RAISE EXCEPTION 'They are already in this class' USING ERRCODE = '55000', HINT = 'already_booked';
  END IF;
  IF public.class_places_taken(v_class.id) < v_class.capacity THEN
    RAISE EXCEPTION 'This class still has places: book them in' USING ERRCODE = '55000', HINT = 'has_places';
  END IF;

  SELECT COALESCE(max(w.position), 0) + 1 INTO v_position FROM public.class_waitlist AS w WHERE w.class_id = v_class.id;
  INSERT INTO public.class_waitlist AS w (tenant_id, class_id, member_id, position, status)
  VALUES (v_tenant, v_class.id, p_member_id, v_position, 'waiting')
  ON CONFLICT (class_id, member_id) DO UPDATE
  SET status = 'waiting', position = EXCLUDED.position, created_at = now(), notified_at = NULL
  WHERE w.status NOT IN ('waiting', 'notified');
  IF NOT FOUND THEN
    RAISE EXCEPTION 'They are already on the waitlist' USING ERRCODE = '55000', HINT = 'already_waiting';
  END IF;
  RETURN public.class_roster_json(v_class.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.class_waitlist_remove(p_entry_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.class_roster_writer();
  v_class uuid;
BEGIN
  DELETE FROM public.class_waitlist AS w WHERE w.id = p_entry_id AND w.tenant_id = v_tenant RETURNING w.class_id INTO v_class;
  IF v_class IS NULL THEN
    RAISE EXCEPTION 'They are no longer on the waitlist' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.class_roster_json(v_class);
END;
$$;

-- Gives a free place to the next person waiting, or to one the front desk picked (who may
-- then be someone the automatic turn passes over, such as a lapsed membership).
CREATE OR REPLACE FUNCTION public.class_waitlist_promote(p_class_id uuid, p_entry_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.class_roster_writer();
  v_class public.classes;
  v_entry public.class_waitlist;
BEGIN
  SELECT * INTO v_class FROM public.classes AS c WHERE c.id = p_class_id AND c.tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_class.status = 'cancelled' THEN
    RAISE EXCEPTION 'This class is cancelled' USING ERRCODE = '55000', HINT = 'class_cancelled';
  END IF;
  IF v_class.end_time <= now() THEN
    RAISE EXCEPTION 'This class has ended' USING ERRCODE = '55000', HINT = 'class_ended';
  END IF;
  IF public.class_places_taken(v_class.id) >= v_class.capacity THEN
    RAISE EXCEPTION 'This class is full' USING ERRCODE = '55000', HINT = 'class_full';
  END IF;
  IF p_entry_id IS NULL THEN
    v_entry := public.class_waitlist_next(v_class.id);
  ELSE
    SELECT * INTO v_entry FROM public.class_waitlist AS w
    WHERE w.id = p_entry_id AND w.class_id = v_class.id AND w.tenant_id = v_tenant AND w.status IN ('waiting', 'notified');
  END IF;
  IF v_entry.id IS NULL THEN
    RAISE EXCEPTION 'Nobody on the waitlist can take the place' USING ERRCODE = 'P0002', HINT = 'nobody_waiting';
  END IF;
  PERFORM public.class_waitlist_give_place(v_entry);
  RETURN public.class_roster_json(v_class.id);
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.class_roster_tenant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_roster_writer() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_places_taken(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_waitlist_give_place(public.class_waitlist) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_can_book_on(public.members, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_waitlist_next(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_bookings_keep_roster() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_roster_json(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_booking_record_visit(public.class_bookings, public.classes) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_booking_forget_visit(public.class_bookings) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_booking_change(public.class_bookings, public.classes, text) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.class_roster(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_staff_book(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_booking_set_status(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_waitlist_add(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_waitlist_remove(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_waitlist_promote(uuid, uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.class_roster(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.class_staff_book(uuid, uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.class_booking_set_status(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.class_waitlist_add(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.class_waitlist_remove(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.class_waitlist_promote(uuid, uuid) TO authenticated;

COMMIT;
