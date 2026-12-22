// Request handling for member-automations, kept free of Deno and Supabase imports so
// every branch can be unit-tested (see handler.test.ts).
//
// The database decides who is written to, and what (automation_build() in
// supabase/migrations/20270115090000_automations_and_follow_ups.sql); this only sends.
// Each run: say whether email can be sent, take the messages that are waiting, send them
// one by one, and report each. A message's id is its idempotency key at Resend, so one
// that is tried again within a day (after a timeout, or a run that died) arrives once.

import { reply, type HttpResponse } from "../_shared/http.ts";
import { escapeHtml, sameSecret } from "../platform-alerts/handler.ts";

export interface AutomationsRequest {
  method: string;
  /** The x-cron-secret header. */
  cronSecret: string | null;
}

/** One message, as member_automations_claim() returns it. */
export interface QueuedMessage {
  id: string;
  to: string;
  language: "en" | "ar";
  title: string;
  body: string;
  business: string;
  reply_to: string | null;
}

export interface Email {
  from: string;
  to: string[];
  subject: string;
  html: string;
  text: string;
  reply_to?: string;
  headers: Record<string, string>;
}

/** What Resend said. status is null when there was no answer. */
export interface SendResult {
  status: number | null;
  /** Resend's error name, e.g. "validation_error". */
  name?: string;
  message?: string;
}

export type Outcome = "sent" | "retry" | "refused" | "later";

export type AutomationDeps = {
  /** PLATFORM_ALERTS_CRON_SECRET; null when it is not set. */
  secret: string | null;
  /** Whether RESEND_API_KEY is set. */
  emailReady: boolean;
  /** The address the emails come from, e.g. "reminders@mtdrb.net". */
  fromAddress: string;
  /** The website, e.g. https://mtdrb.net (no trailing slash). */
  appUrl: string;
  claim(emailReady: boolean, limit: number): Promise<QueuedMessage[]>;
  report(id: string, outcome: Outcome, error: string | null): Promise<void>;
  /** Never throws. */
  send(email: Email, idempotencyKey: string): Promise<SendResult>;
  wait(ms: number): Promise<void>;
  now(): number;
  log(message: string, detail?: unknown): void;
};

const BATCH = 25;
/** Stop taking more after this long: the platform ends a function at 150 seconds. */
const BUDGET_MS = 90_000;
/** Resend allows two requests a second. */
const GAP_MS = 600;

/** One line, no control characters: subjects and names come from what people typed. */
// deno-lint-ignore no-control-regex -- control characters are what it removes
// eslint-disable-next-line no-control-regex
const oneLine = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();

/** The quoted name in a From header. */
export const senderName = (business: string) =>
  `"${oneLine(business).replace(/["\\<>]/g, "").slice(0, 60).trim() || "MTDRB"} via MTDRB"`;

const FOOTER = {
  en: {
    why: (gym: string) => `You are receiving this because you are registered with ${gym}.`,
    stop: "Stop these reminders",
  },
  ar: {
    why: (gym: string) => `وصلتك هذه الرسالة لأنك مسجّل لدى ${gym}.`,
    stop: "إيقاف هذه التذكيرات",
  },
};

export function buildEmail(message: QueuedMessage, fromAddress: string, appUrl: string): Email {
  const language = message.language === "ar" ? "ar" : "en";
  const footer = FOOTER[language];
  const link = `${appUrl}/reminders?m=${encodeURIComponent(message.id)}&lang=${language}`;
  const business = oneLine(message.business);
  const paragraphs = escapeHtml(message.body).replace(/\r?\n/g, "<br>");
  const direction = language === "ar" ? "rtl" : "ltr";
  const html = `<!doctype html><html lang="${language}" dir="${direction}"><head><meta charset="utf-8"><title>${escapeHtml(message.title)}</title></head>
<body style="margin:0;background:#f3f4f6;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif" dir="${direction}">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:24px;color:#111827">
<p style="margin:0 0 16px;font-size:14px;font-weight:600;color:#4b5563">${escapeHtml(business)}</p>
<h1 style="margin:0 0 12px;font-size:20px">${escapeHtml(message.title)}</h1>
<p style="margin:0;font-size:16px;line-height:1.6">${paragraphs}</p>
</div>
<p style="max-width:520px;margin:16px auto 0;font-size:12px;line-height:1.6;color:#4b5563">${escapeHtml(footer.why(business))}
<a href="${escapeHtml(link)}" style="color:#1d4ed8">${footer.stop}</a></p>
</body></html>`;
  return {
    from: `${senderName(business)} <${fromAddress}>`,
    to: [message.to],
    subject: oneLine(`${message.title} - ${business}`).slice(0, 150),
    html,
    text: `${message.body}\n\n--\n${footer.why(business)}\n${footer.stop}: ${link}`,
    ...(message.reply_to && /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(message.reply_to.trim())
      ? { reply_to: message.reply_to.trim() }
      : {}),
    headers: { "List-Unsubscribe": `<${link}>` },
  };
}

/** What an answer from Resend means for the message, and whether to go on sending. */
export function readResult(result: SendResult): { outcome: Outcome; stop: boolean } {
  const { status, name } = result;
  if (status !== null && status >= 200 && status < 300) return { outcome: "sent", stop: false };
  // The same message was already taken with, say, another reply address: it was sent.
  if (status === 409 && name === "invalid_idempotent_request") return { outcome: "sent", stop: false };
  // Too fast or over the quota, or our key or sender domain is not accepted. None of that
  // is about this message, and the next one would get the same answer.
  if (status === 429 || status === 401 || status === 403) return { outcome: "later", stop: true };
  if (status === null || status >= 500 || status === 408 || status === 409) return { outcome: "retry", stop: false };
  return { outcome: "refused", stop: false };
}

export async function handleAutomations(req: AutomationsRequest, deps: AutomationDeps): Promise<HttpResponse> {
  if (req.method !== "POST") return reply(405, {}, { error: "Use POST." });
  if (!deps.secret) return reply(503, {}, { error: "Not set up." });
  const given = req.cronSecret?.trim();
  if (!given || !sameSecret(given, deps.secret)) return reply(401, {}, { error: "Unauthorized." });

  const started = deps.now();
  const counts = { sent: 0, retry: 0, refused: 0, later: 0 };
  let messages: QueuedMessage[];
  try {
    messages = await deps.claim(deps.emailReady, BATCH);
  } catch (error) {
    deps.log("The waiting messages could not be read.", error);
    return reply(500, {}, { ok: false });
  }

  let ok = true;
  let stopped = false;
  for (const [index, message] of messages.entries()) {
    let outcome: Outcome = "later";
    let error: string | null = null;
    if (!stopped && deps.now() - started < BUDGET_MS) {
      if (index > 0) await deps.wait(GAP_MS);
      const result = await deps.send(buildEmail(message, deps.fromAddress, deps.appUrl), message.id);
      const read = readResult(result);
      outcome = read.outcome;
      stopped = read.stop;
      if (outcome !== "sent") {
        error = result.status === null ? result.message || "No answer" : `Resend answered ${result.status}${result.message ? `: ${result.message}` : ""}`;
        // A wrong address is the business's to see (on the follow-up), not ours.
        if (stopped) deps.log("Resend is not taking emails.", error);
      }
    }
    counts[outcome] += 1;
    try {
      await deps.report(message.id, outcome, error);
    } catch (reportError) {
      // It stays "sending": the next run tries it again under the same key.
      ok = false;
      deps.log("A message's result could not be saved.", reportError);
    }
  }
  return reply(ok ? 200 : 500, {}, { ok, email_ready: deps.emailReady, ...counts });
}
