-- Automations and follow-ups: the messages a business sends at the same moment for
-- everyone (a membership about to end, an unpaid invoice, a birthday, ...), and the list
-- of the ones a person has to send.
--
--   * automation_rules holds what the business chose, per kind. Nothing is on until an
--     admin turns it on.
--   * automation_due() works out, from the records themselves, who a rule is about today.
--     A message stands only while its member is in that answer: renew, pay or come back, and
--     what was waiting goes away by itself.
--   * automation_deliveries has one row per member, kind and period (the expiry date, the
--     due date, the year, the class...). Its key is what stops anybody being told twice.
--   * A message goes by email when the member-automations Edge Function has said it can
--     send, into the member's MTDRB Go inbox when the business chose that, and otherwise
--     onto the staff's Follow-ups list, to be sent by WhatsApp.
--   * members.reminders_ok is the member's own say. Off means none of this reaches them,
--     and when they turned it off themselves staff cannot turn it back on.
--
-- The tables are closed: everything goes through the functions here.
-- See DEPLOYMENT.md, "Automations and follow-ups".

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. The member's say
-- ---------------------------------------------------------------------------
ALTER TABLE public.members
  ADD COLUMN reminders_ok boolean NOT NULL DEFAULT true,
  ADD COLUMN reminders_off_by text CHECK (reminders_off_by IN ('member', 'staff'));

COMMENT ON COLUMN public.members.reminders_ok IS 'False: automations and follow-ups skip this member.';
COMMENT ON COLUMN public.members.reminders_off_by IS 'Who turned reminders off. Set by the database; staff cannot undo ''member''.';

CREATE FUNCTION public.members_reminders_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.reminders_ok AND NOT OLD.reminders_ok AND OLD.reminders_off_by = 'member' THEN
      RAISE EXCEPTION 'This member turned reminders off themselves' USING ERRCODE = '42501', HINT = 'member_opted_out';
    END IF;
    NEW.reminders_off_by := CASE WHEN NEW.reminders_ok THEN NULL ELSE COALESCE(OLD.reminders_off_by, 'staff') END;
    RETURN NEW;
  END IF;
  NEW.reminders_off_by := CASE WHEN NEW.reminders_ok THEN NULL ELSE 'staff' END;
  RETURN NEW;
END;
$$;

CREATE TRIGGER members_reminders_guard
  BEFORE INSERT OR UPDATE OF reminders_ok, reminders_off_by ON public.members
  FOR EACH ROW EXECUTE FUNCTION public.members_reminders_guard();

-- ---------------------------------------------------------------------------
-- 2. What is kept
-- ---------------------------------------------------------------------------
CREATE TABLE public.automation_rules (
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('renewal', 'expired', 'overdue_invoice', 'birthday', 'inactive', 'welcome', 'class_reminder')),
  enabled boolean NOT NULL DEFAULT false,
  offset_days integer NOT NULL CHECK (offset_days BETWEEN 0 AND 90),
  via text[] NOT NULL CHECK (cardinality(via) > 0 AND via <@ ARRAY['email', 'app', 'staff']),
  -- NULL: MTDRB's own words, so a correction to them reaches everyone who kept them.
  template_en text CHECK (length(template_en) <= 600),
  template_ar text CHECK (length(template_ar) <= 600),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind)
);
ALTER TABLE public.automation_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.automation_rules FROM PUBLIC, anon, authenticated;

CREATE TABLE public.automation_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members (id) ON DELETE CASCADE,
  kind text NOT NULL,
  period_key text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email', 'app', 'staff')),
  -- queued, sending   an email on its way
  -- todo              waiting on the Follow-ups list
  -- sent              emailed, or put in the app's inbox
  -- done, skipped     what staff did with a follow-up
  -- expired           no longer true before it went out
  -- failed            nobody could be reached the way the rule says
  status text NOT NULL CHECK (status IN ('queued', 'sending', 'todo', 'sent', 'done', 'skipped', 'expired', 'failed')),
  -- Also readable in the member's MTDRB Go inbox.
  in_app boolean NOT NULL DEFAULT false,
  language text NOT NULL CHECK (language IN ('en', 'ar')),
  title text NOT NULL,
  body text NOT NULL,
  -- The day the message is about (the expiry, the due date, the class).
  about_on date,
  attempts integer NOT NULL DEFAULT 0,
  claimed_at timestamptz,
  error text,
  read_at timestamptz,
  handled_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  -- When it was sent, or a follow-up was dealt with.
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, kind, member_id, period_key)
);
CREATE INDEX automation_deliveries_member_idx ON public.automation_deliveries (member_id, created_at DESC);
CREATE INDEX automation_deliveries_tenant_idx ON public.automation_deliveries (tenant_id, status, created_at DESC);
CREATE INDEX automation_deliveries_outgoing_idx ON public.automation_deliveries (created_at) WHERE status IN ('queued', 'sending');
CREATE INDEX automation_deliveries_handled_by_idx ON public.automation_deliveries (handled_by);
ALTER TABLE public.automation_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.automation_deliveries FROM PUBLIC, anon, authenticated;

-- One row: whether the Edge Function can send email, as it last said, and when the due
-- lists were last worked out.
CREATE TABLE public.automation_status (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  email_ready boolean NOT NULL DEFAULT false,
  seen_at timestamptz,
  built_at timestamptz
);
INSERT INTO public.automation_status DEFAULT VALUES;
ALTER TABLE public.automation_status ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.automation_status FROM PUBLIC, anon, authenticated;

-- Email counts as available only while the function that sends it keeps calling.
CREATE FUNCTION public.automation_email_ready()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((SELECT s.email_ready AND s.seen_at > now() - interval '3 hours' FROM public.automation_status AS s), false);
$$;

-- ---------------------------------------------------------------------------
-- 3. The kinds, their limits and their words
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.automation_kinds()
RETURNS TABLE (
  kind text, place integer, min_days integer, max_days integer, default_days integer, default_via text[], fields text[],
  title_en text, title_ar text, body_en text, body_ar text
)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  VALUES
    ('renewal', 1, 1, 60, 7, ARRAY['email', 'staff'], ARRAY['first_name', 'gym', 'days', 'date'],
     'Your membership ends soon', 'عضويتك على وشك الانتهاء',
     'Hi {first_name}, this is {gym}. Your membership ends on {date}. Would you like to renew it?',
     'مرحبًا {first_name}، معك {gym}. تنتهي عضويتك في {date}. هل ترغب في التجديد؟'),
    ('expired', 2, 1, 60, 3, ARRAY['email', 'staff'], ARRAY['first_name', 'gym', 'days', 'date'],
     'Your membership has ended', 'انتهت عضويتك',
     'Hi {first_name}, this is {gym}. Your membership ended on {date}. Would you like to come back?',
     'مرحبًا {first_name}، معك {gym}. انتهت عضويتك في {date}. هل ترغب في العودة إلينا؟'),
    ('overdue_invoice', 3, 1, 60, 3, ARRAY['email', 'staff'], ARRAY['first_name', 'gym', 'days', 'amount', 'date'],
     'A payment is due', 'لديك دفعة مستحقة',
     'Hi {first_name}, this is {gym}. A payment of {amount} has been due since {date}. If you have already paid, please ignore this message.',
     'مرحبًا {first_name}، معك {gym}. لديك دفعة بقيمة {amount} مستحقة منذ {date}. إذا كنت قد دفعت فتجاهل هذه الرسالة.'),
    ('birthday', 4, 0, 14, 0, ARRAY['email', 'staff'], ARRAY['first_name', 'gym'],
     'Happy birthday', 'عيد ميلاد سعيد',
     'Happy birthday, {first_name}! Best wishes from everyone at {gym}.',
     'عيد ميلاد سعيد يا {first_name}! أطيب التمنيات من {gym}.'),
    ('inactive', 5, 7, 90, 14, ARRAY['email', 'staff'], ARRAY['first_name', 'gym', 'days'],
     'It has been a while', 'اشتقنا إليك',
     'Hi {first_name}, this is {gym}. We haven''t seen you for {days}. Is there anything we can do to help you get back to training?',
     'مرحبًا {first_name}، معك {gym}. لم نرك منذ {days}. هل يمكننا مساعدتك على العودة إلى التدريب؟'),
    ('welcome', 6, 0, 30, 0, ARRAY['email', 'staff'], ARRAY['first_name', 'gym'],
     'Welcome', 'أهلًا بك',
     'Welcome to {gym}, {first_name}! We''re glad you joined. Ask us anything, any time.',
     'أهلًا بك في {gym} يا {first_name}! سعداء بانضمامك إلينا. اسألنا عن أي شيء في أي وقت.'),
    -- Not on the staff's list unless they ask: it would be one item for every booking.
    ('class_reminder', 7, 1, 3, 1, ARRAY['email'], ARRAY['first_name', 'gym', 'class', 'date', 'time'],
     'Your class is coming up', 'حصتك القادمة',
     'Hi {first_name}, this is {gym}. A reminder that you are booked on {class}, {date} at {time}. If you can''t come, please cancel so someone else can have the place.',
     'مرحبًا {first_name}، معك {gym}. نذكّرك بحجزك في {class} يوم {date} الساعة {time}. إن لم تتمكن من الحضور فألغِ الحجز ليستفيد غيرك من المكان.');
$$;

-- A personal trainer sells packages and runs sessions.
CREATE FUNCTION public.automation_words(p_text text, p_trainer boolean)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN p_trainer
    THEN replace(replace(replace(replace(p_text, 'Your membership', 'Your package'), 'Your class', 'Your session'), 'عضويتك', 'باقتك'), 'حصتك', 'جلستك')
    ELSE p_text END;
$$;

CREATE FUNCTION public.automation_days_text(p_days integer, p_language text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE WHEN p_language = 'ar' THEN
      CASE WHEN p_days = 1 THEN 'يوم واحد' WHEN p_days = 2 THEN 'يومين'
           WHEN p_days % 100 BETWEEN 3 AND 10 THEN p_days || ' أيام'
           WHEN p_days % 100 BETWEEN 11 AND 99 THEN p_days || ' يومًا'
           ELSE p_days || ' يوم' END
    WHEN p_days = 1 THEN '1 day' ELSE p_days || ' days' END;
$$;

CREATE FUNCTION public.automation_date_text(p_day date, p_language text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT extract(day FROM p_day)::integer || ' ' || (CASE WHEN p_language = 'ar'
    THEN ARRAY['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']
    ELSE ARRAY['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
    END)[extract(month FROM p_day)::integer] || ' ' || extract(year FROM p_day)::integer;
$$;

CREATE FUNCTION public.automation_fill(p_template text, p_values jsonb)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_text text := p_template;
  v_key text;
  v_value text;
BEGIN
  FOR v_key, v_value IN SELECT e.key, e.value FROM jsonb_each_text(p_values) AS e LOOP
    v_text := replace(v_text, '{' || v_key || '}', COALESCE(v_value, ''));
  END LOOP;
  RETURN v_text;
END;
$$;

-- This year's birthday, or NULL for a date nobody has. 29 February is kept on the 28th in
-- the years without one.
CREATE FUNCTION public.automation_birthday(p_born text, p_year integer)
RETURNS date
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v_born date;
BEGIN
  IF p_born IS NULL OR p_born !~ '^\d{4}-\d{2}-\d{2}' THEN
    RETURN NULL;
  END IF;
  v_born := make_date(substr(p_born, 1, 4)::integer, substr(p_born, 6, 2)::integer, substr(p_born, 9, 2)::integer);
  RETURN (v_born + make_interval(years => p_year - extract(year FROM v_born)::integer))::date;
EXCEPTION WHEN datetime_field_overflow THEN
  RETURN NULL;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Who a rule is about today
-- ---------------------------------------------------------------------------
-- Each kind has an end as well as a start, so turning a rule on never writes to everybody
-- who ever left, and a follow-up nobody sent in time drops off the list.
CREATE FUNCTION public.automation_due(p_tenant uuid, p_kind text, p_days integer)
RETURNS TABLE (member_id uuid, period_key text, days integer, about_on date, amount numeric, currency text, class_name text, class_at time)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_zone text := public.fitness_time_zone(
    (SELECT gs.metadata #>> '{general,timezone}' FROM public.gym_settings AS gs WHERE gs.tenant_id = p_tenant));
  v_today date := (now() AT TIME ZONE v_zone)::date;
BEGIN
  CASE p_kind
  WHEN 'renewal' THEN
    RETURN QUERY
      SELECT m.id, m.expiry_date::text, m.expiry_date - v_today, m.expiry_date, NULL::numeric, NULL::text, NULL::text, NULL::time
      FROM public.members AS m
      WHERE m.tenant_id = p_tenant AND m.reminders_ok
        AND m.status = 'active' AND COALESCE(m.membership_status, 'active') IN ('active', 'trial')
        AND m.cancel_at IS NULL AND m.expiry_date BETWEEN v_today AND v_today + p_days;

  WHEN 'expired' THEN
    -- One that was cancelled is 'inactive': those people said goodbye already.
    RETURN QUERY
      SELECT m.id, m.expiry_date::text, v_today - m.expiry_date, m.expiry_date, NULL::numeric, NULL::text, NULL::text, NULL::time
      FROM public.members AS m
      WHERE m.tenant_id = p_tenant AND m.reminders_ok
        AND m.status = 'active' AND COALESCE(m.membership_status, 'active') IN ('active', 'trial', 'expired')
        AND m.cancel_at IS NULL AND m.expiry_date BETWEEN v_today - p_days - 7 AND v_today - p_days;

  WHEN 'overdue_invoice' THEN
    -- One message for everything they owe, not one per invoice; another only when a newer
    -- invoice falls due.
    RETURN QUERY
      WITH owed AS (
        SELECT i.member_id AS who, i.due_date, i.currency AS cur, COALESCE(i.total, i.amount) - COALESCE(i.paid_amount, 0) AS rest
        FROM public.invoices AS i
        WHERE i.tenant_id = p_tenant AND i.status IN ('pending', 'overdue') AND i.due_date < v_today
          AND COALESCE(i.total, i.amount) > COALESCE(i.paid_amount, 0)
      ), newest AS (
        SELECT DISTINCT ON (o.who) o.who, o.due_date, o.cur FROM owed AS o
        WHERE o.due_date BETWEEN v_today - p_days - 14 AND v_today - p_days
        ORDER BY o.who, o.due_date DESC, o.cur
      )
      SELECT n.who, n.due_date::text, v_today - n.due_date, n.due_date,
             (SELECT sum(o.rest) FROM owed AS o WHERE o.who = n.who AND o.cur = n.cur), n.cur, NULL::text, NULL::time
      FROM newest AS n JOIN public.members AS m ON m.id = n.who
      WHERE m.tenant_id = p_tenant AND m.reminders_ok
        AND NOT EXISTS (SELECT 1 FROM public.automation_deliveries AS d
                        WHERE d.member_id = n.who AND d.tenant_id = p_tenant AND d.kind = 'overdue_invoice'
                          AND d.period_key > n.due_date::text);

  WHEN 'birthday' THEN
    -- The date staff keep on the member, never the one in the customer's own profile.
    RETURN QUERY
      SELECT m.id, extract(year FROM b.day)::integer::text, b.day - v_today, b.day, NULL::numeric, NULL::text, NULL::text, NULL::time
      FROM public.members AS m
      CROSS JOIN LATERAL (
        SELECT public.automation_birthday(m.metadata ->> 'date_of_birth', extract(year FROM v_today)::integer + y.n) AS day
        FROM (VALUES (0), (1)) AS y(n)
      ) AS b
      WHERE m.tenant_id = p_tenant AND m.reminders_ok
        AND m.status = 'active' AND COALESCE(m.membership_status, 'active') IN ('active', 'trial')
        AND (m.expiry_date IS NULL OR m.expiry_date >= v_today)
        AND b.day BETWEEN v_today AND v_today + p_days;

  WHEN 'inactive' THEN
    -- Once per absence. Not to someone just back from a freeze, or with a class booked.
    RETURN QUERY
      SELECT f.member_id, COALESCE(f.last_visit_on::text, 'none'), f.quiet_days, f.last_visit_on, NULL::numeric, NULL::text, NULL::text, NULL::time
      FROM public.member_activity_facts(p_tenant, NULL, false) AS f JOIN public.members AS m ON m.id = f.member_id
      WHERE m.reminders_ok AND f.is_current AND f.next_class_at IS NULL AND f.quiet_days BETWEEN p_days AND p_days + 14
        AND NOT EXISTS (SELECT 1 FROM public.member_status_history AS h
                        WHERE h.member_id = m.id AND h.event = 'unfrozen' AND h.effective_on > v_today - p_days);

  WHEN 'welcome' THEN
    -- Not to people imported from another system: they did not just join.
    RETURN QUERY
      SELECT m.id, 'once'::text, v_today - m.join_date, m.join_date, NULL::numeric, NULL::text, NULL::text, NULL::time
      FROM public.members AS m
      WHERE m.tenant_id = p_tenant AND m.reminders_ok
        AND m.status = 'active' AND COALESCE(m.membership_status, 'active') IN ('active', 'trial')
        AND m.join_date BETWEEN v_today - p_days - 7 AND v_today - p_days
        AND NOT COALESCE(m.metadata ->> 'imported' = 'true', false);

  WHEN 'class_reminder' THEN
    -- Someone who booked on the day the reminder would go out has just seen the time.
    RETURN QUERY
      SELECT b.member_id, c.id || ' ' || s.at::date, s.at::date - v_today, s.at::date, NULL::numeric, NULL::text, c.name, s.at::time
      FROM public.classes AS c
      CROSS JOIN LATERAL (SELECT c.start_time AT TIME ZONE v_zone AS at) AS s
      JOIN public.class_bookings AS b ON b.class_id = c.id AND b.tenant_id = p_tenant AND b.status = 'booked'
      JOIN public.members AS m ON m.id = b.member_id
      WHERE c.tenant_id = p_tenant AND c.status = 'scheduled' AND c.start_time > now()
        AND s.at::date <= v_today + p_days AND m.reminders_ok
        AND (GREATEST(b.created_at, (b.metadata ->> 'promoted_at')::timestamptz) AT TIME ZONE v_zone)::date < s.at::date - p_days;
  ELSE
    RAISE EXCEPTION 'Unknown automation' USING ERRCODE = '22023';
  END CASE;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Turning that into messages
-- ---------------------------------------------------------------------------
-- The platform owner can pause every business's reminders at once (Controls, in the console).
ALTER TABLE public.platform_switches DROP CONSTRAINT platform_switches_key_check;
ALTER TABLE public.platform_switches ADD CONSTRAINT platform_switches_key_check
  CHECK (key IN ('gym_signups', 'trainer_signups', 'marketplace', 'communities', 'ai_connector', 'reminders'));
INSERT INTO public.platform_switches (key) VALUES ('reminders') ON CONFLICT (key) DO NOTHING;

CREATE FUNCTION public.automation_allowed(p_tenant uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.feature_is_on('reminders') AND public.is_tenant_entitled(p_tenant)
     AND NOT EXISTS (SELECT 1 FROM public.platform_suspensions AS s WHERE s.tenant_id = p_tenant);
$$;

-- The name the business goes by, as its own dashboard shows it.
CREATE FUNCTION public.automation_business(p_tenant uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(NULLIF(btrim((SELECT gs.metadata #>> '{general,gym_name}' FROM public.gym_settings AS gs WHERE gs.tenant_id = p_tenant)), ''),
                  (SELECT t.name FROM public.tenants AS t WHERE t.id = p_tenant));
$$;

-- Nobody is written to at night: 09:00 to 20:00 where the business is.
CREATE FUNCTION public.automation_awake(p_tenant uuid, p_at timestamptz DEFAULT now())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT extract(hour FROM p_at AT TIME ZONE public.fitness_time_zone(
    (SELECT gs.metadata #>> '{general,timezone}' FROM public.gym_settings AS gs WHERE gs.tenant_id = p_tenant))) BETWEEN 9 AND 19;
$$;

-- The dashboard's activity feed is read by every colleague, so it says that a reminder went
-- out, not what about. Class reminders are too many for it.
CREATE FUNCTION public.automation_note_activity(p_delivery public.automation_deliveries)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.activities (tenant_id, type, title, description, status, metadata)
  SELECT p_delivery.tenant_id, 'member', 'Reminder Sent', format('A reminder was sent to %s %s', m.first_name, m.last_name),
         'success', jsonb_build_object('member_id', m.id)
  FROM public.members AS m WHERE m.id = p_delivery.member_id AND p_delivery.kind <> 'class_reminder';
$$;

-- An email that cannot go: the other ways the rule names, in turn.
CREATE FUNCTION public.automation_fall_back(p_delivery public.automation_deliveries, p_error text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_staff boolean := COALESCE((SELECT 'staff' = ANY (r.via) FROM public.automation_rules AS r
                               WHERE r.tenant_id = p_delivery.tenant_id AND r.kind = p_delivery.kind), false);
BEGIN
  UPDATE public.automation_deliveries AS d
  SET channel = CASE WHEN d.in_app THEN 'app' WHEN v_staff THEN 'staff' ELSE d.channel END,
      status = CASE WHEN d.in_app THEN 'sent' WHEN v_staff THEN 'todo' ELSE 'failed' END,
      sent_at = CASE WHEN d.in_app THEN now() END,
      error = left(p_error, 300)
  WHERE d.id = p_delivery.id;
END;
$$;

-- Brings one business's messages in line with its records: adds what has fallen due,
-- refreshes what is still waiting, and drops what is no longer true.
CREATE FUNCTION public.automation_build(p_tenant uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_email boolean := public.automation_email_ready();
  v_trainer boolean;
  v_name text := public.automation_business(p_tenant);
  v_settings jsonb;
  v_rule record;
  v_due jsonb;
  v_new public.automation_deliveries;
  v_old public.automation_deliveries;
  v_added integer := 0;
BEGIN
  IF NOT public.automation_allowed(p_tenant) THEN
    RETURN 0;
  END IF;
  -- The job and two people opening Follow-ups at once: one of them does it.
  IF NOT pg_try_advisory_xact_lock(hashtextextended('automation:' || p_tenant, 0)) THEN
    RETURN 0;
  END IF;
  SELECT t.kind = 'trainer' INTO v_trainer FROM public.tenants AS t WHERE t.id = p_tenant;
  SELECT gs.metadata INTO v_settings FROM public.gym_settings AS gs WHERE gs.tenant_id = p_tenant;

  FOR v_rule IN
    SELECT r.offset_days, r.via, r.template_en, r.template_ar, k.*
    FROM public.automation_rules AS r JOIN public.automation_kinds() AS k ON k.kind = r.kind
    WHERE r.tenant_id = p_tenant AND r.enabled ORDER BY k.place
  LOOP
    -- What each message would say, once, for both adding and refreshing.
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'member', w.member_id, 'period', w.period_key, 'about', w.about_on, 'lang', w.lang, 'app', w.in_app, 'channel', w.channel,
      'title', public.automation_words(CASE WHEN w.lang = 'ar' THEN v_rule.title_ar ELSE v_rule.title_en END, v_trainer),
      'body', public.automation_fill(
        CASE WHEN w.lang = 'ar' THEN COALESCE(v_rule.template_ar, public.automation_words(v_rule.body_ar, v_trainer))
             ELSE COALESCE(v_rule.template_en, public.automation_words(v_rule.body_en, v_trainer)) END,
        jsonb_build_object(
          'first_name', btrim(w.first_name), 'gym', v_name,
          'days', public.automation_days_text(w.days, w.lang), 'date', public.automation_date_text(w.about_on, w.lang),
          'amount', to_char(w.amount, CASE public.currency_decimals(w.currency) WHEN 3 THEN 'FM9999999990.000' WHEN 0 THEN 'FM9999999990' ELSE 'FM9999999990.00' END) || ' ' || w.currency,
          'class', w.class_name, 'time', to_char(w.class_at, 'HH24:MI')))
    )), '[]'::jsonb) INTO v_due
    FROM (
      SELECT d.*, m.first_name,
             CASE WHEN m.metadata ->> 'language' = 'Arabic' THEN 'ar' WHEN m.metadata ->> 'language' = 'English' THEN 'en'
                  WHEN v_settings #>> '{general,language}' = 'ar' THEN 'ar' ELSE 'en' END AS lang,
             'app' = ANY (v_rule.via) AND m.user_id IS NOT NULL AS in_app,
             CASE WHEN 'email' = ANY (v_rule.via) AND v_email AND m.email ~ '^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$' THEN 'email'
                  WHEN 'app' = ANY (v_rule.via) AND m.user_id IS NOT NULL THEN 'app'
                  WHEN 'staff' = ANY (v_rule.via) THEN 'staff' END AS channel
      FROM public.automation_due(p_tenant, v_rule.kind, v_rule.offset_days) AS d JOIN public.members AS m ON m.id = d.member_id
    ) AS w;

    FOR v_new IN
      INSERT INTO public.automation_deliveries (tenant_id, member_id, kind, period_key, channel, status, in_app, language, title, body, about_on, sent_at)
      SELECT p_tenant, (x ->> 'member')::uuid, v_rule.kind, x ->> 'period', x ->> 'channel',
             CASE x ->> 'channel' WHEN 'email' THEN 'queued' WHEN 'app' THEN 'sent' ELSE 'todo' END,
             (x ->> 'app')::boolean, x ->> 'lang', x ->> 'title', x ->> 'body', (x ->> 'about')::date,
             CASE WHEN x ->> 'channel' = 'app' THEN now() END
      FROM jsonb_array_elements(v_due) AS x
      WHERE x ->> 'channel' IS NOT NULL
      ON CONFLICT DO NOTHING
      RETURNING *
    LOOP
      v_added := v_added + 1;
      IF v_new.status = 'sent' THEN
        PERFORM public.automation_note_activity(v_new);
      END IF;
    END LOOP;

    -- An email that was already tried keeps its words: a retry must be the same message.
    UPDATE public.automation_deliveries AS d
    SET body = x ->> 'body', title = x ->> 'title', language = x ->> 'lang'
    FROM jsonb_array_elements(v_due) AS x
    WHERE d.tenant_id = p_tenant AND d.kind = v_rule.kind AND d.member_id = (x ->> 'member')::uuid AND d.period_key = x ->> 'period'
      AND (d.status = 'todo' OR (d.status = 'queued' AND d.attempts = 0)) AND d.body IS DISTINCT FROM x ->> 'body';
    UPDATE public.automation_deliveries AS d
    SET status = 'expired'
    WHERE d.tenant_id = p_tenant AND d.kind = v_rule.kind AND d.status IN ('todo', 'queued')
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_due) AS x
                      WHERE (x ->> 'member')::uuid = d.member_id AND x ->> 'period' = d.period_key);
  END LOOP;

  -- An email not sent within 20 hours is not going to be: Resend remembers a message it has
  -- already taken for 24, and past that a retry could be a second copy.
  FOR v_old IN
    SELECT * FROM public.automation_deliveries AS d
    WHERE d.tenant_id = p_tenant AND d.status = 'queued' AND d.created_at < now() - interval '20 hours'
  LOOP
    PERFORM public.automation_fall_back(v_old, COALESCE(v_old.error, 'The email could not be sent in time.'));
  END LOOP;
  -- One that was handed over and never reported may have arrived, so nobody sends it again.
  UPDATE public.automation_deliveries AS d
  SET status = 'failed', error = 'It is not known whether the email was sent.'
  WHERE d.tenant_id = p_tenant AND d.status = 'sending' AND d.created_at < now() - interval '20 hours';
  -- Tried under a rule that has since been turned off.
  UPDATE public.automation_deliveries AS d
  SET status = 'expired'
  WHERE d.tenant_id = p_tenant AND d.status IN ('todo', 'queued')
    AND NOT EXISTS (SELECT 1 FROM public.automation_rules AS r WHERE r.tenant_id = p_tenant AND r.kind = d.kind AND r.enabled);
  RETURN v_added;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. The job, and the Edge Function that sends the email
-- ---------------------------------------------------------------------------
-- The address comes from the alert job's setting (20270106090000_alert_job_address.sql):
-- the two functions live side by side, so there is nothing new to configure and a copy of
-- the database never calls production.
CREATE FUNCTION public.automation_call_sender()
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url text;
BEGIN
  IF to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN false;
  END IF;
  SELECT btrim(s.decrypted_secret) INTO v_url FROM vault.decrypted_secrets AS s WHERE s.name = 'platform_alerts_url';
  IF v_url IS NULL OR v_url !~ '^https?://[^[:space:]]+/platform-alerts/?$' THEN
    RETURN false;
  END IF;
  PERFORM net.http_post(
    url := regexp_replace(v_url, '/platform-alerts/?$', '/member-automations'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', COALESCE((SELECT s.decrypted_secret FROM vault.decrypted_secrets AS s
                                 WHERE s.name = 'platform_alerts_cron_secret'), '')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  RETURN true;
END;
$$;

-- Every 15 minutes: the due lists once an hour, and the sender every time.
CREATE FUNCTION public.member_automations_run()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid;
  v_added integer := 0;
BEGIN
  UPDATE public.automation_status AS s SET built_at = now()
  WHERE s.built_at IS NULL OR s.built_at <= now() - interval '55 minutes';
  IF FOUND THEN
    FOR v_tenant IN SELECT DISTINCT r.tenant_id FROM public.automation_rules AS r WHERE r.enabled LOOP
      -- One business's trouble must not stop everyone else's.
      BEGIN
        IF public.automation_awake(v_tenant) THEN
          v_added := v_added + public.automation_build(v_tenant);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        RAISE WARNING 'member_automations_run: business % skipped: %', v_tenant, SQLERRM;
      END;
    END LOOP;
    -- Longer than any period a key stands for, so nothing deleted here can be sent again.
    DELETE FROM public.automation_deliveries AS d WHERE d.created_at < now() - interval '400 days';
  END IF;
  BEGIN
    PERFORM public.automation_call_sender();
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'member_automations_run: the sender was not called: %', SQLERRM;
  END;
  RETURN v_added;
END;
$$;

COMMENT ON FUNCTION public.member_automations_run() IS
  'Works out who automations are about (hourly, 09:00 to 20:00 at each business) and calls the member-automations function. Run every 15 minutes by pg_cron.';

-- The sender says whether it can send, and takes the next emails. Only the service role.
CREATE FUNCTION public.member_automations_claim(p_email_ready boolean, p_limit integer DEFAULT 25)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid;
  v_ids uuid[];
BEGIN
  UPDATE public.automation_status AS s SET email_ready = COALESCE(p_email_ready, false), seen_at = now();
  IF NOT COALESCE(p_email_ready, false) THEN
    RETURN '[]'::jsonb;
  END IF;

  -- Paid, renewed or opted out since the list was made: those go before anything is sent.
  FOR v_tenant IN
    SELECT DISTINCT x.tenant_id FROM (
      SELECT d.tenant_id FROM public.automation_deliveries AS d WHERE d.status = 'queued' ORDER BY d.created_at LIMIT 200) AS x
  LOOP
    BEGIN
      PERFORM public.automation_build(v_tenant);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'member_automations_claim: business % not refreshed: %', v_tenant, SQLERRM;
    END;
  END LOOP;

  SELECT array_agg(y.id) INTO v_ids FROM (
    SELECT d.id FROM public.automation_deliveries AS d JOIN public.members AS m ON m.id = d.member_id
    WHERE (d.status = 'queued' OR (d.status = 'sending' AND d.claimed_at < now() - interval '14 minutes' AND d.attempts < 3))
      AND d.created_at > now() - interval '20 hours' AND m.reminders_ok
      AND public.automation_allowed(d.tenant_id) AND public.automation_awake(d.tenant_id)
      AND EXISTS (SELECT 1 FROM public.automation_rules AS r WHERE r.tenant_id = d.tenant_id AND r.kind = d.kind AND r.enabled)
    ORDER BY d.created_at, d.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
    FOR UPDATE OF d SKIP LOCKED
  ) AS y;

  UPDATE public.automation_deliveries AS d SET status = 'sending', claimed_at = now(), attempts = d.attempts + 1 WHERE d.id = ANY (v_ids);
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', d.id, 'to', m.email, 'language', d.language, 'title', d.title, 'body', d.body, 'business', public.automation_business(d.tenant_id),
      'reply_to', (SELECT b.email FROM public.branches AS b
                   WHERE b.tenant_id = d.tenant_id AND NULLIF(btrim(b.email), '') IS NOT NULL
                   ORDER BY b.id = m.assigned_branch_id DESC NULLS LAST, b.created_at, b.id LIMIT 1)) ORDER BY d.created_at, d.id)
    FROM public.automation_deliveries AS d
    JOIN public.members AS m ON m.id = d.member_id
    WHERE d.id = ANY (v_ids)), '[]'::jsonb);
END;
$$;

-- How one of them went:
--   sent     the provider took it
--   retry    it may work later (a timeout, a server error); after three tries it falls back
--   refused  it never will (a wrong address)
--   later    it was not tried (the provider asked us to slow down)
CREATE FUNCTION public.member_automations_report(p_id uuid, p_outcome text, p_error text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.automation_deliveries;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN ('sent', 'retry', 'refused', 'later') THEN
    RAISE EXCEPTION 'Unknown outcome' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM public.automation_deliveries AS d WHERE d.id = p_id AND d.status = 'sending' FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  IF p_outcome = 'sent' THEN
    UPDATE public.automation_deliveries AS d SET status = 'sent', sent_at = now(), error = NULL WHERE d.id = p_id;
    PERFORM public.automation_note_activity(v_row);
  ELSIF p_outcome = 'later' OR (p_outcome = 'retry' AND v_row.attempts < 3) THEN
    UPDATE public.automation_deliveries AS d
    SET status = 'queued', error = left(p_error, 300), attempts = d.attempts - CASE WHEN p_outcome = 'later' THEN 1 ELSE 0 END
    WHERE d.id = p_id;
  ELSE
    PERFORM public.automation_fall_back(v_row, p_error);
  END IF;
END;
$$;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions AS ae WHERE ae.name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron is not available here: run select public.member_automations_run() from another scheduler';
    RETURN;
  END IF;
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.unschedule(j.jobid) FROM cron.job AS j WHERE j.jobname = 'member-automations';
  PERFORM cron.schedule('member-automations', '4-59/15 * * * *', 'select public.member_automations_run()');
END
$do$;

-- ---------------------------------------------------------------------------
-- 7. Settings > Automations (admins)
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.automation_admin_tenant()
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
    RAISE EXCEPTION 'Only an admin can set up automations' USING ERRCODE = '42501';
  END IF;
  RETURN v_tenant;
END;
$$;

CREATE FUNCTION public.automation_settings()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.automation_admin_tenant();
  v_trainer boolean := COALESCE((SELECT t.kind = 'trainer' FROM public.tenants AS t WHERE t.id = v_tenant), false);
BEGIN
  RETURN jsonb_build_object(
    'email_ready', public.automation_email_ready(),
    'paused', NOT public.feature_is_on('reminders'),
    'opted_out', (SELECT count(*) FROM public.members AS m WHERE m.tenant_id = v_tenant AND NOT m.reminders_ok),
    'rules', (
      SELECT jsonb_agg(jsonb_build_object(
        'kind', k.kind, 'enabled', COALESCE(r.enabled, false), 'offset_days', COALESCE(r.offset_days, k.default_days),
        'min_days', k.min_days, 'max_days', k.max_days, 'via', to_jsonb(COALESCE(r.via, k.default_via)), 'fields', to_jsonb(k.fields),
        'template_en', COALESCE(r.template_en, public.automation_words(k.body_en, v_trainer)),
        'template_ar', COALESCE(r.template_ar, public.automation_words(k.body_ar, v_trainer)),
        'default_en', public.automation_words(k.body_en, v_trainer), 'default_ar', public.automation_words(k.body_ar, v_trainer),
        'sent_30', (SELECT count(*) FROM public.automation_deliveries AS d
                    WHERE d.tenant_id = v_tenant AND d.kind = k.kind AND d.status IN ('sent', 'done') AND d.sent_at > now() - interval '30 days')
      ) ORDER BY k.place)
      FROM public.automation_kinds() AS k
      LEFT JOIN public.automation_rules AS r ON r.tenant_id = v_tenant AND r.kind = k.kind));
END;
$$;

-- How many messages a rule would make right now, so turning it on holds no surprise.
CREATE FUNCTION public.automation_due_count(p_kind text, p_offset_days integer)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.automation_admin_tenant();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.automation_kinds() AS k
                 WHERE k.kind = p_kind AND p_offset_days BETWEEN k.min_days AND k.max_days) THEN
    RAISE EXCEPTION 'The number of days is out of range' USING ERRCODE = '22023', HINT = 'days';
  END IF;
  RETURN (SELECT count(*) FROM public.automation_due(v_tenant, p_kind, p_offset_days) AS d
          WHERE NOT EXISTS (SELECT 1 FROM public.automation_deliveries AS x
                            WHERE x.tenant_id = v_tenant AND x.kind = p_kind AND x.member_id = d.member_id AND x.period_key = d.period_key
                              AND x.status NOT IN ('todo', 'queued')));
END;
$$;

CREATE FUNCTION public.automation_rule_save(
  p_kind text, p_enabled boolean, p_offset_days integer, p_via text[], p_template_en text, p_template_ar text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.automation_admin_tenant();
  v_trainer boolean := COALESCE((SELECT t.kind = 'trainer' FROM public.tenants AS t WHERE t.id = v_tenant), false);
  v_kind record;
  v_en text := NULLIF(btrim(COALESCE(p_template_en, '')), '');
  v_ar text := NULLIF(btrim(COALESCE(p_template_ar, '')), '');
BEGIN
  IF NOT public.is_tenant_entitled(v_tenant) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_kind FROM public.automation_kinds() AS k WHERE k.kind = p_kind;
  IF NOT FOUND OR p_enabled IS NULL THEN
    RAISE EXCEPTION 'Unknown automation' USING ERRCODE = '22023';
  END IF;
  IF p_offset_days IS NULL OR p_offset_days NOT BETWEEN v_kind.min_days AND v_kind.max_days THEN
    RAISE EXCEPTION 'The number of days is out of range' USING ERRCODE = '22023', HINT = 'days';
  END IF;
  IF COALESCE(cardinality(p_via), 0) = 0 OR NOT p_via <@ ARRAY['email', 'app', 'staff'] THEN
    RAISE EXCEPTION 'Choose at least one way to send it' USING ERRCODE = '22023', HINT = 'via';
  END IF;
  IF length(v_en) > 600 OR length(v_ar) > 600 THEN
    RAISE EXCEPTION 'The message is too long' USING ERRCODE = '22023', HINT = 'length';
  END IF;
  -- A field this message has no value for would reach the member as it is typed.
  IF EXISTS (SELECT 1 FROM regexp_matches(COALESCE(v_en, '') || ' ' || COALESCE(v_ar, ''), '\{([^{}]*)\}', 'g') AS f(m)
             WHERE NOT f.m[1] = ANY (v_kind.fields)) THEN
    RAISE EXCEPTION 'The message uses a field that this automation does not have' USING ERRCODE = '22023', HINT = 'fields';
  END IF;

  INSERT INTO public.automation_rules AS r (tenant_id, kind, enabled, offset_days, via, template_en, template_ar)
  VALUES (v_tenant, p_kind, p_enabled, p_offset_days, (SELECT array_agg(DISTINCT v) FROM unnest(p_via) AS v),
          NULLIF(v_en, public.automation_words(v_kind.body_en, v_trainer)), NULLIF(v_ar, public.automation_words(v_kind.body_ar, v_trainer)))
  ON CONFLICT (tenant_id, kind) DO UPDATE
  SET enabled = EXCLUDED.enabled, offset_days = EXCLUDED.offset_days, via = EXCLUDED.via,
      template_en = EXCLUDED.template_en, template_ar = EXCLUDED.template_ar, updated_at = now();

  -- What is still waiting follows the new rule; what may have left stays as it was.
  DELETE FROM public.automation_deliveries AS d
  WHERE d.tenant_id = v_tenant AND d.kind = p_kind AND d.status IN ('todo', 'queued') AND d.attempts = 0;
  PERFORM public.automation_build(v_tenant);
  RETURN public.automation_settings();
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. Follow-ups (staff who manage members)
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.followup_tenant()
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
    RAISE EXCEPTION 'Follow-ups require permission to manage members' USING ERRCODE = '42501';
  END IF;
  RETURN v_tenant;
END;
$$;

-- 'open': what is waiting to be sent, soonest first. 'history': what went out in the last
-- 30 days, however it went. Reminders about invoices only for people who may see invoices.
CREATE FUNCTION public.followups_list(p_view text DEFAULT 'open', p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.followup_tenant();
  v_money boolean := public.member_activity_sees_money(v_tenant);
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 200), 1), 500);
BEGIN
  IF p_view IS NULL OR p_view NOT IN ('open', 'history') THEN
    RAISE EXCEPTION 'Unknown list' USING ERRCODE = '22023';
  END IF;
  -- Whoever paid or renewed a minute ago is not on it.
  IF p_view = 'open' THEN
    PERFORM public.automation_build(v_tenant);
  END IF;
  RETURN (
    WITH shown AS (
      SELECT d.*, m.first_name, m.last_name, m.phone
      FROM public.automation_deliveries AS d JOIN public.members AS m ON m.id = d.member_id
      WHERE d.tenant_id = v_tenant AND (v_money OR d.kind <> 'overdue_invoice')
        AND CASE WHEN p_view = 'open' THEN d.status = 'todo' AND m.reminders_ok
                 ELSE d.status IN ('sent', 'done', 'skipped', 'failed') AND COALESCE(d.sent_at, d.created_at) > now() - interval '30 days' END
    )
    SELECT jsonb_build_object(
      'total', (SELECT count(*) FROM shown),
      'active_rules', (SELECT count(*) FROM public.automation_rules AS r WHERE r.tenant_id = v_tenant AND r.enabled),
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', p.id, 'kind', p.kind, 'member_id', p.member_id, 'name', btrim(concat_ws(' ', p.first_name, p.last_name)),
          'phone', p.phone, 'language', p.language, 'body', p.body, 'about_on', p.about_on, 'channel', p.channel,
          'status', p.status, 'at', COALESCE(p.sent_at, p.created_at), 'email_failed', p.channel = 'staff' AND p.attempts > 0,
          'can_undo', p.channel = 'staff' AND p.status IN ('done', 'skipped') AND p.sent_at > now() - interval '1 day') ORDER BY p.n)
        FROM (SELECT s.*, row_number() OVER (ORDER BY
                CASE WHEN p_view = 'history' THEN COALESCE(s.sent_at, s.created_at) END DESC, s.created_at, s.first_name, s.id) AS n
              FROM shown AS s ORDER BY n LIMIT v_limit) AS p), '[]'::jsonb)));
END;
$$;

-- For the number in the sidebar.
CREATE FUNCTION public.followups_waiting()
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.followup_tenant();
  v_money boolean := public.member_activity_sees_money(v_tenant);
BEGIN
  RETURN (SELECT count(*) FROM public.automation_deliveries AS d JOIN public.members AS m ON m.id = d.member_id
          WHERE d.tenant_id = v_tenant AND d.status = 'todo' AND m.reminders_ok AND (v_money OR d.kind <> 'overdue_invoice'));
END;
$$;

CREATE FUNCTION public.followup_row(p_id uuid)
RETURNS public.automation_deliveries
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.followup_tenant();
  v_row public.automation_deliveries;
BEGIN
  IF NOT public.is_tenant_entitled(v_tenant) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_row FROM public.automation_deliveries AS d
  WHERE d.id = p_id AND d.tenant_id = v_tenant AND d.channel = 'staff'
    AND (d.kind <> 'overdue_invoice' OR public.member_activity_sees_money(v_tenant)) FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Follow-up not found' USING ERRCODE = 'P0002', HINT = 'gone';
  END IF;
  RETURN v_row;
END;
$$;

-- Sent by hand, or not worth sending. The first colleague to answer wins.
CREATE FUNCTION public.followup_done(p_id uuid, p_sent boolean DEFAULT true)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.automation_deliveries := public.followup_row(p_id);
BEGIN
  IF v_row.status IN ('done', 'skipped') THEN
    RAISE EXCEPTION 'A colleague has already dealt with this' USING ERRCODE = '55000', HINT = 'answered';
  END IF;
  IF v_row.status <> 'todo' THEN
    RAISE EXCEPTION 'This follow-up is no longer needed' USING ERRCODE = '55000', HINT = 'gone';
  END IF;
  UPDATE public.automation_deliveries AS d
  SET status = CASE WHEN COALESCE(p_sent, true) THEN 'done' ELSE 'skipped' END, sent_at = now(), handled_by = (SELECT auth.uid())
  WHERE d.id = p_id;
  IF COALESCE(p_sent, true) THEN
    PERFORM public.automation_note_activity(v_row);
  END IF;
END;
$$;

-- Marked by mistake: back on the list.
CREATE FUNCTION public.followup_undo(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.automation_deliveries := public.followup_row(p_id);
BEGIN
  IF v_row.status NOT IN ('done', 'skipped') OR v_row.sent_at <= now() - interval '1 day' THEN
    RAISE EXCEPTION 'This can no longer be put back' USING ERRCODE = '55000', HINT = 'gone';
  END IF;
  UPDATE public.automation_deliveries AS d SET status = 'todo', sent_at = NULL, handled_by = NULL WHERE d.id = p_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 9. The member's side: MTDRB Go, /me, and the link at the foot of an email
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.portal_inbox(p_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (SELECT auth.uid());
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'unread', (SELECT count(*) FROM public.automation_deliveries AS d JOIN public.members AS m ON m.id = d.member_id
               WHERE m.user_id = v_user AND d.in_app AND d.status = 'sent' AND d.read_at IS NULL),
    'messages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'member_id', x.member_id, 'business', x.name, 'language', x.language,
                                          'title', x.title, 'body', x.body, 'at', x.sent_at, 'read', x.read_at IS NOT NULL) ORDER BY x.sent_at DESC, x.id)
      FROM (SELECT d.*, t.name FROM public.automation_deliveries AS d
            JOIN public.members AS m ON m.id = d.member_id JOIN public.tenants AS t ON t.id = d.tenant_id
            WHERE m.user_id = v_user AND d.in_app AND d.status = 'sent'
            ORDER BY d.sent_at DESC, d.id LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100)) AS x), '[]'::jsonb),
    'reminders', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('member_id', m.id, 'business', t.name, 'on', m.reminders_ok) ORDER BY t.name, m.id)
      FROM public.members AS m JOIN public.tenants AS t ON t.id = m.tenant_id WHERE m.user_id = v_user), '[]'::jsonb));
END;
$$;

-- Marks some messages read, or all of them.
CREATE FUNCTION public.portal_inbox_read(p_ids uuid[] DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (SELECT auth.uid());
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  UPDATE public.automation_deliveries AS d SET read_at = now()
  FROM public.members AS m
  WHERE m.id = d.member_id AND m.user_id = v_user AND d.in_app AND d.status = 'sent' AND d.read_at IS NULL
    AND (p_ids IS NULL OR d.id = ANY (p_ids));
END;
$$;

CREATE FUNCTION public.member_reminders_set(p_member_id uuid, p_on boolean)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.members AS m SET reminders_ok = p_on, reminders_off_by = CASE WHEN p_on THEN NULL ELSE 'member' END WHERE m.id = p_member_id;
$$;

CREATE FUNCTION public.portal_reminders_set(p_member_id uuid, p_on boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.portal_my_member(p_member_id);
BEGIN
  IF p_on IS NULL THEN
    RAISE EXCEPTION 'On or off' USING ERRCODE = '22023';
  END IF;
  PERFORM public.member_reminders_set(v_member.id, p_on);
END;
$$;

-- /reminders?m=<message id>, from an email. The id is a random one only its reader has.
-- Works signed out, so it says the business's name and nothing about the person.
CREATE FUNCTION public.member_reminders_link(p_message uuid, p_on boolean DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member uuid;
  v_business text;
BEGIN
  SELECT d.member_id, public.automation_business(d.tenant_id) INTO v_member, v_business
  FROM public.automation_deliveries AS d WHERE d.id = p_message;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF p_on IS NOT NULL THEN
    IF NOT public.check_rate_limit('reminders_link:' || p_message, 20, 3600) THEN
      RAISE EXCEPTION 'Too many attempts. Try again later.' USING ERRCODE = '54000';
    END IF;
    PERFORM public.member_reminders_set(v_member, p_on);
  END IF;
  RETURN jsonb_build_object('business', v_business, 'on', (SELECT m.reminders_ok FROM public.members AS m WHERE m.id = v_member));
END;
$$;

-- The customer's own copy of what was sent to them.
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
-- 10. The owner console
-- ---------------------------------------------------------------------------
-- How reminders are doing for everybody: counts only, never who was written to or what about.
CREATE FUNCTION public.platform_reminders_summary()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.require_platform_admin();
  RETURN jsonb_build_object(
    'email_ready', public.automation_email_ready(),
    'seen_at', (SELECT s.seen_at FROM public.automation_status AS s),
    'businesses', (SELECT count(DISTINCT r.tenant_id) FROM public.automation_rules AS r WHERE r.enabled),
    'emailed_7d', (SELECT count(*) FROM public.automation_deliveries AS d WHERE d.status = 'sent' AND d.channel = 'email' AND d.sent_at > now() - interval '7 days'),
    'in_app_7d', (SELECT count(*) FROM public.automation_deliveries AS d WHERE d.status = 'sent' AND d.in_app AND d.sent_at > now() - interval '7 days'),
    'by_hand_7d', (SELECT count(*) FROM public.automation_deliveries AS d WHERE d.status = 'done' AND d.sent_at > now() - interval '7 days'),
    'waiting_email', (SELECT count(*) FROM public.automation_deliveries AS d WHERE d.status IN ('queued', 'sending')),
    'failed_7d', (SELECT count(*) FROM public.automation_deliveries AS d WHERE d.error IS NOT NULL AND d.created_at > now() - interval '7 days'));
END;
$$;

-- ---------------------------------------------------------------------------
-- 11. Privileges
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.platform_reminders_summary() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_reminders_summary() TO authenticated;
REVOKE ALL ON FUNCTION public.members_reminders_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_email_ready() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_kinds() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_words(text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_days_text(integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_date_text(date, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_fill(text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_birthday(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_due(uuid, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_allowed(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_business(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_awake(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_note_activity(public.automation_deliveries) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_fall_back(public.automation_deliveries, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_build(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_call_sender() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.member_automations_run() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.member_automations_claim(boolean, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_automations_report(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_admin_tenant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_settings() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_due_count(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.automation_rule_save(text, boolean, integer, text[], text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.followup_tenant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.followups_list(text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.followups_waiting() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.followup_row(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.followup_done(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.followup_undo(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_inbox(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_inbox_read(uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_reminders_set(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_reminders_set(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_reminders_link(uuid, boolean) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.member_automations_claim(boolean, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.member_automations_report(uuid, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.automation_settings() TO authenticated;
GRANT EXECUTE ON FUNCTION public.automation_due_count(text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.automation_rule_save(text, boolean, integer, text[], text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.followups_list(text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.followups_waiting() TO authenticated;
GRANT EXECUTE ON FUNCTION public.followup_done(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.followup_undo(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_inbox(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_inbox_read(uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_reminders_set(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_reminders_link(uuid, boolean) TO anon, authenticated;

COMMIT;
