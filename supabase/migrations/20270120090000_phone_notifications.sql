-- Phone notifications: one list of notices per person (the bell in MTDRB Go and on the
-- dashboard), and the same notices sent to their phones.
--
--   * A notice tells somebody what somebody else did: a place from the waitlist, a class
--     called off, a new programme, a request to join. Triggers raise it where the thing
--     itself happens, so the app, the website and the AI connector all raise the same one.
--     Nobody is told about their own doing, and trouble with a notice never stops the
--     booking, the request or the post that raised it. What comes round by itself (a class
--     in an hour, tomorrow's classes for a coach) is raised by the job: notices_on_time().
--   * notice_kinds() says who each kind is for and what a member of staff must be allowed to
--     do to see it. That is asked again when the list is read and before anything is sent:
--     someone who leaves a business, or loses a permission, stops seeing its clients. One
--     login can be a client somewhere and work somewhere else, so there are two lists.
--   * push_devices has the phones people allowed; push_preferences what they switched off.
--     Switching a group off silences the phone. The list in the app still has everything.
--   * push_run() is called every minute and calls the push-send Edge Function only when there
--     is something to send. That function takes notices (push_claim), hands them to Expo's
--     push service, and reports (push_report); later it asks what became of them
--     (push_receipts_due, push_receipts_report) and forgets phones that are gone.
--   * A notice is sent at most once. One that was handed over and never reported is not sent
--     again: it is still in the list, and a second buzz is worse than none.
--   * What a phone shows can be read by whoever is near it, so the words name a class, a
--     business or a first name, never an amount, a weight, an injury or a reason.
--
-- The tables are closed: everything goes through the functions here.
-- See DEPLOYMENT.md, "Phone notifications".

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. What is kept
-- ---------------------------------------------------------------------------
CREATE TABLE public.app_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  -- The business and the member it is about. NULL for a community or for MTDRB itself.
  tenant_id uuid REFERENCES public.tenants (id) ON DELETE CASCADE,
  member_id uuid REFERENCES public.members (id) ON DELETE CASCADE,
  -- See notice_kinds().
  kind text NOT NULL,
  title_en text NOT NULL,
  title_ar text NOT NULL,
  body_en text NOT NULL,
  body_ar text NOT NULL,
  -- What to open: ids only, e.g. {"class": "..."}.
  about jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- One notice for one thing that happened, however often a trigger runs.
  dedupe_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  -- none      not for a phone (no phone, or that group is switched off)
  -- queued    waiting to be sent, from send_after on
  -- sending   handed to the push-send function
  -- sent      Expo took it
  -- failed    it did not go, or nobody knows whether it did
  -- late      it waited more than a day, so it is no longer news
  push text NOT NULL DEFAULT 'none' CHECK (push IN ('none', 'queued', 'sending', 'sent', 'failed', 'late')),
  send_after timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  pushed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  error text,
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX app_notices_user_idx ON public.app_notices (user_id, created_at DESC);
CREATE INDEX app_notices_tenant_idx ON public.app_notices (tenant_id, kind);
CREATE INDEX app_notices_member_idx ON public.app_notices (member_id);
CREATE INDEX app_notices_queue_idx ON public.app_notices (send_after) WHERE push IN ('queued', 'sending');
CREATE INDEX app_notices_created_idx ON public.app_notices (created_at);
ALTER TABLE public.app_notices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_notices FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.app_notices IS 'What a person is told: the bell''s list, and what is sent to their phone. Written only by triggers, through notice_add().';

CREATE TABLE public.push_devices (
  -- Expo's address for one install of the app.
  token text PRIMARY KEY CHECK (length(token) <= 200 AND token ~ '^Expo(nent)?PushToken\[[^\]\s]+\]$'),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  language text NOT NULL CHECK (language IN ('en', 'ar')),
  -- Where the phone is, for quiet hours.
  timezone text NOT NULL,
  app_version text CHECK (length(app_version) <= 40),
  created_at timestamptz NOT NULL DEFAULT now(),
  seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_devices_user_idx ON public.push_devices (user_id, seen_at DESC);
ALTER TABLE public.push_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_devices FROM PUBLIC, anon, authenticated;

CREATE TABLE public.push_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  -- Groups (notice_kinds().category) that stay off the phone.
  muted text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.push_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_preferences FROM PUBLIC, anon, authenticated;

-- What Expo gave us for a notification it took: the key to asking what became of it.
CREATE TABLE public.push_tickets (
  ticket text PRIMARY KEY CHECK (length(ticket) <= 100),
  token text NOT NULL REFERENCES public.push_devices (token) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_tickets_token_idx ON public.push_tickets (token);
CREATE INDEX push_tickets_created_idx ON public.push_tickets (created_at);
ALTER TABLE public.push_tickets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_tickets FROM PUBLIC, anon, authenticated;

-- One row: when the sender last ran, and the last thing that kept everybody's from going
-- out (such as Apple refusing the app's push key).
CREATE TABLE public.push_status (
  only_row boolean PRIMARY KEY DEFAULT true CHECK (only_row),
  seen_at timestamptz,
  receipts_at timestamptz,
  tidied_at timestamptz,
  -- When notices_on_time() last looked.
  timed_at timestamptz,
  -- When Apple last said it took one.
  working_at timestamptz,
  problem text,
  problem_at timestamptz
);
INSERT INTO public.push_status DEFAULT VALUES;
ALTER TABLE public.push_status ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_status FROM PUBLIC, anon, authenticated;

-- For the job that looks for events about to start.
CREATE INDEX community_posts_starting_idx ON public.community_posts (starts_at) WHERE kind = 'event';

-- The platform owner can stop every phone notification at once (Controls, in the console).
ALTER TABLE public.platform_switches DROP CONSTRAINT platform_switches_key_check;
ALTER TABLE public.platform_switches ADD CONSTRAINT platform_switches_key_check
  CHECK (key IN ('gym_signups', 'trainer_signups', 'marketplace', 'communities', 'ai_connector', 'reminders', 'notifications'));
INSERT INTO public.platform_switches (key) VALUES ('notifications') ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. The kinds of notice, and who may see each
-- ---------------------------------------------------------------------------
-- side      customer: someone's own account. business: somebody who works there.
-- category  what a person can switch off on their phone.
-- min_rank  1 trainer, 2 employee, 3 admin, as has_tenant_role() ranks them.
-- needs     any one of these permissions, for someone with a custom role; NULL: none.
CREATE FUNCTION public.notice_kinds()
RETURNS TABLE (kind text, side text, category text, min_rank integer, needs text[])
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  VALUES
    ('message', 'customer', 'messages', 0, NULL::text[]),
    ('free_tracking', 'customer', 'messages', 0, NULL),
    ('booked', 'customer', 'bookings', 0, NULL),
    ('place_free', 'customer', 'bookings', 0, NULL),
    ('booking_cancelled', 'customer', 'bookings', 0, NULL),
    ('class_cancelled', 'customer', 'bookings', 0, NULL),
    ('class_back', 'customer', 'bookings', 0, NULL),
    ('class_moved', 'customer', 'bookings', 0, NULL),
    ('class_soon', 'customer', 'bookings', 0, NULL),
    ('programme', 'customer', 'coaching', 0, NULL),
    ('goal', 'customer', 'coaching', 0, NULL),
    ('join_accepted', 'customer', 'requests', 0, NULL),
    ('join_declined', 'customer', 'requests', 0, NULL),
    ('request_approved', 'customer', 'requests', 0, NULL),
    ('request_declined', 'customer', 'requests', 0, NULL),
    ('community_post', 'customer', 'community', 0, NULL),
    ('community_event', 'customer', 'community', 0, NULL),
    ('event_cancelled', 'customer', 'community', 0, NULL),
    ('event_back', 'customer', 'community', 0, NULL),
    ('event_moved', 'customer', 'community', 0, NULL),
    ('event_place', 'customer', 'community', 0, NULL),
    ('event_soon', 'customer', 'community', 0, NULL),
    ('lead', 'business', 'enquiries', 2, ARRAY['members.manage']),
    ('join_request', 'business', 'enquiries', 2, ARRAY['members.manage']),
    ('membership_request', 'business', 'enquiries', 2, ARRAY['members.manage']),
    ('client_booked', 'business', 'schedule', 1, ARRAY['classes.manage', 'members.manage']),
    ('client_cancelled', 'business', 'schedule', 1, ARRAY['classes.manage', 'members.manage']),
    ('day_ahead', 'business', 'schedule', 1, ARRAY['classes.manage', 'members.manage']),
    ('programme_done', 'business', 'clients', 1, ARRAY['members.manage']),
    ('form_filled', 'business', 'clients', 1, ARRAY['members.manage']),
    ('client_linked', 'business', 'clients', 1, ARRAY['members.manage']),
    ('task', 'business', 'tasks', 1, NULL);
$$;

-- Where somebody works, as the app and the dashboard see it: the oldest membership.
CREATE FUNCTION public.notice_job(p_user uuid)
RETURNS TABLE (tenant_id uuid, rank integer, built_in boolean, permissions text[])
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT m.tenant_id, CASE m.role WHEN 'admin' THEN 3 WHEN 'employee' THEN 2 WHEN 'trainer' THEN 1 ELSE 0 END,
         m.custom_role_id IS NULL,
         (SELECT r.permissions FROM public.tenant_roles AS r WHERE r.id = m.custom_role_id AND r.tenant_id = m.tenant_id)
  FROM public.memberships AS m
  WHERE m.user_id = p_user
  ORDER BY m.created_at, m.id
  LIMIT 1;
$$;

-- Whether a kind of notice about this business is this person's to see now. A customer's is
-- their own, also when they work somewhere: a coach can be a client of another gym.
CREATE FUNCTION public.notice_allowed(p_user uuid, p_kind text, p_tenant uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT CASE WHEN k.side = 'customer' THEN true
                ELSE j.tenant_id = p_tenant AND j.rank >= k.min_rank
                     AND (k.needs IS NULL OR j.built_in OR k.needs && COALESCE(j.permissions, '{}'::text[])) END
    FROM public.notice_kinds() AS k LEFT JOIN public.notice_job(p_user) AS j ON true
    WHERE k.kind = p_kind), false);
$$;

-- Everybody at a business who may see this kind.
CREATE FUNCTION public.notice_staff(p_tenant uuid, p_kind text)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(array_agg(DISTINCT m.user_id), '{}'::uuid[])
  FROM public.memberships AS m
  WHERE m.tenant_id = p_tenant AND public.notice_allowed(m.user_id, p_kind, p_tenant);
$$;

-- The login of a coach: the one their trainer record is linked to, or else the only record
-- with that person's email (the app's own rule, ownTrainerRow() in lib/workspace.ts). A
-- personal trainer's business is one person, so its owner.
CREATE FUNCTION public.notice_coach(p_tenant uuid, p_trainer uuid)
RETURNS uuid[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN (SELECT t.kind FROM public.tenants AS t WHERE t.id = p_tenant) = 'trainer' THEN
      (SELECT COALESCE(array_agg(m.user_id), '{}'::uuid[]) FROM public.memberships AS m WHERE m.tenant_id = p_tenant AND m.role = 'admin')
    ELSE
      (SELECT COALESCE(array_agg(DISTINCT m.user_id), '{}'::uuid[])
       FROM public.trainers AS tr
       JOIN public.memberships AS m ON m.tenant_id = tr.tenant_id
       JOIN auth.users AS u ON u.id = m.user_id
       WHERE tr.id = p_trainer AND tr.tenant_id = p_tenant
         AND CASE WHEN NULLIF(btrim(tr.metadata ->> 'user_id'), '') IS NOT NULL THEN tr.metadata ->> 'user_id' = u.id::text
                  ELSE lower(btrim(tr.email)) = lower(u.email)
                       AND 1 = (SELECT count(*) FROM public.trainers AS o
                                WHERE o.tenant_id = p_tenant AND lower(btrim(o.email)) = lower(btrim(tr.email))
                                  AND NULLIF(btrim(o.metadata ->> 'user_id'), '') IS NULL) END)
  END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Words
-- ---------------------------------------------------------------------------
-- "Sara A.": enough for a colleague to know who, on a screen anybody might see.
CREATE FUNCTION public.notice_person(p_first text, p_last text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT left(btrim(COALESCE(p_first, '')), 40)
         || CASE WHEN btrim(COALESCE(p_last, '')) <> '' THEN ' ' || left(btrim(p_last), 1) || '.' ELSE '' END;
$$;

-- "Tuesday 5 January, 18:00", at the business.
CREATE FUNCTION public.notice_when(p_tenant uuid, p_at timestamptz, p_language text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (CASE WHEN p_language = 'ar'
            THEN ARRAY['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت']
            ELSE ARRAY['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] END)[extract(dow FROM x.at)::integer + 1]
         || ' ' || regexp_replace(public.automation_date_text(x.at::date, p_language), ' [0-9]+$', '')
         || CASE WHEN p_language = 'ar' THEN '، ' ELSE ', ' END || to_char(x.at, 'HH24:MI')
  FROM (SELECT p_at AT TIME ZONE public.tenant_timezone(p_tenant) AS at) AS x;
$$;

-- ---------------------------------------------------------------------------
-- 4. Raising a notice
-- ---------------------------------------------------------------------------
-- Nothing buzzes at night, 22:00 to 08:00 where the phone is, unless it cannot wait.
CREATE FUNCTION public.notice_send_after(p_user uuid, p_urgent boolean)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_zone text;
  v_here timestamp;
BEGIN
  IF p_urgent THEN
    RETURN now();
  END IF;
  SELECT public.fitness_time_zone(d.timezone) INTO v_zone FROM public.push_devices AS d WHERE d.user_id = p_user ORDER BY d.seen_at DESC LIMIT 1;
  IF v_zone IS NULL THEN
    RETURN now();
  END IF;
  v_here := now() AT TIME ZONE v_zone;
  IF extract(hour FROM v_here) BETWEEN 8 AND 21 THEN
    RETURN now();
  END IF;
  RETURN (v_here::date + CASE WHEN extract(hour FROM v_here) >= 22 THEN 1 ELSE 0 END + time '08:00') AT TIME ZONE v_zone;
END;
$$;

-- p_quiet: into the list only. Whoever did it is never told, and neither is anyone who may
-- not see it. Returns how many people were.
CREATE FUNCTION public.notice_add(
  p_kind text, p_users uuid[], p_key text, p_tenant uuid, p_member uuid,
  p_title_en text, p_title_ar text, p_body_en text, p_body_ar text,
  p_about jsonb DEFAULT '{}'::jsonb, p_urgent boolean DEFAULT false, p_quiet boolean DEFAULT false
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_category text;
  v_count integer;
BEGIN
  SELECT k.category INTO v_category FROM public.notice_kinds() AS k WHERE k.kind = p_kind;
  IF v_category IS NULL THEN
    RAISE EXCEPTION 'Unknown notice %', p_kind USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.app_notices (user_id, tenant_id, member_id, kind, title_en, title_ar, body_en, body_ar, about, dedupe_key, push, send_after)
  SELECT u.id, p_tenant, p_member, p_kind,
         left(btrim(p_title_en), 120), left(btrim(p_title_ar), 120), left(btrim(p_body_en), 400), left(btrim(p_body_ar), 400),
         COALESCE(p_about, '{}'::jsonb), p_key,
         CASE WHEN COALESCE(p_quiet, false) OR NOT EXISTS (SELECT 1 FROM public.push_devices AS d WHERE d.user_id = u.id)
                   OR EXISTS (SELECT 1 FROM public.push_preferences AS s WHERE s.user_id = u.id AND v_category = ANY (s.muted))
              THEN 'none' ELSE 'queued' END,
         public.notice_send_after(u.id, COALESCE(p_urgent, false))
  FROM (SELECT DISTINCT x.id FROM unnest(p_users) AS x(id)) AS who
  JOIN auth.users AS u ON u.id = who.id
  WHERE u.id IS DISTINCT FROM (SELECT auth.uid()) AND public.notice_allowed(u.id, p_kind, p_tenant)
  ON CONFLICT (user_id, dedupe_key) DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- Takes back what is no longer so before anyone has seen it, such as a booking undone a
-- moment later. True when there was one: then there is nothing more to tell.
CREATE FUNCTION public.notice_take_back(p_kinds text[], p_member uuid, p_class uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.app_notices AS n
  WHERE n.member_id = p_member AND n.kind = ANY (p_kinds) AND n.about ->> 'class' = p_class::text
    AND n.read_at IS NULL AND n.push IN ('none', 'queued') AND n.created_at > now() - interval '2 minutes';
  RETURN FOUND;
END;
$$;

-- A colleague dealt with it, so it is off everybody's list of new things.
CREATE FUNCTION public.notice_dealt_with(p_tenant uuid, p_kind text, p_key text, p_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.app_notices AS n
  SET read_at = now(), push = CASE WHEN n.push = 'queued' THEN 'none' ELSE n.push END
  WHERE n.tenant_id = p_tenant AND n.kind = p_kind AND n.about ->> p_key = p_id::text AND n.read_at IS NULL;
$$;

-- ---------------------------------------------------------------------------
-- 5. What raises one
-- ---------------------------------------------------------------------------
-- Each of these ends the same way: a notice that cannot be made is written to the log, and
-- whatever raised it goes on.

-- A message from a business in the MTDRB Go inbox (Automations).
CREATE FUNCTION public.notice_from_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid;
  v_name text;
  v_body text;
BEGIN
  SELECT m.user_id INTO v_user FROM public.members AS m WHERE m.id = NEW.member_id;
  IF v_user IS NULL THEN
    RETURN NULL;
  END IF;
  IF NEW.read_at IS NOT NULL THEN
    UPDATE public.app_notices AS n
    SET read_at = NEW.read_at, push = CASE WHEN n.push = 'queued' THEN 'none' ELSE n.push END
    WHERE n.user_id = v_user AND n.dedupe_key = 'message:' || NEW.id AND n.read_at IS NULL;
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'sent' AND OLD.in_app THEN
    RETURN NULL;
  END IF;
  v_name := public.automation_business(NEW.tenant_id);
  -- What somebody owes is not for a lock screen.
  v_body := CASE WHEN NEW.kind = 'overdue_invoice' THEN NEW.title ELSE NEW.body END;
  PERFORM public.notice_add('message', ARRAY[v_user], 'message:' || NEW.id, NEW.tenant_id, NEW.member_id,
    v_name, v_name, v_body, v_body, jsonb_build_object('message', NEW.id), NEW.kind = 'class_reminder');
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for message %: %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$$;

CREATE TRIGGER automation_deliveries_notice
  AFTER INSERT OR UPDATE OF status, in_app, read_at ON public.automation_deliveries
  FOR EACH ROW WHEN (NEW.in_app AND NEW.status = 'sent') EXECUTE FUNCTION public.notice_from_message();

-- Places in a class: given, taken away, called off, and, for the coach, booked and dropped.
CREATE FUNCTION public.notice_from_booking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_class public.classes;
  v_member public.members;
  v_trainer boolean;
  v_name text;
  v_person text;
  v_about jsonb;
  v_en text;
  v_ar text;
  v_soon boolean;
  v_was boolean := TG_OP = 'UPDATE' AND OLD.status IN ('booked', 'checked_in', 'completed');
  v_old jsonb := CASE WHEN TG_OP = 'UPDATE' THEN COALESCE(OLD.metadata, '{}'::jsonb) ELSE '{}'::jsonb END;
  v_new jsonb := COALESCE(NEW.metadata, '{}'::jsonb);
  -- One for each time it happens: the same booking can be made, dropped and made again.
  v_at text := ':' || extract(epoch FROM clock_timestamp())::text;
BEGIN
  SELECT * INTO v_class FROM public.classes AS c WHERE c.id = NEW.class_id AND c.tenant_id = NEW.tenant_id;
  SELECT * INTO v_member FROM public.members AS m WHERE m.id = NEW.member_id AND m.tenant_id = NEW.tenant_id;
  IF v_class.id IS NULL OR v_member.id IS NULL OR v_class.start_time <= now() THEN
    RETURN NULL;
  END IF;
  -- Booked at the door and checked in at once: they are standing there.
  IF NEW.status IN ('checked_in', 'completed') THEN
    PERFORM public.notice_take_back(ARRAY['booked'], v_member.id, v_class.id);
    RETURN NULL;
  END IF;

  v_trainer := (SELECT t.kind FROM public.tenants AS t WHERE t.id = NEW.tenant_id) = 'trainer';
  v_name := public.automation_business(NEW.tenant_id);
  v_person := public.notice_person(v_member.first_name, v_member.last_name);
  v_about := jsonb_build_object('class', v_class.id, 'member', v_member.id);
  v_en := v_class.name || ', ' || public.notice_when(NEW.tenant_id, v_class.start_time, 'en');
  v_ar := v_class.name || '، ' || public.notice_when(NEW.tenant_id, v_class.start_time, 'ar');
  v_soon := v_class.start_time < now() + interval '24 hours';

  IF NEW.status = 'booked' AND NOT v_was THEN
    IF v_new ->> 'source' = 'waitlist' AND v_new ? 'promoted_at' AND v_new -> 'promoted_at' IS DISTINCT FROM v_old -> 'promoted_at' THEN
      PERFORM public.notice_add('place_free', ARRAY[v_member.user_id], 'place_free:' || NEW.id || v_at, NEW.tenant_id, v_member.id,
        'You have a place', 'أصبح لك مكان',
        'You got a place from the waitlist: ' || v_en || '.', 'حصلت على مكان من قائمة الانتظار: ' || v_ar || '.', v_about, v_soon);
    ELSIF TG_OP = 'UPDATE' AND v_old ->> 'cancelled_by' = 'class' AND v_new -> 'rebooked_at' IS NOT DISTINCT FROM v_old -> 'rebooked_at' THEN
      IF NOT public.notice_take_back(ARRAY['class_cancelled'], v_member.id, v_class.id) THEN
        PERFORM public.notice_add('class_back', ARRAY[v_member.user_id], 'class_back:' || NEW.id || v_at, NEW.tenant_id, v_member.id,
          CASE WHEN v_trainer THEN 'Your session is back on' ELSE 'Your class is back on' END,
          CASE WHEN v_trainer THEN 'عادت جلستك' ELSE 'عادت حصتك' END,
          v_en || '. You still have your place.', 'ستُقام في موعدها: ' || v_ar || '. مكانك محفوظ.', v_about, v_soon);
      END IF;
    ELSIF v_new ->> 'source' = 'staff' THEN
      IF NOT public.notice_take_back(ARRAY['booking_cancelled'], v_member.id, v_class.id) THEN
        PERFORM public.notice_add('booked', ARRAY[v_member.user_id], 'booked:' || NEW.id || v_at, NEW.tenant_id, v_member.id,
          'You are booked', 'لديك حجز جديد',
          v_name || ' booked you in: ' || v_en || '.', 'حجز جديد لدى ' || v_name || ': ' || v_ar || '.', v_about, v_soon);
      END IF;
    ELSIF v_new ->> 'source' = 'customer_app' THEN
      IF NOT public.notice_take_back(ARRAY['client_cancelled'], v_member.id, v_class.id) THEN
        PERFORM public.notice_add('client_booked', public.notice_coach(NEW.tenant_id, v_class.trainer_id), 'client_booked:' || NEW.id || v_at,
          NEW.tenant_id, v_member.id, 'New booking', 'حجز جديد',
          v_person || ': ' || v_en || '.', 'حجز جديد من ' || v_person || ': ' || v_ar || '.', v_about, v_soon);
      END IF;
    END IF;
  ELSIF NEW.status = 'cancelled' AND v_was THEN
    CASE v_new ->> 'cancelled_by'
    WHEN 'class' THEN
      PERFORM public.notice_add('class_cancelled', ARRAY[v_member.user_id], 'class_cancelled:' || NEW.id || v_at, NEW.tenant_id, v_member.id,
        CASE WHEN v_trainer THEN 'Session cancelled' ELSE 'Class cancelled' END,
        CASE WHEN v_trainer THEN 'أُلغيت الجلسة' ELSE 'أُلغيت الحصة' END,
        v_en || ', is not taking place.', CASE WHEN v_trainer THEN 'لن تُقام الجلسة: ' ELSE 'لن تُقام الحصة: ' END || v_ar || '.', v_about, v_soon);
    WHEN 'staff' THEN
      IF NOT public.notice_take_back(ARRAY['booked'], v_member.id, v_class.id) THEN
        PERFORM public.notice_add('booking_cancelled', ARRAY[v_member.user_id], 'booking_cancelled:' || NEW.id || v_at, NEW.tenant_id, v_member.id,
          'Booking cancelled', 'أُلغي حجزك',
          v_name || ' cancelled your booking: ' || v_en || '.', 'أُلغي حجزك لدى ' || v_name || ': ' || v_ar || '.', v_about, v_soon);
      END IF;
    WHEN 'customer' THEN
      IF NOT public.notice_take_back(ARRAY['client_booked'], v_member.id, v_class.id) THEN
        PERFORM public.notice_add('client_cancelled', public.notice_coach(NEW.tenant_id, v_class.trainer_id), 'client_cancelled:' || NEW.id || v_at,
          NEW.tenant_id, v_member.id,
          CASE WHEN v_new ->> 'late_cancel' = 'true' THEN 'Late cancellation' ELSE 'Booking cancelled' END,
          CASE WHEN v_new ->> 'late_cancel' = 'true' THEN 'إلغاء متأخر' ELSE 'إلغاء حجز' END,
          v_person || ': ' || v_en || '.', 'إلغاء من ' || v_person || ': ' || v_ar || '.', v_about, v_soon);
      END IF;
    ELSE
      -- A freeze or the end of a membership: that is the news, not each place lost.
      NULL;
    END CASE;
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for booking %: %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$$;

CREATE TRIGGER class_bookings_notice
  AFTER INSERT OR UPDATE OF status ON public.class_bookings
  FOR EACH ROW EXECUTE FUNCTION public.notice_from_booking();

-- A class at another time, for everyone booked on it.
CREATE FUNCTION public.notice_from_class_time()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_booking record;
BEGIN
  IF NEW.start_time <= now() THEN
    RETURN NULL;
  END IF;
  FOR v_booking IN
    SELECT m.id, m.user_id FROM public.class_bookings AS b JOIN public.members AS m ON m.id = b.member_id
    WHERE b.class_id = NEW.id AND b.tenant_id = NEW.tenant_id AND b.status = 'booked' AND m.user_id IS NOT NULL
  LOOP
    -- Changed twice in a row: only the last one goes out.
    PERFORM public.notice_take_back(ARRAY['class_moved'], v_booking.id, NEW.id);
    PERFORM public.notice_add('class_moved', ARRAY[v_booking.user_id], 'class_moved:' || NEW.id || ':' || extract(epoch FROM clock_timestamp())::text,
      NEW.tenant_id, v_booking.id, 'New time', 'موعد جديد',
      NEW.name || ' is now on ' || public.notice_when(NEW.tenant_id, NEW.start_time, 'en') || '.',
      'تغيّر الموعد: ' || NEW.name || '، ' || public.notice_when(NEW.tenant_id, NEW.start_time, 'ar') || '.',
      jsonb_build_object('class', NEW.id, 'member', v_booking.id), LEAST(OLD.start_time, NEW.start_time) < now() + interval '24 hours');
  END LOOP;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for the new time of class %: %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$$;

CREATE TRIGGER classes_notice_moved
  AFTER UPDATE OF start_time ON public.classes
  FOR EACH ROW WHEN (OLD.start_time IS DISTINCT FROM NEW.start_time AND NEW.status = 'scheduled')
  EXECUTE FUNCTION public.notice_from_class_time();

-- A coach puts someone on a programme.
CREATE FUNCTION public.notice_from_programme()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (SELECT m.user_id FROM public.members AS m WHERE m.id = NEW.member_id);
  v_programme text := (SELECT p.name FROM public.programmes AS p WHERE p.id = NEW.programme_id);
  v_name text := public.automation_business(NEW.tenant_id);
BEGIN
  PERFORM public.notice_add('programme', ARRAY[v_user], 'programme:' || NEW.id, NEW.tenant_id, NEW.member_id,
    'New programme', 'برنامج جديد',
    v_name || ' has a programme for you: ' || v_programme || '.', 'لديك برنامج من ' || v_name || ': ' || v_programme || '.');
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for programme assignment %: %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$$;

CREATE TRIGGER programme_assignments_notice
  AFTER INSERT ON public.programme_assignments
  FOR EACH ROW EXECUTE FUNCTION public.notice_from_programme();

-- The client did a day of it: whoever put them on it, or else their coach.
CREATE FUNCTION public.notice_from_programme_day()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_a public.programme_assignments;
  v_member public.members;
  v_person text;
  v_to uuid[];
  v_day text := NULLIF(btrim(NEW.day_name), '');
BEGIN
  SELECT * INTO v_a FROM public.programme_assignments AS a WHERE a.id = NEW.assignment_id;
  SELECT * INTO v_member FROM public.members AS m WHERE m.id = v_a.member_id;
  -- Marked by the coach themselves: nothing they do not know.
  IF v_member.user_id IS NULL OR NEW.marked_by IS DISTINCT FROM v_member.user_id THEN
    RETURN NULL;
  END IF;
  v_person := public.notice_person(v_member.first_name, v_member.last_name);
  v_to := CASE WHEN v_a.assigned_by IS NOT NULL AND public.notice_allowed(v_a.assigned_by, 'programme_done', v_a.tenant_id)
               THEN ARRAY[v_a.assigned_by] ELSE public.notice_coach(v_a.tenant_id, v_member.trainer_id) END;
  PERFORM public.notice_add('programme_done', v_to, 'programme_done:' || NEW.assignment_id || ':' || NEW.position,
    v_a.tenant_id, v_member.id, 'Training done', 'اكتمل التمرين',
    v_person || ' finished ' || COALESCE(v_day, 'a day of the programme') || '.',
    'اكتمل يوم من برنامج ' || v_person || COALESCE(': ' || v_day, '') || '.');
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for a finished day of %: %', NEW.assignment_id, SQLERRM;
  RETURN NULL;
END;
$$;

CREATE TRIGGER programme_completions_notice
  AFTER INSERT ON public.programme_completions
  FOR EACH ROW EXECUTE FUNCTION public.notice_from_programme_day();

-- A goal a coach sets. What it is stays off the lock screen: it may be a weight.
CREATE FUNCTION public.notice_from_goal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (SELECT m.user_id FROM public.members AS m WHERE m.id = NEW.member_id);
  v_name text := public.automation_business(NEW.tenant_id);
BEGIN
  PERFORM public.notice_add('goal', ARRAY[v_user], 'goal:' || NEW.id, NEW.tenant_id, NEW.member_id,
    'A new goal', 'هدف جديد',
    v_name || ' set a goal with you. Open it to see it.', 'لديك هدف جديد مع ' || v_name || '. افتح التطبيق لتراه.');
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for goal %: %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$$;

CREATE TRIGGER member_main_goals_notice
  AFTER INSERT ON public.member_main_goals
  FOR EACH ROW WHEN (NEW.status = 'active') EXECUTE FUNCTION public.notice_from_goal();

-- Someone asks to join: the front desk. The answer: them.
CREATE FUNCTION public.notice_from_join_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name text := public.automation_business(NEW.tenant_id);
  v_person text := public.notice_person(NEW.first_name, NEW.last_name);
  v_about jsonb := jsonb_build_object('request', NEW.id, 'business', NEW.tenant_id);
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'pending' THEN
      PERFORM public.notice_add('join_request', public.notice_staff(NEW.tenant_id, 'join_request'), 'join_request:' || NEW.id, NEW.tenant_id, NULL,
        'Request to join', 'طلب انضمام',
        v_person || ' wants to join. Accept or decline in the app.', 'طلب انضمام من ' || v_person || '. يمكنك قبوله أو رفضه في التطبيق.', v_about);
    END IF;
    RETURN NULL;
  END IF;
  PERFORM public.notice_dealt_with(NEW.tenant_id, 'join_request', 'request', NEW.id);
  IF NEW.status = 'accepted' THEN
    PERFORM public.notice_add('join_accepted', ARRAY[NEW.user_id], 'join_answer:' || NEW.id, NEW.tenant_id, NEW.member_id,
      'You are in', 'تم قبول طلبك',
      v_name || ' accepted your request. Book your first visit in the app.', 'تم قبول انضمامك إلى ' || v_name || '. احجز زيارتك الأولى من التطبيق.',
      v_about || jsonb_strip_nulls(jsonb_build_object('member', NEW.member_id)));
  ELSIF NEW.status = 'declined' THEN
    PERFORM public.notice_add('join_declined', ARRAY[NEW.user_id], 'join_answer:' || NEW.id, NEW.tenant_id, NULL,
      'About your request', 'بخصوص طلبك',
      v_name || ' could not accept your request to join.', 'تعذّر قبول طلب انضمامك إلى ' || v_name || '.', v_about);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for join request %: %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$$;

CREATE TRIGGER join_requests_notice_new
  AFTER INSERT ON public.join_requests
  FOR EACH ROW EXECUTE FUNCTION public.notice_from_join_request();
CREATE TRIGGER join_requests_notice_answer
  AFTER UPDATE OF status ON public.join_requests
  FOR EACH ROW WHEN (OLD.status = 'pending' AND NEW.status <> 'pending') EXECUTE FUNCTION public.notice_from_join_request();

-- A member asks to renew, freeze or cancel, and the answer.
CREATE FUNCTION public.notice_from_membership_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name text := public.automation_business(NEW.tenant_id);
  v_person text := (SELECT public.notice_person(m.first_name, m.last_name) FROM public.members AS m WHERE m.id = NEW.member_id);
  v_about jsonb := jsonb_build_object('request', NEW.id, 'member', NEW.member_id);
  v_en text := CASE NEW.kind WHEN 'renew' THEN 'renewal' WHEN 'freeze' THEN 'freeze' ELSE 'cancellation' END;
  v_ar text := CASE NEW.kind WHEN 'renew' THEN 'التجديد' WHEN 'freeze' THEN 'التجميد' ELSE 'الإلغاء' END;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'pending' THEN
      PERFORM public.notice_add('membership_request', public.notice_staff(NEW.tenant_id, 'membership_request'), 'membership_request:' || NEW.id,
        NEW.tenant_id, NEW.member_id,
        CASE NEW.kind WHEN 'renew' THEN 'Renewal request' WHEN 'freeze' THEN 'Freeze request' ELSE 'Cancellation request' END,
        CASE NEW.kind WHEN 'renew' THEN 'طلب تجديد' WHEN 'freeze' THEN 'طلب تجميد' ELSE 'طلب إلغاء' END,
        v_person || ' is waiting for your answer.', 'طلب من ' || v_person || ' بانتظار ردك.', v_about);
    END IF;
    RETURN NULL;
  END IF;
  PERFORM public.notice_dealt_with(NEW.tenant_id, 'membership_request', 'request', NEW.id);
  IF NEW.status = 'approved' THEN
    PERFORM public.notice_add('request_approved', ARRAY[NEW.user_id], 'request_answer:' || NEW.id, NEW.tenant_id, NEW.member_id,
      'Request approved', 'تمت الموافقة على طلبك',
      v_name || ' approved your ' || v_en || ' request.', 'وافق ' || v_name || ' على طلب ' || v_ar || '.', v_about);
  ELSIF NEW.status = 'declined' THEN
    PERFORM public.notice_add('request_declined', ARRAY[NEW.user_id], 'request_answer:' || NEW.id, NEW.tenant_id, NEW.member_id,
      'About your request', 'بخصوص طلبك',
      v_name || ' declined your ' || v_en || ' request. Their answer is in the app.',
      'لم يوافق ' || v_name || ' على طلب ' || v_ar || '. ستجد الرد في التطبيق.', v_about);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for membership request %: %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$$;

CREATE TRIGGER membership_requests_notice_new
  AFTER INSERT ON public.membership_requests
  FOR EACH ROW EXECUTE FUNCTION public.notice_from_membership_request();
CREATE TRIGGER membership_requests_notice_answer
  AFTER UPDATE OF status ON public.membership_requests
  FOR EACH ROW WHEN (OLD.status = 'pending' AND NEW.status <> 'pending') EXECUTE FUNCTION public.notice_from_membership_request();

-- An enquiry nobody at the business typed in: it came from outside.
CREATE FUNCTION public.notice_from_lead()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_name text;
  v_person text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.app_notices AS n WHERE n.tenant_id = OLD.tenant_id AND n.kind = 'lead' AND n.about ->> 'lead' = OLD.id::text;
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    PERFORM public.notice_dealt_with(NEW.tenant_id, 'lead', 'lead', NEW.id);
    RETURN NULL;
  END IF;
  v_name := public.automation_business(NEW.tenant_id);
  v_person := public.notice_person(NEW.first_name, NEW.last_name);
  PERFORM public.notice_add('lead', public.notice_staff(NEW.tenant_id, 'lead'), 'lead:' || NEW.id, NEW.tenant_id, NULL,
    'New enquiry', 'استفسار جديد',
    v_person || ' is asking about ' || v_name || '.', 'استفسار من ' || v_person || ' عن ' || v_name || '.', jsonb_build_object('lead', NEW.id));
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for lead %: %', COALESCE(NEW.id, OLD.id), SQLERRM;
  RETURN NULL;
END;
$$;

CREATE TRIGGER leads_notice_new
  AFTER INSERT ON public.leads
  FOR EACH ROW WHEN (NEW.created_by IS NULL AND NEW.stage = 'new') EXECUTE FUNCTION public.notice_from_lead();
CREATE TRIGGER leads_notice_moved
  AFTER UPDATE OF stage ON public.leads
  FOR EACH ROW WHEN (OLD.stage = 'new' AND NEW.stage <> 'new') EXECUTE FUNCTION public.notice_from_lead();
CREATE TRIGGER leads_notice_gone
  AFTER DELETE ON public.leads
  FOR EACH ROW EXECUTE FUNCTION public.notice_from_lead();

-- The health form or the waiver, filled in by the client on their own phone.
CREATE FUNCTION public.notice_from_form()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members;
  v_person text;
  v_form boolean := NEW.parq_at IS DISTINCT FROM OLD.parq_at AND NEW.parq_at IS NOT NULL;
  v_waiver boolean := NEW.waiver_at IS DISTINCT FROM OLD.waiver_at AND NEW.waiver_at IS NOT NULL;
BEGIN
  SELECT * INTO v_member FROM public.members AS m WHERE m.id = NEW.member_id;
  IF v_member.user_id IS NULL
     OR NOT ((v_form AND NEW.parq_by IS NOT DISTINCT FROM v_member.user_id) OR (v_waiver AND NEW.waiver_by IS NOT DISTINCT FROM v_member.user_id)) THEN
    RETURN NULL;
  END IF;
  v_person := public.notice_person(v_member.first_name, v_member.last_name);
  -- Both at once is one visit to the form: the second has the same key.
  PERFORM public.notice_add('form_filled', public.notice_coach(NEW.tenant_id, v_member.trainer_id),
    'form_filled:' || NEW.member_id || ':' || extract(epoch FROM now())::text, NEW.tenant_id, NEW.member_id,
    CASE WHEN v_form THEN 'Health form filled in' ELSE 'Waiver signed' END,
    CASE WHEN v_form THEN 'نموذج صحي جديد' ELSE 'تم توقيع الإقرار' END,
    CASE WHEN v_form THEN v_person || ' filled in the health form. Read it before you train together.' ELSE v_person || ' signed the waiver.' END,
    CASE WHEN v_form THEN 'نموذج صحي من ' || v_person || '. اقرأه قبل التدريب معًا.' ELSE 'إقرار موقّع من ' || v_person || '.' END);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for the form of member %: %', NEW.member_id, SQLERRM;
  RETURN NULL;
END;
$$;

CREATE TRIGGER member_files_notice
  AFTER UPDATE OF parq_at, waiver_at ON public.member_files
  FOR EACH ROW EXECUTE FUNCTION public.notice_from_form();

-- A client used their code: news for a personal trainer. A gym sees it on the member.
CREATE FUNCTION public.notice_from_link()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_person text := public.notice_person(NEW.first_name, NEW.last_name);
BEGIN
  IF (SELECT t.kind FROM public.tenants AS t WHERE t.id = NEW.tenant_id) = 'trainer' THEN
    PERFORM public.notice_add('client_linked', public.notice_coach(NEW.tenant_id, NULL), 'client_linked:' || NEW.id || ':' || NEW.user_id,
      NEW.tenant_id, NEW.id, 'Now in the app with you', 'عميل جديد على التطبيق',
      v_person || ' connected to you in MTDRB Go.', 'أصبح ' || v_person || ' متصلًا بك في MTDRB Go.');
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for the link of member %: %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$$;

CREATE TRIGGER members_notice_linked
  AFTER UPDATE OF user_id ON public.members
  FOR EACH ROW WHEN (OLD.user_id IS NULL AND NEW.user_id IS NOT NULL) EXECUTE FUNCTION public.notice_from_link();

-- A task given to somebody by a colleague.
CREATE FUNCTION public.notice_from_task()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status IN ('completed', 'cancelled') OR (TG_OP = 'UPDATE' AND NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to) THEN
    RETURN NULL;
  END IF;
  PERFORM public.notice_add('task', ARRAY[NEW.assigned_to], 'task:' || NEW.id, NEW.tenant_id, NULL,
    'New task for you', 'مهمة جديدة لك', NEW.title, NEW.title, jsonb_build_object('task', NEW.id));
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for task %: %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$$;

CREATE TRIGGER tasks_notice
  AFTER INSERT OR UPDATE OF assigned_to ON public.tasks
  FOR EACH ROW WHEN (NEW.assigned_to IS NOT NULL) EXECUTE FUNCTION public.notice_from_task();

-- Communities: a post for everyone in it but its author, and changes to an event for the
-- people going. Past three posts in a day they reach the list, not the phone.
CREATE FUNCTION public.notice_from_post()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_community text := (SELECT c.name FROM public.communities AS c WHERE c.id = NEW.community_id);
  v_about jsonb := jsonb_build_object('community', NEW.community_id, 'post', NEW.id);
  v_line text := left(btrim(regexp_replace(COALESCE(NULLIF(btrim(NEW.title), ''), NEW.body), '\s+', ' ', 'g')), 200);
  v_users uuid[];
  v_kind text;
  v_many boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT array_agg(m.user_id) INTO v_users FROM public.community_members AS m
    WHERE m.community_id = NEW.community_id AND m.user_id IS DISTINCT FROM NEW.author_id;
    v_many := (SELECT count(*) FROM public.community_posts AS p
               WHERE p.community_id = NEW.community_id AND p.id <> NEW.id AND p.created_at > now() - interval '24 hours') >= 3;
    v_kind := CASE WHEN NEW.kind = 'event' THEN 'community_event' ELSE 'community_post' END;
    PERFORM public.notice_add(v_kind, v_users, 'post:' || NEW.id, NULL, NULL, v_community, v_community,
      CASE WHEN NEW.kind = 'event' THEN 'New event: ' || v_line ELSE v_line END,
      CASE WHEN NEW.kind = 'event' THEN 'فعالية جديدة: ' || v_line ELSE v_line END, v_about, false, v_many);
    RETURN NULL;
  END IF;

  IF NEW.kind <> 'event' OR NEW.starts_at <= now() THEN
    RETURN NULL;
  END IF;
  v_kind := CASE WHEN OLD.cancelled_at IS NULL AND NEW.cancelled_at IS NOT NULL THEN 'event_cancelled'
                 WHEN OLD.cancelled_at IS NOT NULL AND NEW.cancelled_at IS NULL THEN 'event_back'
                 WHEN NEW.cancelled_at IS NULL AND NEW.starts_at IS DISTINCT FROM OLD.starts_at THEN 'event_moved' END;
  IF v_kind IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT array_agg(r.user_id) INTO v_users FROM public.community_rsvps AS r WHERE r.post_id = NEW.id;
  PERFORM public.notice_add(v_kind, v_users, v_kind || ':' || NEW.id || ':' || extract(epoch FROM clock_timestamp())::text, NULL, NULL,
    v_community, v_community,
    CASE v_kind WHEN 'event_cancelled' THEN 'Event cancelled: ' WHEN 'event_back' THEN 'Event back on: ' ELSE 'The event has a new time: ' END || v_line,
    CASE v_kind WHEN 'event_cancelled' THEN 'أُلغيت الفعالية: ' WHEN 'event_back' THEN 'ستُقام الفعالية: ' ELSE 'موعد جديد للفعالية: ' END || v_line,
    v_about, NEW.starts_at < now() + interval '24 hours');
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for community post %: %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$$;

CREATE TRIGGER community_posts_notice
  AFTER INSERT OR UPDATE OF cancelled_at, starts_at ON public.community_posts
  FOR EACH ROW EXECUTE FUNCTION public.notice_from_post();

-- Off an event's waiting list and in.
CREATE FUNCTION public.notice_from_rsvp()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_post public.community_posts;
  v_community text;
BEGIN
  SELECT * INTO v_post FROM public.community_posts AS p WHERE p.id = NEW.post_id;
  IF v_post.id IS NULL OR v_post.starts_at <= now() OR v_post.cancelled_at IS NOT NULL THEN
    RETURN NULL;
  END IF;
  SELECT c.name INTO v_community FROM public.communities AS c WHERE c.id = v_post.community_id;
  PERFORM public.notice_add('event_place', ARRAY[NEW.user_id], 'event_place:' || NEW.post_id || ':' || extract(epoch FROM clock_timestamp())::text, NULL, NULL,
    v_community, v_community, 'You have a place: ' || v_post.title, 'أصبح لك مكان: ' || v_post.title,
    jsonb_build_object('community', v_post.community_id, 'post', v_post.id), v_post.starts_at < now() + interval '24 hours');
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for a place at event %: %', NEW.post_id, SQLERRM;
  RETURN NULL;
END;
$$;

CREATE TRIGGER community_rsvps_notice
  AFTER UPDATE OF status ON public.community_rsvps
  FOR EACH ROW WHEN (OLD.status = 'waitlist' AND NEW.status = 'going') EXECUTE FUNCTION public.notice_from_rsvp();

-- The platform owner gives someone the personal tracker for free.
CREATE FUNCTION public.notice_from_free_tracking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_day date := (NEW.until AT TIME ZONE 'Asia/Riyadh')::date;
BEGIN
  IF NEW.until IS NOT NULL AND (NEW.until <= now() OR (TG_OP = 'UPDATE' AND (OLD.until IS NULL OR NEW.until <= OLD.until))) THEN
    RETURN NULL;
  END IF;
  PERFORM public.notice_add('free_tracking', ARRAY[NEW.user_id], 'free_tracking:' || COALESCE(v_day::text, 'always'), NULL, NULL,
    'A gift from MTDRB', 'هدية من MTDRB',
    'Your personal tracker is free' || COALESCE(' until ' || public.automation_date_text(v_day, 'en'), '') || '.',
    'متتبعك الشخصي مجاني' || COALESCE(' حتى ' || public.automation_date_text(v_day, 'ar'), '') || '.');
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No notice for the free tracker of %: %', NEW.user_id, SQLERRM;
  RETURN NULL;
END;
$$;

CREATE TRIGGER platform_tracking_grants_notice
  AFTER INSERT OR UPDATE OF until ON public.platform_tracking_grants
  FOR EACH ROW EXECUTE FUNCTION public.notice_from_free_tracking();

-- What comes round by itself, worked out at that moment, so what was called off is never
-- announced: a class or an event within the hour, and in the evening tomorrow's classes for
-- whoever teaches them. push_run() asks for it every five minutes.
CREATE FUNCTION public.notices_on_time()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v record;
  v_time text;
BEGIN
  -- Of no use once the thing has begun.
  DELETE FROM public.app_notices AS n
  WHERE n.kind IN ('class_soon', 'event_soon', 'day_ahead') AND n.created_at > now() - interval '3 days'
    AND n.created_at < now() - CASE n.kind WHEN 'day_ahead' THEN interval '24 hours' ELSE interval '70 minutes' END;

  FOR v IN
    SELECT b.id, b.created_at, b.metadata, m.id AS member, m.user_id, c.tenant_id, c.id AS class, c.name, c.start_time, t.kind AS business
    FROM public.classes AS c
    JOIN public.class_bookings AS b ON b.class_id = c.id AND b.tenant_id = c.tenant_id AND b.status = 'booked'
    JOIN public.members AS m ON m.id = b.member_id AND m.user_id IS NOT NULL
    JOIN public.tenants AS t ON t.id = c.tenant_id
    WHERE c.start_time > now() AND c.start_time <= now() + interval '1 hour' AND c.status = 'scheduled'
      AND NOT EXISTS (SELECT 1 FROM public.app_notices AS n
                      WHERE n.user_id = m.user_id AND n.dedupe_key = 'class_soon:' || b.id || ':' || extract(epoch FROM c.start_time)::bigint)
  LOOP
    BEGIN
      -- Whoever booked just now knows.
      CONTINUE WHEN GREATEST(v.created_at, (v.metadata ->> 'rebooked_at')::timestamptz, (v.metadata ->> 'promoted_at')::timestamptz)
                    > v.start_time - interval '90 minutes';
      v_time := to_char(v.start_time AT TIME ZONE public.tenant_timezone(v.tenant_id), 'HH24:MI');
      PERFORM public.notice_add('class_soon', ARRAY[v.user_id], 'class_soon:' || v.id || ':' || extract(epoch FROM v.start_time)::bigint,
        v.tenant_id, v.member,
        CASE WHEN v.business = 'trainer' THEN 'Your session starts at ' ELSE 'Your class starts at ' END || v_time,
        CASE WHEN v.business = 'trainer' THEN 'جلستك تبدأ الساعة ' ELSE 'حصتك تبدأ الساعة ' END || v_time,
        v.name || ', ' || public.automation_business(v.tenant_id), v.name || '، ' || public.automation_business(v.tenant_id),
        jsonb_build_object('class', v.class, 'member', v.member), true);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'No reminder for booking %: %', v.id, SQLERRM;
    END;
  END LOOP;

  FOR v IN
    SELECT p.id, p.title, p.community_id, p.starts_at, c.name, array_agg(r.user_id) AS users
    FROM public.community_posts AS p
    JOIN public.communities AS c ON c.id = p.community_id
    JOIN public.community_rsvps AS r ON r.post_id = p.id AND r.status = 'going' AND r.created_at < p.starts_at - interval '90 minutes'
    WHERE p.kind = 'event' AND p.starts_at > now() AND p.starts_at <= now() + interval '1 hour' AND p.cancelled_at IS NULL
    GROUP BY p.id, c.name
  LOOP
    BEGIN
      PERFORM public.notice_add('event_soon', v.users, 'event_soon:' || v.id || ':' || extract(epoch FROM v.starts_at)::bigint, NULL, NULL,
        v.name, v.name, 'Starting within the hour: ' || v.title, 'تبدأ خلال ساعة: ' || v.title,
        jsonb_build_object('community', v.community_id, 'post', v.id), true);
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'No reminder for event %: %', v.id, SQLERRM;
    END;
  END LOOP;

  -- From 20:00 at the business. A gym's coach has their own classes, a personal trainer all.
  FOR v IN
    WITH busy AS (
      SELECT x.id, x.kind, public.tenant_timezone(x.id) AS zone
      FROM (SELECT DISTINCT t.id, t.kind FROM public.classes AS c JOIN public.tenants AS t ON t.id = c.tenant_id
            WHERE c.start_time > now() AND c.start_time < now() + interval '30 hours' AND c.status = 'scheduled') AS x
    ), evening AS (
      SELECT b.*, (now() AT TIME ZONE b.zone)::date + 1 AS day FROM busy AS b WHERE extract(hour FROM now() AT TIME ZONE b.zone) BETWEEN 20 AND 21
    )
    SELECT e.id AS tenant_id, e.kind AS business, e.day, e.zone, CASE WHEN e.kind = 'gym' THEN c.trainer_id END AS trainer,
           count(*) AS classes, min(c.start_time) AS first, (array_agg(c.name ORDER BY c.start_time, c.name))[1] AS name
    FROM evening AS e
    JOIN public.classes AS c ON c.tenant_id = e.id AND c.status = 'scheduled'
      AND c.start_time >= e.day::timestamp AT TIME ZONE e.zone AND c.start_time < (e.day + 1)::timestamp AT TIME ZONE e.zone
    GROUP BY e.id, e.kind, e.day, e.zone, CASE WHEN e.kind = 'gym' THEN c.trainer_id END
  LOOP
    BEGIN
      CONTINUE WHEN NOT public.is_tenant_entitled(v.tenant_id);
      v_time := to_char(v.first AT TIME ZONE v.zone, 'HH24:MI');
      PERFORM public.notice_add('day_ahead', public.notice_coach(v.tenant_id, v.trainer), 'day_ahead:' || v.day, v.tenant_id, NULL,
        'Tomorrow: ' || v.classes || CASE WHEN v.business = 'trainer' THEN ' session' ELSE ' class' END
          || CASE WHEN v.classes = 1 THEN '' WHEN v.business = 'trainer' THEN 's' ELSE 'es' END,
        CASE WHEN v.business = 'trainer' THEN 'جلسات الغد: ' ELSE 'حصص الغد: ' END || v.classes,
        CASE WHEN v.classes = 1 THEN 'At ' ELSE 'The first is at ' END || v_time || ': ' || v.name || '.',
        CASE WHEN v.classes = 1 THEN 'الساعة ' ELSE 'أولها الساعة ' END || v_time || ': ' || v.name || '.');
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'No evening summary for business %: %', v.tenant_id, SQLERRM;
    END;
  END LOOP;
END;
$$;

-- Someone who no longer works there keeps nothing about its clients.
CREATE FUNCTION public.notices_leave_with_job()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.app_notices AS n USING public.notice_kinds() AS k
  WHERE n.user_id = OLD.user_id AND n.tenant_id = OLD.tenant_id AND k.kind = n.kind AND k.side = 'business';
  RETURN NULL;
END;
$$;

CREATE TRIGGER memberships_notices_leave
  AFTER DELETE ON public.memberships
  FOR EACH ROW EXECUTE FUNCTION public.notices_leave_with_job();

-- ---------------------------------------------------------------------------
-- 6. The list, the phones and what is switched off
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.notice_me()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (SELECT auth.uid());
BEGIN
  IF v_user IS NULL OR public.from_ai_app() THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  RETURN v_user;
END;
$$;

-- What a person may see of their own notices now: on one side, or on both.
CREATE FUNCTION public.notices_of(p_user uuid, p_side text DEFAULT NULL)
RETURNS SETOF public.app_notices
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT n.*
  FROM public.app_notices AS n
  JOIN public.notice_kinds() AS k ON k.kind = n.kind
  LEFT JOIN public.notice_job(p_user) AS j ON true
  WHERE n.user_id = p_user AND (p_side IS NULL OR k.side = p_side)
    AND CASE WHEN k.side = 'customer' THEN true
             ELSE j.tenant_id = n.tenant_id AND j.rank >= k.min_rank
                  AND (k.needs IS NULL OR j.built_in OR k.needs && COALESCE(j.permissions, '{}'::text[])) END;
$$;

-- The list on one side ('customer' or 'business'), newest first. unread_all counts both, as
-- the number on the app's icon does.
CREATE FUNCTION public.my_notices(p_language text DEFAULT 'en', p_side text DEFAULT 'customer', p_limit integer DEFAULT 60)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.notice_me();
  v_ar boolean := COALESCE(p_language, 'en') = 'ar';
  v_side text := CASE WHEN p_side = 'business' THEN 'business' ELSE 'customer' END;
BEGIN
  RETURN (
    WITH mine AS (SELECT n.*, k.side FROM public.notices_of(v_user) AS n JOIN public.notice_kinds() AS k ON k.kind = n.kind)
    SELECT jsonb_build_object(
      'unread', (SELECT count(*) FROM mine WHERE mine.read_at IS NULL AND mine.side = v_side),
      'unread_all', (SELECT count(*) FROM mine WHERE mine.read_at IS NULL),
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', x.id, 'kind', x.kind, 'title', CASE WHEN v_ar THEN x.title_ar ELSE x.title_en END,
          'body', CASE WHEN v_ar THEN x.body_ar ELSE x.body_en END, 'member_id', x.member_id, 'about', x.about,
          -- Staff find someone by name on the dashboard.
          'member_name', CASE WHEN x.side = 'business' THEN (SELECT btrim(m.first_name || ' ' || COALESCE(m.last_name, '')) FROM public.members AS m WHERE m.id = x.member_id) END,
          'at', x.created_at, 'read', x.read_at IS NOT NULL) ORDER BY x.created_at DESC, x.id)
        FROM (SELECT * FROM mine WHERE mine.side = v_side ORDER BY mine.created_at DESC, mine.id
              LIMIT LEAST(GREATEST(COALESCE(p_limit, 60), 1), 200)) AS x), '[]'::jsonb)));
END;
$$;

-- How many are new on both sides: the number on the app's icon.
CREATE FUNCTION public.my_notices_unread()
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.notice_me();
BEGIN
  RETURN (SELECT count(*)::integer FROM public.notices_of(v_user) AS n WHERE n.read_at IS NULL);
END;
$$;

-- Marks some read, or all of them on one side (on both, without one). A message that is also
-- in the inbox is read there too.
CREATE FUNCTION public.my_notices_read(p_ids uuid[] DEFAULT NULL, p_side text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.notice_me();
  v_messages uuid[];
BEGIN
  WITH done AS (
    UPDATE public.app_notices AS n
    SET read_at = now(), push = CASE WHEN n.push = 'queued' THEN 'none' ELSE n.push END
    WHERE n.user_id = v_user AND n.read_at IS NULL AND (p_ids IS NULL OR n.id = ANY (p_ids))
      AND (p_side IS NULL OR EXISTS (SELECT 1 FROM public.notice_kinds() AS k WHERE k.kind = n.kind AND k.side = p_side))
    RETURNING n.kind, n.about
  )
  SELECT array_agg((done.about ->> 'message')::uuid) INTO v_messages FROM done WHERE done.kind = 'message' AND done.about ? 'message';
  UPDATE public.automation_deliveries AS d SET read_at = now()
  FROM public.members AS m
  WHERE d.id = ANY (v_messages) AND m.id = d.member_id AND m.user_id = v_user AND d.read_at IS NULL;
END;
$$;

-- The app says where this phone is reached: after somebody allowed notifications, and again
-- whenever it opens. A phone belongs to whoever is signed in on it now.
CREATE FUNCTION public.push_device_save(p_token text, p_language text, p_timezone text DEFAULT NULL, p_app_version text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.notice_me();
  v_token text := btrim(COALESCE(p_token, ''));
BEGIN
  IF length(v_token) > 200 OR v_token !~ '^Expo(nent)?PushToken\[[^\]\s]+\]$' THEN
    RAISE EXCEPTION 'This is not a phone''s address' USING ERRCODE = '22023';
  END IF;
  IF NOT public.check_rate_limit('push_device:' || v_user::text, 120, 3600) THEN
    RAISE EXCEPTION 'Too many attempts, try again later' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.push_devices AS d (token, user_id, language, timezone, app_version)
  VALUES (v_token, v_user, CASE WHEN p_language = 'ar' THEN 'ar' ELSE 'en' END, public.fitness_time_zone(p_timezone), left(NULLIF(btrim(p_app_version), ''), 40))
  ON CONFLICT (token) DO UPDATE
  SET user_id = EXCLUDED.user_id, language = EXCLUDED.language, timezone = EXCLUDED.timezone, app_version = EXCLUDED.app_version, seen_at = now();
  -- Ten phones is more than anybody has: the ones longest unseen go.
  DELETE FROM public.push_devices AS d
  WHERE d.user_id = v_user AND d.token NOT IN (
    SELECT k.token FROM public.push_devices AS k WHERE k.user_id = v_user ORDER BY k.seen_at DESC, k.token = v_token DESC, k.token LIMIT 10);
END;
$$;

-- Signing out, or switching notifications off in the app.
CREATE FUNCTION public.push_device_forget(p_token text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.notice_me();
BEGIN
  DELETE FROM public.push_devices AS d WHERE d.token = btrim(p_token) AND d.user_id = v_user;
END;
$$;

-- The groups this person can be sent, by side, and which they switched off. reached: what the
-- server sends does arrive on their phone; until then the app reminds them of classes itself.
CREATE FUNCTION public.push_settings()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.notice_me();
  v_muted text[] := COALESCE((SELECT s.muted FROM public.push_preferences AS s WHERE s.user_id = v_user), '{}'::text[]);
  v_tenant uuid := (SELECT j.tenant_id FROM public.notice_job(v_user) AS j);
BEGIN
  RETURN jsonb_build_object(
    'phones', (SELECT count(*) FROM public.push_devices AS d WHERE d.user_id = v_user),
    'reached', EXISTS (SELECT 1 FROM public.push_devices AS d WHERE d.user_id = v_user)
               AND EXISTS (SELECT 1 FROM public.push_status AS s WHERE s.problem IS NULL AND s.working_at > now() - interval '30 days')
               AND NOT EXISTS (SELECT 1 FROM public.platform_switches AS w WHERE w.key = 'notifications' AND NOT w.enabled),
    'categories', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('key', x.category, 'side', x.side, 'on', NOT x.category = ANY (v_muted)) ORDER BY x.place)
      FROM (SELECT k.category, k.side, min(k.place) AS place FROM (
              SELECT s.*, row_number() OVER () AS place FROM public.notice_kinds() AS s) AS k
            WHERE public.notice_allowed(v_user, k.kind, v_tenant) GROUP BY k.category, k.side) AS x), '[]'::jsonb));
END;
$$;

CREATE FUNCTION public.push_setting_save(p_category text, p_on boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := public.notice_me();
BEGIN
  IF p_on IS NULL OR NOT EXISTS (SELECT 1 FROM public.notice_kinds() AS k WHERE k.category = p_category) THEN
    RAISE EXCEPTION 'Unknown notification' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.push_preferences AS s (user_id, muted)
  VALUES (v_user, CASE WHEN p_on THEN '{}'::text[] ELSE ARRAY[p_category] END)
  ON CONFLICT (user_id) DO UPDATE
  SET muted = CASE WHEN p_on THEN array_remove(s.muted, p_category) ELSE array_append(array_remove(s.muted, p_category), p_category) END,
      updated_at = now();
  IF NOT p_on THEN
    UPDATE public.app_notices AS n SET push = 'none'
    FROM public.notice_kinds() AS k
    WHERE n.user_id = v_user AND n.push = 'queued' AND k.kind = n.kind AND k.category = p_category;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Sending: the job, and what the push-send Edge Function calls
-- ---------------------------------------------------------------------------
-- The Edge Functions that jobs call live side by side, so their addresses all come from the
-- alert job's setting (20270106090000_alert_job_address.sql): nothing new to configure, and
-- a copy of the database never calls production.
CREATE FUNCTION public.call_edge_job(p_name text)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_url text;
BEGIN
  IF p_name IS NULL OR p_name !~ '^[a-z-]+$' OR to_regclass('vault.decrypted_secrets') IS NULL THEN
    RETURN false;
  END IF;
  SELECT btrim(s.decrypted_secret) INTO v_url FROM vault.decrypted_secrets AS s WHERE s.name = 'platform_alerts_url';
  IF v_url IS NULL OR v_url !~ '^https?://[^[:space:]]+/platform-alerts/?$' THEN
    RETURN false;
  END IF;
  PERFORM net.http_post(
    url := regexp_replace(v_url, '/platform-alerts/?$', '/' || p_name),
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

-- The follow-ups' job calls its function the same way.
CREATE OR REPLACE FUNCTION public.automation_call_sender()
RETURNS boolean
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.call_edge_job('member-automations');
$$;

CREATE FUNCTION public.push_run()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.push_status AS s SET tidied_at = now() WHERE s.tidied_at IS NULL OR s.tidied_at < now() - interval '1 day';
  IF FOUND THEN
    DELETE FROM public.app_notices AS n WHERE n.created_at < now() - interval '60 days';
    -- The app says it is still there each time it opens.
    DELETE FROM public.push_devices AS d WHERE d.seen_at < now() - interval '270 days';
    -- This job alone would leave half a million lines a year behind.
    BEGIN
      IF to_regclass('cron.job_run_details') IS NOT NULL THEN
        EXECUTE 'DELETE FROM cron.job_run_details WHERE end_time < now() - interval ''14 days''';
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'push_run: the job history was not trimmed: %', SQLERRM;
    END;
  END IF;

  UPDATE public.push_status AS s SET timed_at = now() WHERE s.timed_at IS NULL OR s.timed_at < now() - interval '4 minutes 30 seconds';
  IF FOUND THEN
    BEGIN
      PERFORM public.notices_on_time();
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'push_run: no reminders this time: %', SQLERRM;
    END;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.app_notices AS n WHERE n.push = 'queued' AND n.send_after <= now())
     AND NOT EXISTS (SELECT 1 FROM public.push_tickets AS t CROSS JOIN public.push_status AS s
                     WHERE t.created_at < now() - interval '15 minutes'
                       AND (s.receipts_at IS NULL OR s.receipts_at < now() - interval '10 minutes')) THEN
    RETURN false;
  END IF;
  RETURN public.call_edge_job('push-send');
END;
$$;

COMMENT ON FUNCTION public.push_run() IS
  'Raises what comes round by itself, calls the push-send function when a notice or a receipt is waiting, and tidies up once a day. Run every minute by pg_cron.';

-- The next notifications, one for each phone. Only the service role.
CREATE FUNCTION public.push_claim(p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_ids uuid[];
BEGIN
  UPDATE public.push_status AS s SET seen_at = now();
  UPDATE public.app_notices AS n SET push = 'failed', error = 'It is not known whether this was sent.'
  WHERE n.push = 'sending' AND n.claimed_at < now() - interval '10 minutes';
  UPDATE public.app_notices AS n SET push = 'late' WHERE n.push = 'queued' AND n.created_at < now() - interval '24 hours';
  -- Paused: what is waiting goes when it is on again, unless it is old news by then.
  IF NOT public.feature_is_on('notifications') THEN
    RETURN '[]'::jsonb;
  END IF;

  SELECT array_agg(x.id) INTO v_ids FROM (
    SELECT n.id FROM public.app_notices AS n
    WHERE n.push = 'queued' AND n.send_after <= now()
    ORDER BY n.send_after, n.created_at, n.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500)
    FOR UPDATE SKIP LOCKED
  ) AS x;
  -- Read already, no longer theirs to see, or no phone left to send it to.
  UPDATE public.app_notices AS n SET push = 'none'
  WHERE n.id = ANY (v_ids)
    AND (n.read_at IS NOT NULL OR NOT public.notice_allowed(n.user_id, n.kind, n.tenant_id)
         OR NOT EXISTS (SELECT 1 FROM public.push_devices AS d WHERE d.user_id = n.user_id));
  UPDATE public.app_notices AS n SET push = 'sending', claimed_at = now(), attempts = n.attempts + 1
  WHERE n.id = ANY (v_ids) AND n.push = 'queued';

  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'notice', n.id, 'token', d.token, 'kind', n.kind, 'about', n.about, 'member', n.member_id,
      'title', CASE WHEN d.language = 'ar' THEN n.title_ar ELSE n.title_en END,
      'body', CASE WHEN d.language = 'ar' THEN n.body_ar ELSE n.body_en END,
      'badge', u.unread) ORDER BY n.send_after, n.created_at, n.id, d.token)
    FROM public.app_notices AS n
    JOIN public.push_devices AS d ON d.user_id = n.user_id
    JOIN (SELECT w.user_id, (SELECT count(*) FROM public.notices_of(w.user_id) AS o WHERE o.read_at IS NULL) AS unread
          FROM (SELECT DISTINCT q.user_id FROM public.app_notices AS q WHERE q.id = ANY (v_ids) AND q.push = 'sending') AS w) AS u ON u.user_id = n.user_id
    WHERE n.id = ANY (v_ids) AND n.push = 'sending'), '[]'::jsonb);
END;
$$;

-- How each went, as [{notice, token, outcome, ticket, error}]:
--   sent    Expo took it; the ticket asks later what became of it
--   gone    this phone no longer has the app
--   failed  it never will go
--   later   it was not taken (the service is busy or down), so it waits and is tried again
CREATE FUNCTION public.push_report(p_results jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF jsonb_typeof(p_results) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'A list of results is needed' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.push_tickets (ticket, token)
  SELECT DISTINCT ON (r ->> 'ticket') r ->> 'ticket', r ->> 'token'
  FROM jsonb_array_elements(p_results) AS r JOIN public.push_devices AS d ON d.token = r ->> 'token'
  WHERE r ->> 'outcome' = 'sent' AND length(r ->> 'ticket') BETWEEN 1 AND 100
  ON CONFLICT (ticket) DO NOTHING;
  DELETE FROM public.push_devices AS d USING jsonb_array_elements(p_results) AS r WHERE r ->> 'outcome' = 'gone' AND d.token = r ->> 'token';

  UPDATE public.app_notices AS n
  SET push = CASE WHEN x.sent THEN 'sent' WHEN x.later THEN 'queued' ELSE 'failed' END,
      pushed_at = CASE WHEN x.sent THEN now() END,
      send_after = CASE WHEN x.later AND NOT x.sent THEN now() + make_interval(mins => LEAST(n.attempts, 15)) ELSE n.send_after END,
      error = CASE WHEN x.sent THEN NULL ELSE left(x.error, 300) END
  FROM (
    SELECT (r ->> 'notice')::uuid AS id, bool_or(r ->> 'outcome' = 'sent') AS sent, bool_or(r ->> 'outcome' = 'later') AS later, max(r ->> 'error') AS error
    FROM jsonb_array_elements(p_results) AS r GROUP BY 1
  ) AS x
  WHERE n.id = x.id AND n.push = 'sending';
END;
$$;

-- Something that keeps everyone's from going out, for the owner console; NULL: Apple took one.
CREATE FUNCTION public.push_problem(p_problem text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.push_status AS s
  SET problem = left(NULLIF(btrim(p_problem), ''), 300), problem_at = CASE WHEN NULLIF(btrim(p_problem), '') IS NOT NULL THEN now() END,
      working_at = CASE WHEN NULLIF(btrim(p_problem), '') IS NULL THEN now() ELSE s.working_at END;
$$;

-- Tickets Expo can answer for by now. It keeps the answers for a day.
CREATE FUNCTION public.push_receipts_due(p_limit integer DEFAULT 300)
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.push_tickets AS t WHERE t.created_at < now() - interval '23 hours';
  UPDATE public.push_status AS s SET receipts_at = now() WHERE s.receipts_at IS NULL OR s.receipts_at < now() - interval '10 minutes';
  IF NOT FOUND THEN
    RETURN '{}'::text[];
  END IF;
  RETURN COALESCE((
    SELECT array_agg(x.ticket) FROM (
      SELECT t.ticket FROM public.push_tickets AS t WHERE t.created_at < now() - interval '15 minutes'
      ORDER BY t.created_at, t.ticket LIMIT LEAST(GREATEST(COALESCE(p_limit, 300), 1), 300)) AS x), '{}'::text[]);
END;
$$;

-- [{ticket, gone}]: answered for, so the ticket goes, and the phone too when it is gone.
CREATE FUNCTION public.push_receipts_report(p_results jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF jsonb_typeof(p_results) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'A list of results is needed' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.push_devices AS d USING public.push_tickets AS t, jsonb_array_elements(p_results) AS r
  WHERE t.ticket = r ->> 'ticket' AND (r ->> 'gone')::boolean AND d.token = t.token;
  DELETE FROM public.push_tickets AS t USING jsonb_array_elements(p_results) AS r WHERE t.ticket = r ->> 'ticket';
END;
$$;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions AS ae WHERE ae.name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron is not available here: run select public.push_run() from another scheduler';
    RETURN;
  END IF;
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.unschedule(j.jobid) FROM cron.job AS j WHERE j.jobname = 'push-notifications';
  PERFORM cron.schedule('push-notifications', '* * * * *', 'select public.push_run()');
END
$do$;

-- ---------------------------------------------------------------------------
-- 8. The customer's own copy
-- ---------------------------------------------------------------------------
-- portal_export() asks this for what newer parts of the product keep about somebody, so a
-- new part adds a few lines here instead of repeating the whole function.
CREATE FUNCTION public.portal_export_more(p_user uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'notifications', jsonb_build_object(
      'phones', COALESCE((SELECT jsonb_agg(jsonb_build_object('language', d.language, 'time_zone', d.timezone, 'app_version', d.app_version,
                                                              'added_at', d.created_at, 'last_seen_at', d.seen_at) ORDER BY d.created_at)
                          FROM public.push_devices AS d WHERE d.user_id = p_user), '[]'::jsonb),
      'switched_off', COALESCE((SELECT to_jsonb(s.muted) FROM public.push_preferences AS s WHERE s.user_id = p_user), '[]'::jsonb),
      'received', COALESCE((SELECT jsonb_agg(jsonb_build_object('title', n.title_en, 'text', n.body_en, 'at', n.created_at, 'read_at', n.read_at,
                                                                'sent_to_phone', n.push = 'sent') ORDER BY n.created_at)
                            FROM public.notices_of(p_user) AS n), '[]'::jsonb)));
$$;

-- Unchanged but for the last line (portal_export_more).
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
                                          'purchased_at', e.purchased_at, 'expires_at', e.expires_at,
                                          'billing_period', e.billing_period, 'free_trial', e.is_trial,
                                          'cancel_at', e.cancel_at))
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
  ) || public.portal_export_more(v_user);
END;
$function$;

-- ---------------------------------------------------------------------------
-- 9. Who may call what
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.notice_kinds() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_job(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_allowed(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_staff(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_coach(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_person(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_when(uuid, timestamptz, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_send_after(uuid, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_add(text, uuid[], text, uuid, uuid, text, text, text, text, jsonb, boolean, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_take_back(text[], uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_dealt_with(uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_from_message() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_from_booking() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_from_class_time() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_from_programme() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_from_programme_day() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_from_goal() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_from_join_request() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_from_membership_request() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_from_lead() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_from_form() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_from_link() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_from_task() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_from_post() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_from_rsvp() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_from_free_tracking() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notices_on_time() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.notices_leave_with_job() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notice_me() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.notices_of(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.my_notices(text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.my_notices_unread() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.my_notices_read(uuid[], text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_device_save(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_device_forget(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_settings() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_setting_save(text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.call_edge_job(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.automation_call_sender() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.push_run() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.push_claim(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_report(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_problem(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_receipts_due(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.push_receipts_report(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_export_more(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_export() FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.my_notices(text, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_notices_unread() TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_notices_read(uuid[], text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.push_device_save(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.push_device_forget(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.push_settings() TO authenticated;
GRANT EXECUTE ON FUNCTION public.push_setting_save(text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.push_claim(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.push_report(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.push_problem(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.push_receipts_due(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.push_receipts_report(jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.portal_export() TO authenticated;

COMMIT;
