-- What the audit before going live found in the database. See DEPLOYMENT.md, "Database
-- tests" and "Uploaded files".
--
--   1. The gym-logos and profile-pictures buckets let anybody list every file in them, and
--      with it the id of every business. The pictures themselves stay public.
--   2. Any member of staff could open the ID scans and certificates kept on a trainer.
--   3. An invoice marked paid on the website kept no payment day and no paid amount, so
--      its money counted in the month it was issued and the customer saw "paid 0".
--   4. A listing kept the currency a business had when it was made.
--   5. The goals card counted people whose plan had ended as active. Nothing changes a
--      member's status when a plan runs out: member_can_book_on() is the rule.
--   6. Cancelling a class in MTDRB Go left its bookings as they were, and the class just
--      went missing from the bookings of the people coming to it.
--   7. A business has its name in two places. Changed on the website it changed only there,
--      and changed in MTDRB Go only for customers: now each change reaches both.
--   8. Deleting a plan took it off everybody who was on it.

BEGIN;

-- 1. A public bucket serves its files without these policies; they only decide who may
-- list them (and replacing a file needs to see it).
DROP POLICY IF EXISTS "Anyone can view gym logos" ON storage.objects;
DROP POLICY IF EXISTS "Anyone can view profile pictures" ON storage.objects;

CREATE POLICY "Tenant admins can see their gym logos" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'gym-logos' AND (storage.foldername(name))[1] = 'logos'
         AND public.storage_tenant_id(name) = public.get_user_tenant_id()
         AND public.has_tenant_role(public.get_user_tenant_id(), 'admin'));

CREATE POLICY "Tenant admins can see their profile pictures" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'profile-pictures' AND (storage.foldername(name))[1] = 'profile-pictures'
         AND public.storage_tenant_id(name) = public.get_user_tenant_id()
         AND public.has_tenant_role(public.get_user_tenant_id(), 'admin'));

-- 2. Who may change a trainer's papers may read them.
DROP POLICY IF EXISTS "Tenant users can read trainer documents" ON storage.objects;

CREATE POLICY "Tenant employees can read trainer documents" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'trainer-documents' AND (storage.foldername(name))[1] = 'documents'
         AND public.storage_tenant_id(name) = public.get_user_tenant_id()
         AND public.has_tenant_role(public.get_user_tenant_id(), 'employee'));

CREATE POLICY objects_perm_trainerdocs_sel ON storage.objects
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id <> 'trainer-documents'
         OR (SELECT public.has_permission(public.get_user_tenant_id(), 'trainers.manage')));

-- 3. The day an invoice was paid. MTDRB Go and selling a plan say it themselves, and what
-- they say is kept. Definer only to ask for the business's time zone, which staff may not.
CREATE FUNCTION public.invoices_paid_day()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE public.tenant_timezone(NEW.tenant_id))::date;
  v_gross numeric := COALESCE(NEW.total, NEW.amount);
BEGIN
  IF NEW.status = 'paid' THEN
    IF NEW.paid_date IS NULL THEN
      -- One written down as already paid was paid on its own day; a later one, today.
      NEW.paid_date := CASE WHEN TG_OP = 'INSERT' THEN LEAST(COALESCE(NEW.issue_date, v_today), v_today) ELSE v_today END;
    END IF;
    IF COALESCE(NEW.paid_amount, 0) = 0
       -- Corrected after it was paid in full: it still is.
       OR (TG_OP = 'UPDATE' AND OLD.status = 'paid' AND OLD.paid_amount = COALESCE(OLD.total, OLD.amount)
           AND NEW.paid_amount = OLD.paid_amount) THEN
      NEW.paid_amount := v_gross;
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'paid' THEN
    NEW.paid_date := NULL;
    -- No longer paid: what "paid" filled in is owed again. A part payment typed in stays.
    IF NEW.status <> 'cancelled' AND NEW.paid_amount IS NOT DISTINCT FROM OLD.paid_amount
       AND COALESCE(NEW.paid_amount, 0) >= v_gross THEN
      NEW.paid_amount := 0;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.invoices_paid_day() FROM PUBLIC, anon, authenticated;

UPDATE public.invoices AS i
SET paid_date = COALESCE(i.paid_date, i.issue_date, i.created_at::date),
    paid_amount = CASE WHEN COALESCE(i.paid_amount, 0) = 0 THEN COALESCE(i.total, i.amount) ELSE i.paid_amount END
WHERE i.status = 'paid' AND (i.paid_date IS NULL OR COALESCE(i.paid_amount, 0) = 0);

CREATE TRIGGER invoices_paid_day_new BEFORE INSERT ON public.invoices
  FOR EACH ROW WHEN (NEW.status = 'paid') EXECUTE FUNCTION public.invoices_paid_day();
CREATE TRIGGER invoices_paid_day_change BEFORE UPDATE ON public.invoices
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.total IS DISTINCT FROM NEW.total OR OLD.amount IS DISTINCT FROM NEW.amount)
  EXECUTE FUNCTION public.invoices_paid_day();

-- 4. A listing shows its "from" price in the business's currency, as its plans do. One
-- somebody chose on purpose is left alone.
CREATE FUNCTION public.marketplace_currency_follows()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.marketplace_profiles AS p
  SET currency = NEW.currency
  WHERE p.tenant_id = NEW.tenant_id AND (p.currency IS NULL OR p.currency = OLD.currency);
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.marketplace_currency_follows() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER gym_settings_currency_listing AFTER UPDATE OF currency ON public.gym_settings
  FOR EACH ROW WHEN (NEW.currency IS DISTINCT FROM OLD.currency AND NEW.currency ~ '^[A-Z]{3}$')
  EXECUTE FUNCTION public.marketplace_currency_follows();

-- 5. As in 20270101090000, for the members who are active today.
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
      WHERE g.tenant_id = v_tenant AND g.status = 'active' AND public.member_can_book_on(m, v_today)
    )
    SELECT jsonb_build_object(
      'active_members', (SELECT count(*) FROM public.members AS m WHERE m.tenant_id = v_tenant AND public.member_can_book_on(m, v_today)),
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

-- 6. A class's bookings follow it when it is cancelled, wherever that was done, and come
-- back if it does. Definer because who may change the schedule may not be able to change
-- the bookings. Its name sorts before classes_fill_from_waitlist, so the people who had a
-- place get theirs back before anybody waiting does.
CREATE FUNCTION public.classes_bookings_follow()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'cancelled' THEN
    UPDATE public.class_bookings AS b
    SET status = 'cancelled',
        metadata = COALESCE(b.metadata, '{}'::jsonb) || jsonb_build_object('cancelled_by', 'class', 'cancelled_at', now())
    WHERE b.class_id = NEW.id AND b.tenant_id = NEW.tenant_id AND b.status = 'booked';
  ELSE
    UPDATE public.class_bookings AS b
    SET status = 'booked', metadata = b.metadata - 'cancelled_by' - 'cancelled_at'
    WHERE b.class_id = NEW.id AND b.tenant_id = NEW.tenant_id AND b.status = 'cancelled' AND b.metadata ->> 'cancelled_by' = 'class';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.classes_bookings_follow() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER classes_bookings_follow AFTER UPDATE OF status ON public.classes
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND (OLD.status = 'cancelled' OR NEW.status = 'cancelled'))
  EXECUTE FUNCTION public.classes_bookings_follow();

UPDATE public.class_bookings AS b
SET status = 'cancelled', metadata = COALESCE(b.metadata, '{}'::jsonb) || jsonb_build_object('cancelled_by', 'class', 'cancelled_at', now())
FROM public.classes AS c
WHERE c.id = b.class_id AND c.tenant_id = b.tenant_id AND c.status = 'cancelled' AND b.status = 'booked';

-- As in 20270111090000, with the classes the caller had a place in that were called off.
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
  v_cancelled jsonb;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.tenant_name), '[]'::jsonb) INTO v_memberships
  FROM (
    SELECT m.id AS member_id, t.id AS tenant_id, t.name AS tenant_name, t.kind AS tenant_kind,
           g.currency,
           m.first_name, m.last_name, m.status, m.membership_status,
           m.plan_id,
           public.member_plan_name(m) AS plan_name,
           m.join_date, m.expiry_date,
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
           c.id AS class_id, c.name, c.start_time, c.end_time, c.room, public.tenant_timezone(t.id) AS time_zone,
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

  SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.start_time), '[]'::jsonb) INTO v_cancelled
  FROM (
    SELECT b.id AS booking_id, b.member_id, c.id AS class_id, c.name, c.start_time, t.name AS tenant_name, t.kind AS tenant_kind
    FROM public.class_bookings AS b
    JOIN public.members AS m ON m.id = b.member_id AND m.user_id = v_user
    JOIN public.classes AS c ON c.id = b.class_id
    JOIN public.tenants AS t ON t.id = c.tenant_id
    WHERE b.status = 'cancelled' AND b.metadata ->> 'cancelled_by' = 'class'
      AND c.status = 'cancelled' AND c.end_time > now()
    ORDER BY c.start_time
    LIMIT 20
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
    'cancelled', v_cancelled,
    'invoices', v_invoices,
    'requests', v_requests,
    'join_requests', v_joins
  );
END;
$function$;

-- 7. The name in Settings (gym_settings.metadata.general.gym_name) is the one the dashboard
-- and invoices show; tenants.name is the one customers, MTDRB Go and the owner see.
CREATE FUNCTION public.business_name_follows()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  v_name text;
BEGIN
  IF TG_TABLE_NAME = 'tenants' THEN
    IF NEW.name IS DISTINCT FROM OLD.name THEN
      UPDATE public.gym_settings
      SET metadata = jsonb_set(metadata, '{general,gym_name}', to_jsonb(NEW.name))
      WHERE tenant_id = NEW.id AND metadata -> 'general' ? 'gym_name' AND metadata #>> '{general,gym_name}' IS DISTINCT FROM NEW.name;
    END IF;
  ELSE
    v_name := btrim(NEW.metadata #>> '{general,gym_name}');
    IF v_name <> '' AND (TG_OP = 'INSERT' OR NEW.metadata #>> '{general,gym_name}' IS DISTINCT FROM OLD.metadata #>> '{general,gym_name}') THEN
      UPDATE public.tenants SET name = v_name WHERE id = NEW.tenant_id AND name IS DISTINCT FROM v_name;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.business_name_follows() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER gym_settings_business_name AFTER INSERT OR UPDATE OF metadata ON public.gym_settings
  FOR EACH ROW EXECUTE FUNCTION public.business_name_follows();
CREATE TRIGGER tenants_business_name AFTER UPDATE OF name ON public.tenants
  FOR EACH ROW EXECUTE FUNCTION public.business_name_follows();

-- The two that differ now: the one its admin typed in Settings.
UPDATE public.tenants AS t
SET name = btrim(gs.metadata #>> '{general,gym_name}')
FROM public.gym_settings AS gs
WHERE gs.tenant_id = t.id AND btrim(gs.metadata #>> '{general,gym_name}') <> '' AND btrim(gs.metadata #>> '{general,gym_name}') IS DISTINCT FROM t.name;

-- 8. A plan somebody is on is not deleted, it is taken off sale. Checked at the end of the
-- statement, so a business that goes still takes its members and plans together.
ALTER TABLE public.members DROP CONSTRAINT members_plan_id_fkey;
ALTER TABLE public.members ADD CONSTRAINT members_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.plans (id);

-- As in 20270111090000, with no plan named for somebody on none.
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
               'plan', public.member_plan_name(m), 'expiry_date', m.expiry_date,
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
               'joined_at', w.created_at, 'plan', public.member_plan_name(m), 'expiry_date', m.expiry_date,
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

COMMIT;
