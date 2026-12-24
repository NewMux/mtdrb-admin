-- What the owner sees of the newest parts, and of what goes wrong in people's hands.
--
--   * App problems. When MTDRB Go or the website stops working for somebody, it says so here:
--     the error, the page, the version, the kind of phone or browser and the language. Never
--     who it was, their address, or anything they logged. app_problem_report() can be called
--     without an account, takes little and cleans what it is given (app_problem_clean()), as
--     the app and the website did before sending. One line for each problem (app_problems) and
--     how many reports a day (app_problem_days): a phone or a browser sends one problem at
--     most once a day, so a report is about one person that day.
--   * The owner marks a problem fixed or ignored. A fixed one opens again by itself when a
--     version newer than any known at that moment still has it.
--   * Needs you says when something stops working for people, and when phone notifications
--     are not going out.
--   * platform_loops(): what public pages, invites, notifications and Apple Health bring.
--     Counts only: never who opened, joined or connected.
--   * Page names. The owner can give a business another name for its page, and take a name
--     away: it is held from then on (page_names_held), so nobody gets it by accident.
--
-- See DEPLOYMENT.md, "App problems" and "What the new parts bring".

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. App problems: what is kept
-- ---------------------------------------------------------------------------
CREATE TABLE public.app_problems (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app text NOT NULL CHECK (app IN ('ios', 'web')),
  -- The same words on the same page are the same problem.
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{32}$'),
  -- The worst it did to anybody: they could not buy, or paid and it did not open; the app
  -- closed; a page did not open; or something failed and the rest went on.
  kind text NOT NULL CHECK (kind IN ('payment', 'crash', 'screen', 'error')),
  message text NOT NULL CHECK (length(message) BETWEEN 1 AND 300),
  screen text CHECK (length(screen) <= 120),
  stack text CHECK (length(stack) <= 2000),
  first_version text CHECK (length(first_version) <= 40),
  last_version text CHECK (length(last_version) <= 40),
  last_system text CHECK (length(last_system) <= 60),
  last_language text CHECK (last_language IN ('en', 'ar')),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'fixed', 'ignored')),
  closed_at timestamptz,
  -- The newest version known when it was marked as fixed: people on it still have the problem.
  closed_version text CHECK (length(closed_version) <= 40),
  -- When it opened again by itself.
  came_back_at timestamptz,
  UNIQUE (app, fingerprint),
  CHECK ((status = 'open') = (closed_at IS NULL))
);
CREATE INDEX app_problems_seen_idx ON public.app_problems (last_seen_at DESC);
CREATE INDEX app_problems_new_idx ON public.app_problems (first_seen_at DESC);

CREATE TABLE public.app_problem_days (
  problem_id uuid NOT NULL REFERENCES public.app_problems (id) ON DELETE CASCADE,
  -- In UTC, like the rest of the owner console.
  day date NOT NULL,
  reports integer NOT NULL DEFAULT 0 CHECK (reports >= 0),
  PRIMARY KEY (problem_id, day)
);
CREATE INDEX app_problem_days_day_idx ON public.app_problem_days (day);

ALTER TABLE public.app_problems ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_problem_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_problems, public.app_problem_days FROM anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. App problems: taking a report
-- ---------------------------------------------------------------------------
-- Takes out what could be about a person: addresses, codes, numbers, Arabic (an error never is
-- in Arabic) and anything in quotes, unless the word before it says that it is a name in the
-- code. p_code: a list of places in the code, whose numbers and lines are kept.
CREATE FUNCTION public.app_problem_clean(p_text text, p_max integer, p_code boolean DEFAULT false)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
  v text := translate(left(COALESCE(p_text, ''), 8000), '‹›“”«»', '<>""""');
BEGIN
  v := regexp_replace(v, '[[:alnum:]._%+-]+@[[:alnum:].-]+\.[[:alpha:]]{2,}', '(email)', 'g');
  v := regexp_replace(v, '\m[a-z][a-z0-9+.-]*://[^[:space:]"''`<>()]*', '(address)', 'gi');
  v := regexp_replace(v, '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '(id)', 'gi');
  v := regexp_replace(v, '[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+([[:space:]]+[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+)*', '(text)', 'g');
  v := regexp_replace(v,
    '\m(property|properties|evaluating|reading|setting|method|constraint|column|relation|table|function|module|component|hook|prop|key|variable|parameter|named|type|enum|role|schema|policy|index|trigger|sequence|extension|operator|record|field|requirenativecomponent|getenforcing\(\.\.\.\))(:? \(?)(["''`])([^"''`\n]{1,120})\3',
    '\1\2‹\4›', 'gi');
  v := regexp_replace(v, '"[^"\n]*("|$|(?=\n))', '‹…›', 'g');
  v := regexp_replace(v, '`[^`\n]*(`|$|(?=\n))', '‹…›', 'g');
  v := regexp_replace(v, '(^|[^[:alnum:]])''[^''\n]*''(?![[:alnum:]])', '\1‹…›', 'g');
  v := regexp_replace(v, '\m(?=[a-z_-]*[0-9])(?=[0-9_-]*[a-z])[a-z0-9_-]{24,}\M', '(code)', 'gi');
  IF NOT p_code THEN
    v := regexp_replace(v, '\+?[0-9][0-9 ().-]{6,}[0-9]', '(number)', 'g');
    v := regexp_replace(v, '[0-9]{5,}', '(number)', 'g');
    v := regexp_replace(v, '[[:space:][:cntrl:]]+', ' ', 'g');
  END IF;
  RETURN NULLIF(btrim(left(btrim(translate(v, '‹›', '''''')), p_max)), '');
END;
$$;

-- A page's address without what is about somebody: no codes, no names, no question mark.
CREATE FUNCTION public.app_problem_place(p_screen text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT NULLIF(left(
    regexp_replace(
    regexp_replace(
    regexp_replace(
    regexp_replace(split_part(split_part(left(COALESCE(p_screen, ''), 400), '?', 1), '#', 1),
      '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '[id]', 'gi'),
      '^/(s|go|j)/[^/]+', '/\1/[name]'),
      '/[^/]*[0-9]{3,}[^/]*', '/[id]', 'g'),
      '[^A-Za-z0-9/_().\[\]-]', '', 'g'), 120), '');
$$;

-- "1.2.0 (14)" → {1,2,0,14}: compares versions number by number.
CREATE FUNCTION public.app_version_numbers(p_version text)
RETURNS integer[]
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT COALESCE(array_agg(x.m[1]::integer ORDER BY x.n), '{}'::integer[])
  FROM regexp_matches(left(COALESCE(p_version, ''), 40), '[0-9]{1,9}', 'g') WITH ORDINALITY AS x (m, n);
$$;

-- The newest version anybody has told us about.
CREATE FUNCTION public.app_newest_version(p_app text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT x.version FROM (
    SELECT p.last_version AS version FROM public.app_problems AS p WHERE p.app = p_app AND p.last_version IS NOT NULL
    UNION
    SELECT d.app_version FROM public.push_devices AS d WHERE p_app = 'ios' AND d.app_version IS NOT NULL
  ) AS x
  ORDER BY public.app_version_numbers(x.version) DESC, x.version DESC
  LIMIT 1;
$$;

-- What a phone or a browser sends the next time it can. Anybody may call it, so it never says
-- why something was not taken, and never reads who is asking.
CREATE FUNCTION public.app_problem_report(p_reports jsonb)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_one jsonb;
  v_app text;
  v_kind text;
  v_message text;
  v_screen text;
  v_stack text;
  v_version text;
  v_system text;
  v_language text;
  v_print text;
  v_old public.app_problems;
  v_id uuid;
  v_back boolean;
  v_taken integer := 0;
BEGIN
  IF p_reports IS NULL OR jsonb_typeof(p_reports) <> 'array' OR length(p_reports::text) > 40000 THEN
    RETURN 0;
  END IF;
  -- One address: a phone, or everybody on a gym's Wi-Fi.
  IF NOT public.check_rate_limit('app_problem:' || public.page_caller(), 30, 3600) THEN
    RETURN 0;
  END IF;

  FOR v_one IN SELECT x.v FROM jsonb_array_elements(p_reports) WITH ORDINALITY AS x (v, n) WHERE x.n <= 5 ORDER BY x.n LOOP
    CONTINUE WHEN jsonb_typeof(v_one) <> 'object';
    v_app := v_one ->> 'app';
    v_kind := v_one ->> 'kind';
    CONTINUE WHEN v_app IS NULL OR v_app NOT IN ('ios', 'web') OR v_kind IS NULL OR v_kind NOT IN ('payment', 'crash', 'screen', 'error');
    v_message := public.app_problem_clean(v_one ->> 'message', 300);
    -- Being offline is not a problem of ours, and a browser that says no more helps nobody.
    CONTINUE WHEN v_message IS NULL
      OR v_message ~* '(network request failed|failed to fetch|load failed|networkerror|connection appears to be offline|resizeobserver loop|^script error)';
    v_screen := public.app_problem_place(v_one ->> 'screen');
    v_stack := public.app_problem_clean(v_one ->> 'stack', 2000, true);
    v_version := NULLIF(left(regexp_replace(COALESCE(v_one ->> 'version', ''), '[^A-Za-z0-9.() -]', '', 'g'), 40), '');
    v_system := NULLIF(left(regexp_replace(COALESCE(v_one ->> 'system', ''), '[^A-Za-z0-9.,() -]', '', 'g'), 60), '');
    v_language := CASE WHEN v_one ->> 'language' IN ('en', 'ar') THEN v_one ->> 'language' END;
    -- "row 3" and "row 4" are one problem.
    v_print := md5(regexp_replace(lower(v_message), '[0-9]+', '#', 'g') || '|' || COALESCE(v_screen, ''));

    SELECT * INTO v_old FROM public.app_problems AS p WHERE p.app = v_app AND p.fingerprint = v_print FOR UPDATE;
    IF FOUND THEN
      v_id := v_old.id;
      v_back := v_old.status = 'fixed' AND v_version IS NOT NULL
        AND public.app_version_numbers(v_version) > public.app_version_numbers(v_old.closed_version);
      UPDATE public.app_problems AS p SET
        kind = CASE WHEN 'payment' IN (p.kind, v_kind) THEN 'payment' WHEN 'crash' IN (p.kind, v_kind) THEN 'crash'
                    WHEN 'screen' IN (p.kind, v_kind) THEN 'screen' ELSE 'error' END,
        stack = COALESCE(v_stack, p.stack),
        first_version = CASE WHEN p.first_version IS NULL OR public.app_version_numbers(v_version) < public.app_version_numbers(p.first_version)
                             THEN COALESCE(v_version, p.first_version) ELSE p.first_version END,
        last_version = CASE WHEN p.last_version IS NULL OR public.app_version_numbers(v_version) > public.app_version_numbers(p.last_version)
                            THEN COALESCE(v_version, p.last_version) ELSE p.last_version END,
        last_system = COALESCE(v_system, p.last_system),
        last_language = COALESCE(v_language, p.last_language),
        last_seen_at = now(),
        status = CASE WHEN v_back THEN 'open' ELSE p.status END,
        closed_at = CASE WHEN v_back THEN NULL ELSE p.closed_at END,
        closed_version = CASE WHEN v_back THEN NULL ELSE p.closed_version END,
        came_back_at = CASE WHEN v_back THEN now() ELSE p.came_back_at END
      WHERE p.id = v_id;
    ELSE
      -- Somebody could make up problems all day: forty new ones an hour, and two thousand kept.
      CONTINUE WHEN (SELECT count(*) FROM public.app_problems AS p WHERE p.first_seen_at > now() - interval '1 hour') >= 40;
      IF (SELECT count(*) FROM public.app_problems) >= 2000 THEN
        DELETE FROM public.app_problems AS p
        WHERE p.id = (SELECT q.id FROM public.app_problems AS q ORDER BY q.last_seen_at, q.id LIMIT 1);
      END IF;
      INSERT INTO public.app_problems (app, fingerprint, kind, message, screen, stack, first_version, last_version, last_system, last_language)
      VALUES (v_app, v_print, v_kind, v_message, v_screen, v_stack, v_version, v_version, v_system, v_language)
      ON CONFLICT (app, fingerprint) DO UPDATE SET last_seen_at = now()
      RETURNING id INTO v_id;
    END IF;

    INSERT INTO public.app_problem_days AS d (problem_id, day, reports)
    VALUES (v_id, (now() AT TIME ZONE 'UTC')::date, 1)
    ON CONFLICT (problem_id, day) DO UPDATE SET reports = d.reports + 1;
    v_taken := v_taken + 1;
  END LOOP;
  RETURN v_taken;
END;
$$;

-- Days are kept for three months; a problem nobody has met for six is forgotten.
CREATE FUNCTION public.app_problems_tidy()
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_removed integer;
BEGIN
  DELETE FROM public.app_problem_days AS d WHERE d.day < (now() AT TIME ZONE 'UTC')::date - 90;
  DELETE FROM public.app_problems AS p WHERE p.last_seen_at < now() - interval '180 days';
  GET DIAGNOSTICS v_removed = ROW_COUNT;
  RETURN v_removed;
END;
$$;

-- pg_cron is a Supabase extension; a plain Postgres (the tests) goes without the schedule.
DO $cron$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    RAISE NOTICE 'pg_cron is not available here; old app problems are not removed on their own';
    RETURN;
  END IF;
  CREATE EXTENSION IF NOT EXISTS pg_cron;
  PERFORM cron.unschedule(j.jobid) FROM cron.job AS j WHERE j.jobname = 'app-problems-tidy';
  PERFORM cron.schedule('app-problems-tidy', '41 3 * * *', 'select public.app_problems_tidy()');
END
$cron$;

-- ---------------------------------------------------------------------------
-- 3. App problems: the owner's page
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.platform_app_problems(p_status text DEFAULT 'open', p_app text DEFAULT NULL, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '5s'
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'UTC')::date;
BEGIN
  PERFORM public.require_platform_admin();
  IF p_status IS NULL OR p_status NOT IN ('open', 'fixed', 'ignored') OR (p_app IS NOT NULL AND p_app NOT IN ('ios', 'web')) THEN
    RAISE EXCEPTION 'Unknown filter' USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object(
    'generated_at', now(),
    'counts', (
      SELECT jsonb_build_object('open', count(*) FILTER (WHERE p.status = 'open'), 'fixed', count(*) FILTER (WHERE p.status = 'fixed'),
                                'ignored', count(*) FILTER (WHERE p.status = 'ignored'))
      FROM public.app_problems AS p WHERE p_app IS NULL OR p.app = p_app),
    'total', (SELECT count(*) FROM public.app_problems AS p WHERE p.status = p_status AND (p_app IS NULL OR p.app = p_app)),
    -- Which versions of MTDRB Go people have: phones that can be reached, newest first.
    'versions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('version', x.version, 'phones', x.phones) ORDER BY public.app_version_numbers(x.version) DESC, x.version DESC)
      FROM (SELECT d.app_version AS version, count(*) AS phones FROM public.push_devices AS d
            WHERE d.app_version IS NOT NULL AND d.seen_at > now() - interval '30 days'
            GROUP BY d.app_version ORDER BY public.app_version_numbers(d.app_version) DESC LIMIT 6) AS x), '[]'::jsonb),
    'rows', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
          'id', x.id, 'app', x.app, 'kind', x.kind, 'message', x.message, 'screen', x.screen, 'stack', x.stack,
          'first_version', x.first_version, 'last_version', x.last_version, 'last_system', x.last_system, 'last_language', x.last_language,
          'first_seen_at', x.first_seen_at, 'last_seen_at', x.last_seen_at, 'status', x.status,
          'closed_at', x.closed_at, 'closed_version', x.closed_version, 'came_back_at', x.came_back_at,
          'reports_7d', x.week, 'reports_30d', x.month,
          -- The last 14 days, oldest first.
          'days', (SELECT jsonb_agg(COALESCE(d.reports, 0) ORDER BY g.n DESC) FROM generate_series(0, 13) AS g (n)
                   LEFT JOIN public.app_problem_days AS d ON d.problem_id = x.id AND d.day = v_today - g.n)
        ) ORDER BY x.place)
      FROM (
        SELECT p.*, r.week, r.month,
          row_number() OVER (ORDER BY
            CASE WHEN p_status <> 'open' THEN p.closed_at END DESC NULLS LAST,
            CASE p.kind WHEN 'payment' THEN 0 WHEN 'crash' THEN 1 WHEN 'screen' THEN 2 ELSE 3 END, r.week DESC, p.last_seen_at DESC, p.id) AS place
        FROM public.app_problems AS p
        CROSS JOIN LATERAL (
          SELECT COALESCE(sum(d.reports) FILTER (WHERE d.day > v_today - 7), 0) AS week, COALESCE(sum(d.reports), 0) AS month
          FROM public.app_problem_days AS d WHERE d.problem_id = p.id AND d.day > v_today - 30) AS r
        WHERE p.status = p_status AND (p_app IS NULL OR p.app = p_app)
        ORDER BY place
        LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100) OFFSET GREATEST(COALESCE(p_offset, 0), 0)
      ) AS x), '[]'::jsonb)
  );
END;
$$;

CREATE FUNCTION public.platform_app_problem_set(p_id uuid, p_status text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_old public.app_problems;
BEGIN
  PERFORM public.require_platform_admin();
  IF p_status IS NULL OR p_status NOT IN ('open', 'fixed', 'ignored') THEN
    RAISE EXCEPTION 'Unknown status' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_old FROM public.app_problems AS p WHERE p.id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Problem not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_old.status = p_status THEN
    RETURN;
  END IF;
  UPDATE public.app_problems AS p SET
    status = p_status,
    closed_at = CASE WHEN p_status <> 'open' THEN now() END,
    closed_version = CASE WHEN p_status = 'fixed' THEN public.app_newest_version(p.app) END,
    came_back_at = NULL
  WHERE p.id = p_id;
  PERFORM public.platform_write_audit('set_problem', NULL, NULL, jsonb_build_object(
    'id', p_id, 'app', v_old.app, 'message', left(v_old.message, 120), 'from', v_old.status, 'to', p_status));
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Needs you
-- ---------------------------------------------------------------------------
-- Unchanged but for two more things to say: crash:<id> and push:stopped.
CREATE OR REPLACE FUNCTION public.platform_today_items()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  WITH facts AS (
    SELECT * FROM public.platform_tenant_facts()
  ),
  all_items AS (
    -- function:<name>
    SELECT
      'function:' || fe.function_name AS item_key,
      'urgent'::text AS urgency,
      'function'::text AS kind,
      fe.function_name || ' is failing' AS title,
      count(*) || CASE WHEN count(*) = 1 THEN ' error' ELSE ' errors' END || ' in the last hour. Latest: '
        || COALESCE((
          SELECT left(x.message, 200)
          FROM public.platform_function_errors AS x
          WHERE x.function_name = fe.function_name
          ORDER BY x.created_at DESC, x.id DESC
          LIMIT 1
        ), '') AS detail,
      min(fe.created_at) AS since,
      NULL::uuid AS tenant_id,
      NULL::uuid AS user_id,
      NULL::text AS email
    FROM public.platform_function_errors AS fe
    WHERE fe.created_at > now() - interval '60 minutes'
    GROUP BY fe.function_name

    UNION ALL
    -- reports:<community id>: the community's name, its owner's email, how
    -- many reports, the oldest one's age and reason; never the post or who
    -- reported it.
    SELECT
      'reports:' || c.id,
      'urgent',
      'reports',
      'Community report open ' || r.hours || ' hours: ' || left(c.name, 60),
      r.open_reports || CASE WHEN r.open_reports = 1 THEN ' open report' ELSE ' open reports' END
        || ', the oldest ' || r.hours || ' hours old (' || r.oldest_reason || ')',
      r.oldest_at,
      NULL::uuid,
      c.owner_id,
      u.email::text
    FROM (
      SELECT
        cr.community_id,
        count(*) AS open_reports,
        min(cr.created_at) AS oldest_at,
        floor(extract(epoch FROM now() - min(cr.created_at)) / 3600)::integer AS hours,
        (array_agg(cr.reason ORDER BY cr.created_at, cr.id))[1] AS oldest_reason
      FROM public.community_reports AS cr
      WHERE cr.resolved_at IS NULL
      GROUP BY cr.community_id
      HAVING min(cr.created_at) <= now() - interval '20 hours'
    ) AS r
    JOIN public.communities AS c ON c.id = r.community_id
    LEFT JOIN auth.users AS u ON u.id = c.owner_id

    UNION ALL
    -- site:down
    SELECT
      'site:down',
      'urgent',
      'site',
      'The website is not answering',
      'The last ' || h.consecutive_failures || ' checks of mtdrb.net failed',
      COALESCE((
        SELECT min(sc.checked_at)
        FROM public.platform_site_checks AS sc
        WHERE NOT sc.ok
          AND sc.checked_at > COALESCE(
            (SELECT max(good.checked_at) FROM public.platform_site_checks AS good WHERE good.ok),
            '-infinity'::timestamptz
          )
      ), h.checked_at),
      NULL::uuid,
      NULL::uuid,
      NULL::text
    FROM public.platform_health_checks AS h
    WHERE h.check_name = 'site' AND NOT h.ok AND h.consecutive_failures >= 2

    UNION ALL
    -- email:unconfirmed: a symptom (check SMTP), not a delivery report
    SELECT
      'email:unconfirmed',
      'urgent',
      'email',
      'Sign-up emails may not be arriving',
      s.n || ' people signed up with an email address between 24 hours and 1 hour ago and none has confirmed it. Check the email (SMTP) settings.',
      s.first_at,
      NULL::uuid,
      NULL::uuid,
      NULL::text
    FROM (
      SELECT count(*) AS n, count(u.email_confirmed_at) AS confirmed, min(u.created_at) AS first_at
      FROM auth.users AS u
      WHERE u.created_at >= now() - interval '24 hours'
        AND u.created_at < now() - interval '1 hour'
        AND u.invited_at IS NULL
        AND u.deleted_at IS NULL
        AND NOT COALESCE(u.is_anonymous, false)
        AND u.raw_app_meta_data ->> 'provider' = 'email'
    ) AS s
    WHERE s.n >= 3 AND s.confirmed = 0

    UNION ALL
    -- sync:failing
    SELECT
      'sync:failing',
      'urgent',
      'sync',
      'App Store purchases are not syncing',
      'apple-subscription-sync recorded an error and no App Store event arrived in the last hour',
      (
        SELECT min(fe.created_at)
        FROM public.platform_function_errors AS fe
        WHERE fe.function_name = 'apple-subscription-sync' AND fe.created_at > now() - interval '60 minutes'
      ),
      NULL::uuid,
      NULL::uuid,
      NULL::text
    WHERE EXISTS (
        SELECT 1 FROM public.platform_function_errors AS fe
        WHERE fe.function_name = 'apple-subscription-sync' AND fe.created_at > now() - interval '60 minutes'
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.platform_billing_events AS be
        WHERE be.received_at > now() - interval '60 minutes'
      )

    UNION ALL
    -- payment:<tenant id>: never for a test purchase
    SELECT
      'payment:' || f.id,
      'today',
      'payment',
      'Payment failing: ' || left(f.name, 80),
      CASE WHEN f.grace_until IS NOT NULL
        THEN 'The renewal payment failed; access continues until '
          || to_char(f.grace_until AT TIME ZONE 'UTC', 'DD Mon YYYY') || ' while it is retried'
        ELSE 'The renewal payment failed'
      END,
      COALESCE(f.current_period_end, f.created_at),
      f.id,
      NULL::uuid,
      f.admin_email
    FROM facts AS f
    WHERE f.access_state = 'past_due' AND NOT f.is_test

    UNION ALL
    -- ending:<tenant id>: the owner's free access
    SELECT
      'ending:' || f.id,
      'today',
      'ending',
      'Free access ends soon: ' || left(f.name, 80),
      'Free access ends on ' || to_char(f.ends_at AT TIME ZONE 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC',
      f.ends_at - interval '3 days',
      f.id,
      NULL::uuid,
      f.admin_email
    FROM facts AS f
    WHERE f.access_state = 'complimentary'
      AND f.ends_at IS NOT NULL
      AND f.ends_at <= now() + interval '3 days'

    UNION ALL
    -- ending-tracker:<user id>: the owner's free personal tracker
    SELECT
      'ending-tracker:' || g.user_id,
      'today',
      'ending-tracker',
      'Free tracker ends soon: ' || COALESCE(u.email::text, 'a customer'),
      'Free personal tracker access ends on ' || to_char(g.until AT TIME ZONE 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC',
      g.until - interval '3 days',
      NULL::uuid,
      g.user_id,
      u.email::text
    FROM public.platform_tracking_grants AS g
    LEFT JOIN auth.users AS u ON u.id = g.user_id
    WHERE g.until IS NOT NULL
      AND g.until > now()
      AND g.until <= now() + interval '3 days'

    UNION ALL
    -- stuck:<tenant id>
    SELECT
      'stuck:' || f.id,
      'today',
      'stuck',
      left(f.name, 80) || ' has not subscribed',
      'Signed up ' || floor(extract(epoch FROM now() - f.created_at) / 86400)::integer || ' days ago and has no plan yet',
      f.created_at + interval '3 days',
      f.id,
      NULL::uuid,
      f.admin_email
    FROM facts AS f
    WHERE f.access_state = 'awaiting_activation'
      AND f.created_at <= now() - interval '3 days'

    UNION ALL
    -- setup:<SECRET>: the names the setup check found missing (never a value)
    SELECT
      'setup:' || m.secret_name,
      'today',
      'setup',
      m.secret_name || ' is not set',
      'Add it in Supabase: Edge Functions, Secrets',
      h.checked_at,
      NULL::uuid,
      NULL::uuid,
      NULL::text
    FROM public.platform_health_checks AS h
    CROSS JOIN LATERAL jsonb_array_elements_text(
      CASE WHEN jsonb_typeof(h.detail -> 'missing') = 'array' THEN h.detail -> 'missing' ELSE '[]'::jsonb END
    ) AS m(secret_name)
    WHERE h.check_name = 'setup' AND m.secret_name ~ '^[A-Z0-9_]{1,64}$'

    UNION ALL
    -- setup:alert-job
    SELECT
      'setup:alert-job',
      'today',
      'setup',
      'The alert check is not running',
      CASE WHEN j.last_at IS NULL
        THEN 'No check has been recorded yet'
        ELSE 'No check has been recorded since ' || to_char(j.last_at AT TIME ZONE 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC'
      END,
      j.last_at + interval '60 minutes',
      NULL::uuid,
      NULL::uuid,
      NULL::text
    FROM (SELECT max(h.checked_at) AS last_at FROM public.platform_health_checks AS h) AS j
    WHERE j.last_at IS NULL OR j.last_at <= now() - interval '60 minutes'

    UNION ALL
    -- crash:<problem id>: something in MTDRB Go or on the website stopped working for people
    -- today or yesterday. Somebody who could not buy is urgent at once. The five that most met;
    -- one that lets people go on only when it is everywhere.
    SELECT x.* FROM (
      SELECT
        'crash:' || p.id,
        CASE WHEN p.kind = 'payment' OR (p.kind <> 'error' AND r.recent >= 5) THEN 'urgent' ELSE 'today' END,
        'crash',
        CASE p.kind
          WHEN 'payment' THEN 'Buying a subscription does not work for somebody'
          WHEN 'crash' THEN CASE p.app WHEN 'ios' THEN 'MTDRB Go closes by itself' ELSE 'The website stops by itself' END
          WHEN 'screen' THEN CASE p.app WHEN 'ios' THEN 'A page in MTDRB Go does not open' ELSE 'A page of the website does not open' END
          ELSE CASE p.app WHEN 'ios' THEN 'Something in MTDRB Go keeps failing' ELSE 'Something on the website keeps failing' END
        END || COALESCE(': ' || left(p.screen, 60), ''),
        r.recent || CASE WHEN r.recent = 1 THEN ' report' ELSE ' reports' END || ' today and yesterday'
          || COALESCE(', newest version ' || p.last_version, '') || '. ' || left(p.message, 160),
        COALESCE(p.came_back_at, p.first_seen_at),
        NULL::uuid,
        NULL::uuid,
        NULL::text
      FROM public.app_problems AS p
      CROSS JOIN LATERAL (
        SELECT COALESCE(sum(d.reports), 0) AS recent FROM public.app_problem_days AS d
        WHERE d.problem_id = p.id AND d.day >= (now() AT TIME ZONE 'UTC')::date - 1
      ) AS r
      WHERE p.status = 'open' AND p.last_seen_at > now() - interval '48 hours'
        AND r.recent >= CASE WHEN p.kind = 'error' THEN 10 ELSE 1 END
      ORDER BY (p.kind <> 'payment'), (p.kind = 'error'), r.recent DESC, p.last_seen_at DESC, p.id
      LIMIT 5
    ) AS x

    UNION ALL
    -- push:stopped: phone notifications wait, or Expo refuses them
    SELECT
      'push:stopped',
      'urgent',
      'push',
      'Phone notifications are not going out',
      concat_ws(' ', s.problem, CASE WHEN w.n > 0
        THEN w.n || CASE WHEN w.n = 1 THEN ' has' ELSE ' have' END || ' waited more than an hour.' END),
      LEAST(CASE WHEN s.problem IS NOT NULL THEN s.problem_at END, w.oldest),
      NULL::uuid,
      NULL::uuid,
      NULL::text
    FROM public.push_status AS s
    CROSS JOIN (
      SELECT count(*) AS n, min(n.send_after) AS oldest FROM public.app_notices AS n
      WHERE n.push = 'queued' AND n.send_after < now() - interval '1 hour'
    ) AS w
    WHERE public.feature_is_on('notifications')
      AND ((s.problem IS NOT NULL AND s.problem_at > now() - interval '24 hours') OR w.n > 0)
  ),
  hidden_keys AS (
    SELECT hd.item_key, hd.hidden_until
    FROM public.platform_today_hidden AS hd
    WHERE hd.hidden_until > now()
  ),
  shown AS (
    SELECT ai.*
    FROM all_items AS ai
    WHERE NOT EXISTS (SELECT 1 FROM hidden_keys AS hk WHERE hk.item_key = ai.item_key)
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'headline', jsonb_build_object(
      'new_accounts_24h',
        (SELECT count(*) FROM public.platform_customer_facts() AS c WHERE c.created_at >= now() - interval '24 hours')
        + (SELECT count(*) FROM public.tenants AS t WHERE t.created_at >= now() - interval '24 hours'),
      'paying', (SELECT lc.paying_businesses FROM public.platform_live_plan_counts() AS lc),
      'open_items', (SELECT count(*) FROM shown)
    ),
    'items', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'key', s.item_key,
          'urgency', s.urgency,
          'kind', s.kind,
          'title', s.title,
          'detail', s.detail,
          'since', s.since,
          'tenant_id', s.tenant_id,
          'user_id', s.user_id,
          'email', s.email
        )
        ORDER BY (s.urgency = 'urgent') DESC, s.since ASC NULLS LAST, s.item_key
      )
      FROM shown AS s
    ), '[]'::jsonb),
    'hidden', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object('key', ai.item_key, 'title', ai.title, 'hidden_until', hk.hidden_until)
        ORDER BY hk.hidden_until, ai.item_key
      )
      FROM all_items AS ai
      JOIN hidden_keys AS hk ON hk.item_key = ai.item_key
    ), '[]'::jsonb),
    'job', jsonb_build_object(
      'last_check_at', (SELECT max(hc.checked_at) FROM public.platform_health_checks AS hc),
      'last_morning_at', (SELECT max(al.sent_at) FROM public.platform_alert_log AS al WHERE al.kind = 'morning' AND al.ok)
    )
  )
  INTO v_result;

  RETURN v_result;
END;
$function$;

-- Unchanged but for the functions added since, and two more lines about how things are.
CREATE OR REPLACE FUNCTION public.platform_today()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE 'UTC')::date;
  v_health jsonb;
BEGIN
  PERFORM public.require_platform_admin();

  SELECT jsonb_build_object(
    'site', COALESCE((
      SELECT jsonb_build_object(
        'ok', h.ok,
        'consecutive_failures', h.consecutive_failures,
        'checked_at', h.checked_at,
        'detail', h.detail
      )
      FROM public.platform_health_checks AS h
      WHERE h.check_name = 'site'
    ), jsonb_build_object(
      'ok', NULL::boolean, 'consecutive_failures', 0, 'checked_at', NULL::timestamptz, 'detail', NULL::jsonb
    )),
    -- the last 30 UTC days, oldest first, days without a check included
    'site_days', (
      SELECT jsonb_agg(
        jsonb_build_object('day', x.day, 'checks', x.checks, 'failed', x.failed)
        ORDER BY x.day
      )
      FROM (
        SELECT
          dl.day,
          count(sc.checked_at) AS checks,
          count(sc.checked_at) FILTER (WHERE NOT sc.ok) AS failed
        FROM (SELECT v_today - g AS day FROM generate_series(0, 29) AS g) AS dl
        LEFT JOIN public.platform_site_checks AS sc
          ON sc.checked_at >= dl.day::timestamp AT TIME ZONE 'UTC'
         AND sc.checked_at < (dl.day + 1)::timestamp AT TIME ZONE 'UTC'
        GROUP BY dl.day
      ) AS x
    ),
    'setup', COALESCE((
      SELECT jsonb_build_object(
        'ok', h.ok,
        'missing', CASE WHEN jsonb_typeof(h.detail -> 'missing') = 'array' THEN h.detail -> 'missing' ELSE '[]'::jsonb END,
        'checked_at', h.checked_at
      )
      FROM public.platform_health_checks AS h
      WHERE h.check_name = 'setup'
    ), jsonb_build_object('ok', NULL::boolean, 'missing', '[]'::jsonb, 'checked_at', NULL::timestamptz)),
    -- every function with an error in 7 days, plus the ones the product runs on
    'functions', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'name', x.function_name,
          'errors_24h', x.errors_24h,
          'errors_7d', x.errors_7d,
          'last_error_at', x.last_error_at,
          'last_message', x.last_message
        )
        ORDER BY x.errors_24h DESC, x.errors_7d DESC, x.function_name
      )
      FROM (
        SELECT
          n.function_name,
          (SELECT count(*) FROM public.platform_function_errors AS e
           WHERE e.function_name = n.function_name AND e.created_at > now() - interval '24 hours') AS errors_24h,
          (SELECT count(*) FROM public.platform_function_errors AS e
           WHERE e.function_name = n.function_name AND e.created_at > now() - interval '7 days') AS errors_7d,
          (SELECT max(e.created_at) FROM public.platform_function_errors AS e
           WHERE e.function_name = n.function_name) AS last_error_at,
          (SELECT left(e.message, 200) FROM public.platform_function_errors AS e
           WHERE e.function_name = n.function_name
           ORDER BY e.created_at DESC, e.id DESC
           LIMIT 1) AS last_message
        FROM (
          SELECT DISTINCT e.function_name
          FROM public.platform_function_errors AS e
          WHERE e.created_at > now() - interval '7 days'
          UNION
          SELECT unnest(ARRAY[
            'apple-subscription-sync', 'delete-account', 'invite-staff',
            'platform-invite-gym', 'attendance-ingest', 'mtdrb-mcp',
            'push-send', 'member-automations', 'platform-alerts', 'platform-delete-business', 'calendar-feed'
          ]::text[])
        ) AS n
      ) AS x
    ), '[]'::jsonb),
    -- email sign-ups (as email:unconfirmed counts them) between 24 hours and 1
    -- hour ago: someone who signed up in the last hour still has time to
    -- confirm, so they are not counted yet
    'signup_emails', (
      SELECT jsonb_build_object(
        'signed_up_24h', count(*),
        'confirmed_within_hour', count(*) FILTER (
          WHERE u.email_confirmed_at IS NOT NULL AND u.email_confirmed_at <= u.created_at + interval '1 hour'
        )
      )
      FROM auth.users AS u
      WHERE u.created_at >= now() - interval '24 hours'
        AND u.created_at < now() - interval '1 hour'
        AND u.invited_at IS NULL
        AND u.deleted_at IS NULL
        AND NOT COALESCE(u.is_anonymous, false)
        AND u.raw_app_meta_data ->> 'provider' = 'email'
    ),
    'billing', jsonb_build_object(
      'events_24h', (SELECT count(*) FROM public.platform_billing_events AS be WHERE be.received_at > now() - interval '24 hours'),
      'last_event_at', (SELECT max(be.received_at) FROM public.platform_billing_events AS be),
      'sync_errors_7d', (
        SELECT count(*) FROM public.platform_function_errors AS fe
        WHERE fe.function_name = 'apple-subscription-sync' AND fe.created_at > now() - interval '7 days'
      )
    ),
    'problems', (
      SELECT jsonb_build_object(
        'open', (SELECT count(*) FROM public.app_problems AS p WHERE p.status = 'open'),
        'new_7d', (SELECT count(*) FROM public.app_problems AS p WHERE p.status = 'open' AND p.first_seen_at > now() - interval '7 days'),
        'reports_7d', COALESCE(sum(d.reports), 0),
        'stopped_7d', COALESCE(sum(d.reports) FILTER (WHERE p.kind IN ('crash', 'screen')), 0)
      )
      FROM public.app_problem_days AS d
      JOIN public.app_problems AS p ON p.id = d.problem_id
      WHERE d.day > v_today - 7
    ),
    'notifications', (
      SELECT jsonb_build_object(
        'on', public.feature_is_on('notifications'),
        'phones', (SELECT count(*) FROM public.push_devices),
        'waiting', (SELECT count(*) FROM public.app_notices AS n WHERE n.push = 'queued' AND n.send_after <= now()),
        'sent_24h', (SELECT count(*) FROM public.app_notices AS n WHERE n.push = 'sent' AND n.created_at > now() - interval '24 hours'),
        'failed_24h', (SELECT count(*) FROM public.app_notices AS n WHERE n.push = 'failed' AND n.created_at > now() - interval '24 hours'),
        'problem', s.problem,
        'problem_at', s.problem_at,
        'working_at', s.working_at
      )
      FROM public.push_status AS s
    ),
    'alerts_sent', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object('sent_at', a.sent_at, 'kind', a.kind, 'subject', a.subject, 'ok', a.ok)
        ORDER BY a.sent_at DESC, a.id DESC
      )
      FROM (
        SELECT al.id, al.sent_at, al.kind, al.subject, al.ok
        FROM public.platform_alert_log AS al
        ORDER BY al.sent_at DESC, al.id DESC
        LIMIT 10
      ) AS a
    ), '[]'::jsonb),
    'recent_changes', COALESCE((
      SELECT jsonb_agg(z ORDER BY z.created_at DESC, z.id DESC)
      FROM (
        SELECT l.id, l.created_at, l.actor_email, l.action, l.tenant_id, l.tenant_name, l.details
        FROM public.platform_audit_log AS l
        ORDER BY l.created_at DESC, l.id DESC
        LIMIT 10
      ) AS z
    ), '[]'::jsonb)
  )
  INTO v_health;

  RETURN public.platform_today_items() || jsonb_build_object('health', v_health);
END;
$function$;

-- Unchanged but for the keys of the two new things.
CREATE OR REPLACE FUNCTION public.platform_hide_today_item(p_key text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_until timestamptz := now() + interval '7 days';
BEGIN
  PERFORM public.require_platform_admin();

  IF p_key IS NULL
     OR p_key !~ '^(function|reports|site|email|sync|payment|ending|ending-tracker|stuck|setup|crash|push):[A-Za-z0-9_.:-]{1,180}$' THEN
    RAISE EXCEPTION 'Unknown item' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.platform_today_hidden AS h (item_key, hidden_until, hidden_by, hidden_at)
  VALUES (p_key, v_until, (SELECT auth.uid()), now())
  ON CONFLICT (item_key) DO UPDATE SET
    hidden_until = EXCLUDED.hidden_until,
    hidden_by = EXCLUDED.hidden_by,
    hidden_at = EXCLUDED.hidden_at;

  PERFORM public.platform_write_audit('hide_item', NULL, NULL, jsonb_build_object('key', p_key, 'hidden_until', v_until));
END;
$function$;

CREATE OR REPLACE FUNCTION public.platform_unhide_today_item(p_key text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  PERFORM public.require_platform_admin();

  IF p_key IS NULL
     OR p_key !~ '^(function|reports|site|email|sync|payment|ending|ending-tracker|stuck|setup|crash|push):[A-Za-z0-9_.:-]{1,180}$' THEN
    RAISE EXCEPTION 'Unknown item' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.platform_today_hidden AS h WHERE h.item_key = p_key;
  IF FOUND THEN
    PERFORM public.platform_write_audit('unhide_item', NULL, NULL, jsonb_build_object('key', p_key));
  END IF;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 5. What the new parts bring
-- ---------------------------------------------------------------------------
CREATE FUNCTION public.platform_loops(p_days integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET statement_timeout = '5s'
AS $$
DECLARE
  v_from timestamptz;
  -- Days on a page are the business's own, and an invite's are Riyadh's.
  v_today date := (now() AT TIME ZONE 'Asia/Riyadh')::date;
  v_first date;
  v_notices timestamptz;
  v_result jsonb;
BEGIN
  PERFORM public.require_platform_admin();
  IF p_days IS NULL OR p_days NOT IN (7, 30, 90, 365) THEN
    RAISE EXCEPTION 'Choose 7, 30, 90 or 365 days' USING ERRCODE = '22023';
  END IF;
  v_from := now() - make_interval(days => p_days);
  v_first := v_today - (p_days - 1);
  v_notices := GREATEST(v_from, now() - interval '60 days');

  WITH live AS (
    -- Pages people can open now, of businesses that are not test purchases.
    SELECT f.id, f.kind FROM public.platform_tenant_facts() AS f
    JOIN public.business_pages AS p ON p.tenant_id = f.id AND p.page_on
    WHERE f.access_state IN ('paid', 'complimentary', 'trialing', 'past_due') AND NOT f.is_test
      AND NOT EXISTS (SELECT 1 FROM public.platform_suspensions AS s WHERE s.tenant_id = f.id)
      AND NOT EXISTS (SELECT 1 FROM public.marketplace_blocks AS b WHERE b.tenant_id = f.id)
  ),
  visits AS (
    SELECT d.* FROM public.business_page_days AS d WHERE d.day >= v_first
  ),
  before AS (
    -- The same number of days before; a page's days are kept for about 400.
    SELECT COALESCE(sum(d.views), 0) AS views, COALESCE(sum(d.contacts), 0) AS contacts, COALESCE(sum(d.enquiries), 0) AS enquiries
    FROM public.business_page_days AS d WHERE d.day >= v_first - p_days AND d.day < v_first
  ),
  friends AS (
    SELECT i.* FROM public.friend_invites AS i WHERE i.joined_at >= v_from
  ),
  notices AS (
    SELECT n.kind, n.push, n.read_at FROM public.app_notices AS n WHERE n.created_at >= v_notices
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'days', p_days,
    'pages', jsonb_build_object(
      'gyms', (SELECT count(*) FROM live WHERE live.kind = 'gym'),
      'trainers', (SELECT count(*) FROM live WHERE live.kind = 'trainer'),
      'views', (SELECT COALESCE(sum(v.views), 0) FROM visits AS v),
      'contacts', (SELECT COALESCE(sum(v.contacts), 0) FROM visits AS v),
      'enquiries', (SELECT COALESCE(sum(v.enquiries), 0) FROM visits AS v),
      'before', CASE WHEN p_days <= 90 THEN (SELECT to_jsonb(b) FROM before AS b) END,
      'daily', (SELECT jsonb_agg(jsonb_build_object('day', x.day, 'views', x.views) ORDER BY x.day)
                FROM (SELECT v_first + g.n AS day, COALESCE(sum(v.views), 0) AS views FROM generate_series(0, p_days - 1) AS g (n)
                      LEFT JOIN visits AS v ON v.day = v_first + g.n GROUP BY g.n) AS x),
      'sources', COALESCE((SELECT jsonb_agg(jsonb_build_object('source', x.source, 'views', x.views, 'enquiries', x.enquiries) ORDER BY x.views DESC, x.source)
                  FROM (SELECT v.source, sum(v.views) AS views, sum(v.enquiries) AS enquiries FROM visits AS v GROUP BY v.source) AS x
                  WHERE x.views + x.enquiries > 0), '[]'::jsonb),
      -- An enquiry becomes a lead; a lead becomes a customer.
      'leads', (SELECT count(*) FROM public.leads AS l WHERE l.from_page AND l.created_at >= v_from),
      'leads_won', (SELECT count(*) FROM public.leads AS l WHERE l.from_page AND l.created_at >= v_from AND l.stage = 'won'),
      'top', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'kind', x.kind, 'handle', x.handle,
                                                           'views', x.views, 'contacts', x.contacts, 'enquiries', x.enquiries) ORDER BY x.views DESC, x.name)
              FROM (SELECT t.id, t.name, t.kind, l.handle, s.views, s.contacts, s.enquiries
                    FROM (SELECT v.tenant_id, sum(v.views) AS views, sum(v.contacts) AS contacts, sum(v.enquiries) AS enquiries
                          FROM visits AS v GROUP BY v.tenant_id) AS s
                    JOIN public.tenants AS t ON t.id = s.tenant_id
                    LEFT JOIN public.business_links AS l ON l.tenant_id = t.id AND l.is_current
                    WHERE s.views > 0 ORDER BY s.views DESC, t.name LIMIT 8) AS x), '[]'::jsonb)),
    'invites', jsonb_build_object(
      'kinds', (SELECT jsonb_agg(jsonb_build_object('kind', k.kind, 'opened', COALESCE(c.opened, 0), 'used', COALESCE(c.used, 0)) ORDER BY k.n)
                FROM unnest(ARRAY['friend', 'business', 'member', 'community']) WITH ORDINALITY AS k (kind, n)
                LEFT JOIN (SELECT i.kind, sum(i.opened) AS opened, sum(i.used) AS used FROM public.invite_counts AS i WHERE i.day >= v_first GROUP BY i.kind) AS c
                  ON c.kind = k.kind),
      -- Whoever could not be connected by the link itself asked, and staff answer.
      'asked', (SELECT count(*) FROM public.join_requests AS j WHERE j.via = 'link' AND j.created_at >= v_from),
      'accepted', (SELECT count(*) FROM public.join_requests AS j WHERE j.via = 'link' AND j.created_at >= v_from AND j.status = 'accepted'),
      'waiting', (SELECT count(*) FROM public.join_requests AS j WHERE j.via = 'link' AND j.status = 'pending')),
    'friends', jsonb_build_object(
      'on', public.feature_is_on('friend_invites'),
      'joined', (SELECT count(*) FROM friends),
      'active', (SELECT count(*) FROM friends AS f WHERE f.active_at IS NOT NULL),
      -- A free trial is not buying.
      'bought', (SELECT count(*) FROM friends AS f
                 JOIN public.app_entitlements AS e ON e.user_id = f.friend_id AND e.entitlement = 'tracking' AND NOT e.sandbox AND NOT e.is_trial),
      'inviters', (SELECT count(DISTINCT f.inviter_id) FROM friends AS f),
      'days_given', (SELECT COALESCE(sum(d.days), 0) FROM public.friend_days AS d WHERE d.earned_at >= v_from),
      'new_customers', (SELECT count(*) FROM public.platform_customer_facts() AS c WHERE c.created_at >= v_from)),
    'notifications', jsonb_build_object(
      'on', public.feature_is_on('notifications'),
      -- Notices are kept for 60 days, so a longer range shows those.
      'kept_days', LEAST(p_days, 60),
      'phones', (SELECT count(*) FROM public.push_devices),
      'people', (SELECT count(DISTINCT d.user_id) FROM public.push_devices AS d),
      'made', (SELECT count(*) FROM notices),
      'sent', (SELECT count(*) FROM notices AS n WHERE n.push = 'sent'),
      'read', (SELECT count(*) FROM notices AS n WHERE n.read_at IS NOT NULL),
      'failed', (SELECT count(*) FROM notices AS n WHERE n.push = 'failed'),
      'late', (SELECT count(*) FROM notices AS n WHERE n.push = 'late'),
      'kinds', COALESCE((SELECT jsonb_agg(jsonb_build_object('kind', x.kind, 'made', x.made, 'sent', x.sent, 'read', x.read) ORDER BY x.made DESC, x.kind)
                FROM (SELECT n.kind, count(*) AS made, count(*) FILTER (WHERE n.push = 'sent') AS sent, count(n.read_at) AS read
                      FROM notices AS n GROUP BY n.kind ORDER BY count(*) DESC, n.kind LIMIT 8) AS x), '[]'::jsonb)),
    'health', jsonb_build_object(
      'connected', (SELECT count(*) FROM public.fitness_health_links AS h WHERE h.ended_at IS NULL),
      'new', (SELECT count(*) FROM public.fitness_health_links AS h WHERE h.connected_at >= v_from),
      'fresh', (SELECT count(*) FROM public.fitness_health_links AS h WHERE h.ended_at IS NULL AND h.synced_at > now() - interval '7 days'),
      'workouts', (SELECT count(*) FROM public.fitness_health_workouts AS w WHERE w.imported_at >= v_from))
  ) INTO v_result;
  RETURN v_result;
END;
$$;

-- Unchanged but for five more features: visits to a public page, a business's invite link,
-- friends invited, phone notifications and Apple Health.
CREATE OR REPLACE FUNCTION public.platform_feature_use(p_days integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '5s'
AS $function$
DECLARE
  v_from timestamptz;
  v_quiet_from timestamptz := now() - interval '14 days';
  v_result jsonb;
BEGIN
  PERFORM public.require_platform_admin();

  IF p_days IS NULL OR p_days NOT IN (7, 30, 90, 365) THEN
    RAISE EXCEPTION 'Choose 7, 30, 90 or 365 days' USING ERRCODE = '22023';
  END IF;
  v_from := now() - make_interval(days => p_days);

  WITH biz AS (
    -- Businesses that can use the product now; not test purchases.
    SELECT f.id, f.name, f.kind, f.created_at, f.admin_last_sign_in
    FROM public.platform_tenant_facts() AS f
    WHERE f.access_state IN ('paid', 'complimentary', 'trialing', 'past_due') AND NOT f.is_test
  ),
  used AS (
    -- What happened in the range.
    SELECT 'plan_sales'::text AS key, i.tenant_id, count(*) AS n FROM public.invoices AS i
      WHERE i.created_at >= v_from AND i.metadata ->> 'source' = 'membership_plan' AND i.status <> 'cancelled' GROUP BY 2
    UNION ALL
    SELECT 'bookings', b.tenant_id, count(*) FROM public.class_bookings AS b WHERE b.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'check_ins', a.tenant_id, count(*) FROM public.attendance_events AS a
      WHERE a.occurred_at >= v_from AND a.status = 'accepted' AND a.direction <> 'check_out' GROUP BY 2
    UNION ALL
    SELECT 'shop', s.tenant_id, count(*) FROM public.pos_sales AS s WHERE s.created_at >= v_from AND s.status <> 'voided' GROUP BY 2
    UNION ALL
    SELECT 'coached_sessions', w.tenant_id, count(*) FROM public.fitness_workouts AS w
      WHERE w.tenant_id IS NOT NULL AND w.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'programmes', p.tenant_id, count(*) FROM public.programme_assignments AS p WHERE p.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'client_files', x.tenant_id, count(*) FROM (
        SELECT n.tenant_id FROM public.member_notes AS n WHERE n.created_at >= v_from
        UNION ALL SELECT m.tenant_id FROM public.member_measurements AS m WHERE m.created_at >= v_from
        UNION ALL SELECT g.tenant_id FROM public.member_main_goals AS g WHERE g.created_at >= v_from
      ) AS x GROUP BY 2
    UNION ALL
    SELECT 'expenses', e.tenant_id, count(*) FROM public.expenses AS e WHERE e.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'tasks', t.tenant_id, count(*) FROM public.tasks AS t WHERE t.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'messages', d.tenant_id, count(*) FROM public.automation_deliveries AS d
      WHERE d.sent_at >= v_from AND d.status IN ('sent', 'done') GROUP BY 2
    UNION ALL
    SELECT 'leads', l.tenant_id, count(*) FROM public.leads AS l WHERE l.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'promo_codes', u.tenant_id, count(*) FROM public.promo_code_uses AS u WHERE u.used_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'app_requests', x.tenant_id, count(*) FROM (
        SELECT j.tenant_id FROM public.join_requests AS j WHERE j.created_at >= v_from
        UNION ALL SELECT r.tenant_id FROM public.membership_requests AS r WHERE r.created_at >= v_from
      ) AS x GROUP BY 2
    UNION ALL
    SELECT 'share_links', s.tenant_id, count(*) FROM public.share_links AS s WHERE s.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'page_visits', d.tenant_id, sum(d.views) FROM public.business_page_days AS d
      WHERE d.day >= (v_from AT TIME ZONE 'Asia/Riyadh')::date AND d.views > 0 GROUP BY 2
    UNION ALL
    -- What is set up now, whatever the range.
    SELECT 'app_members', m.tenant_id, count(*) FROM public.members AS m WHERE m.user_id IS NOT NULL GROUP BY 2
    UNION ALL
    SELECT 'listing', p.tenant_id, count(*) FROM public.marketplace_profiles AS p WHERE p.published GROUP BY 2
    UNION ALL
    SELECT 'repeat_invoices', r.tenant_id, count(*) FROM public.recurring_invoices AS r WHERE NOT r.paused GROUP BY 2
    UNION ALL
    SELECT 'custom_roles', r.tenant_id, count(*) FROM public.tenant_roles AS r GROUP BY 2
    UNION ALL
    SELECT 'door_readers', c.tenant_id, count(*) FROM public.attendance_connectors AS c WHERE c.status = 'active' GROUP BY 2
    UNION ALL
    SELECT 'calendar', c.tenant_id, count(*) FROM public.calendar_feeds AS c GROUP BY 2
    UNION ALL
    SELECT 'ai_apps', m.tenant_id, count(*) FROM public.trainer_ai_apps AS a
      JOIN public.memberships AS m ON m.user_id = a.user_id GROUP BY 2
    UNION ALL
    SELECT 'invite_link', i.tenant_id, count(*) FROM public.business_invites AS i WHERE i.link_on GROUP BY 2
  ),
  features (key, is_now) AS (
    VALUES ('plan_sales', false), ('bookings', false), ('check_ins', false), ('shop', false), ('coached_sessions', false),
           ('programmes', false), ('client_files', false), ('expenses', false), ('tasks', false), ('messages', false),
           ('leads', false), ('promo_codes', false), ('app_requests', false), ('share_links', false), ('page_visits', false),
           ('app_members', true), ('listing', true), ('repeat_invoices', true), ('custom_roles', true),
           ('door_readers', true), ('calendar', true), ('ai_apps', true), ('invite_link', true)
  ),
  cust AS (
    SELECT c.user_id FROM public.platform_customer_facts() AS c
  ),
  did AS (
    SELECT 'workouts'::text AS key, w.user_id, count(*) AS n FROM public.fitness_workouts AS w
      WHERE w.user_id IS NOT NULL AND w.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'meals', f.user_id, count(*) FROM public.fitness_food AS f WHERE f.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'water', w.user_id, count(*) FROM public.fitness_water AS w WHERE w.updated_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'body', x.user_id, count(*) FROM (
        SELECT w.user_id FROM public.fitness_weights AS w WHERE w.created_at >= v_from
        UNION ALL SELECT m.user_id FROM public.fitness_measurements AS m WHERE m.created_at >= v_from
      ) AS x GROUP BY 2
    UNION ALL
    SELECT 'daily_check_ins', c.user_id, count(*) FROM public.fitness_checkins AS c WHERE c.created_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'weekly_check_ins', c.user_id, count(*) FROM public.fitness_checkin_weeks AS c WHERE c.decided_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'challenges', c.user_id, count(*) FROM public.community_challenge_entries AS c WHERE c.joined_at >= v_from GROUP BY 2
    UNION ALL
    SELECT 'events', r.user_id, count(*) FROM public.community_rsvps AS r
      WHERE r.created_at >= v_from AND r.status = 'going' GROUP BY 2
    UNION ALL
    SELECT 'requests', x.user_id, count(*) FROM (
        SELECT j.user_id FROM public.join_requests AS j WHERE j.created_at >= v_from
        UNION ALL SELECT r.user_id FROM public.membership_requests AS r WHERE r.created_at >= v_from
      ) AS x GROUP BY 2
    UNION ALL
    SELECT 'friends_invited', i.inviter_id, count(*) FROM public.friend_invites AS i
      WHERE i.inviter_id IS NOT NULL AND i.joined_at >= v_from GROUP BY 2
    UNION ALL
    -- Now.
    SELECT 'goals', g.user_id, count(*) FROM public.fitness_goals AS g WHERE g.calorie_target IS NOT NULL OR g.goal_type IS NOT NULL GROUP BY 2
    UNION ALL
    SELECT 'communities', m.user_id, count(*) FROM public.community_members AS m GROUP BY 2
    UNION ALL
    SELECT 'sharing', s.user_id, count(*) FROM public.fitness_shares AS s GROUP BY 2
    UNION ALL
    SELECT 'notifications', d.user_id, count(*) FROM public.push_devices AS d GROUP BY 2
    UNION ALL
    SELECT 'apple_health', h.user_id, count(*) FROM public.fitness_health_links AS h WHERE h.ended_at IS NULL GROUP BY 2
  ),
  customer_features (key, is_now) AS (
    VALUES ('workouts', false), ('meals', false), ('water', false), ('body', false), ('daily_check_ins', false),
           ('weekly_check_ins', false), ('challenges', false), ('events', false), ('requests', false), ('friends_invited', false),
           ('goals', true), ('communities', true), ('sharing', true), ('notifications', true), ('apple_health', true)
  ),
  quiet AS (
    -- The last time somebody recorded something. Invoices and messages that MTDRB makes on
    -- its own do not count: they go on after everyone has left.
    SELECT b.*, GREATEST(
      (SELECT max(m.created_at) FROM public.members AS m WHERE m.tenant_id = b.id),
      (SELECT max(i.created_at) FROM public.invoices AS i WHERE i.tenant_id = b.id AND i.metadata ->> 'source' IS DISTINCT FROM 'recurring'),
      (SELECT max(k.created_at) FROM public.class_bookings AS k WHERE k.tenant_id = b.id),
      (SELECT max(a.occurred_at) FROM public.attendance_events AS a WHERE a.tenant_id = b.id),
      (SELECT max(s.created_at) FROM public.pos_sales AS s WHERE s.tenant_id = b.id),
      (SELECT max(w.created_at) FROM public.fitness_workouts AS w WHERE w.tenant_id = b.id),
      (SELECT max(p.created_at) FROM public.programme_assignments AS p WHERE p.tenant_id = b.id),
      (SELECT max(n.created_at) FROM public.member_notes AS n WHERE n.tenant_id = b.id),
      (SELECT max(e.created_at) FROM public.expenses AS e WHERE e.tenant_id = b.id),
      (SELECT max(t.updated_at) FROM public.tasks AS t WHERE t.tenant_id = b.id),
      (SELECT max(l.updated_at) FROM public.leads AS l WHERE l.tenant_id = b.id)
    ) AS last_used
    FROM biz AS b
    WHERE b.created_at < v_quiet_from
  )
  SELECT jsonb_build_object(
    'generated_at', now(),
    'days', p_days,
    'businesses', jsonb_build_object(
      'gyms', (SELECT count(*) FROM biz WHERE biz.kind = 'gym'),
      'trainers', (SELECT count(*) FROM biz WHERE biz.kind = 'trainer')),
    'features', (
      SELECT jsonb_agg(jsonb_build_object('key', x.key, 'now', x.is_now, 'gyms', x.gyms, 'trainers', x.trainers, 'uses', x.uses)
                       ORDER BY x.gyms + x.trainers DESC, x.uses DESC, x.key)
      FROM (
        SELECT f.key, f.is_now,
          count(b.id) FILTER (WHERE b.kind = 'gym') AS gyms,
          count(b.id) FILTER (WHERE b.kind = 'trainer') AS trainers,
          COALESCE(sum(u.n) FILTER (WHERE b.id IS NOT NULL), 0) AS uses
        FROM features AS f
        LEFT JOIN used AS u ON u.key = f.key
        LEFT JOIN biz AS b ON b.id = u.tenant_id
        GROUP BY f.key, f.is_now
      ) AS x),
    -- Customers who did anything in the range: what the shares are of.
    'customers', (SELECT count(DISTINCT d.user_id) FROM did AS d JOIN cust AS c ON c.user_id = d.user_id
                  JOIN customer_features AS f ON f.key = d.key WHERE NOT f.is_now),
    'customer_features', (
      SELECT jsonb_agg(jsonb_build_object('key', x.key, 'now', x.is_now, 'people', x.people, 'uses', x.uses)
                       ORDER BY x.people DESC, x.uses DESC, x.key)
      FROM (
        SELECT f.key, f.is_now, count(c.user_id) AS people, COALESCE(sum(d.n) FILTER (WHERE c.user_id IS NOT NULL), 0) AS uses
        FROM customer_features AS f
        LEFT JOIN did AS d ON d.key = f.key
        LEFT JOIN cust AS c ON c.user_id = d.user_id
        GROUP BY f.key, f.is_now
      ) AS x),
    'quiet_total', (SELECT count(*) FROM quiet AS q WHERE q.last_used IS NULL OR q.last_used < v_quiet_from),
    'quiet', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'kind', x.kind,
                                          'last_used', x.last_used, 'last_sign_in', x.admin_last_sign_in)
                       ORDER BY x.last_used NULLS FIRST, x.name)
      FROM (
        SELECT q.* FROM quiet AS q WHERE q.last_used IS NULL OR q.last_used < v_quiet_from
        ORDER BY q.last_used NULLS FIRST, q.name LIMIT 20
      ) AS x), '[]'::jsonb)
  ) INTO v_result;

  RETURN v_result;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 6. Page names
-- ---------------------------------------------------------------------------
-- A name the owner took away. No business can choose it; the owner can give it to one, or let
-- it go.
CREATE TABLE public.page_names_held (
  handle text PRIMARY KEY CHECK (length(handle) BETWEEN 3 AND 30 AND handle ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  -- Whose it was. The name stays held when that business is gone.
  tenant_id uuid REFERENCES public.tenants (id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX page_names_held_tenant_idx ON public.page_names_held (tenant_id);
ALTER TABLE public.page_names_held ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.page_names_held FROM anon, authenticated;

-- Unchanged but for the names that are held.
CREATE OR REPLACE FUNCTION public.page_free_name(p_tenant uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
       AND NOT EXISTS (SELECT 1 FROM public.business_links AS l WHERE l.handle = v_try)
       AND NOT EXISTS (SELECT 1 FROM public.page_names_held AS h WHERE h.handle = v_try) THEN
      RETURN v_try;
    END IF;
  END LOOP;
  -- No letters to go by, or everything near it is taken.
  RETURN v_word || '-' || substr(md5(p_tenant::text), 1, 8);
END;
$function$;

-- Unchanged but for the names that are held.
CREATE OR REPLACE FUNCTION public.my_page_link(p_handle text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    IF public.page_name_reserved(v_handle) OR EXISTS (SELECT 1 FROM public.page_names_held AS h WHERE h.handle = v_handle) THEN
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
$function$;

CREATE FUNCTION public.platform_page(p_tenant_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.require_platform_admin();
  IF NOT EXISTS (SELECT 1 FROM public.tenants AS t WHERE t.id = p_tenant_id) THEN
    RAISE EXCEPTION 'Tenant not found' USING ERRCODE = 'P0002';
  END IF;
  RETURN jsonb_build_object(
    'state', public.page_state(p_tenant_id),
    'handle', (SELECT l.handle FROM public.business_links AS l WHERE l.tenant_id = p_tenant_id AND l.is_current),
    'names', COALESCE((SELECT jsonb_agg(jsonb_build_object('handle', l.handle, 'is_current', l.is_current, 'created_at', l.created_at)
                                        ORDER BY l.is_current DESC, l.created_at DESC, l.handle)
                       FROM public.business_links AS l WHERE l.tenant_id = p_tenant_id), '[]'::jsonb),
    'held', COALESCE((SELECT jsonb_agg(jsonb_build_object('handle', h.handle, 'reason', h.reason, 'created_at', h.created_at) ORDER BY h.created_at DESC, h.handle)
                      FROM public.page_names_held AS h WHERE h.tenant_id = p_tenant_id), '[]'::jsonb),
    'last_30', (SELECT jsonb_build_object('views', COALESCE(sum(d.views), 0), 'contacts', COALESCE(sum(d.contacts), 0), 'enquiries', COALESCE(sum(d.enquiries), 0))
                FROM public.business_page_days AS d WHERE d.tenant_id = p_tenant_id AND d.day > (now() AT TIME ZONE 'Asia/Riyadh')::date - 30));
END;
$$;

-- Gives a business another name for its page. Its old names keep working, and the limit on how
-- many it may choose for itself does not count here.
CREATE FUNCTION public.platform_page_rename(p_tenant_id uuid, p_handle text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text;
  v_handle text := lower(btrim(COALESCE(p_handle, '')));
  v_name text;
  v_owner uuid;
  v_old text;
BEGIN
  PERFORM public.require_platform_admin();
  v_reason := public.platform_reason(p_reason);
  SELECT t.name INTO v_name FROM public.tenants AS t WHERE t.id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tenant not found' USING ERRCODE = 'P0002';
  END IF;
  IF length(v_handle) NOT BETWEEN 3 AND 30 OR v_handle !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION 'Use 3 to 30 letters (a to z), numbers and dashes' USING ERRCODE = '22023';
  END IF;
  SELECT l.tenant_id INTO v_owner FROM public.business_links AS l WHERE l.handle = v_handle;
  IF v_owner IS NOT NULL AND v_owner <> p_tenant_id THEN
    RAISE EXCEPTION 'Another business has this name. Take it away there first.' USING ERRCODE = '23505';
  END IF;
  IF v_owner IS NULL AND public.page_name_reserved(v_handle) THEN
    RAISE EXCEPTION 'This name is kept for MTDRB itself' USING ERRCODE = '22023';
  END IF;
  SELECT l.handle INTO v_old FROM public.business_links AS l WHERE l.tenant_id = p_tenant_id AND l.is_current;
  IF v_old = v_handle THEN
    RETURN public.platform_page(p_tenant_id);
  END IF;

  INSERT INTO public.business_pages (tenant_id) VALUES (p_tenant_id) ON CONFLICT (tenant_id) DO NOTHING;
  UPDATE public.business_links AS l SET is_current = false WHERE l.tenant_id = p_tenant_id AND l.is_current;
  INSERT INTO public.business_links AS l (handle, tenant_id) VALUES (v_handle, p_tenant_id)
  ON CONFLICT (handle) DO UPDATE SET is_current = true WHERE l.tenant_id = p_tenant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Another business has this name. Take it away there first.' USING ERRCODE = '23505';
  END IF;
  DELETE FROM public.page_names_held AS h WHERE h.handle = v_handle;
  UPDATE public.business_pages AS p SET updated_at = now() WHERE p.tenant_id = p_tenant_id;
  PERFORM public.platform_write_audit('page_rename', p_tenant_id, v_name, jsonb_build_object('from', v_old, 'to', v_handle, 'reason', v_reason));
  RETURN public.platform_page(p_tenant_id);
END;
$$;

-- Takes a name away from the business that has it: its address stops working at once, and the
-- name is held. The page goes on under another name.
CREATE FUNCTION public.platform_page_name_take(p_handle text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text;
  v_handle text := lower(btrim(COALESCE(p_handle, '')));
  v_tenant uuid;
  v_name text;
  v_current boolean;
BEGIN
  PERFORM public.require_platform_admin();
  v_reason := public.platform_reason(p_reason);
  DELETE FROM public.business_links AS l WHERE l.handle = v_handle RETURNING l.tenant_id, l.is_current INTO v_tenant, v_current;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No business has this name' USING ERRCODE = 'P0002';
  END IF;
  SELECT t.name INTO v_name FROM public.tenants AS t WHERE t.id = v_tenant;
  INSERT INTO public.page_names_held (handle, tenant_id, reason) VALUES (v_handle, v_tenant, v_reason)
  ON CONFLICT (handle) DO UPDATE SET tenant_id = EXCLUDED.tenant_id, reason = EXCLUDED.reason, created_at = now();
  IF v_current THEN
    UPDATE public.business_links AS l SET is_current = true
    WHERE l.handle = (SELECT o.handle FROM public.business_links AS o WHERE o.tenant_id = v_tenant ORDER BY o.created_at DESC, o.handle LIMIT 1);
    IF NOT FOUND THEN
      PERFORM public.page_start(v_tenant);
    END IF;
  END IF;
  PERFORM public.platform_write_audit('page_name_take', v_tenant, v_name, jsonb_build_object('name', v_handle, 'reason', v_reason,
    'now', (SELECT l.handle FROM public.business_links AS l WHERE l.tenant_id = v_tenant AND l.is_current)));
  RETURN public.platform_page(v_tenant);
END;
$$;

-- Every name that is held, also when the business it was taken from is gone.
CREATE FUNCTION public.platform_page_names_held()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.require_platform_admin();
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object('handle', h.handle, 'tenant_id', h.tenant_id, 'business', t.name, 'reason', h.reason, 'created_at', h.created_at)
                     ORDER BY h.created_at DESC, h.handle)
    FROM public.page_names_held AS h
    LEFT JOIN public.tenants AS t ON t.id = h.tenant_id), '[]'::jsonb);
END;
$$;

-- Lets a held name go: any business can choose it again.
CREATE FUNCTION public.platform_page_name_free(p_handle text, p_reason text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text;
  v_handle text := lower(btrim(COALESCE(p_handle, '')));
  v_tenant uuid;
BEGIN
  PERFORM public.require_platform_admin();
  v_reason := public.platform_reason(p_reason);
  DELETE FROM public.page_names_held AS h WHERE h.handle = v_handle RETURNING h.tenant_id INTO v_tenant;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This name is not held' USING ERRCODE = 'P0002';
  END IF;
  PERFORM public.platform_write_audit('page_name_free', v_tenant, (SELECT t.name FROM public.tenants AS t WHERE t.id = v_tenant),
    jsonb_build_object('name', v_handle, 'reason', v_reason));
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. What the owner's history can say, and who may call what
-- ---------------------------------------------------------------------------
ALTER TABLE public.platform_audit_log DROP CONSTRAINT IF EXISTS platform_audit_log_action_check;
ALTER TABLE public.platform_audit_log ADD CONSTRAINT platform_audit_log_action_check
  CHECK (action IN (
    'grant_access', 'revoke_access', 'note',
    'suspend_gym', 'unsuspend_gym', 'delete_gym',
    'ban_user', 'unban_user', 'reset_mfa', 'change_role', 'delete_user',
    'create_gym',
    'self_delete_gym', 'self_delete_user',
    'create_trainer',
    'grant_tracking', 'revoke_tracking',
    'save_cost', 'delete_cost', 'hide_item', 'unhide_item',
    'dismiss_report', 'remove_post', 'delete_community',
    'hide_listing', 'show_listing',
    'set_switch', 'set_friend_offer',
    'save_announcement', 'end_announcement',
    'update_business',
    'confirm_email', 'send_reset_email', 'send_confirmation_email',
    'set_problem', 'page_rename', 'page_name_take', 'page_name_free'
  ));

REVOKE ALL ON FUNCTION public.app_problem_clean(text, integer, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_problem_place(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_version_numbers(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_newest_version(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_problems_tidy() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.app_problem_report(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_problem_report(jsonb) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.platform_app_problems(text, text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.platform_app_problem_set(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.platform_loops(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.platform_page(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.platform_page_rename(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.platform_page_name_take(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.platform_page_name_free(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.platform_page_names_held() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.platform_app_problems(text, text, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_app_problem_set(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_loops(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_page(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_page_rename(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_page_name_take(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_page_name_free(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.platform_page_names_held() TO authenticated;

COMMIT;
