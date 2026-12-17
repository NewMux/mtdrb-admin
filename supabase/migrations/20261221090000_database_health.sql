-- Database health fixes from the December 2026 review (Supabase advisors plus one
-- bug found while reading them).
--
-- 1. get_lockout_threshold() was declared STABLE, but it counts every lookup in
--    public.rate_limits (check_rate_limit inserts or updates a row). PostgREST runs
--    a call to a STABLE function in a read-only transaction, so every call from the
--    sign-in and forgot-password pages failed with "cannot execute INSERT in a
--    read-only transaction" and the page fell back to 5 attempts: a gym's own
--    lockout setting (Settings -> Security) was never used. VOLATILE lets PostgREST
--    run it read-write.
--
-- 2. The notifications policies and the platform_subscriptions read policy called
--    auth.uid() once per row; (SELECT auth.uid()) is worked out once per statement
--    (advisor 0003, auth_rls_initplan). They now name the authenticated role: anon
--    has no memberships, so it never matched anyway.
--
-- 3. "Tenant admins can insert/update platform subscriptions" were left over from
--    before billing moved server-side. enforce_platform_subscription_self_service
--    already rejects every such write, so dropping them changes nothing today; it
--    makes RLS say the same thing as the trigger, so the table stays closed to the
--    browser even if the trigger were ever lost again (DEPLOYMENT.md, "Live
--    database drift"). Billing writes use the service role, and the owner console
--    uses SECURITY DEFINER platform_* functions; RLS applies to neither.
--
-- 4. Indexes for the 35 foreign keys that had none (advisor 0001). Without one,
--    deleting or changing a referenced row (a member, a product, a sale, a plan)
--    scans the whole referencing table.
--
-- 5. The "manage" policies of five tables were FOR ALL, so every read evaluated two
--    permissive policies (advisor 0006). Each manage condition is a narrower form of
--    the table's same-tenant read policy, so splitting it into INSERT, UPDATE and
--    DELETE policies changes no one's access. The restrictive *_perm_* policies of
--    custom roles are untouched.

BEGIN;

-- 1 -------------------------------------------------------------------------
ALTER FUNCTION public.get_lockout_threshold(text) VOLATILE;

-- 2 -------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can view notifications for their tenant" ON public.notifications;
CREATE POLICY "Users can view notifications for their tenant" ON public.notifications
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT m.tenant_id FROM public.memberships m WHERE m.user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "Users can insert notifications for their tenant" ON public.notifications;
CREATE POLICY "Users can insert notifications for their tenant" ON public.notifications
  FOR INSERT TO authenticated
  WITH CHECK (tenant_id IN (SELECT m.tenant_id FROM public.memberships m WHERE m.user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "Users can update notifications for their tenant" ON public.notifications;
CREATE POLICY "Users can update notifications for their tenant" ON public.notifications
  FOR UPDATE TO authenticated
  USING (tenant_id IN (SELECT m.tenant_id FROM public.memberships m WHERE m.user_id = (SELECT auth.uid())))
  WITH CHECK (tenant_id IN (SELECT m.tenant_id FROM public.memberships m WHERE m.user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "Users can delete notifications for their tenant" ON public.notifications;
CREATE POLICY "Users can delete notifications for their tenant" ON public.notifications
  FOR DELETE TO authenticated
  USING (tenant_id IN (SELECT m.tenant_id FROM public.memberships m WHERE m.user_id = (SELECT auth.uid())));

DROP POLICY IF EXISTS "Users can view platform subscriptions for their tenant" ON public.platform_subscriptions;
CREATE POLICY "Users can view platform subscriptions for their tenant" ON public.platform_subscriptions
  FOR SELECT TO authenticated
  USING (tenant_id IN (SELECT m.tenant_id FROM public.memberships m WHERE m.user_id = (SELECT auth.uid())));

-- 3 -------------------------------------------------------------------------
DROP POLICY IF EXISTS "Tenant admins can insert platform subscriptions" ON public.platform_subscriptions;
DROP POLICY IF EXISTS "Tenant admins can update platform subscriptions" ON public.platform_subscriptions;

-- 4 -------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS attendance_connectors_branch_id_fk_idx ON public.attendance_connectors (branch_id);
CREATE INDEX IF NOT EXISTS attendance_device_keys_tenant_id_fk_idx ON public.attendance_device_keys (tenant_id);
CREATE INDEX IF NOT EXISTS attendance_devices_branch_id_fk_idx ON public.attendance_devices (branch_id);
CREATE INDEX IF NOT EXISTS attendance_devices_connector_id_fk_idx ON public.attendance_devices (connector_id);
CREATE INDEX IF NOT EXISTS attendance_events_branch_id_fk_idx ON public.attendance_events (branch_id);
CREATE INDEX IF NOT EXISTS attendance_events_connector_id_fk_idx ON public.attendance_events (connector_id);
CREATE INDEX IF NOT EXISTS attendance_events_device_id_fk_idx ON public.attendance_events (device_id);
CREATE INDEX IF NOT EXISTS attendance_events_member_id_fk_idx ON public.attendance_events (member_id);
CREATE INDEX IF NOT EXISTS attendance_member_identities_connector_id_fk_idx ON public.attendance_member_identities (connector_id);
CREATE INDEX IF NOT EXISTS attendance_member_identities_member_id_fk_idx ON public.attendance_member_identities (member_id);
CREATE INDEX IF NOT EXISTS expenses_updated_by_fk_idx ON public.expenses (updated_by);
CREATE INDEX IF NOT EXISTS join_requests_member_id_fk_idx ON public.join_requests (member_id);
CREATE INDEX IF NOT EXISTS join_requests_plan_id_fk_idx ON public.join_requests (plan_id);
CREATE INDEX IF NOT EXISTS join_requests_resolved_by_fk_idx ON public.join_requests (resolved_by);
CREATE INDEX IF NOT EXISTS member_app_invites_claimed_by_fk_idx ON public.member_app_invites (claimed_by);
CREATE INDEX IF NOT EXISTS member_app_invites_created_by_fk_idx ON public.member_app_invites (created_by);
CREATE INDEX IF NOT EXISTS member_app_invites_member_id_fk_idx ON public.member_app_invites (member_id);
CREATE INDEX IF NOT EXISTS members_plan_id_fk_idx ON public.members (plan_id);
CREATE INDEX IF NOT EXISTS membership_requests_plan_id_fk_idx ON public.membership_requests (plan_id);
CREATE INDEX IF NOT EXISTS membership_requests_resolved_by_fk_idx ON public.membership_requests (resolved_by);
CREATE INDEX IF NOT EXISTS pos_products_category_id_fk_idx ON public.pos_products (category_id);
CREATE INDEX IF NOT EXISTS pos_return_items_product_id_fk_idx ON public.pos_return_items (product_id);
CREATE INDEX IF NOT EXISTS pos_return_items_return_id_fk_idx ON public.pos_return_items (return_id);
CREATE INDEX IF NOT EXISTS pos_return_items_sale_item_id_fk_idx ON public.pos_return_items (sale_item_id);
CREATE INDEX IF NOT EXISTS pos_return_items_tenant_id_fk_idx ON public.pos_return_items (tenant_id);
CREATE INDEX IF NOT EXISTS pos_returns_cashier_id_fk_idx ON public.pos_returns (cashier_id);
CREATE INDEX IF NOT EXISTS pos_returns_sale_id_fk_idx ON public.pos_returns (sale_id);
CREATE INDEX IF NOT EXISTS pos_sale_items_product_id_fk_idx ON public.pos_sale_items (product_id);
CREATE INDEX IF NOT EXISTS pos_sale_items_sale_id_fk_idx ON public.pos_sale_items (sale_id);
CREATE INDEX IF NOT EXISTS pos_sales_cashier_id_fk_idx ON public.pos_sales (cashier_id);
CREATE INDEX IF NOT EXISTS pos_sales_member_id_fk_idx ON public.pos_sales (member_id);
CREATE INDEX IF NOT EXISTS pos_stock_movements_created_by_fk_idx ON public.pos_stock_movements (created_by);
CREATE INDEX IF NOT EXISTS pos_stock_movements_product_id_fk_idx ON public.pos_stock_movements (product_id);
CREATE INDEX IF NOT EXISTS subscriptions_plan_id_fk_idx ON public.subscriptions (plan_id);
CREATE INDEX IF NOT EXISTS tasks_created_by_fk_idx ON public.tasks (created_by);

-- 5 -------------------------------------------------------------------------
-- Admins manage attendance connectors and devices.
DROP POLICY IF EXISTS attendance_connectors_manage_admin ON public.attendance_connectors;
CREATE POLICY attendance_connectors_insert_admin ON public.attendance_connectors
  FOR INSERT TO authenticated
  WITH CHECK (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'admin'));
CREATE POLICY attendance_connectors_update_admin ON public.attendance_connectors
  FOR UPDATE TO authenticated
  USING (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'admin'))
  WITH CHECK (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'admin'));
CREATE POLICY attendance_connectors_delete_admin ON public.attendance_connectors
  FOR DELETE TO authenticated
  USING (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'admin'));

DROP POLICY IF EXISTS attendance_devices_manage_admin ON public.attendance_devices;
CREATE POLICY attendance_devices_insert_admin ON public.attendance_devices
  FOR INSERT TO authenticated
  WITH CHECK (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'admin'));
CREATE POLICY attendance_devices_update_admin ON public.attendance_devices
  FOR UPDATE TO authenticated
  USING (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'admin'))
  WITH CHECK (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'admin'));
CREATE POLICY attendance_devices_delete_admin ON public.attendance_devices
  FOR DELETE TO authenticated
  USING (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'admin'));

-- Employees and up manage member credentials and the shop catalogue (custom roles
-- are narrowed further by the restrictive *_perm_* policies).
DROP POLICY IF EXISTS attendance_identities_manage_employee ON public.attendance_member_identities;
CREATE POLICY attendance_identities_insert_employee ON public.attendance_member_identities
  FOR INSERT TO authenticated
  WITH CHECK (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'employee'));
CREATE POLICY attendance_identities_update_employee ON public.attendance_member_identities
  FOR UPDATE TO authenticated
  USING (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'employee'))
  WITH CHECK (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'employee'));
CREATE POLICY attendance_identities_delete_employee ON public.attendance_member_identities
  FOR DELETE TO authenticated
  USING (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'employee'));

DROP POLICY IF EXISTS pos_categories_manage_employee ON public.pos_categories;
CREATE POLICY pos_categories_insert_employee ON public.pos_categories
  FOR INSERT TO authenticated
  WITH CHECK (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'employee'));
CREATE POLICY pos_categories_update_employee ON public.pos_categories
  FOR UPDATE TO authenticated
  USING (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'employee'))
  WITH CHECK (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'employee'));
CREATE POLICY pos_categories_delete_employee ON public.pos_categories
  FOR DELETE TO authenticated
  USING (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'employee'));

DROP POLICY IF EXISTS pos_products_manage_employee ON public.pos_products;
CREATE POLICY pos_products_insert_employee ON public.pos_products
  FOR INSERT TO authenticated
  WITH CHECK (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'employee'));
CREATE POLICY pos_products_update_employee ON public.pos_products
  FOR UPDATE TO authenticated
  USING (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'employee'))
  WITH CHECK (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'employee'));
CREATE POLICY pos_products_delete_employee ON public.pos_products
  FOR DELETE TO authenticated
  USING (tenant_id = public.get_user_tenant_id() AND public.has_tenant_role(tenant_id, 'employee'));

COMMIT;
