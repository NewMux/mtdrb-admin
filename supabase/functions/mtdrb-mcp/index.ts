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
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by
// Supabase automatically.
//
// A failed account check and a request that crashes are recorded in
// platform_function_errors for the owner console (_shared/report-error.ts): the
// message only, never the request or the token. The service-role client is used
// for that insert and the per-person rate limit (check_rate_limit and its
// window's start) and nothing else; every tool still runs as the token's owner.
// A tool's own refusals (bad input, no tracking) are answers, not faults, and
// are not recorded.

import { createClient } from "npm:@supabase/supabase-js@2";
import { reportSoon, supabaseErrorSink, type ErrorSink } from "../_shared/report-error.ts";
import { createMcpHandler, createRateLimiter, gulfToday } from "./handler.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const FUNCTION_NAME = "mtdrb-mcp";

const service = SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  : null;
const errorSink: ErrorSink | null = service ? supabaseErrorSink(service) : null;

const rateLimit = createRateLimiter({
  check: async (key, max, seconds) => {
    if (!service) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set");
    const { data, error } = await service.rpc("check_rate_limit", {
      p_key: key,
      p_max_count: max,
      p_window_seconds: seconds,
    });
    if (error) throw error;
    return data !== false;
  },
  windowStart: async (key) => {
    const { data } = await service!
      .from("rate_limits")
      .select("window_start")
      .eq("key", key)
      .maybeSingle();
    return (data as { window_start?: string } | null)?.window_start ?? null;
  },
  onError: (error) =>
    reportSoon(errorSink, FUNCTION_NAME, "could not check the rate limit", error),
});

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
    return {
      userId: data.user.id,
      firstName:
        typeof first === "string" && first.trim() ? first.trim() : null,
    };
  },
  rateLimit,
  account: async (token) => {
    // Staff and platform owners are refused (handler.ts, STAFF_REFUSAL).
    const me = asUser(token);
    const [access, platform, tracking, switches] = await Promise.all([
      me.rpc("my_staff_access"),
      me.rpc("platform_admin_status"),
      me.rpc("portal_tracking_status", { p_today: gulfToday() }),
      me.rpc("app_switches"),
    ]);
    if (access.error || platform.error || tracking.error || switches.error) {
      reportSoon(
        errorSink,
        FUNCTION_NAME,
        "could not check the account",
        access.error ?? platform.error ?? tracking.error ?? switches.error,
      );
      throw new Error("Could not check the account");
    }
    return {
      staff:
        access.data !== null ||
        (platform.data !== null && platform.data !== "not_admin"),
      // Customers need personal tracking (handler.ts, LOCKED_REFUSAL).
      locked: (tracking.data as { unlocked?: boolean } | null)?.unlocked !== true,
      // The owner's switch for every AI app (handler.ts, PAUSED_REFUSAL).
      paused: (switches.data as { ai_connector?: boolean } | null)?.ai_connector === false,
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

Deno.serve(async (req) => {
  try {
    return await handler(req);
  } catch (err) {
    // Recorded, then left to the runtime's own 500 as before.
    reportSoon(errorSink, FUNCTION_NAME, "request failed", err);
    throw err;
  }
});
