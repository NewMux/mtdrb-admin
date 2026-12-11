import { describe, expect, it, vi } from "vitest";
import {
  decideWrite,
  desiredSubscription,
  eventUserIds,
  handleSync,
  rowIsLive,
  sameSecret,
  type DesiredRow,
  type StoredRow,
  type SyncDeps,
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

function deps(overrides: Partial<SyncDeps> = {}): SyncDeps & { written: DesiredRow[] } {
  const written: DesiredRow[] = [];
  return {
    written,
    webhookAuth: "rc-secret-value",
    entitlementId: "pro",
    acceptSandbox: true,
    getUserId: vi.fn(async (token: string) => (token === "good-jwt" ? USER : null)),
    rateLimit: vi.fn(async () => true),
    fetchSubscriber: vi.fn(async () => ({ ok: true as const, subscriber: subscriber({ expires_date: future }) })),
    findTrainerTenant: vi.fn(async () => TENANT),
    loadRow: vi.fn(async () => null),
    writeRow: vi.fn(async (_tenant: string, row: DesiredRow) => {
      written.push(row);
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
        subscriptions: { mtdrb_go_pro_annual: { period_type: "normal", price: { amount: 119.99, currency: "USD" } } },
      },
    };
    const row = desiredSubscription(raw, "pro", USER, NOW)!;
    expect(row.amount).toBe(9.999);
    expect(row.metadata).toMatchObject({ billing_period: "year", list_price: 119.99 });
  });

  it("maps an introductory free trial to trialing", () => {
    const row = desiredSubscription(subscriber({ expires_date: future }, { period_type: "TRIAL" }), "pro", USER, NOW)!;
    expect(row.status).toBe("trialing");
    expect(row.trial_end).toBe(new Date(future).toISOString());
    expect(rowIsLive(row, NOW)).toBe(true);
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

  it("never overwrites a live Paddle subscription or manual grant", () => {
    expect(decideWrite(row({ payment_provider: "paddle" }), live, NOW)).toBe("other_provider");
    expect(decideWrite(row({ payment_provider: "manual", current_period_end: null }), live, NOW)).toBe("other_provider");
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
    expect(JSON.parse(res.body!)).toEqual({ ok: true, state: "written", entitled: true });
    expect(d.fetchSubscriber).toHaveBeenCalledWith(USER);
    expect(d.written[0].status).toBe("active");
  });

  it("does nothing for a login without a trainer workspace", async () => {
    const d = deps({ findTrainerTenant: vi.fn(async () => null) });
    const res = await handleSync(post("Bearer good-jwt"), d);
    expect(JSON.parse(res.body!)).toEqual({ ok: true, state: "no_workspace", entitled: false });
    expect(d.fetchSubscriber).not.toHaveBeenCalled();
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
  });

  it("never lets the webhook secret double as a bearer token for someone else", async () => {
    const d = deps();
    const res = await handleSync(post("Bearer rc-secret-value"), d);
    expect(res.status).toBe(401);
  });
});
