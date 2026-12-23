// Request handling for push-send, kept free of Deno and Supabase imports so every branch
// can be unit-tested (see handler.test.ts).
//
// The database decides who is told what (supabase/migrations/20270120090000_phone_notifications.sql);
// this only delivers it, through Expo's push service (https://docs.expo.dev/push-notifications/sending-notifications/):
//   1. take the notifications that are waiting, hand them to Expo 100 at a time, report each;
//   2. ask Expo what became of earlier ones, and report the phones that no longer have the app.
// Nobody is told twice: what may have been delivered is never sent again.

import { reply, type HttpResponse } from "../_shared/http.ts";
import { sameSecret } from "../platform-alerts/handler.ts";

export interface PushRequest {
  method: string;
  /** The x-cron-secret header. */
  cronSecret: string | null;
}

/** One notification for one phone, as push_claim() returns it. */
export interface PushItem {
  notice: string;
  token: string;
  kind: string;
  about: Record<string, unknown>;
  member: string | null;
  title: string;
  body: string;
  /** How many notices this person has not read. */
  badge: number;
}

/** What Expo is sent. */
export interface ExpoMessage {
  to: string;
  title: string;
  body: string;
  sound: "default";
  badge: number;
  /** Seconds: a phone that is off longer than this doesn't get old news. */
  ttl: number;
  /** What the app reads when the notification is tapped. */
  data: { notice: string; kind: string; about: Record<string, unknown>; member: string | null };
}

export interface ExpoTicket {
  status?: string;
  id?: string;
  message?: string;
  details?: { error?: string };
}

/** What Expo answered. status is null when there was no answer. */
export interface ExpoAnswer {
  status: number | null;
  /** No answer in time: it may or may not have been taken. */
  timedOut?: boolean;
  message?: string;
  /** The "data" of a good answer. */
  data?: unknown;
}

export type Outcome = "sent" | "gone" | "failed" | "later";

export interface PushResult {
  notice: string;
  token: string;
  outcome: Outcome;
  ticket?: string;
  error?: string;
}

export type PushDeps = {
  /** PLATFORM_ALERTS_CRON_SECRET; null when it is not set. */
  secret: string | null;
  claim(limit: number): Promise<PushItem[]>;
  report(results: PushResult[]): Promise<void>;
  receiptsDue(limit: number): Promise<string[]>;
  receiptsReport(results: { ticket: string; gone: boolean }[]): Promise<void>;
  /** What keeps everybody's from going out, or null when that is over. */
  problem(text: string | null): Promise<void>;
  /** Both never throw. */
  send(messages: ExpoMessage[]): Promise<ExpoAnswer>;
  receipts(tickets: string[]): Promise<ExpoAnswer>;
  now(): number;
  log(message: string, detail?: unknown): void;
};

/** Expo takes 100 notifications in one request, and 300 tickets. */
const PER_REQUEST = 100;
const PER_RECEIPTS = 300;
/** Stop taking more after this long: the next run is a minute away. */
const BUDGET_MS = 50_000;
const DAY_SECONDS = 86_400;

export const toMessage = (item: PushItem): ExpoMessage => ({
  to: item.token,
  title: item.title,
  body: item.body,
  sound: "default",
  badge: item.badge,
  ttl: DAY_SECONDS,
  data: { notice: item.notice, kind: item.kind, about: item.about ?? {}, member: item.member ?? null },
});

const KEY_PROBLEM = "Apple's push key is missing or no longer valid in Expo, so no notification reaches an iPhone.";
const TOKEN_PROBLEM = "Expo refuses the access token (EXPO_ACCESS_TOKEN), so nothing is sent.";

/** What one of Expo's tickets means for the notification. */
export function readTicket(ticket: ExpoTicket | undefined): { outcome: Outcome; ticket?: string; error?: string; problem?: string } {
  if (ticket?.status === "ok") return { outcome: "sent", ...(ticket.id ? { ticket: ticket.id } : {}) };
  const code = ticket?.details?.error;
  const error = [code, ticket?.message].filter(Boolean).join(": ").slice(0, 300) || "Expo's answer could not be read";
  if (code === "DeviceNotRegistered") return { outcome: "gone", error };
  if (code === "InvalidCredentials") return { outcome: "later", error, problem: KEY_PROBLEM };
  // Too many for one phone at once, or a fault at Expo or Apple: not about this message.
  if (code === "MessageRateExceeded" || code === "ExpoError" || code === "ProviderError") return { outcome: "later", error };
  return { outcome: "failed", error };
}

interface Sent {
  results: PushResult[];
  /** Expo is not taking any: leave the rest for the next run. */
  stop: boolean;
  problem?: string;
}

/** Hands up to 100 to Expo. When it refuses the lot for the sake of one, halves find it. */
async function sendSome(items: PushItem[], deps: Pick<PushDeps, "send">): Promise<Sent> {
  const all = (outcome: Outcome, error: string): PushResult[] => items.map((item) => ({ notice: item.notice, token: item.token, outcome, error }));
  const answer = await deps.send(items.map(toMessage));
  const { status } = answer;
  if (status === null) {
    return answer.timedOut
      ? { results: all("failed", "No answer in time, so it is not known whether this was sent"), stop: true }
      : { results: all("later", answer.message || "No answer from Expo"), stop: true };
  }
  if (status === 200 && Array.isArray(answer.data) && answer.data.length === items.length) {
    let problem: string | undefined;
    const results = items.map((item, i): PushResult => {
      const { problem: found, ...read } = readTicket((answer.data as ExpoTicket[])[i]);
      problem ??= found;
      return { notice: item.notice, token: item.token, ...read };
    });
    return { results, stop: problem !== undefined, ...(problem ? { problem } : {}) };
  }
  const said = `Expo answered ${status}${answer.message ? `: ${answer.message}` : ""}`;
  if (status === 401 || status === 403) return { results: all("later", said), stop: true, problem: TOKEN_PROBLEM };
  if (status === 408 || status === 429 || status >= 500) return { results: all("later", said), stop: true };
  if (status === 200) return { results: all("failed", "Expo's answer could not be read"), stop: false };
  if (items.length === 1) return { results: all("failed", said), stop: false };

  const middle = Math.ceil(items.length / 2);
  const first = await sendSome(items.slice(0, middle), deps);
  const rest = items.slice(middle);
  if (first.stop) {
    return { ...first, results: [...first.results, ...rest.map((item) => ({ notice: item.notice, token: item.token, outcome: "later" as const, error: said }))] };
  }
  const second = await sendSome(rest, deps);
  return { results: [...first.results, ...second.results], stop: second.stop, ...(second.problem ? { problem: second.problem } : {}) };
}

export async function handlePush(req: PushRequest, deps: PushDeps): Promise<HttpResponse> {
  if (req.method !== "POST") return reply(405, {}, { error: "Use POST." });
  if (!deps.secret) return reply(503, {}, { error: "Not set up." });
  const given = req.cronSecret?.trim();
  if (!given || !sameSecret(given, deps.secret)) return reply(401, {}, { error: "Unauthorized." });

  const started = deps.now();
  const counts = { sent: 0, gone: 0, failed: 0, later: 0, receipts: 0 };
  let ok = true;
  let problem: string | null = null;

  try {
    let stop = false;
    while (!stop && deps.now() - started < BUDGET_MS) {
      const items = await deps.claim(PER_REQUEST);
      if (items.length === 0) break;
      // Reported together: a notice is one, however many phones it goes to.
      const results: PushResult[] = [];
      for (let at = 0; at < items.length; at += PER_REQUEST) {
        const some = items.slice(at, at + PER_REQUEST);
        if (stop) {
          results.push(...some.map((item) => ({ notice: item.notice, token: item.token, outcome: "later" as const })));
          continue;
        }
        const sent = await sendSome(some, deps);
        results.push(...sent.results);
        stop = sent.stop;
        problem ??= sent.problem ?? null;
        if (sent.stop) deps.log("Expo is not taking notifications.", sent.problem ?? sent.results.find((r) => r.error)?.error);
      }
      for (const result of results) counts[result.outcome] += 1;
      await deps.report(results);
    }
  } catch (error) {
    // What was handed over and not reported counts as unknown, and is not sent again.
    ok = false;
    deps.log("Notifications could not be read or reported.", error);
  }

  try {
    const tickets = await deps.receiptsDue(PER_RECEIPTS);
    if (tickets.length > 0) {
      const answer = await deps.receipts(tickets);
      const found = answer.status === 200 && answer.data && typeof answer.data === "object" ? (answer.data as Record<string, ExpoTicket>) : null;
      if (!found) {
        deps.log("Expo did not answer for earlier notifications.", answer.message ?? answer.status);
      } else {
        // One that is not in the answer is not known yet: it is asked about again.
        const known = tickets.filter((ticket) => found[ticket]);
        if (known.length > 0) await deps.receiptsReport(known.map((ticket) => ({ ticket, gone: found[ticket]!.details?.error === "DeviceNotRegistered" })));
        counts.receipts = known.length;
        if (known.some((ticket) => found[ticket]!.details?.error === "InvalidCredentials")) problem ??= KEY_PROBLEM;
        else if (problem === null && known.some((ticket) => found[ticket]!.status === "ok")) await deps.problem(null);
      }
    }
    if (problem !== null) await deps.problem(problem);
  } catch (error) {
    ok = false;
    deps.log("The answers about earlier notifications could not be saved.", error);
  }
  return reply(ok ? 200 : 500, {}, { ok, ...counts });
}
