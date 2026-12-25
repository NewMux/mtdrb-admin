-- Tests for 20261221090000_database_health.sql, written so that the same mistakes
-- cannot come back anywhere in the schema.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/database_health.test.sql
-- Everything runs in one transaction that is rolled back.

\set ON_ERROR_STOP on
BEGIN;

CREATE SCHEMA test;
GRANT USAGE ON SCHEMA test TO PUBLIC;
CREATE TABLE test.counter (n integer NOT NULL);
INSERT INTO test.counter VALUES (0);
GRANT ALL ON test.counter TO PUBLIC;

CREATE FUNCTION test.ok(p_cond boolean, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN
    RAISE EXCEPTION 'TEST FAILED: %', p_label;
  END IF;
  UPDATE test.counter SET n = n + 1;
END;
$$;

CREATE FUNCTION test.become(p_user uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'role', 'authenticated', 'aal', 'aal1',
    'email', (SELECT email FROM auth.users WHERE id = p_user)
  )::text, true);
  SET LOCAL ROLE authenticated;
END;
$$;

CREATE FUNCTION test.become_anon() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
END;
$$;

-- --------------------------------------------------------------------------
-- Fixtures: two gyms, one with its own lockout setting.
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000f1', 'strict-admin@test.dev'),
  ('00000000-0000-0000-0000-0000000000f2', 'other-admin@test.dev');
INSERT INTO public.tenants (id, name) VALUES
  ('ffffffff-0000-0000-0000-000000000001', 'Strict Gym'),
  ('ffffffff-0000-0000-0000-000000000002', 'Other Gym');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000f1', 'ffffffff-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000f2', 'ffffffff-0000-0000-0000-000000000002', 'admin');
INSERT INTO public.gym_settings (tenant_id, metadata) VALUES
  ('ffffffff-0000-0000-0000-000000000001', '{"security": {"lockout_threshold": 3}}'),
  ('ffffffff-0000-0000-0000-000000000002', '{}');
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end) VALUES
  ('ffffffff-0000-0000-0000-000000000001', 'active', 'pro', 0, 'USD', 'manual', 'health-1', now() + interval '30 days'),
  ('ffffffff-0000-0000-0000-000000000002', 'active', 'pro', 0, 'USD', 'manual', 'health-2', now() + interval '30 days');
SELECT set_config('request.jwt.claims', '', true);
INSERT INTO public.notifications (tenant_id, title, message) VALUES
  ('ffffffff-0000-0000-0000-000000000001', 'Strict', 'For the strict gym'),
  ('ffffffff-0000-0000-0000-000000000002', 'Other', 'For the other gym');

-- --------------------------------------------------------------------------
-- 1. The sign-in lockout lookup can run the way PostgREST calls it
-- --------------------------------------------------------------------------
SELECT test.ok((SELECT provolatile = 'v' FROM pg_proc WHERE oid = 'public.get_lockout_threshold(text)'::regprocedure),
               'get_lockout_threshold is VOLATILE, so PostgREST runs it read-write');
-- PostgREST runs STABLE and IMMUTABLE functions in a read-only transaction, where
-- any write fails. None may write (or count a rate limit, which writes).
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prokind = 'f' AND p.provolatile IN ('s', 'i')
    AND p.prosrc ~* '(\minsert\s+into\M|\mupdate\s+public\.|\mdelete\s+from\M|check_rate_limit\s*\()'
), 'no STABLE or IMMUTABLE function writes');

SELECT test.become_anon();
SELECT test.ok(public.get_lockout_threshold('strict-admin@test.dev') = 3, 'a gym''s own lockout setting is returned before sign-in');
SELECT test.ok(public.get_lockout_threshold('Strict-Admin@Test.dev') = 3, 'the email is matched without case');
SELECT test.ok(public.get_lockout_threshold('other-admin@test.dev') = 5, 'a gym without a setting gets the default');
SELECT test.ok(public.get_lockout_threshold('nobody@test.dev') = 5, 'an unknown email gets the same default');
RESET ROLE;
SELECT test.ok((SELECT count = 1 FROM public.rate_limits WHERE key = 'lockout_threshold:' || substr(md5('nobody@test.dev'), 1, 4)),
               'each lookup is counted, without keeping the email');

-- --------------------------------------------------------------------------
-- 2. Policies work out the signed-in user once per statement
-- --------------------------------------------------------------------------
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_policies
  WHERE schemaname = 'public'
    AND (SELECT count(*) FROM regexp_matches(coalesce(qual, '') || ' ' || coalesce(with_check, ''), 'auth\.(uid|jwt|role)\(\)', 'g'))
     <> (SELECT count(*) FROM regexp_matches(coalesce(qual, '') || ' ' || coalesce(with_check, ''), 'SELECT auth\.(uid|jwt|role)\(\)', 'g'))
), 'every auth.uid()/jwt()/role() in a policy is wrapped in SELECT');

SELECT test.become('00000000-0000-0000-0000-0000000000f1');
SELECT test.ok((SELECT count(*) FROM public.notifications) = 1
               AND (SELECT title FROM public.notifications) = 'Strict', 'staff read only their own gym''s notifications');
INSERT INTO public.notifications (tenant_id, title, message) VALUES ('ffffffff-0000-0000-0000-000000000001', 'Mine', 'ok');
SELECT test.ok((SELECT count(*) FROM public.notifications) = 2, 'and can add one for their gym');
DO $$
BEGIN
  INSERT INTO public.notifications (tenant_id, title, message) VALUES ('ffffffff-0000-0000-0000-000000000002', 'Theirs', 'no');
  RAISE EXCEPTION 'TEST FAILED: a notification for another gym was accepted';
EXCEPTION WHEN insufficient_privilege THEN
  NULL;
END;
$$;
SELECT test.ok(true, 'but not for another gym');
UPDATE public.notifications SET title = 'Changed' WHERE tenant_id = 'ffffffff-0000-0000-0000-000000000002';
DELETE FROM public.notifications WHERE tenant_id = 'ffffffff-0000-0000-0000-000000000002';
RESET ROLE;
SELECT test.ok((SELECT title FROM public.notifications WHERE tenant_id = 'ffffffff-0000-0000-0000-000000000002') = 'Other',
               'another gym''s notification cannot be changed or deleted');

SELECT test.become_anon();
SELECT test.ok((SELECT count(*) FROM public.notifications) = 0, 'signed-out visitors read no notifications');
SELECT test.ok((SELECT count(*) FROM public.platform_subscriptions) = 0, 'or subscriptions');
RESET ROLE;

-- --------------------------------------------------------------------------
-- 3. The browser can read its gym's plan and never write it
-- --------------------------------------------------------------------------
SELECT test.ok(NOT EXISTS (
  SELECT 1 FROM pg_policies
  WHERE schemaname = 'public' AND tablename = 'platform_subscriptions' AND cmd <> 'SELECT'
), 'platform_subscriptions has no write policy');
SELECT test.become('00000000-0000-0000-0000-0000000000f1');
SELECT test.ok((SELECT count(*) FROM public.platform_subscriptions) = 1
               AND (SELECT tenant_id FROM public.platform_subscriptions) = 'ffffffff-0000-0000-0000-000000000001',
               'an admin reads only their own gym''s plan');
UPDATE public.platform_subscriptions SET plan_tier = 'enterprise', current_period_end = now() + interval '10 years';
RESET ROLE;
SELECT test.ok((SELECT plan_tier FROM public.platform_subscriptions WHERE tenant_id = 'ffffffff-0000-0000-0000-000000000001') = 'pro',
               'and cannot change it');

-- --------------------------------------------------------------------------
-- 4. Every foreign key has an index that starts with its columns
-- --------------------------------------------------------------------------
SELECT test.ok(NOT EXISTS (
  SELECT 1
  FROM pg_constraint c
  JOIN pg_class cl ON cl.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = cl.relnamespace
  WHERE c.contype = 'f' AND n.nspname = 'public'
    AND NOT EXISTS (
      SELECT 1 FROM pg_index i
      WHERE i.indrelid = c.conrelid
        AND (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] @> c.conkey
    )
), 'every foreign key in public is indexed');

-- --------------------------------------------------------------------------
-- 5. One permissive policy per table, role and command
-- --------------------------------------------------------------------------
SELECT test.ok(NOT EXISTS (
  WITH p AS (
    SELECT pp.tablename, c.cmd, rl.role, pp.policyname
    FROM pg_policies pp
    CROSS JOIN LATERAL unnest(CASE WHEN pp.cmd = 'ALL' THEN ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE'] ELSE ARRAY[pp.cmd] END) AS c(cmd)
    CROSS JOIN LATERAL unnest(pp.roles) AS rl(role)
    WHERE pp.schemaname = 'public' AND pp.permissive = 'PERMISSIVE'
  )
  SELECT 1
  FROM p CROSS JOIN (VALUES ('anon'), ('authenticated')) AS x(role)
  WHERE p.role = x.role OR p.role = 'public'
  GROUP BY p.tablename, p.cmd, x.role
  HAVING count(*) > 1
), 'no table has two permissive policies for the same role and command');

-- The split manage policies still let the right people write.
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000f3', 'strict-employee@test.dev'),
  ('00000000-0000-0000-0000-0000000000f4', 'strict-trainer@test.dev');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000f3', 'ffffffff-0000-0000-0000-000000000001', 'employee'),
  ('00000000-0000-0000-0000-0000000000f4', 'ffffffff-0000-0000-0000-000000000001', 'trainer');

SELECT test.become('00000000-0000-0000-0000-0000000000f3');
INSERT INTO public.pos_categories (tenant_id, name) VALUES ('ffffffff-0000-0000-0000-000000000001', 'Drinks');
UPDATE public.pos_categories SET name = 'Cold drinks' WHERE name = 'Drinks';
SELECT test.ok((SELECT name FROM public.pos_categories WHERE tenant_id = 'ffffffff-0000-0000-0000-000000000001') = 'Cold drinks',
               'an employee still adds and renames shop categories');
RESET ROLE;

SELECT test.become('00000000-0000-0000-0000-0000000000f4');
SELECT test.ok((SELECT count(*) FROM public.pos_categories) = 1, 'a trainer still reads them');
DO $$
BEGIN
  INSERT INTO public.pos_categories (tenant_id, name) VALUES ('ffffffff-0000-0000-0000-000000000001', 'Snacks');
  RAISE EXCEPTION 'TEST FAILED: a trainer added a shop category';
EXCEPTION WHEN insufficient_privilege THEN
  NULL;
END;
$$;
SELECT test.ok(true, 'but cannot add one');
DELETE FROM public.pos_categories;
RESET ROLE;
SELECT test.ok((SELECT count(*) FROM public.pos_categories WHERE tenant_id = 'ffffffff-0000-0000-0000-000000000001') = 1,
               'or delete one');

SELECT test.become('00000000-0000-0000-0000-0000000000f3');
DO $$
BEGIN
  INSERT INTO public.attendance_connectors (tenant_id, provider, connection_type) VALUES ('ffffffff-0000-0000-0000-000000000001', 'door', 'manual');
  RAISE EXCEPTION 'TEST FAILED: an employee added an attendance connector';
EXCEPTION WHEN insufficient_privilege THEN
  NULL;
END;
$$;
SELECT test.ok(true, 'attendance connectors stay admin-only');
RESET ROLE;

-- --------------------------------------------------------------------------
-- 6. Every UPDATE and DELETE in a function has a WHERE
-- --------------------------------------------------------------------------
-- Supabase's API connects with the safeupdate extension loaded, which refuses one without its
-- own WHERE, inside a function too: "UPDATE requires a WHERE clause". It is not loaded here, so
-- such a function passes its own tests and fails on live. For a table that holds one row,
-- write WHERE only_row.
CREATE FUNCTION test.without_where(p_body text) RETURNS SETOF text
LANGUAGE plpgsql AS $$
DECLARE
  v text := p_body;
  v_was text;
  c_rule CONSTANT text := '\m(UPDATE\s+(?!SET\M)[[:alpha:]_"%]|DELETE\s+FROM\M)(?!.*\mWHERE\M)';
BEGIN
  -- Comments go. So does what is between quotes, unless the function runs text with EXECUTE:
  -- then only the quotes go. Text between dollar signs counts as statements of its own.
  v := regexp_replace(v, '(''([^'']|'''')*'')|--[^\n]*|/\*([^*]|\*+[^*/])*\*+/', '\1', 'g');
  v := CASE WHEN v ~* '\mEXECUTE\M' THEN translate(v, '''', ' ') ELSE regexp_replace(v, '''([^'']|'''')*''', ' ', 'g') END;
  v := regexp_replace(v, '\$[[:alpha:]_]*\$', ';', 'g');
  v := regexp_replace(v, '\mFOR\s+(NO\s+KEY\s+)?UPDATE\M', ' ', 'gi');
  -- From the innermost brackets outwards, so that a WHERE only counts for its own statement.
  LOOP
    RETURN QUERY SELECT btrim(s) FROM regexp_matches(v, '\(([^()]*)\)', 'g') AS m, regexp_split_to_table(m[1], ';|\mLOOP\M', 'i') AS s WHERE s ~* c_rule;
    v_was := v;
    v := regexp_replace(v, '\([^()]*\)', ' ', 'g');
    EXIT WHEN v = v_was;
  END LOOP;
  RETURN QUERY SELECT btrim(s) FROM regexp_split_to_table(v, ';|\mLOOP\M', 'i') AS s WHERE s ~* c_rule;
END;
$$;
SELECT test.ok(count(*) = 0, 'the check itself is right' || COALESCE(', but not about: ' || string_agg(x.body, ' / '), ''))
FROM (VALUES
  (true, $t$BEGIN UPDATE public.a SET b = now(); END$t$),
  (true, $t$BEGIN IF x THEN DELETE FROM public.a; END IF; END$t$),
  (true, $t$WITH gone AS (DELETE FROM public.a RETURNING 1) SELECT count(*) FROM gone WHERE true$t$),
  (true, $t$UPDATE public.a SET b = (SELECT d.c FROM public.d WHERE d.id = 1)$t$),
  (true, $t$FOR r IN UPDATE public.a SET b = 1 RETURNING * LOOP DELETE FROM public.d WHERE d.id = r.id; END LOOP;$t$),
  (true, $t$UPDATE public.a SET b = 1; -- WHERE id = 1$t$),
  (true, $t$UPDATE public.a SET b = 'WHERE'$t$),
  (true, $t$EXECUTE 'DELETE FROM public.a'$t$),
  (true, $t$EXECUTE format($q$UPDATE %I SET b = 1$q$, t)$t$),
  (false, $t$UPDATE public.a SET b = 1 WHERE only_row$t$),
  (false, $t$UPDATE public.a SET b = d.c FROM (SELECT 1 AS c) AS d WHERE a.id = d.c$t$),
  (false, $t$INSERT INTO public.a VALUES (1) ON CONFLICT (b) DO UPDATE SET b = EXCLUDED.b$t$),
  (false, $t$PERFORM 1 FROM public.a FOR UPDATE; PERFORM 1 FROM public.a FOR NO KEY UPDATE SKIP LOCKED;$t$),
  (false, $t$WITH gone AS (DELETE FROM public.a WHERE b RETURNING 1) UPDATE public.d SET e = 1 FROM gone WHERE d.f$t$),
  (false, $t$RAISE EXCEPTION 'You can''t delete from this list'; /* DELETE FROM public.a */$t$),
  (false, $t$EXECUTE 'DELETE FROM ' || t || ' WHERE b = $1' USING 1$t$)
) AS x(refused, body)
WHERE EXISTS (SELECT 1 FROM test.without_where(x.body)) IS DISTINCT FROM x.refused;
SELECT test.ok(count(*) = 0, 'every UPDATE and DELETE in a function has a WHERE' || COALESCE(', but not in ' || string_agg(p.oid::regprocedure || ': ' || s, ' / '), ''))
FROM pg_proc AS p, test.without_where(p.prosrc) AS s
WHERE p.pronamespace = 'public'::regnamespace;

SELECT 'ALL PASSED: ' || n || ' checks' AS result FROM test.counter;
ROLLBACK;
