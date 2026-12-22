// Deletes a business for the platform owner: platform_delete_gym() with the owner's
// own token, then the files the business uploaded (logos, listing photos, receipts),
// which a database function cannot remove. See handler.ts for the flow and
// DEPLOYMENT.md ("Business and user controls").
//
// Deployed with verify_jwt = false (supabase/config.toml) so the browser's CORS
// preflight reaches this code; the caller's JWT is verified here and again by Postgres.
//
// Secret: PLATFORM_ALLOWED_ORIGINS, shared with platform-invite-gym. SUPABASE_URL,
// SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.

import { createClient } from "npm:@supabase/supabase-js@2";
import { reportSoon, supabaseErrorSink } from "../_shared/report-error.ts";
import { removeTenantFiles, type StorageApi } from "../_shared/tenant-storage.ts";
import { handleDeleteBusiness, type DeleteBusinessDeps } from "./handler.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const FUNCTION_NAME = "platform-delete-business";

const allowedOrigins = (Deno.env.get("PLATFORM_ALLOWED_ORIGINS") ?? "")
  .split(",")
  .map((o) => o.trim().replace(/\/+$/, ""))
  .filter(Boolean);
if (allowedOrigins.length === 0) {
  console.warn(`${FUNCTION_NAME}: PLATFORM_ALLOWED_ORIGINS is empty, so browsers will be refused by CORS`);
}

const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const errorSink = supabaseErrorSink(adminClient);

// A client that acts as the caller (their JWT), so Postgres sees their identity.
const callerClient = (token: string) =>
  createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

const deps: DeleteBusinessDeps = {
  allowedOrigins,

  async verify(token) {
    const client = callerClient(token);
    const [status, user] = await Promise.all([client.rpc("platform_admin_status"), client.auth.getUser(token)]);
    return {
      status: typeof status.data === "string" ? status.data : "not_admin",
      userId: user.data.user?.id ?? null,
    };
  },

  async rateLimit(key) {
    const { data, error } = await adminClient.rpc("check_rate_limit", { p_key: key, p_max_count: 20, p_window_seconds: 3600 });
    if (error) throw error;
    return data !== false;
  },

  async deleteBusiness(token, input) {
    const { data, error } = await callerClient(token).rpc("platform_delete_gym", {
      p_tenant_id: input.tenantId,
      p_confirm_name: input.confirmName,
      p_reason: input.reason,
      p_delete_users: input.deleteUsers,
    });
    if (error) return { ok: false, code: error.code ?? null, message: error.message };
    const deleted = (data as { deleted_users?: unknown } | null)?.deleted_users;
    return { ok: true, deletedUsers: typeof deleted === "number" ? deleted : 0 };
  },

  async removeFiles(tenantId) {
    const result = await removeTenantFiles(adminClient.storage as unknown as StorageApi, tenantId);
    if (result.failures.length === 0) return true;
    console.error(`${FUNCTION_NAME}: some uploaded files could not be removed`, tenantId, result.failures);
    reportSoon(errorSink, FUNCTION_NAME, `uploaded files could not be removed from ${result.failures.map((f) => f.bucket).join(", ")}`);
    return false;
  },

  log: (message, detail) => {
    console.error(`${FUNCTION_NAME}: ${message}`, detail ?? "");
    reportSoon(errorSink, FUNCTION_NAME, message, detail);
  },
};

Deno.serve(async (req) => {
  const result = await handleDeleteBusiness(
    {
      method: req.method,
      origin: req.headers.get("Origin")?.replace(/\/+$/, "") ?? null,
      authorization: req.headers.get("Authorization"),
      bodyText: req.method === "POST" ? await req.text() : "",
    },
    deps,
  );
  return new Response(result.body, { status: result.status, headers: result.headers });
});
