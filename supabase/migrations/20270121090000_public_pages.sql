-- Public pages: a page on the web for every gym and personal trainer, mtdrb.net/go/<name>,
-- to put in an Instagram bio, on a poster or in a WhatsApp chat.
--
--   * It shows what the business wrote for the marketplace (name, photos, plans, rating) and,
--     when an admin says so, a WhatsApp number, an Instagram account, a gym's group classes of
--     the week and its locations. Everything public_page() returns is public: never a member,
--     an invoice, a member of staff's surname or contact details nobody chose to show.
--   * A page can be on without the business being in the marketplace: then only people with the
--     link find it, and it asks search engines to leave it out. Publishing the listing makes
--     the page; "off" stays off.
--   * business_links holds the names. An old name goes on opening the page, because it is on
--     printed codes and in chats, and nobody else can take it while the business exists.
--   * public_enquiry() lets anyone ask about joining, with no account. It becomes a lead, like
--     one written down at the desk, and whoever looks after leads is told. The person who wrote
--     never learns whether they were on the list already.
--   * business_page_days counts visits, taps on the contact buttons and enquiries by day and by
--     where people came from. No address, device or person is kept: a visitor is counted by
--     their own browser at most once a day.
--
-- The tables are closed: everything goes through the functions here.
-- See DEPLOYMENT.md, "Public pages".

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. What is kept
-- ---------------------------------------------------------------------------
CREATE TABLE public.business_pages (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants (id) ON DELETE CASCADE,
  page_on boolean NOT NULL DEFAULT true,
  -- Digits with the country code, as WhatsApp's links take them.
  whatsapp text CHECK (whatsapp ~ '^[1-9][0-9]{9,14}$'),
  -- The account's name, without the @.
  instagram text CHECK (instagram ~ '^[a-z0-9._]{1,30}$'),
  -- For a gym: its group classes of the next week, and its locations with address and hours.
  show_classes boolean NOT NULL DEFAULT false,
  show_locations boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.business_links (
  handle text PRIMARY KEY CHECK (length(handle) BETWEEN 3 AND 30 AND handle ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  -- The one it shares now. The others still open the same page.
  is_current boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX business_links_tenant_idx ON public.business_links (tenant_id);
CREATE UNIQUE INDEX business_links_current_idx ON public.business_links (tenant_id) WHERE is_current;

CREATE TABLE public.business_page_days (
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  -- The day where the business is.
  day date NOT NULL,
  source text NOT NULL CHECK (source IN ('direct', 'qr', 'instagram', 'whatsapp', 'google', 'tiktok', 'snapchat', 'facebook', 'x', 'discover', 'app', 'other')),
  views integer NOT NULL DEFAULT 0,
  contacts integer NOT NULL DEFAULT 0,
  enquiries integer NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, day, source)
);

ALTER TABLE public.business_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.business_page_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_pages, public.business_links, public.business_page_days FROM PUBLIC, anon, authenticated;

-- What somebody wrote on the page. "note" stays the business's own.
ALTER TABLE public.leads
  ADD COLUMN message text CHECK (length(message) <= 1000),
  ADD COLUMN from_page boolean NOT NULL DEFAULT false,
  ADD COLUMN class_id uuid REFERENCES public.classes (id) ON DELETE SET NULL;
CREATE INDEX leads_class_idx ON public.leads (class_id);

-- The owner can pause every page at once.
ALTER TABLE public.platform_switches DROP CONSTRAINT platform_switches_key_check;
ALTER TABLE public.platform_switches ADD CONSTRAINT platform_switches_key_check
  CHECK (key IN ('gym_signups', 'trainer_signups', 'marketplace', 'communities', 'ai_connector', 'reminders', 'notifications', 'public_pages'));
INSERT INTO public.platform_switches (key) VALUES ('public_pages');

-- ---------------------------------------------------------------------------
-- 2. Names
-- ---------------------------------------------------------------------------
-- Names that would look like MTDRB's own, or like a part of the website.
CREATE FUNCTION public.page_name_reserved(p_name text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT strpos(p_name, 'mtdrb') > 0 OR strpos(p_name, 'newmux') > 0 OR p_name = ANY (ARRAY[
    'about', 'account', 'admin', 'administrator', 'api', 'app', 'apple', 'apps', 'billing', 'blog', 'coach', 'coaches', 'contact',
    'dashboard', 'discover', 'download', 'explore', 'free', 'go', 'google', 'gym', 'gyms', 'help', 'home', 'instagram', 'invite', 'join',
    'legal', 'login', 'marketplace', 'members', 'null', 'official', 'owner', 'pay', 'payment', 'payments', 'personal-trainer', 'press',
    'pricing', 'privacy', 'refund', 'register', 'robots', 'search', 'security', 'settings', 'signin', 'signup', 'sitemap', 'staff',
    'status', 'subscribe', 'superadmin', 'support', 'system', 'team', 'terms', 'test', 'trainer', 'trainers', 'undefined', 'verify',
    'whatsapp', 'www']);
$$;

-- A business's name as an address: "Gold's Gym" is golds-gym, "نادي القوة" is nady-alqwa.
CREATE FUNCTION public.page_slug(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT NULLIF(btrim(left(btrim(regexp_replace(
    translate(
      replace(replace(replace(replace(replace(replace(
        regexp_replace(lower(COALESCE(p_name, '')), E'[\u064B-\u0652\u0640''’‘`´]', '', 'g'),
        'ث', 'th'), 'خ', 'kh'), 'ذ', 'dh'), 'ش', 'sh'), 'غ', 'gh'), 'چ', 'ch'),
      'ابتجحدرزسصضطظعفقكلمنهويىةآأإؤئپڤگáàâäãåçéèêëíìîïñóòôöõúùûüýÿ',
      'abtjhdrzssdtzafqklmnhwyaaaaiwypvgaaaaaaceeeeiiiinooooouuuuyy'),
    '[^a-z0-9]+', '-', 'g'), '-'), 30), '-'), '');
$$;

-- A free name for this business: its own, then with its city, then with a number.
CREATE FUNCTION public.page_free_name(p_tenant uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_word text;
  v_base text;
  v_city text;
  v_end text;
  v_try text;
BEGIN
  SELECT CASE WHEN t.kind = 'trainer' THEN 'coach' ELSE 'gym' END, public.page_slug(t.name), public.page_slug(p.city)
  INTO v_word, v_base, v_city
  FROM public.tenants AS t LEFT JOIN public.marketplace_profiles AS p ON p.tenant_id = t.id WHERE t.id = p_tenant;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  FOR v_end IN
    SELECT e.w FROM unnest(ARRAY['', '-' || v_city, '-' || v_word] || ARRAY(SELECT '-' || g.n FROM generate_series(2, 40) AS g (n))) WITH ORDINALITY AS e (w, n)
    WHERE e.w IS NOT NULL ORDER BY e.n
  LOOP
    v_try := rtrim(left(v_base, 30 - length(v_end)), '-') || v_end;
    IF length(v_try) BETWEEN 3 AND 30 AND NOT public.page_name_reserved(v_try)
       AND NOT EXISTS (SELECT 1 FROM public.business_links AS l WHERE l.handle = v_try) THEN
      RETURN v_try;
    END IF;
  END LOOP;
  -- No letters to go by, or everything near it is taken.
  RETURN v_word || '-' || substr(md5(p_tenant::text), 1, 8);
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Whether a page can be seen
-- ---------------------------------------------------------------------------
-- none, hidden (by MTDRB), paused (every page), no_plan, off or live.
CREATE FUNCTION public.page_state(p_tenant uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p.tenant_id IS NULL THEN 'none'
    WHEN EXISTS (SELECT 1 FROM public.platform_suspensions AS s WHERE s.tenant_id = p_tenant)
      OR EXISTS (SELECT 1 FROM public.marketplace_blocks AS b WHERE b.tenant_id = p_tenant) THEN 'hidden'
    WHEN NOT public.feature_is_on('public_pages') THEN 'paused'
    WHEN NOT public.is_tenant_entitled(p_tenant) THEN 'no_plan'
    WHEN NOT p.page_on THEN 'off'
    ELSE 'live'
  END
  FROM (SELECT p_tenant AS id) AS x LEFT JOIN public.business_pages AS p ON p.tenant_id = x.id;
$$;

CREATE FUNCTION public.page_start(p_tenant uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.business_pages (tenant_id) VALUES (p_tenant) ON CONFLICT (tenant_id) DO NOTHING;
  -- Two businesses of one name at the same moment: the second takes the next free one.
  FOR i IN 1..5 LOOP
    EXIT WHEN EXISTS (SELECT 1 FROM public.business_links AS l WHERE l.tenant_id = p_tenant);
    INSERT INTO public.business_links (handle, tenant_id) VALUES (public.page_free_name(p_tenant), p_tenant) ON CONFLICT DO NOTHING;
  END LOOP;
END;
$$;

-- Showing up in the marketplace comes with a page.
CREATE FUNCTION public.page_from_listing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.page_start(NEW.tenant_id);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'No page for %: %', NEW.tenant_id, SQLERRM;
  RETURN NULL;
END;
$$;
CREATE TRIGGER marketplace_profiles_page_new AFTER INSERT ON public.marketplace_profiles
  FOR EACH ROW WHEN (NEW.published) EXECUTE FUNCTION public.page_from_listing();
CREATE TRIGGER marketplace_profiles_page_published AFTER UPDATE OF published ON public.marketplace_profiles
  FOR EACH ROW WHEN (NEW.published AND NOT OLD.published) EXECUTE FUNCTION public.page_from_listing();

-- ---------------------------------------------------------------------------
-- 4. The page itself, for anyone
-- ---------------------------------------------------------------------------
-- NULL for a name nobody has and for a page that cannot be seen, alike.
CREATE FUNCTION public.public_page(p_handle text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_t public.tenants;
  v_page public.business_pages;
  v_p public.marketplace_profiles;
  v_currency text;
  v_zone text;
  v_stats record;
  v_plans jsonb := '[]'::jsonb;
  v_min numeric;
  v_team jsonb := '[]'::jsonb;
  v_classes jsonb := '[]'::jsonb;
  v_places jsonb := '[]'::jsonb;
BEGIN
  SELECT l.tenant_id INTO v_id FROM public.business_links AS l WHERE l.handle = lower(btrim(left(p_handle, 60)));
  IF v_id IS NULL OR public.page_state(v_id) <> 'live' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_t FROM public.tenants AS t WHERE t.id = v_id;
  SELECT * INTO v_page FROM public.business_pages AS p WHERE p.tenant_id = v_id;
  -- No row when it has a page but never filled in a listing.
  SELECT * INTO v_p FROM public.marketplace_profiles AS p WHERE p.tenant_id = v_id;
  SELECT g.currency, public.fitness_time_zone(g.metadata #>> '{general,timezone}') INTO v_currency, v_zone
  FROM public.gym_settings AS g WHERE g.tenant_id = v_id;
  SELECT * INTO v_stats FROM public.marketplace_rating_stats(v_id);

  IF COALESCE(v_p.show_plans, true) THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'description', x.description, 'price', x.price, 'duration_days', x.duration)
                              ORDER BY x.price, x.name), '[]'::jsonb), min(x.price)
    INTO v_plans, v_min
    FROM (SELECT * FROM public.plans AS pl WHERE pl.tenant_id = v_id AND pl.status = 'active' ORDER BY pl.price, pl.name LIMIT 40) AS x;
  END IF;

  IF v_t.kind = 'gym' THEN
    -- First names and specialties, as in the marketplace.
    SELECT COALESCE(jsonb_agg(jsonb_build_object('first_name', x.first_name, 'specialties', x.specialties) ORDER BY x.first_name), '[]'::jsonb)
    INTO v_team
    FROM (SELECT * FROM public.trainers AS tr WHERE tr.tenant_id = v_id AND tr.status = 'active' ORDER BY tr.first_name LIMIT 24) AS x;

    -- Group classes only: a one-to-one session is somebody's own.
    IF v_page.show_classes THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'starts_at', x.start_time, 'ends_at', x.end_time,
                                                   'coach', x.coach, 'full', x.is_full) ORDER BY x.start_time, x.name), '[]'::jsonb)
      INTO v_classes
      FROM (
        SELECT c.id, c.name, c.start_time, c.end_time, tr.first_name AS coach, public.class_places_taken(c.id) >= c.capacity AS is_full
        FROM public.classes AS c LEFT JOIN public.trainers AS tr ON tr.id = c.trainer_id
        WHERE c.tenant_id = v_id AND c.status = 'scheduled' AND c.capacity > 1
          AND c.start_time > now() AND c.start_time < now() + interval '7 days'
        ORDER BY c.start_time, c.name LIMIT 80) AS x;
    END IF;

    IF v_page.show_locations THEN
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'name', x.name, 'address', NULLIF(btrim(COALESCE(x.address, '')), ''),
          'hours', (
            SELECT jsonb_object_agg(d.day, CASE WHEN (h.v ->> 'is_open') = 'true' AND h.v ->> 'open_time' ~ '^\d\d:\d\d$' AND h.v ->> 'close_time' ~ '^\d\d:\d\d$'
                                                THEN jsonb_build_object('open', h.v ->> 'open_time', 'close', h.v ->> 'close_time') END)
            FROM unnest(ARRAY['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']) AS d (day)
            CROSS JOIN LATERAL (SELECT x.metadata -> 'business_hours' -> d.day AS v) AS h
            WHERE jsonb_typeof(x.metadata -> 'business_hours') = 'object')
        ) ORDER BY x.name), '[]'::jsonb)
      INTO v_places
      FROM (SELECT * FROM public.branches AS b WHERE b.tenant_id = v_id AND COALESCE(b.is_active, true) ORDER BY b.name LIMIT 20) AS x;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'handle', (SELECT l.handle FROM public.business_links AS l WHERE l.tenant_id = v_id AND l.is_current),
    'tenant_id', v_id,
    -- Also in the marketplace: search engines may list it, and MTDRB Go can open it.
    'listed', public.marketplace_is_listed(v_id),
    'kind', v_t.kind,
    'name', v_t.name,
    'headline', v_p.headline,
    'bio', v_p.bio,
    'city', v_p.city,
    'country_code', v_p.country_code,
    'specialties', to_jsonb(COALESCE(v_p.specialties, '{}'::text[])),
    'languages', to_jsonb(COALESCE(v_p.languages, '{}'::text[])),
    'price_from', COALESCE(v_p.price_from, v_min),
    'currency', COALESCE(v_p.currency, v_currency),
    'offers_in_person', COALESCE(v_p.offers_in_person, true),
    'offers_online', COALESCE(v_p.offers_online, false),
    'accepting', COALESCE(v_p.accepting_clients, true),
    'cover_path', v_p.cover_path,
    'logo_path', v_p.logo_path,
    'offer', v_p.offer,
    'rating_avg', v_stats.rating_avg,
    'rating_count', v_stats.rating_count,
    'whatsapp', v_page.whatsapp,
    'instagram', v_page.instagram,
    'plans', v_plans,
    'team', v_team,
    'classes', v_classes,
    'locations', v_places,
    'time_zone', COALESCE(v_zone, public.fitness_time_zone(NULL)));
END;
$$;

-- Everyone in the marketplace who has a page, for the directory on the web.
CREATE FUNCTION public.page_directory(p_query text DEFAULT NULL, p_kind text DEFAULT NULL, p_country text DEFAULT NULL, p_city text DEFAULT NULL,
                                      p_sort text DEFAULT 'recommended', p_offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH found AS (
    SELECT s.*, row_number() OVER () AS n
    FROM public.marketplace_search(p_query, p_kind, p_country, p_city, NULL, NULL, 25, p_offset, p_sort, NULL) AS s
  )
  SELECT jsonb_build_object(
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'handle', l.handle, 'kind', f.kind, 'name', f.name, 'headline', f.headline, 'city', f.city, 'country_code', f.country_code,
        'specialties', to_jsonb(f.specialties), 'price_from', f.price_from, 'currency', f.currency, 'offers_online', f.offers_online,
        'cover_path', f.cover_path, 'logo_path', f.logo_path, 'offer', f.offer, 'rating_avg', f.rating_avg, 'rating_count', f.rating_count) ORDER BY f.n)
      FROM found AS f JOIN public.business_links AS l ON l.tenant_id = f.tenant_id AND l.is_current
      WHERE f.n <= 24 AND public.page_state(f.tenant_id) = 'live'), '[]'::jsonb),
    -- Where the next ones start, if there are any (marketplace_search() stops at a thousand).
    'next', (SELECT GREATEST(COALESCE(p_offset, 0), 0) + 24 FROM found AS f WHERE f.n = 25 AND COALESCE(p_offset, 0) + 24 <= 1000));
$$;

-- For the sitemap: the pages search engines may list.
CREATE FUNCTION public.page_handles()
RETURNS TABLE (handle text, updated_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT l.handle, GREATEST(g.updated_at, p.updated_at)
  FROM public.business_links AS l
  JOIN public.business_pages AS g ON g.tenant_id = l.tenant_id AND g.page_on
  JOIN public.marketplace_profiles AS p ON p.tenant_id = l.tenant_id AND p.published
  WHERE l.is_current AND public.page_state(l.tenant_id) = 'live' AND public.marketplace_is_listed(l.tenant_id)
  ORDER BY 2 DESC, 1
  LIMIT 5000;
$$;

-- ---------------------------------------------------------------------------
-- 5. Visits and enquiries
-- ---------------------------------------------------------------------------
-- Which caller this is, for limits only: a hash that changes every day, never the address.
CREATE FUNCTION public.page_caller()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT substr(encode(extensions.digest(
           COALESCE(h.v ->> 'cf-connecting-ip', btrim(split_part(h.v ->> 'x-forwarded-for', ',', 1)), '') || '|' || current_date::text, 'sha256'), 'hex'), 1, 24)
  FROM (SELECT NULLIF(current_setting('request.headers', true), '')::jsonb AS v) AS h;
$$;

CREATE FUNCTION public.page_source(p_source text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_source IS NULL OR btrim(p_source) = '' THEN 'direct'
    WHEN lower(btrim(p_source)) = ANY (ARRAY['direct', 'qr', 'instagram', 'whatsapp', 'google', 'tiktok', 'snapchat', 'facebook', 'x', 'discover', 'app']) THEN lower(btrim(p_source))
    ELSE 'other'
  END;
$$;

CREATE FUNCTION public.page_count(p_tenant uuid, p_source text, p_views integer, p_contacts integer, p_enquiries integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_day date := public.attendance_local_date(p_tenant, now());
  v_new boolean;
BEGIN
  INSERT INTO public.business_page_days AS d (tenant_id, day, source, views, contacts, enquiries)
  VALUES (p_tenant, v_day, public.page_source(p_source), p_views, p_contacts, p_enquiries)
  ON CONFLICT (tenant_id, day, source) DO UPDATE
    SET views = d.views + EXCLUDED.views, contacts = d.contacts + EXCLUDED.contacts, enquiries = d.enquiries + EXCLUDED.enquiries
  RETURNING d.xmax = 0 INTO v_new;
  -- A year is kept, for comparing with the same month last year.
  IF v_new THEN
    DELETE FROM public.business_page_days AS d WHERE d.tenant_id = p_tenant AND d.day < v_day - 400;
  END IF;
END;
$$;

-- Counted by the page itself: once a day per browser, and once for each tap on a contact button.
CREATE FUNCTION public.public_page_seen(p_handle text, p_source text DEFAULT NULL, p_contact boolean DEFAULT false)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_contact integer := CASE WHEN COALESCE(p_contact, false) THEN 1 ELSE 0 END;
BEGIN
  SELECT l.tenant_id INTO v_id FROM public.business_links AS l WHERE l.handle = lower(btrim(left(p_handle, 60)));
  IF v_id IS NULL OR public.page_state(v_id) <> 'live' THEN
    RETURN;
  END IF;
  -- Somebody who works there is not a visitor.
  IF public.get_user_tenant_id() = v_id THEN
    RETURN;
  END IF;
  IF NOT public.check_rate_limit('page_seen:' || public.page_caller() || ':' || v_id, 60, 3600) THEN
    RETURN;
  END IF;
  PERFORM public.page_count(v_id, p_source, 1 - v_contact, v_contact, 0);
END;
$$;

CREATE FUNCTION public.public_enquiry(p_handle text, p_name text, p_phone text DEFAULT NULL, p_email text DEFAULT NULL, p_plan_id uuid DEFAULT NULL,
                                      p_class_id uuid DEFAULT NULL, p_message text DEFAULT NULL, p_source text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id uuid;
  v_page jsonb;
  v_name text := btrim(regexp_replace(COALESCE(p_name, ''), '[[:cntrl:][:space:]]+', ' ', 'g'));
  v_first text := split_part(v_name, ' ', 1);
  v_last text := btrim(substr(v_name, length(split_part(v_name, ' ', 1)) + 1));
  -- Typed on an Arabic keyboard: the call and WhatsApp links need 0 to 9.
  v_phone text := NULLIF(btrim(translate(COALESCE(p_phone, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789')), '');
  v_email text := NULLIF(lower(btrim(COALESCE(p_email, ''))), '');
  v_message text := NULLIF(btrim(regexp_replace(COALESCE(p_message, ''), E'[\\x01-\\x09\\x0b-\\x1f\\x7f]+', ' ', 'g')), '');
  v_source text := public.page_source(p_source);
  v_lead uuid;
BEGIN
  SELECT l.tenant_id INTO v_id FROM public.business_links AS l WHERE l.handle = lower(btrim(left(p_handle, 60)));
  IF v_id IS NULL OR public.page_state(v_id) <> 'live' THEN
    RAISE EXCEPTION 'This page is not available' USING ERRCODE = 'P0002', HINT = 'page_gone';
  END IF;
  IF NOT COALESCE((SELECT p.accepting_clients FROM public.marketplace_profiles AS p WHERE p.tenant_id = v_id), true) THEN
    RAISE EXCEPTION 'Not taking new people right now' USING ERRCODE = '55000', HINT = 'page_closed';
  END IF;
  IF length(v_first) NOT BETWEEN 1 AND 80 OR length(v_last) > 80 OR v_name ~* '(://|www\.|@)' THEN
    RAISE EXCEPTION 'A name is needed' USING ERRCODE = '22023', HINT = 'lead_name';
  END IF;
  IF v_phone IS NULL AND v_email IS NULL THEN
    RAISE EXCEPTION 'A phone number or an email address is needed' USING ERRCODE = '22023', HINT = 'lead_contact';
  END IF;
  IF v_phone IS NOT NULL AND (v_phone !~ '^[0-9+() ./-]{7,40}$' OR length(COALESCE(public.phone_key(v_phone), '')) < 7) THEN
    RAISE EXCEPTION 'This phone number is not complete' USING ERRCODE = '22023', HINT = 'lead_phone';
  END IF;
  IF v_email IS NOT NULL AND (length(v_email) > 200 OR v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$') THEN
    RAISE EXCEPTION 'This email address is not complete' USING ERRCODE = '22023', HINT = 'lead_email';
  END IF;
  IF length(v_message) > 500 THEN
    RAISE EXCEPTION 'The message is too long' USING ERRCODE = '22023', HINT = 'lead_note';
  END IF;
  -- What nearly every machine that fills in forms writes, and a person asking about a class does not.
  IF v_message ~* '(://|www\.)' THEN
    RAISE EXCEPTION 'Please send the message without links' USING ERRCODE = '22023', HINT = 'page_links';
  END IF;
  -- Only what the page itself offers.
  v_page := public.public_page(p_handle);
  IF p_plan_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_page -> 'plans') AS x WHERE x ->> 'id' = p_plan_id::text) THEN
    RAISE EXCEPTION 'Plan not found' USING ERRCODE = 'P0002', HINT = 'page_choice';
  END IF;
  IF p_class_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_page -> 'classes') AS x WHERE x ->> 'id' = p_class_id::text) THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'P0002', HINT = 'page_choice';
  END IF;
  -- Many phones share one address on a mobile network, so the first limit is a loose one.
  IF NOT public.check_rate_limit('enquiry:' || public.page_caller(), 20, 3600)
     OR NOT public.check_rate_limit('enquiry_to:' || v_id, 60, 3600)
     OR NOT public.check_rate_limit('enquiry_day:' || v_id, 300, 86400) THEN
    RAISE EXCEPTION 'Too many messages at once, try again later' USING ERRCODE = '54000', HINT = 'page_busy';
  END IF;

  -- The same lock as lead_save(): one open entry per person.
  PERFORM pg_advisory_xact_lock(hashtextextended('leads:' || v_id::text, 0));
  SELECT l.id INTO v_lead FROM public.leads AS l
  WHERE l.tenant_id = v_id AND l.closed_at IS NULL AND (l.email = v_email OR public.phone_key(l.phone) = public.phone_key(v_phone))
  ORDER BY l.created_at LIMIT 1;
  IF v_lead IS NOT NULL THEN
    -- They wrote again: today's to answer. How to reach them is not changed, because nobody
    -- has shown that it is the same person.
    UPDATE public.leads AS l
    SET message = left(concat_ws(E'\n', v_message, l.message), 1000), plan_id = COALESCE(p_plan_id, l.plan_id), class_id = COALESCE(p_class_id, l.class_id),
        next_on = public.attendance_local_date(v_id, now()), updated_at = now()
    WHERE l.id = v_lead;
  ELSE
    INSERT INTO public.leads (tenant_id, first_name, last_name, phone, email, source, plan_id, class_id, message, from_page)
    VALUES (v_id, v_first, v_last, v_phone, v_email,
            CASE WHEN v_source IN ('instagram', 'tiktok', 'snapchat', 'google', 'whatsapp') THEN v_source ELSE 'website' END,
            p_plan_id, p_class_id, v_message, true);
    PERFORM public.page_count(v_id, v_source, 0, 0, 1);
  END IF;
  -- The same answer either way.
  RETURN jsonb_build_object('sent', true);
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. For the business
-- ---------------------------------------------------------------------------
-- Whoever looks after leads sees the page and what it brings; only an admin changes it.
CREATE FUNCTION public.my_page()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.lead_staff_tenant(false);
  v_from date := public.attendance_local_date(v_tenant, now()) - 29;
  v_page public.business_pages;
  v_handle text;
BEGIN
  SELECT * INTO v_page FROM public.business_pages AS p WHERE p.tenant_id = v_tenant;
  SELECT l.handle INTO v_handle FROM public.business_links AS l WHERE l.tenant_id = v_tenant AND l.is_current;
  RETURN jsonb_build_object(
    'state', public.page_state(v_tenant),
    'handle', v_handle,
    'suggested', CASE WHEN v_handle IS NULL THEN public.page_free_name(v_tenant) END,
    'old_links', COALESCE((SELECT jsonb_agg(l.handle ORDER BY l.created_at DESC) FROM public.business_links AS l WHERE l.tenant_id = v_tenant AND NOT l.is_current), '[]'::jsonb),
    'whatsapp', v_page.whatsapp,
    'instagram', v_page.instagram,
    'show_classes', COALESCE(v_page.show_classes, false),
    'show_locations', COALESCE(v_page.show_locations, false),
    'listed', COALESCE((SELECT p.published FROM public.marketplace_profiles AS p WHERE p.tenant_id = v_tenant), false),
    -- The photo a link shows in WhatsApp.
    'has_photo', EXISTS (SELECT 1 FROM public.marketplace_profiles AS p WHERE p.tenant_id = v_tenant AND COALESCE(p.cover_path, p.logo_path) IS NOT NULL),
    'can_edit', public.has_tenant_role(v_tenant, 'admin'),
    -- The last 30 days, today included.
    'views', (SELECT COALESCE(sum(d.views), 0) FROM public.business_page_days AS d WHERE d.tenant_id = v_tenant AND d.day >= v_from),
    'contacts', (SELECT COALESCE(sum(d.contacts), 0) FROM public.business_page_days AS d WHERE d.tenant_id = v_tenant AND d.day >= v_from),
    'enquiries', (SELECT COALESCE(sum(d.enquiries), 0) FROM public.business_page_days AS d WHERE d.tenant_id = v_tenant AND d.day >= v_from),
    'joined', (SELECT count(*) FROM public.leads AS l WHERE l.tenant_id = v_tenant AND l.from_page AND l.stage = 'won'
                 AND public.attendance_local_date(v_tenant, l.created_at) >= v_from),
    'sources', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('source', s.source, 'views', s.views, 'contacts', s.contacts, 'enquiries', s.enquiries)
                       ORDER BY s.views DESC, s.enquiries DESC, s.source)
      FROM (SELECT d.source, sum(d.views) AS views, sum(d.contacts) AS contacts, sum(d.enquiries) AS enquiries
            FROM public.business_page_days AS d WHERE d.tenant_id = v_tenant AND d.day >= v_from GROUP BY d.source) AS s), '[]'::jsonb));
END;
$$;

CREATE FUNCTION public.page_admin_tenant()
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
    RAISE EXCEPTION 'Only an admin can change the page' USING ERRCODE = '42501';
  END IF;
  RETURN v_tenant;
END;
$$;

-- A WhatsApp number as its digits with the country code. One typed the local way gets the
-- business's own (from its country or its currency, which begins with the same two letters),
-- because without it the link would open a chat with a stranger. src/utils/whatsappLink.ts
-- has the same rule.
CREATE FUNCTION public.page_phone(p_tenant uuid, p_phone text)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN n.digits = '' THEN NULL
    WHEN n.digits LIKE '00%' THEN substr(n.digits, 3)
    WHEN n.typed LIKE '+%' THEN n.digits
    WHEN n.dial IS NOT NULL AND length(n.short) IN (8, 9) THEN n.dial || n.short
    ELSE n.digits
  END
  FROM (
    SELECT t.typed, d.digits, regexp_replace(d.digits, '^0', '') AS short,
           (SELECT CASE upper(left(COALESCE(NULLIF(gs.metadata #>> '{general,country}', ''), NULLIF(mp.country_code, ''), gs.currency, ''), 2))
                     WHEN 'AE' THEN '971' WHEN 'BH' THEN '973' WHEN 'KW' THEN '965' WHEN 'OM' THEN '968' WHEN 'QA' THEN '974' WHEN 'SA' THEN '966' END
            FROM (SELECT p_tenant AS id) AS one
            LEFT JOIN public.gym_settings AS gs ON gs.tenant_id = one.id
            LEFT JOIN public.marketplace_profiles AS mp ON mp.tenant_id = one.id) AS dial
    FROM (SELECT btrim(translate(COALESCE(p_phone, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789')) AS typed) AS t
    CROSS JOIN LATERAL (SELECT regexp_replace(t.typed, '[^0-9]', '', 'g') AS digits) AS d
  ) AS n;
$$;

CREATE FUNCTION public.my_page_save(p_page_on boolean, p_whatsapp text, p_instagram text, p_show_classes boolean, p_show_locations boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.page_admin_tenant();
  v_whatsapp text := public.page_phone(v_tenant, p_whatsapp);
  v_instagram text := NULLIF(regexp_replace(regexp_replace(lower(btrim(COALESCE(p_instagram, ''))), '^(https?://)?(www\.)?(instagram\.com/)?@?', ''), '[/?#].*$', ''), '');
BEGIN
  IF v_whatsapp !~ '^[1-9][0-9]{9,14}$' THEN
    RAISE EXCEPTION 'The WhatsApp number needs its country code' USING ERRCODE = '22023', HINT = 'page_whatsapp';
  END IF;
  IF v_instagram !~ '^[a-z0-9._]{1,30}$' THEN
    RAISE EXCEPTION 'This is not an Instagram name' USING ERRCODE = '22023', HINT = 'page_instagram';
  END IF;
  PERFORM public.page_start(v_tenant);
  UPDATE public.business_pages AS p
  SET page_on = COALESCE(p_page_on, p.page_on), whatsapp = v_whatsapp, instagram = v_instagram,
      show_classes = COALESCE(p_show_classes, p.show_classes), show_locations = COALESCE(p_show_locations, p.show_locations), updated_at = now()
  WHERE p.tenant_id = v_tenant;
  RETURN public.my_page();
END;
$$;

-- Takes a name, or goes back to one it had. The name it leaves goes on working.
CREATE FUNCTION public.my_page_link(p_handle text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.page_admin_tenant();
  v_handle text := lower(btrim(COALESCE(p_handle, '')));
  v_owner uuid;
BEGIN
  IF length(v_handle) NOT BETWEEN 3 AND 30 OR v_handle !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'Use 3 to 30 letters, numbers and dashes' USING ERRCODE = '22023', HINT = 'page_name_bad';
  END IF;
  IF NOT public.check_rate_limit('page_link:' || v_tenant, 20, 86400) THEN
    RAISE EXCEPTION 'Too many tries today, try again tomorrow' USING ERRCODE = '54000', HINT = 'page_busy';
  END IF;
  SELECT l.tenant_id INTO v_owner FROM public.business_links AS l WHERE l.handle = v_handle;
  IF v_owner IS DISTINCT FROM v_tenant THEN
    IF v_owner IS NOT NULL THEN
      RAISE EXCEPTION 'This name is taken' USING ERRCODE = '23505', HINT = 'page_name_taken';
    END IF;
    IF public.page_name_reserved(v_handle) THEN
      RAISE EXCEPTION 'This name cannot be used' USING ERRCODE = '22023', HINT = 'page_name_reserved';
    END IF;
    IF (SELECT count(*) FROM public.business_links AS l WHERE l.tenant_id = v_tenant) >= 6 THEN
      RAISE EXCEPTION 'This business has had six names already' USING ERRCODE = '54000', HINT = 'page_name_limit';
    END IF;
  END IF;
  INSERT INTO public.business_pages (tenant_id) VALUES (v_tenant) ON CONFLICT (tenant_id) DO NOTHING;
  UPDATE public.business_links AS l SET is_current = false WHERE l.tenant_id = v_tenant AND l.is_current AND l.handle <> v_handle;
  IF v_owner = v_tenant THEN
    UPDATE public.business_links AS l SET is_current = true WHERE l.handle = v_handle AND NOT l.is_current;
  ELSE
    INSERT INTO public.business_links (handle, tenant_id) VALUES (v_handle, v_tenant) ON CONFLICT (handle) DO NOTHING;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'This name is taken' USING ERRCODE = '23505', HINT = 'page_name_taken';
    END IF;
  END IF;
  UPDATE public.business_pages AS p SET updated_at = now() WHERE p.tenant_id = v_tenant;
  RETURN public.my_page();
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. The leads list shows what they wrote
-- ---------------------------------------------------------------------------
-- Unchanged but for message, from_page, class and class_at.
CREATE OR REPLACE FUNCTION public.lead_list(p_view text DEFAULT 'open'::text, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_tenant uuid := public.lead_staff_tenant(false);
  v_today date := public.attendance_local_date(v_tenant, now());
  v_search text := lower(btrim(COALESCE(p_search, '')));
  v_open boolean := COALESCE(p_view, 'open') <> 'closed';
BEGIN
  RETURN (
    WITH found AS (
      SELECT l.*, p.name AS plan_name, c.name AS class_name, c.start_time AS class_at
      FROM public.leads AS l LEFT JOIN public.plans AS p ON p.id = l.plan_id LEFT JOIN public.classes AS c ON c.id = l.class_id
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
          'message', x.message, 'from_page', x.from_page, 'class', x.class_name, 'class_at', x.class_at,
          'member_id', x.member_id, 'created_at', x.created_at, 'contacted_at', x.contacted_at, 'closed_at', x.closed_at)
        ORDER BY CASE WHEN v_open THEN x.next_on END NULLS LAST, COALESCE(x.closed_at, x.created_at) DESC, x.id) FROM page AS x), '[]'::jsonb)));
END;
$function$;

-- ---------------------------------------------------------------------------
-- 8. The page's name in the marketplace, for sharing a link from the app
-- ---------------------------------------------------------------------------
-- Unchanged but for the last value.
CREATE OR REPLACE FUNCTION public.marketplace_profile(p_tenant_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_profile public.marketplace_profiles;
  v_tenant public.tenants;
  v_plans jsonb := '[]'::jsonb;
  v_trainers jsonb := '[]'::jsonb;
  v_currency text;
  v_user uuid := (SELECT auth.uid());
  v_is_member boolean := false;
  v_pending boolean := false;
  v_can_rate boolean := false;
  v_my_rating smallint;
  v_stats record;
  v_min_plan numeric;
BEGIN
  IF p_tenant_id IS NULL OR NOT public.marketplace_is_listed(p_tenant_id) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_profile FROM public.marketplace_profiles WHERE tenant_id = p_tenant_id;
  SELECT * INTO v_tenant FROM public.tenants WHERE id = p_tenant_id;
  SELECT g.currency INTO v_currency FROM public.gym_settings AS g WHERE g.tenant_id = p_tenant_id;
  SELECT * INTO v_stats FROM public.marketplace_rating_stats(p_tenant_id);

  IF v_profile.show_plans THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'id', pl.id, 'name', pl.name, 'description', pl.description,
             'price', pl.price, 'duration_days', pl.duration) ORDER BY pl.price, pl.name), '[]'::jsonb),
           min(pl.price)
      INTO v_plans, v_min_plan
    FROM public.plans AS pl
    WHERE pl.tenant_id = p_tenant_id AND pl.status = 'active';
  END IF;

  -- First names and specialties of active trainers only - no contact details.
  IF v_tenant.kind = 'gym' THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'first_name', tr.first_name, 'specialties', tr.specialties) ORDER BY tr.first_name), '[]'::jsonb)
      INTO v_trainers
    FROM (SELECT * FROM public.trainers AS x
          WHERE x.tenant_id = p_tenant_id AND x.status = 'active'
          ORDER BY x.first_name LIMIT 24) AS tr;
  END IF;

  IF v_user IS NOT NULL THEN
    v_is_member := EXISTS (SELECT 1 FROM public.members AS m WHERE m.tenant_id = p_tenant_id AND m.user_id = v_user);
    v_pending := EXISTS (SELECT 1 FROM public.join_requests AS j
                         WHERE j.tenant_id = p_tenant_id AND j.user_id = v_user AND j.status = 'pending');
    v_can_rate := public.marketplace_can_rate(p_tenant_id);
    IF v_can_rate THEN
      SELECT r.rating INTO v_my_rating FROM public.marketplace_ratings AS r
      WHERE r.tenant_id = p_tenant_id AND r.user_id = v_user;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'tenant_id', v_tenant.id,
    'kind', v_tenant.kind,
    'name', v_tenant.name,
    'headline', v_profile.headline,
    'bio', v_profile.bio,
    'city', v_profile.city,
    'country_code', v_profile.country_code,
    'specialties', to_jsonb(v_profile.specialties),
    'languages', to_jsonb(v_profile.languages),
    'price_from', COALESCE(v_profile.price_from, v_min_plan),
    'currency', COALESCE(v_profile.currency, v_currency),
    'offers_in_person', v_profile.offers_in_person,
    'offers_online', v_profile.offers_online,
    'accepting_clients', v_profile.accepting_clients,
    'cover_path', v_profile.cover_path,
    'logo_path', v_profile.logo_path,
    'offer', v_profile.offer,
    'rating_avg', v_stats.rating_avg,
    'rating_count', v_stats.rating_count,
    'listed_at', v_profile.created_at,
    'plans', v_plans,
    'trainers', v_trainers,
    'viewer_is_member', v_is_member,
    'viewer_request_pending', v_pending,
    'viewer_can_rate', v_can_rate,
    'viewer_rating', v_my_rating,
    'handle', (SELECT l.handle FROM public.business_links AS l
               WHERE l.tenant_id = p_tenant_id AND l.is_current AND public.page_state(p_tenant_id) = 'live')
  );
END;
$function$;

-- What somebody wrote on a business's page is theirs to download, once they are a member there
-- and signed in: before that nobody can tell who wrote it. Unchanged but for page_enquiries.
CREATE OR REPLACE FUNCTION public.portal_export_more(p_user uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'notifications', jsonb_build_object(
      'phones', COALESCE((SELECT jsonb_agg(jsonb_build_object('language', d.language, 'time_zone', d.timezone, 'app_version', d.app_version,
                                                              'added_at', d.created_at, 'last_seen_at', d.seen_at) ORDER BY d.created_at)
                          FROM public.push_devices AS d WHERE d.user_id = p_user), '[]'::jsonb),
      'switched_off', COALESCE((SELECT to_jsonb(s.muted) FROM public.push_preferences AS s WHERE s.user_id = p_user), '[]'::jsonb),
      'received', COALESCE((SELECT jsonb_agg(jsonb_build_object('title', n.title_en, 'text', n.body_en, 'at', n.created_at, 'read_at', n.read_at,
                                                                'sent_to_phone', n.push = 'sent') ORDER BY n.created_at)
                            FROM public.notices_of(p_user) AS n), '[]'::jsonb)),
    'page_enquiries', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('business', t.name, 'message', l.message, 'plan', p.name, 'class', c.name, 'came_from', l.source, 'asked_at', l.created_at) ORDER BY l.created_at)
      FROM public.leads AS l
      JOIN public.members AS m ON m.id = l.member_id AND m.user_id = p_user
      JOIN public.tenants AS t ON t.id = l.tenant_id
      LEFT JOIN public.plans AS p ON p.id = l.plan_id
      LEFT JOIN public.classes AS c ON c.id = l.class_id
      WHERE l.from_page), '[]'::jsonb));
$function$;

-- Businesses in the marketplace already.
DO $do$
DECLARE
  v_tenant uuid;
BEGIN
  FOR v_tenant IN SELECT p.tenant_id FROM public.marketplace_profiles AS p WHERE p.published ORDER BY p.created_at LOOP
    PERFORM public.page_start(v_tenant);
  END LOOP;
END
$do$;

-- ---------------------------------------------------------------------------
-- 9. Who may call what
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.page_name_reserved(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.page_slug(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.page_free_name(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.page_state(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.page_start(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.page_from_listing() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.page_caller() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.page_source(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.page_count(uuid, text, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.page_admin_tenant() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.page_phone(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.public_page(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.page_directory(text, text, text, text, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.page_handles() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.public_page_seen(text, text, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.public_enquiry(text, text, text, text, uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.my_page() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.my_page_save(boolean, text, text, boolean, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.my_page_link(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_export_more(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.public_page(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.page_directory(text, text, text, text, text, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.page_handles() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.public_page_seen(text, text, boolean) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.public_enquiry(text, text, text, text, uuid, uuid, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_page() TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_page_save(boolean, text, text, boolean, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_page_link(text) TO authenticated;

COMMIT;
