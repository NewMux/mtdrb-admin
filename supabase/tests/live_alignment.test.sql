-- Tests for 20261219090000_align_live_with_repo.sql. The database built from the
-- migrations never had the live drift, so this file first recreates it (the old
-- tenant-wide policies, the old staff-role check, updated_at triggers on tables
-- without the column, an expense table that needs a title, the old metrics
-- function), runs the migration file again, and then checks, as real staff, that
-- each thing the drift broke works. Running the file twice also checks it is safe
-- to repeat.
-- Same setup as the other files here (shim + schema + ALL migrations), then
--   psql -X -v ON_ERROR_STOP=1 -f supabase/tests/live_alignment.test.sql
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
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'TEST FAILED: %', p_label; END IF;
  UPDATE test.counter SET n = n + 1;
END;
$$;

CREATE FUNCTION test.expect_err(p_sql text, p_state text, p_msg text, p_label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION 'TEST FAILED: % (expected error %, got none)', p_label, p_state;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'TEST FAILED:%' THEN RAISE; END IF;
  IF SQLSTATE <> p_state OR (p_msg IS NOT NULL AND position(p_msg IN SQLERRM) = 0) THEN
    RAISE EXCEPTION 'TEST FAILED: % (expected % "%", got % "%")', p_label, p_state, p_msg, SQLSTATE, SQLERRM;
  END IF;
  UPDATE test.counter SET n = n + 1;
END;
$$;

CREATE FUNCTION test.become(p_user uuid) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'role', 'authenticated', 'aal', 'aal1',
    'email', (SELECT email FROM auth.users WHERE id = p_user)
  )::text, true);
  SET LOCAL ROLE authenticated;
END;
$$;

-- --------------------------------------------------------------------------
-- 1. Recreate the live drift
-- --------------------------------------------------------------------------
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['plans', 'subscriptions', 'class_waitlist', 'trainer_schedule'] LOOP
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT USING (tenant_id = public.get_user_tenant_id())',
      format('Users can view %s for their tenant', v_table), v_table);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT WITH CHECK (tenant_id = public.get_user_tenant_id())',
      format('Users can insert %s for their tenant', v_table), v_table);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE USING (tenant_id = public.get_user_tenant_id())',
      format('Users can update %s for their tenant', v_table), v_table);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE USING (tenant_id = public.get_user_tenant_id())',
      format('Users can delete %s for their tenant', v_table), v_table);
  END LOOP;
END;
$$;

DROP POLICY "Users can view tasks for their tenant" ON public.tasks;
CREATE POLICY "Users can view tasks for their tenant" ON public.tasks FOR SELECT
  USING (tenant_id IN (SELECT memberships.tenant_id FROM public.memberships WHERE memberships.user_id = auth.uid()));

ALTER TABLE public.memberships DROP CONSTRAINT memberships_role_check;
ALTER TABLE public.memberships
  ADD CONSTRAINT memberships_role_check CHECK (role IN ('owner', 'admin', 'manager', 'trainer', 'staff'));
ALTER TABLE public.memberships ALTER COLUMN role SET DEFAULT 'staff';

CREATE TRIGGER update_invoices_updated_at BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER update_vat_returns_updated_at BEFORE UPDATE ON public.vat_returns
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
ALTER TABLE public.invoices ALTER COLUMN currency SET DEFAULT 'SAR';

DROP TRIGGER expenses_fill_text ON public.expenses;

CREATE OR REPLACE FUNCTION public.get_member_metrics(p_period text DEFAULT 'month'::text)
 RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
  result JSON;
  user_tenant_id UUID;
BEGIN
  user_tenant_id := get_user_tenant_id();
  SELECT json_build_object('total', (SELECT COUNT(*) FROM members WHERE tenant_id = user_tenant_id)) INTO result;
  RETURN result;
END;
$function$;

SELECT test.ok(
  (SELECT count(*) FROM pg_policy WHERE polname LIKE 'Users can % for their tenant'
     AND polrelid IN ('public.plans'::regclass, 'public.subscriptions'::regclass,
                      'public.class_waitlist'::regclass, 'public.trainer_schedule'::regclass)) = 16,
  'the drift is in place: 16 old tenant-wide policies');

-- --------------------------------------------------------------------------
-- 2. Run the migration again, twice
-- --------------------------------------------------------------------------
\ir ../migrations/20261219090000_align_live_with_repo.sql
\ir ../migrations/20261219090000_align_live_with_repo.sql

-- --------------------------------------------------------------------------
-- 3. The structure it leaves
-- --------------------------------------------------------------------------
SELECT test.ok(
  NOT EXISTS (SELECT 1 FROM pg_policy WHERE polname LIKE 'Users can % for their tenant'
     AND polrelid IN ('public.plans'::regclass, 'public.subscriptions'::regclass,
                      'public.class_waitlist'::regclass, 'public.trainer_schedule'::regclass)),
  'no old tenant-wide policy is left on plans, subscriptions, the waiting list or trainer schedules');
SELECT test.ok(
  (SELECT count(*) FROM pg_policy p WHERE p.polrelid = 'public.tasks'::regclass
     AND p.polroles = ARRAY['authenticated'::regrole::oid]
     AND coalesce(pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)) LIKE '%get_user_tenant_id()%') = 4,
  'tasks have their four policies, for signed-in users on their own gym');
SELECT test.ok(
  (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'memberships_role_check') LIKE '%admin%employee%trainer%'
  AND (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'memberships_role_check') NOT LIKE '%staff%',
  'staff roles are admin, employee and trainer');
SELECT test.ok(
  NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname IN ('update_invoices_updated_at', 'update_vat_returns_updated_at')),
  'no updated_at trigger on invoices or VAT returns');
SELECT test.ok(
  (SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d
     JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
    WHERE d.adrelid = 'public.invoices'::regclass AND a.attname = 'currency') = '''AED''::text',
  'invoices default to AED, as in this repository');
SELECT test.ok(
  (SELECT count(*) FROM pg_trigger WHERE tgname IN ('update_class_waitlist_updated_at', 'update_classes_updated_at',
     'update_expenses_updated_at', 'update_subscriptions_updated_at', 'update_trainer_schedule_updated_at')) = 5,
  'the five working updated_at triggers are there, once each');
SELECT test.ok(
  (SELECT count(*) FROM pg_trigger WHERE tgname = 'expenses_fill_text') = 1,
  'the expense text fallback trigger is there once');
SELECT test.ok(
  (SELECT attnotnull FROM pg_attribute WHERE attrelid = 'public.expenses'::regclass AND attname = 'title'),
  'an expense has a title');
SELECT test.ok(
  (SELECT count(*) FROM pg_class WHERE relname IN ('idx_activities_tenant_type_created', 'idx_class_bookings_class_status',
     'idx_class_waitlist_status', 'idx_classes_tenant_start_status', 'idx_expenses_created_by',
     'idx_invoices_tenant_status_due', 'idx_members_tenant_status_membership')) = 7,
  'the seven indexes are there');
SELECT test.ok(
  NOT has_function_privilege('anon', 'public.expenses_fill_text()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.expenses_fill_text()', 'EXECUTE'),
  'the new trigger function is not callable by anon or signed-in users');
SELECT test.ok(
  NOT has_function_privilege('anon', 'public.get_member_metrics(text)', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.get_member_metrics(text)', 'EXECUTE'),
  'the metrics function is for signed-in users only');

-- --------------------------------------------------------------------------
-- 4. Fixtures: Alpha Gym (entitled), its admin, an employee and a trainer
-- --------------------------------------------------------------------------
INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'admin@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000e1', 'desk@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000c1', 'coach@alpha.dev'),
  ('00000000-0000-0000-0000-0000000000f1', 'other@alpha.dev');
INSERT INTO public.tenants (id, name) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Alpha Gym');
INSERT INTO public.memberships (user_id, tenant_id, role) VALUES
  ('00000000-0000-0000-0000-0000000000a1', 'aaaaaaaa-0000-0000-0000-000000000001', 'admin'),
  ('00000000-0000-0000-0000-0000000000e1', 'aaaaaaaa-0000-0000-0000-000000000001', 'employee'),
  ('00000000-0000-0000-0000-0000000000c1', 'aaaaaaaa-0000-0000-0000-000000000001', 'trainer');
SELECT test.ok(true, 'an employee can be added to a gym');
SELECT test.expect_err($$INSERT INTO public.memberships (user_id, tenant_id, role)
  VALUES ('00000000-0000-0000-0000-0000000000f1', 'aaaaaaaa-0000-0000-0000-000000000001', 'staff')$$,
  '23514', NULL, 'a role has_tenant_role() does not know is refused');
INSERT INTO public.gym_settings (tenant_id, currency, vat_rate) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'BHD', 10);
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
INSERT INTO public.platform_subscriptions (tenant_id, status, plan_tier, amount, currency, payment_provider, payment_reference, current_period_end)
VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'active', 'pro', 24.99, 'USD', 'apple', 'revenuecat:a1', now() + interval '20 days');
RESET ROLE;
INSERT INTO public.members (id, tenant_id, first_name, last_name, email, membership_type, join_date, status, membership_status) VALUES
  ('11111111-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'M', 'One', 'm1@a.dev', 'basic', current_date, 'active', 'active');
INSERT INTO public.plans (id, tenant_id, name, price, duration, status) VALUES
  ('b0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Monthly', 20, 30, 'active');
INSERT INTO public.invoices (id, tenant_id, member_id, due_date, amount, total, vat_total, status, currency)
VALUES ('f0000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', current_date, 100, 110, 10, 'pending', 'BHD');
INSERT INTO public.vat_returns (id, tenant_id, period, period_start, period_end, status)
VALUES ('f1000000-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', '2026-Q4', '2026-10-01', '2026-12-31', 'draft');

-- --------------------------------------------------------------------------
-- 5. Plans (prices) and subscriptions follow the role policies again
-- --------------------------------------------------------------------------
SELECT test.become('00000000-0000-0000-0000-0000000000c1');
SELECT test.expect_err($$INSERT INTO public.plans (tenant_id, name, price, duration, status)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Coach special', 1, 30, 'active')$$,
  '42501', NULL, 'a trainer cannot create a plan');
UPDATE public.plans SET price = 1 WHERE id = 'b0000000-0000-0000-0000-000000000001';
DELETE FROM public.plans WHERE id = 'b0000000-0000-0000-0000-000000000001';
SELECT test.expect_err($$INSERT INTO public.subscriptions (tenant_id, member_id, plan_id, amount)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 1)$$,
  '42501', NULL, 'a trainer cannot add a member subscription');
RESET ROLE;
SELECT test.ok(
  (SELECT price FROM public.plans WHERE id = 'b0000000-0000-0000-0000-000000000001') = 20,
  'a trainer can neither change nor delete a plan''s price');

SELECT test.become('00000000-0000-0000-0000-0000000000e1');
INSERT INTO public.subscriptions (tenant_id, member_id, plan_id, amount)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', 20);
SELECT test.ok(true, 'an employee can add a member subscription');
SELECT test.expect_err($$INSERT INTO public.plans (tenant_id, name, price, duration, status)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Desk special', 1, 30, 'active')$$,
  '42501', NULL, 'an employee cannot create a plan');

SELECT test.become('00000000-0000-0000-0000-0000000000a1');
INSERT INTO public.plans (tenant_id, name, price, duration, status)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Quarterly', 55, 90, 'active');
SELECT test.ok(true, 'the admin can create a plan');

-- --------------------------------------------------------------------------
-- 6. Invoices and VAT returns can be updated (recording a payment, cancelling)
-- --------------------------------------------------------------------------
UPDATE public.invoices SET status = 'paid', paid_date = current_date
WHERE id = 'f0000000-0000-0000-0000-000000000001';
SELECT test.ok(
  (SELECT status FROM public.invoices WHERE id = 'f0000000-0000-0000-0000-000000000001') = 'paid',
  'the admin can mark an invoice paid');
UPDATE public.invoices SET status = 'cancelled' WHERE id = 'f0000000-0000-0000-0000-000000000001';
SELECT test.ok(
  (SELECT status FROM public.invoices WHERE id = 'f0000000-0000-0000-0000-000000000001') = 'cancelled',
  'and cancel it');
RESET ROLE;
UPDATE public.vat_returns SET status = 'submitted', filed_date = current_date WHERE id = 'f1000000-0000-0000-0000-000000000001';
SELECT test.ok(
  (SELECT status FROM public.vat_returns WHERE id = 'f1000000-0000-0000-0000-000000000001') = 'submitted',
  'a VAT return can be updated');

-- --------------------------------------------------------------------------
-- 7. Expenses save from the app (no title) and from the dashboard (no description)
-- --------------------------------------------------------------------------
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
INSERT INTO public.expenses (tenant_id, description, category, amount, date, status, metadata)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Water delivery', 'Utilities', 12.5, current_date, 'approved', '{"source":"mtdrb_go"}');
INSERT INTO public.expenses (tenant_id, title, description, category, amount, date, status, recurring, recurring_frequency)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'Rent', NULL, 'Rent', 500, current_date, 'approved', true, 'monthly');
INSERT INTO public.expenses (tenant_id, title, description, category, amount, date, status)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000001', '  ', '', 'Cleaning', 30, current_date, 'approved');
RESET ROLE;
SELECT test.ok(
  (SELECT title FROM public.expenses WHERE description = 'Water delivery') = 'Water delivery',
  'an expense from the app takes its description as the title');
SELECT test.ok(
  (SELECT description FROM public.expenses WHERE title = 'Rent') = 'Rent',
  'an expense from the dashboard without a description takes the title');
SELECT test.ok(
  (SELECT title || '/' || description FROM public.expenses WHERE category = 'Cleaning') = 'Cleaning/Cleaning',
  'an expense with neither takes the category for both');
SELECT test.expect_err($$INSERT INTO public.expenses (tenant_id, title, amount, date, recurring_frequency)
  VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'X', 1, current_date, 'daily')$$,
  '23514', NULL, 'an unknown repeat frequency is refused');
UPDATE public.expenses SET updated_at = now() - interval '1 day' WHERE title = 'Rent';
UPDATE public.expenses SET amount = 510 WHERE title = 'Rent';
SELECT test.ok(
  (SELECT updated_at > now() - interval '1 hour' FROM public.expenses WHERE title = 'Rent'),
  'editing an expense moves its updated_at');

-- --------------------------------------------------------------------------
-- 8. The metrics function works again, and only for staff
-- --------------------------------------------------------------------------
SELECT test.become('00000000-0000-0000-0000-0000000000a1');
SELECT test.ok((public.get_member_metrics('month') ->> 'total')::integer = 1, 'member metrics count the gym''s members');
SELECT test.become('00000000-0000-0000-0000-0000000000f1');
SELECT test.expect_err($$SELECT public.get_member_metrics('month')$$, 'P0001', 'Tenant access denied',
  'someone without a gym gets no metrics');
RESET ROLE;

DO $$
DECLARE
  v_n integer;
BEGIN
  SELECT n INTO v_n FROM test.counter;
  RAISE NOTICE 'ALL PASSED: % checks', v_n;
END;
$$;

ROLLBACK;
