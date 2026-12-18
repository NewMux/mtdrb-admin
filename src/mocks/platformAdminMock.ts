/**
 * Dev-only stand-in for the platform_* RPCs, used by the mock Supabase client
 * (credential-free `npm run dev`). It is an in-memory model so the console is
 * fully clickable: grants, revokes and notes change what the lists show.
 *
 * Production builds never include this file (IS_MOCK_MODE is a build-time
 * constant); scripts/check-dist-no-mock.mjs enforces that.
 */

import { demoAccountWithoutBusiness, isDemoCustomer } from "./oauthMock";

interface MockSubscription {
  status: string;
  plan_tier: string;
  payment_provider: string;
  payment_reference: string | null;
  amount: number;
  currency: string;
  trial_end: string | null;
  current_period_end: string | null;
  /** While status is past_due: access continues until this time. */
  grace_until?: string | null;
  /** App Store rows: what apple-subscription-sync keeps in metadata. */
  app_plan?: "gym" | "trainer_pro";
  billing_period?: "month" | "year";
  /** Bought in Apple's sandbox (TestFlight, App Review). */
  sandbox?: boolean;
  product_id?: string;
  /** Renewal turned off: access ends then. */
  cancel_at?: string | null;
  /** Legacy Paddle gyms only. */
  extra_locations?: number;
}

interface MockTenant {
  id: string;
  name: string;
  kind: "gym" | "trainer";
  /** The country chosen in setup, or null. */
  country: string | null;
  created_at: string;
  admin_email: string;
  admin_last_sign_in: string | null;
  sub: MockSubscription | null;
  members: number;
  trainers: number;
  branches: number;
  classes: number;
  last_activity_at: string | null;
}

interface MockAudit {
  id: number;
  created_at: string;
  actor_email: string;
  action: string;
  tenant_id: string;
  tenant_name: string;
  details: Record<string, unknown>;
}

type MockResult = { data: unknown; error: { message: string; code?: string } | null };

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const ahead = (days: number) => new Date(Date.now() + days * DAY).toISOString();

const paddleSub = (tier: string, amount: number, periodDays: number): MockSubscription => ({
  status: "active",
  plan_tier: tier,
  payment_provider: "paddle",
  payment_reference: `sub_01demo${tier}${amount}`,
  amount,
  currency: "USD",
  trial_end: null,
  current_period_end: ahead(periodDays),
});

const appleSub = (
  plan: "gym" | "trainer_pro",
  period: "month" | "year",
  periodDays: number,
  extra: Partial<MockSubscription> = {},
): MockSubscription => ({
  status: "active",
  // apple-subscription-sync always writes "pro" (analytics included)
  plan_tier: "pro",
  payment_provider: "apple",
  payment_reference: `revenuecat:demo-${plan}-${period}-${periodDays}`,
  amount: plan === "gym" ? 24.99 : period === "year" ? 8.333 : 9.99,
  currency: "USD",
  trial_end: null,
  current_period_end: ahead(periodDays),
  app_plan: plan,
  billing_period: period,
  sandbox: false,
  product_id: plan === "gym" ? "mtdrb_gym_month" : period === "year" ? "mtdrb_go_pro_annual" : "mtdrb_go_pro_month",
  cancel_at: null,
  ...extra,
});

// MTDRB Go customers, their tracker subscriptions and communities: counts only,
// as platform_overview returns them.
const CUSTOMERS = { accounts: 128, new_7d: 9, new_30d: 31, linked: 47 };
const TRACKING = { active: 23, test: 2, lapsed: 3 };
const COMMUNITIES = { total: 6, open_reports: 1 };

const tenants: MockTenant[] = [
  {
    id: "demo-t-1", name: "Iron Temple Fitness", kind: "gym", country: "BH", created_at: ago(1), admin_email: "sara@irontemple.example",
    admin_last_sign_in: ago(0), sub: null, members: 12, trainers: 2, branches: 1, classes: 4, last_activity_at: ago(0),
  },
  {
    id: "demo-t-2", name: "Desert Rose Studio", kind: "gym", country: "AE", created_at: ago(3), admin_email: "layla@desertrose.example",
    admin_last_sign_in: ago(1), sub: null, members: 0, trainers: 0, branches: 1, classes: 0, last_activity_at: null,
  },
  {
    id: "demo-t-3", name: "My Gym", kind: "gym", country: null, created_at: ago(9), admin_email: "test123@mailinator.example",
    admin_last_sign_in: null, sub: null, members: 0, trainers: 0, branches: 0, classes: 0, last_activity_at: null,
  },
  {
    id: "demo-t-4", name: "Pulse Athletics", kind: "gym", country: "BH", created_at: ago(40), admin_email: "omar@pulse.example",
    admin_last_sign_in: ago(0), sub: { ...paddleSub("pro", 130, 18), extra_locations: 2 }, members: 248, trainers: 9, branches: 3, classes: 52, last_activity_at: ago(0),
  },
  {
    id: "demo-t-5", name: "Oasis Wellness Club", kind: "gym", country: "KW", created_at: ago(65), admin_email: "noor@oasis.example",
    admin_last_sign_in: ago(2), sub: paddleSub("starter", 80, 6), members: 91, trainers: 4, branches: 1, classes: 18, last_activity_at: ago(1),
  },
  {
    id: "demo-t-6", name: "Founders Box (comp)", kind: "gym", country: "BH", created_at: ago(30), admin_email: "founder@box.example",
    admin_last_sign_in: ago(4), members: 33, trainers: 3, branches: 1, classes: 11, last_activity_at: ago(3),
    sub: {
      status: "active", plan_tier: "pro", payment_provider: "manual", payment_reference: null, amount: 0,
      currency: "AED", trial_end: null, current_period_end: ahead(6),
    },
  },
  {
    id: "demo-t-7", name: "Harbor CrossFit", kind: "gym", country: "SA", created_at: ago(120), admin_email: "sam@harbor.example",
    admin_last_sign_in: ago(30), members: 60, trainers: 5, branches: 1, classes: 20, last_activity_at: ago(28),
    sub: { ...paddleSub("pro", 130, -20), status: "cancelled" },
  },
  {
    id: "demo-t-8", name: "Al Noor Fitness", kind: "gym", country: "BH", created_at: ago(14), admin_email: "huda@alnoor.example",
    admin_last_sign_in: ago(0), sub: appleSub("gym", "month", 21), members: 140, trainers: 6, branches: 2, classes: 30,
    last_activity_at: ago(0),
  },
  {
    id: "demo-t-9", name: "Coach Hamad", kind: "trainer", country: "KW", created_at: ago(50), admin_email: "hamad@coach.example",
    admin_last_sign_in: ago(1), sub: appleSub("trainer_pro", "year", 9, { cancel_at: ahead(9) }), members: 18, trainers: 1,
    branches: 1, classes: 64, last_activity_at: ago(1),
  },
  {
    id: "demo-t-10", name: "Reem Fit Coaching", kind: "trainer", country: "AE", created_at: ago(5), admin_email: "reem@reemfit.example",
    admin_last_sign_in: ago(0), sub: appleSub("trainer_pro", "month", 25, { sandbox: true }), members: 4, trainers: 1,
    branches: 1, classes: 6, last_activity_at: ago(0),
  },
  {
    id: "demo-t-11", name: "Coach Yousef", kind: "trainer", country: "SA", created_at: ago(2), admin_email: "yousef@coach.example",
    admin_last_sign_in: ago(2), sub: null, members: 0, trainers: 1, branches: 1, classes: 0, last_activity_at: null,
  },
  {
    id: "demo-t-12", name: "Lagoon Gym", kind: "gym", country: "QA", created_at: ago(75), admin_email: "fahad@lagoon.example",
    admin_last_sign_in: ago(3), members: 87, trainers: 4, branches: 1, classes: 22, last_activity_at: ago(2),
    sub: appleSub("gym", "month", -2, { status: "past_due", grace_until: ahead(4) }),
  },
];

// MTDRB Go customers: accounts that run no business. Their one plan is the
// yearly personal tracker (an App Store purchase) or free access from the console.
interface MockCustomer {
  user_id: string;
  email: string;
  created_at: string;
  last_sign_in_at: string | null;
  mfa: number;
  purchase: { status: string; product_id: string; sandbox: boolean; purchased_at: string; expires_at: string } | null;
  free: { until: string | null; given_at: string } | null;
  links: Array<{ tenant_id: string; name: string; kind: "gym" | "trainer"; member_status: string }>;
  communities: { owner: number; admin: number; member: number };
}

const tracker = (boughtDaysAgo: number, endsInDays: number, sandbox = false) => ({
  status: "active", product_id: "mtdrb_tracking_annual", sandbox, purchased_at: ago(boughtDaysAgo), expires_at: ahead(endsInDays),
});

const customers: MockCustomer[] = [
  {
    user_id: "demo-c-1", email: "noora.k@mail.example", created_at: ago(120), last_sign_in_at: ago(0), mfa: 0,
    purchase: tracker(100, 265), free: null,
    links: [{ tenant_id: "demo-t-8", name: "Al Noor Fitness", kind: "gym", member_status: "active" }],
    communities: { owner: 1, admin: 0, member: 2 },
  },
  {
    user_id: "demo-c-2", email: "omar.runner@mail.example", created_at: ago(60), last_sign_in_at: ago(1), mfa: 0,
    purchase: null, free: { until: ahead(25), given_at: ago(5) },
    links: [], communities: { owner: 0, admin: 1, member: 3 },
  },
  {
    user_id: "demo-c-3", email: "app.review@mtdrb.example", created_at: ago(3), last_sign_in_at: ago(1), mfa: 0,
    purchase: tracker(1, 0.05, true), free: null,
    links: [{ tenant_id: "demo-t-9", name: "Coach Hamad", kind: "trainer", member_status: "active" }],
    communities: { owner: 0, admin: 0, member: 1 },
  },
  {
    user_id: "demo-c-4", email: "layla.h@mail.example", created_at: ago(420), last_sign_in_at: ago(40), mfa: 1,
    purchase: { ...tracker(420, 0), expires_at: ago(55) }, free: null,
    links: [], communities: { owner: 0, admin: 0, member: 0 },
  },
  {
    user_id: "demo-c-5", email: "yusuf.fit@mail.example", created_at: ago(9), last_sign_in_at: ago(2), mfa: 0,
    purchase: null, free: null,
    links: [{ tenant_id: "demo-t-4", name: "Pulse Athletics", kind: "gym", member_status: "active" }],
    communities: { owner: 0, admin: 0, member: 1 },
  },
  {
    user_id: "demo-c-6", email: "partner.coach@mail.example", created_at: ago(30), last_sign_in_at: ago(6), mfa: 1,
    purchase: null, free: { until: null, given_at: ago(30) },
    links: [], communities: { owner: 2, admin: 0, member: 0 },
  },
  {
    user_id: "demo-c-7", email: "sara.m@mail.example", created_at: ago(1), last_sign_in_at: null, mfa: 0,
    purchase: null, free: null, links: [], communities: { owner: 0, admin: 0, member: 0 },
  },
];

type MockTrackingState = "subscribed" | "test" | "free" | "lapsed" | "none";

function customerState(c: MockCustomer): MockTrackingState {
  const now = Date.now();
  const live = c.purchase && c.purchase.status === "active" && Date.parse(c.purchase.expires_at) > now;
  if (live) return c.purchase?.sandbox ? "test" : "subscribed";
  if (c.free && (c.free.until === null || Date.parse(c.free.until) > now)) return "free";
  if (c.purchase || c.free) return "lapsed";
  return "none";
}

const audit: MockAudit[] = [];
let auditId = 1;

// Gym/user controls state (suspensions, bans, roles, deletions).
interface MockUserFlags {
  banned?: boolean;
  role?: string;
  mfa?: boolean;
}
const suspensions = new Map<string, { suspended_at: string; reason: string }>();
const userFlags = new Map<string, MockUserFlags>();
const deletedUsers = new Set<string>();

function staffOf(t: MockTenant) {
  const domain = t.admin_email.split("@")[1];
  const base = [
    { user_id: `${t.id}:u1`, email: t.admin_email, role: "admin", joined_at: t.created_at, last_sign_in_at: t.admin_last_sign_in },
    // a personal trainer's business is just the trainer
    ...(t.kind === "trainer"
      ? []
      : [{ user_id: `${t.id}:u2`, email: `frontdesk@${domain}`, role: "employee", joined_at: t.created_at, last_sign_in_at: ago(2) }]),
  ];
  const suspended = suspensions.has(t.id);
  return base
    .filter((u) => !deletedUsers.has(u.user_id))
    .map((u) => {
      const flags = userFlags.get(u.user_id) ?? {};
      return { ...u, role: flags.role ?? u.role, banned: suspended || !!flags.banned, is_platform_admin: false };
    });
}

function findUser(userId: unknown) {
  for (const t of tenants) {
    const u = staffOf(t).find((x) => x.user_id === userId);
    if (u) return { tenant: t, user: u };
  }
  return null;
}

/** Staff (with their business) or a customer (with none): what ban, unban and MFA reset act on. */
function findAccount(userId: unknown): { tenant: MockTenant | null; user: { user_id: string; email: string; banned: boolean } } | null {
  const staff = findUser(userId);
  if (staff) return staff;
  const c = customers.find((x) => x.user_id === userId);
  if (c) return { tenant: null, user: { user_id: c.user_id, email: c.email, banned: !!userFlags.get(c.user_id)?.banned } };
  return null;
}

function logAudit(action: string, t: MockTenant | null, details: Record<string, unknown>) {
  audit.push({
    id: auditId++, created_at: new Date().toISOString(), actor_email: "owner@mtdrb.example",
    action, tenant_id: t?.id ?? "", tenant_name: t?.name ?? "", details,
  });
}

function badReason(args: Record<string, unknown>): MockResult | null {
  const reason = String(args.p_reason ?? "").trim();
  return reason.length < 3 || reason.length > 500 ? fail("A reason of 3 to 500 characters is required") : null;
}

function accessState(sub: MockSubscription | null): string {
  if (!sub) return "awaiting_activation";
  const now = Date.now();
  const periodOpen = !sub.current_period_end || Date.parse(sub.current_period_end) > now;
  if (sub.status === "active" && periodOpen) {
    return sub.payment_provider === "manual" ? "complimentary" : "paid";
  }
  if (sub.status === "trialing" && sub.trial_end && Date.parse(sub.trial_end) > now) return "trialing";
  if (sub.status === "past_due" && sub.grace_until && Date.parse(sub.grace_until) > now) return "past_due";
  return "inactive";
}

/** When access ends unless someone acts: a grant's end, or a subscription whose renewal was turned off. */
function endsAt(sub: MockSubscription | null): string | null {
  if (!sub) return null;
  if (sub.payment_provider === "manual") return sub.current_period_end;
  return sub.cancel_at ?? null;
}

function summary(sub: MockSubscription | null, detail = false) {
  if (!sub) return null;
  const apple = sub.payment_provider === "apple";
  const base = {
    status: sub.status,
    plan_tier: sub.plan_tier,
    payment_provider: sub.payment_provider,
    trial_end: sub.trial_end,
    current_period_end: sub.current_period_end,
    app_plan: apple ? (sub.app_plan ?? "gym") : null,
    billing_period: apple ? (sub.billing_period ?? "month") : null,
    is_test: apple && !!sub.sandbox,
    cancel_at: sub.cancel_at ?? null,
    ends_at: endsAt(sub),
  };
  return detail
    ? {
        ...base,
        payment_reference: sub.payment_reference,
        amount: sub.amount,
        currency: sub.currency,
        grace_until: sub.grace_until ?? null,
        extra_locations: sub.extra_locations ?? 0,
        product_id: apple ? (sub.product_id ?? null) : null,
      }
    : base;
}

function snapshot(sub: MockSubscription | null) {
  return sub ? summary(sub) : null;
}

const LIVE = ["paid", "complimentary", "trialing", "past_due"];

/** Free access running out, or a subscription set not to renew - not every renewal. */
function endingSoon(t: MockTenant): boolean {
  const end = endsAt(t.sub);
  return LIVE.includes(accessState(t.sub)) && !!end && Date.parse(end) <= Date.now() + 14 * DAY;
}

function rowOf(t: MockTenant) {
  return {
    id: t.id,
    name: t.name,
    kind: t.kind,
    created_at: t.created_at,
    admin_email: t.admin_email,
    admin_last_sign_in: t.admin_last_sign_in,
    access_state: accessState(t.sub),
    country: t.country,
    suspended: suspensions.has(t.id),
    subscription: summary(t.sub),
    members: t.members,
    trainers: t.trainers,
    branches: t.branches,
    classes: t.classes,
  };
}

function auditRows(tenantId: string | null) {
  return audit
    .filter((a) => !tenantId || a.tenant_id === tenantId)
    .sort((a, b) => b.id - a.id);
}

function fail(message: string, code = "22023"): MockResult {
  return { data: null, error: { message, code } };
}

/**
 * Dev stand-in for the platform-invite-gym Edge Function. Mirrors its rules:
 * validated input, a clear refusal when the email already has an account, a new
 * gym (or personal trainer's business, in one of the six Gulf countries) with
 * free access, and both audit rows.
 */
const MOCK_TRAINER_COUNTRIES = ["BH", "KW", "OM", "QA", "SA", "AE"];

export function mockInviteBusiness(body: unknown): { data: unknown; error: unknown } {
  const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const refuse = (status: number, message: string) => ({
    data: null,
    error: Object.assign(new Error(message), { context: { status, json: async () => ({ error: message }) } }),
  });

  const kindRaw = b.kind === undefined || b.kind === null ? "gym" : b.kind;
  if (kindRaw !== "gym" && kindRaw !== "trainer") return refuse(400, "Choose a gym or a personal trainer.");
  const kind: MockTenant["kind"] = kindRaw === "trainer" ? "trainer" : "gym";
  const name = String(b.name ?? (kind === "gym" ? b.gymName ?? "" : "")).trim();
  const email = String(b.adminEmail ?? "").trim().toLowerCase();
  const reason = String(b.reason ?? "").trim();
  const country = kind === "trainer" ? String(b.country ?? "").trim().toUpperCase() : null;
  if (kind === "gym" && (!name || name.length > 160)) return refuse(400, "Enter a gym name of 1 to 160 characters.");
  if (kind === "trainer" && (!name || name.length > 120)) return refuse(400, "Enter the trainer's name, 1 to 120 characters.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return refuse(400, "Enter a valid email address.");
  if (country !== null && !MOCK_TRAINER_COUNTRIES.includes(country)) {
    return refuse(400, "Choose the trainer's country: Bahrain, Kuwait, Oman, Qatar, Saudi Arabia or the United Arab Emirates.");
  }
  if (!["starter", "pro", "enterprise", "demo"].includes(String(b.planTier))) return refuse(400, "Choose a plan.");
  if (reason.length < 3 || reason.length > 500) return refuse(400, "Enter a reason of 3 to 500 characters.");
  if (tenants.some((t) => t.admin_email.toLowerCase() === email)) {
    return refuse(409, "That email already has an account. Ask them to sign in, or use a different email.");
  }

  const until = typeof b.until === "string" ? b.until : null;
  const tenant: MockTenant = {
    id: `demo-t-new-${auditId}`, name, kind, country, created_at: new Date().toISOString(), admin_email: email,
    admin_last_sign_in: null, members: 0, trainers: kind === "trainer" ? 1 : 0, branches: 0, classes: 0, last_activity_at: null,
    sub: {
      status: "active", plan_tier: String(b.planTier), payment_provider: "manual", payment_reference: null,
      amount: 0, currency: "BHD", trial_end: null, current_period_end: until,
    },
  };
  tenants.push(tenant);
  logAudit("grant_access", tenant, { reason, before: null, after: snapshot(tenant.sub) });
  if (kind === "trainer") {
    logAudit("create_trainer", tenant, { reason, admin_email: email, plan_tier: String(b.planTier), until, country: country ?? undefined });
  } else {
    logAudit("create_gym", tenant, { reason, admin_email: email, plan_tier: String(b.planTier), until });
  }
  return { data: { tenantId: tenant.id, userId: `${tenant.id}:u1`, email }, error: null };
}

export function mockPlatformRpc(name: string, args: Record<string, unknown> = {}): MockResult | null {
  if (!name.startsWith("platform_")) return null;

  switch (name) {
    case "platform_admin_status":
      return { data: isDemoCustomer() || demoAccountWithoutBusiness() ? "not_admin" : "ok", error: null };

    case "platform_overview": {
      const states = ["awaiting_activation", "paid", "complimentary", "trialing", "past_due", "inactive"];
      const byState = Object.fromEntries(
        states.map((s) => [s, tenants.filter((t) => accessState(t.sub) === s).length]),
      );
      return {
        error: null,
        data: {
          generated_at: new Date().toISOString(),
          totals: {
            tenants: tenants.length,
            gyms: tenants.filter((t) => t.kind === "gym").length,
            trainers: tenants.filter((t) => t.kind === "trainer").length,
            new_7d: tenants.filter((t) => Date.parse(t.created_at) >= Date.now() - 7 * DAY).length,
            new_30d: tenants.filter((t) => Date.parse(t.created_at) >= Date.now() - 30 * DAY).length,
          },
          by_state: byState,
          no_expiry_comps: tenants.filter(
            (t) => accessState(t.sub) === "complimentary" && !t.sub?.current_period_end,
          ).length,
          app_store: (() => {
            const apple = tenants.filter(
              (t) => t.sub?.payment_provider === "apple" && ["paid", "trialing", "past_due"].includes(accessState(t.sub)),
            );
            const real = apple.filter((t) => !t.sub!.sandbox);
            const count = (plan: string, period: string) =>
              real.filter((t) => t.sub!.app_plan === plan && t.sub!.billing_period === period).length;
            return {
              gym_month: count("gym", "month"),
              gym_year: count("gym", "year"),
              trainer_month: count("trainer_pro", "month"),
              trainer_year: count("trainer_pro", "year"),
              payment_issue: real.filter((t) => accessState(t.sub) === "past_due").length,
              turning_off: real.filter((t) => !!t.sub!.cancel_at).length,
              test: apple.length - real.length,
            };
          })(),
          paddle_live: tenants.filter(
            (t) => t.sub?.payment_provider === "paddle" && ["paid", "trialing", "past_due"].includes(accessState(t.sub)),
          ).length,
          customers: CUSTOMERS,
          tracking: TRACKING,
          communities: { ...COMMUNITIES, oldest_open_report_at: ago(1) },
          awaiting_activation: tenants
            .filter((t) => accessState(t.sub) === "awaiting_activation")
            .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
            .slice(0, 10)
            .map((t) => ({
              id: t.id, name: t.name, kind: t.kind, created_at: t.created_at, admin_email: t.admin_email,
              admin_last_sign_in: t.admin_last_sign_in, members: t.members,
            })),
          ending_soon: tenants
            .filter(endingSoon)
            .sort((a, b) => Date.parse(endsAt(a.sub)!) - Date.parse(endsAt(b.sub)!))
            .map((t) => {
              const sub = summary(t.sub)!;
              return {
                id: t.id, name: t.name, kind: t.kind, plan_tier: sub.plan_tier, payment_provider: sub.payment_provider,
                access_state: accessState(t.sub), app_plan: sub.app_plan, billing_period: sub.billing_period,
                is_test: sub.is_test, current_period_end: sub.current_period_end, ends_at: sub.ends_at,
              };
            }),
          recent_changes: auditRows(null).slice(0, 10),
        },
      };
    }

    case "platform_list_tenants": {
      const search = String(args.p_search ?? "").trim().toLowerCase();
      const filter = String(args.p_filter ?? "all");
      const sort = String(args.p_sort ?? "created_desc");
      const limit = Math.min(Math.max(Number(args.p_limit ?? 25), 1), 100);
      const offset = Math.max(Number(args.p_offset ?? 0), 0);
      const kind = String(args.p_kind ?? "").trim().toLowerCase();
      if (kind && kind !== "gym" && kind !== "trainer") return fail("Unknown business type");
      const country = String(args.p_country ?? "").trim().toUpperCase();

      let rows = tenants.filter(
        (t) =>
          (!kind || t.kind === kind) &&
          (!country || (country === "NONE" ? t.country === null : t.country === country)) &&
          (!search || t.name.toLowerCase().includes(search) || t.admin_email.toLowerCase().includes(search)) &&
          (filter === "all" ||
            (filter === "suspended"
              ? suspensions.has(t.id)
              : filter === "ending_soon"
                ? endingSoon(t)
                : accessState(t.sub) === filter)),
      );
      const byCreated = (a: MockTenant, b: MockTenant) => Date.parse(a.created_at) - Date.parse(b.created_at);
      rows = [...rows].sort((a, b) => {
        if (sort === "created_asc") return byCreated(a, b);
        if (sort === "name_asc") return a.name.localeCompare(b.name);
        if (sort === "period_end_asc") {
          const ea = a.sub?.current_period_end ? Date.parse(a.sub.current_period_end) : Infinity;
          const eb = b.sub?.current_period_end ? Date.parse(b.sub.current_period_end) : Infinity;
          return ea - eb;
        }
        return byCreated(b, a);
      });
      return { error: null, data: { total: rows.length, rows: rows.slice(offset, offset + limit).map(rowOf) } };
    }

    case "platform_tenant_detail": {
      const t = tenants.find((x) => x.id === args.p_tenant_id);
      if (!t) return fail("Tenant not found", "P0002");
      return {
        error: null,
        data: {
          tenant: { id: t.id, name: t.name, created_at: t.created_at, kind: t.kind },
          access_state: accessState(t.sub),
          suspension: suspensions.get(t.id) ?? null,
          subscription: summary(t.sub, true),
          staff: staffOf(t),
          usage: {
            members: t.members,
            active_members: Math.round(t.members * 0.85),
            trainers: t.trainers,
            branches: t.branches,
            classes: t.classes,
            last_activity_at: t.last_activity_at,
          },
          audit: auditRows(t.id).slice(0, 20),
        },
      };
    }

    case "platform_gyms_by_country": {
      type Row = { country: string | null; businesses: number; gyms: number; trainers: number; paid: number; trialing: number; members: number };
      const groups = new Map<string | null, Row>();
      for (const t of tenants) {
        const row = groups.get(t.country) ?? {
          country: t.country, businesses: 0, gyms: 0, trainers: 0, paid: 0, trialing: 0, members: 0,
        };
        const state = accessState(t.sub);
        row.businesses += 1;
        if (t.kind === "trainer") row.trainers += 1;
        else row.gyms += 1;
        if (state === "paid" && !t.sub?.sandbox) row.paid += 1;
        if (state === "trialing") row.trialing += 1;
        row.members += t.members;
        groups.set(t.country, row);
      }
      const rows = [...groups.values()].sort(
        (a, b) =>
          Number(a.country === null) - Number(b.country === null) ||
          b.businesses - a.businesses ||
          String(a.country).localeCompare(String(b.country)),
      );
      return {
        error: null,
        data: {
          generated_at: new Date().toISOString(),
          total: tenants.length,
          gyms: tenants.filter((t) => t.kind === "gym").length,
          trainers: tenants.filter((t) => t.kind === "trainer").length,
          countries: rows.filter((r) => r.country !== null).length,
          rows,
        },
      };
    }

    case "platform_list_audit_log": {
      const rows = auditRows((args.p_tenant_id as string | null) ?? null);
      const limit = Math.min(Math.max(Number(args.p_limit ?? 50), 1), 100);
      const offset = Math.max(Number(args.p_offset ?? 0), 0);
      return { error: null, data: { total: rows.length, rows: rows.slice(offset, offset + limit) } };
    }

    case "platform_grant_access": {
      const t = tenants.find((x) => x.id === args.p_tenant_id);
      if (!t) return fail("Tenant not found", "P0002");
      const reason = String(args.p_reason ?? "").trim();
      if (reason.length < 3 || reason.length > 500) return fail("A reason of 3 to 500 characters is required");
      if (["paid", "trialing", "past_due"].includes(accessState(t.sub)) && t.sub?.payment_provider === "apple") {
        return fail(
          "This business pays through the App Store. Only the person who subscribed can cancel it, in their Apple ID settings.",
          "55000",
        );
      }
      if (accessState(t.sub) === "paid" && t.sub?.payment_provider === "paddle") {
        return fail(
          "This gym is billed through Paddle. Change or cancel its subscription in Paddle instead.",
          "55000",
        );
      }
      const before = snapshot(t.sub);
      t.sub = {
        status: "active",
        plan_tier: String(args.p_plan_tier),
        payment_provider: "manual",
        payment_reference: null,
        amount: 0,
        currency: t.sub?.currency ?? "AED",
        trial_end: null,
        current_period_end: (args.p_until as string | null) ?? null,
      };
      audit.push({
        id: auditId++, created_at: new Date().toISOString(), actor_email: "owner@mtdrb.example",
        action: "grant_access", tenant_id: t.id, tenant_name: t.name,
        details: { reason, before, after: snapshot(t.sub) },
      });
      return { error: null, data: { tenant_id: t.id, access_state: accessState(t.sub) } };
    }

    case "platform_revoke_access": {
      const t = tenants.find((x) => x.id === args.p_tenant_id);
      if (!t) return fail("Tenant not found", "P0002");
      if (!t.sub || t.sub.payment_provider !== "manual") {
        return fail("Only manually granted access can be revoked here", "55000");
      }
      const before = snapshot(t.sub);
      t.sub = { ...t.sub, status: "cancelled", current_period_end: new Date().toISOString() };
      audit.push({
        id: auditId++, created_at: new Date().toISOString(), actor_email: "owner@mtdrb.example",
        action: "revoke_access", tenant_id: t.id, tenant_name: t.name,
        details: { reason: String(args.p_reason ?? ""), before, after: snapshot(t.sub) },
      });
      return { error: null, data: { tenant_id: t.id, access_state: accessState(t.sub) } };
    }

    case "platform_add_note": {
      const t = tenants.find((x) => x.id === args.p_tenant_id);
      if (!t) return fail("Tenant not found", "P0002");
      audit.push({
        id: auditId++, created_at: new Date().toISOString(), actor_email: "owner@mtdrb.example",
        action: "note", tenant_id: t.id, tenant_name: t.name, details: { note: String(args.p_note ?? "") },
      });
      return { error: null, data: { tenant_id: t.id } };
    }

    case "platform_suspend_gym": {
      const t = tenants.find((x) => x.id === args.p_tenant_id);
      const bad = badReason(args);
      if (bad) return bad;
      if (!t) return fail("Tenant not found", "P0002");
      if (suspensions.has(t.id)) return fail("This gym is already suspended", "55000");
      suspensions.set(t.id, { suspended_at: new Date().toISOString(), reason: String(args.p_reason).trim() });
      const banned = staffOf(t).length;
      logAudit("suspend_gym", t, { reason: String(args.p_reason).trim(), staff: banned, banned_users: banned });
      return { error: null, data: { tenant_id: t.id, suspended: true, banned_users: banned } };
    }

    case "platform_unsuspend_gym": {
      const t = tenants.find((x) => x.id === args.p_tenant_id);
      const bad = badReason(args);
      if (bad) return bad;
      if (!t) return fail("Tenant not found", "P0002");
      if (!suspensions.has(t.id)) return fail("This gym is not suspended", "55000");
      suspensions.delete(t.id);
      logAudit("unsuspend_gym", t, { reason: String(args.p_reason).trim(), unbanned_users: staffOf(t).length });
      return { error: null, data: { tenant_id: t.id, suspended: false } };
    }

    case "platform_delete_gym": {
      const t = tenants.find((x) => x.id === args.p_tenant_id);
      const bad = badReason(args);
      if (bad) return bad;
      if (!t) return fail("Tenant not found", "P0002");
      if (String(args.p_confirm_name ?? "").trim() !== t.name) {
        return fail("The confirmation name does not match this gym");
      }
      if (t.sub?.payment_provider === "paddle" && ["active", "trialing", "past_due"].includes(t.sub.status)) {
        return fail("Cancel this gym's Paddle subscription before deleting it", "55000");
      }
      const emails = staffOf(t).map((u) => u.email);
      const deleted = args.p_delete_users ? emails : [];
      logAudit("delete_gym", t, {
        reason: String(args.p_reason).trim(),
        usage: { staff: emails.length, members: t.members, trainers: t.trainers, branches: t.branches, classes: t.classes },
        deleted_users: deleted,
        kept_users: emails.length - deleted.length,
      });
      suspensions.delete(t.id);
      tenants.splice(tenants.indexOf(t), 1);
      return { error: null, data: { tenant_id: t.id, deleted: true, deleted_users: deleted.length } };
    }

    case "platform_ban_user":
    case "platform_unban_user":
    case "platform_reset_user_mfa": {
      const bad = badReason(args);
      if (bad) return bad;
      const found = findAccount(args.p_user_id);
      if (!found) return fail("User not found", "P0002");
      const flags = userFlags.get(found.user.user_id) ?? {};
      const email = found.user.email;
      const reason = String(args.p_reason).trim();
      if (name === "platform_ban_user") {
        if (found.user.banned) return fail("This user is already banned", "55000");
        userFlags.set(found.user.user_id, { ...flags, banned: true });
        logAudit("ban_user", found.tenant, { reason, email, user_id: found.user.user_id });
        return { error: null, data: { user_id: found.user.user_id, banned: true } };
      }
      if (name === "platform_unban_user") {
        if (found.tenant && suspensions.has(found.tenant.id)) {
          return fail("This user's gym is suspended; unsuspend the gym instead", "55000");
        }
        if (!found.user.banned) return fail("This user is not banned", "55000");
        userFlags.set(found.user.user_id, { ...flags, banned: false });
        logAudit("unban_user", found.tenant, { reason, email, user_id: found.user.user_id });
        return { error: null, data: { user_id: found.user.user_id, banned: false } };
      }
      const customer = customers.find((c) => c.user_id === found.user.user_id);
      if (flags.mfa === false || (customer && customer.mfa === 0)) return fail("This user has no MFA factors to reset", "55000");
      userFlags.set(found.user.user_id, { ...flags, mfa: false });
      if (customer) customer.mfa = 0;
      logAudit("reset_mfa", found.tenant, { reason, email, factors_removed: 1, user_id: found.user.user_id });
      return { error: null, data: { user_id: found.user.user_id, factors_removed: 1 } };
    }

    case "platform_change_user_role": {
      const bad = badReason(args);
      if (bad) return bad;
      const role = String(args.p_role ?? "");
      if (!["admin", "employee", "trainer"].includes(role)) return fail("Unknown role");
      const found = findUser(args.p_user_id);
      if (!found || found.tenant.id !== args.p_tenant_id) return fail("This user is not on this gym's staff", "P0002");
      if (found.user.role === role) return fail("This user already has that role", "55000");
      const otherAdmin = staffOf(found.tenant).some((u) => u.role === "admin" && u.user_id !== found.user.user_id);
      if (found.user.role === "admin" && !otherAdmin) return fail("Cannot demote the last admin of a gym", "55000");
      userFlags.set(found.user.user_id, { ...(userFlags.get(found.user.user_id) ?? {}), role });
      logAudit("change_role", found.tenant, {
        reason: String(args.p_reason).trim(), email: found.user.email, from: found.user.role, to: role,
      });
      return { error: null, data: { user_id: found.user.user_id, tenant_id: found.tenant.id, role } };
    }

    case "platform_delete_user": {
      const bad = badReason(args);
      if (bad) return bad;
      const found = findUser(args.p_user_id);
      if (!found) return fail("User not found", "P0002");
      if (String(args.p_confirm_email ?? "").trim().toLowerCase() !== found.user.email.toLowerCase()) {
        return fail("The confirmation email does not match this user");
      }
      const others = staffOf(found.tenant).filter((u) => u.user_id !== found.user.user_id && u.role === "admin");
      if (found.user.role === "admin" && others.length === 0) {
        return fail("This user is the only admin of a gym. Promote another user first, or delete the gym", "55000");
      }
      deletedUsers.add(found.user.user_id);
      logAudit("delete_user", found.tenant, {
        reason: String(args.p_reason).trim(), email: found.user.email,
        reassigned_to: others[0]?.email ?? null, reassigned: {},
      });
      return { error: null, data: { user_id: found.user.user_id, deleted: true, reassigned: 0 } };
    }

    case "platform_list_customers": {
      const filters = ["all", "subscribed", "free", "test", "lapsed", "none", "banned"];
      const sorts = ["created_desc", "created_asc", "email_asc", "last_sign_in_desc"];
      const filter = String(args.p_filter ?? "all");
      const sort = String(args.p_sort ?? "created_desc");
      if (!filters.includes(filter)) return fail("Unknown filter");
      if (!sorts.includes(sort)) return fail("Unknown sort");
      const search = String(args.p_search ?? "").trim().toLowerCase();
      const banned = (c: MockCustomer) => !!userFlags.get(c.user_id)?.banned;
      const all = customers.map((c) => ({ c, state: customerState(c) }));
      const matched = all
        .filter(({ c }) => !search || c.email.toLowerCase().includes(search))
        .filter(({ c, state }) => filter === "all" || (filter === "banned" ? banned(c) : state === filter));
      const time = (iso: string | null) => (iso ? Date.parse(iso) : 0);
      matched.sort((a, b) =>
        sort === "created_asc" ? time(a.c.created_at) - time(b.c.created_at)
        : sort === "email_asc" ? a.c.email.localeCompare(b.c.email)
        : sort === "last_sign_in_desc" ? time(b.c.last_sign_in_at) - time(a.c.last_sign_in_at)
        : time(b.c.created_at) - time(a.c.created_at),
      );
      const limit = Number(args.p_limit ?? 25);
      const offset = Number(args.p_offset ?? 0);
      const count = (s: MockTrackingState) => all.filter((x) => x.state === s).length;
      return {
        error: null,
        data: {
          total: matched.length,
          counts: {
            all: all.length, subscribed: count("subscribed"), free: count("free"), test: count("test"),
            lapsed: count("lapsed"), none: count("none"), banned: customers.filter(banned).length,
          },
          rows: matched.slice(offset, offset + limit).map(({ c, state }) => ({
            user_id: c.user_id, email: c.email, created_at: c.created_at, last_sign_in_at: c.last_sign_in_at,
            banned: banned(c),
            tracking: {
              state, expires_at: c.purchase?.expires_at ?? null, free_until: c.free?.until ?? null,
              free_active: c.free ? c.free.until === null || Date.parse(c.free.until) > Date.now() : null,
            },
            links: c.links.length,
          })),
        },
      };
    }

    case "platform_customer_detail": {
      const c = customers.find((x) => x.user_id === args.p_user_id);
      if (!c) return fail("Customer not found", "P0002");
      return {
        error: null,
        data: {
          customer: {
            user_id: c.user_id, email: c.email, created_at: c.created_at, last_sign_in_at: c.last_sign_in_at,
            banned: !!userFlags.get(c.user_id)?.banned, mfa_factors: c.mfa,
          },
          tracking: {
            state: customerState(c),
            purchase: c.purchase,
            free_access: c.free
              ? { until: c.free.until, active: c.free.until === null || Date.parse(c.free.until) > Date.now(), given_at: c.free.given_at }
              : null,
          },
          links: c.links,
          communities: c.communities,
          audit: audit.filter((a) => a.details.user_id === c.user_id).sort((a, b) => b.id - a.id).slice(0, 20),
        },
      };
    }

    case "platform_grant_tracking": {
      const bad = badReason(args);
      if (bad) return bad;
      const c = customers.find((x) => x.user_id === args.p_user_id);
      if (!c) return fail("User not found", "P0002");
      const until = typeof args.p_until === "string" ? args.p_until : null;
      if (until && (Date.parse(until) <= Date.now() || Date.parse(until) > Date.now() + 5 * 365 * DAY)) {
        return fail("The end date must be in the future and within 5 years (leave it empty for no end date)");
      }
      const state = customerState(c);
      if (state === "subscribed" || state === "test") {
        return fail("This customer pays for the personal tracker through the App Store. Only they can cancel it, in their Apple ID settings.", "55000");
      }
      const had = !!c.free;
      const before = c.free?.until ?? null;
      c.free = { until, given_at: had && c.free ? c.free.given_at : new Date().toISOString() };
      logAudit("grant_tracking", null, {
        reason: String(args.p_reason).trim(), user_id: c.user_id, email: c.email, until,
        had_free_access: had, before_until: had ? before : null,
      });
      return { error: null, data: { user_id: c.user_id, until } };
    }

    case "platform_revoke_tracking": {
      const bad = badReason(args);
      if (bad) return bad;
      const c = customers.find((x) => x.user_id === args.p_user_id);
      if (!c) return fail("User not found", "P0002");
      if (!c.free) return fail("This customer has no free tracker access to end", "55000");
      const until = c.free.until;
      c.free = null;
      logAudit("revoke_tracking", null, { reason: String(args.p_reason).trim(), user_id: c.user_id, email: c.email, until });
      return { error: null, data: { user_id: c.user_id, revoked: true } };
    }

    default:
      // Deliberately NOT the analytics fallback the generic mock uses: an
      // unknown platform_* call must surface as an error, never as data.
      return fail(`Mock backend has no ${name}`, "MOCK");
  }
}
