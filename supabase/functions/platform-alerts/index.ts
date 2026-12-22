// The owner console's alert job: site and setup checks, the daily snapshot, and the
// urgent and morning emails to the platform owners. See handler.ts for each run,
// and docs/superpowers/specs/2026-12-19-owner-console-needs-you-design.md.
//
// pg_cron calls it every 15 minutes through pg_net (the platform-alerts job in the
// owner console migration), with an x-cron-secret header read from Vault
// (platform_alerts_cron_secret). Deployed with verify_jwt = false
// (supabase/config.toml): pg_cron sends no user session.
//
// Secrets (supabase secrets set ...):
//   PLATFORM_ALERTS_CRON_SECRET  the same value as the Vault secret; without it every call is refused (503)
//   RESEND_API_KEY               Resend API key; without it nothing is emailed (Needs you shows it)
// Optional:
//   ALERTS_FROM                  the sender (default "MTDRB Alerts <alerts@mtdrb.net>", a domain verified in Resend)
//   PLATFORM_APP_URL             the website's base URL for links (default https://mtdrb.net)
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
// The setup check reads only whether REVENUECAT_SECRET_API_KEY and REVENUECAT_WEBHOOK_AUTH
// are set (Edge Function secrets are shared by every function), never their values.

import { createClient } from "npm:@supabase/supabase-js@2";
import { errorMessage, reportSoon, supabaseErrorSink } from "../_shared/report-error.ts";
import { cleanStorage } from "../_shared/storage-cleanup.ts";
import { handleAlerts, KEEP_DAYS, nextFailures, REQUIRED_SECRETS, type AlertDeps, type TodayItems } from "./handler.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const CRON_SECRET = Deno.env.get("PLATFORM_ALERTS_CRON_SECRET")?.trim() || null;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY")?.trim() || null;
const FROM = Deno.env.get("ALERTS_FROM")?.trim() || "MTDRB Alerts <alerts@mtdrb.net>";
const APP_URL = (Deno.env.get("PLATFORM_APP_URL") ?? "").trim().replace(/\/+$/, "") || "https://mtdrb.net";
const FUNCTION_NAME = "platform-alerts";

if (!CRON_SECRET) console.warn("platform-alerts: PLATFORM_ALERTS_CRON_SECRET is not set; every call will be refused.");
if (!RESEND_API_KEY) console.warn("platform-alerts: RESEND_API_KEY is not set; checks run but nothing is emailed.");

const service = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const errorSink = supabaseErrorSink(service);

const isSet = (name: string) => Boolean(Deno.env.get(name)?.trim());
const daysBefore = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

const deps: AlertDeps = {
  secret: CRON_SECRET,
  resendKey: RESEND_API_KEY,
  from: FROM,
  consoleUrl: `${APP_URL}/superadmin`,
  requiredSecrets: Object.fromEntries(REQUIRED_SECRETS.map((name) => [name, isSet(name)])),

  async fetchSite(url) {
    const started = Date.now();
    try {
      const response = await fetch(url, {
        method: "GET",
        redirect: "follow",
        headers: { "User-Agent": "MTDRB uptime check" },
        signal: AbortSignal.timeout(10_000),
      });
      await response.body?.cancel().catch(() => undefined);
      return { ok: response.status < 400, status: response.status, ms: Date.now() - started };
    } catch (err) {
      const timedOut = err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError");
      return {
        ok: false,
        status: null,
        ms: Date.now() - started,
        error: timedOut ? "No answer within 10 seconds" : errorMessage(err) || "Request failed",
      };
    }
  },

  db: {
    async saveCheck(name, ok, detail) {
      const { data, error } = await service
        .from("platform_health_checks")
        .select("consecutive_failures")
        .eq("check_name", name)
        .maybeSingle();
      if (error) throw error;
      const previous = (data as { consecutive_failures?: number } | null)?.consecutive_failures ?? 0;
      const { error: saveError } = await service.from("platform_health_checks").upsert(
        {
          check_name: name,
          ok,
          detail,
          consecutive_failures: nextFailures(previous, ok),
          checked_at: new Date().toISOString(),
        },
        { onConflict: "check_name" },
      );
      if (saveError) throw saveError;
    },

    async addSiteCheck(ok) {
      const { error } = await service.from("platform_site_checks").insert({ checked_at: new Date().toISOString(), ok });
      if (error) throw error;
    },

    async snapshot() {
      const { error } = await service.rpc("platform_take_daily_snapshot");
      if (error) throw error;
    },

    async todayItems() {
      const { data, error } = await service.rpc("platform_today_items");
      if (error) throw error;
      return data as TodayItems;
    },

    async ownerEmails() {
      const { data, error } = await service.rpc("platform_owner_emails");
      if (error) throw error;
      return Array.isArray(data) ? data.filter((v): v is string => typeof v === "string") : [];
    },

    async sentSince(kind, key, since) {
      let query = service
        .from("platform_alert_log")
        .select("id")
        .eq("kind", kind)
        .eq("ok", true)
        .gte("sent_at", since.toISOString());
      query = key === null ? query.is("item_key", null) : query.eq("item_key", key);
      const { data, error } = await query.limit(1);
      if (error) throw error;
      return (data ?? []).length > 0;
    },

    async logAlert(row) {
      const { error } = await service.from("platform_alert_log").insert({
        kind: row.kind,
        item_key: row.item_key,
        subject: row.subject,
        ok: row.ok,
        error: row.error ? row.error.slice(0, 500) : null,
        sent_at: new Date().toISOString(),
      });
      if (error) throw error;
    },

    async purge(now) {
      const results = await Promise.all([
        service.from("platform_function_errors").delete().lt("created_at", daysBefore(now, KEEP_DAYS.functionErrors)),
        service.from("platform_alert_log").delete().lt("sent_at", daysBefore(now, KEEP_DAYS.alertLog)),
        service.from("platform_site_checks").delete().lt("checked_at", daysBefore(now, KEEP_DAYS.siteChecks)),
      ]);
      const failed = results.find((r) => r.error);
      if (failed?.error) throw failed.error;
    },

    cleanStorage: () =>
      cleanStorage({
        async list(limit) {
          const { data, error } = await service.from("storage_cleanup").select("bucket, path").order("queued_at").limit(limit);
          if (error) throw error;
          return data ?? [];
        },
        async remove(bucket, paths) {
          const { error } = await service.storage.from(bucket).remove(paths);
          if (error) throw error;
        },
        async done(bucket, paths) {
          const { error } = await service.from("storage_cleanup").delete().eq("bucket", bucket).in("path", paths);
          if (error) throw error;
        },
      }),
  },

  async sendEmail(to, subject, html) {
    if (!RESEND_API_KEY) throw new Error("RESEND_API_KEY is not set.");
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM, to, subject, html }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      // Resend's error body is { statusCode, name, message }: no secrets, no recipients.
      const body = (await response.json().catch(() => null)) as { message?: unknown } | null;
      const reason = typeof body?.message === "string" ? `: ${body.message.slice(0, 200)}` : "";
      throw new Error(`Resend answered ${response.status}${reason}`);
    }
    await response.body?.cancel().catch(() => undefined);
  },

  now: () => new Date(),

  log(message, detail) {
    console.error(`platform-alerts: ${message}`, errorMessage(detail));
    reportSoon(errorSink, FUNCTION_NAME, message, detail);
  },
};

Deno.serve(async (req) => {
  const result = await handleAlerts({ method: req.method, cronSecret: req.headers.get("x-cron-secret") }, deps);
  return new Response(result.body, { status: result.status, headers: result.headers });
});
