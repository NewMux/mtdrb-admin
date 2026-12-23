import { describe, expect, it } from "vitest";
import {
  ACCESS_STATE_LABEL,
  ACCESS_STATE_TONE,
  KIND_LABEL,
  businessKind,
  businessNoun,
  computeGrantUntil,
  describeAuditEntry,
  formatRelativeDays,
  describeSource,
  hasPaddleHistory,
  isAppStoreManaged,
  isPaddleManaged,
  isPlatformAdminPath,
  isProTier,
  parseCustomerListQuery,
  parsePlatformAdminStatus,
  parseTenantListQuery,
  planLabel,
  planName,
  renewalLabel,
  serializeCustomerListQuery,
  serializeTenantListQuery,
  TENANT_FILTERS,
  trackingDetail,
  TRACKING_STATE_LABEL,
  validateGrantInput,
  type GrantInput,
} from "./platformAdmin";

describe("isPlatformAdminPath", () => {
  it("matches the console root and nested routes", () => {
    expect(isPlatformAdminPath("/superadmin")).toBe(true);
    expect(isPlatformAdminPath("/superadmin/")).toBe(true);
    expect(isPlatformAdminPath("/superadmin/tenants")).toBe(true);
    expect(isPlatformAdminPath("/superadmin/tenants/abc")).toBe(true);
  });

  it("respects the path-segment boundary", () => {
    expect(isPlatformAdminPath("/superadminfoo")).toBe(false);
    expect(isPlatformAdminPath("/superadmin-x/tenants")).toBe(false);
    expect(isPlatformAdminPath("/dashboard/superadmin")).toBe(false);
    expect(isPlatformAdminPath("/")).toBe(false);
  });

  it("is false for empty input", () => {
    expect(isPlatformAdminPath("")).toBe(false);
    expect(isPlatformAdminPath(null)).toBe(false);
    expect(isPlatformAdminPath(undefined)).toBe(false);
  });
});

describe("parsePlatformAdminStatus", () => {
  it("passes through only the two documented non-denied values", () => {
    expect(parsePlatformAdminStatus("ok")).toBe("ok");
    expect(parsePlatformAdminStatus("mfa_required")).toBe("mfa_required");
    expect(parsePlatformAdminStatus("not_admin")).toBe("not_admin");
  });

  it("fails closed on anything else, including truthy look-alikes", () => {
    for (const v of [true, 1, "OK", "ok ", {}, { total_members: 248 }, [], null, undefined]) {
      expect(parsePlatformAdminStatus(v)).toBe("not_admin");
    }
  });
});

describe("isProTier", () => {
  it("only pro and enterprise unlock Pro features", () => {
    expect(isProTier("pro")).toBe(true);
    expect(isProTier("enterprise")).toBe(true);
    expect(isProTier("starter")).toBe(false);
    expect(isProTier("demo")).toBe(false);
    expect(isProTier(null)).toBe(false);
  });
});

describe("computeGrantUntil", () => {
  const now = new Date("2026-10-19T10:00:00.000Z");

  it("adds preset durations to now", () => {
    expect(computeGrantUntil("30d", "", now).until).toBe("2026-11-18T10:00:00.000Z");
    expect(computeGrantUntil("14d", "", now).until).toBe("2026-11-02T10:00:00.000Z");
    expect(computeGrantUntil("1y", "", now).until).toBe("2027-10-19T10:00:00.000Z");
  });

  it("returns null for no expiry", () => {
    expect(computeGrantUntil("none", "", now)).toEqual({ until: null });
  });

  it("accepts a future custom date and runs it to the end of that local day", () => {
    const { until, error } = computeGrantUntil("custom", "2026-12-31", now);
    expect(error).toBeUndefined();
    const end = new Date(until as string);
    expect(end.getFullYear()).toBe(2026);
    expect(end.getMonth()).toBe(11);
    expect(end.getDate()).toBe(31);
    expect(end.getHours()).toBe(23);
  });

  it("rejects missing, malformed, impossible, past and too-distant custom dates", () => {
    expect(computeGrantUntil("custom", "", now).error).toMatch(/choose/i);
    expect(computeGrantUntil("custom", "31/12/2026", now).error).toMatch(/choose/i);
    expect(computeGrantUntil("custom", "2026-02-31", now).error).toMatch(/valid/i);
    expect(computeGrantUntil("custom", "2026-10-01", now).error).toMatch(/future/i);
    expect(computeGrantUntil("custom", "2040-01-01", now).error).toMatch(/5 years/);
  });
});

describe("validateGrantInput", () => {
  const now = new Date("2026-10-19T10:00:00.000Z");
  const base: GrantInput = {
    durationKey: "30d",
    customDate: "",
    reason: "Founding customer",
    confirmName: "",
    tenantName: "Iron Temple",
  };

  it("accepts a valid preset grant", () => {
    expect(validateGrantInput(base, now)).toEqual({});
  });

  it("requires a reason of 3 to 500 characters", () => {
    expect(validateGrantInput({ ...base, reason: "  a " }, now).reason).toBeDefined();
    expect(validateGrantInput({ ...base, reason: "x".repeat(501) }, now).reason).toBeDefined();
    expect(validateGrantInput({ ...base, reason: "abc" }, now).reason).toBeUndefined();
  });

  it("surfaces date problems under 'duration'", () => {
    expect(
      validateGrantInput({ ...base, durationKey: "custom", customDate: "2020-01-01" }, now).duration,
    ).toMatch(/future/);
  });

  it("requires the gym name to be typed for a no-expiry grant", () => {
    const noExpiry: GrantInput = { ...base, durationKey: "none" };
    expect(validateGrantInput(noExpiry, now).confirmName).toBeDefined();
    expect(validateGrantInput({ ...noExpiry, confirmName: "iron temple " }, now)).toEqual({});
    expect(validateGrantInput({ ...noExpiry, confirmName: "Other Gym" }, now).confirmName).toBeDefined();
  });

  it("does not demand the typed name for expiring grants", () => {
    expect(validateGrantInput({ ...base, confirmName: "" }, now).confirmName).toBeUndefined();
  });
});

describe("Paddle helpers", () => {
  const paddle = {
    status: "active",
    plan_tier: "pro",
    payment_provider: "paddle",
    trial_end: null,
    current_period_end: null,
  };
  const manual = { ...paddle, payment_provider: "manual" };

  it("treats a currently-entitled Paddle subscription as managed by Paddle", () => {
    expect(isPaddleManaged(paddle, "paid")).toBe(true);
    expect(isPaddleManaged(paddle, "trialing")).toBe(true);
  });

  it("does not block a lapsed or cancelled Paddle row, or any manual row", () => {
    expect(isPaddleManaged(paddle, "inactive")).toBe(false);
    expect(isPaddleManaged(manual, "complimentary")).toBe(false);
    expect(isPaddleManaged(null, "awaiting_activation")).toBe(false);
  });

  it("treats a live App Store subscription as managed by Apple, and names the source", () => {
    const apple = { ...paddle, payment_provider: "apple" };
    expect(isAppStoreManaged(apple, "paid")).toBe(true);
    expect(isAppStoreManaged(apple, "past_due")).toBe(true);
    expect(isAppStoreManaged(apple, "inactive")).toBe(false);
    expect(isAppStoreManaged(paddle, "paid")).toBe(false);
    expect(isPaddleManaged(apple, "paid")).toBe(false);
    expect(describeSource("apple")).toBe("App Store");
  });

  it("flags any Paddle history for the late-event warning", () => {
    expect(hasPaddleHistory(paddle)).toBe(true);
    expect(hasPaddleHistory(manual)).toBe(false);
    expect(hasPaddleHistory(null)).toBe(false);
  });
});

describe("formatRelativeDays", () => {
  const now = new Date("2026-10-19T10:00:00.000Z");
  it("describes past, present and future", () => {
    expect(formatRelativeDays("2026-10-19T12:00:00.000Z", now)).toBe("today");
    expect(formatRelativeDays("2026-10-24T10:00:00.000Z", now)).toBe("in 5 days");
    expect(formatRelativeDays("2026-10-20T10:00:00.000Z", now)).toBe("in 1 day");
    expect(formatRelativeDays("2026-10-16T10:00:00.000Z", now)).toBe("3 days ago");
    expect(formatRelativeDays(null, now)).toBe("—");
  });
});

describe("tenant list query <-> URL", () => {
  it("falls back to safe defaults for missing or hostile values", () => {
    expect(parseTenantListQuery(new URLSearchParams(""))).toEqual({
      q: "",
      filter: "all",
      sort: "created_desc",
      country: "",
      kind: "",
      page: 1,
    });
    const hostile = parseTenantListQuery(
      new URLSearchParams("filter=drop&sort=id;--&page=-3&q=" + "x".repeat(300)),
    );
    expect(hostile.filter).toBe("all");
    expect(hostile.sort).toBe("created_desc");
    expect(hostile.page).toBe(1);
    expect(hostile.q).toHaveLength(100);
    expect(parseTenantListQuery(new URLSearchParams("country=bahrain; drop")).country).toBe("");
    expect(parseTenantListQuery(new URLSearchParams("type=studio")).kind).toBe("");
  });

  it("round-trips, omitting defaults", () => {
    const query = {
      q: "iron", filter: "awaiting_activation", sort: "name_asc", country: "BH", kind: "trainer", page: 3,
    } as const;
    const params = serializeTenantListQuery(query);
    expect(params.toString()).toBe("q=iron&filter=awaiting_activation&sort=name_asc&country=BH&type=trainer&page=3");
    expect(parseTenantListQuery(params)).toEqual(query);
    expect(
      serializeTenantListQuery({ q: "", filter: "all", sort: "created_desc", country: "", kind: "", page: 1 }).toString(),
    ).toBe("");
  });

  it("reads the business type case-blind", () => {
    expect(parseTenantListQuery(new URLSearchParams("type=GYM")).kind).toBe("gym");
    expect(parseTenantListQuery(new URLSearchParams("type= trainer ")).kind).toBe("trainer");
  });

  it("normalises the country: lower case is upper-cased, 'none' is kept", () => {
    expect(parseTenantListQuery(new URLSearchParams("country=de")).country).toBe("DE");
    expect(parseTenantListQuery(new URLSearchParams("country=NONE")).country).toBe("none");
  });
});

describe("describeAuditEntry", () => {
  const base = {
    id: 1,
    created_at: "2026-10-19T10:00:00.000Z",
    actor_email: "owner@x.dev",
    tenant_id: "t1",
    tenant_name: "Iron Temple",
  };

  it("summarises a time-limited and a no-expiry grant", () => {
    const limited = describeAuditEntry({
      ...base,
      action: "grant_access",
      details: { reason: "Pilot", after: { plan_tier: "pro", current_period_end: "2026-12-01T12:00:00.000Z" } },
    });
    expect(limited.title).toMatch(/^Gave free access until /);
    expect(limited.detail).toBe("Pilot");

    const forever = describeAuditEntry({
      ...base,
      action: "grant_access",
      details: { reason: "Partner", after: { plan_tier: "enterprise", current_period_end: null } },
    });
    expect(forever.title).toBe("Gave free access with no end date");
  });

  it("names an older grant's limited tier", () => {
    const starter = describeAuditEntry({
      ...base,
      action: "grant_access",
      details: { reason: "Trial", after: { plan_tier: "starter", current_period_end: null } },
    });
    expect(starter.title).toBe("Gave free access (Starter) with no end date");
  });

  it("summarises revokes and notes", () => {
    expect(describeAuditEntry({ ...base, action: "revoke_access", details: { reason: "Pilot over" } })).toEqual({
      title: "Ended free access",
      detail: "Pilot over",
    });
    expect(describeAuditEntry({ ...base, action: "note", details: { note: "Called them" } })).toEqual({
      title: "Note",
      detail: "Called them",
    });
  });
  it("summarises actions on a business (gym or trainer)", () => {
    expect(describeAuditEntry({ ...base, action: "suspend_gym", details: { reason: "Chargeback", banned_users: 2 } })).toEqual({
      title: "Suspended (2 sign-ins blocked)",
      detail: "Chargeback",
    });
    expect(describeAuditEntry({ ...base, action: "suspend_gym", details: { banned_users: 1 } }).title).toBe(
      "Suspended (1 sign-in blocked)",
    );
    expect(describeAuditEntry({ ...base, action: "unsuspend_gym", details: { unbanned_users: 2, reason: "Paid" } })).toEqual({
      title: "Lifted suspension (2 sign-ins restored)",
      detail: "Paid",
    });
    expect(describeAuditEntry({ ...base, action: "delete_gym", details: { deleted_users: ["a@x.dev", "b@x.dev"], reason: "Closing" } })).toEqual({
      title: "Deleted the business and 2 accounts",
      detail: "Closing",
    });
    expect(describeAuditEntry({ ...base, action: "delete_gym", details: { deleted_users: [] } }).title).toBe(
      "Deleted the business",
    );
  });

  it("summarises user actions", () => {
    const d = { email: "sam@x.dev", reason: "Because" };
    expect(describeAuditEntry({ ...base, action: "ban_user", details: d }).title).toBe("Banned sam@x.dev");
    expect(describeAuditEntry({ ...base, action: "unban_user", details: d }).title).toBe("Unbanned sam@x.dev");
    expect(describeAuditEntry({ ...base, action: "reset_mfa", details: d }).title).toBe("Reset MFA for sam@x.dev");
    expect(describeAuditEntry({ ...base, action: "change_role", details: { ...d, from: "employee", to: "admin" } }).title).toBe(
      "Changed sam@x.dev from employee to admin",
    );
  });

  it("says who took over a deleted user's records", () => {
    const entry = describeAuditEntry({
      ...base,
      action: "delete_user",
      details: { email: "sam@x.dev", reason: "Left", reassigned_to: "boss@x.dev", reassigned: { pos_sales: 2, member_tasks: 3 } },
    });
    expect(entry.title).toBe("Deleted sam@x.dev");
    expect(entry.detail).toContain("5 records handed to boss@x.dev");
    expect(entry.detail).toContain("Left");
    expect(describeAuditEntry({ ...base, action: "delete_user", details: { email: "sam@x.dev", reassigned: {} } }).detail).toBeNull();
  });

  it("summarises a created gym", () => {
    expect(describeAuditEntry({ ...base, action: "create_gym", details: { admin_email: "sara@x.dev", reason: "Founding" } })).toEqual({
      title: "Created gym and invited sara@x.dev",
      detail: "Founding",
    });
    expect(describeAuditEntry({ ...base, action: "create_trainer", details: { admin_email: "coach@x.dev", country: "KW", reason: "Partner" } })).toEqual({
      title: "Created a trainer's business and invited coach@x.dev",
      detail: "Partner",
    });
  });

  it("never throws on an action it does not know", () => {
    expect(describeAuditEntry({ ...base, action: "future_thing" as never, details: {} })).toEqual({ title: "future_thing", detail: null });
  });
});

describe("suspended filter", () => {
  it("is offered and survives a URL round trip", () => {
    expect(TENANT_FILTERS.map((f) => f.value)).toContain("suspended");
    expect(parseTenantListQuery(new URLSearchParams("filter=suspended")).filter).toBe("suspended");
  });
});

describe("the past_due (payment issue) access state", () => {
  const paddle = { payment_provider: "paddle" } as Parameters<typeof isPaddleManaged>[0];
  const manual = { payment_provider: "manual" } as Parameters<typeof isPaddleManaged>[0];

  it("is still billed through Paddle, so the owner is not offered to overwrite it", () => {
    expect(isPaddleManaged(paddle, "past_due")).toBe(true);
    expect(isPaddleManaged(manual, "past_due")).toBe(false);
  });

  it("has a label, a colour and a list filter like every other state", () => {
    expect(ACCESS_STATE_LABEL.past_due).toBe("Payment issue");
    expect(ACCESS_STATE_TONE.past_due).toContain("amber");
    expect(TENANT_FILTERS.map((f) => f.value)).toContain("past_due");
  });

  it("every access state has a label, a tone and (except the derived ones) a filter", () => {
    const states = Object.keys(ACCESS_STATE_LABEL);
    expect(Object.keys(ACCESS_STATE_TONE).sort()).toEqual([...states].sort());
    for (const state of states) {
      expect(TENANT_FILTERS.map((f) => f.value)).toContain(state);
    }
  });
});


describe("labels for how MTDRB works now", () => {
  it("names each access state the way the console shows it", () => {
    expect(ACCESS_STATE_LABEL).toEqual({
      awaiting_activation: "Not subscribed",
      paid: "Paying",
      complimentary: "Free access",
      trialing: "Free trial",
      past_due: "Payment issue",
      inactive: "No access",
    });
  });

  it("reads a business's kind defensively", () => {
    expect(businessKind("trainer")).toBe("trainer");
    expect(businessKind("gym")).toBe("gym");
    expect(businessKind(undefined)).toBe("gym");
    expect(KIND_LABEL.trainer).toBe("Personal trainer");
    expect(businessNoun("trainer")).toBe("business");
    expect(businessNoun("gym")).toBe("gym");
    expect(planName("trainer")).toBe("MTDRB Go Pro");
    expect(planName("gym")).toBe("MTDRB Gym");
  });

  it("says who pays: App Store, legacy Paddle or free access", () => {
    expect(describeSource("apple")).toBe("App Store");
    expect(describeSource("paddle")).toBe("Paddle (legacy)");
    expect(describeSource("manual")).toBe("Free access");
    expect(describeSource(null)).toBe("—");
  });
});

describe("planLabel", () => {
  const sub = (patch: Record<string, unknown>) =>
    ({ status: "active", plan_tier: "pro", trial_end: null, current_period_end: null, ...patch }) as Parameters<
      typeof planLabel
    >[0];

  it("names App Store plans with their billing period", () => {
    expect(planLabel(sub({ payment_provider: "apple", app_plan: "gym", billing_period: "month" }), "gym")).toBe(
      "MTDRB Gym · monthly",
    );
    expect(planLabel(sub({ payment_provider: "apple", app_plan: "trainer_pro", billing_period: "year" }), "trainer")).toBe(
      "MTDRB Go Pro · yearly",
    );
    // an older row without the plan in its metadata: the business's kind decides
    expect(planLabel(sub({ payment_provider: "apple" }), "trainer")).toBe("MTDRB Go Pro · monthly");
  });

  it("names free access and legacy Paddle plans", () => {
    expect(planLabel(sub({ payment_provider: "manual" }), "gym")).toBe("Free MTDRB Gym");
    expect(planLabel(sub({ payment_provider: "manual" }), "trainer")).toBe("Free MTDRB Go Pro");
    expect(planLabel(sub({ payment_provider: "paddle", plan_tier: "starter" }), "gym")).toBe("Starter (Paddle)");
    expect(planLabel(null, "gym")).toBe("—");
  });
});

describe("renewalLabel", () => {
  const sub = (patch: Record<string, unknown>) =>
    ({ status: "active", plan_tier: "pro", trial_end: null, current_period_end: "2027-01-03T12:00:00.000Z", ...patch }) as Parameters<
      typeof renewalLabel
    >[0];

  it("renews an App Store plan, and ends one whose renewal was turned off", () => {
    expect(renewalLabel(sub({ payment_provider: "apple" }), "paid")).toMatch(/^Renews /);
    expect(renewalLabel(sub({ payment_provider: "apple" }), "trialing")).toMatch(/^First payment /);
    expect(
      renewalLabel(sub({ payment_provider: "apple", cancel_at: "2027-01-03T12:00:00.000Z", ends_at: "2027-01-03T12:00:00.000Z" }), "paid"),
    ).toMatch(/^Ends /);
    expect(renewalLabel(sub({ payment_provider: "apple" }), "past_due")).toBe("Renewal failed");
  });

  it("ends free access on its date, or never", () => {
    expect(renewalLabel(sub({ payment_provider: "manual" }), "complimentary")).toMatch(/^Ends /);
    expect(renewalLabel(sub({ payment_provider: "manual", current_period_end: null }), "complimentary")).toBe("No end date");
  });

  it("says nothing for a business without access", () => {
    expect(renewalLabel(sub({ payment_provider: "apple" }), "inactive")).toBe("—");
    expect(renewalLabel(null, "awaiting_activation")).toBe("—");
  });
});

describe("customers", () => {
  it("says when a tracker renews, ends or ended", () => {
    const base = { expires_at: null, free_until: null, free_active: null };
    expect(trackingDetail({ ...base, state: "subscribed", expires_at: "2027-03-01T00:00:00Z" })).toMatch(/^Renews /);
    expect(trackingDetail({ ...base, state: "trial", expires_at: "2027-03-01T00:00:00Z" })).toMatch(/^First payment /);
    expect(trackingDetail({ ...base, state: "trial", expires_at: "2027-03-01T00:00:00Z", cancel_at: "2027-03-01T00:00:00Z" })).toMatch(/^Ends /);
    expect(trackingDetail({ ...base, state: "subscribed", expires_at: "2027-03-01T00:00:00Z", cancel_at: "2027-03-01T00:00:00Z" })).toMatch(/^Ends /);
    expect(trackingDetail({ ...base, state: "free", free_until: "2027-01-12T00:00:00Z", free_active: true })).toMatch(/^Until /);
    expect(trackingDetail({ ...base, state: "free", free_active: true })).toBe("No end date");
    expect(trackingDetail({ ...base, state: "free", friend_until: "2027-01-12T00:00:00Z" })).toMatch(/^Friend days until /);
    // An old gift that ended says nothing about the days running now; one that still runs does.
    expect(trackingDetail({ ...base, state: "free", free_until: "2026-10-01T00:00:00Z", free_active: false, friend_until: "2027-01-12T00:00:00Z" })).toMatch(/^Friend days until /);
    expect(trackingDetail({ ...base, state: "free", free_active: true, friend_until: "2027-01-12T00:00:00Z" })).toBe("No end date");
    expect(trackingDetail({ ...base, state: "lapsed", expires_at: "2026-10-24T00:00:00Z" })).toMatch(/^Ended /);
    expect(trackingDetail({ ...base, state: "none" })).toBe("—");
  });

  it("labels every tracker state", () => {
    expect(TRACKING_STATE_LABEL).toEqual({
      subscribed: "Subscribed", trial: "Free trial", test: "Test purchase", free: "Free access", lapsed: "Ended", none: "No tracker",
    });
  });

  it("reads and writes the list's URL, dropping anything unknown", () => {
    const q = parseCustomerListQuery(new URLSearchParams("q=sara&filter=free&sort=email_asc&page=3"));
    expect(q).toEqual({ q: "sara", filter: "free", sort: "email_asc", page: 3 });
    expect(serializeCustomerListQuery(q).toString()).toBe("q=sara&filter=free&sort=email_asc&page=3");
    expect(parseCustomerListQuery(new URLSearchParams("filter=vip&sort=x&page=-2"))).toEqual({
      q: "", filter: "all", sort: "created_desc", page: 1,
    });
    expect(serializeCustomerListQuery({ q: "", filter: "all", sort: "created_desc", page: 1 }).toString()).toBe("");
  });

  it("describes free tracker access in the activity log", () => {
    const entry = (action: string, details: Record<string, unknown>) =>
      describeAuditEntry({
        id: 1, created_at: "2026-12-18T00:00:00Z", actor_email: "owner@x.dev", action: action as never,
        tenant_id: null, tenant_name: null, details: details as never,
      });
    expect(entry("grant_tracking", { email: "sara@x.dev", until: "2027-01-12T00:00:00Z", reason: "Partner" }).title).toMatch(
      /^Gave free personal tracker for sara@x.dev until /,
    );
    expect(entry("grant_tracking", { email: "sara@x.dev", until: null, had_free_access: true }).title).toBe(
      "Changed free personal tracker for sara@x.dev with no end date",
    );
    expect(entry("revoke_tracking", { email: "sara@x.dev", reason: "Done" })).toEqual({
      title: "Ended free personal tracker for sara@x.dev",
      detail: "Done",
    });
  });
});
