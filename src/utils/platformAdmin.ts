import type {
  AccessState,
  AppStoreSummary,
  BusinessKind,
  CustomerFilter,
  CustomerSort,
  CustomerTrackingState,
  PlanTier,
  PlatformAdminStatus,
  PlatformAuditEntry,
  SubscriptionSummary,
  TenantFilter,
  TenantSort,
} from "../types/platformAdmin";

/**
 * Pure helpers for the platform-owner console. Authorisation is enforced in the
 * database (platform_admin_status / require_platform_admin); nothing here is a
 * security boundary.
 */

/**
 * True for /superadmin and anything below it, on a path-segment boundary so
 * look-alikes such as /superadminfoo do not match.
 */
export function isPlatformAdminPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname === "/superadmin" || pathname.startsWith("/superadmin/");
}

/**
 * Strictly parses the RPC result. Only the two documented non-denied values
 * pass through; anything else (including the mock client's fallback object)
 * is treated as not_admin.
 */
export function parsePlatformAdminStatus(raw: unknown): PlatformAdminStatus {
  if (raw === "ok") return "ok";
  if (raw === "mfa_required") return "mfa_required";
  return "not_admin";
}

/**
 * How a business has access now. Businesses subscribe themselves in MTDRB Go
 * (App Store); a few gyms are still billed by Paddle; the owner can give free
 * access. A business with no plan yet is "Not subscribed" (the state's stored
 * name, awaiting_activation, dates from manual activation).
 */
export const ACCESS_STATE_LABEL: Record<AccessState, string> = {
  awaiting_activation: "Not subscribed",
  paid: "Paying",
  complimentary: "Free access",
  trialing: "Free trial",
  past_due: "Payment issue",
  inactive: "No access",
};

export const ACCESS_STATE_TONE: Record<AccessState, string> = {
  awaiting_activation:
    "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
  paid: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300",
  complimentary: "bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300",
  trialing: "bg-violet-100 text-violet-800 dark:bg-violet-900/30 dark:text-violet-300",
  past_due: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
  inactive: "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300",
};

export const TENANT_FILTERS: Array<{ value: TenantFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "paid", label: "Paying" },
  { value: "awaiting_activation", label: "Not subscribed" },
  { value: "complimentary", label: "Free access" },
  { value: "trialing", label: "Free trial" },
  { value: "past_due", label: "Payment issue" },
  { value: "inactive", label: "No access" },
  { value: "ending_soon", label: "Ending soon" },
  { value: "suspended", label: "Suspended" },
];

export const TENANT_SORTS: Array<{ value: TenantSort; label: string }> = [
  { value: "created_desc", label: "Newest first" },
  { value: "created_asc", label: "Oldest first" },
  { value: "name_asc", label: "Name A-Z" },
  { value: "period_end_asc", label: "Renews or ends soonest" },
];

/** tenants.kind, read defensively: anything but "trainer" is a gym. */
export function businessKind(kind: string | null | undefined): BusinessKind {
  return kind === "trainer" ? "trainer" : "gym";
}

export const KIND_LABEL: Record<BusinessKind, string> = {
  gym: "Gym",
  trainer: "Personal trainer",
};

export const KIND_FILTERS: Array<{ value: BusinessKind | ""; label: string }> = [
  { value: "", label: "Gyms and trainers" },
  { value: "gym", label: "Gyms" },
  { value: "trainer", label: "Personal trainers" },
];

/** The word for one business in a sentence: "gym", or "business" for a trainer's. */
export function businessNoun(kind: string | null | undefined): string {
  return businessKind(kind) === "trainer" ? "business" : "gym";
}

/** The one plan each kind of business has: MTDRB Gym, or MTDRB Go Pro for a trainer. */
export function planName(kind: string | null | undefined): string {
  return businessKind(kind) === "trainer" ? "MTDRB Go Pro" : "MTDRB Gym";
}

/**
 * Free access from the console is the business's full plan. It is stored as
 * "pro" (analytics included; an App Store gym is written the same way).
 */
export const GRANT_PLAN_TIER: PlanTier = "pro";

/** Only pro and enterprise unlock the app's Pro features (SubscriptionContext). */
export function isProTier(tier: string | null | undefined): boolean {
  return tier === "pro" || tier === "enterprise";
}

/**
 * The plan in words: "MTDRB Gym · monthly", "MTDRB Go Pro · yearly", "Free MTDRB Gym",
 * or a legacy Paddle gym's "Pro (Paddle)".
 */
export function planLabel(
  subscription: SubscriptionSummary | null | undefined,
  kind: string | null | undefined,
): string {
  if (!subscription) return "—";
  const provider = subscription.payment_provider;
  if (provider === "apple") {
    const name =
      subscription.app_plan === "trainer_pro"
        ? "MTDRB Go Pro"
        : subscription.app_plan === "gym"
          ? "MTDRB Gym"
          : planName(kind);
    const period = subscription.billing_period === "year" ? "yearly" : "monthly";
    return `${name} · ${period}`;
  }
  if (provider === "manual") return `Free ${planName(kind)}`;
  if (provider === "paddle") return `${tierLabel(subscription.plan_tier)} (Paddle)`;
  return tierLabel(subscription.plan_tier);
}

/**
 * When the current access renews or ends: "Renews 3 Jan 2027", "Ends 3 Jan 2027",
 * "No end date" for open-ended free access, or "—".
 */
export function renewalLabel(
  subscription: SubscriptionSummary | null | undefined,
  state: AccessState,
): string {
  if (!subscription) return "—";
  const live = state === "paid" || state === "trialing" || state === "past_due" || state === "complimentary";
  if (!live) return "—";
  if (subscription.payment_provider === "manual") {
    return subscription.current_period_end ? `Ends ${formatDate(subscription.current_period_end)}` : "No end date";
  }
  const end = subscription.ends_at ?? subscription.cancel_at ?? null;
  if (end) return `Ends ${formatDate(end)}`;
  if (state === "past_due") return "Renewal failed";
  return subscription.current_period_end ? `Renews ${formatDate(subscription.current_period_end)}` : "—";
}

export interface PlanPrices {
  gymMonthly: number;
  trainerMonthly: number;
  trainerYearly: number;
  trackerYearly: number;
}

/**
 * Monthly revenue at list prices from live, real App Store subscriptions (test
 * purchases are not in these counts): yearly plans count a twelfth. Before
 * Apple's commission; Apple sets the price in each storefront's currency.
 */
export function estimateMonthlyRevenue(
  appStore: AppStoreSummary | null | undefined,
  trackerSubscriptions: number,
  prices: PlanPrices,
): number {
  // There is no yearly gym plan today; one that appears counts at the monthly price.
  const gyms = ((appStore?.gym_month ?? 0) + (appStore?.gym_year ?? 0)) * prices.gymMonthly;
  const trainers =
    (appStore?.trainer_month ?? 0) * prices.trainerMonthly + (appStore?.trainer_year ?? 0) * (prices.trainerYearly / 12);
  const trackers = trackerSubscriptions * (prices.trackerYearly / 12);
  return Math.round((gyms + trainers + trackers) * 100) / 100;
}

export const GRANT_DURATIONS = [
  { key: "14d", label: "14 days", days: 14 },
  { key: "30d", label: "30 days", days: 30 },
  { key: "90d", label: "90 days", days: 90 },
  { key: "1y", label: "1 year", days: 365 },
  { key: "custom", label: "Until a date…", days: null },
  { key: "none", label: "No end date", days: null },
] as const;

export type GrantDurationKey = (typeof GRANT_DURATIONS)[number]["key"];

const MAX_GRANT_DAYS = 365 * 5;
const DAY_MS = 86_400_000;

export interface GrantInput {
  durationKey: GrantDurationKey;
  /** yyyy-mm-dd, used when durationKey is "custom". */
  customDate: string;
  reason: string;
  /** Typed confirmation, required for "No end date". */
  confirmName: string;
  tenantName: string;
}

export type GrantErrors = Partial<
  Record<"duration" | "reason" | "confirmName", string>
>;

/**
 * Resolves the chosen duration to the ISO timestamp the RPC expects, or null
 * for no expiry. Custom dates run to the end of the chosen local day.
 */
export function computeGrantUntil(
  durationKey: GrantDurationKey,
  customDate: string,
  now: Date = new Date(),
): { until: string | null; error?: string } {
  if (durationKey === "none") return { until: null };

  if (durationKey === "custom") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(customDate)) {
      return { until: null, error: "Choose an end date." };
    }
    const [y, m, d] = customDate.split("-").map(Number);
    const end = new Date(y, m - 1, d, 23, 59, 59, 0);
    if (Number.isNaN(end.getTime()) || end.getMonth() !== m - 1) {
      return { until: null, error: "That is not a valid date." };
    }
    if (end.getTime() <= now.getTime()) {
      return { until: null, error: "The end date must be in the future." };
    }
    if (end.getTime() - now.getTime() > MAX_GRANT_DAYS * DAY_MS) {
      return {
        until: null,
        error: "The end date must be within 5 years. Use “No end date” instead.",
      };
    }
    return { until: end.toISOString() };
  }

  const preset = GRANT_DURATIONS.find((d) => d.key === durationKey);
  const days = preset && preset.days ? preset.days : 0;
  return { until: new Date(now.getTime() + days * DAY_MS).toISOString() };
}

export function validateGrantInput(
  input: GrantInput,
  now: Date = new Date(),
): GrantErrors {
  const errors: GrantErrors = {};

  const reason = input.reason.trim();
  if (reason.length < 3) errors.reason = "Give a short reason (at least 3 characters).";
  else if (reason.length > 500) errors.reason = "Keep the reason under 500 characters.";

  const { error } = computeGrantUntil(input.durationKey, input.customDate, now);
  if (error) errors.duration = error;

  if (
    input.durationKey === "none" &&
    input.confirmName.trim().toLowerCase() !== input.tenantName.trim().toLowerCase()
  ) {
    errors.confirmName = "Type the business name to confirm access with no end date.";
  }

  return errors;
}

/** Who pays: "App Store", "Paddle (legacy)", "Free access" (from this console), or the raw name. */
export function describeSource(provider: string | null | undefined): string {
  if (!provider) return "—";
  if (provider === "apple") return "App Store";
  if (provider === "paddle") return "Paddle (legacy)";
  if (provider === "manual") return "Free access";
  return provider;
}

/**
 * A gym whose access is currently provided by Paddle (only gyms it billed before
 * the App Store). The console must not override it - the owner changes or
 * cancels it in Paddle instead.
 */
export function isPaddleManaged(
  subscription: SubscriptionSummary | null | undefined,
  accessState: AccessState,
): boolean {
  return (
    subscription?.payment_provider === "paddle" &&
    (accessState === "paid" || accessState === "trialing" || accessState === "past_due")
  );
}

/**
 * A gym or trainer whose access is currently paid through the App Store (MTDRB
 * Go). Only the subscriber can cancel it, in their Apple ID settings, so the
 * console must not replace it with a grant while it is live.
 */
export function isAppStoreManaged(
  subscription: SubscriptionSummary | null | undefined,
  accessState: AccessState,
): boolean {
  return (
    subscription?.payment_provider === "apple" &&
    (accessState === "paid" || accessState === "trialing" || accessState === "past_due")
  );
}

/** Any Paddle subscription record, current or not (a late event could overwrite a grant). */
export function hasPaddleHistory(
  subscription: SubscriptionSummary | null | undefined,
): boolean {
  return subscription?.payment_provider === "paddle";
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** "today", "in 5 days", "3 days ago". */
export function formatRelativeDays(
  iso: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "—";
  const days = Math.round((t - now.getTime()) / DAY_MS);
  if (days === 0) return "today";
  if (days > 0) return `in ${days} day${days === 1 ? "" : "s"}`;
  const ago = Math.abs(days);
  return `${ago} day${ago === 1 ? "" : "s"} ago`;
}

export const TENANT_PAGE_SIZE = 25;
export const CUSTOMER_PAGE_SIZE = 25;

export const TRACKING_STATE_LABEL: Record<CustomerTrackingState, string> = {
  subscribed: "Subscribed",
  test: "Test purchase",
  free: "Free access",
  lapsed: "Ended",
  none: "No tracker",
};

export const CUSTOMER_FILTERS: Array<{ value: CustomerFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "subscribed", label: "Subscribed" },
  { value: "free", label: "Free access" },
  { value: "test", label: "Test purchase" },
  { value: "lapsed", label: "Ended" },
  { value: "none", label: "No tracker" },
  { value: "banned", label: "Banned" },
];

export const CUSTOMER_SORTS: Array<{ value: CustomerSort; label: string }> = [
  { value: "created_desc", label: "Newest first" },
  { value: "created_asc", label: "Oldest first" },
  { value: "last_sign_in_desc", label: "Signed in most recently" },
  { value: "email_asc", label: "Email A–Z" },
];

/**
 * The second line under a customer's tracker state: when the App Store year
 * renews or ended, or when free access ends.
 */
export function trackingDetail(tracking: {
  state: CustomerTrackingState;
  expires_at: string | null;
  free_until: string | null;
  free_active?: boolean | null;
}): string {
  switch (tracking.state) {
    case "subscribed":
    case "test":
      return tracking.expires_at ? `Renews ${formatDate(tracking.expires_at)}` : "—";
    case "free":
      return tracking.free_until ? `Until ${formatDate(tracking.free_until)}` : "No end date";
    case "lapsed":
      return tracking.expires_at ? `Ended ${formatDate(tracking.expires_at)}` : tracking.free_until ? `Ended ${formatDate(tracking.free_until)}` : "Ended";
    default:
      return "—";
  }
}

export interface CustomerListQuery {
  q: string;
  filter: CustomerFilter;
  sort: CustomerSort;
  page: number;
}

/** Reads (and sanitises) the Customers list state from the URL query string. */
export function parseCustomerListQuery(search: URLSearchParams): CustomerListQuery {
  const filter = search.get("filter") as CustomerFilter | null;
  const sort = search.get("sort") as CustomerSort | null;
  const page = Number.parseInt(search.get("page") ?? "1", 10);
  return {
    q: (search.get("q") ?? "").slice(0, 100),
    filter: filter && CUSTOMER_FILTERS.some((f) => f.value === filter) ? filter : "all",
    sort: sort && CUSTOMER_SORTS.some((s) => s.value === sort) ? sort : "created_desc",
    page: Number.isFinite(page) && page >= 1 ? page : 1,
  };
}

/** Writes the Customers list state back to a query string, omitting defaults. */
export function serializeCustomerListQuery(query: CustomerListQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.filter !== "all") params.set("filter", query.filter);
  if (query.sort !== "created_desc") params.set("sort", query.sort);
  if (query.page > 1) params.set("page", String(query.page));
  return params;
}

/** "BH" -> "Bahrain". Falls back to the code if the runtime does not know it. */
export function countryName(code: string | null | undefined): string {
  if (!code) return "Not set yet";
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export interface TenantListQuery {
  q: string;
  filter: TenantFilter;
  sort: TenantSort;
  /** "" = every country, "none" = no country set, else an ISO code. */
  country: string;
  /** "" = gyms and trainers, else one kind. */
  kind: BusinessKind | "";
  page: number;
}

const FILTER_VALUES = TENANT_FILTERS.map((f) => f.value);
const SORT_VALUES = TENANT_SORTS.map((s) => s.value);

/** Reads (and sanitises) the Tenants list state from the URL query string. */
export function parseTenantListQuery(search: URLSearchParams): TenantListQuery {
  const filter = search.get("filter") as TenantFilter | null;
  const sort = search.get("sort") as TenantSort | null;
  const page = Number.parseInt(search.get("page") ?? "1", 10);
  const country = (search.get("country") ?? "").trim().toUpperCase();
  const kind = (search.get("type") ?? "").trim().toLowerCase();
  return {
    q: (search.get("q") ?? "").slice(0, 100),
    filter: filter && FILTER_VALUES.includes(filter) ? filter : "all",
    sort: sort && SORT_VALUES.includes(sort) ? sort : "created_desc",
    country: country === "NONE" ? "none" : /^[A-Z]{2}$/.test(country) ? country : "",
    kind: kind === "gym" || kind === "trainer" ? kind : "",
    page: Number.isFinite(page) && page >= 1 ? page : 1,
  };
}

/** Writes the list state back to a query string, omitting defaults. */
export function serializeTenantListQuery(query: TenantListQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.filter !== "all") params.set("filter", query.filter);
  if (query.sort !== "created_desc") params.set("sort", query.sort);
  if (query.country) params.set("country", query.country);
  if (query.kind) params.set("type", query.kind);
  if (query.page > 1) params.set("page", String(query.page));
  return params;
}

const TIER_LABEL: Record<string, string> = {
  starter: "Starter",
  pro: "Pro",
  enterprise: "Enterprise",
  demo: "Demo",
};

export function tierLabel(tier: string | null | undefined): string {
  if (!tier) return "—";
  return TIER_LABEL[tier] ?? tier;
}

/** One-line human summary of an audit row, plus the owner's reason/note. */
export function describeAuditEntry(entry: PlatformAuditEntry): {
  title: string;
  detail: string | null;
} {
  const details = entry.details ?? {};
  switch (entry.action) {
    case "grant_access": {
      const end = details.after?.current_period_end;
      // Older grants recorded a tier choice; say which when it wasn't the full plan.
      const tier = details.after?.plan_tier;
      const limited = tier && !isProTier(tier) ? ` (${tierLabel(tier)})` : "";
      return {
        title: end
          ? `Gave free access${limited} until ${formatDate(end)}`
          : `Gave free access${limited} with no end date`,
        detail: details.reason ?? null,
      };
    }
    case "revoke_access":
      return { title: "Ended free access", detail: details.reason ?? null };
    case "note":
      return { title: "Note", detail: details.note ?? null };
    case "suspend_gym":
      return {
        title: `Suspended (${details.banned_users ?? 0} sign-in${details.banned_users === 1 ? "" : "s"} blocked)`,
        detail: details.reason ?? null,
      };
    case "unsuspend_gym":
      return {
        title: `Lifted suspension (${details.unbanned_users ?? 0} sign-in${details.unbanned_users === 1 ? "" : "s"} restored)`,
        detail: details.reason ?? null,
      };
    case "delete_gym": {
      const deleted = details.deleted_users?.length ?? 0;
      return {
        title:
          deleted > 0
            ? `Deleted the business and ${deleted} account${deleted === 1 ? "" : "s"}`
            : "Deleted the business",
        detail: details.reason ?? null,
      };
    }
    case "create_gym":
      return {
        title: `Created gym and invited ${details.admin_email ?? "an admin"}`,
        detail: details.reason ?? null,
      };
    case "create_trainer":
      return {
        title: `Created a trainer's business and invited ${details.admin_email ?? "the trainer"}`,
        detail: details.reason ?? null,
      };
    case "grant_tracking": {
      const who = details.email ?? "a customer";
      const what = details.had_free_access ? "Changed free personal tracker" : "Gave free personal tracker";
      return {
        title: details.until ? `${what} for ${who} until ${formatDate(details.until)}` : `${what} for ${who} with no end date`,
        detail: details.reason ?? null,
      };
    }
    case "revoke_tracking":
      return { title: `Ended free personal tracker for ${details.email ?? "a customer"}`, detail: details.reason ?? null };
    case "ban_user":
      return { title: `Banned ${details.email ?? "a user"}`, detail: details.reason ?? null };
    case "unban_user":
      return { title: `Unbanned ${details.email ?? "a user"}`, detail: details.reason ?? null };
    case "reset_mfa":
      return { title: `Reset MFA for ${details.email ?? "a user"}`, detail: details.reason ?? null };
    case "change_role":
      return {
        title: `Changed ${details.email ?? "a user"} from ${details.from ?? "?"} to ${details.to ?? "?"}`,
        detail: details.reason ?? null,
      };
    case "delete_user": {
      const moved = Object.values(details.reassigned ?? {}).reduce((a, b) => a + b, 0);
      return {
        title: `Deleted ${details.email ?? "a user"}`,
        detail:
          moved > 0 && details.reassigned_to
            ? `${details.reason ?? ""}${details.reason ? "\n" : ""}${moved} record${moved === 1 ? "" : "s"} handed to ${details.reassigned_to}`
            : (details.reason ?? null),
      };
    }
    default:
      return { title: String(entry.action), detail: null };
  }
}
