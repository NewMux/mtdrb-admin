-- What the audit before going live found in the database. See DEPLOYMENT.md, "Database
-- tests" and "Uploaded files".
--
--   1. The gym-logos and profile-pictures buckets let anybody list every file in them, and
--      with it the id of every business. The pictures themselves stay public.
--   2. Any member of staff could open the ID scans and certificates kept on a trainer.
--   3. An invoice marked paid on the website kept no payment day and no paid amount, so
--      its money counted in the month it was issued and the customer saw "paid 0".
--   4. A listing kept the currency a business had when it was made.

BEGIN;

-- 1. A public bucket serves its files without these policies; they only decide who may
-- list them (and replacing a file needs to see it).
DROP POLICY IF EXISTS "Anyone can view gym logos" ON storage.objects;
DROP POLICY IF EXISTS "Anyone can view profile pictures" ON storage.objects;

CREATE POLICY "Tenant admins can see their gym logos" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'gym-logos' AND (storage.foldername(name))[1] = 'logos'
         AND public.storage_tenant_id(name) = public.get_user_tenant_id()
         AND public.has_tenant_role(public.get_user_tenant_id(), 'admin'));

CREATE POLICY "Tenant admins can see their profile pictures" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'profile-pictures' AND (storage.foldername(name))[1] = 'profile-pictures'
         AND public.storage_tenant_id(name) = public.get_user_tenant_id()
         AND public.has_tenant_role(public.get_user_tenant_id(), 'admin'));

-- 2. Who may change a trainer's papers may read them.
DROP POLICY IF EXISTS "Tenant users can read trainer documents" ON storage.objects;

CREATE POLICY "Tenant employees can read trainer documents" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'trainer-documents' AND (storage.foldername(name))[1] = 'documents'
         AND public.storage_tenant_id(name) = public.get_user_tenant_id()
         AND public.has_tenant_role(public.get_user_tenant_id(), 'employee'));

CREATE POLICY objects_perm_trainerdocs_sel ON storage.objects
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (bucket_id <> 'trainer-documents'
         OR (SELECT public.has_permission(public.get_user_tenant_id(), 'trainers.manage')));

-- 3. The day an invoice was paid. MTDRB Go and selling a plan say it themselves, and what
-- they say is kept. Definer only to ask for the business's time zone, which staff may not.
CREATE FUNCTION public.invoices_paid_day()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE public.tenant_timezone(NEW.tenant_id))::date;
  v_gross numeric := COALESCE(NEW.total, NEW.amount);
BEGIN
  IF NEW.status = 'paid' THEN
    IF NEW.paid_date IS NULL THEN
      -- One written down as already paid was paid on its own day; a later one, today.
      NEW.paid_date := CASE WHEN TG_OP = 'INSERT' THEN LEAST(COALESCE(NEW.issue_date, v_today), v_today) ELSE v_today END;
    END IF;
    IF COALESCE(NEW.paid_amount, 0) = 0
       -- Corrected after it was paid in full: it still is.
       OR (TG_OP = 'UPDATE' AND OLD.status = 'paid' AND OLD.paid_amount = COALESCE(OLD.total, OLD.amount)
           AND NEW.paid_amount = OLD.paid_amount) THEN
      NEW.paid_amount := v_gross;
    END IF;
  ELSIF TG_OP = 'UPDATE' AND OLD.status = 'paid' THEN
    NEW.paid_date := NULL;
    -- No longer paid: what "paid" filled in is owed again. A part payment typed in stays.
    IF NEW.status <> 'cancelled' AND NEW.paid_amount IS NOT DISTINCT FROM OLD.paid_amount
       AND COALESCE(NEW.paid_amount, 0) >= v_gross THEN
      NEW.paid_amount := 0;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.invoices_paid_day() FROM PUBLIC, anon, authenticated;

UPDATE public.invoices AS i
SET paid_date = COALESCE(i.paid_date, i.issue_date, i.created_at::date),
    paid_amount = CASE WHEN COALESCE(i.paid_amount, 0) = 0 THEN COALESCE(i.total, i.amount) ELSE i.paid_amount END
WHERE i.status = 'paid' AND (i.paid_date IS NULL OR COALESCE(i.paid_amount, 0) = 0);

CREATE TRIGGER invoices_paid_day_new BEFORE INSERT ON public.invoices
  FOR EACH ROW WHEN (NEW.status = 'paid') EXECUTE FUNCTION public.invoices_paid_day();
CREATE TRIGGER invoices_paid_day_change BEFORE UPDATE ON public.invoices
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.total IS DISTINCT FROM NEW.total OR OLD.amount IS DISTINCT FROM NEW.amount)
  EXECUTE FUNCTION public.invoices_paid_day();

-- 4. A listing shows its "from" price in the business's currency, as its plans do. One
-- somebody chose on purpose is left alone.
CREATE FUNCTION public.marketplace_currency_follows()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.marketplace_profiles AS p
  SET currency = NEW.currency
  WHERE p.tenant_id = NEW.tenant_id AND (p.currency IS NULL OR p.currency = OLD.currency);
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.marketplace_currency_follows() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER gym_settings_currency_listing AFTER UPDATE OF currency ON public.gym_settings
  FOR EACH ROW WHEN (NEW.currency IS DISTINCT FROM OLD.currency AND NEW.currency ~ '^[A-Z]{3}$')
  EXECUTE FUNCTION public.marketplace_currency_follows();

COMMIT;
