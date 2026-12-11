// Request handling for apple-subscription-sync, kept free of Deno and Supabase
// imports so every branch can be unit-tested (see handler.test.ts). index.ts
// wires the real clients into `SyncDeps`.
//
// MTDRB Go (the iOS app for personal trainers) sells its subscription through
// Apple in-app purchase, via RevenueCat. This function copies what RevenueCat
// says about a trainer's "pro" entitlement into platform_subscriptions, so
// is_tenant_entitled() - and with it every RLS write rule - unlocks the
// trainer's workspace exactly like a Paddle subscription unlocks a gym.
//
// Two callers:
//   * the app, right after a purchase or restore, with the trainer's own
//     Supabase JWT (Authorization: Bearer <jwt>). It can only sync itself.
//   * RevenueCat's webhook, with the Authorization value configured in the
//     RevenueCat dashboard (REVENUECAT_WEBHOOK_AUTH), on every renewal,
//     cancellation, billing issue, expiry, refund and transfer.
// Neither caller's body is trusted for the subscription state: the function
// always reads the subscriber from RevenueCat's REST API with the secret key,
// so a replayed or out-of-order webhook can only cause a fresh, correct read.
//
// The RevenueCat request and response shapes (GET /v1/subscribers/{id},
// subscriber.entitlements / subscriber.subscriptions, the webhook's
// { event: { type, app_user_id, ... } } body) follow RevenueCat's long-stable
// v1 API. Its documentation could not be fetched when this was written, so
// every field is read defensively; confirm against a sandbox purchase before
// relying on it.

import { bearerToken, reply, type HttpResponse } from "../_shared/http.ts";

export interface SyncRequest {
  method: string;
  authorization: string | null;
  bodyText: string;
}

/** The columns of platform_subscriptions this function reads. */
export interface StoredRow {
  status: string;
  payment_provider: string | null;
  trial_end: string | null;
  current_period_end: string | null;
  grace_until: string | null;
}

/** The columns this function writes (never extra_locations or paddle_event_at). */
export interface DesiredRow {
  status: "active" | "trialing" | "past_due" | "cancelled" | "expired";
  plan_tier: "pro";
  payment_provider: "apple";
  payment_reference: string;
  amount: number;
  currency: string;
  trial_end: string | null;
  current_period_end: string | null;
  grace_until: string | null;
  cancel_at: string | null;
  metadata: Record<string, unknown>;
}

export type FetchSubscriber = { ok: true; subscriber: unknown } | { ok: false; status: number };

export interface SyncDeps {
  /** The Authorization value RevenueCat sends; null when the webhook is not set up. */
  webhookAuth: string | null;
  entitlementId: string;
  /** Whether sandbox (TestFlight, App Review) purchases unlock a workspace. */
  acceptSandbox: boolean;
  getUserId(token: string): Promise<string | null>;
  rateLimit(key: string): Promise<boolean>;
  fetchSubscriber(appUserId: string): Promise<FetchSubscriber>;
  /** The trainer workspace this login administers, or null (gyms bill through Paddle). */
  findTrainerTenant(userId: string): Promise<string | null>;
  loadRow(tenantId: string): Promise<StoredRow | null>;
  writeRow(tenantId: string, row: DesiredRow): Promise<void>;
  log(message: string, detail?: unknown): void;
  now(): Date;
}

export type SyncState = "no_workspace" | "written" | "unchanged" | "other_provider";

const MAX_BODY_BYTES = 64_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
const time = (value: unknown): number | null => {
  const raw = text(value);
  if (!raw) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
};
const iso = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString());

/** Compares two secrets without stopping at the first different character. */
export function sameSecret(a: string, b: string): boolean {
  const length = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < length; i += 1) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

/** An annual product is stored as its monthly equivalent, because platform totals read `amount` as monthly. */
export function isAnnualProduct(productId: string): boolean {
  return /annual|year|yearly|12m|1y/i.test(productId);
}

/** Mirrors is_tenant_entitled() for a row that exists. */
export function rowIsLive(row: StoredRow | DesiredRow, now: Date): boolean {
  const at = now.getTime();
  const after = (value: string | null) => {
    const parsed = time(value);
    return parsed !== null && parsed > at;
  };
  if (row.status === "active") return row.current_period_end === null || after(row.current_period_end);
  if (row.status === "trialing") return after(row.trial_end);
  if (row.status === "past_due") return after(row.grace_until);
  return false;
}

/**
 * What platform_subscriptions should say for this RevenueCat subscriber, or null
 * when they have never held the entitlement (nothing to record).
 */
export function desiredSubscription(
  subscriberRaw: unknown,
  entitlementId: string,
  appUserId: string,
  now: Date,
): DesiredRow | null {
  const subscriber = record(record(subscriberRaw)?.subscriber ?? subscriberRaw);
  const entitlement = record(record(subscriber?.entitlements)?.[entitlementId]);
  if (!entitlement) return null;

  const productId = text(entitlement.product_identifier) ?? "unknown";
  const subscription = record(record(subscriber?.subscriptions)?.[productId]) ?? {};
  const at = now.getTime();

  const expires = time(entitlement.expires_date) ?? time(subscription.expires_date);
  // A non-expiring (lifetime) entitlement has an explicit null expiry.
  const lifetime = entitlement.expires_date === null && expires === null;
  const grace = time(entitlement.grace_period_expires_date) ?? time(subscription.grace_period_expires_date);
  const billingIssue = time(subscription.billing_issues_detected_at) !== null;
  const unsubscribed = time(subscription.unsubscribe_detected_at) !== null;
  const refunded = time(subscription.refunded_at) !== null;
  const periodType = (text(subscription.period_type) ?? "normal").toLowerCase();
  const sandbox = subscription.is_sandbox === true;

  const price = record(subscription.price);
  const listPrice = typeof price?.amount === "number" && Number.isFinite(price.amount) && price.amount >= 0 ? price.amount : 0;
  const currency = (text(price?.currency) ?? "USD").toUpperCase().slice(0, 3);
  const annual = isAnnualProduct(productId);
  const amount = Math.round((annual ? listPrice / 12 : listPrice) * 1000) / 1000;

  const base = {
    plan_tier: "pro" as const,
    payment_provider: "apple" as const,
    payment_reference: `revenuecat:${appUserId}`,
    amount,
    currency,
    metadata: {
      source: "revenuecat",
      store: text(subscription.store) ?? "app_store",
      product_id: productId,
      sandbox,
      list_price: listPrice,
      billing_period: annual ? "year" : "month",
    },
  };

  if (lifetime) {
    return { ...base, status: "active", trial_end: null, current_period_end: null, grace_until: null, cancel_at: null };
  }

  // Inside Apple's billing grace period the subscriber keeps access until the grace date.
  if (expires !== null && expires <= at && billingIssue && grace !== null && grace > at) {
    return { ...base, status: "past_due", trial_end: null, current_period_end: iso(expires), grace_until: iso(grace), cancel_at: null };
  }

  if (expires !== null && expires > at && !refunded) {
    const cancelAt = unsubscribed ? iso(expires) : null;
    if (periodType === "trial") {
      return { ...base, status: "trialing", trial_end: iso(expires), current_period_end: iso(expires), grace_until: null, cancel_at: cancelAt };
    }
    return { ...base, status: "active", trial_end: null, current_period_end: iso(expires), grace_until: null, cancel_at: cancelAt };
  }

  return {
    ...base,
    status: refunded ? "cancelled" : "expired",
    trial_end: null,
    current_period_end: iso(expires),
    grace_until: null,
    cancel_at: null,
  };
}

/**
 * Whether to write. A live row from another provider (a Paddle subscription or
 * the platform owner's manual grant) is never overwritten; a lapsed one may be
 * taken over by a live Apple subscription.
 */
export function decideWrite(existing: StoredRow | null, desired: DesiredRow | null, now: Date): "write" | "unchanged" | "other_provider" {
  if (!desired) return "unchanged";
  if (!existing) return "write";
  if (existing.payment_provider === "apple") return "write";
  if (rowIsLive(existing, now)) return "other_provider";
  return rowIsLive(desired, now) ? "write" : "unchanged";
}

/** RevenueCat user ids on a webhook event that can be ours (Supabase user ids). */
export function eventUserIds(body: unknown): string[] {
  const event = record(record(body)?.event);
  if (!event) return [];
  const candidates: unknown[] = [event.app_user_id, event.original_app_user_id];
  for (const key of ["aliases", "transferred_from", "transferred_to"]) {
    if (Array.isArray(event[key])) candidates.push(...(event[key] as unknown[]));
  }
  const ids = new Set<string>();
  for (const value of candidates) {
    const id = text(value);
    if (id && UUID.test(id)) ids.add(id.toLowerCase());
  }
  return [...ids].slice(0, 10);
}

export async function syncUser(userId: string, deps: SyncDeps): Promise<{ state: SyncState; entitled: boolean }> {
  const tenantId = await deps.findTrainerTenant(userId);
  if (!tenantId) return { state: "no_workspace", entitled: false };

  const fetched = await deps.fetchSubscriber(userId);
  if (!fetched.ok) throw new Error(`RevenueCat answered ${fetched.status}`);

  const now = deps.now();
  let desired = desiredSubscription(fetched.subscriber, deps.entitlementId, userId, now);
  if (desired && desired.metadata.sandbox === true && !deps.acceptSandbox) desired = null;

  const existing = await deps.loadRow(tenantId);
  const decision = decideWrite(existing, desired, now);
  if (decision === "write" && desired) {
    await deps.writeRow(tenantId, desired);
    return { state: "written", entitled: rowIsLive(desired, now) };
  }
  return {
    state: decision === "other_provider" ? "other_provider" : "unchanged",
    entitled: existing ? rowIsLive(existing, now) : false,
  };
}

export async function handleSync(req: SyncRequest, deps: SyncDeps): Promise<HttpResponse> {
  if (req.method !== "POST") return reply(405, {}, { error: "Method not allowed." });
  if (req.bodyText.length > MAX_BODY_BYTES) return reply(413, {}, { error: "Request too large." });

  const authorization = req.authorization?.trim() ?? "";

  // RevenueCat's webhook: the configured Authorization value, verbatim.
  if (deps.webhookAuth && authorization && sameSecret(authorization, deps.webhookAuth)) {
    let body: unknown;
    try {
      body = JSON.parse(req.bodyText);
    } catch {
      return reply(400, {}, { error: "Send a JSON object." });
    }
    if (text(record(record(body)?.event)?.type) === "TEST") return reply(200, {}, { ok: true, synced: 0 });

    let synced = 0;
    for (const userId of eventUserIds(body)) {
      try {
        const result = await syncUser(userId, deps);
        if (result.state === "written") synced += 1;
      } catch (err) {
        deps.log("webhook sync failed", err);
        // A non-2xx makes RevenueCat retry the delivery later.
        return reply(502, {}, { error: "Could not read the subscriber from RevenueCat." });
      }
    }
    return reply(200, {}, { ok: true, synced });
  }

  // The app, as the signed-in trainer.
  const token = bearerToken(authorization);
  if (!token) return reply(401, {}, { error: "Sign in again." });
  let userId: string | null;
  try {
    userId = await deps.getUserId(token);
  } catch (err) {
    deps.log("could not resolve the caller", err);
    userId = null;
  }
  if (!userId) return reply(401, {}, { error: "Sign in again." });

  if (!(await deps.rateLimit(`apple-subscription-sync:${userId}`))) {
    return reply(429, {}, { error: "Too many attempts. Try again in a few minutes." });
  }

  try {
    const result = await syncUser(userId, deps);
    return reply(200, {}, { ok: true, ...result });
  } catch (err) {
    deps.log("app sync failed", err);
    return reply(502, {}, { error: "Could not confirm the purchase with the App Store yet. Try again shortly." });
  }
}
