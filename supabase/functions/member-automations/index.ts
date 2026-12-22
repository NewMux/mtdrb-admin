// Sends the emails of a business's automations (membership about to end, unpaid invoice,
// birthday, ...). See handler.ts, and DEPLOYMENT.md "Automations and follow-ups".
//
// The database calls it every 15 minutes (member_automations_run(), by pg_cron through
// pg_net), next to platform-alerts and with the same x-cron-secret. Deployed with
// verify_jwt = false (supabase/config.toml): pg_cron sends no user session.
//
// Secrets (supabase secrets set ...), both shared with platform-alerts:
//   PLATFORM_ALERTS_CRON_SECRET  the same value as the Vault secret; without it every call is refused (503)
//   RESEND_API_KEY               Resend API key; without it nothing is emailed, and messages go to
//                                the app's inbox and the staff's Follow-ups list instead
// Optional:
//   MEMBER_EMAILS_FROM           the address they come from (default reminders@mtdrb.net, on a domain verified in Resend)
//   PLATFORM_APP_URL             the website's base URL, for the "stop these reminders" link (default https://mtdrb.net)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.

import { createClient } from "npm:@supabase/supabase-js@2";
import { errorMessage, reportSoon, supabaseErrorSink } from "../_shared/report-error.ts";
import { handleAutomations, type AutomationDeps, type QueuedMessage } from "./handler.ts";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")?.trim() || null;
const FUNCTION_NAME = "member-automations";

const service = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const errorSink = supabaseErrorSink(service);

const deps: AutomationDeps = {
  secret: Deno.env.get("PLATFORM_ALERTS_CRON_SECRET")?.trim() || null,
  emailReady: RESEND_API_KEY !== null,
  fromAddress: Deno.env.get("MEMBER_EMAILS_FROM")?.trim() || "reminders@mtdrb.net",
  appUrl: (Deno.env.get("PLATFORM_APP_URL") ?? "").trim().replace(/\/+$/, "") || "https://mtdrb.net",

  async claim(emailReady, limit) {
    const { data, error } = await service.rpc("member_automations_claim", { p_email_ready: emailReady, p_limit: limit });
    if (error) throw error;
    return Array.isArray(data) ? (data as QueuedMessage[]) : [];
  },

  async report(id, outcome, message) {
    const { error } = await service.rpc("member_automations_report", { p_id: id, p_outcome: outcome, p_error: message });
    if (error) throw error;
  },

  async send(email, idempotencyKey) {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${RESEND_API_KEY}`,
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify(email),
        signal: AbortSignal.timeout(15_000),
      });
      if (response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return { status: response.status };
      }
      // Resend's error body is { statusCode, name, message }.
      const body = (await response.json().catch(() => null)) as { name?: unknown; message?: unknown } | null;
      return {
        status: response.status,
        name: typeof body?.name === "string" ? body.name : undefined,
        message: typeof body?.message === "string" ? body.message.slice(0, 200) : undefined,
      };
    } catch (err) {
      return { status: null, message: errorMessage(err) || "Request failed" };
    }
  },

  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),

  log(message, detail) {
    console.error(`${FUNCTION_NAME}: ${message}`, errorMessage(detail));
    reportSoon(errorSink, FUNCTION_NAME, message, detail);
  },
};

Deno.serve(async (req) => {
  const result = await handleAutomations({ method: req.method, cronSecret: req.headers.get("x-cron-secret") }, deps);
  return new Response(result.body, { status: result.status, headers: result.headers });
});
