// Sends phone notifications. See handler.ts, and DEPLOYMENT.md "Phone notifications".
//
// The database calls it when something is waiting (push_run(), every minute by pg_cron
// through pg_net), next to platform-alerts and with the same x-cron-secret. Deployed with
// verify_jwt = false (supabase/config.toml): pg_cron sends no user session.
//
// Secrets (supabase secrets set ...):
//   PLATFORM_ALERTS_CRON_SECRET  shared with platform-alerts, the same value as the Vault
//                                secret; without it every call is refused (503)
// Optional:
//   EXPO_ACCESS_TOKEN            only when "Enhanced Security for Push Notifications" is
//                                switched on for the project at expo.dev
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.

import { createClient } from "npm:@supabase/supabase-js@2";
import { errorMessage, reportSoon, supabaseErrorSink } from "../_shared/report-error.ts";
import { handlePush, type ExpoAnswer, type PushDeps, type PushItem } from "./handler.ts";

const EXPO = "https://exp.host/--/api/v2/push";
const EXPO_ACCESS_TOKEN = Deno.env.get("EXPO_ACCESS_TOKEN")?.trim() || null;
const FUNCTION_NAME = "push-send";

const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const errorSink = supabaseErrorSink(service);

async function askExpo(path: "send" | "getReceipts", body: unknown): Promise<ExpoAnswer> {
  try {
    const response = await fetch(`${EXPO}/${path}`, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        ...(EXPO_ACCESS_TOKEN ? { Authorization: `Bearer ${EXPO_ACCESS_TOKEN}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    // { data } when it worked, { errors: [{ code, message }] } when the request was refused.
    const answer = (await response.json().catch(() => null)) as { data?: unknown; errors?: { code?: unknown; message?: unknown }[] } | null;
    const refused = answer?.errors?.[0];
    return {
      // Expo can refuse a whole request with 200 and "errors".
      status: response.ok && refused ? 400 : response.status,
      data: answer?.data,
      ...(refused ? { message: `${String(refused.code ?? "")} ${String(refused.message ?? "")}`.trim().slice(0, 200) } : {}),
    };
  } catch (error) {
    return { status: null, timedOut: error instanceof DOMException && error.name === "TimeoutError", message: errorMessage(error) || "Request failed" };
  }
}

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await service.rpc(name, args);
  if (error) throw error;
  return data;
}

const deps: PushDeps = {
  secret: Deno.env.get("PLATFORM_ALERTS_CRON_SECRET")?.trim() || null,
  async claim(limit) {
    const data = await call("push_claim", { p_limit: limit });
    return Array.isArray(data) ? (data as PushItem[]) : [];
  },
  async report(results) {
    await call("push_report", { p_results: results });
  },
  async receiptsDue(limit) {
    const data = await call("push_receipts_due", { p_limit: limit });
    return Array.isArray(data) ? (data as string[]) : [];
  },
  async receiptsReport(results) {
    await call("push_receipts_report", { p_results: results });
  },
  async problem(text) {
    await call("push_problem", { p_problem: text });
  },
  send: (messages) => askExpo("send", messages),
  receipts: (ids) => askExpo("getReceipts", { ids }),
  now: () => Date.now(),
  log(message, detail) {
    console.error(`${FUNCTION_NAME}: ${message}`, errorMessage(detail));
    reportSoon(errorSink, FUNCTION_NAME, message, detail);
  },
};

Deno.serve(async (req) => {
  const result = await handlePush({ method: req.method, cronSecret: req.headers.get("x-cron-secret") }, deps);
  return new Response(result.body, { status: result.status, headers: result.headers });
});
