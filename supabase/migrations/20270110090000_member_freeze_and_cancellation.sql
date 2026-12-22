-- Freezing a membership, and ending one now or when its paid period runs out.
--
--   * members.freeze_from / freeze_until hold the one freeze a member has, planned or
--     running (both days included); members.cancel_at the last day of a membership that is
--     cancelled but still paid for. All three are written only by the functions here.
--   * While frozen the member is 'suspended', so the door refuses them and they can't book.
--     The paid period moves out by the length of the freeze the moment it starts, and back
--     by the days not used when they return early: the expiry date on screen is always the
--     real one, and a renewal made during the freeze (which starts the day after it) stays
--     right. Either way they end up with exactly the frozen days added.
--   * member_status_history keeps what happened, when, why and by whom. It is closed:
--     staff who manage members read it through member_history().
--   * member_lifecycle_run() starts and ends freezes and applies cancellations on the
--     business's own calendar. The door and booking work the day out themselves, so
--     nobody waits for the job.
--
-- The cancellation the dashboard used to write from the browser (metadata.cancellation)
-- becomes a row here. See DEPLOYMENT.md, "Freezing and cancelling a membership".

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. What is kept
-- ---------------------------------------------------------------------------
ALTER TABLE public.members
  ADD COLUMN freeze_from date,
  ADD COLUMN freeze_until date,
  ADD COLUMN cancel_at date,
  ADD CONSTRAINT members_freeze_range CHECK (
    (freeze_from IS NULL AND freeze_until IS NULL)
    OR (freeze_from IS NOT NULL AND freeze_until IS NOT NULL AND freeze_until >= freeze_from));

COMMENT ON COLUMN public.members.freeze_from IS 'First day of the freeze (planned or running). Written by member_freeze() only.';
COMMENT ON COLUMN public.members.freeze_until IS 'Last frozen day, included.';
COMMENT ON COLUMN public.members.cancel_at IS 'Last day of a membership cancelled at the end of its period. Written by member_cancel() only.';

-- The job reads only the few members with something pending.
CREATE INDEX members_freeze_pending_idx ON public.members (freeze_from) WHERE freeze_from IS NOT NULL;
CREATE INDEX members_cancel_pending_idx ON public.members (cancel_at) WHERE cancel_at IS NOT NULL;

CREATE TABLE public.member_status_history (
  id uuid PRIMARY KEY DEFAULT extensions.uuid_generate_v4(),
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members (id) ON DELETE CASCADE,
  event text NOT NULL CHECK (event IN (
    'freeze_scheduled', 'frozen', 'unfrozen', 'freeze_called_off',
    'cancel_scheduled', 'cancelled', 'cancel_called_off')),
  effective_on date NOT NULL,
  until_on date,
  days integer CHECK (days >= 0),
  reason text,
  note text CHECK (note IS NULL OR length(note) <= 1000),
  -- The membership_status before a freeze, given back afterwards ('active' or 'trial').
  from_status text,
  -- NULL when the scheduled job did it.
  created_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX member_status_history_member_idx ON public.member_status_history (member_id, created_at DESC);
CREATE INDEX member_status_history_tenant_idx ON public.member_status_history (tenant_id, event, effective_on);
CREATE INDEX member_status_history_created_by_idx ON public.member_status_history (created_by);
ALTER TABLE public.member_status_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.member_status_history FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The browser may not write a freeze or a cancellation
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.members_lifecycle_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.freeze_from IS NOT NULL OR NEW.freeze_until IS NOT NULL OR NEW.cancel_at IS NOT NULL THEN
      RAISE EXCEPTION 'A membership is frozen or cancelled through its own functions' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.freeze_from, NEW.freeze_until, NEW.cancel_at) IS DISTINCT FROM (OLD.freeze_from, OLD.freeze_until, OLD.cancel_at) THEN
    RAISE EXCEPTION 'A membership is frozen or cancelled through its own functions' USING ERRCODE = '42501';
  END IF;
  -- Setting a frozen member active by hand would let them in while their days still count
  -- as frozen.
  IF OLD.freeze_from IS NOT NULL
     AND (NEW.status, NEW.membership_status) IS DISTINCT FROM (OLD.status, OLD.membership_status) THEN
    RAISE EXCEPTION 'This membership has a freeze: end it first' USING ERRCODE = '55000', HINT = 'member_frozen';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER members_lifecycle_guard
  BEFORE INSERT OR UPDATE OF freeze_from, freeze_until, cancel_at, status, membership_status ON public.members
  FOR EACH ROW EXECUTE FUNCTION public.members_lifecycle_guard();

-- ---------------------------------------------------------------------------
-- 3. A member's standing on a given day
-- ---------------------------------------------------------------------------

-- They are away that day: frozen, or their cancelled membership has ended by then.
CREATE OR REPLACE FUNCTION public.member_away_on(p_member public.members, p_day date)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT COALESCE(p_day BETWEEN p_member.freeze_from AND p_member.freeze_until, false)
      OR COALESCE(p_day > p_member.cancel_at, false);
$$;

-- As before, plus the freeze and the cancellation, on the day itself: a freeze that ended
-- yesterday no longer counts, even in the minutes before the job has put the status back.
CREATE OR REPLACE FUNCTION public.member_can_book_on(p_member public.members, p_day date)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT NOT public.member_away_on(p_member, p_day)
     AND ((p_member.status = 'active' AND COALESCE(p_member.membership_status, 'active') IN ('active', 'trial'))
          OR (p_member.status = 'suspended' AND COALESCE(p_member.freeze_until < p_day, false)))
     AND (p_member.expiry_date IS NULL OR p_member.expiry_date >= p_day);
$$;

CREATE OR REPLACE FUNCTION public.attendance_decide_access(p_tenant uuid, p_member uuid, p_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_member public.members;
  v_effective text;
  v_day date;
  v_back boolean;
BEGIN
  SELECT * INTO v_member FROM public.members AS m WHERE m.id = p_member AND m.tenant_id = p_tenant;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'unknown_member');
  END IF;

  v_day := public.attendance_local_date(p_tenant, p_at);
  IF v_day BETWEEN v_member.freeze_from AND v_member.freeze_until THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'suspended');
  END IF;
  IF v_day > v_member.cancel_at THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'inactive');
  END IF;
  -- Back from a freeze that ended before today; the job puts the status back shortly.
  v_back := COALESCE(v_member.status = 'suspended' AND v_member.freeze_until < v_day, false);

  v_effective := lower(coalesce(v_member.membership_status, v_member.status, 'active'));

  IF NOT v_back AND (v_member.status = 'suspended' OR v_effective = 'suspended') THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'suspended');
  END IF;
  IF v_effective = 'expired' THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'expired');
  END IF;
  IF v_member.status = 'inactive' OR v_effective = 'inactive' THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'inactive');
  END IF;
  IF NOT v_back AND v_effective NOT IN ('active', 'trial') THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'not_active');
  END IF;
  IF v_member.expiry_date IS NOT NULL AND v_member.expiry_date < v_day THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'expired');
  END IF;

  RETURN jsonb_build_object('allowed', true, 'reason', 'ok');
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. The pieces the functions and the job share
-- ---------------------------------------------------------------------------

-- The member, locked, for staff who may change memberships in a business with a plan.
-- NO KEY UPDATE: a class handing this member a place (which only needs the row to exist)
-- while this waits for that class would otherwise be a deadlock.
CREATE OR REPLACE FUNCTION public.member_lifecycle_member(p_member_id uuid)
RETURNS public.members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
  v_member public.members;
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'employee')
     OR NOT public.has_permission(v_tenant, 'members.manage') THEN
    RAISE EXCEPTION 'Changing a membership requires permission to manage members' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_tenant_entitled(v_tenant) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_member FROM public.members AS m WHERE m.id = p_member_id AND m.tenant_id = v_tenant FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_member;
END;
$$;

CREATE OR REPLACE FUNCTION public.member_history_add(
  p_member public.members, p_event text, p_on date, p_until date DEFAULT NULL,
  p_days integer DEFAULT NULL, p_reason text DEFAULT NULL, p_note text DEFAULT NULL
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.member_status_history (tenant_id, member_id, event, effective_on, until_on, days, reason, note, from_status, created_by)
  VALUES (p_member.tenant_id, p_member.id, p_event, p_on, p_until, p_days, p_reason, p_note, p_member.membership_status, (SELECT auth.uid()));
$$;

-- Gives back the class places, and the waits for one, between two days of the business's
-- calendar (NULL: from now on, or without end). The places go to whoever is waiting.
CREATE OR REPLACE FUNCTION public.member_release_classes(p_member public.members, p_from date, p_until date)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ids uuid[];
  v_id uuid;
  v_count integer := 0;
BEGIN
  SELECT array_agg(x.id ORDER BY x.id) INTO v_ids
  FROM (
    SELECT c.id FROM public.classes AS c
    WHERE c.tenant_id = p_member.tenant_id AND c.start_time > now()
      AND (p_from IS NULL OR public.attendance_local_date(c.tenant_id, c.start_time) >= p_from)
      AND (p_until IS NULL OR public.attendance_local_date(c.tenant_id, c.start_time) <= p_until)
      AND (EXISTS (SELECT 1 FROM public.class_bookings AS b WHERE b.class_id = c.id AND b.member_id = p_member.id AND b.status = 'booked')
           OR EXISTS (SELECT 1 FROM public.class_waitlist AS w WHERE w.class_id = c.id AND w.member_id = p_member.id))
  ) AS x;
  -- One class at a time, in one order, so two members leaving at once can't deadlock.
  FOREACH v_id IN ARRAY COALESCE(v_ids, '{}'::uuid[]) LOOP
    DELETE FROM public.class_waitlist AS w WHERE w.class_id = v_id AND w.member_id = p_member.id;
    UPDATE public.class_bookings AS b
    SET status = 'cancelled',
        metadata = COALESCE(b.metadata, '{}'::jsonb) || jsonb_build_object('cancelled_by', 'membership', 'cancelled_at', now())
    WHERE b.class_id = v_id AND b.member_id = p_member.id AND b.status = 'booked';
    IF FOUND THEN
      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$;

-- The first frozen day has come: suspend them and move the paid period out.
CREATE OR REPLACE FUNCTION public.member_freeze_start(p_member public.members, p_reason text, p_note text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_days integer := p_member.freeze_until - p_member.freeze_from + 1;
BEGIN
  UPDATE public.members AS m
  SET status = 'suspended', membership_status = 'suspended',
      expiry_date = m.expiry_date + v_days, cancel_at = m.cancel_at + v_days
  WHERE m.id = p_member.id;
  PERFORM public.member_history_add(p_member, 'frozen', p_member.freeze_from, p_member.freeze_until, v_days, p_reason, p_note);
END;
$$;

-- They are back on p_back (the first day that is no longer frozen).
CREATE OR REPLACE FUNCTION public.member_freeze_end(p_member public.members, p_back date)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_planned integer := p_member.freeze_until - p_member.freeze_from + 1;
  v_days integer := LEAST(GREATEST(p_back - p_member.freeze_from, 0), v_planned);
  v_was text;
BEGIN
  SELECT h.from_status INTO v_was FROM public.member_status_history AS h
  WHERE h.member_id = p_member.id AND h.event = 'frozen' ORDER BY h.created_at DESC LIMIT 1;
  UPDATE public.members AS m
  SET status = 'active', membership_status = COALESCE(v_was, 'active'),
      expiry_date = m.expiry_date - (v_planned - v_days), cancel_at = m.cancel_at - (v_planned - v_days),
      freeze_from = NULL, freeze_until = NULL
  WHERE m.id = p_member.id;
  PERFORM public.member_history_add(p_member, 'unfrozen', LEAST(p_back, p_member.freeze_until + 1), NULL, v_days);
  RETURN v_days;
END;
$$;

-- The membership is over: today, or since the last day of a period that has run out.
CREATE OR REPLACE FUNCTION public.member_end(p_member public.members, p_last_day date, p_reason text, p_note text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.members AS m
  SET status = 'inactive', membership_status = 'inactive', expiry_date = LEAST(m.expiry_date, p_last_day),  -- LEAST skips a missing date
      cancel_at = NULL, freeze_from = NULL, freeze_until = NULL
  WHERE m.id = p_member.id;
  PERFORM public.member_history_add(p_member, 'cancelled', p_last_day, NULL, NULL, p_reason, p_note);
  RETURN public.member_release_classes(p_member, NULL, NULL);
END;
$$;

CREATE OR REPLACE FUNCTION public.member_lifecycle_json(p_member_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'member_id', m.id, 'status', m.status, 'membership_status', m.membership_status, 'expiry_date', m.expiry_date,
    'cancel_at', m.cancel_at,
    'freeze', CASE WHEN m.freeze_from IS NOT NULL THEN jsonb_build_object(
      'from', m.freeze_from, 'until', m.freeze_until, 'active', m.status = 'suspended') END)
  FROM public.members AS m WHERE m.id = p_member_id;
$$;

-- Approves the request from the app that led to this, in the same step.
CREATE OR REPLACE FUNCTION public.member_lifecycle_answer(p_member public.members, p_request_id uuid, p_kind text, p_response text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_request_id IS NULL THEN
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.membership_requests AS r
                 WHERE r.id = p_request_id AND r.member_id = p_member.id AND r.kind = p_kind) THEN
    RAISE EXCEPTION 'Request not found or already answered' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.membership_request_resolve(p_request_id, true, p_response);
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Freezing
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.member_freeze(
  p_member_id uuid, p_from date, p_to date, p_reason text,
  p_note text DEFAULT NULL, p_request_id uuid DEFAULT NULL, p_response text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.member_lifecycle_member(p_member_id);
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_today date := public.attendance_local_date(v_member.tenant_id, now());
  v_released integer;
BEGIN
  IF p_reason IS NULL OR p_reason NOT IN ('travel', 'health', 'work', 'financial', 'other') THEN
    RAISE EXCEPTION 'Unknown freeze reason' USING ERRCODE = '22023';
  END IF;
  IF length(v_note) > 1000 THEN
    RAISE EXCEPTION 'Note is too long' USING ERRCODE = '22023';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RAISE EXCEPTION 'Give the first and the last day of the freeze' USING ERRCODE = '22023', HINT = 'dates';
  END IF;
  IF p_from < v_today OR p_from > v_today + 365 OR p_to - p_from >= 365 THEN
    RAISE EXCEPTION 'A freeze starts between today and a year from now, and lasts at most a year' USING ERRCODE = '22023', HINT = 'dates';
  END IF;
  IF v_member.freeze_from IS NOT NULL THEN
    RAISE EXCEPTION 'This membership already has a freeze' USING ERRCODE = '55000', HINT = 'already_frozen';
  END IF;
  IF NOT public.member_can_book_on(v_member, v_today) THEN
    RAISE EXCEPTION 'Only a current membership can be frozen' USING ERRCODE = '55000', HINT = 'not_active';
  END IF;
  IF v_member.expiry_date < p_from OR v_member.cancel_at < p_from THEN
    RAISE EXCEPTION 'The membership ends before the freeze would start' USING ERRCODE = '55000', HINT = 'ends_first';
  END IF;

  UPDATE public.members AS m SET freeze_from = p_from, freeze_until = p_to WHERE m.id = v_member.id RETURNING * INTO v_member;
  IF p_from = v_today THEN
    PERFORM public.member_freeze_start(v_member, p_reason, v_note);
  ELSE
    PERFORM public.member_history_add(v_member, 'freeze_scheduled', p_from, p_to, p_to - p_from + 1, p_reason, v_note);
  END IF;
  v_released := public.member_release_classes(v_member, p_from, p_to);
  PERFORM public.member_lifecycle_answer(v_member, p_request_id, 'freeze', p_response);

  INSERT INTO public.activities (tenant_id, type, title, description, status, metadata)
  VALUES (v_member.tenant_id, 'member', 'Membership Frozen',
          format('Membership for %s %s is frozen from %s to %s', v_member.first_name, v_member.last_name, p_from, p_to),
          'success', jsonb_build_object('member_id', v_member.id, 'from', p_from, 'until', p_to));
  RETURN public.member_lifecycle_json(v_member.id) || jsonb_build_object('cancelled_bookings', v_released);
END;
$$;

-- Ends a running freeze today, or calls off one that has not started.
CREATE OR REPLACE FUNCTION public.member_unfreeze(p_member_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.member_lifecycle_member(p_member_id);
  v_today date := public.attendance_local_date(v_member.tenant_id, now());
  v_days integer := 0;
BEGIN
  IF v_member.freeze_from IS NULL THEN
    RAISE EXCEPTION 'This membership is not frozen' USING ERRCODE = '55000', HINT = 'not_frozen';
  END IF;
  IF v_member.status = 'suspended' THEN
    v_days := public.member_freeze_end(v_member, v_today);
    INSERT INTO public.activities (tenant_id, type, title, description, status, metadata)
    VALUES (v_member.tenant_id, 'member', 'Membership Unfrozen',
            format('Membership for %s %s runs again', v_member.first_name, v_member.last_name),
            'success', jsonb_build_object('member_id', v_member.id, 'days', v_days));
  ELSE
    UPDATE public.members AS m SET freeze_from = NULL, freeze_until = NULL WHERE m.id = v_member.id;
    PERFORM public.member_history_add(v_member, 'freeze_called_off', v_member.freeze_from, v_member.freeze_until);
  END IF;
  RETURN public.member_lifecycle_json(v_member.id) || jsonb_build_object('frozen_days', v_days);
END;
$$;

-- The customer's own ask, with the days they will be away, so approving it needs no
-- retyping. portal_request_change('freeze') keeps working for apps that send only a note.
ALTER TABLE public.membership_requests
  ADD COLUMN freeze_from date,
  ADD COLUMN freeze_until date,
  ADD CONSTRAINT membership_requests_freeze_range CHECK (
    (freeze_from IS NULL AND freeze_until IS NULL)
    OR (kind = 'freeze' AND freeze_from IS NOT NULL AND freeze_until IS NOT NULL AND freeze_until >= freeze_from));

CREATE OR REPLACE FUNCTION public.portal_request_freeze(p_member_id uuid, p_from date, p_to date, p_note text DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.portal_my_member(p_member_id);
  v_today date := public.attendance_local_date(v_member.tenant_id, now());
  v_id uuid;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from OR p_from < v_today OR p_from > v_today + 365 OR p_to - p_from >= 365 THEN
    RAISE EXCEPTION 'A freeze starts between today and a year from now, and lasts at most a year' USING ERRCODE = '22023', HINT = 'dates';
  END IF;
  v_id := public.portal_request_change(p_member_id, 'freeze', p_note);
  UPDATE public.membership_requests AS r SET freeze_from = p_from, freeze_until = p_to WHERE r.id = v_id;
  RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Cancelling
-- ---------------------------------------------------------------------------

-- 'immediate': inactive from now, and every class that has not started is given back.
-- 'end_of_period': they keep coming until the paid period runs out, and only the classes
-- after it are given back.
CREATE OR REPLACE FUNCTION public.member_cancel(
  p_member_id uuid, p_when text, p_reason text,
  p_note text DEFAULT NULL, p_request_id uuid DEFAULT NULL, p_response text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.member_lifecycle_member(p_member_id);
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_today date := public.attendance_local_date(v_member.tenant_id, now());
  v_last date;
  v_released integer;
BEGIN
  IF p_when IS NULL OR p_when NOT IN ('immediate', 'end_of_period') THEN
    RAISE EXCEPTION 'A membership ends immediately or at the end of its period' USING ERRCODE = '22023';
  END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('member_request', 'relocation', 'financial', 'health', 'dissatisfied', 'inactivity', 'violation', 'other') THEN
    RAISE EXCEPTION 'Unknown cancellation reason' USING ERRCODE = '22023';
  END IF;
  IF length(v_note) > 1000 THEN
    RAISE EXCEPTION 'Note is too long' USING ERRCODE = '22023';
  END IF;
  IF v_member.status = 'inactive' THEN
    RAISE EXCEPTION 'This membership has already ended' USING ERRCODE = '55000', HINT = 'already_ended';
  END IF;

  IF p_when = 'immediate' THEN
    -- One that had already run out keeps the day it really ended.
    v_last := LEAST(v_member.expiry_date, v_today);
    v_released := public.member_end(v_member, v_last, p_reason, v_note);
  ELSE
    v_last := v_member.expiry_date;
    IF v_last IS NULL OR v_last < v_today THEN
      RAISE EXCEPTION 'There is no paid period left to run out' USING ERRCODE = '55000', HINT = 'no_period';
    END IF;
    UPDATE public.members AS m SET cancel_at = v_last WHERE m.id = v_member.id;
    PERFORM public.member_history_add(v_member, 'cancel_scheduled', v_last, NULL, NULL, p_reason, v_note);
    v_released := public.member_release_classes(v_member, v_last + 1, NULL);
  END IF;
  PERFORM public.member_lifecycle_answer(v_member, p_request_id, 'cancel', p_response);

  INSERT INTO public.activities (tenant_id, type, title, description, status, metadata)
  VALUES (v_member.tenant_id, 'member', 'Membership Cancelled',
          format('Membership for %s %s ends on %s', v_member.first_name, v_member.last_name, v_last),
          'success', jsonb_build_object('member_id', v_member.id, 'type', p_when, 'reason', p_reason, 'ends_on', v_last));
  RETURN public.member_lifecycle_json(v_member.id) || jsonb_build_object('last_day', v_last, 'cancelled_bookings', v_released);
END;
$$;

-- They are staying after all. The classes given back are not booked again.
CREATE OR REPLACE FUNCTION public.member_cancel_undo(p_member_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.member_lifecycle_member(p_member_id);
BEGIN
  IF v_member.cancel_at IS NULL THEN
    RAISE EXCEPTION 'This membership is not cancelled' USING ERRCODE = '55000', HINT = 'not_cancelled';
  END IF;
  UPDATE public.members AS m SET cancel_at = NULL WHERE m.id = v_member.id;
  PERFORM public.member_history_add(v_member, 'cancel_called_off',
                                    public.attendance_local_date(v_member.tenant_id, now()), v_member.cancel_at);
  RETURN public.member_lifecycle_json(v_member.id);
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Reading: one member's history, and why people left
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.member_history(p_member_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'employee')
     OR NOT public.has_permission(v_tenant, 'members.manage') THEN
    RAISE EXCEPTION 'A membership''s history needs permission to manage members' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.members AS m WHERE m.id = p_member_id AND m.tenant_id = v_tenant) THEN
    RAISE EXCEPTION 'Member not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN public.member_lifecycle_json(p_member_id) || jsonb_build_object('events', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
             'id', h.id, 'event', h.event, 'on', h.effective_on, 'until', h.until_on, 'days', h.days,
             'reason', h.reason, 'note', h.note, 'automatic', h.created_by IS NULL, 'at', h.created_at)
           ORDER BY h.created_at DESC)
    FROM (SELECT * FROM public.member_status_history AS x WHERE x.member_id = p_member_id AND x.tenant_id = v_tenant
          ORDER BY x.created_at DESC LIMIT 100) AS h), '[]'::jsonb));
END;
$$;

-- How many memberships were cancelled in the last p_days, by reason, and how many are due
-- to end. A plan that simply ran out is not a cancellation.
CREATE OR REPLACE FUNCTION public.member_cancellation_summary(p_days integer DEFAULT 90)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
  v_days integer := LEAST(GREATEST(COALESCE(p_days, 90), 1), 730);
  v_today date;
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'employee')
     OR NOT public.has_permission(v_tenant, 'members.manage') THEN
    RAISE EXCEPTION 'Cancellations need permission to manage members' USING ERRCODE = '42501';
  END IF;
  v_today := public.attendance_local_date(v_tenant, now());
  RETURN (
    WITH gone AS (
      SELECT COALESCE(h.reason, 'other') AS reason, count(*)::integer AS n
      FROM public.member_status_history AS h
      WHERE h.tenant_id = v_tenant AND h.event = 'cancelled' AND h.effective_on > v_today - v_days
      GROUP BY 1
    )
    SELECT jsonb_build_object(
      'days', v_days,
      'total', COALESCE((SELECT sum(n) FROM gone), 0),
      'reasons', COALESCE((SELECT jsonb_agg(jsonb_build_object('reason', reason, 'count', n) ORDER BY n DESC, reason) FROM gone), '[]'::jsonb),
      'leaving', (SELECT count(*) FROM public.members AS m WHERE m.tenant_id = v_tenant AND m.cancel_at IS NOT NULL),
      'frozen', (SELECT count(*) FROM public.members AS m
                 WHERE m.tenant_id = v_tenant AND m.freeze_from IS NOT NULL AND m.status = 'suspended')));
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. The job: what falls due on each business's calendar
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.member_lifecycle_run()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_member public.members;
  v_today date;
  v_last public.member_status_history;
  v_changed integer := 0;
BEGIN
  -- Nowhere on earth is more than a day ahead of UTC, so this finds everyone due.
  FOR v_id IN
    SELECT m.id FROM public.members AS m WHERE m.freeze_from <= (now() AT TIME ZONE 'UTC')::date + 1
    UNION
    SELECT m.id FROM public.members AS m WHERE m.cancel_at <= (now() AT TIME ZONE 'UTC')::date + 1
  LOOP
    -- One member's trouble must not stop everyone else's.
    BEGIN
      SELECT * INTO v_member FROM public.members AS m WHERE m.id = v_id FOR NO KEY UPDATE SKIP LOCKED;
      CONTINUE WHEN NOT FOUND;
      v_today := public.attendance_local_date(v_member.tenant_id, now());

      IF v_member.freeze_from <= v_today AND v_member.status <> 'suspended' THEN
        SELECT * INTO v_last FROM public.member_status_history AS h
        WHERE h.member_id = v_id AND h.event = 'freeze_scheduled' ORDER BY h.created_at DESC LIMIT 1;
        IF v_member.status = 'active' AND COALESCE(v_member.membership_status, 'active') IN ('active', 'trial')
           AND COALESCE(v_member.expiry_date >= v_member.freeze_from, true) THEN
          PERFORM public.member_freeze_start(v_member, v_last.reason, v_last.note);
        ELSE
          -- The membership ended first: there is nothing left to freeze.
          UPDATE public.members AS m SET freeze_from = NULL, freeze_until = NULL WHERE m.id = v_id;
          PERFORM public.member_history_add(v_member, 'freeze_called_off', v_member.freeze_from, v_member.freeze_until);
        END IF;
        v_changed := v_changed + 1;
        SELECT * INTO v_member FROM public.members AS m WHERE m.id = v_id;
      END IF;

      IF v_member.freeze_until < v_today THEN
        PERFORM public.member_freeze_end(v_member, v_member.freeze_until + 1);
        v_changed := v_changed + 1;
        SELECT * INTO v_member FROM public.members AS m WHERE m.id = v_id;
      END IF;

      IF v_member.cancel_at < v_today THEN
        SELECT * INTO v_last FROM public.member_status_history AS h
        WHERE h.member_id = v_id AND h.event = 'cancel_scheduled' ORDER BY h.created_at DESC LIMIT 1;
        PERFORM public.member_end(v_member, v_member.cancel_at, v_last.reason, v_last.note);
        v_changed := v_changed + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'member_lifecycle_run: member % skipped: %', v_id, SQLERRM;
    END;
  END LOOP;
  RETURN v_changed;
END;
$$;

COMMENT ON FUNCTION public.member_lifecycle_run() IS
  'Starts and ends freezes and applies cancellations that fall due on each business''s calendar. Run every 15 minutes by pg_cron.';

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions AS ae WHERE ae.name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron is not available here: run select public.member_lifecycle_run() from another scheduler';
    RETURN;
  END IF;
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.unschedule(j.jobid) FROM cron.job AS j WHERE j.jobname = 'member-lifecycle';
  PERFORM cron.schedule('member-lifecycle', '1-59/15 * * * *', 'select public.member_lifecycle_run()');
END
$do$;

-- ---------------------------------------------------------------------------
-- 9. Plans know about freezes and cancellations
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assign_member_plan(p_member_id uuid, p_plan_id uuid, p_renew boolean DEFAULT false, p_start date DEFAULT NULL::date, p_price numeric DEFAULT NULL::numeric, p_invoice boolean DEFAULT true, p_payment_method text DEFAULT 'cash'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
  v_member public.members;
  v_plan public.plans;
  v_today date;
  v_start date;
  v_end date;
  v_price numeric;
  v_decimals integer;
  v_currency text;
  v_settings public.gym_settings;
  v_rate numeric := 0;
  v_inclusive boolean := false;
  v_net numeric;
  v_vat numeric;
  v_gross numeric;
  v_invoice_id uuid;
  v_invoice_number text;
  v_breakdown jsonb;
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'employee')
     OR NOT public.has_permission(v_tenant, 'members.manage') THEN
    RAISE EXCEPTION 'Changing a membership requires employee access' USING ERRCODE = '42501';
  END IF;
  IF p_invoice AND NOT public.has_permission(v_tenant, 'billing.manage') THEN
    RAISE EXCEPTION 'Recording a payment requires billing access' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_member FROM public.members AS m
  WHERE m.id = p_member_id AND m.tenant_id = v_tenant
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_plan FROM public.plans AS p WHERE p.id = p_plan_id AND p.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plan not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_plan.status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'This plan is not active' USING ERRCODE = '55000';
  END IF;
  IF v_plan.duration IS NULL OR v_plan.duration < 1 THEN
    RAISE EXCEPTION 'This plan has no valid duration' USING ERRCODE = '22023';
  END IF;

  IF p_payment_method IS NULL OR p_payment_method NOT IN ('cash', 'card', 'bank_transfer', 'online', 'other') THEN
    RAISE EXCEPTION 'Unsupported payment method' USING ERRCODE = '22023';
  END IF;

  v_price := COALESCE(p_price, v_plan.price);
  IF v_price < 0 THEN
    RAISE EXCEPTION 'The price cannot be negative' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_settings FROM public.gym_settings AS g WHERE g.tenant_id = v_tenant;
  v_currency := COALESCE(v_settings.currency, 'AED');
  v_decimals := public.currency_decimals(v_currency);
  IF v_settings.vat_enabled IS TRUE THEN v_rate := COALESCE(v_settings.vat_rate, 0); END IF;
  v_inclusive := COALESCE((v_settings.metadata -> 'tax' ->> 'prices_include_tax')::boolean, false);
  v_price := round(v_price, v_decimals);

  v_today := public.attendance_local_date(v_tenant, now());
  IF p_start IS NOT NULL THEN
    v_start := p_start;
  ELSIF p_renew AND v_member.expiry_date IS NOT NULL AND v_member.expiry_date >= v_today THEN
    v_start := v_member.expiry_date + 1;     -- continue straight after the paid period
  ELSE
    v_start := v_today;
  END IF;
  v_end := v_start + (v_plan.duration - 1);

  -- Days of a plan that fall in a freeze would be paid for and lost. A renewal starts
  -- after the period already paid, which the freeze has moved past its own end.
  IF v_member.freeze_from IS NOT NULL AND v_member.status = 'suspended' AND v_start <= v_member.freeze_until THEN
    RAISE EXCEPTION 'This membership is frozen until %: end the freeze first, or renew from the end of the paid period', v_member.freeze_until
      USING ERRCODE = '55000', HINT = 'member_frozen';
  END IF;

  UPDATE public.members
  SET plan_id = v_plan.id,
      membership_type = v_plan.name,
      expiry_date = v_end,
      membership_status = CASE WHEN membership_status IN ('inactive', 'expired') THEN 'active' ELSE membership_status END,
      status = CASE WHEN status IN ('inactive', 'pending') THEN 'active' ELSE status END,
      cancel_at = NULL,
      metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
        'membership_price', v_price,
        'plan_start', v_start
      )
  WHERE id = v_member.id;

  -- Taking a new plan takes back a cancellation waiting for the old one to run out.
  IF v_member.cancel_at IS NOT NULL THEN
    PERFORM public.member_history_add(v_member, 'cancel_called_off', v_today, v_member.cancel_at);
  END IF;

  -- The sale, recorded with the plan change so one cannot happen without the
  -- other. Nothing to record for a free plan. Tax follows the gym's settings: the
  -- price is either already inclusive of it or has it added, as on any invoice.
  IF p_invoice AND v_price > 0 THEN
    IF v_inclusive THEN
      v_gross := v_price;
      v_net := round(v_price / (1 + v_rate / 100), v_decimals);
      v_vat := v_gross - v_net;
    ELSE
      v_net := v_price;
      v_vat := round(v_price * v_rate / 100, v_decimals);
      v_gross := v_net + v_vat;
    END IF;
    IF v_vat > 0 THEN
      v_breakdown := public.allocate_tax_breakdown(v_vat, public.tenant_tax_components(v_tenant), v_decimals);
    END IF;
    v_invoice_number := 'INV-' || to_char(now(), 'YYYYMMDD') || '-' || upper(substr(replace(extensions.uuid_generate_v4()::text, '-', ''), 1, 8));
    INSERT INTO public.invoices (
      tenant_id, member_id, type, status, issue_date, due_date, paid_date, payment_method,
      amount, total, paid_amount, vat_total, tax_breakdown, currency, line_items, metadata
    )
    VALUES (
      v_tenant, v_member.id, 'membership', 'paid', v_today, v_today, v_today, p_payment_method,
      v_net, v_gross, v_gross, v_vat, v_breakdown, v_currency,
      jsonb_build_array(jsonb_build_object(
        'id', '1',
        'description', v_plan.name || ' (' || v_start || ' to ' || v_end || ')',
        'quantity', 1,
        'unit_price', v_net,
        'vat_rate', v_rate,
        'discount_percentage', 0,
        'total', v_gross
      )),
      jsonb_build_object(
        'invoice_number', v_invoice_number,
        'source', 'membership_plan',
        'plan_id', v_plan.id,
        'plan_name', v_plan.name,
        'created_by', auth.uid(),
        'country_code', v_settings.metadata -> 'general' ->> 'country'
      )
    )
    RETURNING id INTO v_invoice_id;
  END IF;

  RETURN jsonb_build_object(
    'invoice_id', v_invoice_id,
    'member_id', v_member.id,
    'plan_id', v_plan.id,
    'plan_name', v_plan.name,
    'start_date', v_start,
    'expiry_date', v_end,
    'price', v_price,
    'renewed', p_renew
  );
END;
$function$;

-- ---------------------------------------------------------------------------
-- 10. The cancellations the dashboard wrote before this
-- ---------------------------------------------------------------------------
UPDATE public.members AS m
SET cancel_at = m.expiry_date
WHERE m.status = 'active' AND m.expiry_date >= (now() AT TIME ZONE 'UTC')::date
  AND m.metadata #>> '{cancellation,type}' = 'end_of_period'
  AND m.metadata #>> '{cancellation,ends_on}' = m.expiry_date::text;

-- One that was to run out but has a later expiry date now was renewed: not a cancellation.
-- The day is added to the first of its month, so a mistyped date can't stop this file.
INSERT INTO public.member_status_history (tenant_id, member_id, event, effective_on, reason, note, from_status, created_at)
SELECT m.tenant_id, m.id, CASE WHEN m.cancel_at IS NOT NULL THEN 'cancel_scheduled' ELSE 'cancelled' END,
       (left(x.ends_on, 8) || '01')::date + (right(x.ends_on, 2)::integer - 1),
       CASE WHEN x.reason IN ('member_request', 'relocation', 'financial', 'health', 'dissatisfied', 'inactivity', 'violation')
            THEN x.reason ELSE 'other' END,
       left(NULLIF(m.metadata #>> '{cancellation,notes}', ''), 1000), 'active', now()
FROM public.members AS m
CROSS JOIN LATERAL (SELECT m.metadata #>> '{cancellation,ends_on}' AS ends_on, m.metadata #>> '{cancellation,reason}' AS reason,
                           m.metadata #>> '{cancellation,type}' AS type) AS x
WHERE x.ends_on ~ '^[12]\d{3}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$'
  AND NOT (x.type = 'end_of_period' AND m.status = 'active' AND COALESCE(m.expiry_date::text > x.ends_on, true));

UPDATE public.members SET metadata = metadata - 'cancellation' WHERE metadata ? 'cancellation';

-- ---------------------------------------------------------------------------
-- 11. Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.members_lifecycle_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_away_on(public.members, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_lifecycle_member(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_history_add(public.members, text, date, date, integer, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_release_classes(public.members, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_freeze_start(public.members, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_freeze_end(public.members, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_end(public.members, date, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_lifecycle_json(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_lifecycle_answer(public.members, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_lifecycle_run() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.member_freeze(uuid, date, date, text, text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_unfreeze(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_cancel(uuid, text, text, text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_cancel_undo(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_request_freeze(uuid, date, date, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_history(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_cancellation_summary(integer) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.member_freeze(uuid, date, date, text, text, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_unfreeze(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_cancel(uuid, text, text, text, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_cancel_undo(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_request_freeze(uuid, date, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_history(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_cancellation_summary(integer) TO authenticated;

COMMIT;
