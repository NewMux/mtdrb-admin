# Post-Deployment Checklist

## ✅ Immediate Verification Steps

### 1. Verify Tables Created
Run this query to confirm all 18 tables exist:

```sql
SELECT table_name 
FROM information_schema.tables 
WHERE table_schema = 'public' 
  AND table_type = 'BASE TABLE'
ORDER BY table_name;
```

**Expected:** Should return 18 tables:
- activities
- branches
- class_bookings
- class_waitlist
- classes
- expenses
- gym_settings
- health_check
- invoices
- member_tasks
- members
- memberships
- plans
- subscriptions
- tenants
- trainer_schedule
- trainers
- vat_returns

### 2. Verify RLS is Enabled
```sql
SELECT tablename, rowsecurity 
FROM pg_tables 
WHERE schemaname = 'public' 
ORDER BY tablename;
```

**Expected:** All 18 tables should have `rowsecurity = true`

### 3. Verify Policies Created
```sql
SELECT COUNT(*) as policy_count 
FROM pg_policies 
WHERE schemaname = 'public';
```

**Expected:** Should return ~72 policies (4 per table × 18 tables)

### 4. Verify Functions Created
```sql
SELECT routine_name 
FROM information_schema.routines 
WHERE routine_schema = 'public' 
  AND routine_type = 'FUNCTION'
ORDER BY routine_name;
```

**Expected:** Should return 12 functions:
- calculate_vat_compliance_score
- create_tenant_with_membership
- generate_vat_return
- get_analytics_overview
- get_class_metrics
- get_financial_metrics
- get_member_full_name
- get_member_metrics
- get_trainer_full_name
- get_trainer_metrics
- get_user_tenant_id
- update_updated_at_column

### 5. Test Helper Functions
```sql
-- This should return NULL if no user is logged in (expected)
SELECT get_user_tenant_id();

-- Test analytics function (will return empty data if no tenant)
SELECT get_analytics_overview();
```

### 6. Verify Indexes Created
```sql
SELECT 
  tablename,
  indexname,
  indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN ('expenses', 'invoices', 'members', 'classes')
ORDER BY tablename, indexname;
```

**Expected:** Should see indexes including:
- `idx_expenses_created_by` on expenses table
- `idx_invoices_tenant_status_due` on invoices table
- `idx_members_tenant_status_membership` on members table
- `idx_classes_tenant_start_status` on classes table

---

## 🔍 Test Core Functionality

### 7. Test Tenant Creation (Signup Flow)
```sql
-- This simulates the signup process
-- Note: You need to be authenticated to run this
SELECT create_tenant_with_membership(
  'Test Gym',
  'admin',
  '{}'::jsonb
);
```

**Expected:** Should return a UUID (the new tenant_id)

### 8. Test RLS Policies
```sql
-- Try to select from a table (should only see your tenant's data)
SELECT * FROM members LIMIT 5;
SELECT * FROM trainers LIMIT 5;
SELECT * FROM classes LIMIT 5;
```

**Expected:** Should only return rows for your tenant (or empty if no data)

### 9. Verify New Columns Exist
```sql
-- Check expenses table has new columns
SELECT column_name, data_type 
FROM information_schema.columns 
WHERE table_name = 'expenses' 
  AND column_name IN ('title', 'created_by', 'updated_by', 'recurring', 'country_code')
ORDER BY column_name;
```

**Expected:** All 5 columns should exist

```sql
-- Check members table has new columns
SELECT column_name, data_type 
FROM information_schema.columns 
WHERE table_name = 'members' 
  AND column_name IN ('gender', 'date_of_birth', 'national_id', 'profile_picture_url', 'address')
ORDER BY column_name;
```

**Expected:** All 5 columns should exist

```sql
-- Check invoices table has new columns
SELECT column_name, data_type 
FROM information_schema.columns 
WHERE table_name = 'invoices' 
  AND column_name IN ('invoice_number', 'subtotal', 'discount_total', 'attachments')
ORDER BY column_name;
```

**Expected:** All 4 columns should exist

---

## 🚀 Application Code Updates

### 10. Update TypeScript Types (if needed)
Check if your TypeScript interfaces match the new schema:

- **Members**: Verify `gender`, `date_of_birth`, `national_id`, etc. are in your types
- **Expenses**: Verify `title`, `created_by`, `recurring`, etc. are in your types
- **Invoices**: Verify `invoice_number`, `subtotal`, `discount_total`, `attachments` are in your types

### 11. Test Application Features
Test these features in your application:

- [ ] Member creation with new fields (gender, date_of_birth, etc.)
- [ ] Expense creation with new fields (title, recurring, etc.)
- [ ] Invoice creation with invoice_number
- [ ] Trainer profile with bio and profile_image_url
- [ ] Analytics dashboard (should use new functions)

### 12. Update Supabase Client Types
If you're using Supabase's TypeScript generation:

```bash
# Generate new types from your schema
npx supabase gen types typescript --project-id YOUR_PROJECT_ID > src/types/supabase.ts
```

---

## 📝 Data Migration (if upgrading existing database)

### 13. Migrate Existing Data

If you had existing data, you may need to:

**Expenses:**
```sql
-- If expenses had description but no title, this should already be done
-- But verify:
SELECT COUNT(*) FROM expenses WHERE title IS NULL;
-- Should return 0
```

**Invoices:**
```sql
-- Generate invoice numbers for existing invoices
UPDATE invoices 
SET invoice_number = 'INV-' || tenant_id::text || '-' || LPAD(id::text, 8, '0')
WHERE invoice_number IS NULL;
```

**Members:**
```sql
-- If you had a 'name' field, split it into first_name and last_name
-- (This should be done manually based on your data structure)
```

---

## 🔒 Security Verification

### 14. Test RLS Isolation
```sql
-- Create a test scenario with multiple tenants (if possible)
-- Verify users can only see their own tenant's data
```

### 15. Verify Function Security
```sql
-- Check that functions are SECURITY DEFINER where appropriate
SELECT 
  routine_name,
  security_type
FROM information_schema.routines
WHERE routine_schema = 'public'
  AND routine_type = 'FUNCTION';
```

**Expected:** Analytics functions should be `DEFINER`

---

## 📊 Performance Check

### 16. Verify Indexes are Being Used
```sql
-- Check index usage (after some queries have run)
SELECT 
  schemaname,
  tablename,
  indexname,
  idx_scan as index_scans
FROM pg_stat_user_indexes
WHERE schemaname = 'public'
ORDER BY idx_scan DESC;
```

---

## ✅ Final Checklist

- [ ] All 18 tables created
- [ ] RLS enabled on all tables
- [ ] All policies created (~72)
- [ ] All functions created (12)
- [ ] New columns exist in expenses, members, invoices
- [ ] Indexes created (especially composite indexes)
- [ ] Triggers working (updated_at fields)
- [ ] Application code updated
- [ ] TypeScript types regenerated
- [ ] Test signup flow works
- [ ] Test CRUD operations work
- [ ] Analytics functions return data

---

## 🐛 Troubleshooting

### If you see errors:

1. **"Column does not exist"**
   - Run the migration block again for that specific table
   - Check if table exists: `SELECT * FROM information_schema.tables WHERE table_name = 'table_name';`

2. **"Policy already exists"**
   - This is fine, the script uses `CREATE POLICY` which will error if exists
   - Use `CREATE POLICY IF NOT EXISTS` or drop first

3. **"Function already exists"**
   - This is fine, functions use `CREATE OR REPLACE`

4. **RLS blocking queries**
   - Verify you're authenticated
   - Check your membership exists: `SELECT * FROM memberships WHERE user_id = auth.uid();`

---

## 📚 Next Steps

1. **Update Application Code**
   - Use new fields in forms
   - Update API calls to include new fields
   - Update TypeScript interfaces

2. **Test End-to-End**
   - Signup flow
   - Member creation
   - Invoice generation
   - Expense tracking
   - Analytics dashboard

3. **Performance Monitoring**
   - Monitor query performance
   - Check index usage
   - Optimize slow queries

4. **Documentation**
   - Update API documentation
   - Document new fields
   - Create migration guide for team

---

## Platform owner console (`20261019090000_create_platform_admin_console.sql`)

Run after applying the migration (see `DEPLOYMENT.md` → "Platform owner console").

```sql
-- 1. The definer functions read auth internals; both must be true.
select has_table_privilege('postgres', 'auth.sessions', 'select')    as sessions_readable,
       has_table_privilege('postgres', 'auth.mfa_factors', 'select') as factors_readable;

-- 2. Nothing platform-related is callable by anon; only the client RPCs by authenticated
--    (8 from the console migration + 8 from the gym/user controls migration + 1 from the provisioning migration = 17).
select p.proname,
       has_function_privilege('anon', p.oid, 'execute')          as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and (p.proname like 'platform\_%' or p.proname = 'require_platform_admin')
order by 1;

-- 3. The trigger function still carries the audited-RPC early return.
select pg_get_functiondef('public.enforce_platform_subscription_self_service'::regproc);
```

Manual pass: sign in as the owner → enrol TOTP → console loads; sign in as an
ordinary gym admin and open `/superadmin` → normal 404 page; give a test gym
free access and confirm it appears under *Recent changes* and the gym can enter
the app.
If the console shows "Could not check your access", re-run query 1.

### Gym and user controls (`20261021150000_platform_admin_gym_and_user_controls.sql`)

Run after applying it. Query 2 above should now show `authenticated = true` for
exactly these 17 functions (the 17th, `platform_provision_gym`, comes from
`20261021170000_platform_admin_provision_gym.sql`): `platform_admin_status`, `platform_overview`,
`platform_list_tenants`, `platform_tenant_detail`, `platform_list_audit_log`,
`platform_grant_access`, `platform_revoke_access`, `platform_add_note`,
`platform_suspend_gym`, `platform_unsuspend_gym`, `platform_delete_gym`,
`platform_ban_user`, `platform_unban_user`, `platform_reset_user_mfa`,
`platform_change_user_role`, `platform_delete_user`, `platform_provision_gym`. Everything else
(`platform_assert_manageable_user`, `platform_user_single_tenant`, the other
helpers) must be `false` for both `anon` and `authenticated`.

```sql
-- the new table exists, has RLS on, and no client privileges
select to_regclass('public.platform_suspensions') as suspensions,
       (select relrowsecurity from pg_class where oid = 'public.platform_suspensions'::regclass) as rls_on,
       has_table_privilege('authenticated', 'public.platform_suspensions', 'select') as client_can_read;   -- expect: name, true, false

-- the definer functions can write the auth tables they ban/delete through
select has_table_privilege('postgres', 'auth.users', 'update')     as can_ban,
       has_table_privilege('postgres', 'auth.users', 'delete')     as can_delete_user,
       has_table_privilege('postgres', 'auth.sessions', 'delete')  as can_end_sessions,
       has_table_privilege('postgres', 'auth.mfa_factors', 'delete') as can_reset_mfa;                    -- expect: all true

-- the audit log accepts the new actions
select pg_get_constraintdef(oid) from pg_constraint where conname = 'platform_audit_log_action_check';
```

Invite flow (after deploying `platform-invite-gym` and setting its secrets; see
`DEPLOYMENT.md`, "Create a gym and invite its admin"): from *Businesses → Invite a
gym*, invite a mailbox you control. You should be taken to the new gym's page
showing *Free access*; the email arrives; its link opens `/reset-password`; after
setting a password you reach the dashboard. *Recent changes* shows both
"Gave free access until …" and "Created gym and invited …". Inviting the same email again
must be refused with "already has an account", and a non-owner calling the
function (or the RPC) must get a generic "You do not have access to this."

Inviting a trainer (after `20261224090000_platform_invite_trainer.sql` and the
function redeployed): *Businesses → Invite a trainer*, a mailbox you control, a
country. You land on the new business's page showing *Personal trainer* and
*Free access*; *Recent changes* shows "Created a trainer's business and invited
…". After setting a password, the trainer reaches their own dashboard (clients
and sessions) and MTDRB Go opens their business.

```sql
-- the new function: callable by signed-in users only (it checks the caller itself)
select has_function_privilege('anon', 'public.platform_provision_trainer(uuid, text, text, text, timestamptz, text)', 'execute') as anon,           -- false
       has_function_privilege('authenticated', 'public.platform_provision_trainer(uuid, text, text, text, timestamptz, text)', 'execute') as auth; -- true
```

Manual pass on a throwaway gym: suspend it (its staff can no longer sign in),
unsuspend it, ban and unban one staff member, change a role, then delete the
user and the gym; each step should appear under *Recent changes*.

Expected `get_advisors` output: `authenticated_security_definer_function_executable`
on the `platform_*` RPCs and "RLS enabled, no policy" on `platform_admins` and
`platform_audit_log` are **intentional** (the functions gate themselves; the tables
are reachable only through them).

### Current model: gyms, trainers and the App Store (`20261223090000_owner_console_current_model.sql`)

Run after applying it (see `DEPLOYMENT.md`, "What it shows"). It adds one internal
helper and changes no privileges of the client RPCs.

```sql
-- the new helper is internal: expect false, false
select has_function_privilege('anon', 'public.platform_tenant_facts()', 'execute')          as anon,
       has_function_privilege('authenticated', 'public.platform_tenant_facts()', 'execute') as authenticated;

-- exactly one platform_list_tenants, now with p_kind (7 arguments), callable by authenticated only
select p.oid::regprocedure,
       has_function_privilege('anon', p.oid, 'execute')          as anon,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'platform_list_tenants';

-- within 15 minutes: member-automations has reported in, and says whether it can send email
select email_ready, seen_at, built_at from public.automation_status;
```

Manual pass as the owner: the Overview shows the *App Store*, *MTDRB Go customers*
and *Communities* cards; *Businesses* → Type → *Personal trainer* lists only
trainers; a business that pays through the App Store shows its plan (MTDRB Gym or
MTDRB Go Pro, monthly or yearly) and offers no *Give free access*; a TestFlight
purchase is labelled *Test purchase* and left out of the App Store card's counts.

### Customers and free tracker access (`20261225090000_owner_console_customers.sql`)

Run after applying it (see `DEPLOYMENT.md`, "Customers and free tracker access").

```sql
-- the four new console RPCs: callable by signed-in users only (each checks the caller itself)
select p.oid::regprocedure,
       has_function_privilege('anon', p.oid, 'execute')          as anon,          -- false
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated  -- true
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('platform_list_customers', 'platform_customer_detail',
                    'platform_grant_tracking', 'platform_revoke_tracking');

-- the helper and the table are internal: expect false on every column
select has_function_privilege('authenticated', 'public.platform_customer_facts()', 'execute') as facts,
       has_table_privilege('authenticated', 'public.platform_tracking_grants', 'select')     as grants_select,
       has_table_privilege('anon', 'public.platform_tracking_grants', 'select')              as grants_anon;

-- the tracker gate counts free access: the definition mentions platform_tracking_grants
select pg_get_functiondef('public.fitness_tracking_via(uuid)'::regprocedure) like '%platform_tracking_grants%' as counts_free_access;
```

Manual pass as the owner: *Customers* lists app accounts with their tracker; on a
test customer with no tracker, *Give tracker free* for 14 days, then in MTDRB Go that
account can log food and workouts and Account shows the tracker unlocked; *End free
tracker* locks new entries again. A customer who pays through the App Store offers
no *Give tracker free*. Each step appears under the customer's *Activity*.

---

### Dashboard, money and alerts (`20261226090000_owner_console_dashboard.sql`)

Run after applying it (see `DEPLOYMENT.md`, "Dashboard, money and alerts").

```sql
-- the seven owner RPCs: signed-in users only (each checks the caller itself)
select p.oid::regprocedure,
       has_function_privilege('anon', p.oid, 'execute')          as anon,          -- false
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated  -- true
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('platform_money', 'platform_growth', 'platform_today',
                    'platform_save_cost', 'platform_delete_cost',
                    'platform_hide_today_item', 'platform_unhide_today_item');

-- internal helpers: expect false
select has_function_privilege('authenticated', 'public.platform_today_items()', 'execute')                as today_items,
       has_function_privilege('authenticated', 'public.platform_record_billing_event(jsonb)', 'execute') as record_event,
       has_table_privilege('authenticated', 'public.platform_billing_events', 'select')                as events_select;

-- these schedules exist (needs pg_cron and pg_net enabled)
select jobname, schedule from cron.job where jobname in ('platform-daily-snapshot', 'platform-alerts', 'prune-rate-limits', 'member-automations');

-- the alert job calls THIS project: expect its own ref in the address (no row = the job does nothing)
select decrypted_secret as alerts_address from vault.decrypted_secrets where name = 'platform_alerts_url';

-- within an hour: today's snapshot
select * from public.platform_daily_metrics order by day desc limit 1;
```

Manual pass as the owner:
- *Needs you* says the alert check ran within the last 15 minutes, and lists no
  `setup:` item except what you're still setting up.
- A TestFlight purchase appears in *Money → Latest App Store activity* marked *Test*,
  and changes no money figure.
- *Add a cost* on Money, then edit and delete it; each step appears under Recent changes
  on Needs you.
- *Hide for 7 days* on an item; it moves under *Show*, and *Unhide* brings it back.
- The next morning's email arrives at 07:00 Bahrain time.

## 🎉 Success Criteria

Your deployment is successful when:
- ✅ All verification queries pass
- ✅ Application can create/read/update/delete records
- ✅ RLS policies prevent cross-tenant data access
- ✅ Analytics functions return correct data
- ✅ No errors in application logs
