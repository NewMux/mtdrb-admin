// Keeps MTDRB Go's Apple in-app purchases (sold through RevenueCat) in step with
// the database: a trainer's or a gym's subscription, and a customer's yearly
// tracking subscription. See handler.ts for the flow,
// and DEPLOYMENT.md ("MTDRB Go: trainers, customer app and marketplace") for setup.
//
// Deployed with verify_jwt = false (supabase/config.toml): RevenueCat's webhook
// has no Supabase JWT. It authenticates with the Authorization value configured
// in the RevenueCat dashboard; the app's calls are checked here with
// auth.getUser(token).
//
// Required secrets (supabase secrets set ...):
//   REVENUECAT_SECRET_API_KEY   RevenueCat secret API key (server only, never in the app)
//   REVENUECAT_WEBHOOK_AUTH     the exact Authorization header value set on the RevenueCat webhook
// Optional:
//   REVENUECAT_ENTITLEMENT      a trainer's entitlement (default "pro", as in the app)
//   REVENUECAT_GYM_ENTITLEMENT  a gym's entitlement (default "gym")
//   REVENUECAT_TRACKING_ENTITLEMENT  the customer's personal tracking (default "tracking")
//   REVENUECAT_ACCEPT_SANDBOX   "false" to ignore sandbox purchases (default "true": App Review
//                               and TestFlight buy in the sandbox and must be able to unlock)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.

import { createClient } from "npm:@supabase/supabase-js@2";
import { handleSync, type DesiredRow, type StoredRow, type SyncDeps, type TrackingRow } from "./handler.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const REVENUECAT_SECRET_API_KEY = Deno.env.get("REVENUECAT_SECRET_API_KEY")?.trim() || undefined;
const REVENUECAT_WEBHOOK_AUTH = Deno.env.get("REVENUECAT_WEBHOOK_AUTH")?.trim() || null;
const ENTITLEMENT_ID = Deno.env.get("REVENUECAT_ENTITLEMENT")?.trim() || "pro";
const GYM_ENTITLEMENT_ID = Deno.env.get("REVENUECAT_GYM_ENTITLEMENT")?.trim() || "gym";
const TRACKING_ENTITLEMENT_ID = Deno.env.get("REVENUECAT_TRACKING_ENTITLEMENT")?.trim() || "tracking";
const ACCEPT_SANDBOX = Deno.env.get("REVENUECAT_ACCEPT_SANDBOX")?.trim().toLowerCase() !== "false";

if (!REVENUECAT_SECRET_API_KEY) console.warn("apple-subscription-sync: REVENUECAT_SECRET_API_KEY is not set; every sync will fail.");
if (!REVENUECAT_WEBHOOK_AUTH) console.warn("apple-subscription-sync: REVENUECAT_WEBHOOK_AUTH is not set; renewals and expiries will only sync when the app asks.");

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const deps: SyncDeps = {
  webhookAuth: REVENUECAT_WEBHOOK_AUTH,
  entitlementId: ENTITLEMENT_ID,
  gymEntitlementId: GYM_ENTITLEMENT_ID,
  trackingEntitlementId: TRACKING_ENTITLEMENT_ID,
  acceptSandbox: ACCEPT_SANDBOX,
  async getUserId(token) {
    const { data, error } = await admin.auth.getUser(token);
    if (error || !data.user) return null;
    return data.user.id;
  },
  async rateLimit(key) {
    const { data, error } = await admin.rpc("check_rate_limit", { p_key: key, p_max_count: 30, p_window_seconds: 3600 });
    if (error) {
      console.error("apple-subscription-sync: rate limit check failed", error);
      return true;
    }
    return data !== false;
  },
  async fetchSubscriber(appUserId) {
    if (!REVENUECAT_SECRET_API_KEY) return { ok: false, status: 500 };
    const response = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`, {
      headers: { Authorization: `Bearer ${REVENUECAT_SECRET_API_KEY}`, Accept: "application/json" },
    });
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, subscriber: await response.json() };
  },
  async findWorkspace(userId) {
    // One login belongs to one organisation: the oldest membership, as the apps open it.
    const { data: membership, error } = await admin
      .from("memberships")
      .select("tenant_id, role")
      .eq("user_id", userId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!membership || membership.role !== "admin") return null;
    const { data: tenant, error: tenantError } = await admin
      .from("tenants")
      .select("id, kind")
      .eq("id", membership.tenant_id)
      .maybeSingle();
    if (tenantError) throw tenantError;
    if (!tenant) return null;
    return { tenantId: tenant.id, kind: tenant.kind === "trainer" ? "trainer" : "gym" };
  },
  async loadRow(tenantId) {
    const { data, error } = await admin
      .from("platform_subscriptions")
      .select("status, payment_provider, trial_end, current_period_end, grace_until")
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (error) throw error;
    return (data as StoredRow | null) ?? null;
  },
  async writeRow(tenantId, row: DesiredRow) {
    const { error } = await admin
      .from("platform_subscriptions")
      .upsert({ tenant_id: tenantId, ...row, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" });
    if (error) throw error;
  },
  async loadTracking(userId) {
    const { data, error } = await admin
      .from("app_entitlements")
      .select("status, product_id, store, sandbox, purchased_at, expires_at")
      .eq("user_id", userId)
      .eq("entitlement", "tracking")
      .maybeSingle();
    if (error) throw error;
    return (data as TrackingRow | null) ?? null;
  },
  async writeTracking(userId, row: TrackingRow) {
    const { error } = await admin
      .from("app_entitlements")
      .upsert({ user_id: userId, entitlement: "tracking", ...row, updated_at: new Date().toISOString() }, { onConflict: "user_id,entitlement" });
    if (error) throw error;
  },
  log(message, detail) {
    console.error(`apple-subscription-sync: ${message}`, detail ?? "");
  },
  now: () => new Date(),
};

Deno.serve(async (req) => {
  const result = await handleSync(
    { method: req.method, authorization: req.headers.get("Authorization"), bodyText: await req.text() },
    deps,
  );
  return new Response(result.body, { status: result.status, headers: result.headers });
});
