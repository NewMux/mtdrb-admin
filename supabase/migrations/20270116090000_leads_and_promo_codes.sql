-- Leads and promo codes: how a business wins its next member.
--
--   * leads are people who asked about joining and are not members yet: who they are, where
--     they heard of the business, what they want, and the day to get back to them. One that
--     joins becomes a member (lead_convert) and stays as the record of where they came from.
--   * promo_codes take money off a business's own plans. A code is used by selling a plan with
--     it (assign_member_plan), in the same step as the payment, so its count is what really
--     happened; cancelling that invoice gives it back. Once per person, always.
--   * A customer can send a code with a request to join or renew (join_requests.promo_code,
--     membership_requests.promo_code). Nothing is paid in the app: staff see the code and sell
--     the plan with it. These are discounts on a gym's or coach's own services, never on
--     anything MTDRB sells through the App Store.
--
-- The tables are closed: everything goes through the functions here.
-- See DEPLOYMENT.md, "Leads" and "Promo codes".

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Leads
-- ---------------------------------------------------------------------------
CREATE TABLE public.leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  first_name text NOT NULL CHECK (length(first_name) BETWEEN 1 AND 80),
  last_name text NOT NULL DEFAULT '' CHECK (length(last_name) <= 80),
  phone text CHECK (length(phone) <= 40),
  email text CHECK (length(email) <= 200),
  source text NOT NULL CHECK (source IN ('walk_in', 'phone', 'whatsapp', 'instagram', 'tiktok', 'snapchat', 'google', 'referral', 'website', 'other')),
  stage text NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'contacted', 'trial', 'won', 'lost')),
  plan_id uuid REFERENCES public.plans (id) ON DELETE SET NULL,
  note text CHECK (length(note) <= 1000),
  -- The day to get back to them.
  next_on date,
  lost_reason text CHECK (lost_reason IN ('price', 'location', 'timing', 'elsewhere', 'no_answer', 'other')),
  -- Who they became.
  member_id uuid REFERENCES public.members (id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  contacted_at timestamptz,
  closed_at timestamptz,
  CHECK (phone IS NOT NULL OR email IS NOT NULL),
  CHECK ((stage IN ('won', 'lost')) = (closed_at IS NOT NULL))
);
CREATE INDEX leads_tenant_idx ON public.leads (tenant_id, stage, next_on, created_at DESC);
CREATE INDEX leads_plan_idx ON public.leads (plan_id);
CREATE INDEX leads_member_idx ON public.leads (member_id);
CREATE INDEX leads_created_by_idx ON public.leads (created_by);
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.leads FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.lead_staff_tenant(p_write boolean)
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
     OR NOT public.has_permission(v_tenant, 'members.manage') THEN
    RAISE EXCEPTION 'Leads need permission to manage members' USING ERRCODE = '42501';
  END IF;
  IF p_write AND NOT public.is_tenant_entitled(v_tenant) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  RETURN v_tenant;
END;
$$;

-- The end of a phone number, for telling whether two people are the same: "+973 3300 0000"
-- and "33000000" are, whichever digits they are written in.
CREATE FUNCTION public.phone_key(p_phone text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT NULLIF(right(regexp_replace(translate(COALESCE(p_phone, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[^0-9]', '', 'g'), 8), '');
$$;

-- p_view: open (new, contacted, on trial) or closed (joined, lost). Open ones come with
-- whoever is due first.
CREATE FUNCTION public.lead_list(p_view text DEFAULT 'open', p_search text DEFAULT NULL, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.lead_staff_tenant(false);
  v_today date := public.attendance_local_date(v_tenant, now());
  v_search text := lower(btrim(COALESCE(p_search, '')));
  v_open boolean := COALESCE(p_view, 'open') <> 'closed';
BEGIN
  RETURN (
    WITH found AS (
      SELECT l.*, p.name AS plan_name
      FROM public.leads AS l LEFT JOIN public.plans AS p ON p.id = l.plan_id
      WHERE l.tenant_id = v_tenant AND (l.closed_at IS NULL) = v_open
        AND (v_search = '' OR strpos(lower(l.first_name || ' ' || l.last_name), v_search) > 0
             OR strpos(lower(COALESCE(l.email, '')), v_search) > 0
             OR (public.phone_key(v_search) IS NOT NULL AND strpos(regexp_replace(COALESCE(l.phone, ''), '[^0-9]', '', 'g'), public.phone_key(v_search)) > 0))
    ),
    page AS (
      SELECT * FROM found
      ORDER BY CASE WHEN v_open THEN found.next_on END NULLS LAST, COALESCE(found.closed_at, found.created_at) DESC, found.id
      LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200) OFFSET GREATEST(COALESCE(p_offset, 0), 0)
    )
    SELECT jsonb_build_object(
      'total', (SELECT count(*) FROM found),
      'today', v_today,
      'counts', (SELECT jsonb_build_object(
          'new', count(*) FILTER (WHERE l.stage = 'new'), 'contacted', count(*) FILTER (WHERE l.stage = 'contacted'),
          'trial', count(*) FILTER (WHERE l.stage = 'trial'),
          'due', count(*) FILTER (WHERE l.closed_at IS NULL AND l.next_on <= v_today))
        FROM public.leads AS l WHERE l.tenant_id = v_tenant),
      -- People who asked to join in MTDRB Go wait in Members > Requests.
      'app_requests', (SELECT count(*) FROM public.join_requests AS j WHERE j.tenant_id = v_tenant AND j.status = 'pending'),
      'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'id', x.id, 'first_name', x.first_name, 'last_name', x.last_name, 'phone', x.phone, 'email', x.email, 'source', x.source,
          'stage', x.stage, 'plan_id', x.plan_id, 'plan', x.plan_name, 'note', x.note, 'next_on', x.next_on, 'lost_reason', x.lost_reason,
          'member_id', x.member_id, 'created_at', x.created_at, 'contacted_at', x.contacted_at, 'closed_at', x.closed_at)
        ORDER BY CASE WHEN v_open THEN x.next_on END NULLS LAST, COALESCE(x.closed_at, x.created_at) DESC, x.id) FROM page AS x), '[]'::jsonb)));
END;
$$;

-- For the menu's number: new, or due by today.
CREATE FUNCTION public.leads_waiting()
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.lead_staff_tenant(false);
  v_today date := public.attendance_local_date(v_tenant, now());
BEGIN
  RETURN (SELECT count(*) FROM public.leads AS l
          WHERE l.tenant_id = v_tenant AND l.closed_at IS NULL AND (l.next_on <= v_today OR (l.stage = 'new' AND l.next_on IS NULL)));
END;
$$;

CREATE FUNCTION public.lead_save(
  p_id uuid, p_first_name text, p_last_name text, p_phone text, p_email text, p_source text,
  p_plan_id uuid DEFAULT NULL, p_note text DEFAULT NULL, p_next_on date DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.lead_staff_tenant(true);
  v_today date := public.attendance_local_date(v_tenant, now());
  v_first text := btrim(COALESCE(p_first_name, ''));
  v_last text := btrim(COALESCE(p_last_name, ''));
  -- Typed on an Arabic keyboard: the call and WhatsApp links need 0 to 9.
  v_phone text := NULLIF(btrim(translate(COALESCE(p_phone, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789')), '');
  v_email text := NULLIF(lower(btrim(COALESCE(p_email, ''))), '');
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_id uuid;
BEGIN
  IF length(v_first) NOT BETWEEN 1 AND 80 OR length(v_last) > 80 THEN
    RAISE EXCEPTION 'A lead needs a name' USING ERRCODE = '22023', HINT = 'lead_name';
  END IF;
  IF v_phone IS NOT NULL AND (length(v_phone) > 40 OR length(COALESCE(public.phone_key(v_phone), '')) < 7) THEN
    RAISE EXCEPTION 'This phone number is not complete' USING ERRCODE = '22023', HINT = 'lead_phone';
  END IF;
  IF v_email IS NOT NULL AND (length(v_email) > 200 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') THEN
    RAISE EXCEPTION 'This email address is not complete' USING ERRCODE = '22023', HINT = 'lead_email';
  END IF;
  IF v_phone IS NULL AND v_email IS NULL THEN
    RAISE EXCEPTION 'A lead needs a phone number or an email address' USING ERRCODE = '22023', HINT = 'lead_contact';
  END IF;
  IF length(v_note) > 1000 THEN
    RAISE EXCEPTION 'The note is too long' USING ERRCODE = '22023', HINT = 'lead_note';
  END IF;
  IF p_source IS NULL OR p_source NOT IN ('walk_in', 'phone', 'whatsapp', 'instagram', 'tiktok', 'snapchat', 'google', 'referral', 'website', 'other') THEN
    RAISE EXCEPTION 'Unknown source' USING ERRCODE = '22023';
  END IF;
  IF p_next_on IS NOT NULL AND p_next_on NOT BETWEEN v_today - 366 AND v_today + 730 THEN
    RAISE EXCEPTION 'This day is too far away' USING ERRCODE = '22023', HINT = 'lead_day';
  END IF;
  IF p_plan_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.plans AS p WHERE p.id = p_plan_id AND p.tenant_id = v_tenant) THEN
    RAISE EXCEPTION 'Plan not found' USING ERRCODE = 'P0002';
  END IF;
  -- Two people at the desk writing down the same call.
  PERFORM pg_advisory_xact_lock(hashtextextended('leads:' || v_tenant::text, 0));
  IF EXISTS (SELECT 1 FROM public.leads AS l
             WHERE l.tenant_id = v_tenant AND l.closed_at IS NULL AND l.id IS DISTINCT FROM p_id
               AND (l.email = v_email OR public.phone_key(l.phone) = public.phone_key(v_phone))) THEN
    RAISE EXCEPTION 'This person is already on your list' USING ERRCODE = '23505', HINT = 'lead_duplicate';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO public.leads (tenant_id, first_name, last_name, phone, email, source, plan_id, note, next_on, created_by)
    VALUES (v_tenant, v_first, v_last, v_phone, v_email, p_source, p_plan_id, v_note, p_next_on, (SELECT auth.uid()))
    RETURNING id INTO v_id;
    RETURN v_id;
  END IF;
  UPDATE public.leads AS l
  SET first_name = v_first, last_name = v_last, phone = v_phone, email = v_email, source = p_source,
      plan_id = p_plan_id, note = v_note, next_on = p_next_on, updated_at = now()
  WHERE l.id = p_id AND l.tenant_id = v_tenant
  RETURNING l.id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Lead not found' USING ERRCODE = 'P0002', HINT = 'lead_gone';
  END IF;
  RETURN v_id;
END;
$$;

-- new, contacted, trial or lost. Joining is lead_convert(), which makes the member.
CREATE FUNCTION public.lead_move(p_id uuid, p_stage text, p_lost_reason text DEFAULT NULL, p_next_on date DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.lead_staff_tenant(true);
  v_lead public.leads;
BEGIN
  IF p_stage IS NULL OR p_stage NOT IN ('new', 'contacted', 'trial', 'lost') THEN
    RAISE EXCEPTION 'Unknown stage' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_lead FROM public.leads AS l WHERE l.id = p_id AND l.tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lead not found' USING ERRCODE = 'P0002', HINT = 'lead_gone';
  END IF;
  IF v_lead.stage = 'won' THEN
    RAISE EXCEPTION 'This person has already joined' USING ERRCODE = '55000', HINT = 'lead_joined';
  END IF;
  UPDATE public.leads AS l
  SET stage = p_stage,
      lost_reason = CASE WHEN p_stage = 'lost' THEN COALESCE(p_lost_reason, 'other') END,
      next_on = CASE WHEN p_stage <> 'lost' THEN p_next_on END,
      contacted_at = CASE WHEN p_stage IN ('contacted', 'trial') THEN now() ELSE l.contacted_at END,
      closed_at = CASE WHEN p_stage = 'lost' THEN now() END,
      updated_at = now()
  WHERE l.id = p_id;
END;
$$;

-- They joined: a member with what the lead already says, waiting for a plan. p_member_id
-- points at a member somebody has already added instead.
CREATE FUNCTION public.lead_convert(p_id uuid, p_member_id uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.lead_staff_tenant(true);
  v_lead public.leads;
  v_member uuid := p_member_id;
  v_trainer uuid;
BEGIN
  SELECT * INTO v_lead FROM public.leads AS l WHERE l.id = p_id AND l.tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lead not found' USING ERRCODE = 'P0002', HINT = 'lead_gone';
  END IF;
  IF v_lead.stage = 'won' THEN
    RAISE EXCEPTION 'This person has already joined' USING ERRCODE = '55000', HINT = 'lead_joined';
  END IF;
  IF v_member IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.members AS m WHERE m.id = v_member AND m.tenant_id = v_tenant) THEN
      RAISE EXCEPTION 'Member not found' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    -- Somebody already added them: that member, not a second one.
    SELECT m.id INTO v_member FROM public.members AS m
    WHERE m.tenant_id = v_tenant AND ((v_lead.email IS NOT NULL AND lower(m.email) = v_lead.email)
      OR (v_lead.phone IS NOT NULL AND public.phone_key(m.phone) = public.phone_key(v_lead.phone)
          AND lower(m.first_name) = lower(v_lead.first_name)))
    ORDER BY m.status = 'active' DESC, m.created_at DESC LIMIT 1;
  END IF;
  IF v_member IS NULL THEN
    IF (SELECT t.kind FROM public.tenants AS t WHERE t.id = v_tenant) = 'trainer' THEN
      SELECT tr.id INTO v_trainer FROM public.trainers AS tr
      WHERE tr.tenant_id = v_tenant AND tr.status = 'active'
      ORDER BY (tr.metadata ->> 'is_owner') = 'true' DESC NULLS LAST, tr.created_at
      LIMIT 1;
    END IF;
    INSERT INTO public.members (tenant_id, first_name, last_name, email, phone, status, membership_type, membership_status, join_date, trainer_id, metadata)
    VALUES (v_tenant, v_lead.first_name, v_lead.last_name, COALESCE(v_lead.email, ''), v_lead.phone, 'pending',
            COALESCE((SELECT p.name FROM public.plans AS p WHERE p.id = v_lead.plan_id), 'New'), 'inactive',
            public.attendance_local_date(v_tenant, now()), v_trainer,
            jsonb_build_object('source', 'lead', 'lead_id', v_lead.id, 'requested_plan_id', v_lead.plan_id))
    RETURNING id INTO v_member;
  END IF;
  UPDATE public.leads AS l
  SET stage = 'won', member_id = v_member, closed_at = now(), next_on = NULL, lost_reason = NULL, updated_at = now()
  WHERE l.id = p_id;
  RETURN v_member;
END;
$$;

CREATE FUNCTION public.lead_delete(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.lead_staff_tenant(true);
BEGIN
  DELETE FROM public.leads AS l WHERE l.id = p_id AND l.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lead not found' USING ERRCODE = 'P0002', HINT = 'lead_gone';
  END IF;
END;
$$;

-- Where people come from and how many of them join, for those who asked in the last p_days.
-- Whoever asked in MTDRB Go counts too, as "app".
CREATE FUNCTION public.lead_summary(p_days integer DEFAULT 90)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.lead_staff_tenant(false);
  v_from timestamptz := now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 90), 1), 366));
BEGIN
  RETURN (
    WITH x AS (
      SELECT l.source, l.stage = 'won' AS joined, l.stage = 'lost' AS lost, l.lost_reason, l.closed_at - l.created_at AS took
      FROM public.leads AS l WHERE l.tenant_id = v_tenant AND l.created_at >= v_from
      UNION ALL
      SELECT 'app', j.status = 'accepted', j.status IN ('declined', 'withdrawn'), NULL, j.resolved_at - j.created_at
      FROM public.join_requests AS j WHERE j.tenant_id = v_tenant AND j.created_at >= v_from
    )
    SELECT jsonb_build_object(
      'asked', count(*), 'joined', count(*) FILTER (WHERE x.joined), 'lost', count(*) FILTER (WHERE x.lost),
      'days_to_join', round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM x.took)::double precision / 86400)
                             FILTER (WHERE x.joined))::numeric, 0),
      'sources', COALESCE((SELECT jsonb_agg(jsonb_build_object('source', s.source, 'asked', s.asked, 'joined', s.joined) ORDER BY s.asked DESC, s.source)
        FROM (SELECT y.source, count(*) AS asked, count(*) FILTER (WHERE y.joined) AS joined FROM x AS y GROUP BY y.source) AS s), '[]'::jsonb),
      'reasons', COALESCE((SELECT jsonb_agg(jsonb_build_object('reason', r.lost_reason, 'people', r.n) ORDER BY r.n DESC, r.lost_reason)
        FROM (SELECT y.lost_reason, count(*) AS n FROM x AS y WHERE y.lost_reason IS NOT NULL GROUP BY y.lost_reason) AS r), '[]'::jsonb))
    FROM x);
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Promo codes
-- ---------------------------------------------------------------------------
CREATE TABLE public.promo_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9]{3,20}$'),
  kind text NOT NULL CHECK (kind IN ('percent', 'amount')),
  value numeric(12,3) NOT NULL CHECK (value > 0 AND (kind <> 'percent' OR value <= 100)),
  -- The plans it is for. Empty: every plan.
  plan_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(plan_ids) <= 50),
  starts_on date,
  ends_on date,
  max_uses integer CHECK (max_uses BETWEEN 1 AND 100000),
  -- Only for someone who has never paid for a membership here.
  new_only boolean NOT NULL DEFAULT false,
  -- Customers can send it from MTDRB Go. Off: only staff use it.
  in_app boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  CHECK (ends_on >= starts_on)
);
CREATE INDEX promo_codes_created_by_idx ON public.promo_codes (created_by);
ALTER TABLE public.promo_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.promo_codes FROM PUBLIC, anon, authenticated;

CREATE TABLE public.promo_code_uses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  promo_code_id uuid NOT NULL REFERENCES public.promo_codes (id) ON DELETE CASCADE,
  -- A deleted member's use still counts against the limit.
  member_id uuid REFERENCES public.members (id) ON DELETE SET NULL,
  -- None when nothing was left to pay, or no sale was recorded.
  invoice_id uuid REFERENCES public.invoices (id) ON DELETE CASCADE,
  plan_id uuid REFERENCES public.plans (id) ON DELETE SET NULL,
  amount_off numeric(12,3) NOT NULL CHECK (amount_off >= 0),
  used_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  used_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (promo_code_id, member_id)
);
CREATE INDEX promo_code_uses_tenant_idx ON public.promo_code_uses (tenant_id, used_at DESC);
CREATE INDEX promo_code_uses_member_idx ON public.promo_code_uses (member_id);
CREATE INDEX promo_code_uses_invoice_idx ON public.promo_code_uses (invoice_id);
CREATE INDEX promo_code_uses_plan_idx ON public.promo_code_uses (plan_id);
CREATE INDEX promo_code_uses_used_by_idx ON public.promo_code_uses (used_by);
ALTER TABLE public.promo_code_uses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.promo_code_uses FROM PUBLIC, anon, authenticated;

-- What a customer typed, as they typed it: whether it works is for staff to see. Telling
-- them here would let a request be used to try codes one after another.
ALTER TABLE public.join_requests ADD COLUMN promo_code text CHECK (length(promo_code) <= 20);
ALTER TABLE public.membership_requests ADD COLUMN promo_code text CHECK (length(promo_code) <= 20);

-- "summer 20" and "SUMMER20" are the same code.
CREATE FUNCTION public.promo_code_key(p_code text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT NULLIF(upper(regexp_replace(translate(COALESCE(p_code, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '[\s-]', '', 'g')), '');
$$;

-- Why this code cannot be used, as a key the screens have words for; NULL when it can.
CREATE FUNCTION public.promo_code_problem(p_promo public.promo_codes, p_plan_id uuid, p_member_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_promo.id IS NULL OR NOT p_promo.active THEN 'promo_unknown'
    WHEN p_promo.starts_on > d.today THEN 'promo_early'
    WHEN p_promo.ends_on < d.today THEN 'promo_ended'
    WHEN cardinality(p_promo.plan_ids) > 0 AND p_plan_id IS NOT NULL AND NOT p_plan_id = ANY (p_promo.plan_ids) THEN 'promo_plan'
    WHEN p_promo.max_uses <= (SELECT count(*) FROM public.promo_code_uses AS u WHERE u.promo_code_id = p_promo.id) THEN 'promo_used_up'
    WHEN EXISTS (SELECT 1 FROM public.promo_code_uses AS u WHERE u.promo_code_id = p_promo.id AND u.member_id = p_member_id) THEN 'promo_used'
    WHEN p_promo.new_only AND EXISTS (SELECT 1 FROM public.invoices AS i
                                      WHERE i.member_id = p_member_id AND i.type = 'membership' AND i.status = 'paid' AND i.total > 0) THEN 'promo_new_only'
  END
  FROM (SELECT public.attendance_local_date(p_promo.tenant_id, now()) AS today) AS d;
$$;

CREATE FUNCTION public.promo_code_price(p_promo public.promo_codes, p_price numeric, p_decimals integer)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT round(CASE WHEN p_promo.kind = 'percent' THEN p_price * (100 - p_promo.value) / 100 ELSE GREATEST(p_price - p_promo.value, 0) END, p_decimals);
$$;

-- For staff about to sell a plan with a code.
CREATE FUNCTION public.promo_code_quote(p_code text, p_plan_id uuid, p_member_id uuid DEFAULT NULL, p_price numeric DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.lead_staff_tenant(false);
  v_decimals integer := public.currency_decimals(COALESCE((SELECT g.currency FROM public.gym_settings AS g WHERE g.tenant_id = v_tenant), 'AED'));
  v_promo public.promo_codes;
  v_problem text;
  v_price numeric;
BEGIN
  SELECT * INTO v_promo FROM public.promo_codes AS c WHERE c.tenant_id = v_tenant AND c.code = public.promo_code_key(p_code);
  v_problem := public.promo_code_problem(v_promo, p_plan_id, p_member_id);
  IF v_problem IS NOT NULL THEN
    RAISE EXCEPTION 'This code cannot be used here' USING ERRCODE = '22023', HINT = v_problem;
  END IF;
  SELECT round(COALESCE(p_price, p.price), v_decimals) INTO v_price FROM public.plans AS p WHERE p.id = p_plan_id AND p.tenant_id = v_tenant;
  IF v_price IS NULL OR v_price < 0 THEN
    RAISE EXCEPTION 'Plan not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object('code', v_promo.code, 'kind', v_promo.kind, 'value', v_promo.value, 'price', v_price,
    'final', public.promo_code_price(v_promo, v_price, v_decimals), 'off', v_price - public.promo_code_price(v_promo, v_price, v_decimals));
END;
$$;

-- The code this member sent with their request, while it still works for them.
CREATE FUNCTION public.promo_code_waiting(p_member_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.lead_staff_tenant(false);
BEGIN
  RETURN (
    SELECT jsonb_build_object('code', c.code, 'plan_id', r.plan_id)
    FROM (
      SELECT j.promo_code, j.plan_id, j.created_at FROM public.join_requests AS j
      WHERE j.tenant_id = v_tenant AND j.member_id = p_member_id AND j.status = 'accepted'
      UNION ALL
      SELECT q.promo_code, q.plan_id, q.created_at FROM public.membership_requests AS q
      WHERE q.tenant_id = v_tenant AND q.member_id = p_member_id AND q.kind = 'renew' AND q.status IN ('pending', 'approved')
    ) AS r
    JOIN public.promo_codes AS c ON c.tenant_id = v_tenant AND c.code = r.promo_code
    WHERE r.created_at > now() - interval '60 days' AND public.promo_code_problem(c, r.plan_id, p_member_id) IS NULL
    ORDER BY r.created_at DESC LIMIT 1);
END;
$$;

CREATE FUNCTION public.promo_code_list()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.lead_staff_tenant(false);
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', c.id, 'code', c.code, 'kind', c.kind, 'value', c.value, 'plan_ids', to_jsonb(c.plan_ids), 'starts_on', c.starts_on, 'ends_on', c.ends_on,
      'max_uses', c.max_uses, 'new_only', c.new_only, 'in_app', c.in_app, 'active', c.active,
      -- on, off, early, ended or used up
      'state', CASE COALESCE(public.promo_code_problem(c, NULL, NULL), '') WHEN '' THEN 'on' WHEN 'promo_unknown' THEN 'off'
                 WHEN 'promo_early' THEN 'early' WHEN 'promo_ended' THEN 'ended' ELSE 'used_up' END,
      'uses', u.uses, 'given', u.given, 'sold', u.sold) ORDER BY c.active DESC, c.created_at DESC, c.code)
    FROM public.promo_codes AS c
    CROSS JOIN LATERAL (
      SELECT count(*) AS uses, COALESCE(sum(x.amount_off), 0) AS given, COALESCE(sum(i.total) FILTER (WHERE i.status = 'paid'), 0) AS sold
      FROM public.promo_code_uses AS x LEFT JOIN public.invoices AS i ON i.id = x.invoice_id WHERE x.promo_code_id = c.id) AS u
    WHERE c.tenant_id = v_tenant), '[]'::jsonb);
END;
$$;

CREATE FUNCTION public.promo_code_people(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.lead_staff_tenant(false);
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('member_id', x.member_id, 'name', x.name, 'plan', x.plan, 'off', x.amount_off, 'at', x.used_at) ORDER BY x.used_at DESC)
    FROM (SELECT u.member_id, btrim(m.first_name || ' ' || m.last_name) AS name, p.name AS plan, u.amount_off, u.used_at
          FROM public.promo_code_uses AS u LEFT JOIN public.members AS m ON m.id = u.member_id LEFT JOIN public.plans AS p ON p.id = u.plan_id
          WHERE u.promo_code_id = p_id AND u.tenant_id = v_tenant ORDER BY u.used_at DESC LIMIT 200) AS x), '[]'::jsonb);
END;
$$;

-- Like plans, codes are the admin's to set.
CREATE FUNCTION public.promo_admin_tenant()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'admin') THEN
    RAISE EXCEPTION 'Only an admin can change promo codes' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_tenant_entitled(v_tenant) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  RETURN v_tenant;
END;
$$;

CREATE FUNCTION public.promo_code_save(
  p_id uuid, p_code text, p_kind text, p_value numeric, p_plan_ids uuid[] DEFAULT '{}', p_starts_on date DEFAULT NULL, p_ends_on date DEFAULT NULL,
  p_max_uses integer DEFAULT NULL, p_new_only boolean DEFAULT false, p_in_app boolean DEFAULT true, p_active boolean DEFAULT true)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.promo_admin_tenant();
  v_code text := public.promo_code_key(p_code);
  v_plans uuid[] := COALESCE(p_plan_ids, '{}');
  v_id uuid;
BEGIN
  IF v_code IS NULL OR v_code !~ '^[A-Z0-9]{3,20}$' THEN
    RAISE EXCEPTION 'A code is 3 to 20 letters and digits' USING ERRCODE = '22023', HINT = 'promo_code';
  END IF;
  IF p_kind IS NULL OR p_kind NOT IN ('percent', 'amount') OR p_value IS NULL OR p_value <= 0
     OR p_value > (CASE WHEN p_kind = 'percent' THEN 100 ELSE 999999 END) THEN
    RAISE EXCEPTION 'The discount is out of range' USING ERRCODE = '22023', HINT = 'promo_value';
  END IF;
  IF p_ends_on < p_starts_on THEN
    RAISE EXCEPTION 'It ends before it starts' USING ERRCODE = '22023', HINT = 'promo_dates';
  END IF;
  IF p_max_uses NOT BETWEEN 1 AND 100000 THEN
    RAISE EXCEPTION 'The number of uses is out of range' USING ERRCODE = '22023', HINT = 'promo_uses';
  END IF;
  IF cardinality(v_plans) > 50 OR EXISTS (SELECT 1 FROM unnest(v_plans) AS x(id)
      WHERE NOT EXISTS (SELECT 1 FROM public.plans AS p WHERE p.id = x.id AND p.tenant_id = v_tenant)) THEN
    RAISE EXCEPTION 'Plan not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.promo_codes AS c WHERE c.tenant_id = v_tenant AND c.code = v_code AND c.id IS DISTINCT FROM p_id) THEN
    RAISE EXCEPTION 'You already have this code' USING ERRCODE = '23505', HINT = 'promo_taken';
  END IF;
  IF p_id IS NULL THEN
    IF (SELECT count(*) FROM public.promo_codes AS c WHERE c.tenant_id = v_tenant) >= 200 THEN
      RAISE EXCEPTION 'Too many codes: delete one first' USING ERRCODE = '54000', HINT = 'promo_too_many';
    END IF;
    INSERT INTO public.promo_codes (tenant_id, code, kind, value, plan_ids, starts_on, ends_on, max_uses, new_only, in_app, active, created_by)
    VALUES (v_tenant, v_code, p_kind, p_value, v_plans, p_starts_on, p_ends_on, p_max_uses,
            COALESCE(p_new_only, false), COALESCE(p_in_app, true), COALESCE(p_active, true), (SELECT auth.uid()))
    RETURNING id INTO v_id;
    RETURN v_id;
  END IF;
  UPDATE public.promo_codes AS c
  SET code = v_code, kind = p_kind, value = p_value, plan_ids = v_plans, starts_on = p_starts_on, ends_on = p_ends_on, max_uses = p_max_uses,
      new_only = COALESCE(p_new_only, false), in_app = COALESCE(p_in_app, true), active = COALESCE(p_active, true), updated_at = now()
  WHERE c.id = p_id AND c.tenant_id = v_tenant
  RETURNING c.id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'Code not found' USING ERRCODE = 'P0002', HINT = 'promo_gone';
  END IF;
  RETURN v_id;
END;
$$;

-- One that somebody used is turned off instead: its uses are the record of what was given.
CREATE FUNCTION public.promo_code_delete(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.promo_admin_tenant();
BEGIN
  IF EXISTS (SELECT 1 FROM public.promo_code_uses AS u WHERE u.promo_code_id = p_id AND u.tenant_id = v_tenant) THEN
    RAISE EXCEPTION 'This code has been used: turn it off instead' USING ERRCODE = '55000', HINT = 'promo_has_uses';
  END IF;
  DELETE FROM public.promo_codes AS c WHERE c.id = p_id AND c.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Code not found' USING ERRCODE = 'P0002', HINT = 'promo_gone';
  END IF;
END;
$$;

-- A cancelled sale gives the code back.
CREATE FUNCTION public.promo_code_give_back()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.promo_code_uses AS u WHERE u.invoice_id = NEW.id;
  RETURN NULL;
END;
$$;
CREATE TRIGGER invoices_promo_give_back
  AFTER UPDATE OF status ON public.invoices
  FOR EACH ROW WHEN (NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled')
  EXECUTE FUNCTION public.promo_code_give_back();

-- A customer asks what a plan costs with a code. The answer is never an error, so that every
-- try counts against the limit (an error would undo the count).
CREATE FUNCTION public.portal_promo_quote(p_tenant_id uuid, p_plan_id uuid, p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_member uuid;
  v_promo public.promo_codes;
  v_plan public.plans;
  v_currency text;
  v_problem text;
  v_final numeric;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  IF NOT public.check_rate_limit('promo_quote:' || v_user::text, 20, 3600) THEN
    RETURN jsonb_build_object('problem', 'promo_slow_down');
  END IF;
  SELECT m.id INTO v_member FROM public.members AS m WHERE m.tenant_id = p_tenant_id AND m.user_id = v_user;
  IF v_member IS NULL AND NOT public.marketplace_is_listed(p_tenant_id) THEN
    RETURN jsonb_build_object('problem', 'promo_unknown');
  END IF;
  SELECT * INTO v_plan FROM public.plans AS p WHERE p.id = p_plan_id AND p.tenant_id = p_tenant_id AND p.status = 'active';
  SELECT * INTO v_promo FROM public.promo_codes AS c WHERE c.tenant_id = p_tenant_id AND c.code = public.promo_code_key(p_code) AND c.in_app;
  v_problem := CASE WHEN v_plan.id IS NULL THEN 'promo_plan_first' ELSE public.promo_code_problem(v_promo, p_plan_id, v_member) END;
  IF v_problem IS NOT NULL THEN
    RETURN jsonb_build_object('problem', v_problem);
  END IF;
  v_currency := COALESCE((SELECT g.currency FROM public.gym_settings AS g WHERE g.tenant_id = p_tenant_id), 'AED');
  v_final := public.promo_code_price(v_promo, v_plan.price, public.currency_decimals(v_currency));
  RETURN jsonb_build_object('code', v_promo.code, 'price', v_plan.price, 'final', v_final, 'off', v_plan.price - v_final, 'currency', v_currency);
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Selling a plan with a code
-- ---------------------------------------------------------------------------
DROP FUNCTION public.assign_member_plan(uuid, uuid, boolean, date, numeric, boolean, text);
CREATE FUNCTION public.assign_member_plan(p_member_id uuid, p_plan_id uuid, p_renew boolean DEFAULT false, p_start date DEFAULT NULL::date, p_price numeric DEFAULT NULL::numeric, p_invoice boolean DEFAULT true, p_payment_method text DEFAULT 'cash'::text, p_promo_code text DEFAULT NULL::text)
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
  v_promo public.promo_codes;
  v_problem text;
  v_off numeric := 0;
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

  -- The code's row is locked, so two people selling at once can't both take its last use.
  IF public.promo_code_key(p_promo_code) IS NOT NULL THEN
    SELECT * INTO v_promo FROM public.promo_codes AS c
    WHERE c.tenant_id = v_tenant AND c.code = public.promo_code_key(p_promo_code) FOR UPDATE;
    v_problem := public.promo_code_problem(v_promo, v_plan.id, v_member.id);
    IF v_problem IS NOT NULL THEN
      RAISE EXCEPTION 'This code cannot be used here' USING ERRCODE = '22023', HINT = v_problem;
    END IF;
    v_off := v_price - public.promo_code_price(v_promo, v_price, v_decimals);
    v_price := v_price - v_off;
  END IF;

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
        'description', v_plan.name || ' (' || v_start || ' to ' || v_end || ')' || CASE WHEN v_promo.id IS NOT NULL THEN ', code ' || v_promo.code ELSE '' END,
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
      ) || CASE WHEN v_promo.id IS NOT NULL
                THEN jsonb_build_object('promo_code', v_promo.code, 'promo_off', v_off) ELSE '{}'::jsonb END
    )
    RETURNING id INTO v_invoice_id;
  END IF;

  IF v_promo.id IS NOT NULL THEN
    INSERT INTO public.promo_code_uses (tenant_id, promo_code_id, member_id, invoice_id, plan_id, amount_off, used_by)
    VALUES (v_tenant, v_promo.id, v_member.id, v_invoice_id, v_plan.id, v_off, (SELECT auth.uid()));
  END IF;

  RETURN jsonb_build_object(
    'promo_code', v_promo.code,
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
-- 4. A customer's request carries the code they typed
-- ---------------------------------------------------------------------------
DROP FUNCTION public.marketplace_request_join(uuid, text, text, text, uuid, text);
CREATE FUNCTION public.marketplace_request_join(p_tenant_id uuid, p_first_name text, p_last_name text DEFAULT ''::text, p_phone text DEFAULT NULL::text, p_plan_id uuid DEFAULT NULL::uuid, p_message text DEFAULT NULL::text, p_promo_code text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_email text;
  v_id uuid;
  v_first text := btrim(COALESCE(p_first_name, ''));
  v_last text := btrim(COALESCE(p_last_name, ''));
  v_phone text := NULLIF(btrim(COALESCE(p_phone, '')), '');
  v_message text := NULLIF(btrim(COALESCE(p_message, '')), '');
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in to send a request' USING ERRCODE = '42501';
  END IF;
  IF NOT public.marketplace_is_listed(p_tenant_id) THEN
    RAISE EXCEPTION 'This listing is not available' USING ERRCODE = 'P0002';
  END IF;
  IF NOT (SELECT p.accepting_clients FROM public.marketplace_profiles AS p WHERE p.tenant_id = p_tenant_id) THEN
    RAISE EXCEPTION 'Not accepting new clients right now' USING ERRCODE = '55000';
  END IF;
  IF length(v_first) = 0 OR length(v_first) > 80 OR length(v_last) > 80 THEN
    RAISE EXCEPTION 'Please enter your name' USING ERRCODE = '22023';
  END IF;
  IF v_phone IS NOT NULL AND length(v_phone) > 40 THEN
    RAISE EXCEPTION 'Phone number is too long' USING ERRCODE = '22023';
  END IF;
  IF v_message IS NOT NULL AND length(v_message) > 1000 THEN
    RAISE EXCEPTION 'Message is too long' USING ERRCODE = '22023';
  END IF;
  IF p_plan_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.plans AS pl WHERE pl.id = p_plan_id AND pl.tenant_id = p_tenant_id AND pl.status = 'active'
  ) THEN
    RAISE EXCEPTION 'Plan not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.members AS m WHERE m.tenant_id = p_tenant_id AND m.user_id = v_user) THEN
    RAISE EXCEPTION 'You are already a member here' USING ERRCODE = '23505';
  END IF;
  IF EXISTS (SELECT 1 FROM public.join_requests AS j
             WHERE j.tenant_id = p_tenant_id AND j.user_id = v_user AND j.status = 'pending') THEN
    RAISE EXCEPTION 'You already have a request waiting here' USING ERRCODE = '23505';
  END IF;
  IF NOT public.check_rate_limit('join_request:' || v_user::text, 10, 86400) THEN
    RAISE EXCEPTION 'Too many requests today, try again tomorrow' USING ERRCODE = '54000';
  END IF;

  SELECT u.email INTO v_email FROM auth.users AS u WHERE u.id = v_user;
  IF v_email IS NULL OR length(btrim(v_email)) = 0 THEN
    RAISE EXCEPTION 'Your account has no email address' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.join_requests (tenant_id, user_id, first_name, last_name, email, phone, plan_id, message, promo_code)
  VALUES (p_tenant_id, v_user, v_first, v_last, lower(v_email), v_phone, p_plan_id, v_message, left(public.promo_code_key(p_promo_code), 20))
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

DROP FUNCTION public.portal_request_change(uuid, text, text, uuid);
CREATE FUNCTION public.portal_request_change(p_member_id uuid, p_kind text, p_note text DEFAULT NULL::text, p_plan_id uuid DEFAULT NULL::uuid, p_promo_code text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_member public.members := public.portal_my_member(p_member_id);
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_id uuid;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('renew', 'freeze', 'cancel') THEN
    RAISE EXCEPTION 'Unknown request type' USING ERRCODE = '22023';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) > 1000 THEN
    RAISE EXCEPTION 'Note is too long' USING ERRCODE = '22023';
  END IF;
  IF p_plan_id IS NOT NULL AND (p_kind <> 'renew' OR NOT EXISTS (
    SELECT 1 FROM public.plans AS pl WHERE pl.id = p_plan_id AND pl.tenant_id = v_member.tenant_id AND pl.status = 'active'
  )) THEN
    RAISE EXCEPTION 'Plan not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.membership_requests AS r
             WHERE r.member_id = v_member.id AND r.kind = p_kind AND r.status = 'pending') THEN
    RAISE EXCEPTION 'You already have this request waiting' USING ERRCODE = '23505';
  END IF;
  IF NOT public.check_rate_limit('portal_request:' || (SELECT auth.uid())::text, 20, 86400) THEN
    RAISE EXCEPTION 'Too many requests today, try again tomorrow' USING ERRCODE = '54000';
  END IF;

  INSERT INTO public.membership_requests (tenant_id, member_id, user_id, kind, plan_id, note, promo_code)
  VALUES (v_member.tenant_id, v_member.id, (SELECT auth.uid()), p_kind, p_plan_id, v_note,
          CASE WHEN p_kind = 'renew' THEN left(public.promo_code_key(p_promo_code), 20) END)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;

-- The plan somebody is on, or null: membership_type can't be empty, and these three words
-- only say that they are on none.
CREATE OR REPLACE FUNCTION public.member_plan_name(p_member public.members)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN p_member.plan_id IS NULL AND lower(btrim(p_member.membership_type)) IN ('standard', 'personal_training', 'new')
              THEN NULL ELSE p_member.membership_type END;
$$;
REVOKE ALL ON FUNCTION public.member_plan_name(public.members) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. A customer's own copy of their data
-- ---------------------------------------------------------------------------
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
        'plan', public.member_plan_name(m), 'membership_status', m.membership_status,
        'join_date', m.join_date, 'expiry_date', m.expiry_date,
        'cancelled_from', m.cancel_at, 'frozen_from', m.freeze_from, 'frozen_until', m.freeze_until,
        -- What happened to the membership; staff notes stay with the business, as elsewhere.
        'history', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('event', h.event, 'on', h.effective_on, 'until', h.until_on, 'days', h.days,
                                              'reason', h.reason, 'recorded_at', h.created_at) ORDER BY h.created_at)
          FROM public.member_status_history AS h WHERE h.member_id = m.id), '[]'::jsonb),
        'reminders_on', m.reminders_ok,
        'messages', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('title', d.title, 'message', d.body, 'sent_at', d.sent_at,
                                              'sent_by', CASE d.channel WHEN 'staff' THEN 'whatsapp' ELSE d.channel END) ORDER BY d.sent_at)
          FROM public.automation_deliveries AS d WHERE d.member_id = m.id AND d.status IN ('sent', 'done')), '[]'::jsonb),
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
        'enquiry', (SELECT jsonb_build_object('first_name', l.first_name, 'last_name', l.last_name, 'phone', l.phone, 'email', l.email,
                                              'heard_from', l.source, 'asked_at', l.created_at)
                    FROM public.leads AS l WHERE l.member_id = m.id ORDER BY l.created_at LIMIT 1),
        'promo_codes', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('code', c.code, 'amount_off', u.amount_off, 'used_at', u.used_at) ORDER BY u.used_at)
          FROM public.promo_code_uses AS u JOIN public.promo_codes AS c ON c.id = u.promo_code_id WHERE u.member_id = m.id), '[]'::jsonb),
        'requests', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('kind', r.kind, 'note', r.note, 'promo_code', r.promo_code, 'status', r.status,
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
        'message', j.message, 'promo_code', j.promo_code, 'status', j.status, 'response', j.response_note,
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
-- 6. Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.lead_staff_tenant(boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.phone_key(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_list(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.leads_waiting() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_save(uuid, text, text, text, text, text, uuid, text, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_move(uuid, text, text, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_convert(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_delete(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lead_summary(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promo_code_key(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promo_code_problem(public.promo_codes, uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promo_code_price(public.promo_codes, numeric, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promo_code_quote(text, uuid, uuid, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promo_code_waiting(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promo_code_list() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promo_code_people(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promo_admin_tenant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promo_code_save(uuid, text, text, numeric, uuid[], date, date, integer, boolean, boolean, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promo_code_delete(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promo_code_give_back() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_promo_quote(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.assign_member_plan(uuid, uuid, boolean, date, numeric, boolean, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_request_join(uuid, text, text, text, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_request_change(uuid, text, text, uuid, text) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.lead_list(text, text, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.leads_waiting() TO authenticated;
GRANT EXECUTE ON FUNCTION public.lead_save(uuid, text, text, text, text, text, uuid, text, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lead_move(uuid, text, text, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lead_convert(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lead_delete(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lead_summary(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.promo_code_quote(text, uuid, uuid, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.promo_code_waiting(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.promo_code_list() TO authenticated;
GRANT EXECUTE ON FUNCTION public.promo_code_people(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.promo_code_save(uuid, text, text, numeric, uuid[], date, date, integer, boolean, boolean, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.promo_code_delete(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_promo_quote(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.assign_member_plan(uuid, uuid, boolean, date, numeric, boolean, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_request_join(uuid, text, text, text, uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_request_change(uuid, text, text, uuid, text) TO authenticated;

COMMIT;
