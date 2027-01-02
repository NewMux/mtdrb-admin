/**
 * Dev-only stand-in for the platform_* RPCs, used by the mock Supabase client
 * (credential-free `npm run dev`). It is an in-memory model so the console is
 * fully clickable: grants, revokes and notes change what the lists show.
 *
 * Production builds never include this file (IS_MOCK_MODE is a build-time
 * constant); scripts/check-dist-no-mock.mjs enforces that.
 */

import { demoAccountWithoutBusiness, isDemoCustomer } from "./oauthMock";
import { mockCommunityFacts, mockPlatformControls, type ControlsDeps } from "./platformControlsMock";
import { mockPlatformRecipes } from "./platformRecipesMock";
import { mockPlatformLoops, mockProblemCounts, mockProblemItems, type LoopsDeps } from "./platformLoopsMock";
import type {
  BusinessFeatureKey,
  CustomerFeatureKey,
  BillingEventSummary,
  CountryPlanCounts,
  DailySnapshot,
  MoneyTotals,
  PlanCounts,
  PlanKey,
  PlanMovement,
  PlatformAuditEntry,
  PlatformFeatureUse,
  PlatformGrowth,
  PlatformMoney,
  PlatformToday,
  RangeDays,
  RecentMovements,
  SignupsDay,
  TodayItem,
} from "../types/platformAdmin";
import { formatDate } from "../utils/platformAdmin";
import { mrr, utcDay, weekStartOf } from "../utils/platformMetrics";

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
const HOUR = 3_600_000;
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
      // ends within 3 days, so Needs you lists it (ending:demo-t-6)
      currency: "AED", trial_end: null, current_period_end: ahead(2),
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
// personal tracker (an App Store purchase, monthly or yearly, that starts with a
// free trial) or free access from the console.
interface MockCustomer {
  user_id: string;
  email: string;
  created_at: string;
  last_sign_in_at: string | null;
  mfa: number;
  purchase: {
    status: string; product_id: string; sandbox: boolean; purchased_at: string; expires_at: string;
    billing_period: "month" | "year"; is_trial: boolean; cancel_at: string | null;
  } | null;
  free: { until: string | null; given_at: string } | null;
  links: Array<{ tenant_id: string; name: string; kind: "gym" | "trainer"; member_status: string }>;
  communities: { owner: number; admin: number; member: number };
  friends?: { until: string | null; saved_days: number; came_from_friend: boolean; invited: number; earned: number };
}

const tracker = (boughtDaysAgo: number, endsInDays: number, sandbox = false) => ({
  status: "active", product_id: "mtdrb_tracking_annual", sandbox, purchased_at: ago(boughtDaysAgo), expires_at: ahead(endsInDays),
  billing_period: "year" as const, is_trial: false, cancel_at: null as string | null,
});
const monthlyTracker = (boughtDaysAgo: number, endsInDays: number) => ({
  ...tracker(boughtDaysAgo, endsInDays), product_id: "mtdrb_tracking_month", billing_period: "month" as const,
});

const customers: MockCustomer[] = [
  {
    user_id: "demo-c-1", email: "noora.k@mail.example", created_at: ago(120), last_sign_in_at: ago(0), mfa: 0,
    purchase: tracker(100, 265), free: null, friends: { until: null, saved_days: 30, came_from_friend: false, invited: 3, earned: 2 },
    links: [{ tenant_id: "demo-t-8", name: "Al Noor Fitness", kind: "gym", member_status: "active" }],
    communities: { owner: 1, admin: 0, member: 2 },
  },
  {
    user_id: "demo-c-2", email: "omar.runner@mail.example", created_at: ago(60), last_sign_in_at: ago(1), mfa: 0,
    purchase: null, free: { until: ahead(25), given_at: ago(5) },
    links: [], communities: { owner: 1, admin: 1, member: 3 },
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
    communities: { owner: 1, admin: 0, member: 1 },
  },
  {
    user_id: "demo-c-6", email: "partner.coach@mail.example", created_at: ago(30), last_sign_in_at: ago(6), mfa: 1,
    purchase: null, free: { until: null, given_at: ago(30) },
    links: [], communities: { owner: 3, admin: 0, member: 0 },
  },
  {
    user_id: "demo-c-7", email: "sara.m@mail.example", created_at: ago(1), last_sign_in_at: null, mfa: 0,
    purchase: null, free: null, links: [], communities: { owner: 0, admin: 0, member: 0 },
  },
  {
    user_id: "demo-c-8", email: "dana.lifts@mail.example", created_at: ago(4), last_sign_in_at: ago(0), mfa: 0,
    purchase: { ...monthlyTracker(4, 3), is_trial: true }, free: null,
    links: [], communities: { owner: 0, admin: 0, member: 1 },
  },
  {
    user_id: "demo-c-9", email: "khalid.b@mail.example", created_at: ago(95), last_sign_in_at: ago(3), mfa: 0,
    purchase: { ...monthlyTracker(80, 11), cancel_at: ahead(11) }, free: null,
    links: [], communities: { owner: 0, admin: 0, member: 0 },
  },
];

type MockTrackingState = "subscribed" | "trial" | "test" | "free" | "lapsed" | "none";

function customerState(c: MockCustomer): MockTrackingState {
  const now = Date.now();
  const live = c.purchase && c.purchase.status === "active" && Date.parse(c.purchase.expires_at) > now;
  if (live) return c.purchase?.sandbox ? "test" : c.purchase?.is_trial ? "trial" : "subscribed";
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
  confirmed?: boolean;
}
const suspensions = new Map<string, { suspended_at: string; reason: string }>();
const userFlags = new Map<string, MockUserFlags>();
const deletedUsers = new Set<string>();

/** Nobody signs in before confirming their email, so whoever never signed in hasn't, until the owner does it. */
function emailConfirmed(userId: string, lastSignIn: string | null): boolean {
  return lastSignIn !== null || !!userFlags.get(userId)?.confirmed;
}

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
      return {
        ...u, role: flags.role ?? u.role, banned: suspended || !!flags.banned, is_platform_admin: false,
        email_confirmed: emailConfirmed(u.user_id, u.last_sign_in_at),
      };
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

/** What the Moderation and Controls stand-ins read and write here. */
const controlsDeps: ControlsDeps = {
  get businesses() {
    return tenants;
  },
  hasPlan: (id) => {
    const t = tenants.find((x) => x.id === id);
    return !!t && !suspensions.has(id) && ["paid", "complimentary", "trialing", "past_due"].includes(accessState(t.sub));
  },
  findAccount,
  emailConfirmed: (userId) => {
    const staff = findUser(userId);
    if (staff) return staff.user.email_confirmed;
    return emailConfirmed(userId, customers.find((c) => c.user_id === userId)?.last_sign_in_at ?? null);
  },
  confirmEmail: (userId) => void userFlags.set(userId, { ...(userFlags.get(userId) ?? {}), confirmed: true }),
  customerEmail: (userId) => customers.find((c) => c.user_id === userId)?.email ?? null,
  logAudit: (action, businessId, details) => logAudit(action, tenants.find((t) => t.id === businessId) ?? null, details),
};

const loopsDeps: LoopsDeps = {
  get businesses() {
    return tenants;
  },
  hasPlan: controlsDeps.hasPlan,
  isTest: (id) => !!tenants.find((t) => t.id === id)?.sub?.sandbox,
  newCustomers: (days) => sum(signupSeries(Date.now()).slice(0, days).map((d) => d.customers)),
  logAudit: controlsDeps.logAudit,
};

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

/** Stand-in for the platform-delete-business Edge Function; the demo has no files to remove. */
export function mockDeleteBusiness(body: unknown): { data: unknown; error: unknown } {
  const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const result = mockPlatformRpc("platform_delete_gym", {
    p_tenant_id: b.tenantId, p_confirm_name: b.confirmName, p_reason: b.reason, p_delete_users: b.deleteUsers,
  });
  if (!result || result.error) {
    const message = result?.error?.message ?? "Could not delete the business.";
    return { data: null, error: Object.assign(new Error(message), { context: { status: 409, json: async () => ({ error: message }) } }) };
  }
  return { data: { deleted: true, deletedUsers: (result.data as { deleted_users: number }).deleted_users, filesRemoved: true }, error: null };
}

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

// ---------------------------------------------------------------------------
// Dashboard, Money, Growth and usage, Needs you (platform_money, platform_growth,
// platform_today and their writes). A sample business at the size of the owner's
// mockup (123 paying businesses, 230 trackers: MRR $2,794.61), generated relative
// to today so every chart has a year of history. Like the database it returns
// counts; the pages work out dollars from the list prices. Sample businesses are
// named "Sample Gym 05", "Sample Coach 27"; Needs you's business items come from
// the demo businesses above, so their links and actions work and an item goes
// away once its cause does (Give free access to a business that hasn't subscribed).

const PLANS_NOW: PlanCounts = { gym_month: 15, gym_year: 3, trainer_month: 64, trainer_year: 41, tracker_month: 150, tracker: 80 };
const PLAN_KEY_LIST: PlanKey[] = ["gym_month", "gym_year", "trainer_month", "trainer_year", "tracker_month", "tracker"];
const HISTORY_DAYS = 365;
const MOCK_RANGES = [7, 30, 90, 365];
const LIVE_FUNCTIONS = [
  "apple-subscription-sync",
  "attendance-ingest",
  "calendar-feed",
  "delete-account",
  "invite-staff",
  "member-automations",
  "mtdrb-mcp",
  "platform-alerts",
  "platform-delete-business",
  "platform-invite-gym",
  "push-send",
];

const r2 = (n: number) => Math.round(n * 100) / 100;
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);
/** The UTC day `k` days before `now`. */
const dayBefore = (k: number, now: number) => utcDay(new Date(now - k * DAY));
/** Whole days from a UTC day to today's. */
const daysSince = (day: string, now: number) => Math.round((Date.parse(utcDay(new Date(now))) - Date.parse(day)) / DAY);

/** Splits `total` in proportion to `weights` into whole numbers that add up to it (largest remainder). */
function apportion(total: number, weights: number[]): number[] {
  const all = sum(weights);
  if (total <= 0 || all <= 0) return weights.map(() => 0);
  const shares = weights.map((w) => (total * w) / all);
  const out = shares.map(Math.floor);
  const order = shares.map((s, i) => [s - out[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  const left = total - sum(out);
  for (let i = 0; i < left; i++) out[order[i][1]] += 1;
  return out;
}

function parseRange(args: Record<string, unknown>): RangeDays | null {
  const days = Number(args.p_days);
  return MOCK_RANGES.includes(days) ? (days as RangeDays) : null;
}

/** Live subscriptions per plan `k` days ago: rising over the year to today's. */
function planCountsAt(k: number): PlanCounts {
  const progress = Math.max(0, Math.min(1, (HISTORY_DAYS - k) / HISTORY_DAYS));
  const share = 0.08 + 0.92 * Math.pow(progress, 1.35);
  const out = {} as PlanCounts;
  for (const plan of PLAN_KEY_LIST) out[plan] = Math.round(PLANS_NOW[plan] * share);
  return out;
}

/** People active in the 7 days up to `k` days ago: 2,940 now, 2,797 a week ago. */
function activePeopleAt(k: number): number {
  if (k <= 7) return Math.round(2940 - (143 * k) / 7);
  const progress = Math.max(0, (HISTORY_DAYS - k) / (HISTORY_DAYS - 7));
  return Math.round(2797 * (0.15 + 0.85 * Math.pow(progress, 1.8)));
}

function snapshotAt(k: number, now: number): DailySnapshot {
  const counts = planCountsAt(k);
  return {
    day: dayBefore(k, now),
    ...counts,
    paying_businesses: counts.gym_month + counts.gym_year + counts.trainer_month + counts.trainer_year,
    paying_customers: counts.tracker_month + counts.tracker,
    active_people_7d: activePeopleAt(k),
  };
}

/** Sign-ups in the last 30 days, as in the mockup; earlier days follow the same rate, smaller further back. */
const SIGNUPS_30 = { customers: 1190, trainers: 72, gyms: 22 } as const;
const WEEKDAY_WEIGHT = [1.1, 1.05, 1, 1, 0.95, 0.8, 0.9]; // Sunday..Saturday (UTC)

/** Index k = days ago, 0..729 (two years, for the 12-month range and the year before it). */
function signupSeries(now: number): SignupsDay[] {
  const weights = Array.from({ length: 730 }, (_, k) => {
    const growth = 0.2 + 0.8 * Math.pow((730 - k) / 730, 1.6);
    return growth * WEEKDAY_WEIGHT[new Date(now - k * DAY).getUTCDay()];
  });
  const out: SignupsDay[] = weights.map((_, k) => ({ day: dayBefore(k, now), customers: 0, trainers: 0, gyms: 0 }));
  const recent = weights.slice(0, 30);
  for (const kind of ["customers", "trainers", "gyms"] as const) {
    apportion(SIGNUPS_30[kind], recent).forEach((n, k) => (out[k][kind] = n));
    // Cumulative rounding keeps a small daily rate (about one gym in two days) honest.
    const rate = SIGNUPS_30[kind] / sum(recent);
    let running = 0;
    let shown = 0;
    for (let k = 30; k < 730; k++) {
      running += rate * weights[k];
      const total = Math.round(running);
      out[k][kind] = total - shown;
      shown = total;
    }
  }
  return out;
}

const COUNTRY_SPLIT = { codes: ["SA", "AE", "KW", "BH", "QA", "OM", "unknown"], businesses: [32, 24, 14, 10, 6, 4, 4], subscribed: [10, 8, 4, 3, 2, 1, 1] };

const TAX: Record<string, number> = { SA: 0.1304, AE: 0.0476, BH: 0.0909, OM: 0.0476, KW: 0, QA: 0 };
const COMMISSION = 0.15;

interface MockEvent {
  hours: number;
  type: string;
  env: "PRODUCTION" | "SANDBOX";
  plan: PlanKey;
  country: string;
  price: number | null;
  cancel_reason?: string;
  trial?: boolean;
  /** A demo business above, a sample business, or a customer. */
  who: { tenant: string } | { sample: string; kind: "gym" | "trainer"; user: string } | { customer: string };
}

// The latest App Store events, about three days of them.
const MOCK_EVENTS: MockEvent[] = [
  { hours: 0.4, type: "RENEWAL", env: "PRODUCTION", plan: "tracker_month", country: "AE", price: 4.99, who: { customer: "demo-u-101" } },
  { hours: 1.2, type: "INITIAL_PURCHASE", env: "PRODUCTION", plan: "tracker_month", country: "SA", price: 0, trial: true, who: { customer: "demo-u-102" } },
  { hours: 2.6, type: "RENEWAL", env: "PRODUCTION", plan: "trainer_month", country: "KW", price: 12.99, who: { sample: "Sample Coach 27", kind: "trainer", user: "demo-s-u-27" } },
  { hours: 4.1, type: "INITIAL_PURCHASE", env: "PRODUCTION", plan: "trainer_month", country: "SA", price: 0, trial: true, who: { sample: "Sample Coach 31", kind: "trainer", user: "demo-s-u-31" } },
  { hours: 6, type: "RENEWAL", env: "PRODUCTION", plan: "gym_month", country: "AE", price: 24.99, who: { sample: "Sample Gym 05", kind: "gym", user: "demo-s-u-05" } },
  { hours: 8.3, type: "EXPIRATION", env: "PRODUCTION", plan: "tracker_month", country: "BH", price: null, trial: true, who: { customer: "demo-u-103" } },
  { hours: 11, type: "INITIAL_PURCHASE", env: "PRODUCTION", plan: "tracker", country: "OM", price: 49.99, who: { customer: "demo-u-104" } },
  { hours: 14, type: "RENEWAL", env: "PRODUCTION", plan: "tracker_month", country: "QA", price: 4.99, who: { customer: "demo-u-105" } },
  { hours: 19, type: "INITIAL_PURCHASE", env: "PRODUCTION", plan: "trainer_year", country: "AE", price: 129.99, who: { sample: "Sample Coach 12", kind: "trainer", user: "demo-s-u-12" } },
  // demo-c-3, the App Review account, bought the tracker in Apple's sandbox a day ago
  { hours: 22, type: "INITIAL_PURCHASE", env: "SANDBOX", plan: "tracker", country: "BH", price: 49.99, who: { customer: "demo-c-3" } },
  // Coach Yousef subscribed, then Apple refunded it: no plan now
  { hours: 26, type: "CANCELLATION", env: "PRODUCTION", plan: "trainer_month", country: "SA", price: -12.99, cancel_reason: "CUSTOMER_SUPPORT", who: { tenant: "demo-t-11" } },
  { hours: 31, type: "RENEWAL", env: "PRODUCTION", plan: "trainer_month", country: "BH", price: 12.99, who: { sample: "Sample Coach 08", kind: "trainer", user: "demo-s-u-08" } },
  { hours: 37, type: "RENEWAL", env: "PRODUCTION", plan: "tracker_month", country: "KW", price: 4.99, who: { customer: "demo-u-106" } },
  { hours: 42, type: "INITIAL_PURCHASE", env: "PRODUCTION", plan: "trainer_month", country: "SA", price: 12.99, who: { tenant: "demo-t-11" } },
  // Lagoon Gym's renewal failed two days ago (payment issue)
  { hours: 47, type: "BILLING_ISSUE", env: "PRODUCTION", plan: "gym_month", country: "QA", price: null, who: { tenant: "demo-t-12" } },
  { hours: 53, type: "CANCELLATION", env: "PRODUCTION", plan: "trainer_month", country: "KW", price: null, cancel_reason: "UNSUBSCRIBE", who: { sample: "Sample Coach 19", kind: "trainer", user: "demo-s-u-19" } },
  { hours: 58, type: "RENEWAL", env: "PRODUCTION", plan: "tracker_month", country: "SA", price: 4.99, who: { customer: "demo-u-107" } },
  { hours: 61, type: "INITIAL_PURCHASE", env: "SANDBOX", plan: "trainer_month", country: "AE", price: 12.99, who: { tenant: "demo-t-10" } },
  { hours: 66, type: "RENEWAL", env: "PRODUCTION", plan: "gym_month", country: "SA", price: 24.99, who: { sample: "Sample Gym 11", kind: "gym", user: "demo-s-u-11" } },
  { hours: 70, type: "PRODUCT_CHANGE", env: "PRODUCTION", plan: "trainer_month", country: "AE", price: null, who: { sample: "Sample Coach 04", kind: "trainer", user: "demo-s-u-04" } },
];

/** Production refunds older than the latest events (Lagoon Gym's, twelve days ago). */
const OLDER_REFUNDS = [{ hours: 12 * 24, amount: -24.99 }];

function eventRow(e: MockEvent, i: number, now: number): BillingEventSummary {
  const tax = TAX[e.country] ?? 0;
  let who: Pick<BillingEventSummary, "who_kind" | "who_name" | "tenant_id" | "user_id">;
  if ("tenant" in e.who) {
    const t = tenants.find((x) => x.id === (e.who as { tenant: string }).tenant);
    who = { who_kind: t?.kind ?? "gym", who_name: t?.name ?? null, tenant_id: t?.id ?? null, user_id: t ? `${t.id}:u1` : null };
  } else if ("sample" in e.who) {
    // Not one of the demo businesses, so no tenant page to link to.
    who = { who_kind: e.who.kind, who_name: e.who.sample, tenant_id: null, user_id: e.who.user };
  } else {
    who = { who_kind: "customer", who_name: null, tenant_id: null, user_id: e.who.customer };
  }
  return {
    event_id: `demo-evt-${String(i + 1).padStart(2, "0")}`,
    event_at: new Date(now - e.hours * HOUR).toISOString(),
    type: e.type,
    environment: e.env,
    plan_key: e.plan,
    country_code: e.country,
    price: e.price,
    proceeds: e.price === null ? null : r2(e.price * (1 - tax - COMMISSION)),
    cancel_reason: e.cancel_reason ?? null,
    trial: e.trial ?? false,
    ...who,
  };
}

/** Totals over the window: the mockup's 30-day figures, scaled by the business's size over other windows. */
function moneyTotals(days: RangeDays): MoneyTotals {
  const revenue = (n: number) => sum(Array.from({ length: n }, (_, k) => mrr(planCountsAt(k))));
  const scale = revenue(days) / revenue(30);
  // Billed includes the two refunded sales, so 30-day proceeds are $2,696.04.
  const billed = r2(3465.18 * scale);
  const commission = r2(514.08 * scale);
  const tax = r2(217.08 * scale);
  const inWindow = (hours: number) => hours * HOUR <= days * DAY;
  const refunds = [
    ...MOCK_EVENTS.filter(
      (e) => e.env === "PRODUCTION" && e.type === "CANCELLATION" && e.cancel_reason === "CUSTOMER_SUPPORT" && inWindow(e.hours),
    ).map((e) => -Math.abs(e.price ?? 0)),
    ...OLDER_REFUNDS.filter((r) => inWindow(r.hours)).map((r) => r.amount),
  ];
  // Beyond 30 days, a few older tracker refunds in proportion.
  const older = days > 30 ? Math.round(2 * (scale - 1)) : 0;
  for (let i = 0; i < older; i++) refunds.push(-49.99);
  const refundsAmount = r2(sum(refunds));
  return {
    billed,
    commission,
    tax,
    // As platform_money: proceeds = billed + refunds (negative) − commission − tax.
    proceeds: r2(billed + refundsAmount - commission - tax),
    refunds_count: refunds.length,
    refunds_amount: refundsAmount,
  };
}

const isYearly = (plan: PlanKey) => plan === "gym_year" || plan === "trainer_year" || plan === "tracker";
/** Share of a plan's subscribers lost in a week: 1.2% of a monthly plan's, 0.4% of a yearly one's. */
const weeklyLoss = (plan: PlanKey) => (isYearly(plan) ? 0.004 : 0.012);

/** Weekly gained, came back and lost per plan; their net is exactly the change in the snapshots. */
function moneyMovements(days: RangeDays, now: number): PlanMovement[] {
  const out: PlanMovement[] = [];
  const thisMonday = weekStartOf(dayBefore(0, now));
  for (let week = weekStartOf(dayBefore(days, now)); week <= thisMonday; week = utcDay(new Date(Date.parse(week) + 7 * DAY))) {
    const startK = daysSince(week, now);
    const before = planCountsAt(startK + 1);
    const after = planCountsAt(Math.max(0, startK - 6));
    const weekNumber = Math.floor(Date.parse(week) / (7 * DAY));
    for (const plan of PLAN_KEY_LIST) {
      const change = after[plan] - before[plan];
      const lost = Math.round(before[plan] * weeklyLoss(plan));
      let cameBack = !isYearly(plan) && before[plan] >= 10 && weekNumber % 3 === 0 ? 1 : 0;
      let gained = change + lost - cameBack;
      if (gained < 0) {
        cameBack = 0;
        gained = change + lost;
      }
      if (gained || cameBack || lost) out.push({ week_start: week, plan_key: plan, gained, came_back: cameBack, lost });
    }
  }
  return out;
}

/**
 * Gained, came back and lost per plan over the last min(days, 30) days, by
 * event time (platform_money's `recent`). The same rates as the weekly
 * movements (losses per week, one comeback in three weeks for a monthly plan),
 * and like them its net is exactly the change in the snapshots over those days.
 */
function moneyRecent(days: RangeDays): RecentMovements {
  const recentDays = Math.min(days, 30);
  const before = planCountsAt(recentDays);
  const after = planCountsAt(0);
  const byPlan = {} as RecentMovements["by_plan"];
  for (const plan of PLAN_KEY_LIST) {
    const change = after[plan] - before[plan];
    const lost = Math.round((before[plan] * weeklyLoss(plan) * recentDays) / 7);
    let cameBack = !isYearly(plan) && before[plan] >= 10 ? Math.floor(recentDays / 21) : 0;
    let gained = change + lost - cameBack;
    if (gained < 0) {
      cameBack = 0;
      gained = change + lost;
    }
    byPlan[plan] = { gained, came_back: cameBack, lost };
  }
  return { days: recentDays, by_plan: byPlan };
}

interface MockCost {
  id: string;
  name: string;
  amount: number;
  period: "month" | "year";
}

const costs: MockCost[] = [
  { id: "demo-cost-1", name: "Apple Developer Program", amount: 99, period: "year" },
  { id: "demo-cost-2", name: "Supabase Pro", amount: 25, period: "month" },
  { id: "demo-cost-3", name: "Vercel Pro", amount: 20, period: "month" },
  { id: "demo-cost-4", name: "Resend", amount: 0, period: "month" },
  { id: "demo-cost-5", name: "mtdrb.net domain", amount: 15, period: "year" },
];
let costId = costs.length + 1;

function mockMoney(days: RangeDays): PlatformMoney {
  const now = Date.now();
  const countries = COUNTRY_SPLIT.codes.slice(0, 6);
  // Each plan's subscribers split across the six countries (it adds up to the plan counts).
  const split = Object.fromEntries(PLAN_KEY_LIST.map((plan) => [plan, apportion(PLANS_NOW[plan], [34, 28, 15, 11, 7, 5])]));
  const freeEnding = tenants.filter((t) => {
    const end = t.sub?.payment_provider === "manual" ? t.sub.current_period_end : null;
    return accessState(t.sub) === "complimentary" && !!end && Date.parse(end) <= now + 30 * DAY;
  }).length;
  return {
    generated_at: new Date(now).toISOString(),
    days,
    plans: { ...PLANS_NOW },
    paying: {
      businesses: PLANS_NOW.gym_month + PLANS_NOW.gym_year + PLANS_NOW.trainer_month + PLANS_NOW.trainer_year,
      customers: PLANS_NOW.tracker_month + PLANS_NOW.tracker,
    },
    // Lagoon Gym's renewal failed; a gym and four trainers turned renewal off.
    past_due: { gym_month: 1, gym_year: 0, trainer_month: 0, trainer_year: 0 },
    turning_off: { gym_month: 1, gym_year: 0, trainer_month: 3, trainer_year: 1 },
    trials: { gym_month: 2, gym_year: 1, trainer_month: 9, trainer_year: 4, tracker_month: 38, tracker: 17 },
    trials_turning_off: 12,
    snapshots: Array.from({ length: days + 1 }, (_, i) => snapshotAt(days - i, now)),
    movements: moneyMovements(days, now),
    recent: moneyRecent(days),
    totals: moneyTotals(days),
    by_country: countries.map((country_code, i) => {
      const row = { country_code } as CountryPlanCounts;
      for (const plan of PLAN_KEY_LIST) row[plan] = split[plan][i];
      return row;
    }),
    coming_up: {
      // Monthly plans all renew within 30 days (less those turning off or with a payment issue); yearly about a twelfth.
      renewals: { gym_month: 13, gym_year: 0, trainer_month: 61, trainer_year: 3, tracker_month: 141, tracker: 7 },
      free_ending: freeEnding,
    },
    recent_events: MOCK_EVENTS.map((e, i) => eventRow(e, i, now)).slice(0, 20),
    costs: costs.map((c) => ({ ...c })),
  };
}

const COHORT_SHAPE = [64, 47, 41, 37, 34, 32, 31, 30];

/** What people use: figures for 30 days, stretched or shrunk for the other ranges. */
function mockFeatureUse(days: RangeDays): PlatformFeatureUse {
  const often = (n: number) => Math.max(n > 0 ? 1 : 0, Math.round((n * days) / 30));
  // A shorter week reaches fewer of them; "now" rows never change.
  const reach = (n: number) => (days === 7 ? Math.round(n * 0.7) : n);
  const feature = (key: BusinessFeatureKey, gyms: number, trainers: number, uses: number, isNow = false) => ({
    key, now: isNow, gyms: isNow ? gyms : reach(gyms), trainers: isNow ? trainers : reach(trainers), uses: isNow ? uses : often(uses),
  });
  const customer = (key: CustomerFeatureKey, people: number, uses: number, isNow = false) => ({
    key, now: isNow, people: isNow ? people : reach(people), uses: isNow ? uses : often(uses),
  });
  const most = <T extends { uses: number }>(rows: T[], used: (row: T) => number) =>
    rows.sort((a, b) => used(b) - used(a) || b.uses - a.uses);
  const quiet = tenants
    .filter((t) => t.id === "demo-t-5" || t.id === "demo-t-12")
    .map((t) => ({ id: t.id, name: t.name, kind: t.kind, last_used: t.id === "demo-t-12" ? null : ago(23), last_sign_in: ago(t.id === "demo-t-12" ? 60 : 21) }))
    .reverse();
  return {
    generated_at: new Date().toISOString(),
    days,
    businesses: { gyms: 29, trainers: 41 },
    features: most([
      feature("plan_sales", 26, 33, 612), feature("bookings", 24, 30, 3480), feature("check_ins", 22, 0, 9120),
      feature("shop", 11, 0, 745), feature("coached_sessions", 9, 34, 1260), feature("programmes", 5, 27, 188),
      feature("client_files", 7, 29, 402), feature("expenses", 17, 12, 231), feature("tasks", 14, 3, 176),
      feature("messages", 13, 16, 920), feature("leads", 12, 9, 143), feature("promo_codes", 6, 5, 61), feature("page_visits", 19, 27, 5120),
      feature("app_requests", 15, 22, 214), feature("share_links", 4, 19, 97), feature("app_members", 21, 35, 1184, true),
      feature("listing", 16, 28, 44, true), feature("repeat_invoices", 8, 14, 96, true), feature("custom_roles", 6, 0, 11, true),
      feature("door_readers", 3, 0, 4, true), feature("calendar", 2, 12, 14, true), feature("ai_apps", 0, 8, 9, true),
      feature("invite_link", 23, 31, 54, true),
    ], (r) => r.gyms + r.trainers),
    customers: reach(1430),
    customer_features: most([
      customer("workouts", 742, 6980), customer("meals", 611, 18240), customer("water", 388, 4120), customer("body", 296, 803),
      customer("daily_check_ins", 905, 7630), customer("weekly_check_ins", 143, 362), customer("challenges", 121, 140),
      customer("events", 98, 133), customer("requests", 87, 96), customer("friends_invited", 29, 41), customer("goals", 690, 690, true),
      customer("communities", 351, 402, true), customer("sharing", 204, 211, true), customer("notifications", 1407, 1512, true),
      customer("apple_health", 436, 436, true),
    ], (r) => r.people),
    quiet_total: quiet.length,
    quiet,
  };
}

function mockGrowth(days: RangeDays): PlatformGrowth {
  const now = Date.now();
  const series = signupSeries(now);
  const window = series.slice(0, days);
  const total = (rows: SignupsDay[], kind: "customers" | "trainers" | "gyms") => sum(rows.map((r) => r[kind]));
  const gyms = total(window, "gyms");
  const trainers = total(window, "trainers");
  const customers = total(window, "customers");
  const before = series.slice(days, days * 2);
  const step = (n: number, ratio: number) => Math.round(n * ratio);
  const gym = { signed_up: gyms, confirmed: step(gyms, 20 / 22), first_member: step(gyms, 15 / 22), subscribed: step(gyms, 9 / 22) };
  const trainer = {
    signed_up: trainers, confirmed: step(trainers, 61 / 72), first_member: step(trainers, 48 / 72), subscribed: step(trainers, 20 / 72),
  };
  const businesses = apportion(gyms + trainers, COUNTRY_SPLIT.businesses);
  const subscribed = apportion(gym.subscribed + trainer.subscribed, COUNTRY_SPLIT.subscribed);

  const today = dayBefore(0, now);
  const thisMonday = weekStartOf(today);
  const mondayBefore = (weeks: number) => utcDay(new Date(Date.parse(thisMonday) - weeks * 7 * DAY));
  const activeWeekly: PlatformGrowth["active_weekly"] = [];
  const firstWeek = weekStartOf(dayBefore(days, now));
  for (let week = firstWeek < mondayBefore(3) ? firstWeek : mondayBefore(3); week <= thisMonday; week = utcDay(new Date(Date.parse(week) + 7 * DAY))) {
    const startK = daysSince(week, now);
    const people =
      week === thisMonday
        ? Math.round(activePeopleAt(0) * Math.sqrt((startK + 1) / 7)) // the week so far
        : activePeopleAt(startK - 6);
    activeWeekly.push({ week_start: week, people });
  }

  const cohorts = Array.from({ length: 8 }, (_, i) => {
    const week = mondayBefore(7 - i);
    const startK = daysSince(week, now);
    const people = sum(series.slice(Math.max(0, startK - 6), startK + 1).map((d) => d.customers));
    const weeks = COHORT_SHAPE.map((base, n) =>
      Date.parse(week) + (n + 1) * 7 * DAY <= now ? base + ((i * 7 + n * 3) % 5) - 2 : null,
    );
    return { week_start: week, people, weeks };
  });

  return {
    generated_at: new Date(now).toISOString(),
    days,
    signups_daily: [...window].reverse(),
    previous_total: total(before, "customers") + total(before, "trainers") + total(before, "gyms"),
    by_country: COUNTRY_SPLIT.codes
      .map((country, i) => ({ country, businesses: businesses[i], subscribed: Math.min(subscribed[i], businesses[i]) }))
      .filter((r) => r.businesses > 0),
    business_funnel: { gym, trainer, median_days_to_subscribe: days === 7 ? 3 : days === 30 ? 4.5 : days === 90 ? 5.2 : 6.1 },
    customer_funnel: {
      signed_up: customers,
      confirmed: step(customers, 1071 / 1190),
      active_week1: step(customers, 702 / 1190),
      linked: step(customers, 388 / 1190),
      bought_tracker: step(customers, 86 / 1190),
    },
    active_weekly: activeWeekly,
    cohorts,
    activity: {
      workouts: [4812, 4530],
      meals: [9120, 8875],
      checkins: [2210, 2190],
      badges: [640, 590],
      sessions_booked: [1320, 1245],
      sessions_held: [1104, 1060],
      no_shows: [47, 52],
      gym_visits: [3890, 3720],
      community_events: [18, 15],
      event_signups: [212, 188],
    },
    active_people_7d: [activePeopleAt(0), activePeopleAt(7)],
  };
}

/** Needs you keys the owner hid, with when they come back. */
const hiddenItems = new Map<string, string>();
const TODAY_KEY = /^(function|reports|site|email|sync|payment|ending|ending-tracker|stuck|setup|crash|push):[A-Za-z0-9_.:-]{1,180}$/;

function todayItems(now: number): TodayItem[] {
  const base = { detail: null, tenant_id: null, user_id: null, email: null };
  const items: TodayItem[] = [
    {
      ...base,
      key: "function:attendance-ingest",
      urgency: "urgent",
      kind: "function",
      title: "attendance-ingest is failing",
      detail: "3 errors in the last hour. Last: the door reader's signature didn't match.",
      since: new Date(now - 42 * 60_000).toISOString(),
    },
  ];
  items.push(...mockProblemItems(loopsDeps).map((item) => ({ ...base, ...item })));
  for (const t of tenants) {
    const state = accessState(t.sub);
    const who = { tenant_id: t.id, user_id: `${t.id}:u1`, email: t.admin_email };
    if (state === "past_due" && !t.sub?.sandbox) {
      items.push({
        ...base, ...who, key: `payment:${t.id}`, urgency: "today", kind: "payment",
        title: `${t.name}: payment issue`,
        detail: `Apple couldn't take the renewal. Access continues until ${formatDate(t.sub?.grace_until ?? null)}.`,
        since: t.sub?.current_period_end ?? null,
      });
    }
    const end = t.sub?.payment_provider === "manual" ? t.sub.current_period_end : null;
    if (state === "complimentary" && end && Date.parse(end) <= now + 3 * DAY) {
      const left = Math.max(0, Math.ceil((Date.parse(end) - now) / DAY));
      items.push({
        ...base, ...who, key: `ending:${t.id}`, urgency: "today", kind: "ending",
        title: `${t.name}: free access ends in ${left} day${left === 1 ? "" : "s"}`,
        detail: `Free access from this console ends on ${formatDate(end)}.`,
        since: new Date(Date.parse(end) - 3 * DAY).toISOString(),
      });
    }
    if (state === "awaiting_activation" && now - Date.parse(t.created_at) >= 3 * DAY) {
      const age = Math.floor((now - Date.parse(t.created_at)) / DAY);
      items.push({
        ...base, ...who, key: `stuck:${t.id}`, urgency: "today", kind: "stuck",
        title: `${t.name} hasn't subscribed`,
        detail: `Signed up ${age} days ago and still has no plan.`,
        since: t.created_at,
      });
    }
  }
  for (const c of customers) {
    const until = c.free?.until ?? null;
    if (customerState(c) === "free" && until && Date.parse(until) <= now + 3 * DAY) {
      items.push({
        ...base, key: `ending-tracker:${c.user_id}`, urgency: "today", kind: "ending-tracker",
        title: `${c.email}: free personal tracker ends ${formatDate(until)}`,
        user_id: c.user_id, email: c.email,
        since: new Date(Date.parse(until) - 3 * DAY).toISOString(),
      });
    }
  }
  const time = (iso: string | null) => (iso ? Date.parse(iso) : Infinity);
  return items.sort(
    (a, b) => Number(a.urgency !== "urgent") - Number(b.urgency !== "urgent") || time(a.since) - time(b.since),
  );
}

function mockToday(): PlatformToday {
  const now = Date.now();
  const minutes = (n: number) => new Date(now - n * 60_000).toISOString();
  const all = todayItems(now);
  const isHidden = (key: string) => {
    const until = hiddenItems.get(key);
    return !!until && Date.parse(until) > now;
  };
  const items = all.filter((i) => !isHidden(i.key));
  const today = signupSeries(now)[0];
  const newAccounts = today.customers + today.trainers + today.gyms;
  // Email sign-ups from 24 hours to 1 hour ago, as the database counts them: most
  // of the new accounts (the rest signed up with Apple, were invited, or signed up
  // in the last hour and still have time to confirm).
  const emailSignups = Math.round(newAccounts * 0.8);
  const events = MOCK_EVENTS.map((e, i) => eventRow(e, i, now));
  // The last morning email: today's 04:00 UTC, or yesterday's before then.
  const morning = new Date(now);
  morning.setUTCHours(4, 1, 0, 0);
  if (morning.getTime() > now) morning.setTime(morning.getTime() - DAY);
  const minutesToday = Math.floor((now - Date.parse(dayBefore(0, now))) / 60_000);

  return {
    generated_at: new Date(now).toISOString(),
    headline: {
      new_accounts_24h: newAccounts,
      paying: PLANS_NOW.gym_month + PLANS_NOW.gym_year + PLANS_NOW.trainer_month + PLANS_NOW.trainer_year,
      open_items: items.length,
    },
    items,
    hidden: all
      .filter((i) => isHidden(i.key))
      .map((i) => ({ key: i.key, title: i.title, hidden_until: hiddenItems.get(i.key) as string })),
    job: { last_check_at: minutes(6), last_morning_at: morning.toISOString() },
    health: {
      site: {
        ok: true,
        consecutive_failures: 0,
        checked_at: minutes(6),
        detail: {
          addresses: [
            { url: "https://mtdrb.net", ok: true, status: 200, ms: 184, error: null },
            { url: "https://www.mtdrb.net", ok: true, status: 200, ms: 231, error: null },
          ],
        },
      },
      site_days: Array.from({ length: 30 }, (_, i) => {
        const k = 29 - i;
        return { day: dayBefore(k, now), checks: k === 0 ? Math.floor(minutesToday / 15) + 1 : 96, failed: k === 12 ? 2 : k === 23 ? 1 : 0 };
      }),
      setup: { ok: true, missing: [], checked_at: minutes(6) },
      functions: [
        { name: "attendance-ingest", errors_24h: 3, errors_7d: 5, last_error_at: minutes(9), last_message: "Signature check failed for a door reader" },
        { name: "mtdrb-mcp", errors_24h: 0, errors_7d: 1, last_error_at: new Date(now - 3 * DAY).toISOString(), last_message: "Request timed out" },
        ...LIVE_FUNCTIONS.filter((n) => n !== "attendance-ingest" && n !== "mtdrb-mcp").map((name) => ({
          name, errors_24h: 0, errors_7d: 0, last_error_at: null, last_message: null,
        })),
      ],
      signup_emails: { signed_up_24h: emailSignups, confirmed_within_hour: Math.round(emailSignups * 0.87) },
      billing: {
        events_24h: events.filter((e) => Date.parse(e.event_at) > now - DAY).length,
        last_event_at: events[0]?.event_at ?? null,
        sync_errors_7d: 0,
      },
      problems: mockProblemCounts(loopsDeps),
      notifications: {
        on: true, phones: 1612, waiting: 3, sent_24h: 187, failed_24h: 2, problem: null, problem_at: null, working_at: minutes(2),
      },
      alerts_sent: [
        { sent_at: minutes(35), kind: "urgent" as const, subject: "MTDRB: 1 urgent – attendance-ingest is failing", ok: true },
        ...Array.from({ length: 8 }, (_, d) => {
          const subject = d === 0 ? `MTDRB morning: ${all.length} items open` : `MTDRB morning: ${3 + (d % 3)} items open`;
          const at = morning.getTime() - d * DAY;
          const sent = { sent_at: new Date(at).toISOString(), kind: "morning" as const, subject, ok: true };
          // Five days ago Resend timed out; the next run, 15 minutes later, sent it.
          return d === 5 ? [{ ...sent, sent_at: new Date(at + 15 * 60_000).toISOString() }, { ...sent, ok: false }] : [sent];
        }).flat(),
      ],
      recent_changes: auditRows(null).slice(0, 10) as unknown as PlatformAuditEntry[],
    },
  };
}

function badCost(args: Record<string, unknown>): MockResult | null {
  const name = String(args.p_name ?? "").trim();
  const amount = Number(args.p_amount);
  if (name.length < 1 || name.length > 80) return fail("Give the cost a name of 1 to 80 characters", "23514");
  if (!Number.isFinite(amount) || amount < 0) return fail("The amount can't be negative", "23514");
  if (args.p_period !== "month" && args.p_period !== "year") return fail("The period must be month or year");
  return null;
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
          // open 5 hours: under Needs you's 20-hour line, so no reports: item
          communities: mockCommunityFacts(),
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
      const customer = customers.findIndex((c) => c.user_id === args.p_user_id);
      if (customer >= 0) {
        const { email, user_id } = customers[customer];
        if (String(args.p_confirm_email ?? "").trim().toLowerCase() !== email.toLowerCase()) {
          return fail("The confirmation email does not match this user");
        }
        customers.splice(customer, 1);
        logAudit("delete_user", null, { reason: String(args.p_reason).trim(), email, user_id, reassigned_to: null, reassigned: {} });
        return { error: null, data: { user_id, deleted: true, reassigned: 0 } };
      }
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
      const filters = ["all", "subscribed", "trial", "free", "test", "lapsed", "none", "banned"];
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
            all: all.length, subscribed: count("subscribed"), trial: count("trial"), free: count("free"), test: count("test"),
            lapsed: count("lapsed"), none: count("none"), banned: customers.filter(banned).length,
          },
          rows: matched.slice(offset, offset + limit).map(({ c, state }) => ({
            user_id: c.user_id, email: c.email, created_at: c.created_at, last_sign_in_at: c.last_sign_in_at,
            banned: banned(c),
            tracking: {
              state, expires_at: c.purchase?.expires_at ?? null, cancel_at: c.purchase?.cancel_at ?? null, free_until: c.free?.until ?? null,
              free_active: c.free ? c.free.until === null || Date.parse(c.free.until) > Date.now() : null, friend_until: c.friends?.until ?? null,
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
            email_confirmed: emailConfirmed(c.user_id, c.last_sign_in_at),
          },
          tracking: {
            state: customerState(c),
            purchase: c.purchase,
            free_access: c.free
              ? { until: c.free.until, active: c.free.until === null || Date.parse(c.free.until) > Date.now(), given_at: c.free.given_at }
              : null,
            friends: c.friends ?? { until: null, saved_days: 0, came_from_friend: false, invited: 0, earned: 0 },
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
      if (state === "subscribed" || state === "trial" || state === "test") {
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

    case "platform_money":
    case "platform_growth": {
      const days = parseRange(args);
      if (!days) return fail("p_days must be 7, 30, 90 or 365");
      return { error: null, data: name === "platform_money" ? mockMoney(days) : mockGrowth(days) };
    }

    case "platform_feature_use": {
      const days = parseRange(args);
      if (!days) return fail("p_days must be 7, 30, 90 or 365");
      return { error: null, data: mockFeatureUse(days) };
    }

    case "platform_today":
      return { error: null, data: mockToday() };

    case "platform_save_cost": {
      const bad = badCost(args);
      if (bad) return bad;
      const fields = { name: String(args.p_name).trim(), amount: r2(Number(args.p_amount)), period: args.p_period as "month" | "year" };
      let cost: MockCost | undefined;
      if (args.p_id === null || args.p_id === undefined) {
        cost = { id: `demo-cost-${costId++}`, ...fields };
        costs.push(cost);
      } else {
        cost = costs.find((c) => c.id === args.p_id);
        if (!cost) return fail("Cost not found", "P0002");
        Object.assign(cost, fields);
      }
      logAudit("save_cost", null, { ...fields });
      return { error: null, data: cost.id };
    }

    case "platform_delete_cost": {
      const at = costs.findIndex((c) => c.id === args.p_id);
      if (at < 0) return fail("Cost not found", "P0002");
      const [cost] = costs.splice(at, 1);
      logAudit("delete_cost", null, { name: cost.name, amount: cost.amount, period: cost.period });
      return { error: null, data: null };
    }

    case "platform_hide_today_item":
    case "platform_unhide_today_item": {
      const key = String(args.p_key ?? "");
      if (!TODAY_KEY.test(key)) return fail("Unknown item");
      if (name === "platform_hide_today_item") {
        hiddenItems.set(key, new Date(Date.now() + 7 * DAY).toISOString());
        logAudit("hide_item", null, { key });
      } else {
        hiddenItems.delete(key);
        logAudit("unhide_item", null, { key });
      }
      return { error: null, data: null };
    }

    default:
      // Deliberately NOT the analytics fallback the generic mock uses: an
      // unknown platform_* call must surface as an error, never as data.
      return mockPlatformControls(name, args, controlsDeps) ?? mockPlatformRecipes(name, args, controlsDeps) ?? mockPlatformLoops(name, args, loopsDeps) ?? fail(`Mock backend has no ${name}`, "MOCK");
  }
}
