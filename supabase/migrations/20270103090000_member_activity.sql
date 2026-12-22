-- Who is really coming, and who has gone quiet.
--
-- The members list read "last check-in" from a metadata field nothing ever wrote, so every
-- member was tagged "At Risk". These functions work it out from the visits the business
-- records: accepted check-ins (door, app code, front desk), classes attended, and sessions
-- its coaches logged. A customer's own log and their daily check-in in MTDRB Go are theirs
-- and are never read here.
--
-- Everything is worked out in one place (member_activity_facts), so the dashboard's counts,
-- the filtered lists behind them and the tags on each row cannot disagree.
-- See DEPLOYMENT.md, "Member activity and who needs attention".

BEGIN;

-- The person asking may see invoices (the same rule as invoices_perm_sel).
CREATE OR REPLACE FUNCTION public.member_activity_sees_money(p_tenant uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.has_permission(p_tenant, 'billing.view') OR public.has_permission(p_tenant, 'billing.manage');
$$;

-- When the business started recording visits, or NULL when it does not (no visit in the
-- last 14 days): a business that never checks anyone in must not see everyone as missing.
CREATE OR REPLACE FUNCTION public.member_activity_since(p_tenant uuid, p_tz text, p_today date)
RETURNS date
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN
    EXISTS (SELECT 1 FROM public.attendance_events AS a
            WHERE a.tenant_id = p_tenant AND a.status = 'accepted' AND a.direction IN ('check_in', 'access')
              AND a.occurred_at >= ((p_today - 14)::timestamp AT TIME ZONE p_tz))
    OR EXISTS (SELECT 1 FROM public.classes AS c JOIN public.class_bookings AS b ON b.class_id = c.id
               WHERE c.tenant_id = p_tenant AND b.tenant_id = p_tenant AND b.status IN ('checked_in', 'completed')
                 AND c.start_time >= ((p_today - 14)::timestamp AT TIME ZONE p_tz))
    OR EXISTS (SELECT 1 FROM public.fitness_workouts AS w
               WHERE w.tenant_id = p_tenant AND w.member_id IS NOT NULL AND w.performed_on >= p_today - 14)
  THEN LEAST(
    (SELECT (min(a.occurred_at) AT TIME ZONE p_tz)::date FROM public.attendance_events AS a
     WHERE a.tenant_id = p_tenant AND a.status = 'accepted' AND a.direction IN ('check_in', 'access')),
    (SELECT (min(COALESCE(b.check_in_time, c.start_time)) AT TIME ZONE p_tz)::date
     FROM public.class_bookings AS b JOIN public.classes AS c ON c.id = b.class_id
     WHERE b.tenant_id = p_tenant AND b.status IN ('checked_in', 'completed')),
    (SELECT min(w.performed_on) FROM public.fitness_workouts AS w WHERE w.tenant_id = p_tenant AND w.member_id IS NOT NULL))
  END;
$$;

-- One row per member (all of them when p_ids is NULL). A visit is a day, however many
-- times someone came in or how many classes they took on it.
--   quiet_days  days since the last visit, or since they joined / visits began when there
--               is none; NULL while the business records no visits.
--   reasons     why a current member needs attention; empty for everyone else.
CREATE OR REPLACE FUNCTION public.member_activity_facts(p_tenant uuid, p_ids uuid[], p_money boolean)
RETURNS TABLE (
  member_id uuid, is_current boolean, is_lapsed boolean, last_visit_on date,
  visits_30 integer, visits_prev_30 integer, quiet_days integer, days_to_expiry integer,
  next_class_at timestamptz, next_class_name text, overdue_count integer, overdue_amount numeric, reasons text[]
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH zone AS MATERIALIZED (
    SELECT z.tz, (now() AT TIME ZONE z.tz)::date AS today
    FROM (SELECT public.fitness_time_zone(
            (SELECT gs.metadata #>> '{general,timezone}' FROM public.gym_settings AS gs WHERE gs.tenant_id = p_tenant)) AS tz) AS z
  ),
  day AS MATERIALIZED (
    SELECT zone.tz, zone.today, public.member_activity_since(p_tenant, zone.tz, zone.today) AS since FROM zone
  ),
  base AS (
    SELECT m.id, m.join_date, m.first_name, d.tz, d.today, d.since,
           (m.status = 'active' AND COALESCE(m.membership_status, 'active') IN ('active', 'trial')
            AND (m.expiry_date IS NULL OR m.expiry_date >= d.today)) AS cur,
           (m.status <> 'suspended' AND m.membership_status IS DISTINCT FROM 'suspended'
            AND (m.membership_status IS NOT DISTINCT FROM 'expired' OR COALESCE(m.expiry_date < d.today, false))) AS lapsed,
           m.expiry_date - d.today AS to_expiry
    FROM public.members AS m CROSS JOIN day AS d
    WHERE m.tenant_id = p_tenant AND (p_ids IS NULL OR m.id = ANY (p_ids))
  ),
  seen AS (
    SELECT b.*, l.last_on, v.n30, v.n60, nc.start_time AS next_at, nc.name AS next_name, o.n AS due_n, o.amount AS due_amount,
           CASE WHEN b.since IS NOT NULL
                THEN GREATEST(b.today - COALESCE(l.last_on, GREATEST(b.join_date, b.since)), 0) END AS quiet
    FROM base AS b
    CROSS JOIN LATERAL (
      -- Never after today, and NULL when there is no visit (GREATEST skips NULLs).
      SELECT CASE WHEN g.d > b.today THEN b.today ELSE g.d END AS last_on FROM (SELECT GREATEST(
        (SELECT (a.occurred_at AT TIME ZONE b.tz)::date FROM public.attendance_events AS a
         WHERE a.tenant_id = p_tenant AND a.member_id = b.id AND a.status = 'accepted' AND a.direction IN ('check_in', 'access')
         ORDER BY a.occurred_at DESC LIMIT 1),
        (SELECT (max(COALESCE(bk.check_in_time, c.start_time)) AT TIME ZONE b.tz)::date
         FROM public.class_bookings AS bk JOIN public.classes AS c ON c.id = bk.class_id
         WHERE bk.tenant_id = p_tenant AND bk.member_id = b.id AND bk.status IN ('checked_in', 'completed')),
        (SELECT max(w.performed_on) FROM public.fitness_workouts AS w WHERE w.tenant_id = p_tenant AND w.member_id = b.id)
      ) AS d) AS g
    ) AS l
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE x.d > b.today - 30)::integer AS n30,
             count(*) FILTER (WHERE x.d <= b.today - 30)::integer AS n60
      FROM (
        SELECT (a.occurred_at AT TIME ZONE b.tz)::date AS d FROM public.attendance_events AS a
        WHERE a.tenant_id = p_tenant AND a.member_id = b.id AND a.status = 'accepted' AND a.direction IN ('check_in', 'access')
          AND a.occurred_at >= ((b.today - 60)::timestamp AT TIME ZONE b.tz)
        UNION
        SELECT (COALESCE(bk.check_in_time, c.start_time) AT TIME ZONE b.tz)::date
        FROM public.class_bookings AS bk JOIN public.classes AS c ON c.id = bk.class_id
        WHERE bk.tenant_id = p_tenant AND bk.member_id = b.id AND bk.status IN ('checked_in', 'completed')
        UNION
        SELECT w.performed_on FROM public.fitness_workouts AS w
        WHERE w.tenant_id = p_tenant AND w.member_id = b.id AND w.performed_on > b.today - 60
      ) AS x
      WHERE x.d > b.today - 60 AND x.d <= b.today
    ) AS v
    LEFT JOIN LATERAL (
      SELECT c.start_time, c.name FROM public.class_bookings AS bk JOIN public.classes AS c ON c.id = bk.class_id
      WHERE bk.tenant_id = p_tenant AND bk.member_id = b.id AND bk.status = 'booked'
        AND c.status = 'scheduled' AND c.start_time > now()
      ORDER BY c.start_time LIMIT 1
    ) AS nc ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::integer AS n,
             COALESCE(sum(GREATEST(COALESCE(i.total, i.amount) - COALESCE(i.paid_amount, 0), 0)), 0) AS amount
      FROM public.invoices AS i
      WHERE p_money AND i.tenant_id = p_tenant AND i.member_id = b.id
        AND (i.status = 'overdue' OR (i.status = 'pending' AND i.due_date < b.today))
    ) AS o ON true
  )
  SELECT s.id, s.cur, s.lapsed, s.last_on, s.n30, s.n60, s.quiet, s.to_expiry, s.next_at, s.next_name,
         CASE WHEN p_money THEN s.due_n END, CASE WHEN p_money THEN s.due_amount END,
         CASE WHEN s.cur THEN array_remove(ARRAY[
           CASE WHEN s.quiet >= 14 THEN 'no_visit' END,
           CASE WHEN s.since IS NOT NULL AND s.quiet < 14 AND s.n60 >= 4 AND s.n30 * 2 <= s.n60 THEN 'visits_down' END,
           CASE WHEN s.quiet < 14 AND s.today - s.join_date BETWEEN 14 AND 30 AND s.join_date >= s.since AND s.n30 < 2 THEN 'new_quiet' END,
           CASE WHEN s.to_expiry BETWEEN 0 AND 7 THEN 'expiring' END,
           CASE WHEN p_money AND s.due_n > 0 THEN 'overdue_invoice' END
         ], NULL) ELSE '{}'::text[] END
  FROM seen AS s;
$$;

-- Which members are in a list. One place, so a count and its list always match.
CREATE OR REPLACE FUNCTION public.member_segment_ids(p_tenant uuid, p_segment text, p_days integer, p_money boolean)
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT f.member_id FROM public.member_activity_facts(p_tenant, NULL, p_money) AS f
  WHERE CASE p_segment
    WHEN 'at_risk' THEN cardinality(f.reasons) > 0
    WHEN 'no_visit' THEN f.is_current AND f.quiet_days >= p_days
    WHEN 'expiring' THEN f.is_current AND f.days_to_expiry BETWEEN 0 AND p_days
    WHEN 'lapsed' THEN f.is_lapsed
    WHEN 'overdue' THEN f.overdue_count > 0
    WHEN 'regulars' THEN f.is_current AND f.visits_30 >= 8
    ELSE false END;
$$;

-- ---------------------------------------------------------------------------
-- What the dashboard calls
-- ---------------------------------------------------------------------------

-- Visits and reasons for the members on one page of the list, or one profile.
CREATE OR REPLACE FUNCTION public.member_activity(p_member_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
BEGIN
  IF COALESCE(cardinality(p_member_ids), 0) > 200 THEN
    RAISE EXCEPTION 'At most 200 members at a time' USING ERRCODE = '22023';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'member_id', f.member_id, 'last_visit_on', f.last_visit_on, 'visits_30', f.visits_30,
      'visits_prev_30', f.visits_prev_30, 'quiet_days', f.quiet_days, 'days_to_expiry', f.days_to_expiry,
      'next_class_at', f.next_class_at, 'next_class_name', f.next_class_name,
      'overdue_count', f.overdue_count, 'overdue_amount', f.overdue_amount,
      'lapsed', f.is_lapsed, 'reasons', to_jsonb(f.reasons)))
    FROM public.member_activity_facts(v_tenant, COALESCE(p_member_ids, '{}'), public.member_activity_sees_money(v_tenant)) AS f
  ), '[]'::jsonb);
END;
$$;

-- The members of a list, as member rows, so the members page can search, sort and page
-- them like any other. p_days is for no_visit (14 when left out) and expiring (30).
CREATE OR REPLACE FUNCTION public.members_in_segment(p_segment text, p_days integer DEFAULT NULL)
RETURNS SETOF public.members
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
  v_money boolean := public.member_activity_sees_money(v_tenant);
  v_days integer := COALESCE(p_days, CASE p_segment WHEN 'expiring' THEN 30 ELSE 14 END);
BEGIN
  IF p_segment IS NULL OR p_segment NOT IN ('at_risk', 'no_visit', 'expiring', 'lapsed', 'overdue', 'regulars') THEN
    RAISE EXCEPTION 'Unknown member list' USING ERRCODE = '22023';
  END IF;
  IF v_days NOT BETWEEN 1 AND 365 THEN
    RAISE EXCEPTION 'Days must be 1 to 365' USING ERRCODE = '22023';
  END IF;
  IF p_segment = 'overdue' AND NOT v_money THEN
    RAISE EXCEPTION 'Seeing overdue invoices needs billing access' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT m.* FROM public.members AS m
    WHERE m.tenant_id = v_tenant
      AND m.id IN (SELECT s FROM public.member_segment_ids(v_tenant, p_segment, v_days, v_money) AS s);
END;
$$;

-- The dashboard's "needs attention" card. 'overdue' is null without billing access and
-- 'tracking' false while the business records no visits.
CREATE OR REPLACE FUNCTION public.member_attention()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
  v_money boolean := public.member_activity_sees_money(v_tenant);
BEGIN
  RETURN (
    WITH f AS MATERIALIZED (SELECT * FROM public.member_activity_facts(v_tenant, NULL, v_money))
    SELECT jsonb_build_object(
      -- quiet_days is worked out exactly when visits are recorded.
      'tracking', COALESCE(bool_or(f.quiet_days IS NOT NULL), false),
      'current', count(*) FILTER (WHERE f.is_current),
      'at_risk', count(*) FILTER (WHERE cardinality(f.reasons) > 0),
      'no_visit_14', count(*) FILTER (WHERE f.is_current AND f.quiet_days >= 14),
      'expiring_7', count(*) FILTER (WHERE f.is_current AND f.days_to_expiry BETWEEN 0 AND 7),
      'expiring_30', count(*) FILTER (WHERE f.is_current AND f.days_to_expiry BETWEEN 0 AND 30),
      'lapsed', count(*) FILTER (WHERE f.is_lapsed),
      'regulars', count(*) FILTER (WHERE f.is_current AND f.visits_30 >= 8),
      'overdue', CASE WHEN v_money THEN count(*) FILTER (WHERE f.overdue_count > 0) END,
      'people', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'member_id', p.member_id, 'first_name', p.first_name, 'last_name', p.last_name,
                 'quiet_days', p.quiet_days, 'days_to_expiry', p.days_to_expiry, 'reasons', to_jsonb(p.reasons))
               ORDER BY cardinality(p.reasons) DESC, p.quiet_days DESC NULLS LAST, p.first_name, p.member_id)
        FROM (SELECT g.member_id, g.quiet_days, g.days_to_expiry, g.reasons, m.first_name, m.last_name
              FROM f AS g JOIN public.members AS m ON m.id = g.member_id
              WHERE cardinality(g.reasons) > 0
              ORDER BY cardinality(g.reasons) DESC, g.quiet_days DESC NULLS LAST, m.first_name, g.member_id
              LIMIT 5) AS p), '[]'::jsonb))
    FROM f);
END;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.member_activity_sees_money(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_activity_since(uuid, text, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_activity_facts(uuid, uuid[], boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_segment_ids(uuid, text, integer, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_activity(uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.members_in_segment(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_attention() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.member_activity(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.members_in_segment(text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_attention() TO authenticated;

COMMIT;
