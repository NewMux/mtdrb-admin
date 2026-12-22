// Request handling for platform-alerts, kept free of Deno and Supabase imports so
// every branch can be unit-tested (see handler.test.ts). index.ts wires the real
// clients into `AlertDeps`.
//
// pg_cron calls this every 15 minutes (POST, x-cron-secret from Vault). Each run,
// in this order (docs/superpowers/specs/2026-12-19-owner-console-needs-you-design.md):
//   1. Site check: GET https://mtdrb.net and https://www.mtdrb.net; OK when every
//      final status is below 400. Saved to platform_health_checks ('site', with
//      consecutive_failures) and appended to platform_site_checks.
//   2. Setup check: which required secrets are set (names only, never values).
//   3. platform_take_daily_snapshot().
//   4. platform_today_items() and platform_owner_emails().
//   5. Urgent email: the urgent items not successfully emailed in the last 24 hours,
//      in one email, then one platform_alert_log row per item.
//   6. Morning email: on the first run at or after 04:00 UTC (07:00 in Bahrain),
//      every open item (or "Nothing needs you"), then its log row.
//   7. Deletes old error, alert-log and site-check rows, and the files whose rows
//      are gone (_shared/storage-cleanup.ts).
//   8. Answers with counts only.
// A step that fails is logged and the run goes on; the answer is then a 500 that
// names the failed steps. Without RESEND_API_KEY nothing is sent or logged as
// sent (Needs you shows setup:RESEND_API_KEY instead). Only rows with ok = true
// count as sent, so a refused or timed-out email is tried again on the next run.

import { reply, type HttpResponse } from "../_shared/http.ts";

export interface AlertRequest {
  method: string;
  /** The x-cron-secret header. */
  cronSecret: string | null;
}

/** One open item, as platform_today_items() returns it. */
export interface TodayItem {
  key: string;
  urgency: "urgent" | "today";
  kind: string;
  title: string;
  detail: string | null;
  since: string | null;
  tenant_id: string | null;
  user_id: string | null;
  email: string | null;
}

/** platform_today_items(): open items (hidden ones already left out) and the headline. */
export interface TodayItems {
  generated_at?: string;
  headline: { new_accounts_24h: number; paying: number; open_items: number };
  items: TodayItem[];
  hidden?: { key: string; title: string; hidden_until: string }[];
  job?: { last_check_at: string | null; last_morning_at: string | null };
}

export interface SiteResult {
  ok: boolean;
  status: number | null;
  ms: number;
  error?: string;
}

export type AlertDeps = {
  /** PLATFORM_ALERTS_CRON_SECRET; null when it is not set. */
  secret: string | null;
  /** RESEND_API_KEY; null when it is not set. */
  resendKey: string | null;
  /** The sender, e.g. "MTDRB Alerts <alerts@mtdrb.net>". */
  from: string;
  /** The owner console, e.g. https://mtdrb.net/superadmin (no trailing slash). */
  consoleUrl: string;
  /** Required secret name -> whether it is set. */
  requiredSecrets: Record<string, boolean>;
  fetchSite: (url: string) => Promise<SiteResult>;
  db: {
    /** Upserts platform_health_checks; also bumps or resets consecutive_failures (nextFailures). */
    saveCheck(name: "site" | "setup", ok: boolean, detail: unknown): Promise<void>;
    /** Appends to platform_site_checks. */
    addSiteCheck(ok: boolean): Promise<void>;
    /** platform_take_daily_snapshot(). */
    snapshot(): Promise<void>;
    /** platform_today_items(). */
    todayItems(): Promise<TodayItems>;
    /** platform_owner_emails(). */
    ownerEmails(): Promise<string[]>;
    /** Whether an ok = true platform_alert_log row of this kind and key was written at or after `since`. */
    sentSince(kind: "urgent" | "morning", key: string | null, since: Date): Promise<boolean>;
    logAlert(row: { kind: string; item_key: string | null; subject: string; ok: boolean; error: string | null }): Promise<void>;
    /** Deletes rows older than KEEP_DAYS. */
    purge(now: Date): Promise<void>;
    /** Removes files queued in storage_cleanup. */
    cleanStorage(): Promise<unknown>;
  };
  /** Resend: POST https://api.resend.com/emails. Throws when it is refused or times out. */
  sendEmail(to: string[], subject: string, html: string): Promise<void>;
  now(): Date;
  log(message: string, detail?: unknown): void;
};

export const SITE_URLS = ["https://mtdrb.net", "https://www.mtdrb.net"];
export const REQUIRED_SECRETS = ["RESEND_API_KEY", "REVENUECAT_SECRET_API_KEY", "REVENUECAT_WEBHOOK_AUTH"] as const;
/** How long each log is kept (the alert job deletes older rows). */
export const KEEP_DAYS = { functionErrors: 30, alertLog: 90, siteChecks: 35 } as const;

const HOUR = 3_600_000;
/**
 * An urgent item still open is emailed again a day later. Five minutes short of 24
 * hours, so the same quarter-hour run sends it again the next day despite cron jitter
 * (otherwise it would slip a run later every day).
 */
const URGENT_RESEND_AFTER = 24 * HOUR - 5 * 60_000;
/** 04:00 UTC is 07:00 in Bahrain. */
const MORNING_HOUR_UTC = 4;
const MAX_SUBJECT = 150;
const MAX_ERROR = 500;

/** Compares two secrets without stopping at the first different character (as apple-subscription-sync). */
export function sameSecret(a: string, b: string): boolean {
  const length = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < length; i += 1) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** consecutive_failures after a check: Needs you shows site:down from 2. */
export function nextFailures(previous: number | null | undefined, ok: boolean): number {
  return ok ? 0 : Math.max(0, Number(previous) || 0) + 1;
}

export function escapeHtml(value: unknown): string {
  const map: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(value ?? "").replace(/[&<>"']/g, (c) => map[c]);
}

const messageOf = (error: unknown): string => {
  const raw =
    error instanceof Error
      ? error.message || error.name
      : typeof error === "string"
        ? error
        : typeof (error as { message?: unknown } | null)?.message === "string"
          ? (error as { message: string }).message
          : "";
  return raw.trim().slice(0, MAX_ERROR);
};

/** One line, no control characters (titles can carry a community's name). */
function cleanSubject(value: string): string {
  // eslint-disable-next-line no-control-regex
  // deno-lint-ignore no-control-regex -- control characters are what it removes
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_SUBJECT);
}

const str = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/** Tolerates a partial or odd answer from the database: drops anything that isn't an item. */
function readItems(raw: TodayItems | null | undefined): TodayItem[] {
  const list = Array.isArray(raw?.items) ? raw!.items : [];
  return list.flatMap((value) => {
    const o = (value ?? {}) as unknown as Record<string, unknown>;
    const key = str(o.key);
    const title = str(o.title);
    if (!key || !title || (o.urgency !== "urgent" && o.urgency !== "today")) return [];
    return [
      {
        key,
        urgency: o.urgency,
        kind: str(o.kind) ?? key.split(":")[0],
        title,
        detail: str(o.detail),
        since: str(o.since),
        tenant_id: str(o.tenant_id),
        user_id: str(o.user_id),
        email: str(o.email),
      },
    ];
  });
}

function readEmails(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : [];
  const emails = list.map((v) => (typeof v === "string" ? v.trim().toLowerCase() : "")).filter((v) => /^[^\s@<>]+@[^\s@<>]+$/.test(v));
  return [...new Set(emails)];
}

function age(since: string | null, now: Date): string | null {
  const at = since ? Date.parse(since) : NaN;
  if (!Number.isFinite(at)) return null;
  const minutes = Math.max(0, Math.floor((now.getTime() - at) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.floor(hours / 24)} days`;
}

function itemLink(item: TodayItem, consoleUrl: string): string {
  if (item.tenant_id) return `${consoleUrl}/tenants/${encodeURIComponent(item.tenant_id)}`;
  if (item.user_id) return `${consoleUrl}/customers/${encodeURIComponent(item.user_id)}`;
  return `${consoleUrl}/needs-you`;
}

const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f2937;";

function itemList(items: TodayItem[], consoleUrl: string, now: Date): string {
  const rows = items.map((item) => {
    const open = age(item.since, now);
    const facts = [item.detail, item.email, open ? `open ${open}` : null].filter((x): x is string => Boolean(x));
    return (
      `<li style="margin:0 0 10px">` +
      `<a href="${escapeHtml(itemLink(item, consoleUrl))}" style="color:#1d4ed8;font-weight:600">${escapeHtml(item.title)}</a>` +
      (facts.length ? `<br><span style="color:#4b5563;font-size:13px">${facts.map(escapeHtml).join(" · ")}</span>` : "") +
      `</li>`
    );
  });
  return `<ul style="padding-left:18px;margin:8px 0 16px">${rows.join("")}</ul>`;
}

function page(heading: string, body: string, consoleUrl: string, footer: string): string {
  return (
    `<!doctype html><html><body style="margin:0;padding:24px;${FONT}">` +
    `<h1 style="font-size:18px;margin:0 0 12px">${escapeHtml(heading)}</h1>` +
    body +
    `<p style="margin:16px 0"><a href="${escapeHtml(`${consoleUrl}/needs-you`)}" style="color:#1d4ed8">Open Needs you in the owner console</a></p>` +
    `<p style="color:#4b5563;font-size:12px;margin:16px 0 0">${escapeHtml(footer)}</p>` +
    `</body></html>`
  );
}

export function urgentEmail(items: TodayItem[], consoleUrl: string, now: Date): { subject: string; html: string } {
  const subject = cleanSubject(`MTDRB: ${items.length} urgent – ${items[0]?.title ?? ""}`);
  const html = page(
    items.length === 1 ? "1 thing needs you now" : `${items.length} things need you now`,
    itemList(items, consoleUrl, now),
    consoleUrl,
    "Each urgent item is emailed once a day while it stays open. Hide it for 7 days on Needs you to stop these emails.",
  );
  return { subject, html };
}

export function morningEmail(today: TodayItems, items: TodayItem[], consoleUrl: string, now: Date): { subject: string; html: string } {
  const urgent = items.filter((i) => i.urgency === "urgent");
  const later = items.filter((i) => i.urgency === "today");
  const subject =
    items.length === 0
      ? "MTDRB morning: nothing needs you"
      : cleanSubject(`MTDRB morning: ${items.length} open${urgent.length ? `, ${urgent.length} urgent` : ""}`);
  const count = (value: unknown) => (Number.isFinite(Number(value)) ? Math.round(Number(value)) : 0);
  const fact = (label: string, value: number) =>
    `<tr><td style="padding:4px 16px 4px 0;color:#4b5563">${escapeHtml(label)}</td><td style="padding:4px 0;font-weight:600">${escapeHtml(value)}</td></tr>`;
  const headline =
    `<table role="presentation" style="border-collapse:collapse;margin:0 0 16px;font-size:14px">` +
    fact("New accounts in the last 24 hours", count(today.headline?.new_accounts_24h)) +
    fact("Businesses paying now", count(today.headline?.paying)) +
    fact("Items open", items.length) +
    `</table>`;
  const section = (title: string, list: TodayItem[]) =>
    list.length ? `<h2 style="font-size:15px;margin:16px 0 4px">${escapeHtml(title)}</h2>${itemList(list, consoleUrl, now)}` : "";
  const body =
    headline +
    (items.length === 0
      ? `<p style="margin:0 0 16px">Nothing needs you.</p>`
      : section("Urgent", urgent) + section("Today", later));
  const date = now.toISOString().slice(0, 10);
  const html = page(
    `MTDRB this morning (${date})`,
    body,
    consoleUrl,
    "This email is sent every day at 07:00 Bahrain time, even when nothing is open. If it stops arriving, the alerts are not working.",
  );
  return { subject, html };
}

async function checkSite(deps: AlertDeps) {
  const addresses = await Promise.all(
    SITE_URLS.map(async (url) => {
      try {
        const r = await deps.fetchSite(url);
        const status = typeof r.status === "number" ? r.status : null;
        return {
          url,
          ok: r.ok === true && status !== null && status < 400,
          status,
          ms: Number.isFinite(r.ms) ? Math.round(r.ms) : 0,
          error: r.error ? r.error.slice(0, 200) : null,
        };
      } catch (err) {
        return { url, ok: false, status: null, ms: 0, error: messageOf(err).slice(0, 200) || "Request failed" };
      }
    }),
  );
  return { ok: addresses.every((a) => a.ok), detail: { addresses } };
}

/** Sends one email; never throws. */
async function send(deps: AlertDeps, to: string[], subject: string, html: string, what: string): Promise<{ ok: boolean; error: string | null }> {
  if (to.length === 0) {
    deps.log(`could not send the ${what}: no platform owner has an email address`);
    return { ok: false, error: "No platform owner has an email address." };
  }
  try {
    await deps.sendEmail(to, subject, html);
    return { ok: true, error: null };
  } catch (err) {
    deps.log(`could not send the ${what}`, err);
    return { ok: false, error: messageOf(err) || "The email could not be sent." };
  }
}

export async function handleAlerts(req: AlertRequest, deps: AlertDeps): Promise<HttpResponse> {
  if (req.method !== "POST") return reply(405, {}, { error: "Method not allowed." });
  // Not recorded as an error: anyone can call this URL, and Needs you already
  // shows setup:alert-job when no check has run for an hour.
  if (!deps.secret) return reply(503, {}, { error: "Not configured." });
  const given = req.cronSecret?.trim() ?? "";
  if (!given || !sameSecret(given, deps.secret)) return reply(401, {}, { error: "Unauthorized." });

  const now = deps.now();
  const failed: string[] = [];
  const step = async <T>(name: string, work: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await work();
    } catch (err) {
      failed.push(name);
      deps.log(`${name} failed`, err);
      return undefined;
    }
  };

  // 1. Site.
  const site = await checkSite(deps);
  await step("site check", () => deps.db.saveCheck("site", site.ok, site.detail));
  await step("site history", () => deps.db.addSiteCheck(site.ok));

  // 2. Setup (names only).
  const missing = Object.entries(deps.requiredSecrets)
    .filter(([, set]) => !set)
    .map(([name]) => name);
  await step("setup check", () => deps.db.saveCheck("setup", missing.length === 0, { missing }));

  // 3. Snapshot (also scheduled hourly on its own).
  await step("snapshot", () => deps.db.snapshot());

  // 4. What is open, and who to tell.
  const today = await step("read items", () => deps.db.todayItems());
  const items = today ? readItems(today) : null;
  const owners = items && deps.resendKey ? await step("read owners", async () => readEmails(await deps.db.ownerEmails())) : undefined;

  let urgentEmailed = 0;
  let morningEmailed = false;
  if (today && items && owners && deps.resendKey) {
    // 5. Urgent: the open urgent items not successfully emailed in the last 24 hours.
    await step("urgent email", async () => {
      const since = new Date(now.getTime() - URGENT_RESEND_AFTER);
      const due: TodayItem[] = [];
      for (const item of items.filter((i) => i.urgency === "urgent")) {
        if (!(await deps.db.sentSince("urgent", item.key, since))) due.push(item);
      }
      if (due.length === 0) return;
      const { subject, html } = urgentEmail(due, deps.consoleUrl, now);
      const sent = await send(deps, owners, subject, html, "urgent email");
      for (const item of due) {
        await deps.db.logAlert({ kind: "urgent", item_key: item.key, subject, ok: sent.ok, error: sent.error });
      }
      if (sent.ok) urgentEmailed = due.length;
      else failed.push("urgent email");
    });

    // 6. Morning: once a day, from 04:00 UTC.
    await step("morning email", async () => {
      const morning = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), MORNING_HOUR_UTC));
      if (now.getTime() < morning.getTime()) return;
      if (await deps.db.sentSince("morning", null, morning)) return;
      const { subject, html } = morningEmail(today, items, deps.consoleUrl, now);
      const sent = await send(deps, owners, subject, html, "morning email");
      await deps.db.logAlert({ kind: "morning", item_key: null, subject, ok: sent.ok, error: sent.error });
      if (sent.ok) morningEmailed = true;
      else failed.push("morning email");
    });
  }

  // 7. Old rows.
  await step("purge", () => deps.db.purge(now));
  await step("file clean-up", () => deps.db.cleanStorage());

  // 8. Counts only.
  return reply(failed.length ? 500 : 200, {}, {
    ok: failed.length === 0,
    site_ok: site.ok,
    setup_missing: missing.length,
    open_items: items ? items.length : null,
    urgent_emailed: urgentEmailed,
    morning_emailed: morningEmailed,
    failed,
  });
}
