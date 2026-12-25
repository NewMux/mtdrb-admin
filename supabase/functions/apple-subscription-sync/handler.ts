// Request handling for apple-subscription-sync, kept free of Deno and Supabase
// imports so every branch can be unit-tested (see handler.test.ts). index.ts
// wires the real clients into `SyncDeps`.
//
// MTDRB Go sells everything through Apple in-app purchase, via RevenueCat, and
// this function copies what RevenueCat says into the database:
//   * a personal trainer's "pro" subscription (monthly or yearly), and a gym's
//     "gym" subscription (one plan with everything: analytics and every
//     location, whatever the product id), into platform_subscriptions, so
//     is_tenant_entitled() - and with it every RLS write rule - unlocks the
//     workspace and the web dashboard;
//   * a customer's "tracking" subscription (monthly or yearly) into
//     app_entitlements, with the end of the current period, which the
//     fitness_tracking_gate trigger reads.
// Every plan starts with Apple's free trial (an introductory offer). A trial
// unlocks like a paid period, and is recorded as one that has not been paid for
// (metadata.period_type 'trial', is_trial), so it never counts as revenue.
//
// Two callers:
//   * the app, right after a purchase or restore, with the person's own
//     Supabase JWT (Authorization: Bearer <jwt>). It can only sync itself.
//   * RevenueCat's webhook, with the Authorization value configured in the
//     RevenueCat dashboard (REVENUECAT_WEBHOOK_AUTH), on every renewal,
//     cancellation, billing issue, expiry, refund and transfer. Its "Send test
//     event" button answers whether a purchase would open its plan (checkSetup).
// Neither caller's body is trusted for the subscription state: the function
// always reads the subscriber from RevenueCat's REST API with the secret key,
// so a replayed or out-of-order webhook can only cause a fresh, correct read.
//
// The subscriber is in the shape of RevenueCat's v1 API (subscriber.entitlements,
// subscriber.subscriptions), whichever kind of key the project has: revenuecat.ts
// does the asking and turns v2's answers into it. Every field is read
// defensively; confirm against a TestFlight purchase before relying on it.
//
// Each webhook event is also stored in platform_billing_events (billingEventRow:
// the money facts only, never the body) for the owner console's Money page.
// Storing is best effort: a failure is logged and never changes the answer.

import { isAnnualProduct, planForProduct } from "../_shared/billing-plan.ts";
import { bearerToken, reply, type HttpResponse } from "../_shared/http.ts";

export { isAnnualProduct };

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

/** The columns this function writes (never paddle_event_at). */
export interface DesiredRow {
  status: "active" | "trialing" | "past_due" | "cancelled" | "expired";
  /** Always "pro": a gym's one plan and a trainer's MTDRB Go Pro both include analytics. */
  plan_tier: "pro";
  /** Always 0: an App Store plan includes every location (tenant_location_limit() ignores it). */
  extra_locations: 0;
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

export type FetchSubscriber =
  | { ok: true; subscriber: unknown }
  /** `message` says what went wrong, for the owner console: never a key. */
  | { ok: false; status: number; message?: string };

export type WorkspaceKind = "trainer" | "gym";

/** A row of app_entitlements (the personal-tracking subscription). */
export interface TrackingRow {
  status: "active" | "revoked";
  product_id: string;
  store: string;
  sandbox: boolean;
  purchased_at: string | null;
  /** End of the current period (or of Apple's billing grace period); null for a purchase that does not expire. */
  expires_at: string | null;
  billing_period: "month" | "year";
  /** The current period is the free trial. Stays true when a trial ends without a payment. */
  is_trial: boolean;
  /** When it ends because renewal is turned off; null while it renews. */
  cancel_at: string | null;
}

export interface SyncDeps {
  /** The Authorization value RevenueCat sends; null when the webhook is not set up. */
  webhookAuth: string | null;
  /** RevenueCat entitlements: a trainer's subscription, a gym's, and the customer's tracking. */
  entitlementId: string;
  gymEntitlementId: string;
  trackingEntitlementId: string;
  /** Whether sandbox (TestFlight, App Review) purchases unlock a workspace. */
  acceptSandbox: boolean;
  getUserId(token: string): Promise<string | null>;
  rateLimit(key: string): Promise<boolean>;
  fetchSubscriber(appUserId: string): Promise<FetchSubscriber>;
  /** What RevenueCat still lacks for a purchase to open its plan; null when nothing. */
  checkSetup?: () => Promise<string | null>;
  /** The workspace (a trainer's business or a gym) this login administers, or null. */
  findWorkspace(userId: string): Promise<{ tenantId: string; kind: WorkspaceKind } | null>;
  loadRow(tenantId: string): Promise<StoredRow | null>;
  writeRow(tenantId: string, row: DesiredRow): Promise<void>;
  loadTracking(userId: string): Promise<TrackingRow | null>;
  writeTracking(userId: string, row: TrackingRow): Promise<void>;
  /** Stores a webhook event (platform_record_billing_event; a repeated event id is ignored). */
  recordEvent?: (row: Record<string, unknown>) => Promise<void>;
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

// isAnnualProduct (from _shared/billing-plan.ts): an annual product is stored as
// its monthly equivalent, because platform totals read `amount` as monthly.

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
  kind: WorkspaceKind = "trainer",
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

  // A gym has one plan with everything (analytics and every location), and a
  // trainer one MTDRB Go Pro, so the product id only says monthly or yearly.
  const base = {
    plan_tier: "pro" as const,
    extra_locations: 0 as const,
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
      // 'trial' until a renewal is paid, so a trial that lapses, or whose first
      // payment fails, never counts as a paying business (platform_never_paid).
      period_type: periodType === "trial" ? "trial" : "normal",
      plan: kind === "gym" ? "gym" : "trainer_pro",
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
 * The customer's personal tracking as RevenueCat has it, or null when this
 * account never held it. It renews by the month or by the year: it is held
 * until the end of the current period (the free trial included), or of Apple's
 * billing grace period after a failed renewal, and a refund ends it at once. The old one-time unlock (a
 * non-subscription purchase, only ever bought in the sandbox) is still read: it
 * does not expire unless it is refunded. Anything not held reads as "revoked".
 */
export function desiredTracking(subscriberRaw: unknown, entitlementId: string, now: Date): TrackingRow | null {
  const subscriber = record(record(subscriberRaw)?.subscriber ?? subscriberRaw);
  const entitlement = record(record(subscriber?.entitlements)?.[entitlementId]);
  if (!entitlement) return null;
  const productId = text(entitlement.product_identifier) ?? "unknown";
  const at = now.getTime();
  const subscription = record(record(subscriber?.subscriptions)?.[productId]);

  if (subscription) {
    const expires = time(entitlement.expires_date) ?? time(subscription.expires_date);
    const grace = time(entitlement.grace_period_expires_date) ?? time(subscription.grace_period_expires_date);
    const refunded = time(subscription.refunded_at) !== null;
    const end = grace !== null && (expires === null || grace > expires) ? grace : expires;
    const unsubscribed = time(subscription.unsubscribe_detected_at) !== null;
    return {
      status: !refunded && end !== null && end > at ? "active" : "revoked",
      product_id: productId.slice(0, 120),
      store: (text(subscription.store) ?? "app_store").slice(0, 40),
      sandbox: subscription.is_sandbox === true,
      purchased_at: iso(time(entitlement.purchase_date) ?? time(subscription.purchase_date)),
      expires_at: iso(end),
      billing_period: isAnnualProduct(productId) ? "year" : "month",
      is_trial: text(subscription.period_type)?.toLowerCase() === "trial",
      cancel_at: unsubscribed ? iso(end) : null,
    };
  }

  const purchases = record(subscriber?.non_subscriptions)?.[productId];
  const items = Array.isArray(purchases) ? purchases.map(record).filter((x): x is Record<string, unknown> => x !== null) : [];
  const latest = items[items.length - 1] ?? {};
  const refunded = items.length > 0 && items.every((x) => time(x.refunded_at) !== null);
  const expires = time(entitlement.expires_date);
  const held = !refunded && (entitlement.expires_date === null || entitlement.expires_date === undefined || (expires !== null && expires > at));
  return {
    status: held ? "active" : "revoked",
    product_id: productId.slice(0, 120),
    store: (text(latest.store) ?? "app_store").slice(0, 40),
    sandbox: latest.is_sandbox === true,
    purchased_at: iso(time(entitlement.purchase_date) ?? time(latest.purchase_date)),
    expires_at: iso(expires),
    // Paid once and kept: no period to renew. 'year' is the column's default.
    billing_period: "year",
    is_trial: false,
    cancel_at: null,
  };
}

/**
 * Whether to write. A live Paddle subscription (or any other paid provider's) is
 * never overwritten: that business is billed twice until a person cancels one. A
 * live manual grant is free access from the platform owner, so a live Apple
 * subscription replaces it: the row then says Apple bills this business, and the
 * owner console stops offering a grant over it (Apple keeps charging whoever
 * subscribed). Any lapsed row may be taken over by a live Apple subscription.
 */
export function decideWrite(existing: StoredRow | null, desired: DesiredRow | null, now: Date): "write" | "unchanged" | "other_provider" {
  if (!desired) return "unchanged";
  if (!existing) return "write";
  if (existing.payment_provider === "apple") return "write";
  const desiredLive = rowIsLive(desired, now);
  if (rowIsLive(existing, now)) {
    return existing.payment_provider === "manual" && desiredLive ? "write" : "other_provider";
  }
  return desiredLive ? "write" : "unchanged";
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

const MAX_MS = 8.64e15; // the largest time a Date can hold
const msTime = (value: unknown): string | null => {
  const ms = typeof value === "number" ? value : typeof value === "string" && /^\d{1,16}$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isFinite(ms) && ms > 0 && ms <= MAX_MS ? new Date(ms).toISOString() : null;
};
const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const fraction = (value: unknown): number | null => {
  const n = finite(value);
  return n !== null && n >= 0 && n <= 1 ? n : null;
};
const short = (value: unknown, max = 200): string | null => text(value)?.slice(0, max) ?? null;

/**
 * The platform_billing_events row for a RevenueCat webhook event (the payload's
 * `event` object), or null for a test event or one without an id or a type.
 * Only the money facts are kept: never subscriber attributes, aliases or the body.
 * Anything but environment PRODUCTION is stored as SANDBOX, so it never counts
 * as money. `now` places an event that carries no time at all.
 */
export function billingEventRow(eventRaw: unknown, now: Date = new Date()): Record<string, unknown> | null {
  const event = record(eventRaw);
  if (!event) return null;
  const id = text(event.id);
  const type = text(event.type);
  if (!id || id.length > 200 || !type || type === "TEST") return null;

  const userId = [event.app_user_id, event.original_app_user_id].map(text).find((value) => value !== null && UUID.test(value));
  const productId = short(event.product_id);
  const { plan, billing_period } = planForProduct(productId);
  const country = text(event.country_code)?.toUpperCase() ?? null;
  const currency = text(event.currency)?.toUpperCase() ?? null;
  const purchasedAt = msTime(event.purchased_at_ms);

  return {
    event_id: id,
    type: type.slice(0, 60),
    environment: text(event.environment)?.toUpperCase() === "PRODUCTION" ? "PRODUCTION" : "SANDBOX",
    user_id: userId ? userId.toLowerCase() : null,
    plan,
    billing_period: plan ? billing_period : null,
    original_transaction_id: short(event.original_transaction_id),
    product_id: productId,
    new_product_id: short(event.new_product_id),
    store: short(event.store, 40),
    country_code: country && /^[A-Z]{2}$/.test(country) ? country : null,
    currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
    price: finite(event.price),
    price_in_purchased_currency: finite(event.price_in_purchased_currency),
    tax_percentage: fraction(event.tax_percentage),
    commission_percentage: fraction(event.commission_percentage),
    cancel_reason: short(event.cancel_reason, 60),
    expiration_reason: short(event.expiration_reason, 60),
    period_type: short(event.period_type, 40),
    purchased_at: purchasedAt,
    expiration_at: msTime(event.expiration_at_ms),
    event_at: msTime(event.event_timestamp_ms) ?? purchasedAt ?? now.toISOString(),
  };
}

/** Whether two stored times are the same instant (Postgres and JavaScript write them differently). */
function sameInstant(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return time(a) === time(b);
}

/** Records the tracking subscription; returns whether the account has it now. */
async function syncTracking(userId: string, subscriber: unknown, deps: SyncDeps, now: Date): Promise<boolean> {
  let desired = desiredTracking(subscriber, deps.trackingEntitlementId, now);
  if (desired && desired.sandbox && !deps.acceptSandbox) desired = null;
  const existing = await deps.loadTracking(userId);
  if (desired) {
    if (
      !existing ||
      existing.status !== desired.status ||
      existing.product_id !== desired.product_id ||
      existing.sandbox !== desired.sandbox ||
      existing.billing_period !== desired.billing_period ||
      existing.is_trial !== desired.is_trial ||
      !sameInstant(existing.expires_at, desired.expires_at) ||
      !sameInstant(existing.cancel_at, desired.cancel_at)
    ) {
      await deps.writeTracking(userId, desired);
    }
    return desired.status === "active";
  }
  // RevenueCat no longer has it for this account (refunded, or moved to another account).
  if (existing?.status === "active") await deps.writeTracking(userId, { ...existing, status: "revoked" });
  return false;
}

export async function syncUser(
  userId: string,
  deps: SyncDeps,
): Promise<{ state: SyncState; entitled: boolean; tracking: boolean }> {
  const fetched = await deps.fetchSubscriber(userId);
  if (!fetched.ok) throw new Error(fetched.message ?? `RevenueCat answered ${fetched.status}`);
  const now = deps.now();

  const tracking = await syncTracking(userId, fetched.subscriber, deps, now);

  const workspace = await deps.findWorkspace(userId);
  if (!workspace) return { state: "no_workspace", entitled: false, tracking };

  const entitlement = workspace.kind === "gym" ? deps.gymEntitlementId : deps.entitlementId;
  let desired = desiredSubscription(fetched.subscriber, entitlement, userId, now, workspace.kind);
  if (desired && desired.metadata.sandbox === true && !deps.acceptSandbox) desired = null;

  const existing = await deps.loadRow(workspace.tenantId);
  const decision = decideWrite(existing, desired, now);
  if (decision === "write" && desired) {
    await deps.writeRow(workspace.tenantId, desired);
    return { state: "written", entitled: rowIsLive(desired, now), tracking };
  }
  return {
    state: decision === "other_provider" ? "other_provider" : "unchanged",
    entitled: existing ? rowIsLive(existing, now) : false,
    tracking,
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
    if (text(record(record(body)?.event)?.type) === "TEST") {
      // "Send test event" in RevenueCat: say what is missing before somebody pays.
      const missing = (await deps.checkSetup?.()) ?? null;
      if (missing === null) return reply(200, {}, { ok: true, synced: 0 });
      deps.log("RevenueCat is not ready", missing);
      return reply(424, {}, { error: missing });
    }

    // For the owner console's money figures. Best effort: it never changes the answer.
    const row = billingEventRow(record(body)?.event, deps.now());
    if (row && deps.recordEvent) {
      try {
        await deps.recordEvent(row);
      } catch (err) {
        deps.log("could not store the billing event", err);
      }
    }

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

  // The app, as the signed-in person.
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
