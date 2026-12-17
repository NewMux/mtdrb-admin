-- Personal-trainer workspaces, the customer portal and the marketplace.
--
-- One backend now serves three audiences:
--
--   * Gyms (unchanged) - the MTDRB admin web app.
--   * Personal trainers - the MTDRB Go app. A trainer's business is a tenant of
--     kind 'trainer': the same tables, the same row level security and the same
--     subscription rules as a gym. The trainer is its admin, their clients are
--     members, their sessions are classes (capacity 1 for 1:1) with bookings,
--     packages are plans, and invoices/expenses/tasks are the gym's own tables.
--     Nothing in the existing role model changes (no new UserRole, no new tier).
--   * Customers - people who train at a gym or with a trainer. They are NOT
--     staff: they have no row in memberships, so get_user_tenant_id() is NULL for
--     them and every tenant RLS policy denies them. Everything they can see or do
--     goes through the portal_* SECURITY DEFINER functions below, which only ever
--     touch member rows linked to the caller (members.user_id = auth.uid()).
--
-- A member row is linked to a customer account in exactly two ways, both server
-- side: the customer redeems a one-time code a staff member generated
-- (portal_claim_invite), or staff accept the customer's join request from the
-- marketplace (join_request_accept). The browser can never set members.user_id
-- to an account (members_user_link_guard); staff may only clear it.
--
-- The marketplace is opt-in per tenant (marketplace_profiles.published) and only
-- lists tenants that are entitled and not suspended. Its read functions are the
-- one deliberate anonymous surface here; joining needs an account.

BEGIN;

-- --------------------------------------------------------------------------
-- 1. Tenant kind
-- --------------------------------------------------------------------------

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'gym';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'tenants_kind_check' AND conrelid = 'public.tenants'::regclass
  ) THEN
    ALTER TABLE public.tenants ADD CONSTRAINT tenants_kind_check CHECK (kind IN ('gym', 'trainer'));
  END IF;
END
$$;

COMMENT ON COLUMN public.tenants.kind IS
  'gym (MTDRB admin) or trainer (a personal trainer''s own business, MTDRB Go). Set when the tenant is created; a signed-in user cannot change it.';

-- Tenant admins can update their own tenants row, so the kind is guarded: it is
-- fixed at creation and only the service role / migrations can change it.
CREATE OR REPLACE FUNCTION public.tenants_kind_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.kind IS DISTINCT FROM OLD.kind AND current_user IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'The kind of an organization cannot be changed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tenants_kind_guard ON public.tenants;
CREATE TRIGGER tenants_kind_guard
  BEFORE UPDATE OF kind ON public.tenants
  FOR EACH ROW EXECUTE FUNCTION public.tenants_kind_guard();

-- A personal trainer's workspace: the tenant, the caller as its admin, its
-- settings, and a trainers row for the trainer themself (sessions are classes,
-- and classes.trainer_id is required). Same one-organization-per-login rule as
-- create_tenant_with_membership(). The workspace still needs a subscription
-- before it can write (is_tenant_entitled), exactly like a new gym.
CREATE OR REPLACE FUNCTION public.create_trainer_workspace(
  p_display_name text,
  p_specialties text[] DEFAULT '{}',
  p_country text DEFAULT NULL,
  p_currency text DEFAULT NULL,
  p_timezone text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_email text;
  v_name text := btrim(COALESCE(p_display_name, ''));
  v_first text;
  v_last text;
  v_tenant uuid;
  v_country text := upper(btrim(COALESCE(p_country, '')));
  v_currency text := upper(btrim(COALESCE(p_currency, '')));
  v_timezone text := btrim(COALESCE(p_timezone, ''));
  v_specialties text[];
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'User must be authenticated' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.memberships AS m WHERE m.user_id = v_user) THEN
    RAISE EXCEPTION 'User already belongs to an organization' USING ERRCODE = '23505';
  END IF;
  IF length(v_name) = 0 OR length(v_name) > 120 THEN
    RAISE EXCEPTION 'A valid name is required' USING ERRCODE = '22023';
  END IF;
  IF v_country <> '' AND v_country !~ '^[A-Z]{2}$' THEN
    RAISE EXCEPTION 'Country must be a two-letter code' USING ERRCODE = '22023';
  END IF;
  IF v_currency <> '' AND v_currency !~ '^[A-Z]{3}$' THEN
    RAISE EXCEPTION 'Currency must be a three-letter code' USING ERRCODE = '22023';
  END IF;
  IF v_timezone <> '' AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = v_timezone) THEN
    RAISE EXCEPTION 'Unknown time zone' USING ERRCODE = '22023';
  END IF;

  SELECT ARRAY(
    SELECT DISTINCT left(btrim(s), 40)
    FROM unnest(COALESCE(p_specialties, '{}')) AS s
    WHERE btrim(s) <> ''
    LIMIT 12
  ) INTO v_specialties;

  SELECT u.email INTO v_email FROM auth.users AS u WHERE u.id = v_user;

  v_first := split_part(v_name, ' ', 1);
  v_last := btrim(substr(v_name, length(v_first) + 1));

  INSERT INTO public.tenants (name, kind, has_trainers, has_classes, has_plans, metadata)
  VALUES (v_name, 'trainer', true, true, true, jsonb_build_object('created_from', 'mtdrb_go'))
  RETURNING id INTO v_tenant;

  INSERT INTO public.memberships (user_id, tenant_id, role)
  VALUES (v_user, v_tenant, 'admin');

  INSERT INTO public.gym_settings (tenant_id, currency, vat_enabled, vat_rate, metadata)
  VALUES (
    v_tenant,
    COALESCE(NULLIF(v_currency, ''), 'USD'),
    false,
    0,
    jsonb_build_object('general', jsonb_strip_nulls(jsonb_build_object(
      'gym_name', v_name,
      'country', NULLIF(v_country, ''),
      'timezone', NULLIF(v_timezone, '')
    )))
  )
  ON CONFLICT (tenant_id) DO NOTHING;

  INSERT INTO public.trainers (tenant_id, first_name, last_name, email, status, specialties, hourly_rate, metadata)
  VALUES (v_tenant, v_first, COALESCE(NULLIF(v_last, ''), ''), COALESCE(v_email, ''), 'active', v_specialties, 0,
          jsonb_build_object('user_id', v_user, 'is_owner', true));

  RETURN v_tenant;
END;
$$;

-- --------------------------------------------------------------------------
-- 2. Customer accounts linked to member rows
-- --------------------------------------------------------------------------

ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS members_tenant_user_unique
  ON public.members (tenant_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_members_user_id
  ON public.members (user_id) WHERE user_id IS NOT NULL;

COMMENT ON COLUMN public.members.user_id IS
  'The customer account linked to this member (MTDRB Go customer portal). Set only by portal_claim_invite() / join_request_accept(); staff may clear it.';

-- Staff can write members through RLS. Without this guard they could point a
-- member at any account. Clearing the link (unlinking) is allowed; setting it is
-- only possible inside the SECURITY DEFINER functions, which run as the owner.
-- Deliberately NOT security definer: current_user must be the caller's role.
CREATE OR REPLACE FUNCTION public.members_user_link_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.user_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.user_id IS DISTINCT FROM OLD.user_id)
     AND current_user IN ('authenticated', 'anon') THEN
    RAISE EXCEPTION 'A member is linked to an account only through an app invite or a join request'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS members_user_link_guard ON public.members;
CREATE TRIGGER members_user_link_guard
  BEFORE INSERT OR UPDATE OF user_id ON public.members
  FOR EACH ROW EXECUTE FUNCTION public.members_user_link_guard();

-- One-time codes staff hand to a member so they can connect the app. Only a hash
-- is stored; the code itself is returned once, to the staff member who made it.
CREATE TABLE IF NOT EXISTS public.member_app_invites (
  id uuid PRIMARY KEY DEFAULT extensions.uuid_generate_v4(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  claimed_at timestamptz,
  claimed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_member_app_invites_member ON public.member_app_invites (tenant_id, member_id);

ALTER TABLE public.member_app_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.member_app_invites FROM PUBLIC, anon, authenticated;

-- Normalises what a person types: upper case, no spaces or dashes.
CREATE OR REPLACE FUNCTION public.app_invite_code_hash(p_code text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT encode(extensions.digest(upper(regexp_replace(COALESCE(p_code, ''), '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex');
$$;

CREATE OR REPLACE FUNCTION public.member_app_invite_create(p_member_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
  v_member public.members;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text;
  v_expires timestamptz := now() + interval '14 days';
  v_i integer;
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'employee')
     OR NOT public.has_permission(v_tenant, 'members.manage') THEN
    RAISE EXCEPTION 'Inviting a member to the app requires permission to manage members' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_tenant_entitled(v_tenant) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_member FROM public.members AS m WHERE m.id = p_member_id AND m.tenant_id = v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Member not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_member.user_id IS NOT NULL THEN
    RAISE EXCEPTION 'This member is already connected to the app' USING ERRCODE = '23505';
  END IF;
  IF NOT public.check_rate_limit('app_invite:' || v_tenant::text, 200, 3600) THEN
    RAISE EXCEPTION 'Too many invites, try again later' USING ERRCODE = '54000';
  END IF;

  -- Only the newest code for a member works.
  DELETE FROM public.member_app_invites WHERE member_id = v_member.id AND claimed_at IS NULL;

  LOOP
    v_code := '';
    FOR v_i IN 1..8 LOOP
      v_code := v_code || substr(v_alphabet, 1 + (get_byte(extensions.gen_random_bytes(1), 0) % 32), 1);
    END LOOP;
    BEGIN
      INSERT INTO public.member_app_invites (tenant_id, member_id, code_hash, created_by, expires_at)
      VALUES (v_tenant, v_member.id, public.app_invite_code_hash(v_code), (SELECT auth.uid()), v_expires);
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      -- astronomically unlikely; draw again
    END;
  END LOOP;

  RETURN jsonb_build_object(
    'code', substr(v_code, 1, 4) || '-' || substr(v_code, 5, 4),
    'expires_at', v_expires,
    'member_id', v_member.id
  );
END;
$$;

-- --------------------------------------------------------------------------
-- 3. Requests customers send: membership changes and marketplace joins
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.membership_requests (
  id uuid PRIMARY KEY DEFAULT extensions.uuid_generate_v4(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('renew', 'freeze', 'cancel')),
  plan_id uuid REFERENCES public.plans(id) ON DELETE SET NULL,
  note text CHECK (note IS NULL OR length(note) <= 1000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'declined', 'withdrawn')),
  response_note text CHECK (response_note IS NULL OR length(response_note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_membership_requests_tenant ON public.membership_requests (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_membership_requests_user ON public.membership_requests (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS membership_requests_one_pending
  ON public.membership_requests (member_id, kind) WHERE status = 'pending';

ALTER TABLE public.membership_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.membership_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.membership_requests TO authenticated;

DROP POLICY IF EXISTS membership_requests_select_staff ON public.membership_requests;
CREATE POLICY membership_requests_select_staff ON public.membership_requests FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'employee'));

CREATE TABLE IF NOT EXISTS public.join_requests (
  id uuid PRIMARY KEY DEFAULT extensions.uuid_generate_v4(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  first_name text NOT NULL CHECK (length(first_name) BETWEEN 1 AND 80),
  last_name text NOT NULL DEFAULT '' CHECK (length(last_name) <= 80),
  email text NOT NULL,
  phone text CHECK (phone IS NULL OR length(phone) <= 40),
  plan_id uuid REFERENCES public.plans(id) ON DELETE SET NULL,
  message text CHECK (message IS NULL OR length(message) <= 1000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'withdrawn')),
  member_id uuid REFERENCES public.members(id) ON DELETE SET NULL,
  response_note text CHECK (response_note IS NULL OR length(response_note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_join_requests_tenant ON public.join_requests (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_join_requests_user ON public.join_requests (user_id);
CREATE UNIQUE INDEX IF NOT EXISTS join_requests_one_pending
  ON public.join_requests (tenant_id, user_id) WHERE status = 'pending';

ALTER TABLE public.join_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.join_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.join_requests TO authenticated;

DROP POLICY IF EXISTS join_requests_select_staff ON public.join_requests;
CREATE POLICY join_requests_select_staff ON public.join_requests FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'employee'));

-- --------------------------------------------------------------------------
-- 4. Marketplace profiles
-- --------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.marketplace_profiles (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  published boolean NOT NULL DEFAULT false,
  headline text CHECK (headline IS NULL OR length(headline) <= 120),
  bio text CHECK (bio IS NULL OR length(bio) <= 2000),
  city text CHECK (city IS NULL OR length(city) <= 80),
  country_code text CHECK (country_code IS NULL OR country_code ~ '^[A-Z]{2}$'),
  specialties text[] NOT NULL DEFAULT '{}' CHECK (cardinality(specialties) <= 12),
  languages text[] NOT NULL DEFAULT '{}' CHECK (cardinality(languages) <= 8),
  price_from numeric(12, 3) CHECK (price_from IS NULL OR price_from >= 0),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  offers_in_person boolean NOT NULL DEFAULT true,
  offers_online boolean NOT NULL DEFAULT false,
  show_plans boolean NOT NULL DEFAULT true,
  accepting_clients boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_marketplace_profiles_published
  ON public.marketplace_profiles (country_code, city) WHERE published;

ALTER TABLE public.marketplace_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.marketplace_profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.marketplace_profiles TO authenticated;

DROP POLICY IF EXISTS marketplace_profiles_select_staff ON public.marketplace_profiles;
CREATE POLICY marketplace_profiles_select_staff ON public.marketplace_profiles FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id());

DROP POLICY IF EXISTS marketplace_profiles_insert_admin ON public.marketplace_profiles;
CREATE POLICY marketplace_profiles_insert_admin ON public.marketplace_profiles FOR INSERT TO authenticated
  WITH CHECK (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'admin'));

DROP POLICY IF EXISTS marketplace_profiles_update_admin ON public.marketplace_profiles;
CREATE POLICY marketplace_profiles_update_admin ON public.marketplace_profiles FOR UPDATE TO authenticated
  USING (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'admin'))
  WITH CHECK (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'admin'));

CREATE OR REPLACE FUNCTION public.marketplace_profiles_touch()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  NEW.specialties := ARRAY(SELECT DISTINCT left(btrim(s), 40) FROM unnest(NEW.specialties) AS s WHERE btrim(s) <> '');
  NEW.languages := ARRAY(SELECT DISTINCT left(btrim(s), 40) FROM unnest(NEW.languages) AS s WHERE btrim(s) <> '');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS marketplace_profiles_touch ON public.marketplace_profiles;
CREATE TRIGGER marketplace_profiles_touch
  BEFORE INSERT OR UPDATE ON public.marketplace_profiles
  FOR EACH ROW EXECUTE FUNCTION public.marketplace_profiles_touch();

-- Whether a tenant may appear in (and be joined from) the marketplace.
CREATE OR REPLACE FUNCTION public.marketplace_is_listed(p_tenant_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.marketplace_profiles AS p
    WHERE p.tenant_id = p_tenant_id AND p.published
  )
  AND NOT EXISTS (SELECT 1 FROM public.platform_suspensions AS s WHERE s.tenant_id = p_tenant_id)
  AND public.is_tenant_entitled(p_tenant_id);
$$;

CREATE OR REPLACE FUNCTION public.marketplace_search(
  p_query text DEFAULT NULL,
  p_kind text DEFAULT NULL,
  p_country text DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_specialty text DEFAULT NULL,
  p_online boolean DEFAULT NULL,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  tenant_id uuid,
  kind text,
  name text,
  headline text,
  city text,
  country_code text,
  specialties text[],
  price_from numeric,
  currency text,
  offers_in_person boolean,
  offers_online boolean,
  accepting_clients boolean,
  plan_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_query text := NULLIF(btrim(COALESCE(p_query, '')), '');
  v_pattern text;
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
  v_offset integer := LEAST(GREATEST(COALESCE(p_offset, 0), 0), 1000);
BEGIN
  IF p_kind IS NOT NULL AND p_kind NOT IN ('gym', 'trainer') THEN
    RAISE EXCEPTION 'Unknown kind' USING ERRCODE = '22023';
  END IF;
  IF v_query IS NOT NULL THEN
    v_pattern := '%' || replace(replace(replace(left(v_query, 80), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;

  RETURN QUERY
    SELECT t.id, t.kind, t.name, p.headline, p.city, p.country_code, p.specialties,
           p.price_from, p.currency, p.offers_in_person, p.offers_online, p.accepting_clients,
           (SELECT count(*) FROM public.plans AS pl
             WHERE pl.tenant_id = t.id AND pl.status = 'active' AND p.show_plans)
    FROM public.marketplace_profiles AS p
    JOIN public.tenants AS t ON t.id = p.tenant_id
    WHERE p.published
      AND public.marketplace_is_listed(t.id)
      AND (p_kind IS NULL OR t.kind = p_kind)
      AND (p_country IS NULL OR p.country_code = upper(btrim(p_country)))
      AND (p_city IS NULL OR lower(p.city) = lower(btrim(p_city)))
      AND (p_specialty IS NULL OR EXISTS (
            SELECT 1 FROM unnest(p.specialties) AS s WHERE lower(s) = lower(btrim(p_specialty))))
      AND (p_online IS NULL OR (p_online AND p.offers_online) OR (NOT p_online AND p.offers_in_person))
      AND (v_pattern IS NULL
           OR t.name ILIKE v_pattern
           OR p.headline ILIKE v_pattern
           OR p.city ILIKE v_pattern
           OR array_to_string(p.specialties, ' ') ILIKE v_pattern)
    ORDER BY p.accepting_clients DESC, p.updated_at DESC, t.id
    LIMIT v_limit OFFSET v_offset;
END;
$$;

CREATE OR REPLACE FUNCTION public.marketplace_profile(p_tenant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_profile public.marketplace_profiles;
  v_tenant public.tenants;
  v_plans jsonb := '[]'::jsonb;
  v_trainers jsonb := '[]'::jsonb;
  v_currency text;
  v_user uuid := (SELECT auth.uid());
  v_is_member boolean := false;
  v_pending boolean := false;
BEGIN
  IF p_tenant_id IS NULL OR NOT public.marketplace_is_listed(p_tenant_id) THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v_profile FROM public.marketplace_profiles WHERE tenant_id = p_tenant_id;
  SELECT * INTO v_tenant FROM public.tenants WHERE id = p_tenant_id;
  SELECT g.currency INTO v_currency FROM public.gym_settings AS g WHERE g.tenant_id = p_tenant_id;

  IF v_profile.show_plans THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'id', pl.id, 'name', pl.name, 'description', pl.description,
             'price', pl.price, 'duration_days', pl.duration) ORDER BY pl.price, pl.name), '[]'::jsonb)
      INTO v_plans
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
    'price_from', v_profile.price_from,
    'currency', COALESCE(v_profile.currency, v_currency),
    'offers_in_person', v_profile.offers_in_person,
    'offers_online', v_profile.offers_online,
    'accepting_clients', v_profile.accepting_clients,
    'plans', v_plans,
    'trainers', v_trainers,
    'viewer_is_member', v_is_member,
    'viewer_request_pending', v_pending
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.marketplace_request_join(
  p_tenant_id uuid,
  p_first_name text,
  p_last_name text DEFAULT '',
  p_phone text DEFAULT NULL,
  p_plan_id uuid DEFAULT NULL,
  p_message text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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

  INSERT INTO public.join_requests (tenant_id, user_id, first_name, last_name, email, phone, plan_id, message)
  VALUES (p_tenant_id, v_user, v_first, v_last, lower(v_email), v_phone, p_plan_id, v_message)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

-- --------------------------------------------------------------------------
-- 5. Customer portal (the signed-in customer, their linked member rows only)
-- --------------------------------------------------------------------------

-- The member row of the caller, or an error. Locks it when asked.
CREATE OR REPLACE FUNCTION public.portal_my_member(p_member_id uuid)
RETURNS public.members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members;
BEGIN
  IF (SELECT auth.uid()) IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_member FROM public.members AS m
  WHERE m.id = p_member_id AND m.user_id = (SELECT auth.uid());
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Membership not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_member;
END;
$$;

-- Whether a member may book: active, not suspended, and the membership has not lapsed.
CREATE OR REPLACE FUNCTION public.portal_member_can_book(p_member public.members)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT p_member.status = 'active'
     AND COALESCE(p_member.membership_status, 'active') IN ('active', 'trial')
     AND (p_member.expiry_date IS NULL
          OR p_member.expiry_date >= public.attendance_local_date(p_member.tenant_id, now()));
$$;

CREATE OR REPLACE FUNCTION public.portal_claim_invite(p_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_invite public.member_app_invites;
  v_member public.members;
  v_tenant public.tenants;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;
  IF NOT public.check_rate_limit('claim_invite:' || v_user::text, 10, 3600) THEN
    RAISE EXCEPTION 'Too many attempts, try again later' USING ERRCODE = '54000';
  END IF;

  SELECT * INTO v_invite FROM public.member_app_invites AS i
  WHERE i.code_hash = public.app_invite_code_hash(p_code)
  FOR UPDATE;
  IF NOT FOUND OR v_invite.claimed_at IS NOT NULL OR v_invite.expires_at <= now() THEN
    RAISE EXCEPTION 'This code is not valid or has expired' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_member FROM public.members AS m WHERE m.id = v_invite.member_id FOR UPDATE;
  IF v_member.user_id IS NOT NULL AND v_member.user_id <> v_user THEN
    RAISE EXCEPTION 'This membership is already connected to another account' USING ERRCODE = '23505';
  END IF;
  IF EXISTS (SELECT 1 FROM public.members AS m
             WHERE m.tenant_id = v_member.tenant_id AND m.user_id = v_user AND m.id <> v_member.id) THEN
    RAISE EXCEPTION 'Your account is already connected to another membership here' USING ERRCODE = '23505';
  END IF;

  UPDATE public.members SET user_id = v_user WHERE id = v_member.id;
  UPDATE public.member_app_invites SET claimed_at = now(), claimed_by = v_user WHERE id = v_invite.id;

  SELECT * INTO v_tenant FROM public.tenants WHERE id = v_member.tenant_id;
  RETURN jsonb_build_object('member_id', v_member.id, 'tenant_id', v_tenant.id,
                            'tenant_name', v_tenant.name, 'tenant_kind', v_tenant.kind);
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_unlink(p_member_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.portal_my_member(p_member_id);
BEGIN
  UPDATE public.members SET user_id = NULL WHERE id = v_member.id;
  UPDATE public.membership_requests SET status = 'withdrawn', resolved_at = now()
  WHERE member_id = v_member.id AND status = 'pending';
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_overview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user uuid := (SELECT auth.uid());
  v_memberships jsonb;
  v_upcoming jsonb;
  v_invoices jsonb;
  v_requests jsonb;
  v_joins jsonb;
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
    WHERE m.user_id = v_user
  ) AS x;

  SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.start_time), '[]'::jsonb) INTO v_upcoming
  FROM (
    SELECT b.id AS booking_id, b.status, b.member_id, c.id AS class_id, c.name, c.start_time, c.end_time, c.room,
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
    'invoices', v_invoices,
    'requests', v_requests,
    'join_requests', v_joins
  );
END;
$$;

-- Upcoming sessions/classes the customer can book with one of their memberships.
CREATE OR REPLACE FUNCTION public.portal_classes(p_member_id uuid, p_days integer DEFAULT 14)
RETURNS TABLE (
  class_id uuid,
  name text,
  description text,
  start_time timestamptz,
  end_time timestamptz,
  room text,
  trainer_name text,
  capacity integer,
  spots_left integer,
  booking_id uuid,
  booking_status text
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
           c.capacity,
           GREATEST(c.capacity - (SELECT count(*)::integer FROM public.class_bookings AS b
                                  WHERE b.class_id = c.id AND b.status IN ('booked', 'checked_in', 'completed')), 0),
           mine.id, mine.status
    FROM public.classes AS c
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

-- Recount a class's bookings into classes.current_bookings.
CREATE OR REPLACE FUNCTION public.class_recount_bookings(p_class_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  UPDATE public.classes AS c
  SET current_bookings = (SELECT count(*) FROM public.class_bookings AS b
                          WHERE b.class_id = c.id AND b.status IN ('booked', 'checked_in', 'completed'))
  WHERE c.id = p_class_id;
$$;

CREATE OR REPLACE FUNCTION public.portal_book_class(p_member_id uuid, p_class_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_member public.members := public.portal_my_member(p_member_id);
  v_class public.classes;
  v_taken integer;
  v_booking public.class_bookings;
BEGIN
  IF NOT public.check_rate_limit('portal_book:' || (SELECT auth.uid())::text, 60, 3600) THEN
    RAISE EXCEPTION 'Too many bookings, try again later' USING ERRCODE = '54000';
  END IF;
  IF NOT public.is_tenant_entitled(v_member.tenant_id)
     OR EXISTS (SELECT 1 FROM public.platform_suspensions AS s WHERE s.tenant_id = v_member.tenant_id) THEN
    RAISE EXCEPTION 'Online booking is not available here right now' USING ERRCODE = '55000';
  END IF;
  IF NOT public.portal_member_can_book(v_member) THEN
    RAISE EXCEPTION 'Your membership is not active, renew it to book' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_class FROM public.classes AS c
  WHERE c.id = p_class_id AND c.tenant_id = v_member.tenant_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Class not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_class.status <> 'scheduled' OR v_class.start_time <= now() THEN
    RAISE EXCEPTION 'This class can no longer be booked' USING ERRCODE = '55000';
  END IF;

  SELECT * INTO v_booking FROM public.class_bookings AS b
  WHERE b.class_id = v_class.id AND b.member_id = v_member.id;
  IF FOUND AND v_booking.status IN ('booked', 'checked_in', 'completed') THEN
    RETURN v_booking.id;
  END IF;

  SELECT count(*) INTO v_taken FROM public.class_bookings AS b
  WHERE b.class_id = v_class.id AND b.status IN ('booked', 'checked_in', 'completed');
  IF v_taken >= v_class.capacity THEN
    RAISE EXCEPTION 'This class is full' USING ERRCODE = '55000';
  END IF;

  IF v_booking.id IS NOT NULL THEN
    UPDATE public.class_bookings
    SET status = 'booked', check_in_time = NULL, check_out_time = NULL,
        metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('source', 'customer_app', 'rebooked_at', now())
    WHERE id = v_booking.id;
  ELSE
    INSERT INTO public.class_bookings (tenant_id, class_id, member_id, status, metadata)
    VALUES (v_member.tenant_id, v_class.id, v_member.id, 'booked', jsonb_build_object('source', 'customer_app'))
    RETURNING id INTO v_booking.id;
  END IF;

  PERFORM public.class_recount_bookings(v_class.id);
  RETURN v_booking.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_cancel_booking(p_booking_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_booking public.class_bookings;
  v_class public.classes;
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
  SELECT * INTO v_class FROM public.classes WHERE id = v_booking.class_id FOR UPDATE;
  IF v_booking.status <> 'booked' OR v_class.start_time <= now() THEN
    RAISE EXCEPTION 'This booking can no longer be cancelled' USING ERRCODE = '55000';
  END IF;
  UPDATE public.class_bookings
  SET status = 'cancelled',
      metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('cancelled_by', 'customer', 'cancelled_at', now())
  WHERE id = v_booking.id;
  PERFORM public.class_recount_bookings(v_class.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_request_change(
  p_member_id uuid,
  p_kind text,
  p_note text DEFAULT NULL,
  p_plan_id uuid DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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

  INSERT INTO public.membership_requests (tenant_id, member_id, user_id, kind, plan_id, note)
  VALUES (v_member.tenant_id, v_member.id, (SELECT auth.uid()), p_kind, p_plan_id, v_note)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.portal_withdraw_request(p_request_id uuid)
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
  UPDATE public.membership_requests AS r SET status = 'withdrawn', resolved_at = now()
  WHERE r.id = p_request_id AND r.status = 'pending'
    AND EXISTS (SELECT 1 FROM public.members AS m WHERE m.id = r.member_id AND m.user_id = v_user);
  IF FOUND THEN RETURN; END IF;

  UPDATE public.join_requests AS j SET status = 'withdrawn', resolved_at = now()
  WHERE j.id = p_request_id AND j.status = 'pending' AND j.user_id = v_user;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Request not found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- --------------------------------------------------------------------------
-- 6. Staff side: answering requests
-- --------------------------------------------------------------------------

-- Records the decision on a membership request. Applying it (renewing on a plan
-- with payment, changing dates) is done with the member tools the gym already
-- uses - a renewal has to be paid, and assign_member_plan() records the sale.
CREATE OR REPLACE FUNCTION public.membership_request_resolve(
  p_request_id uuid,
  p_approve boolean,
  p_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'employee')
     OR NOT public.has_permission(v_tenant, 'members.manage') THEN
    RAISE EXCEPTION 'Answering requests requires permission to manage members' USING ERRCODE = '42501';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) > 1000 THEN
    RAISE EXCEPTION 'Note is too long' USING ERRCODE = '22023';
  END IF;
  UPDATE public.membership_requests
  SET status = CASE WHEN p_approve THEN 'approved' ELSE 'declined' END,
      response_note = v_note, resolved_at = now(), resolved_by = (SELECT auth.uid())
  WHERE id = p_request_id AND tenant_id = v_tenant AND status = 'pending';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Request not found or already answered' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- Accepts a marketplace join request: links the person to an existing member
-- (p_member_id) or creates a new member for them. Putting them on a plan is the
-- usual assign_member_plan() step, so the sale is recorded.
CREATE OR REPLACE FUNCTION public.join_request_accept(
  p_request_id uuid,
  p_member_id uuid DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
  v_request public.join_requests;
  v_member_id uuid;
  v_trainer uuid;
  v_kind text;
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'employee')
     OR NOT public.has_permission(v_tenant, 'members.manage') THEN
    RAISE EXCEPTION 'Accepting requests requires permission to manage members' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_tenant_entitled(v_tenant) THEN
    RAISE EXCEPTION 'An active subscription is required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_request FROM public.join_requests
  WHERE id = p_request_id AND tenant_id = v_tenant FOR UPDATE;
  IF NOT FOUND OR v_request.status <> 'pending' THEN
    RAISE EXCEPTION 'Request not found or already answered' USING ERRCODE = 'P0002';
  END IF;
  IF v_request.user_id IS NULL THEN
    RAISE EXCEPTION 'This person has deleted their account' USING ERRCODE = '55000';
  END IF;
  IF EXISTS (SELECT 1 FROM public.members AS m WHERE m.tenant_id = v_tenant AND m.user_id = v_request.user_id) THEN
    RAISE EXCEPTION 'This person is already connected to a member here' USING ERRCODE = '23505';
  END IF;

  IF p_member_id IS NOT NULL THEN
    SELECT m.id INTO v_member_id FROM public.members AS m
    WHERE m.id = p_member_id AND m.tenant_id = v_tenant AND m.user_id IS NULL
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Member not found or already connected' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.members SET user_id = v_request.user_id WHERE id = v_member_id;
  ELSE
    SELECT t.kind INTO v_kind FROM public.tenants AS t WHERE t.id = v_tenant;
    IF v_kind = 'trainer' THEN
      SELECT tr.id INTO v_trainer FROM public.trainers AS tr
      WHERE tr.tenant_id = v_tenant AND tr.status = 'active'
      ORDER BY (tr.metadata ->> 'is_owner') = 'true' DESC NULLS LAST, tr.created_at
      LIMIT 1;
    END IF;
    INSERT INTO public.members (tenant_id, first_name, last_name, email, phone, status, membership_type,
                                membership_status, join_date, trainer_id, user_id, metadata)
    VALUES (v_tenant, v_request.first_name, v_request.last_name, v_request.email, v_request.phone, 'pending',
            COALESCE((SELECT pl.name FROM public.plans AS pl WHERE pl.id = v_request.plan_id), 'New'),
            'inactive', public.attendance_local_date(v_tenant, now()), v_trainer, v_request.user_id,
            jsonb_build_object('source', 'marketplace', 'join_request_id', v_request.id,
                               'requested_plan_id', v_request.plan_id))
    RETURNING id INTO v_member_id;
  END IF;

  UPDATE public.join_requests
  SET status = 'accepted', member_id = v_member_id, response_note = v_note,
      resolved_at = now(), resolved_by = (SELECT auth.uid())
  WHERE id = v_request.id;

  RETURN v_member_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.join_request_decline(p_request_id uuid, p_note text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
  v_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'employee')
     OR NOT public.has_permission(v_tenant, 'members.manage') THEN
    RAISE EXCEPTION 'Answering requests requires permission to manage members' USING ERRCODE = '42501';
  END IF;
  IF v_note IS NOT NULL AND length(v_note) > 1000 THEN
    RAISE EXCEPTION 'Note is too long' USING ERRCODE = '22023';
  END IF;
  UPDATE public.join_requests
  SET status = 'declined', response_note = v_note, resolved_at = now(), resolved_by = (SELECT auth.uid())
  WHERE id = p_request_id AND tenant_id = v_tenant AND status = 'pending';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Request not found or already answered' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

-- Counts for the staff inbox badge.
CREATE OR REPLACE FUNCTION public.customer_request_counts()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_tenant uuid := public.get_user_tenant_id();
BEGIN
  IF v_tenant IS NULL OR NOT public.has_tenant_role(v_tenant, 'employee') THEN
    RETURN jsonb_build_object('join', 0, 'change', 0);
  END IF;
  RETURN jsonb_build_object(
    'join', (SELECT count(*) FROM public.join_requests WHERE tenant_id = v_tenant AND status = 'pending'),
    'change', (SELECT count(*) FROM public.membership_requests WHERE tenant_id = v_tenant AND status = 'pending')
  );
END;
$$;

-- --------------------------------------------------------------------------
-- 7. Privileges. Supabase grants every new public function to anon and
--    authenticated by default, so each is revoked first and granted back only to
--    the role that needs it.
-- --------------------------------------------------------------------------

REVOKE ALL ON FUNCTION public.tenants_kind_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.members_user_link_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_profiles_touch() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_invite_code_hash(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_is_listed(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_my_member(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_member_can_book(public.members) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.class_recount_bookings(uuid) FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.create_trainer_workspace(text, text[], text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.member_app_invite_create(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_search(text, text, text, text, text, boolean, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_profile(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.marketplace_request_join(uuid, text, text, text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_claim_invite(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_unlink(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_overview() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_classes(uuid, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_book_class(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_cancel_booking(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_request_change(uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.portal_withdraw_request(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.membership_request_resolve(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.join_request_accept(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.join_request_decline(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.customer_request_counts() FROM PUBLIC, anon, authenticated;

-- The marketplace is browsable without an account.
GRANT EXECUTE ON FUNCTION public.marketplace_search(text, text, text, text, text, boolean, integer, integer) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_profile(uuid) TO anon, authenticated;

GRANT EXECUTE ON FUNCTION public.create_trainer_workspace(text, text[], text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.member_app_invite_create(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.marketplace_request_join(uuid, text, text, text, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_claim_invite(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_unlink(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_overview() TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_classes(uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_book_class(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_cancel_booking(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_request_change(uuid, text, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.portal_withdraw_request(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.membership_request_resolve(uuid, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_request_accept(uuid, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.join_request_decline(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.customer_request_counts() TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. The owner console must not replace a live App Store subscription with a
--    manual grant either: Apple would keep charging the trainer, and only the
--    subscriber can cancel an App Store subscription. Same function as in
--    20261022210000_console_past_due_state.sql; only the provider guard changes.
--    (CREATE OR REPLACE keeps the existing grants.)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.platform_grant_access(
  p_tenant_id uuid,
  p_plan_tier text,
  p_until timestamptz,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_name text;
  v_before public.platform_subscriptions;
  v_after public.platform_subscriptions;
  v_had_row boolean;
BEGIN
  PERFORM public.require_platform_admin();

  IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'A reason of 3 to 500 characters is required' USING ERRCODE = '22023';
  END IF;
  IF p_plan_tier IS NULL OR p_plan_tier NOT IN ('starter', 'pro', 'enterprise', 'demo') THEN
    RAISE EXCEPTION 'Unknown plan tier' USING ERRCODE = '22023';
  END IF;
  IF p_until IS NOT NULL AND (p_until <= now() OR p_until > now() + interval '5 years') THEN
    RAISE EXCEPTION 'The end date must be in the future and within 5 years (leave it empty for no expiry)'
      USING ERRCODE = '22023';
  END IF;

  SELECT t.name INTO v_name FROM public.tenants AS t WHERE t.id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tenant not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_before
  FROM public.platform_subscriptions AS ps
  WHERE ps.tenant_id = p_tenant_id
  FOR UPDATE;
  v_had_row := FOUND;

  IF v_had_row
     AND v_before.payment_provider IN ('paddle', 'apple')
     AND public.platform_access_state(true, v_before.status, v_before.payment_provider,
                                      v_before.trial_end, v_before.current_period_end, v_before.grace_until)
         IN ('paid', 'trialing', 'past_due') THEN
    RAISE EXCEPTION '%', CASE WHEN v_before.payment_provider = 'apple'
      THEN 'This trainer pays through the App Store. Only they can cancel it, in their Apple ID settings.'
      ELSE 'This gym is billed through Paddle. Change or cancel its subscription in Paddle instead.' END
      USING ERRCODE = '55000';
  END IF;

  PERFORM set_config('app.platform_admin_write', 'on', true);

  INSERT INTO public.platform_subscriptions AS ps (
    tenant_id, status, plan_tier, amount, trial_end, current_period_end,
    payment_provider, payment_reference
  )
  VALUES (p_tenant_id, 'active', p_plan_tier, 0, NULL, p_until, 'manual', NULL)
  ON CONFLICT (tenant_id) DO UPDATE SET
    status = 'active',
    plan_tier = EXCLUDED.plan_tier,
    amount = 0,
    trial_end = NULL,
    current_period_end = EXCLUDED.current_period_end,
    payment_provider = 'manual',
    payment_reference = NULL
  RETURNING ps.* INTO v_after;

  PERFORM set_config('app.platform_admin_write', 'off', true);

  PERFORM public.platform_write_audit(
    'grant_access', p_tenant_id, v_name,
    jsonb_build_object(
      'reason', v_reason,
      'before', CASE WHEN v_had_row THEN public.platform_subscription_snapshot(v_before) END,
      'after', public.platform_subscription_snapshot(v_after)
    )
  );

  RETURN jsonb_build_object(
    'tenant_id', p_tenant_id,
    'access_state', public.platform_access_state(true, v_after.status, v_after.payment_provider,
                                                 v_after.trial_end, v_after.current_period_end)
  );
END;
$$;


COMMIT;
