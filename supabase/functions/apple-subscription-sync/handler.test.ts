import { describe, expect, it, vi } from "vitest";
import {
  billingEventRow,
  decideWrite,
  desiredSubscription,
  desiredTracking,
  eventUserIds,
  handleSync,
  rowIsLive,
  sameSecret,
  type DesiredRow,
  type StoredRow,
  type SyncDeps,
  type TrackingRow,
} from "./handler";

const NOW = new Date("2026-12-11T12:00:00Z");
const USER = "11111111-2222-4333-8444-555555555555";
const TENANT = "99999999-8888-4777-8666-555555555555";
const future = "2027-01-11T12:00:00Z";
const past = "2026-12-01T12:00:00Z";

const subscriber = (entitlement: Record<string, unknown> | null, subscription: Record<string, unknown> = {}) => ({
  request_date: NOW.toISOString(),
  subscriber: {
    entitlements: entitlement ? { pro: { product_identifier: "mtdrb_go_pro_monthly", ...entitlement } } : {},
    subscriptions: {
      mtdrb_go_pro_monthly: { store: "app_store", period_type: "normal", is_sandbox: false, price: { amount: 14.99, currency: "usd" }, ...subscription },
    },
  },
});

function deps(overrides: Partial<SyncDeps> = {}): SyncDeps & { written: DesiredRow[]; unlocks: TrackingRow[] } {
  const written: DesiredRow[] = [];
  const unlocks: TrackingRow[] = [];
  return {
    written,
    unlocks,
    webhookAuth: "rc-secret-value",
    entitlementId: "pro",
    gymEntitlementId: "gym",
    trackingEntitlementId: "tracking",
    acceptSandbox: true,
    getUserId: vi.fn(async (token: string) => (token === "good-jwt" ? USER : null)),
    rateLimit: vi.fn(async () => true),
    fetchSubscriber: vi.fn(async () => ({ ok: true as const, subscriber: subscriber({ expires_date: future }) })),
    findWorkspace: vi.fn(async () => ({ tenantId: TENANT, kind: "trainer" as const })),
    loadRow: vi.fn(async () => null),
    writeRow: vi.fn(async (_tenant: string, row: DesiredRow) => {
      written.push(row);
    }),
    loadTracking: vi.fn(async () => null),
    writeTracking: vi.fn(async (_user: string, row: TrackingRow) => {
      unlocks.push(row);
    }),
    log: vi.fn(),
    now: () => NOW,
    ...overrides,
  };
}

const post = (authorization: string | null, body: unknown = {}) => ({
  method: "POST",
  authorization,
  bodyText: JSON.stringify(body),
});

describe("desiredSubscription", () => {
  it("records nothing for someone who never held the entitlement", () => {
    expect(desiredSubscription(subscriber(null), "pro", USER, NOW)).toBeNull();
  });

  it("maps a paid monthly subscription to an active pro row", () => {
    const row = desiredSubscription(subscriber({ expires_date: future }), "pro", USER, NOW)!;
    expect(row).toMatchObject({
      status: "active",
      plan_tier: "pro",
      payment_provider: "apple",
      payment_reference: `revenuecat:${USER}`,
      amount: 14.99,
      currency: "USD",
      current_period_end: new Date(future).toISOString(),
      cancel_at: null,
    });
    expect(rowIsLive(row, NOW)).toBe(true);
  });

  it("stores an annual price as its monthly equivalent", () => {
    const raw = {
      subscriber: {
        entitlements: { pro: { product_identifier: "mtdrb_go_pro_annual", expires_date: future } },
        subscriptions: { mtdrb_go_pro_annual: { period_type: "normal", price: { amount: 129.99, currency: "USD" } } },
      },
    };
    const row = desiredSubscription(raw, "pro", USER, NOW)!;
    expect(row.amount).toBe(10.833);
    expect(row.metadata).toMatchObject({ billing_period: "year", list_price: 129.99, period_type: "normal" });
  });

  it("maps an introductory free trial to trialing", () => {
    const row = desiredSubscription(subscriber({ expires_date: future }, { period_type: "TRIAL" }), "pro", USER, NOW)!;
    expect(row.status).toBe("trialing");
    expect(row.trial_end).toBe(new Date(future).toISOString());
    expect(row.metadata).toMatchObject({ period_type: "trial" });
    expect(rowIsLive(row, NOW)).toBe(true);
  });

  it("still says it was never paid for when the first payment after the trial fails, or the trial lapses", () => {
    const failing = desiredSubscription(
      subscriber(
        { expires_date: past, grace_period_expires_date: "2026-12-20T12:00:00Z" },
        { period_type: "trial", billing_issues_detected_at: past },
      ),
      "pro",
      USER,
      NOW,
    )!;
    expect(failing.status).toBe("past_due");
    expect(failing.metadata).toMatchObject({ period_type: "trial" });
    const lapsed = desiredSubscription(subscriber({ expires_date: past }, { period_type: "trial" }), "pro", USER, NOW)!;
    expect(rowIsLive(lapsed, NOW)).toBe(false);
    expect(lapsed.metadata).toMatchObject({ period_type: "trial" });
  });

  it("keeps access through Apple's billing grace period as past_due", () => {
    const grace = "2026-12-20T12:00:00Z";
    const row = desiredSubscription(
      subscriber({ expires_date: past, grace_period_expires_date: grace }, { billing_issues_detected_at: past }),
      "pro",
      USER,
      NOW,
    )!;
    expect(row.status).toBe("past_due");
    expect(row.grace_until).toBe(new Date(grace).toISOString());
    expect(rowIsLive(row, NOW)).toBe(true);
  });

  it("records a cancelled-but-paid-up subscription as active with an end date", () => {
    const row = desiredSubscription(subscriber({ expires_date: future }, { unsubscribe_detected_at: past }), "pro", USER, NOW)!;
    expect(row.status).toBe("active");
    expect(row.cancel_at).toBe(new Date(future).toISOString());
  });

  it("expires a lapsed subscription and cancels a refunded one", () => {
    expect(desiredSubscription(subscriber({ expires_date: past }), "pro", USER, NOW)!.status).toBe("expired");
    const refunded = desiredSubscription(subscriber({ expires_date: future }, { refunded_at: past }), "pro", USER, NOW)!;
    expect(refunded.status).toBe("cancelled");
    expect(rowIsLive(refunded, NOW)).toBe(false);
  });

  it("treats an explicit null expiry as a lifetime entitlement", () => {
    const raw = { subscriber: { entitlements: { pro: { product_identifier: "lifetime", expires_date: null } }, subscriptions: {} } };
    const row = desiredSubscription(raw, "pro", USER, NOW)!;
    expect(row.status).toBe("active");
    expect(row.current_period_end).toBeNull();
  });

  it("survives junk without throwing", () => {
    expect(desiredSubscription("nonsense", "pro", USER, NOW)).toBeNull();
    expect(desiredSubscription({ subscriber: { entitlements: { pro: "x" } } }, "pro", USER, NOW)).toBeNull();
  });
});

describe("decideWrite", () => {
  const live = desiredSubscription(subscriber({ expires_date: future }), "pro", USER, NOW)!;
  const lapsed = desiredSubscription(subscriber({ expires_date: past }), "pro", USER, NOW)!;
  const row = (patch: Partial<StoredRow>): StoredRow => ({
    status: "active",
    payment_provider: "apple",
    trial_end: null,
    current_period_end: future,
    grace_until: null,
    ...patch,
  });

  it("writes a first row and always follows an existing Apple row", () => {
    expect(decideWrite(null, live, NOW)).toBe("write");
    expect(decideWrite(row({}), lapsed, NOW)).toBe("write");
  });

  it("never overwrites a live Paddle subscription, or another paid provider's", () => {
    expect(decideWrite(row({ payment_provider: "paddle" }), live, NOW)).toBe("other_provider");
    expect(decideWrite(row({ payment_provider: "paddle", status: "trialing", trial_end: future }), live, NOW)).toBe("other_provider");
    expect(decideWrite(row({ payment_provider: "credimax" }), live, NOW)).toBe("other_provider");
  });

  it("replaces a live manual grant once Apple bills the business, but not with a lapsed purchase", () => {
    expect(decideWrite(row({ payment_provider: "manual", current_period_end: null }), live, NOW)).toBe("write");
    expect(decideWrite(row({ payment_provider: "manual", status: "trialing", trial_end: future }), live, NOW)).toBe("write");
    expect(decideWrite(row({ payment_provider: "manual", current_period_end: null }), lapsed, NOW)).toBe("other_provider");
  });

  it("lets a live Apple subscription take over a lapsed row from another provider", () => {
    expect(decideWrite(row({ payment_provider: "manual", status: "expired" }), live, NOW)).toBe("write");
    expect(decideWrite(row({ payment_provider: "paddle", status: "cancelled" }), lapsed, NOW)).toBe("unchanged");
  });

  it("has nothing to write without an entitlement", () => {
    expect(decideWrite(null, null, NOW)).toBe("unchanged");
  });
});

describe("eventUserIds", () => {
  it("collects Supabase user ids and ignores RevenueCat anonymous ids", () => {
    const other = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    expect(
      eventUserIds({
        event: {
          type: "TRANSFER",
          app_user_id: "$RCAnonymousID:abc",
          original_app_user_id: USER.toUpperCase(),
          aliases: [USER, "$RCAnonymousID:abc"],
          transferred_to: [other],
        },
      }),
    ).toEqual([USER, other]);
    expect(eventUserIds({})).toEqual([]);
  });
});

describe("sameSecret", () => {
  it("compares whole values", () => {
    expect(sameSecret("abc", "abc")).toBe(true);
    expect(sameSecret("abc", "abd")).toBe(false);
    expect(sameSecret("abc", "abcd")).toBe(false);
  });
});

describe("handleSync", () => {
  it("rejects other methods and callers without credentials", async () => {
    const d = deps();
    expect((await handleSync({ method: "GET", authorization: null, bodyText: "" }, d)).status).toBe(405);
    expect((await handleSync(post(null), d)).status).toBe(401);
    expect((await handleSync(post("Bearer bad-jwt"), d)).status).toBe(401);
    expect((await handleSync(post("wrong-secret"), d)).status).toBe(401);
    expect(d.writeRow).not.toHaveBeenCalled();
  });

  it("syncs the signed-in trainer and reports entitlement", async () => {
    const d = deps();
    const res = await handleSync(post("Bearer good-jwt"), d);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body!)).toEqual({ ok: true, state: "written", entitled: true, tracking: false });
    expect(d.fetchSubscriber).toHaveBeenCalledWith(USER);
    expect(d.written[0].status).toBe("active");
  });

  it("writes no workspace row for a login that runs no business", async () => {
    const d = deps({ findWorkspace: vi.fn(async () => null) });
    const res = await handleSync(post("Bearer good-jwt"), d);
    expect(JSON.parse(res.body!)).toEqual({ ok: true, state: "no_workspace", entitled: false, tracking: false });
    expect(d.writeRow).not.toHaveBeenCalled();
  });

  it("rate limits the app path", async () => {
    const d = deps({ rateLimit: vi.fn(async () => false) });
    expect((await handleSync(post("Bearer good-jwt"), d)).status).toBe(429);
  });

  it("ignores sandbox purchases when told to", async () => {
    const d = deps({
      acceptSandbox: false,
      fetchSubscriber: vi.fn(async () => ({ ok: true as const, subscriber: subscriber({ expires_date: future }, { is_sandbox: true }) })),
    });
    const res = await handleSync(post("Bearer good-jwt"), d);
    expect(JSON.parse(res.body!)).toMatchObject({ state: "unchanged", entitled: false });
    expect(d.writeRow).not.toHaveBeenCalled();
  });

  it("answers a RevenueCat test event without syncing", async () => {
    const d = deps();
    const res = await handleSync(post("rc-secret-value", { event: { type: "TEST", app_user_id: USER } }), d);
    expect(res.status).toBe(200);
    expect(d.fetchSubscriber).not.toHaveBeenCalled();
  });

  it("answers a test event with what is still missing in RevenueCat, and tells MTDRB", async () => {
    const ready = deps({ checkSetup: vi.fn(async () => null) });
    expect((await handleSync(post("rc-secret-value", { event: { type: "TEST" } }), ready)).status).toBe(200);
    expect(ready.log).not.toHaveBeenCalled();

    const d = deps({ checkSetup: vi.fn(async () => "gym has no yearly product.") });
    const res = await handleSync(post("rc-secret-value", { event: { type: "TEST" } }), d);
    expect(res.status).toBe(424);
    expect(JSON.parse(res.body!)).toEqual({ error: "gym has no yearly product." });
    expect(d.log).toHaveBeenCalledWith("RevenueCat is not ready", "gym has no yearly product.");

    // Only for RevenueCat: nobody else learns how it is set up.
    const stranger = deps({ checkSetup: vi.fn(async () => "gym has no yearly product.") });
    expect((await handleSync(post("wrong", { event: { type: "TEST" } }), stranger)).status).toBe(401);
    expect(stranger.checkSetup).not.toHaveBeenCalled();
  });

  it("syncs every user on a webhook event from RevenueCat's state, not the body", async () => {
    const d = deps();
    const res = await handleSync(
      post("rc-secret-value", { event: { type: "EXPIRATION", app_user_id: USER, expiration_at_ms: 0 } }),
      d,
    );
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body!)).toEqual({ ok: true, synced: 1 });
    expect(d.written[0].status).toBe("active");
  });

  it("asks RevenueCat to retry when its API fails", async () => {
    const d = deps({ fetchSubscriber: vi.fn(async () => ({ ok: false as const, status: 503 })) });
    const res = await handleSync(post("rc-secret-value", { event: { type: "RENEWAL", app_user_id: USER } }), d);
    expect(res.status).toBe(502);
    expect((await handleSync(post("Bearer good-jwt"), d)).status).toBe(502);
    expect(d.log).toHaveBeenLastCalledWith("app sync failed", new Error("RevenueCat answered 503"));
  });

  it("records why RevenueCat refused, and never shows it to whoever is paying", async () => {
    const message = "RevenueCat answered 403. Make a new secret key in RevenueCat.";
    const d = deps({ fetchSubscriber: vi.fn(async () => ({ ok: false as const, status: 403, message })) });
    const res = await handleSync(post("Bearer good-jwt"), d);
    expect(res.status).toBe(502);
    expect(res.body).not.toContain("secret key");
    expect(d.log).toHaveBeenCalledWith("app sync failed", new Error(message));
  });

  it("never lets the webhook secret double as a bearer token for someone else", async () => {
    const d = deps();
    const res = await handleSync(post("Bearer rc-secret-value"), d);
    expect(res.status).toBe(401);
  });
});

const gymSubscriber = (productId: string, expires = future) => ({
  subscriber: {
    entitlements: { gym: { product_identifier: productId, expires_date: expires } },
    subscriptions: { [productId]: { period_type: "normal", is_sandbox: false, price: { amount: productId.includes("annual") ? 249.99 : 24.99, currency: "USD" } } },
  },
});

const unlockSubscriber = (patch: Record<string, unknown> = {}, purchases: Record<string, unknown>[] = [{ store: "app_store", is_sandbox: false, purchase_date: past }]) => ({
  subscriber: {
    entitlements: { tracking: { product_identifier: "mtdrb_tracking_lifetime", expires_date: null, purchase_date: past, ...patch } },
    subscriptions: {},
    non_subscriptions: { mtdrb_tracking_lifetime: purchases },
  },
});

const yearSubscriber = (expiresIn: string | null, patch: Record<string, unknown> = {}, entitlementPatch: Record<string, unknown> = {}) => ({
  subscriber: {
    entitlements: { tracking: { product_identifier: "mtdrb_tracking_annual", expires_date: expiresIn, purchase_date: past, ...entitlementPatch } },
    subscriptions: {
      mtdrb_tracking_annual: { store: "app_store", period_type: "normal", is_sandbox: false, purchase_date: past, expires_date: expiresIn, ...patch },
    },
  },
});

const yearRow = (patch: Partial<TrackingRow> = {}): TrackingRow => ({
  status: "active",
  product_id: "mtdrb_tracking_annual",
  store: "app_store",
  sandbox: false,
  purchased_at: new Date(past).toISOString(),
  expires_at: new Date(future).toISOString(),
  billing_period: "year",
  is_trial: false,
  cancel_at: null,
  ...patch,
});

const monthSubscriber = (expiresIn: string, patch: Record<string, unknown> = {}) => ({
  subscriber: {
    entitlements: { tracking: { product_identifier: "mtdrb_tracking_month", expires_date: expiresIn, purchase_date: past } },
    subscriptions: {
      mtdrb_tracking_month: { store: "app_store", period_type: "normal", is_sandbox: false, purchase_date: past, expires_date: expiresIn, ...patch },
    },
  },
});

const monthRow = (patch: Partial<TrackingRow> = {}): TrackingRow => yearRow({ product_id: "mtdrb_tracking_month", billing_period: "month", ...patch });

describe("the gym plan", () => {
  it("is one plan with everything, whatever the product id", () => {
    for (const productId of ["mtdrb_gym_month", "mtdrb_gym_starter_1", "mtdrb_gym_pro_3", "something_else"]) {
      const row = desiredSubscription(gymSubscriber(productId), "gym", USER, NOW, "gym")!;
      expect(row).toMatchObject({ status: "active", plan_tier: "pro", extra_locations: 0, payment_provider: "apple" });
      expect(row.metadata).toMatchObject({ product_id: productId, plan: "gym", billing_period: "month" });
      expect(row.metadata.locations).toBeUndefined();
    }
  });

  it("stores the monthly price, and a yearly gym product as its monthly equivalent", () => {
    expect(desiredSubscription(gymSubscriber("mtdrb_gym_month"), "gym", USER, NOW, "gym")!.amount).toBe(24.99);
    const yearly = desiredSubscription(gymSubscriber("mtdrb_gym_annual"), "gym", USER, NOW, "gym")!;
    expect(yearly.amount).toBeCloseTo(249.99 / 12, 3);
    expect(yearly.metadata).toMatchObject({ billing_period: "year", list_price: 249.99 });
  });

  it("a trainer's subscription is MTDRB Go Pro, monthly or yearly", () => {
    const row = desiredSubscription(subscriber({ expires_date: future }), "pro", USER, NOW)!;
    expect(row).toMatchObject({ plan_tier: "pro", extra_locations: 0 });
    expect(row.metadata).toMatchObject({ plan: "trainer_pro", billing_period: "month" });
  });

  it("syncs a gym admin's purchase onto the gym, from the gym entitlement", async () => {
    const d = deps({
      findWorkspace: vi.fn(async () => ({ tenantId: TENANT, kind: "gym" as const })),
      fetchSubscriber: vi.fn(async () => ({ ok: true as const, subscriber: gymSubscriber("mtdrb_gym_month") })),
    });
    const res = await handleSync(post("Bearer good-jwt"), d);
    expect(JSON.parse(res.body!)).toMatchObject({ state: "written", entitled: true });
    expect(d.written[0]).toMatchObject({ plan_tier: "pro", extra_locations: 0 });
  });

  it("does not unlock a gym with a trainer's subscription", async () => {
    const d = deps({ findWorkspace: vi.fn(async () => ({ tenantId: TENANT, kind: "gym" as const })) });
    const res = await handleSync(post("Bearer good-jwt"), d);
    expect(JSON.parse(res.body!)).toMatchObject({ state: "unchanged", entitled: false });
    expect(d.writeRow).not.toHaveBeenCalled();
  });
});

describe("personal tracking, monthly or yearly", () => {
  it("is held until the end of the period, and records that date and which period it is", () => {
    expect(desiredTracking(monthSubscriber(future), "tracking", NOW)).toEqual(monthRow());
    expect(desiredTracking(yearSubscriber(future), "tracking", NOW)).toEqual(yearRow());
    expect(desiredTracking(subscriber(null), "tracking", NOW)).toBeNull();
  });

  it("is held during the free trial, and says it is one", () => {
    expect(desiredTracking(monthSubscriber(future, { period_type: "trial" }), "tracking", NOW)).toEqual(monthRow({ is_trial: true }));
    expect(desiredTracking(yearSubscriber(future, { period_type: "TRIAL" }), "tracking", NOW)).toEqual(yearRow({ is_trial: true }));
    // Not paid at the end: it locks, and is still recorded as a trial that was never paid for.
    expect(desiredTracking(monthSubscriber(past, { period_type: "trial" }), "tracking", NOW)).toMatchObject({ status: "revoked", is_trial: true });
  });

  it("records when it ends if renewal was turned off, and keeps it open until then", () => {
    expect(desiredTracking(monthSubscriber(future, { unsubscribe_detected_at: past }), "tracking", NOW)).toEqual(
      monthRow({ cancel_at: new Date(future).toISOString() }),
    );
  });

  it("ends when the year runs out, and at once on a refund", () => {
    expect(desiredTracking(yearSubscriber(past), "tracking", NOW)).toEqual(yearRow({ status: "revoked", expires_at: new Date(past).toISOString() }));
    expect(desiredTracking(yearSubscriber(future, { refunded_at: past }), "tracking", NOW)!.status).toBe("revoked");
  });

  it("stays open through Apple's billing grace period, until the grace date", () => {
    const grace = "2026-12-20T12:00:00Z";
    const row = desiredTracking(
      yearSubscriber(past, { billing_issues_detected_at: past, grace_period_expires_date: grace }),
      "tracking",
      NOW,
    )!;
    expect(row).toMatchObject({ status: "active", expires_at: new Date(grace).toISOString() });
  });

  it("marks a TestFlight or App Review purchase as sandbox", () => {
    expect(desiredTracking(yearSubscriber(future, { is_sandbox: true }), "tracking", NOW)!.sandbox).toBe(true);
  });

  it("still reads the old one-time unlock: no expiry unless refunded", () => {
    expect(desiredTracking(unlockSubscriber(), "tracking", NOW)).toEqual({
      status: "active",
      product_id: "mtdrb_tracking_lifetime",
      store: "app_store",
      sandbox: false,
      purchased_at: new Date(past).toISOString(),
      expires_at: null,
      billing_period: "year",
      is_trial: false,
      cancel_at: null,
    });
    expect(desiredTracking(unlockSubscriber({}, [{ purchase_date: past, refunded_at: past }]), "tracking", NOW)!.status).toBe("revoked");
    expect(desiredTracking(unlockSubscriber({ expires_date: past }), "tracking", NOW)!.status).toBe("revoked");
  });

  it("is written for a customer with no business, and reported back", async () => {
    const d = deps({
      findWorkspace: vi.fn(async () => null),
      fetchSubscriber: vi.fn(async () => ({ ok: true as const, subscriber: yearSubscriber(future) })),
    });
    const res = await handleSync(post("Bearer good-jwt"), d);
    expect(JSON.parse(res.body!)).toEqual({ ok: true, state: "no_workspace", entitled: false, tracking: true });
    expect(d.unlocks).toEqual([yearRow()]);
  });

  it("a renewal moves the stored date on", async () => {
    const nextYear = "2027-12-11T12:00:00Z";
    const d = deps({
      findWorkspace: vi.fn(async () => null),
      fetchSubscriber: vi.fn(async () => ({ ok: true as const, subscriber: yearSubscriber(nextYear) })),
      loadTracking: vi.fn(async () => yearRow()),
    });
    await handleSync(post("rc-secret-value", { event: { type: "RENEWAL", app_user_id: USER } }), d);
    expect(d.unlocks).toEqual([yearRow({ expires_at: new Date(nextYear).toISOString() })]);
  });

  it.each([
    ["the trial being paid for", monthSubscriber(future), monthRow({ is_trial: true }), monthRow()],
    ["renewal turned off", monthSubscriber(future, { unsubscribe_detected_at: past }), monthRow(), monthRow({ cancel_at: new Date(future).toISOString() })],
    ["renewal turned on again", monthSubscriber(future), monthRow({ cancel_at: "2027-01-11T12:00:00+00:00" }), monthRow()],
    ["a move from monthly to yearly", yearSubscriber(future), monthRow(), yearRow()],
  ])("writes %s, though the end date is the same", async (_what, subscriberNow, stored, written) => {
    const d = deps({
      findWorkspace: vi.fn(async () => null),
      fetchSubscriber: vi.fn(async () => ({ ok: true as const, subscriber: subscriberNow })),
      loadTracking: vi.fn(async () => stored),
    });
    await handleSync(post("Bearer good-jwt"), d);
    expect(d.unlocks).toEqual([written]);
  });

  it("an expiry webhook locks it", async () => {
    const d = deps({
      findWorkspace: vi.fn(async () => null),
      fetchSubscriber: vi.fn(async () => ({ ok: true as const, subscriber: yearSubscriber(past) })),
      loadTracking: vi.fn(async () => yearRow()),
    });
    await handleSync(post("rc-secret-value", { event: { type: "EXPIRATION", app_user_id: USER } }), d);
    expect(d.unlocks).toEqual([expect.objectContaining({ status: "revoked", expires_at: new Date(past).toISOString() })]);
  });

  it("is revoked when RevenueCat no longer has it for this account", async () => {
    const d = deps({
      findWorkspace: vi.fn(async () => null),
      fetchSubscriber: vi.fn(async () => ({ ok: true as const, subscriber: subscriber(null) })),
      loadTracking: vi.fn(async () => yearRow()),
    });
    const res = await handleSync(post("rc-secret-value", { event: { type: "TRANSFER", transferred_from: [USER] } }), d);
    expect(res.status).toBe(200);
    expect(d.unlocks).toEqual([expect.objectContaining({ status: "revoked" })]);
  });

  it("is not rewritten when nothing changed (the database writes times its own way), and ignores sandbox purchases when told to", async () => {
    const same = deps({
      fetchSubscriber: vi.fn(async () => ({ ok: true as const, subscriber: yearSubscriber(future, { unsubscribe_detected_at: past }) })),
      loadTracking: vi.fn(async () => yearRow({ expires_at: "2027-01-11T12:00:00+00:00", cancel_at: "2027-01-11T12:00:00+00:00" })),
    });
    await handleSync(post("Bearer good-jwt"), same);
    expect(same.writeTracking).not.toHaveBeenCalled();

    const sandbox = deps({
      acceptSandbox: false,
      findWorkspace: vi.fn(async () => null),
      fetchSubscriber: vi.fn(async () => ({ ok: true as const, subscriber: yearSubscriber(future, { is_sandbox: true }) })),
    });
    const res = await handleSync(post("Bearer good-jwt"), sandbox);
    expect(JSON.parse(res.body!)).toMatchObject({ tracking: false });
    expect(sandbox.writeTracking).not.toHaveBeenCalled();
  });
});

// A RENEWAL as RevenueCat's webhook documentation describes it.
const renewal = {
  id: "CD489E0E-5D52-4B0C-A9A4-3C3B5B6C7D8E",
  type: "RENEWAL",
  environment: "PRODUCTION",
  app_user_id: USER.toUpperCase(),
  original_app_user_id: "$RCAnonymousID:abc",
  aliases: [USER],
  product_id: "mtdrb_tracking_annual",
  new_product_id: null,
  period_type: "NORMAL",
  purchased_at_ms: Date.parse("2026-12-11T12:00:00Z"),
  expiration_at_ms: Date.parse("2027-12-11T12:00:00Z"),
  event_timestamp_ms: Date.parse("2026-12-11T12:00:05Z"),
  store: "APP_STORE",
  country_code: "ae",
  currency: "AED",
  price: 19.99,
  price_in_purchased_currency: 73.99,
  tax_percentage: 0.0476,
  commission_percentage: 0.15,
  transaction_id: "2000000123456789",
  original_transaction_id: "2000000000000001",
  cancel_reason: null,
  expiration_reason: null,
  is_family_share: false,
  subscriber_attributes: { $email: { value: "someone@example.com", updated_at_ms: 0 } },
};

describe("billingEventRow", () => {
  it("maps a RevenueCat event to the columns of platform_billing_events", () => {
    expect(billingEventRow(renewal)).toEqual({
      event_id: renewal.id,
      type: "RENEWAL",
      environment: "PRODUCTION",
      user_id: USER,
      plan: "tracking",
      billing_period: "year",
      original_transaction_id: "2000000000000001",
      product_id: "mtdrb_tracking_annual",
      new_product_id: null,
      store: "APP_STORE",
      country_code: "AE",
      currency: "AED",
      price: 19.99,
      price_in_purchased_currency: 73.99,
      tax_percentage: 0.0476,
      commission_percentage: 0.15,
      cancel_reason: null,
      expiration_reason: null,
      period_type: "NORMAL",
      purchased_at: "2026-12-11T12:00:00.000Z",
      expiration_at: "2027-12-11T12:00:00.000Z",
      event_at: "2026-12-11T12:00:05.000Z",
    });
  });

  it("never copies anything that is not a column (no subscriber attributes, emails or aliases)", () => {
    const row = billingEventRow(renewal)!;
    expect(JSON.stringify(row)).not.toContain("someone@example.com");
    expect(Object.keys(row)).not.toContain("subscriber_attributes");
    expect(Object.keys(row)).not.toContain("transaction_id");
  });

  it("stores nothing for a test event or an event without an id or a type", () => {
    expect(billingEventRow({ ...renewal, type: "TEST" })).toBeNull();
    expect(billingEventRow({ ...renewal, id: undefined })).toBeNull();
    expect(billingEventRow({ ...renewal, id: "  " })).toBeNull();
    expect(billingEventRow({ ...renewal, type: null })).toBeNull();
    expect(billingEventRow({ ...renewal, id: "x".repeat(201) })).toBeNull();
    expect(billingEventRow(null)).toBeNull();
    expect(billingEventRow("RENEWAL")).toBeNull();
  });

  it("keeps a refund's negative price, and a sandbox event marked as such", () => {
    const refund = billingEventRow({ ...renewal, type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT", price: -19.99 })!;
    expect(refund).toMatchObject({ type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT", price: -19.99 });
    expect(billingEventRow({ ...renewal, environment: "SANDBOX" })!.environment).toBe("SANDBOX");
    // Anything but PRODUCTION is stored as SANDBOX, so it can never count as money.
    expect(billingEventRow({ ...renewal, environment: undefined })!.environment).toBe("SANDBOX");
    expect(billingEventRow({ ...renewal, environment: "production" })!.environment).toBe("PRODUCTION");
  });

  it("keeps only a two-letter country, a Supabase user id, real numbers and fractions", () => {
    const row = billingEventRow({
      ...renewal,
      country_code: "UAE",
      app_user_id: "$RCAnonymousID:123",
      original_app_user_id: "$RCAnonymousID:456",
      price: "19.99",
      tax_percentage: 1.5,
      commission_percentage: Number.NaN,
      currency: "dollars",
    })!;
    expect(row).toMatchObject({
      country_code: null,
      user_id: null,
      price: null,
      tax_percentage: null,
      commission_percentage: null,
      currency: null,
    });
    expect(billingEventRow({ ...renewal, app_user_id: "$RCAnonymousID:1", original_app_user_id: USER })!.user_id).toBe(USER);
  });

  it("reads the plan from product_id, and has no period without a plan", () => {
    expect(billingEventRow({ ...renewal, product_id: "mtdrb_gym_month" })).toMatchObject({ plan: "gym", billing_period: "month" });
    expect(billingEventRow({ ...renewal, product_id: "mtdrb_go_pro_annual" })).toMatchObject({ plan: "trainer_pro", billing_period: "year" });
    expect(billingEventRow({ ...renewal, type: "TRANSFER", product_id: undefined })).toMatchObject({ plan: null, billing_period: null });
  });

  it("places an event without event_timestamp_ms at its purchase, else at the time given", () => {
    expect(billingEventRow({ ...renewal, event_timestamp_ms: undefined })!.event_at).toBe("2026-12-11T12:00:00.000Z");
    const bare = { id: "evt-1", type: "TRANSFER" };
    expect(billingEventRow(bare, NOW)!.event_at).toBe(NOW.toISOString());
    expect(billingEventRow({ ...bare, event_timestamp_ms: 9e20 }, NOW)!.event_at).toBe(NOW.toISOString());
  });
});

describe("storing App Store events", () => {
  const webhook = (event: Record<string, unknown>) => post("rc-secret-value", { api_version: "1.0", event });

  it("stores each webhook event once, before syncing, with the plan and period", async () => {
    const recordEvent = vi.fn(async () => undefined);
    const d = deps({ recordEvent });
    const res = await handleSync(webhook(renewal), d);
    expect(res.status).toBe(200);
    expect(recordEvent).toHaveBeenCalledTimes(1);
    expect(recordEvent).toHaveBeenCalledWith(expect.objectContaining({ event_id: renewal.id, plan: "tracking", billing_period: "year" }));
  });

  it("stores nothing for a test event, or on the app path", async () => {
    const recordEvent = vi.fn(async () => undefined);
    const d = deps({ recordEvent });
    await handleSync(webhook({ ...renewal, type: "TEST" }), d);
    await handleSync(post("Bearer good-jwt", { event: renewal }), d);
    expect(recordEvent).not.toHaveBeenCalled();
  });

  it("answers exactly as before when storing fails", async () => {
    const plain = await handleSync(webhook(renewal), deps());
    const d = deps({ recordEvent: vi.fn(async () => Promise.reject(new Error("db down"))) });
    const failed = await handleSync(webhook(renewal), d);
    expect(failed).toEqual(plain);
    expect(failed.status).toBe(200);
    expect(d.log).toHaveBeenCalledWith("could not store the billing event", expect.any(Error));
    expect(d.fetchSubscriber).toHaveBeenCalledWith(USER);
  });

  it("still asks RevenueCat to retry when the sync fails, and a retry stores the same event id again", async () => {
    const recordEvent = vi.fn(async () => undefined);
    const d = deps({ recordEvent, fetchSubscriber: vi.fn(async () => ({ ok: false as const, status: 503 })) });
    expect((await handleSync(webhook(renewal), d)).status).toBe(502);
    expect((await handleSync(webhook(renewal), d)).status).toBe(502);
    expect(recordEvent.mock.calls.map((call) => (call as unknown[])[0])).toEqual([
      expect.objectContaining({ event_id: renewal.id }),
      expect.objectContaining({ event_id: renewal.id }),
    ]);
  });

  it("stores nothing for a caller without the webhook secret", async () => {
    const recordEvent = vi.fn(async () => undefined);
    const d = deps({ recordEvent });
    expect((await handleSync(post("wrong-secret", { event: renewal }), d)).status).toBe(401);
    expect(recordEvent).not.toHaveBeenCalled();
  });
});
