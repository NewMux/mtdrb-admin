-- Business tools for MTDRB Go: repeating invoices, reports, insights, links a
-- client can open, a calendar feed, and the devices an account is signed in on.
--
--   * recurring_invoices: weekly or monthly. The hourly job drafts each one on
--     its day (or issues it when told to). Nothing is ever sent to a client.
--   * business_report / business_insights: worked out live, never stored.
--   * share_links: a workout recap or a month as a snapshot, or an invoice read
--     live, opened at mtdrb.net/s/<token>. Only the token's hash is kept. The
--     page names a client by first name and never shows notes, injuries, photos,
--     contact details or the questionnaire.
--   * calendar_feeds: a private address for Apple, Google or Outlook calendars,
--     served by the calendar-feed Edge Function.
--
-- Every table is closed. Money needs billing.view / billing.manage, insights and
-- client pages members.manage.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE public.recurring_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  -- as typed on an invoice: tax is added or included by the business's settings
  price numeric(12, 3) NOT NULL CHECK (price > 0),
  cadence text NOT NULL CHECK (cadence IN ('weekly', 'monthly')),
  every smallint NOT NULL DEFAULT 1 CHECK (every BETWEEN 1 AND 12),
  starts_on date NOT NULL,
  ends_on date,
  -- NULL once it has ended
  next_on date,
  last_on date,
  issue boolean NOT NULL DEFAULT false,
  due_days smallint NOT NULL DEFAULT 7 CHECK (due_days BETWEEN 0 AND 90),
  paused boolean NOT NULL DEFAULT false,
  problem text CHECK (problem IN ('client_inactive', 'no_plan')),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recurring_invoices_dates CHECK (ends_on >= starts_on)
);
CREATE INDEX recurring_invoices_tenant ON public.recurring_invoices (tenant_id);
CREATE INDEX recurring_invoices_member ON public.recurring_invoices (member_id);
CREATE INDEX recurring_invoices_created_by ON public.recurring_invoices (created_by);
CREATE INDEX recurring_invoices_due ON public.recurring_invoices (next_on) WHERE NOT paused AND next_on IS NOT NULL;

CREATE TABLE public.share_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('workout', 'month', 'invoice')),
  token_hash bytea NOT NULL UNIQUE,
  lang text NOT NULL CHECK (lang IN ('en', 'ar')),
  title text NOT NULL DEFAULT '',
  -- what was on the page when it was sent; NULL for an invoice, read live
  payload jsonb,
  workout_id uuid REFERENCES public.fitness_workouts(id) ON DELETE CASCADE,
  invoice_id uuid REFERENCES public.invoices(id) ON DELETE CASCADE,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX share_links_member ON public.share_links (member_id, created_at DESC);
CREATE INDEX share_links_tenant ON public.share_links (tenant_id);
CREATE INDEX share_links_workout ON public.share_links (workout_id);
CREATE INDEX share_links_invoice ON public.share_links (invoice_id);
CREATE INDEX share_links_created_by ON public.share_links (created_by);
CREATE INDEX share_links_expires ON public.share_links (expires_at);

CREATE TABLE public.calendar_feeds (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  with_names boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX calendar_feeds_tenant ON public.calendar_feeds (tenant_id);

ALTER TABLE public.recurring_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.share_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_feeds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.recurring_invoices, public.share_links, public.calendar_feeds FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Internal helpers
-- ---------------------------------------------------------------------------

-- The caller's business, if they may see (or, p_write, change) its money.
CREATE OR REPLACE FUNCTION public.billing_staff_tenant(p_write boolean)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'employee')
     OR NOT (public.has_permission(v_tenant, 'billing.manage') OR (NOT p_write AND public.has_permission(v_tenant, 'billing.view'))) THEN
    RAISE EXCEPTION 'This needs access to billing' USING ERRCODE = '42501';
  END IF;
  IF p_write AND NOT public.is_tenant_entitled(v_tenant) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  RETURN v_tenant;
END;
$$;

CREATE OR REPLACE FUNCTION public.tenant_timezone(p_tenant uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT z.name FROM public.gym_settings AS g
    JOIN pg_catalog.pg_timezone_names AS z ON z.name = g.metadata -> 'general' ->> 'timezone'
    WHERE g.tenant_id = p_tenant LIMIT 1), 'UTC');
$$;

-- The first date of a schedule on or after p_from. Months count from the start,
-- so the 31st is the last day of a short month and the 31st again after it.
CREATE OR REPLACE FUNCTION public.recurring_next(p_starts_on date, p_cadence text, p_every integer, p_ends_on date, p_from date)
RETURNS date
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_n integer;
  v_day date;
BEGIN
  IF p_from <= p_starts_on THEN
    v_day := p_starts_on;
  ELSIF p_cadence = 'weekly' THEN
    v_day := p_starts_on + 7 * p_every * ceil((p_from - p_starts_on) / (7.0 * p_every))::integer;
  ELSE
    v_n := greatest(0, ((extract(year FROM p_from) - extract(year FROM p_starts_on)) * 12
      + extract(month FROM p_from) - extract(month FROM p_starts_on))::integer / p_every - 1);
    LOOP
      v_day := (p_starts_on + make_interval(months => v_n * p_every))::date;
      EXIT WHEN v_day >= p_from;
      v_n := v_n + 1;
    END LOOP;
  END IF;
  RETURN CASE WHEN v_day > p_ends_on THEN NULL ELSE v_day END;
END;
$$;

-- Makes every repeating invoice that is due where its business is. Each moves on
-- in the transaction that writes its invoice, so none is made twice; dates that
-- passed while nothing ran are not billed one by one.
CREATE OR REPLACE FUNCTION public.recurring_invoices_run()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  r public.recurring_invoices;
  v_today date;
  v_settings public.gym_settings;
  v_currency text;
  v_decimals integer;
  v_rate numeric;
  v_net numeric;
  v_vat numeric;
  v_gross numeric;
  v_problem text;
  v_made integer := 0;
BEGIN
  FOR r IN
    SELECT * FROM public.recurring_invoices AS x
    WHERE NOT x.paused AND x.next_on <= current_date + 1
    ORDER BY x.next_on, x.id FOR UPDATE SKIP LOCKED
  LOOP
    v_today := public.attendance_local_date(r.tenant_id, now());
    CONTINUE WHEN r.next_on > v_today;
    v_problem := CASE
      WHEN NOT public.is_tenant_entitled(r.tenant_id) THEN 'no_plan'
      WHEN NOT EXISTS (SELECT 1 FROM public.members AS m WHERE m.id = r.member_id AND m.status = 'active') THEN 'client_inactive'
    END;
    IF v_problem IS NOT NULL THEN
      UPDATE public.recurring_invoices AS x SET problem = v_problem WHERE x.id = r.id AND x.problem IS DISTINCT FROM v_problem;
      CONTINUE;
    END IF;

    SELECT * INTO v_settings FROM public.gym_settings AS g WHERE g.tenant_id = r.tenant_id;
    v_currency := COALESCE(v_settings.currency, 'AED');
    v_decimals := public.currency_decimals(v_currency);
    v_rate := CASE WHEN v_settings.vat_enabled IS TRUE THEN COALESCE(v_settings.vat_rate, 0) ELSE 0 END;
    IF COALESCE((v_settings.metadata -> 'tax' ->> 'prices_include_tax')::boolean, false) THEN
      v_gross := round(r.price, v_decimals);
      v_net := round(v_gross / (1 + v_rate / 100), v_decimals);
      v_vat := v_gross - v_net;
    ELSE
      v_net := round(r.price, v_decimals);
      v_vat := round(v_net * v_rate / 100, v_decimals);
      v_gross := v_net + v_vat;
    END IF;
    INSERT INTO public.invoices (
      tenant_id, member_id, type, status, issue_date, due_date, payment_method, amount, total, paid_amount,
      vat_total, tax_breakdown, currency, items, line_items, metadata)
    SELECT r.tenant_id, r.member_id, CASE WHEN t.kind = 'trainer' THEN 'personal_training' ELSE 'membership' END,
      CASE WHEN r.issue THEN 'pending' ELSE 'draft' END, v_today, v_today + r.due_days, NULL, v_net, v_gross, 0, v_vat,
      CASE WHEN v_vat > 0 THEN public.allocate_tax_breakdown(v_vat, public.tenant_tax_components(r.tenant_id), v_decimals) END,
      v_currency,
      jsonb_build_array(jsonb_build_object('description', r.title, 'quantity', 1, 'unit_price', v_net, 'total', v_net)),
      jsonb_build_array(jsonb_build_object('id', '1', 'description', r.title, 'quantity', 1, 'unit_price', v_net,
        'vat_rate', v_rate, 'discount_percentage', 0, 'total', v_gross)),
      jsonb_build_object('title', r.title, 'source', 'recurring', 'recurring_id', r.id, 'created_by', r.created_by,
        'invoice_number', 'INV-' || to_char(v_today, 'YYYYMMDD') || '-' || upper(left(replace(gen_random_uuid()::text, '-', ''), 8)),
        'country_code', v_settings.metadata -> 'general' ->> 'country')
    FROM public.tenants AS t WHERE t.id = r.tenant_id;

    UPDATE public.recurring_invoices AS x
    SET last_on = v_today, problem = NULL,
        next_on = public.recurring_next(r.starts_on, r.cadence, r.every, r.ends_on, v_today + 1)
    WHERE x.id = r.id;
    v_made := v_made + 1;
  END LOOP;
  -- Housekeeping: pages past their date are gone, contents and all.
  DELETE FROM public.share_links AS s WHERE s.expires_at < now();
  RETURN v_made;
END;
$$;

CREATE OR REPLACE FUNCTION public.share_token()
RETURNS text
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  SELECT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
$$;

CREATE OR REPLACE FUNCTION public.share_hash(p_token text)
RETURNS bytea
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT sha256(convert_to(COALESCE(p_token, ''), 'UTF8'));
$$;

-- ---------------------------------------------------------------------------
-- 3. Repeating invoices
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.recurring_invoice_list()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.billing_staff_tenant(false);
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'member_id', r.member_id, 'member', btrim(m.first_name || ' ' || m.last_name), 'title', r.title, 'price', r.price,
      'cadence', r.cadence, 'every', r.every, 'starts_on', r.starts_on, 'ends_on', r.ends_on, 'next_on', r.next_on, 'last_on', r.last_on,
      'issue', r.issue, 'due_days', r.due_days, 'paused', r.paused, 'problem', r.problem
    ) ORDER BY r.next_on NULLS LAST, r.created_at)
    FROM public.recurring_invoices AS r JOIN public.members AS m ON m.id = r.member_id
    WHERE r.tenant_id = v_tenant
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.recurring_invoice_save(
  p_id uuid, p_member_id uuid, p_title text, p_price numeric, p_cadence text, p_every integer, p_starts_on date,
  p_ends_on date DEFAULT NULL, p_issue boolean DEFAULT false, p_due_days integer DEFAULT 7, p_paused boolean DEFAULT false)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.billing_staff_tenant(true);
  v_title text := public.client_file_text(p_title, 120, 'What it is for');
  v_today date := public.attendance_local_date(v_tenant, now());
  v_old public.recurring_invoices;
  v_from date := v_today;
  v_id uuid;
BEGIN
  PERFORM public.fitness_rate_limit(v_tenant::text);
  IF NOT EXISTS (SELECT 1 FROM public.members AS m WHERE m.id = p_member_id AND m.tenant_id = v_tenant) THEN
    RAISE EXCEPTION 'Client not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_price IS NULL OR p_price <= 0 OR p_price > 9999999 THEN
    RAISE EXCEPTION 'Enter a price' USING ERRCODE = '22023';
  END IF;
  IF p_cadence IS NULL OR p_cadence NOT IN ('weekly', 'monthly') OR p_every IS NULL OR p_every NOT BETWEEN 1 AND 12
     OR p_due_days IS NULL OR p_due_days NOT BETWEEN 0 AND 90 THEN
    RAISE EXCEPTION 'Check how often it repeats and when it is due' USING ERRCODE = '22023';
  END IF;
  IF p_starts_on IS NULL OR p_starts_on < v_today - 3660 OR p_starts_on > v_today + 730 OR p_ends_on < p_starts_on THEN
    RAISE EXCEPTION 'Check the start and end dates' USING ERRCODE = '22023';
  END IF;
  IF p_id IS NOT NULL THEN
    SELECT * INTO v_old FROM public.recurring_invoices AS r WHERE r.id = p_id AND r.tenant_id = v_tenant FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Repeating invoice not found' USING ERRCODE = 'P0002';
    END IF;
    -- Already made today: the next one is after today.
    IF v_old.last_on >= v_today THEN v_from := v_old.last_on + 1; END IF;
    UPDATE public.recurring_invoices AS r
    SET member_id = p_member_id, title = v_title, price = p_price, cadence = p_cadence, every = p_every, starts_on = p_starts_on,
        ends_on = p_ends_on, issue = COALESCE(p_issue, false), due_days = p_due_days, paused = COALESCE(p_paused, false), problem = NULL,
        next_on = public.recurring_next(p_starts_on, p_cadence, p_every, p_ends_on, v_from), updated_at = now()
    WHERE r.id = p_id RETURNING r.id INTO v_id;
  ELSE
    IF (SELECT count(*) FROM public.recurring_invoices AS r WHERE r.tenant_id = v_tenant) >= 1000 THEN
      RAISE EXCEPTION 'Up to 1000 repeating invoices' USING ERRCODE = '54000';
    END IF;
    INSERT INTO public.recurring_invoices (tenant_id, member_id, title, price, cadence, every, starts_on, ends_on, next_on, issue, due_days, paused, created_by)
    VALUES (v_tenant, p_member_id, v_title, p_price, p_cadence, p_every, p_starts_on, p_ends_on,
            public.recurring_next(p_starts_on, p_cadence, p_every, p_ends_on, v_from), COALESCE(p_issue, false), p_due_days,
            COALESCE(p_paused, false), (SELECT auth.uid()))
    RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END;
$$;

-- Stops it for good. Invoices already made stay. Works without a plan.
CREATE OR REPLACE FUNCTION public.recurring_invoice_delete(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.billing_staff_tenant(false);
BEGIN
  IF NOT public.has_permission(v_tenant, 'billing.manage') THEN
    RAISE EXCEPTION 'This needs access to billing' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.recurring_invoices AS r WHERE r.id = p_id AND r.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Repeating invoice not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Reports: up to a year, in the business's own currency
-- ---------------------------------------------------------------------------
-- earned = paid invoices without tax, by the day they were paid; profit = earned
-- less expenses. Owed is every unpaid invoice today, by how late it is. Invoices
-- in another currency are counted, not added.
CREATE OR REPLACE FUNCTION public.business_report(p_from date, p_to date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.billing_staff_tenant(false);
  v_today date := public.attendance_local_date(v_tenant, now());
  v_currency text := COALESCE((SELECT g.currency FROM public.gym_settings AS g WHERE g.tenant_id = v_tenant), 'AED');
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to OR p_to - p_from > 366 THEN
    RAISE EXCEPTION 'A report covers up to a year' USING ERRCODE = '22023';
  END IF;
  RETURN (
    WITH inv AS (
      SELECT i.*, COALESCE(i.total, i.amount + COALESCE(i.vat_total, 0)) AS gross
      FROM public.invoices AS i WHERE i.tenant_id = v_tenant AND i.currency = v_currency
    ),
    paid AS (SELECT * FROM inv WHERE status = 'paid' AND COALESCE(paid_date, issue_date) BETWEEN p_from AND p_to),
    owed AS (
      SELECT gross - COALESCE(paid_amount, 0) AS due, GREATEST(v_today - due_date, 0) AS late
      FROM inv WHERE status IN ('pending', 'overdue') AND gross > COALESCE(paid_amount, 0)
    ),
    spent AS (
      SELECT * FROM public.expenses AS e
      WHERE e.tenant_id = v_tenant AND COALESCE(e.status, '') NOT IN ('cancelled', 'rejected') AND e.date BETWEEN p_from AND p_to
    ),
    months AS (
      SELECT to_char(d, 'YYYY-MM') AS month
      FROM generate_series(date_trunc('month', p_from::timestamp), p_to::timestamp, interval '1 month') AS d
    )
    SELECT jsonb_build_object(
      'currency', v_currency, 'from', p_from, 'to', p_to,
      'earned', (SELECT COALESCE(sum(amount), 0) FROM paid),
      'tax', (SELECT COALESCE(sum(vat_total), 0) FROM paid),
      'collected', (SELECT COALESCE(sum(gross), 0) FROM paid),
      'expenses', (SELECT COALESCE(sum(amount), 0) FROM spent),
      'profit', (SELECT COALESCE(sum(amount), 0) FROM paid) - (SELECT COALESCE(sum(amount), 0) FROM spent),
      'by_method', COALESCE((SELECT jsonb_agg(jsonb_build_object('method', x.m, 'amount', x.a) ORDER BY x.a DESC)
        FROM (SELECT COALESCE(payment_method, 'other') AS m, sum(gross) AS a FROM paid GROUP BY 1) AS x), '[]'::jsonb),
      'by_category', COALESCE((SELECT jsonb_agg(jsonb_build_object('category', x.c, 'amount', x.a) ORDER BY x.a DESC)
        FROM (SELECT COALESCE(NULLIF(category, ''), 'Other') AS c, sum(amount) AS a FROM spent GROUP BY 1) AS x), '[]'::jsonb),
      'months', (SELECT jsonb_agg(jsonb_build_object('month', m.month,
          'earned', (SELECT COALESCE(sum(p.amount), 0) FROM paid AS p WHERE to_char(COALESCE(p.paid_date, p.issue_date), 'YYYY-MM') = m.month),
          'expenses', (SELECT COALESCE(sum(s.amount), 0) FROM spent AS s WHERE to_char(s.date, 'YYYY-MM') = m.month)) ORDER BY m.month) FROM months AS m),
      'owed', jsonb_build_object(
        'total', (SELECT COALESCE(sum(due), 0) FROM owed), 'count', (SELECT count(*) FROM owed),
        'not_due', (SELECT COALESCE(sum(due), 0) FROM owed WHERE late = 0),
        'to_30', (SELECT COALESCE(sum(due), 0) FROM owed WHERE late BETWEEN 1 AND 30),
        'to_60', (SELECT COALESCE(sum(due), 0) FROM owed WHERE late BETWEEN 31 AND 60),
        'over_60', (SELECT COALESCE(sum(due), 0) FROM owed WHERE late > 60)),
      'drafts', (SELECT count(*) FROM inv WHERE status = 'draft'),
      'other_currency', (SELECT count(*) FROM public.invoices AS i WHERE i.tenant_id = v_tenant AND i.currency <> v_currency
                         AND i.status = 'paid' AND COALESCE(i.paid_date, i.issue_date) BETWEEN p_from AND p_to)
    )
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Insights
-- ---------------------------------------------------------------------------
-- Attended = a session checked in or completed, or a visit at the door.
--   quiet    active clients who came before, not in the last 21 days
--   falling  3+ visits in the four weeks before, and a third or more fewer since
--   ending   packages ending within 14 days, or with 2 or fewer sessions left
CREATE OR REPLACE FUNCTION public.business_insights()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '8s'
AS $$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
  v_tz text := public.tenant_timezone(v_tenant);
  v_today date := (now() AT TIME ZONE v_tz)::date;
BEGIN
  RETURN (
    WITH mem AS (
      SELECT m.id, btrim(m.first_name || ' ' || m.last_name) AS name, m.expiry_date, m.plan_id, m.metadata
      FROM public.members AS m WHERE m.tenant_id = v_tenant AND m.status = 'active'
    ),
    bookings AS (
      SELECT b.member_id, b.status, (c.start_time AT TIME ZONE v_tz) AS at
      FROM public.class_bookings AS b JOIN public.classes AS c ON c.id = b.class_id
      WHERE b.tenant_id = v_tenant AND c.status <> 'cancelled' AND c.start_time <= now() AND c.start_time > now() - interval '400 days'
    ),
    visits AS (
      SELECT DISTINCT v.member_id, v.day FROM (
        SELECT member_id, at::date AS day FROM bookings WHERE status IN ('checked_in', 'completed')
        UNION ALL
        SELECT e.member_id, (e.occurred_at AT TIME ZONE v_tz)::date
        FROM public.attendance_events AS e
        WHERE e.tenant_id = v_tenant AND e.direction = 'check_in' AND e.status = 'accepted' AND e.member_id IS NOT NULL
          AND e.occurred_at > now() - interval '400 days'
      ) AS v
    ),
    per AS (
      SELECT mem.*, (SELECT max(v.day) FROM visits AS v WHERE v.member_id = mem.id) AS last_day,
        (SELECT count(*) FROM visits AS v WHERE v.member_id = mem.id AND v.day > v_today - 28) AS recent,
        (SELECT count(*) FROM visits AS v WHERE v.member_id = mem.id AND v.day <= v_today - 28 AND v.day > v_today - 56) AS before,
        CASE WHEN p.metadata ->> 'sessions_included' ~ '^[0-9]{1,4}$' THEN GREATEST((p.metadata ->> 'sessions_included')::integer - (
          SELECT count(*) FROM bookings AS b WHERE b.member_id = mem.id AND b.status IN ('checked_in', 'completed')
            AND mem.metadata ->> 'plan_start' ~ '^\d{4}-\d{2}-\d{2}$' AND b.at::date >= (mem.metadata ->> 'plan_start')::date)::integer, 0) END AS sessions_left
      FROM mem LEFT JOIN public.plans AS p ON p.id = mem.plan_id
    ),
    monthly AS (SELECT DISTINCT member_id, date_trunc('month', day)::date AS month FROM visits)
    SELECT jsonb_build_object(
      'quiet', COALESCE((SELECT jsonb_agg(jsonb_build_object('member_id', id, 'name', name, 'days', v_today - last_day) ORDER BY last_day)
                         FROM per WHERE last_day < v_today - 20), '[]'::jsonb),
      'falling', COALESCE((SELECT jsonb_agg(jsonb_build_object('member_id', id, 'name', name, 'recent', recent, 'before', before) ORDER BY before - recent DESC, name)
                           FROM per WHERE before >= 3 AND recent * 3 <= before * 2 AND last_day >= v_today - 20), '[]'::jsonb),
      'ending', COALESCE((SELECT jsonb_agg(jsonb_build_object('member_id', id, 'name', name, 'ends_on', expiry_date, 'sessions_left', sessions_left)
                                           ORDER BY expiry_date NULLS LAST, name)
                          FROM per WHERE (expiry_date IS NULL OR expiry_date >= v_today) AND (expiry_date <= v_today + 14 OR sessions_left <= 2)), '[]'::jsonb),
      'last_30_days', (SELECT jsonb_build_object(
          'attended', count(*) FILTER (WHERE status IN ('checked_in', 'completed')),
          'no_shows', count(*) FILTER (WHERE status = 'no_show'),
          'cancelled', count(*) FILTER (WHERE status = 'cancelled'),
          'unmarked', count(*) FILTER (WHERE status = 'booked'))
        FROM bookings WHERE at::date > v_today - 30),
      -- Monday is 1; the last 90 days
      'busiest', COALESCE((SELECT jsonb_agg(jsonb_build_object('weekday', x.d, 'hour', x.h, 'bookings', x.n) ORDER BY x.n DESC, x.d, x.h)
        FROM (SELECT extract(isodow FROM at)::integer AS d, extract(hour FROM at)::integer AS h, count(*) AS n
              FROM bookings WHERE status <> 'cancelled' AND at::date > v_today - 90 GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2 LIMIT 12) AS x), '[]'::jsonb),
      -- of the people who came in a month, how many came again in the next
      'returning', (SELECT jsonb_agg(jsonb_build_object('month', to_char(g.month, 'YYYY-MM'),
          'came', (SELECT count(*) FROM monthly AS a WHERE a.month = g.month),
          'came_back', (SELECT count(*) FROM monthly AS a JOIN monthly AS b ON b.member_id = a.member_id AND b.month = (g.month + interval '1 month')::date
                        WHERE a.month = g.month)) ORDER BY g.month)
        FROM (SELECT (date_trunc('month', v_today::timestamp) - make_interval(months => n))::date AS month FROM generate_series(1, 6) AS n) AS g)
    ));
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Links for a client
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.share_create(
  p_member public.members, p_kind text, p_lang text, p_title text, p_payload jsonb, p_workout uuid, p_invoice uuid, p_days integer)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_token text := public.share_token();
BEGIN
  INSERT INTO public.share_links (tenant_id, member_id, kind, token_hash, lang, title, payload, workout_id, invoice_id, created_by, expires_at)
  VALUES (p_member.tenant_id, p_member.id, p_kind, public.share_hash(v_token), CASE WHEN p_lang = 'ar' THEN 'ar' ELSE 'en' END,
          left(COALESCE(p_title, ''), 120), p_payload, p_workout, p_invoice, (SELECT auth.uid()), now() + make_interval(days => p_days));
  RETURN v_token;
END;
$$;

-- A session the business logged, never the client's own private log.
CREATE OR REPLACE FUNCTION public.share_workout(p_workout_id uuid, p_lang text DEFAULT 'en', p_notes boolean DEFAULT false)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
  v_w public.fitness_workouts;
  v_member public.members;
BEGIN
  SELECT * INTO v_w FROM public.fitness_workouts AS w WHERE w.id = p_workout_id AND w.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workout not found' USING ERRCODE = 'P0002';
  END IF;
  v_member := public.client_file_member(v_w.member_id);
  -- Sent again: the earlier page closes.
  DELETE FROM public.share_links AS s WHERE s.workout_id = v_w.id;
  RETURN public.share_create(v_member, 'workout', p_lang, v_w.title, jsonb_build_object(
    'day', v_w.performed_on, 'title', v_w.title, 'duration_min', v_w.duration_min,
    'notes', CASE WHEN p_notes THEN v_w.notes ELSE '' END,
    'sets', (SELECT COALESCE(jsonb_agg(jsonb_build_object('exercise', x.exercise, 'reps', x.reps, 'weight_kg', x.weight_kg,
        'record', NOT x.warmup AND x.weight_kg IS NOT NULL AND x.weight_kg > (
          SELECT max(o.weight_kg) FROM public.fitness_sets AS o JOIN public.fitness_workouts AS ow ON ow.id = o.workout_id
          WHERE ow.member_id = v_w.member_id AND lower(o.exercise) = lower(x.exercise) AND NOT o.warmup
            AND (ow.performed_on, ow.created_at) < (v_w.performed_on, v_w.created_at)) IS TRUE
      ) ORDER BY x.position), '[]'::jsonb)
      FROM public.fitness_sets AS x WHERE x.workout_id = v_w.id AND NOT x.warmup)
  ), v_w.id, NULL, 90);
END;
$$;

-- A calendar month: sessions, the best lifts, goals and measurements that moved.
CREATE OR REPLACE FUNCTION public.share_month(p_member_id uuid, p_month date, p_lang text DEFAULT 'en', p_comment text DEFAULT NULL, p_measurements boolean DEFAULT true)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.client_file_member(p_member_id);
  v_from date := date_trunc('month', p_month::timestamp)::date;
  v_to date := (date_trunc('month', p_month::timestamp) + interval '1 month - 1 day')::date;
  v_tz text := public.tenant_timezone(v_member.tenant_id);
  v_comment text := public.client_file_text(p_comment, 1000, 'The comment', false);
BEGIN
  IF v_from IS NULL OR v_from > current_date OR v_from < current_date - 1100 THEN
    RAISE EXCEPTION 'Pick a month in the last three years' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.share_links AS s
  WHERE s.member_id = v_member.id AND s.kind = 'month' AND s.payload ->> 'month' = to_char(v_from, 'YYYY-MM');
  RETURN public.share_create(v_member, 'month', p_lang, to_char(v_from, 'YYYY-MM'), jsonb_build_object(
    'month', to_char(v_from, 'YYYY-MM'),
    'comment', v_comment,
    'sessions', (SELECT count(*) FROM public.class_bookings AS b JOIN public.classes AS c ON c.id = b.class_id
      WHERE b.member_id = v_member.id AND b.status IN ('checked_in', 'completed')
        AND (c.start_time AT TIME ZONE v_tz)::date BETWEEN v_from AND v_to),
    'workouts', (SELECT count(*) FROM public.fitness_workouts AS w WHERE w.member_id = v_member.id AND w.performed_on BETWEEN v_from AND v_to),
    'lifts', COALESCE((SELECT jsonb_agg(jsonb_build_object('exercise', x.exercise, 'weight_kg', x.kg, 'before_kg', (
          SELECT max(o.weight_kg) FROM public.fitness_sets AS o JOIN public.fitness_workouts AS ow ON ow.id = o.workout_id
          WHERE ow.member_id = v_member.id AND lower(o.exercise) = x.key AND NOT o.warmup AND ow.performed_on < v_from
        )) ORDER BY x.n DESC, x.exercise)
      FROM (
        SELECT lower(s.exercise) AS key, min(s.exercise) AS exercise, max(s.weight_kg) AS kg, count(*) AS n
        FROM public.fitness_sets AS s JOIN public.fitness_workouts AS w ON w.id = s.workout_id
        WHERE w.member_id = v_member.id AND w.performed_on BETWEEN v_from AND v_to AND NOT s.warmup AND s.weight_kg > 0
        GROUP BY lower(s.exercise) ORDER BY count(*) DESC, 1 LIMIT 6) AS x), '[]'::jsonb),
    'measurements', CASE WHEN p_measurements THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object('what', x.what, 'unit', x.unit, 'value', x.value, 'before', x.before) ORDER BY x.what)
      FROM (
        SELECT DISTINCT ON (lower(m.what)) m.what, m.unit, m.value,
          (SELECT b.value FROM public.client_measurements(v_member.id) AS b
           WHERE lower(b.what) = lower(m.what) AND b.measured_on < v_from ORDER BY b.measured_on DESC LIMIT 1) AS before
        FROM public.client_measurements(v_member.id) AS m WHERE m.measured_on BETWEEN v_from AND v_to
        ORDER BY lower(m.what), m.measured_on DESC) AS x), '[]'::jsonb) ELSE '[]'::jsonb END,
    'goals', COALESCE((SELECT jsonb_agg(g - 'id') FROM jsonb_array_elements(public.client_goals_json(v_member.id)) AS g
      WHERE g ->> 'status' <> 'stopped' AND (p_measurements OR g ->> 'kind' <> 'measurement')), '[]'::jsonb)
  ), NULL, NULL, 365);
END;
$$;

CREATE OR REPLACE FUNCTION public.share_invoice(p_invoice_id uuid, p_lang text DEFAULT 'en')
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.billing_staff_tenant(true);
  v_i public.invoices;
  v_member public.members;
BEGIN
  SELECT * INTO v_i FROM public.invoices AS i WHERE i.id = p_invoice_id AND i.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invoice not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_i.status IN ('draft', 'cancelled') THEN
    RAISE EXCEPTION 'Issue this invoice before sending it' USING ERRCODE = '55000';
  END IF;
  PERFORM public.fitness_rate_limit(v_tenant::text);
  SELECT * INTO v_member FROM public.members AS m WHERE m.id = v_i.member_id;
  DELETE FROM public.share_links AS s WHERE s.invoice_id = v_i.id;
  RETURN public.share_create(v_member, 'invoice', p_lang, v_i.metadata ->> 'invoice_number', NULL, NULL, v_i.id, 365);
END;
$$;

CREATE OR REPLACE FUNCTION public.share_list(p_member_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.fitness_staff_member(p_member_id);
BEGIN
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'kind', s.kind, 'title', s.title, 'created_at', s.created_at, 'expires_at', s.expires_at)
                                    ORDER BY s.created_at DESC)
                   FROM public.share_links AS s WHERE s.member_id = v_member.id AND s.expires_at > now()), '[]'::jsonb);
END;
$$;

-- Closes a page and erases its copy.
CREATE OR REPLACE FUNCTION public.share_revoke(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.fitness_staff_tenant();
BEGIN
  DELETE FROM public.share_links AS s WHERE s.id = p_id AND s.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Link not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- What the page at mtdrb.net/s/<token> shows, to anyone holding the link: NULL
-- when there is no such page. Everything returned here is public.
CREATE OR REPLACE FUNCTION public.share_open(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_s public.share_links;
  v_i public.invoices;
  v_base jsonb;
BEGIN
  IF p_token IS NULL OR p_token !~ '^[0-9a-f]{64}$' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_s FROM public.share_links AS s WHERE s.token_hash = public.share_hash(p_token) AND s.expires_at > now();
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  SELECT jsonb_build_object('kind', v_s.kind, 'lang', v_s.lang, 'business', t.name, 'first_name', m.first_name)
  INTO v_base FROM public.tenants AS t, public.members AS m WHERE t.id = v_s.tenant_id AND m.id = v_s.member_id;
  IF v_s.kind <> 'invoice' THEN
    RETURN v_base || jsonb_build_object('page', v_s.payload);
  END IF;
  SELECT * INTO v_i FROM public.invoices AS i WHERE i.id = v_s.invoice_id AND i.status NOT IN ('draft', 'cancelled');
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN v_base || jsonb_build_object('page', jsonb_build_object(
    'number', v_i.metadata ->> 'invoice_number', 'issue_date', v_i.issue_date, 'due_date', v_i.due_date, 'paid_date', v_i.paid_date,
    'status', CASE WHEN v_i.status = 'pending' AND v_i.due_date < public.attendance_local_date(v_i.tenant_id, now()) THEN 'overdue' ELSE v_i.status END,
    'currency', v_i.currency, 'net', v_i.amount, 'tax', COALESCE(v_i.vat_total, 0),
    'total', COALESCE(v_i.total, v_i.amount + COALESCE(v_i.vat_total, 0)), 'paid', COALESCE(v_i.paid_amount, 0),
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('description', left(COALESCE(x ->> 'description', ''), 200), 'quantity', x -> 'quantity', 'unit_price', x -> 'unit_price'))
      FROM jsonb_array_elements(CASE
        WHEN jsonb_typeof(v_i.line_items) = 'array' AND jsonb_array_length(v_i.line_items) > 0 THEN v_i.line_items
        WHEN jsonb_typeof(v_i.items) = 'array' THEN v_i.items ELSE '[]'::jsonb END) AS x), '[]'::jsonb)));
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Calendar feed
-- ---------------------------------------------------------------------------

-- Makes (or replaces) the caller's private address; the token is shown once.
CREATE OR REPLACE FUNCTION public.calendar_feed_create(p_with_names boolean DEFAULT false)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
  v_token text := public.share_token();
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'trainer') THEN
    RAISE EXCEPTION 'Only staff have a calendar feed' USING ERRCODE = '42501';
  END IF;
  IF p_with_names AND NOT public.has_permission(v_tenant, 'members.manage') THEN
    RAISE EXCEPTION 'Showing names needs permission to manage members' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.calendar_feeds (user_id, tenant_id, token_hash, with_names)
  VALUES ((SELECT auth.uid()), v_tenant, public.share_hash(v_token), COALESCE(p_with_names, false))
  ON CONFLICT (user_id) DO UPDATE
  SET tenant_id = EXCLUDED.tenant_id, token_hash = EXCLUDED.token_hash, with_names = EXCLUDED.with_names, created_at = now();
  RETURN v_token;
END;
$$;

CREATE OR REPLACE FUNCTION public.calendar_feed_get()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object('with_names', f.with_names, 'created_at', f.created_at)
  FROM public.calendar_feeds AS f WHERE f.user_id = (SELECT auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.calendar_feed_delete()
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  DELETE FROM public.calendar_feeds AS f WHERE f.user_id = (SELECT auth.uid());
$$;

-- For the calendar-feed Edge Function (service role): an admin's whole business,
-- anyone else the sessions they teach. NULL when the address is not in use, or
-- its owner no longer works there.
CREATE OR REPLACE FUNCTION public.calendar_feed_events(p_token text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object('business', t.name, 'events', COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'start', c.start_time, 'end', c.end_time, 'room', c.room, 'updated', COALESCE(c.updated_at, c.created_at),
      'cancelled', c.status = 'cancelled',
      'clients', CASE WHEN f.with_names AND (r.id IS NULL OR 'members.manage' = ANY (r.permissions)) THEN (
        SELECT string_agg(btrim(m.first_name || ' ' || m.last_name), ', ' ORDER BY m.first_name)
        FROM public.class_bookings AS b JOIN public.members AS m ON m.id = b.member_id
        WHERE b.class_id = c.id AND b.status <> 'cancelled') END
    ) ORDER BY c.start_time)
    FROM public.classes AS c
    WHERE c.tenant_id = f.tenant_id AND c.start_time BETWEEN now() - interval '30 days' AND now() + interval '180 days'
      AND (ms.role = 'admin' OR c.trainer_id IN (
        SELECT tr.id FROM public.trainers AS tr WHERE tr.tenant_id = f.tenant_id AND lower(tr.email) = lower(u.email)))
  ), '[]'::jsonb))
  FROM public.calendar_feeds AS f
  JOIN public.tenants AS t ON t.id = f.tenant_id
  JOIN public.memberships AS ms ON ms.user_id = f.user_id AND ms.tenant_id = f.tenant_id
  JOIN auth.users AS u ON u.id = f.user_id AND u.deleted_at IS NULL AND COALESCE(u.banned_until, now()) <= now()
  LEFT JOIN public.tenant_roles AS r ON r.id = ms.custom_role_id
  WHERE f.token_hash = public.share_hash(p_token);
$$;

-- ---------------------------------------------------------------------------
-- 8. Signed-in devices
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.account_sessions()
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
    SELECT jsonb_agg(jsonb_build_object('id', s.id, 'signed_in_at', s.created_at,
      'last_used_at', COALESCE(s.refreshed_at AT TIME ZONE 'UTC', s.created_at), 'device', left(COALESCE(s.user_agent, ''), 200),
      'this_one', s.id::text = (SELECT auth.jwt()) ->> 'session_id') ORDER BY COALESCE(s.refreshed_at AT TIME ZONE 'UTC', s.created_at) DESC)
    FROM auth.sessions AS s WHERE s.user_id = v_user
  ), '[]'::jsonb);
END;
$$;

-- Signs one device out. Its access token still works until it expires (an hour at most).
CREATE OR REPLACE FUNCTION public.account_session_end(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.fitness_me();
BEGIN
  DELETE FROM auth.sessions AS s WHERE s.id = p_id AND s.user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That device is already signed out' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 9. Privileges and the hourly job
-- ---------------------------------------------------------------------------
DO $do$
DECLARE
  f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname FROM pg_proc AS p
    WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN (
      'billing_staff_tenant', 'tenant_timezone', 'recurring_next', 'recurring_invoices_run', 'share_token', 'share_hash', 'share_create',
      'calendar_feed_events',
      'recurring_invoice_list', 'recurring_invoice_save', 'recurring_invoice_delete', 'business_report', 'business_insights',
      'share_workout', 'share_month', 'share_invoice', 'share_list', 'share_revoke', 'share_open',
      'calendar_feed_create', 'calendar_feed_get', 'calendar_feed_delete', 'account_sessions', 'account_session_end')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    IF f.proname IN ('recurring_invoices_run', 'calendar_feed_events') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
    ELSIF f.proname NOT IN ('billing_staff_tenant', 'tenant_timezone', 'recurring_next', 'share_token', 'share_hash', 'share_create') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f.sig);
    END IF;
  END LOOP;
  GRANT EXECUTE ON FUNCTION public.share_open(text) TO anon;

  -- Only where pg_cron is installed (never in the local SQL tests). At :17 every
  -- hour, so each business gets its invoices early on its own day.
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule(j.jobid) FROM cron.job AS j WHERE j.jobname = 'recurring-invoices';
    PERFORM cron.schedule('recurring-invoices', '17 * * * *', 'select public.recurring_invoices_run()');
  END IF;
END
$do$;

COMMIT;
