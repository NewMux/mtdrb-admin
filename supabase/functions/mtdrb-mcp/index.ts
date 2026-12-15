// MTDRB Go's connector for ChatGPT, Claude and other MCP clients (see handler.ts).
//
// Connector URL to give people: https://<project-ref>.supabase.co/functions/v1/mtdrb-mcp
//
// Deployed with verify_jwt = false (supabase/config.toml): an AI app's first call
// has no token and must get this function's own 401, which tells it where to sign
// in; a platform-level 401 would not. Tokens are checked here with auth.getUser,
// which asks Supabase Auth (signature, expiry, and that the user still exists).
//
// Needs the Supabase Auth OAuth 2.1 server switched on, with its authorization
// path set to /oauth/consent on mtdrb.net (DEPLOYMENT.md, "AI connector").
// SUPABASE_URL and SUPABASE_ANON_KEY are provided by Supabase automatically.

import { createClient } from "npm:@supabase/supabase-js@2";
import { createMcpHandler, gulfToday } from "./handler.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

// A client that acts as the token's owner, so Postgres applies their identity.
const asUser = (token: string) =>
  createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

const anon = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const handler = createMcpHandler({
  resource: `${SUPABASE_URL}/functions/v1/mtdrb-mcp`,
  authorizationServer: `${SUPABASE_URL}/auth/v1`,
  verify: async (token) => {
    const { data, error } = await anon.auth.getUser(token);
    if (error || !data.user) return null;
    const first = data.user.user_metadata?.first_name;
    // Staff and platform owners are refused (handler.ts, STAFF_REFUSAL).
    const me = asUser(token);
    const [access, platform, tracking] = await Promise.all([
      me.rpc("my_staff_access"),
      me.rpc("platform_admin_status"),
      me.rpc("portal_tracking_status", { p_today: gulfToday() }),
    ]);
    if (access.error || platform.error || tracking.error)
      throw new Error("Could not check the account");
    const staff =
      access.data !== null ||
      (platform.data !== null && platform.data !== "not_admin");
    return {
      userId: data.user.id,
      firstName:
        typeof first === "string" && first.trim() ? first.trim() : null,
      staff,
      // Customers need the tracker unlock (handler.ts, LOCKED_REFUSAL).
      locked: (tracking.data as { unlocked?: boolean } | null)?.unlocked !== true,
    };
  },
  rpc: async (token, fn, args) => {
    const { data, error } = await asUser(token).rpc(fn, args);
    return {
      data,
      error: error ? { message: error.message, code: error.code } : null,
    };
  },
  today: () => gulfToday(),
});

Deno.serve(handler);
