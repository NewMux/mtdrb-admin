import { describe, expect, it, vi } from "vitest";
import { mockInviteBusiness, mockPlatformRpc } from "./platformAdminMock";
import { arr, costsMonthly, mrr, mrrAgo, recentTotals, utcDayAgo, weekStartOf } from "../utils/platformMetrics";
import type {
  PlanKey,
  PlatformGrowth,
  PlatformMoney,
  PlatformToday,
} from "../types/platformAdmin";

// The API wrappers' client answers from the demo backend, so the last test checks
// that every new payload passes their validation. Each module copy gets its own state.
vi.mock("../supabaseClient", () => ({
  supabase: {
    rpc: async (name: string, args?: Record<string, unknown>) =>
      (await import("./platformAdminMock")).mockPlatformRpc(name, args),
  },
}));

const rpc = (name: string, args: Record<string, unknown> = {}) => {
  const res = mockPlatformRpc(name, args);
  if (!res) throw new Error("not a platform rpc");
  return res;
};
const detail = (id: string) => rpc("platform_tenant_detail", { p_tenant_id: id }).data as {
  suspension: unknown;
  staff: Array<{ user_id: string; email: string; role: string; banned: boolean }>;
  audit: Array<{ action: string }>;
};
const list = (filter = "all") =>
  (rpc("platform_list_tenants", { p_filter: filter, p_limit: 100 }).data as { total: number; rows: Array<{ id: string; suspended: boolean }> });

describe("mock platform controls mirror the database rules", () => {
  it("suspend → listed as suspended → unsuspend", () => {
    expect(rpc("platform_suspend_gym", { p_tenant_id: "demo-t-2", p_reason: "ab" }).error?.code).toBe("22023");
    expect(rpc("platform_suspend_gym", { p_tenant_id: "demo-t-2", p_reason: "chargeback" }).error).toBeNull();
    expect(rpc("platform_suspend_gym", { p_tenant_id: "demo-t-2", p_reason: "chargeback" }).error?.code).toBe("55000");

    expect(detail("demo-t-2").suspension).toMatchObject({ reason: "chargeback" });
    expect(detail("demo-t-2").staff.every((s) => s.banned)).toBe(true);
    expect(list("suspended").rows.map((r) => r.id)).toEqual(["demo-t-2"]);
    expect(list().rows.find((r) => r.id === "demo-t-2")?.suspended).toBe(true);

    const [admin] = detail("demo-t-2").staff;
    expect(rpc("platform_unban_user", { p_user_id: admin.user_id, p_reason: "long enough" }).error?.message).toMatch(/unsuspend the gym/);

    expect(rpc("platform_unsuspend_gym", { p_tenant_id: "demo-t-2", p_reason: "paid up" }).error).toBeNull();
    expect(detail("demo-t-2").suspension).toBeNull();
    expect(detail("demo-t-2").audit.map((a) => a.action)).toEqual(expect.arrayContaining(["suspend_gym", "unsuspend_gym"]));
  });

  it("bans, unbans and resets MFA with the database's refusals", () => {
    const [, staff] = detail("demo-t-4").staff;
    expect(rpc("platform_ban_user", { p_user_id: staff.user_id, p_reason: "abusive" }).error).toBeNull();
    expect(rpc("platform_ban_user", { p_user_id: staff.user_id, p_reason: "abusive" }).error?.code).toBe("55000");
    expect(detail("demo-t-4").staff[1].banned).toBe(true);
    expect(rpc("platform_unban_user", { p_user_id: staff.user_id, p_reason: "sorry" }).error).toBeNull();
    expect(rpc("platform_unban_user", { p_user_id: staff.user_id, p_reason: "sorry" }).error?.code).toBe("55000");

    expect(rpc("platform_reset_user_mfa", { p_user_id: staff.user_id, p_reason: "lost phone" }).error).toBeNull();
    expect(rpc("platform_reset_user_mfa", { p_user_id: staff.user_id, p_reason: "lost phone" }).error?.message).toMatch(/no MFA/);
    expect(rpc("platform_ban_user", { p_user_id: "nobody", p_reason: "abusive" }).error?.code).toBe("P0002");
  });

  it("changes roles but never demotes the last admin, and rejects platform roles", () => {
    const [admin, staff] = detail("demo-t-5").staff;
    const base = { p_tenant_id: "demo-t-5", p_reason: "reorg" };
    expect(rpc("platform_change_user_role", { ...base, p_user_id: staff.user_id, p_role: "superadmin" }).error?.message).toBe("Unknown role");
    expect(rpc("platform_change_user_role", { ...base, p_user_id: staff.user_id, p_role: "employee" }).error?.code).toBe("55000");
    expect(rpc("platform_change_user_role", { ...base, p_user_id: admin.user_id, p_role: "trainer" }).error?.message).toMatch(/last admin/);
    expect(rpc("platform_change_user_role", { ...base, p_user_id: staff.user_id, p_role: "admin" }).error).toBeNull();
    expect(rpc("platform_change_user_role", { ...base, p_user_id: admin.user_id, p_role: "trainer" }).error).toBeNull();
    expect(detail("demo-t-5").staff.map((s) => s.role)).toEqual(["trainer", "admin"]);
  });

  it("deletes a user only with the right email and never the only admin", () => {
    const [admin, staff] = detail("demo-t-6").staff;
    expect(rpc("platform_delete_user", { p_user_id: staff.user_id, p_confirm_email: "wrong@x.dev", p_reason: "left" }).error?.message).toMatch(/confirmation email/);
    expect(rpc("platform_delete_user", { p_user_id: admin.user_id, p_confirm_email: admin.email, p_reason: "left" }).error?.message).toMatch(/only admin/);
    expect(rpc("platform_delete_user", { p_user_id: staff.user_id, p_confirm_email: staff.email.toUpperCase(), p_reason: "left" }).error).toBeNull();
    expect(detail("demo-t-6").staff).toHaveLength(1);
  });

  it("deletes a gym only with its exact name and not while Paddle bills it", () => {
    expect(rpc("platform_delete_gym", { p_tenant_id: "demo-t-3", p_confirm_name: "my gym", p_reason: "cleanup" }).error?.message).toMatch(/confirmation name/);
    expect(rpc("platform_delete_gym", { p_tenant_id: "demo-t-4", p_confirm_name: "Pulse Athletics", p_reason: "cleanup" }).error?.message).toMatch(/Paddle/);
    expect(rpc("platform_delete_gym", { p_tenant_id: "demo-t-3", p_confirm_name: "My Gym", p_reason: "cleanup", p_delete_users: true }).error).toBeNull();
    expect(rpc("platform_tenant_detail", { p_tenant_id: "demo-t-3" }).error?.code).toBe("P0002");
    expect(list().rows.some((r) => r.id === "demo-t-3")).toBe(false);
  });

  it("still fails closed on an unknown platform call", () => {
    expect(rpc("platform_make_me_god").error?.code).toBe("MOCK");
  });
});

describe("mock invite (platform-invite-gym)", () => {
  const body = { gymName: "Fresh Gym", adminEmail: "New.Admin@Fresh.example", planTier: "pro", until: "2099-01-01T00:00:00.000Z", reason: "Founding" };

  it("creates a gym with complimentary access and both audit rows", () => {
    const r = mockInviteBusiness(body) as { data: { tenantId: string; email: string } | null; error: unknown };
    expect(r.error).toBeNull();
    expect(r.data?.email).toBe("new.admin@fresh.example");
    const d = rpc("platform_tenant_detail", { p_tenant_id: r.data?.tenantId }).data as {
      access_state: string; tenant: { name: string }; audit: Array<{ action: string }>;
    };
    expect(d.tenant.name).toBe("Fresh Gym");
    expect(d.access_state).toBe("complimentary");
    expect(d.audit.map((a) => a.action)).toEqual(expect.arrayContaining(["create_gym", "grant_access"]));
  });

  it("refuses an email that already has an account, with the service's message", async () => {
    const r = mockInviteBusiness({ ...body, adminEmail: "NEW.ADMIN@fresh.example" }) as { error: { context: { status: number; json: () => Promise<{ error: string }> } } };
    expect(r.error.context.status).toBe(409);
    expect((await r.error.context.json()).error).toMatch(/already has an account/);
  });

  it("validates input", () => {
    for (const patch of [{ gymName: " " }, { adminEmail: "nope" }, { planTier: "gold" }, { reason: "ab" }]) {
      expect((mockInviteBusiness({ ...body, ...patch }) as { error: unknown }).error).not.toBeNull();
    }
  });

  it("creates a personal trainer's business in a Gulf country, with free access and both audit rows", () => {
    const trainer = { kind: "trainer", name: "Coach Sara", country: "kw", adminEmail: "sara@coach.example", planTier: "pro", until: "2099-01-01T00:00:00.000Z", reason: "Partner" };
    const r = mockInviteBusiness(trainer) as { data: { tenantId: string } | null; error: unknown };
    expect(r.error).toBeNull();
    const d = rpc("platform_tenant_detail", { p_tenant_id: r.data?.tenantId }).data as {
      access_state: string; tenant: { kind: string }; audit: Array<{ action: string }>;
    };
    expect(d.tenant.kind).toBe("trainer");
    expect(d.access_state).toBe("complimentary");
    expect(d.audit.map((a) => a.action)).toEqual(expect.arrayContaining(["create_trainer", "grant_access"]));
    for (const patch of [{ country: "EG" }, { country: undefined }, { name: " " }, { name: undefined, gymName: "Coach" }]) {
      expect((mockInviteBusiness({ ...trainer, adminEmail: "other@coach.example", ...patch }) as { error: unknown }).error).not.toBeNull();
    }
  });
});

describe("mock customers", () => {
  type List = { total: number; counts: Record<string, number>; rows: Array<{ user_id: string; email: string; tracking: { state: string } }> };
  const list = (args: Record<string, unknown> = {}) => rpc("platform_list_customers", args).data as List;
  const detail = (id: string) =>
    rpc("platform_customer_detail", { p_user_id: id }).data as {
      tracking: { state: string; free_access: { until: string | null } | null };
      audit: Array<{ action: string }>;
      customer: { banned: boolean };
    };

  it("lists every customer with their tracker, and counts per state", () => {
    const all = list();
    expect(all.total).toBe(all.rows.length);
    expect(all.counts.all).toBe(all.total);
    expect(new Set(all.rows.map((r) => r.tracking.state))).toEqual(new Set(["subscribed", "trial", "free", "test", "lapsed", "none"]));
    expect(list({ p_filter: "free" }).rows.every((r) => r.tracking.state === "free")).toBe(true);
    expect(list({ p_search: "NOORA" }).rows.map((r) => r.email)).toEqual(["noora.k@mail.example"]);
    expect(rpc("platform_list_customers", { p_filter: "vip" }).error).not.toBeNull();
  });

  it("gives, changes and ends free tracker access, with the activity", () => {
    expect(rpc("platform_grant_tracking", { p_user_id: "demo-c-7", p_until: null, p_reason: "Partner" }).error).toBeNull();
    expect(detail("demo-c-7").tracking.state).toBe("free");
    expect(rpc("platform_revoke_tracking", { p_user_id: "demo-c-7", p_reason: "Done" }).error).toBeNull();
    expect(detail("demo-c-7").tracking.state).toBe("none");
    expect(detail("demo-c-7").audit.map((a) => a.action)).toEqual(["revoke_tracking", "grant_tracking"]);
    expect(rpc("platform_revoke_tracking", { p_user_id: "demo-c-7", p_reason: "Again" }).error?.code).toBe("55000");
  });

  it("never gives free access over an App Store purchase", () => {
    const r = rpc("platform_grant_tracking", { p_user_id: "demo-c-1", p_until: null, p_reason: "Nope" });
    expect(r.error?.message).toMatch(/through the App Store/);
  });

  it("bans and unbans a customer, who has no business", () => {
    expect(rpc("platform_ban_user", { p_user_id: "demo-c-5", p_reason: "Spam" }).error).toBeNull();
    expect(detail("demo-c-5").customer.banned).toBe(true);
    expect(list({ p_filter: "banned" }).rows.map((r) => r.user_id)).toContain("demo-c-5");
    expect(rpc("platform_unban_user", { p_user_id: "demo-c-5", p_reason: "Sorted" }).error).toBeNull();
    expect(detail("demo-c-5").audit.map((a) => a.action)).toEqual(["unban_user", "ban_user"]);
  });
});

describe("mock owner dashboard (platform_money, platform_growth, platform_today)", () => {
  type MockModule = typeof import("./platformAdminMock");
  const PLANS: PlanKey[] = ["gym_month", "gym_year", "trainer_month", "trainer_year", "tracker_month", "tracker"];
  /** A fresh copy of the demo backend: the tests above change its businesses. */
  const fresh = async (): Promise<MockModule> => {
    vi.resetModules();
    return import("./platformAdminMock");
  };
  const call = (m: MockModule, name: string, args: Record<string, unknown> = {}) => {
    const res = m.mockPlatformRpc(name, args);
    if (!res) throw new Error("not a platform rpc");
    return res;
  };
  const money = (m: MockModule, days = 30) => call(m, "platform_money", { p_days: days }).data as PlatformMoney;
  const growth = (m: MockModule, days = 30) => call(m, "platform_growth", { p_days: days }).data as PlatformGrowth;
  const today = (m: MockModule) => call(m, "platform_today").data as PlatformToday;
  const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

  it("money: the mockup's plans, MRR, 30-day totals and running costs", async () => {
    const data = money(await fresh());
    expect(data.days).toBe(30);
    expect(data.plans).toEqual({ gym_month: 15, gym_year: 3, trainer_month: 64, trainer_year: 41, tracker_month: 150, tracker: 80 });
    expect(mrr(data.plans)).toBe(2794.61);
    expect(arr(mrr(data.plans))).toBe(33535.32);
    expect(data.paying).toEqual({ businesses: 123, customers: 230 });
    expect(data.totals).toEqual({
      billed: 3465.18, commission: 514.08, tax: 217.08, proceeds: 2696.04, refunds_count: 2, refunds_amount: -37.98,
    });
    expect(data.costs.map((c) => c.name)).toEqual([
      "Apple Developer Program", "Supabase Pro", "Vercel Pro", "Resend", "mtdrb.net domain",
    ]);
    expect(costsMonthly(data.costs)).toBe(54.5);
    expect(data.coming_up.free_ending).toBe(1);
  });

  it("money: a year of daily snapshots rising to today's counts, and the window asked for", async () => {
    const m = await fresh();
    const year = money(m, 365).snapshots;
    expect(year).toHaveLength(366);
    expect(year[0].day).toBe(utcDayAgo(365));
    const last = year[year.length - 1];
    expect(last.day).toBe(utcDayAgo(0));
    expect(PLANS.map((p) => last[p])).toEqual([15, 3, 64, 41, 150, 80]);
    for (let i = 1; i < year.length; i++) {
      expect(year[i].day > year[i - 1].day).toBe(true);
      for (const p of PLANS) expect(year[i][p]).toBeGreaterThanOrEqual(year[i - 1][p]);
      expect(year[i].paying_businesses).toBe(year[i].gym_month + year[i].gym_year + year[i].trainer_month + year[i].trainer_year);
      expect(year[i].paying_customers).toBe(year[i].tracker_month + year[i].tracker);
    }
    expect(last.active_people_7d).toBe(2940);
    expect(year[year.length - 8].active_people_7d).toBe(2797);

    const month = money(m, 30).snapshots;
    expect(month).toHaveLength(31);
    expect(month[0].day).toBe(utcDayAgo(30));
    expect(mrrAgo(month, 30)).toBeLessThan(2794.61);
    expect(money(m, 7).snapshots).toHaveLength(8);
  });

  it("money: each plan's weekly gained, came back and lost add up to the change in the snapshots", async () => {
    const data = money(await fresh(), 90);
    const weeks = [...new Set(data.movements.map((x) => x.week_start))].sort();
    expect(weeks.every((w) => weekStartOf(w) === w)).toBe(true);
    const from = weeks[1];
    const dayBefore = data.snapshots.find((s) => s.day === plusDays(from, -1));
    const last = data.snapshots[data.snapshots.length - 1];
    expect(dayBefore).toBeDefined();
    for (const p of PLANS) {
      const net = data.movements
        .filter((x) => x.plan_key === p && x.week_start >= from)
        .reduce((n, x) => n + x.gained + x.came_back - x.lost, 0);
      expect(net).toBe(last[p] - (dayBefore ? dayBefore[p] : 0));
    }
    expect(data.movements.every((x) => x.gained >= 0 && x.came_back >= 0 && x.lost >= 0)).toBe(true);
  });

  it("money: recent covers min(range, 30) days, every plan, and adds up to the change in the snapshots over those days", async () => {
    const m = await fresh();
    for (const days of [7, 30, 90, 365]) {
      const data = money(m, days);
      expect(data.recent.days).toBe(Math.min(days, 30));
      expect(Object.keys(data.recent.by_plan).sort()).toEqual([...PLANS].sort());
      const start = data.snapshots.find((s) => s.day === utcDayAgo(data.recent.days));
      const last = data.snapshots[data.snapshots.length - 1];
      expect(start).toBeDefined();
      for (const p of PLANS) {
        const r = data.recent.by_plan[p];
        expect(r.gained >= 0 && r.came_back >= 0 && r.lost >= 0).toBe(true);
        expect(r.gained + r.came_back - r.lost).toBe(last[p] - (start ? start[p] : 0));
      }
    }
    // The 90-day range's recent is the 30-day one.
    expect(money(m, 90).recent).toEqual(money(m, 30).recent);
    expect(recentTotals(money(m, 30).recent).net).toBeGreaterThan(0);
  });

  it("money: countries add up to the plans; the latest events include a test purchase and a refund", async () => {
    const data = money(await fresh());
    expect(data.by_country.map((r) => r.country_code)).toEqual(["SA", "AE", "KW", "BH", "QA", "OM"]);
    for (const p of PLANS) expect(data.by_country.reduce((n, r) => n + r[p], 0)).toBe(data.plans[p]);

    const events = data.recent_events;
    expect(events).toHaveLength(20);
    expect(events.every((e, i) => i === 0 || e.event_at <= events[i - 1].event_at)).toBe(true);
    expect(events.some((e) => e.environment === "SANDBOX")).toBe(true);
    const refund = events.find((e) => e.type === "CANCELLATION" && e.cancel_reason === "CUSTOMER_SUPPORT");
    expect(refund?.price).toBeLessThan(0);
    expect(events.some((e) => e.trial)).toBe(true);
    for (const e of events) {
      if (e.who_kind === "customer") expect(e.who_name).toBeNull();
      else expect(e.who_name).toBeTruthy();
      // A free trial's start is an event that bills nothing.
      if (e.trial) expect(e.price ?? 0).toBe(0);
      else if (e.price !== null) expect(Math.abs(e.proceeds ?? 0)).toBeLessThan(Math.abs(e.price));
    }
    // A business the demo knows links to its page.
    const lagoon = events.find((e) => e.type === "BILLING_ISSUE");
    expect(lagoon?.tenant_id).toBe("demo-t-12");
  });

  it("growth: the mockup's sign-ups, funnels and activity over 30 days", async () => {
    const data = growth(await fresh());
    expect(data.signups_daily).toHaveLength(30);
    expect(data.signups_daily[29].day).toBe(utcDayAgo(0));
    const total = (k: "customers" | "trainers" | "gyms") => data.signups_daily.reduce((n, d) => n + d[k], 0);
    expect([total("customers"), total("trainers"), total("gyms")]).toEqual([1190, 72, 22]);
    expect(data.previous_total).toBeGreaterThan(0);
    expect(data.business_funnel.gym).toEqual({ signed_up: 22, confirmed: 20, first_member: 15, subscribed: 9 });
    expect(data.business_funnel.trainer).toEqual({ signed_up: 72, confirmed: 61, first_member: 48, subscribed: 20 });
    expect(data.customer_funnel).toEqual({ signed_up: 1190, confirmed: 1071, active_week1: 702, linked: 388, bought_tracker: 86 });
    expect(data.by_country.reduce((n, r) => n + r.businesses, 0)).toBe(94);
    expect(data.by_country.reduce((n, r) => n + r.subscribed, 0)).toBe(29);
    expect(data.active_people_7d).toEqual([2940, 2797]);
    expect(data.activity.no_shows).toEqual([47, 52]);
    expect(data.active_weekly.length).toBeGreaterThanOrEqual(4);

    expect(data.cohorts).toHaveLength(8);
    expect(data.cohorts[7].weeks.every((w) => w === null)).toBe(true); // this week hasn't ended
    expect(data.cohorts[0].weeks[0]).toEqual(expect.any(Number));
    for (const c of data.cohorts) {
      for (const w of c.weeks) if (w !== null) expect(Number.isInteger(w) && w >= 0 && w <= 100).toBe(true);
    }
  });

  it("refuses a range other than 7, 30, 90 or 365", async () => {
    const m = await fresh();
    for (const name of ["platform_money", "platform_growth"]) {
      for (const p_days of [14, 0, undefined]) expect(call(m, name, { p_days }).error?.code).toBe("22023");
    }
    for (const days of [7, 30, 90, 365]) {
      expect(growth(m, days).signups_daily).toHaveLength(days);
      expect(money(m, days).snapshots).toHaveLength(days + 1);
    }
  });

  it("today: six items, urgent first then oldest, on the demo businesses", async () => {
    const m = await fresh();
    const data = today(m);
    expect(data.items.map((i) => i.key)).toEqual([
      "crash:demo-p-1",
      "function:attendance-ingest",
      "stuck:demo-t-3",
      "stuck:demo-t-2",
      "payment:demo-t-12",
      "ending:demo-t-6",
    ]);
    expect(data.items.map((i) => i.urgency)).toEqual(["urgent", "urgent", "today", "today", "today", "today"]);
    expect(data.items.map((i) => i.kind)).toEqual(["crash", "function", "stuck", "stuck", "payment", "ending"]);
    expect(data.items[0]).toMatchObject({
      title: "A page in MTDRB Go does not open: /(client)/book",
      detail: "12 reports today and yesterday, newest version 1.0.0 (15). undefined is not an object (evaluating 'e.ends_at')",
    });
    expect(data.headline.open_items).toBe(6);
    expect(data.headline.paying).toBe(money(m).paying.businesses);
    for (const item of data.items.filter((i) => i.tenant_id)) {
      expect(call(m, "platform_tenant_detail", { p_tenant_id: item.tenant_id }).error).toBeNull();
    }
    expect(data.hidden).toEqual([]);
    expect(data.health.functions.map((f) => f.name)).toEqual(
      expect.arrayContaining([
        "apple-subscription-sync", "attendance-ingest", "calendar-feed", "delete-account", "invite-staff", "member-automations", "mtdrb-mcp",
        "platform-alerts", "platform-delete-business", "platform-invite-gym", "push-send",
      ]),
    );
    expect(data.health.site_days).toHaveLength(30);
    expect(data.health.alerts_sent).toHaveLength(10);
    // Email sign-ups from 24 hours to 1 hour ago: some of the new accounts.
    expect(data.health.signup_emails.signed_up_24h).toBeLessThanOrEqual(data.headline.new_accounts_24h);
    expect(data.health.signup_emails.confirmed_within_hour).toBeLessThanOrEqual(data.health.signup_emails.signed_up_24h);
  });

  it("today: hiding takes an item off for 7 days and lists it; unhiding brings it back; both are audited", async () => {
    const m = await fresh();
    expect(call(m, "platform_hide_today_item", { p_key: "stuck:demo-t-3" }).error).toBeNull();
    let data = today(m);
    expect(data.items.map((i) => i.key)).not.toContain("stuck:demo-t-3");
    expect(data.headline.open_items).toBe(5);
    expect(data.hidden).toEqual([{ key: "stuck:demo-t-3", title: "My Gym hasn't subscribed", hidden_until: expect.any(String) }]);
    const days = (Date.parse(data.hidden[0].hidden_until) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThanOrEqual(7);
    expect(data.health.recent_changes[0]).toMatchObject({ action: "hide_item", details: { key: "stuck:demo-t-3" } });

    expect(call(m, "platform_unhide_today_item", { p_key: "stuck:demo-t-3" }).error).toBeNull();
    data = today(m);
    expect(data.items.map((i) => i.key)).toContain("stuck:demo-t-3");
    expect(data.hidden).toEqual([]);
    expect(data.health.recent_changes[0]).toMatchObject({ action: "unhide_item", details: { key: "stuck:demo-t-3" } });

    for (const p_key of ["bogus", "stuck:", "other:abc", "stuck:a b"]) {
      expect(call(m, "platform_hide_today_item", { p_key }).error?.code).toBe("22023");
    }
  });

  it("today: an item goes away once its cause does", async () => {
    const m = await fresh();
    expect(call(m, "platform_grant_access", { p_tenant_id: "demo-t-2", p_plan_tier: "pro", p_until: null, p_reason: "Founding gym" }).error).toBeNull();
    expect(today(m).items.map((i) => i.key)).not.toContain("stuck:demo-t-2");
  });

  it("costs: add, change and delete, audited, with the database's refusals", async () => {
    const m = await fresh();
    const added = call(m, "platform_save_cost", { p_id: null, p_name: "  Sentry  ", p_amount: 26, p_period: "month" });
    expect(added.error).toBeNull();
    const id = added.data as string;
    expect(money(m).costs).toContainEqual({ id, name: "Sentry", amount: 26, period: "month" });

    expect(call(m, "platform_save_cost", { p_id: id, p_name: "Sentry Team", p_amount: 312, p_period: "year" }).data).toBe(id);
    expect(money(m).costs.find((c) => c.id === id)).toEqual({ id, name: "Sentry Team", amount: 312, period: "year" });

    expect(call(m, "platform_save_cost", { p_id: null, p_name: " ", p_amount: 1, p_period: "month" }).error).not.toBeNull();
    expect(call(m, "platform_save_cost", { p_id: null, p_name: "X", p_amount: -1, p_period: "month" }).error).not.toBeNull();
    expect(call(m, "platform_save_cost", { p_id: null, p_name: "X", p_amount: 1, p_period: "week" }).error?.code).toBe("22023");
    expect(call(m, "platform_save_cost", { p_id: "nope", p_name: "X", p_amount: 1, p_period: "month" }).error?.code).toBe("P0002");

    expect(call(m, "platform_delete_cost", { p_id: id }).error).toBeNull();
    expect(money(m).costs.some((c) => c.id === id)).toBe(false);
    expect(call(m, "platform_delete_cost", { p_id: id }).error?.code).toBe("P0002");
    expect(today(m).health.recent_changes.slice(0, 3).map((a) => a.action)).toEqual(["delete_cost", "save_cost", "save_cost"]);
  });

  it("the API wrappers accept every new payload", async () => {
    await fresh();
    const api = await import("../api/platformAdmin");
    expect((await api.fetchMoney(30)).plans.tracker_month).toBe(150);
    expect((await api.fetchGrowth(7)).signups_daily).toHaveLength(7);
    expect((await api.fetchToday()).items).toHaveLength(6);
    const id = await api.saveCost({ name: "Sentry", amount: 26, period: "month" });
    expect(typeof id).toBe("string");
    await api.deleteCost(id);
    await api.hideTodayItem("function:attendance-ingest");
    expect((await api.fetchToday()).hidden.map((h) => h.key)).toEqual(["function:attendance-ingest"]);
    await api.unhideTodayItem("function:attendance-ingest");
    await expect(api.fetchMoney(14 as 30)).rejects.toThrow(/p_days/);
    await expect(api.hideTodayItem("bogus")).rejects.toThrow();
  });
});
