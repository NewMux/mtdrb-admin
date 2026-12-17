-- Brings the live database back in line with this repository, and repairs what the
-- difference broke (pre-payments audit, December 2026).
--
-- The audit compared every function, policy, trigger, column, index and constraint
-- of the live database with a database built from these migrations. On live, the
-- early numbered migrations (001-007) had run after the dated hardening ones, which
-- put back their tenant-wide policies, updated_at triggers and the old metrics
-- functions; live also carried expense columns this repository never had, and a
-- different list of staff roles. What that meant on live:
--   * any staff login, a trainer too, could create, change and delete membership
--     plans (prices), members' subscriptions, the class waiting list and trainer
--     schedules, past the role policies (plans_*_admin, subscriptions_*_employee, ...);
--   * staff could not be added as "employee" (the role check only knew owner,
--     admin, manager, trainer and staff);
--   * every update of an invoice (recording a payment, cancelling) and of a VAT
--     return failed: an updated_at trigger on tables without that column;
--   * every expense saved from MTDRB Go failed (no title), and one saved from the
--     dashboard failed when its optional description was left empty;
--   * get_member_metrics / get_trainer_metrics / get_class_metrics always failed
--     (unused by the apps today).
--
-- Every statement is safe on a database that never drifted (it then changes
-- nothing) and safe to run twice. supabase/tests/live_alignment.test.sql recreates
-- the drift, runs this file again and checks the result.

-- 1. The old tenant-wide policies. Permissive policies are OR-ed together, so each
--    of these opened its table to every staff role.
DROP POLICY IF EXISTS "Users can view plans for their tenant" ON public.plans;
DROP POLICY IF EXISTS "Users can insert plans for their tenant" ON public.plans;
DROP POLICY IF EXISTS "Users can update plans for their tenant" ON public.plans;
DROP POLICY IF EXISTS "Users can delete plans for their tenant" ON public.plans;
DROP POLICY IF EXISTS "Users can view subscriptions for their tenant" ON public.subscriptions;
DROP POLICY IF EXISTS "Users can insert subscriptions for their tenant" ON public.subscriptions;
DROP POLICY IF EXISTS "Users can update subscriptions for their tenant" ON public.subscriptions;
DROP POLICY IF EXISTS "Users can delete subscriptions for their tenant" ON public.subscriptions;
DROP POLICY IF EXISTS "Users can view class_waitlist for their tenant" ON public.class_waitlist;
DROP POLICY IF EXISTS "Users can insert class_waitlist for their tenant" ON public.class_waitlist;
DROP POLICY IF EXISTS "Users can update class_waitlist for their tenant" ON public.class_waitlist;
DROP POLICY IF EXISTS "Users can delete class_waitlist for their tenant" ON public.class_waitlist;
DROP POLICY IF EXISTS "Users can view trainer_schedule for their tenant" ON public.trainer_schedule;
DROP POLICY IF EXISTS "Users can insert trainer_schedule for their tenant" ON public.trainer_schedule;
DROP POLICY IF EXISTS "Users can update trainer_schedule for their tenant" ON public.trainer_schedule;
DROP POLICY IF EXISTS "Users can delete trainer_schedule for their tenant" ON public.trainer_schedule;

-- 2. Tasks keep their tenant-wide policies (all staff share the task list), in this
--    repository's form: for signed-in users, on the login's own gym.
DROP POLICY IF EXISTS "Users can view tasks for their tenant" ON public.tasks;
DROP POLICY IF EXISTS "Users can insert tasks for their tenant" ON public.tasks;
DROP POLICY IF EXISTS "Users can update tasks for their tenant" ON public.tasks;
DROP POLICY IF EXISTS "Users can delete tasks for their tenant" ON public.tasks;
CREATE POLICY "Users can view tasks for their tenant" ON public.tasks
  FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id());
CREATE POLICY "Users can insert tasks for their tenant" ON public.tasks
  FOR INSERT TO authenticated WITH CHECK (tenant_id = public.get_user_tenant_id());
CREATE POLICY "Users can update tasks for their tenant" ON public.tasks
  FOR UPDATE TO authenticated
  USING (tenant_id = public.get_user_tenant_id())
  WITH CHECK (tenant_id = public.get_user_tenant_id());
CREATE POLICY "Users can delete tasks for their tenant" ON public.tasks
  FOR DELETE TO authenticated USING (tenant_id = public.get_user_tenant_id());

-- 3. Staff roles are admin, employee or trainer: the only ones has_tenant_role()
--    ranks. (This fails, changing nothing, if a membership holds another role.)
ALTER TABLE public.memberships DROP CONSTRAINT IF EXISTS memberships_role_check;
ALTER TABLE public.memberships
  ADD CONSTRAINT memberships_role_check CHECK (role IN ('admin', 'employee', 'trainer'));
ALTER TABLE public.memberships ALTER COLUMN role SET DEFAULT 'trainer';

-- 4. updated_at triggers on tables that have no updated_at column.
DROP TRIGGER IF EXISTS update_invoices_updated_at ON public.invoices;
DROP TRIGGER IF EXISTS update_vat_returns_updated_at ON public.vat_returns;

--    And this repository's default invoice currency (live had SAR). Every writer
--    passes the gym's own currency, so no invoice depends on it.
ALTER TABLE public.invoices ALTER COLUMN currency SET DEFAULT 'AED';

-- 5. Expenses: the columns the dashboard writes, as live has them.
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS title text;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS recurring boolean DEFAULT false;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS recurring_frequency text;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS country_code text;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS internal_notes text;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS public_notes text;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS updated_by uuid;
ALTER TABLE public.expenses ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
                 WHERE conrelid = 'public.expenses'::regclass AND conname = 'expenses_recurring_frequency_check') THEN
    ALTER TABLE public.expenses ADD CONSTRAINT expenses_recurring_frequency_check
      CHECK (recurring_frequency IN ('weekly', 'monthly', 'quarterly', 'yearly'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
                 WHERE conrelid = 'public.expenses'::regclass AND conname = 'expenses_created_by_fkey') THEN
    ALTER TABLE public.expenses ADD CONSTRAINT expenses_created_by_fkey
      FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint
                 WHERE conrelid = 'public.expenses'::regclass AND conname = 'expenses_updated_by_fkey') THEN
    ALTER TABLE public.expenses ADD CONSTRAINT expenses_updated_by_fkey
      FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END;
$$;
CREATE INDEX IF NOT EXISTS idx_expenses_created_by ON public.expenses (created_by);

-- An expense always has a title and a description: MTDRB Go sends a description and
-- no title, the dashboard a title and, when it is left empty, no description. Each
-- falls back to the other (a title last to the category), so neither stops a save
-- and every list has something to show.
CREATE OR REPLACE FUNCTION public.expenses_fill_text()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.title IS NULL OR btrim(NEW.title) = '' THEN
    NEW.title := COALESCE(NULLIF(btrim(NEW.description), ''), NULLIF(btrim(NEW.category), ''), 'Expense');
  END IF;
  IF NEW.description IS NULL OR btrim(NEW.description) = '' THEN
    NEW.description := NEW.title;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.expenses_fill_text() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS expenses_fill_text ON public.expenses;
CREATE TRIGGER expenses_fill_text
  BEFORE INSERT OR UPDATE ON public.expenses
  FOR EACH ROW EXECUTE FUNCTION public.expenses_fill_text();

UPDATE public.expenses
SET title = COALESCE(NULLIF(btrim(description), ''), NULLIF(btrim(category), ''), 'Expense')
WHERE title IS NULL OR btrim(title) = '';
ALTER TABLE public.expenses ALTER COLUMN title SET NOT NULL;

-- 6. The updated_at triggers live has on tables that do have the column.
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['class_waitlist', 'classes', 'expenses', 'subscriptions', 'trainer_schedule'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_attribute
               WHERE attrelid = format('public.%I', v_table)::regclass
                 AND attname = 'updated_at' AND NOT attisdropped)
       AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger
                       WHERE tgrelid = format('public.%I', v_table)::regclass
                         AND tgname = format('update_%s_updated_at', v_table)) THEN
      EXECUTE format(
        'CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column()',
        format('update_%s_updated_at', v_table), v_table);
    END IF;
  END LOOP;
END;
$$;

-- 7. Indexes live has (the expenses one is above).
CREATE INDEX IF NOT EXISTS idx_activities_tenant_type_created ON public.activities (tenant_id, type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_class_bookings_class_status ON public.class_bookings (class_id, status);
CREATE INDEX IF NOT EXISTS idx_class_waitlist_status ON public.class_waitlist (status);
CREATE INDEX IF NOT EXISTS idx_classes_tenant_start_status ON public.classes (tenant_id, start_time, status);
CREATE INDEX IF NOT EXISTS idx_invoices_tenant_status_due ON public.invoices (tenant_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_members_tenant_status_membership ON public.members (tenant_id, status, membership_status);

-- 8. This repository's metrics functions (20260814074442_harden_authorization.sql with
--    the empty search_path of 20260817124613_launch_security_hardening.sql). Live had
--    the 002 bodies, which name members and get_user_tenant_id() without a schema and
--    so fail under that search_path.
CREATE OR REPLACE FUNCTION public.get_member_metrics(p_period text DEFAULT 'month'::text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_tenant_id uuid := public.get_user_tenant_id();
  v_start_date date;
BEGIN
  IF v_tenant_id IS NULL OR NOT public.has_tenant_role(v_tenant_id, 'trainer') THEN
    RAISE EXCEPTION 'Tenant access denied';
  END IF;

  v_start_date := CASE p_period
    WHEN 'week' THEN current_date - interval '7 days'
    WHEN 'month' THEN current_date - interval '30 days'
    WHEN 'quarter' THEN current_date - interval '90 days'
    WHEN 'year' THEN current_date - interval '365 days'
    ELSE current_date - interval '30 days'
  END;

  RETURN (
    SELECT json_build_object(
      'total', (SELECT count(*) FROM public.members WHERE tenant_id = v_tenant_id),
      'new', (SELECT count(*) FROM public.members WHERE tenant_id = v_tenant_id AND created_at >= v_start_date),
      'active', (SELECT count(*) FROM public.members WHERE tenant_id = v_tenant_id AND status = 'active'),
      'inactive', (SELECT count(*) FROM public.members WHERE tenant_id = v_tenant_id AND status = 'inactive'),
      'growth_rate', 0
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_trainer_metrics(p_period text DEFAULT 'month'::text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_tenant_id uuid := public.get_user_tenant_id();
BEGIN
  IF v_tenant_id IS NULL OR NOT public.has_tenant_role(v_tenant_id, 'trainer') THEN
    RAISE EXCEPTION 'Tenant access denied';
  END IF;

  RETURN (
    SELECT json_build_object(
      'total', (SELECT count(*) FROM public.trainers WHERE tenant_id = v_tenant_id),
      'active', (SELECT count(*) FROM public.trainers WHERE tenant_id = v_tenant_id AND status = 'active'),
      'avg_rating', coalesce((SELECT avg(rating) FROM public.trainers WHERE tenant_id = v_tenant_id AND rating IS NOT NULL), 0),
      'total_classes', (SELECT count(*) FROM public.classes WHERE tenant_id = v_tenant_id)
    )
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_class_metrics(p_period text DEFAULT 'month'::text)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_tenant_id uuid := public.get_user_tenant_id();
  v_start_date date;
BEGIN
  IF v_tenant_id IS NULL OR NOT public.has_tenant_role(v_tenant_id, 'trainer') THEN
    RAISE EXCEPTION 'Tenant access denied';
  END IF;

  v_start_date := CASE p_period
    WHEN 'week' THEN current_date - interval '7 days'
    WHEN 'month' THEN current_date - interval '30 days'
    WHEN 'quarter' THEN current_date - interval '90 days'
    WHEN 'year' THEN current_date - interval '365 days'
    ELSE current_date - interval '30 days'
  END;

  RETURN (
    SELECT json_build_object(
      'total', (SELECT count(*) FROM public.classes WHERE tenant_id = v_tenant_id),
      'upcoming', (SELECT count(*) FROM public.classes WHERE tenant_id = v_tenant_id AND start_time > now()),
      'completed', (SELECT count(*) FROM public.classes WHERE tenant_id = v_tenant_id AND end_time < now()),
      'total_bookings', (SELECT count(*) FROM public.class_bookings WHERE tenant_id = v_tenant_id AND created_at >= v_start_date),
      'avg_attendance', 0
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.get_member_metrics(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_trainer_metrics(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_class_metrics(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_member_metrics(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_trainer_metrics(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_class_metrics(text) TO authenticated;

-- The two timestamp trigger functions, in this repository's form.
CREATE OR REPLACE FUNCTION public.update_tasks_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_notifications_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.update_tasks_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.update_notifications_updated_at() FROM PUBLIC, anon, authenticated;
