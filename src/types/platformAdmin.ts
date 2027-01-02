/**
 * Types for the platform-owner (superadmin) console.
 *
 * These mirror the jsonb returned by the platform_* RPCs in
 * supabase/migrations/20261019090000_create_platform_admin_console.sql. They
 * are deliberately NOT part of UserRole: the platform owner is a separate
 * concept from a tenant membership role.
 */

/** Result of platform_admin_status(). Anything unexpected is treated as not_admin. */
export type PlatformAdminStatus = "not_admin" | "mfa_required" | "ok";

/** What access a tenant currently has, as derived by platform_access_state(). */
export type AccessState =
  | "awaiting_activation"
  | "paid"
  | "complimentary"
  | "trialing"
  /** A renewal payment failed; access continues until the grace period ends. */
  | "past_due"
  | "inactive";

export type PlanTier = "starter" | "pro" | "enterprise" | "demo";

/** tenants.kind: a gym, or a personal trainer's business (MTDRB Go). */
export type BusinessKind = "gym" | "trainer";

/** The App Store plan behind an `apple` row (apple-subscription-sync's metadata.plan). */
export type AppStorePlan = "gym" | "trainer_pro";

export type TenantFilter = "all" | AccessState | "ending_soon" | "suspended";

export type TenantSort =
  | "created_desc"
  | "created_asc"
  | "name_asc"
  | "period_end_asc";

export interface SubscriptionSummary {
  status: string;
  plan_tier: PlanTier | string;
  payment_provider: string;
  trial_end: string | null;
  current_period_end: string | null;
  /** App Store rows only: MTDRB Gym or MTDRB Go Pro, billed monthly or yearly. */
  app_plan?: AppStorePlan | null;
  billing_period?: "month" | "year" | null;
  /** Bought in Apple's sandbox (TestFlight, App Review): no real money. */
  is_test?: boolean;
  /** Set when the subscriber turned renewal off. */
  cancel_at?: string | null;
  /** When access ends unless someone acts: a grant's end, or a cancelled subscription's. */
  ends_at?: string | null;
  /** Detail view only. */
  payment_reference?: string | null;
  amount?: number | null;
  currency?: string | null;
  grace_until?: string | null;
  extra_locations?: number | null;
  product_id?: string | null;
}

export interface PlatformTenantRow {
  id: string;
  name: string;
  /** Missing only from a database that predates 20261223090000: treat as a gym. */
  kind?: BusinessKind;
  created_at: string;
  admin_email: string | null;
  admin_last_sign_in: string | null;
  access_state: AccessState;
  /** ISO 3166-1 alpha-2 chosen in the gym's setup; null until then. */
  country: string | null;
  /** True while the gym is suspended (its staff cannot sign in). */
  suspended: boolean;
  subscription: SubscriptionSummary | null;
  members: number;
  trainers: number;
  branches: number;
  classes: number;
}

export interface PlatformTenantList {
  total: number;
  rows: PlatformTenantRow[];
}

export interface PlatformAuditEntry {
  id: number;
  created_at: string;
  actor_email: string | null;
  action: PlatformAuditAction;
  tenant_id: string | null;
  tenant_name: string | null;
  details: {
    reason?: string;
    note?: string;
    before?: Partial<SubscriptionSummary> | null;
    after?: Partial<SubscriptionSummary> | null;
    /** User actions: the account acted on. */
    email?: string;
    /** change_role; page_rename: the names; set_problem: the statuses */
    from?: string;
    to?: string;
    /** suspend_gym / unsuspend_gym */
    banned_users?: number;
    unbanned_users?: number;
    /** delete_user */
    reassigned_to?: string | null;
    reassigned?: Record<string, number>;
    /** delete_gym: counts and account emails only, never member records. */
    usage?: Record<string, number>;
    deleted_users?: string[];
    kept_users?: number;
    /** reset_mfa */
    factors_removed?: number;
    /** create_gym / create_trainer */
    admin_email?: string;
    plan_tier?: string;
    until?: string | null;
    /** create_trainer: the trainer's country */
    country?: string;
    /** grant_tracking: whether the customer already had free access, and its end before */
    had_free_access?: boolean;
    before_until?: string | null;
    /** save_cost / delete_cost */
    name?: string;
    amount?: number;
    period?: string;
    /** hide_item / unhide_item: the Needs you item's key; set_switch: the switch */
    key?: string;
    /** set_switch */
    enabled?: boolean;
    /** set_blocked_term */
    term?: string;
    state?: string;
    /** set_friend_offer */
    friend_days?: number;
    reward_days?: number;
    needed_days?: number;
    yearly_rewards?: number;
    /** remove_post: how many reports it closed */
    reports?: number;
    /** save_announcement / end_announcement; set_problem: the error's own words */
    audience?: string;
    message?: string;
    /** set_problem */
    app?: string;
    /** page_name_take: the name the page goes on under */
    now?: string | null;
    /** update_business: field -> [before, after] */
    changes?: Record<string, [string | null, string | null]>;
  };
}

export type PlatformAuditAction =
  | "grant_access"
  | "revoke_access"
  | "note"
  | "suspend_gym"
  | "unsuspend_gym"
  | "delete_gym"
  | "ban_user"
  | "unban_user"
  | "reset_mfa"
  | "change_role"
  | "delete_user"
  | "create_gym"
  | "create_trainer"
  | "grant_tracking"
  | "revoke_tracking"
  | "save_cost"
  | "delete_cost"
  | "hide_item"
  | "unhide_item"
  | "dismiss_report"
  | "remove_post"
  | "delete_community"
  | "hide_listing"
  | "show_listing"
  | "set_switch"
  | "set_friend_offer"
  | "save_announcement"
  | "end_announcement"
  | "update_business"
  | "confirm_email"
  | "send_reset_email"
  | "send_confirmation_email"
  | "set_problem"
  | "page_rename"
  | "page_name_take"
  | "page_name_free"
  | "keep_recipe"
  | "hide_recipe"
  | "stop_recipes"
  | "allow_recipes"
  | "set_blocked_term";

/** The only roles a gym membership can hold (memberships.role CHECK). */
export type GymRole = "admin" | "employee" | "trainer";

export interface PlatformStaffMember {
  user_id: string;
  email: string;
  role: GymRole | string;
  joined_at: string;
  last_sign_in_at: string | null;
  /** Signed-in access is blocked (banned or the gym is suspended). */
  banned: boolean;
  /** Platform admins can never be changed through the console. */
  is_platform_admin: boolean;
  /** Missing from a database before 20270113090000. */
  email_confirmed?: boolean;
}

export interface PlatformAuditList {
  total: number;
  rows: PlatformAuditEntry[];
}

/** A business that signed up but has no plan yet (state awaiting_activation). */
export interface AwaitingTenant {
  id: string;
  name: string;
  kind?: BusinessKind;
  created_at: string;
  admin_email: string | null;
  admin_last_sign_in: string | null;
  members: number;
}

/** Access that ends unless someone acts: free access running out, or renewal turned off. */
export interface EndingSoonTenant {
  id: string;
  name: string;
  kind?: BusinessKind;
  plan_tier: string | null;
  payment_provider?: string | null;
  access_state: AccessState;
  app_plan?: AppStorePlan | null;
  billing_period?: "month" | "year" | null;
  is_test?: boolean;
  current_period_end: string | null;
  ends_at?: string | null;
}

/** Live App Store subscriptions; the plan counts leave test (sandbox) purchases out. */
export interface AppStoreSummary {
  gym_month: number;
  gym_year: number;
  trainer_month: number;
  trainer_year: number;
  /** Apple could not take a renewal; access continues in the grace period. */
  payment_issue: number;
  /** Renewal turned off: access ends at the end of the paid period. */
  turning_off: number;
  /** Bought in Apple's sandbox (TestFlight, App Review). */
  test: number;
}

export interface PlatformOverview {
  generated_at: string;
  totals: { tenants: number; gyms?: number; trainers?: number; new_7d: number; new_30d: number };
  by_state: Record<AccessState, number>;
  no_expiry_comps: number;
  /** The sections below are missing from a database that predates 20261223090000. */
  app_store?: AppStoreSummary;
  /** Legacy Paddle subscriptions still billing. */
  paddle_live?: number;
  /** MTDRB Go accounts with no business (not staff, not the owner). */
  customers?: { accounts: number; new_7d: number; new_30d: number; linked: number };
  /** Customers' personal tracker subscriptions. */
  tracking?: { active: number; test: number; lapsed: number };
  /** Counts only: never names or report content. */
  communities?: { total: number; open_reports: number; oldest_open_report_at: string | null };
  awaiting_activation: AwaitingTenant[];
  ending_soon: EndingSoonTenant[];
  recent_changes: PlatformAuditEntry[];
}

export interface GymsByCountryRow {
  /** ISO 3166-1 alpha-2, or null for businesses that have not chosen one yet. */
  country: string | null;
  /** Gyms and personal trainers together (missing from an older database: use gyms). */
  businesses?: number;
  gyms: number;
  trainers?: number;
  /** Paying businesses, test purchases left out. */
  paid: number;
  trialing: number;
  /** Members of gyms and clients of trainers. */
  members: number;
}

export interface PlatformGymsByCountry {
  generated_at: string;
  total: number;
  gyms?: number;
  trainers?: number;
  /** Distinct real countries (the "unknown" group is not counted). */
  countries: number;
  rows: GymsByCountryRow[];
}

export interface PlatformTenantDetail {
  tenant: { id: string; name: string; created_at: string; kind?: BusinessKind };
  access_state: AccessState;
  /** Null unless the gym is suspended. */
  suspension: { suspended_at: string; reason: string } | null;
  subscription: SubscriptionSummary | null;
  staff: PlatformStaffMember[];
  usage: {
    members: number;
    active_members: number;
    trainers: number;
    branches: number;
    classes: number;
    last_activity_at: string | null;
  };
  audit: PlatformAuditEntry[];
}

export interface ListTenantsParams {
  search?: string;
  filter?: TenantFilter;
  sort?: TenantSort;
  /** ISO code, or "none" for businesses without a country; omit for all. */
  country?: string;
  /** Only gyms or only personal trainers; omit for both. */
  kind?: BusinessKind | "";
  limit?: number;
  offset?: number;
}

export interface GrantAccessParams {
  tenantId: string;
  planTier: PlanTier;
  /** ISO timestamp, or null for no expiry. */
  until: string | null;
  reason: string;
}

/**
 * A customer's personal tracker: a live App Store subscription, a TestFlight or
 * App Review purchase, free access from this console, one of those that ended, or
 * never. A subscription's free week is "trial": not paid for yet.
 */
export type CustomerTrackingState = "subscribed" | "trial" | "test" | "free" | "lapsed" | "none";
export type CustomerFilter = "all" | CustomerTrackingState | "banned";
export type CustomerSort = "created_desc" | "created_asc" | "email_asc" | "last_sign_in_desc";

/** A row of platform_list_customers: an MTDRB Go account that runs no business. */
export interface PlatformCustomerRow {
  user_id: string;
  email: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  banned: boolean;
  tracking: {
    state: CustomerTrackingState;
    /** When the App Store period (or its free trial) ends or ended. */
    expires_at: string | null;
    /** When it ends because renewal is off; null while it renews. */
    cancel_at: string | null;
    /** When free access ends; null with free_active for no end date. */
    free_until: string | null;
    free_active: boolean | null;
    /** When free days from inviting friends end. Missing from a database before 20270122090000. */
    friend_until?: string | null;
  };
  /** How many gyms and coaches they are a member or client of. */
  links: number;
}

export interface PlatformCustomerList {
  total: number;
  /** Every customer per filter, whatever the search. */
  counts?: Partial<Record<CustomerFilter, number>>;
  rows: PlatformCustomerRow[];
}

export interface ListCustomersParams {
  search?: string;
  filter?: CustomerFilter;
  sort?: CustomerSort;
  limit?: number;
  offset?: number;
}

export interface PlatformCustomerDetail {
  customer: {
    user_id: string;
    email: string | null;
    created_at: string;
    last_sign_in_at: string | null;
    banned: boolean;
    mfa_factors: number;
    /** Missing from a database before 20270113090000. */
    email_confirmed?: boolean;
  };
  tracking: {
    state: CustomerTrackingState;
    purchase: {
      status: string;
      product_id: string | null;
      sandbox: boolean;
      purchased_at: string | null;
      expires_at: string | null;
      billing_period: "month" | "year";
      /** The free trial, or one that ended without a payment. */
      is_trial: boolean;
      cancel_at: string | null;
    } | null;
    free_access: { until: string | null; active: boolean; given_at: string } | null;
    /** Numbers only: never who invited whom. Missing from a database before 20270122090000. */
    friends?: { until: string | null; saved_days: number; came_from_friend: boolean; invited: number; earned: number };
  };
  links: Array<{ tenant_id: string; name: string; kind: BusinessKind; member_status: string | null }>;
  communities: { owner: number; admin: number; member: number };
  audit: PlatformAuditEntry[];
}

export interface InviteBusinessParams {
  kind: BusinessKind;
  /** The gym's name, or the trainer's name or business name. */
  name: string;
  adminEmail: string;
  /** A trainer's country, one of the six Gulf countries; not sent for a gym. */
  country?: string | null;
  planTier: PlanTier;
  /** ISO timestamp, or null for no expiry. */
  until: string | null;
  reason: string;
}

export interface InviteBusinessResult {
  tenantId: string;
  userId: string;
  email: string;
}

// --- Dashboard, Money, Growth and usage, Needs you
// (supabase/migrations/20261226090000_owner_console_dashboard.sql). The database
// returns counts; every dollar figure built from counts is worked out in the page
// from the list prices in src/config/runtimeConfig.ts (src/utils/platformMetrics.ts).

/** One App Store plan and billing period. `tracker` is the yearly personal tracker. */
export type PlanKey = "gym_month" | "gym_year" | "trainer_month" | "trainer_year" | "tracker_month" | "tracker";

/** The four business plans (everything but the customer's personal tracker). */
export type BusinessPlanKey = Exclude<PlanKey, "tracker_month" | "tracker">;

export type PlanCounts = Record<PlanKey, number>;
export type BusinessPlanCounts = Record<BusinessPlanKey, number>;

/** The date range every owner-console page offers; the database refuses any other. */
export type RangeDays = 7 | 30 | 90 | 365;

/** One row of platform_daily_metrics: live subscriptions per plan on that day. */
export interface DailySnapshot extends PlanCounts {
  /** yyyy-mm-dd (UTC). */
  day: string;
  paying_businesses: number;
  paying_customers: number;
  active_people_7d: number;
}

/** Production App Store events of one plan: subscriptions gained, back and lost. A free trial is never MRR. */
export interface MovementCounts {
  /** INITIAL_PURCHASE events that don't start a free trial, and trials converting to paid (their first paid RENEWAL). */
  gained: number;
  /** A RENEWAL whose previous event for the same purchase was an EXPIRATION. */
  came_back: number;
  /** EXPIRATION events, except a free trial's. */
  lost: number;
}

/**
 * Production App Store events of one plan in one ISO week (Monday). The first
 * week starts before the window and holds only the window's events.
 */
export interface PlanMovement extends MovementCounts {
  /** yyyy-mm-dd, a Monday. */
  week_start: string;
  plan_key: PlanKey;
}

/**
 * Gained, came back and lost per plan over the last `days` days, counted by
 * each event's time rather than by week: Dashboard's "MRR this month".
 */
export interface RecentMovements {
  /** The range, at most 30. */
  days: number;
  /** Every plan, zeros included. */
  by_plan: Record<PlanKey, MovementCounts>;
}

/** Production App Store money in the window, in US dollars (RevenueCat's estimates). */
export interface MoneyTotals {
  /** What customers paid; refunds and reversed refunds left out. */
  billed: number;
  /** Apple's commission. */
  commission: number;
  tax: number;
  /** What reaches the owner: billed + refunds_amount − commission − tax. */
  proceeds: number;
  /** Refunds less reversed refunds, never below 0. */
  refunds_count: number;
  /**
   * Refunds (negative) and reversed refunds (positive) together: negative or 0,
   * or positive when a refund from before the window was reversed in it.
   */
  refunds_amount: number;
}

/** Live, not test, subscriptions per plan whose subscriber's latest event came from this country. */
export interface CountryPlanCounts extends PlanCounts {
  /** ISO 3166-1 alpha-2, or "unknown" with no stored event. */
  country_code: string;
}

/** A RevenueCat event type, e.g. INITIAL_PURCHASE, RENEWAL, CANCELLATION, BILLING_ISSUE, EXPIRATION. */
export type BillingEventType = string;

/** One stored RevenueCat webhook event, as platform_money's recent_events lists it. */
export interface BillingEventSummary {
  event_id: string;
  event_at: string;
  type: BillingEventType;
  /** SANDBOX is a test purchase (TestFlight, App Review): no real money. */
  environment: "PRODUCTION" | "SANDBOX";
  /** Null when the product id isn't one of the known plans. */
  plan_key: PlanKey | null;
  country_code: string | null;
  /** US dollars; negative for a refund. */
  price: number | null;
  proceeds: number | null;
  /** CUSTOMER_SUPPORT on a CANCELLATION is a refund. */
  cancel_reason: string | null;
  /** It happened in a free trial: nothing was paid. */
  trial: boolean;
  /** The account's business (through its admin membership), else a customer. */
  who_kind: BusinessKind | "customer";
  /** The business's name; null for a customer (never a customer's name or email). */
  who_name: string | null;
  tenant_id: string | null;
  user_id: string | null;
}

/** A running cost the owner keeps in the console. */
export interface PlatformCost {
  id: string;
  name: string;
  amount: number;
  period: "month" | "year";
}

/** platform_money(p_days). */
export interface PlatformMoney {
  generated_at: string;
  days: RangeDays;
  /** Live, not test, App Store subscriptions now: paid or in billing grace, never a free trial. */
  plans: PlanCounts;
  paying: { businesses: number; customers: number };
  /** Apple couldn't take a renewal; still counted in plans. */
  past_due: BusinessPlanCounts;
  /** Renewal turned off: access ends at the end of the paid period. */
  turning_off: BusinessPlanCounts;
  /** Live free trials (App Store, not test purchases): no money yet, so in none of the counts above. */
  trials: PlanCounts;
  /** Those of them with renewal turned off: they end without a payment. */
  trials_turning_off: number;
  /** Ascending, from the start of the window (and the row exactly `days` earlier, if any). */
  snapshots: DailySnapshot[];
  /** By week over the window, for the charts. */
  movements: PlanMovement[];
  /** The last min(days, 30) days by event time, for "MRR this month" (or week). */
  recent: RecentMovements;
  totals: MoneyTotals;
  by_country: CountryPlanCounts[];
  coming_up: {
    /** Renewals due in the next 30 days, not set to end. */
    renewals: PlanCounts;
    /** Free access from the console ending in the next 30 days. */
    free_ending: number;
  };
  /** The latest 20 events, test purchases included. */
  recent_events: BillingEventSummary[];
  costs: PlatformCost[];
}

export interface SignupsDay {
  /** yyyy-mm-dd (UTC). */
  day: string;
  customers: number;
  trainers: number;
  gyms: number;
}

export interface BusinessFunnelSteps {
  signed_up: number;
  /** The admin confirmed their email. */
  confirmed: number;
  /** Added a first member or client. */
  first_member: number;
  /** Has paid for an App Store subscription (not a test purchase, nor a free trial alone). */
  subscribed: number;
}

export interface CustomerFunnel {
  signed_up: number;
  confirmed: number;
  /** Logged a workout, meal or check-in within 7 days of signing up. */
  active_week1: number;
  /** Joined a gym or coach. */
  linked: number;
  /** Paid for the personal tracker; a free trial alone doesn't count. */
  bought_tracker: number;
}

/** A weekly sign-up cohort of customers. */
export interface Cohort {
  /** yyyy-mm-dd, a Monday. */
  week_start: string;
  people: number;
  /** weeks[n]: the whole-number percentage active in week n after the sign-up week; null until that week has ended. */
  weeks: Array<number | null>;
}

/** [the last 7 days, the 7 days before]. */
export type WeekPair = [number, number];

export type ActivityKey =
  | "workouts"
  | "meals"
  | "checkins"
  | "badges"
  | "sessions_booked"
  | "sessions_held"
  | "no_shows"
  | "gym_visits"
  | "community_events"
  | "event_signups";

/** platform_growth(p_days). */
export interface PlatformGrowth {
  generated_at: string;
  days: RangeDays;
  /** One row per UTC day in the window, zeros included. */
  signups_daily: SignupsDay[];
  /** Sign-ups of all three kinds in the window before. */
  previous_total: number;
  /** Businesses that signed up in the window, by the country in their settings. */
  by_country: Array<{ country: string; businesses: number; subscribed: number }>;
  business_funnel: {
    gym: BusinessFunnelSteps;
    trainer: BusinessFunnelSteps;
    /**
     * Median days from signing up to the admin's first real App Store charge for
     * MTDRB Gym or Go Pro (after a free trial, its first paid renewal), one
     * decimal; null with none.
     */
    median_days_to_subscribe: number | null;
  };
  customer_funnel: CustomerFunnel;
  active_weekly: Array<{ week_start: string; people: number }>;
  cohorts: Cohort[];
  activity: Record<ActivityKey, WeekPair>;
  active_people_7d: WeekPair;
}

export type BusinessFeatureKey =
  | "plan_sales" | "bookings" | "check_ins" | "shop" | "coached_sessions" | "programmes" | "client_files"
  | "expenses" | "tasks" | "messages" | "leads" | "promo_codes" | "app_requests" | "share_links"
  | "page_visits" | "app_members" | "listing" | "repeat_invoices" | "custom_roles" | "door_readers" | "calendar" | "ai_apps" | "invite_link";

export type CustomerFeatureKey =
  | "workouts" | "meals" | "water" | "body" | "daily_check_ins" | "weekly_check_ins" | "challenges" | "events"
  | "requests" | "friends_invited" | "goals" | "communities" | "sharing" | "notifications" | "apple_health";

/** platform_feature_use(p_days): counts only, most used first. */
export interface PlatformFeatureUse {
  generated_at: string;
  days: RangeDays;
  /** Businesses with a plan now, without sandbox purchases. */
  businesses: { gyms: number; trainers: number };
  /** `now`: what is set up at the moment, whatever the range. */
  features: Array<{ key: BusinessFeatureKey; now: boolean; gyms: number; trainers: number; uses: number }>;
  /** Customers who did anything in the range. */
  customers: number;
  customer_features: Array<{ key: CustomerFeatureKey; now: boolean; people: number; uses: number }>;
  quiet_total: number;
  /** The 20 that have been quiet longest; never used first. */
  quiet: Array<{ id: string; name: string; kind: BusinessKind; last_used: string | null; last_sign_in: string | null }>;
}

/** The kind of a Needs you item: its key's prefix. */
export type TodayItemKind =
  | "function"
  | "reports"
  | "site"
  | "email"
  | "sync"
  | "payment"
  | "ending"
  | "ending-tracker"
  | "stuck"
  | "setup"
  | "crash"
  | "push"
  | "recipes";

/** One open Needs you item. */
export interface TodayItem {
  /** Stable, e.g. "function:attendance-ingest", "stuck:<tenant id>"; used to hide it. */
  key: string;
  /** Urgent items are emailed within 15 minutes; today items go in the morning email. */
  urgency: "urgent" | "today";
  kind: TodayItemKind;
  title: string;
  detail: string | null;
  /** When the cause began; items are listed urgent first, then oldest first. */
  since: string | null;
  tenant_id: string | null;
  user_id: string | null;
  email: string | null;
}

export interface HiddenTodayItem {
  key: string;
  title: string;
  hidden_until: string;
}

/** platform_today_items(): what the alert job and Needs you share. */
export interface TodayItems {
  generated_at: string;
  headline: { new_accounts_24h: number; paying: number; open_items: number };
  /** Open items, hidden ones left out. */
  items: TodayItem[];
  hidden: HiddenTodayItem[];
  job: { last_check_at: string | null; last_morning_at: string | null };
}

/**
 * One address the alert job fetched (platform-alerts' checkSite stores
 * `{ addresses: [...] }` as the site check's detail). Read it defensively: the
 * detail is stored jsonb.
 */
export interface SiteAddressCheck {
  url: string;
  ok: boolean;
  status: number | null;
  ms: number;
  error?: string | null;
}

export interface FunctionHealth {
  name: string;
  errors_24h: number;
  errors_7d: number;
  last_error_at: string | null;
  last_message: string | null;
}

export interface TodayHealth {
  /** ok is null before the first check. */
  site: {
    ok: boolean | null;
    consecutive_failures: number;
    checked_at: string | null;
    detail: { addresses?: SiteAddressCheck[] } | null;
  };
  /** The last 30 days of site checks. */
  site_days: Array<{ day: string; checks: number; failed: number }>;
  /** Required secrets that aren't set (names only, never values). */
  setup: { ok: boolean | null; missing: string[]; checked_at: string | null };
  functions: FunctionHealth[];
  /**
   * Email sign-ups (not invited, anonymous or deleted) between 24 hours and 1
   * hour ago, and how many of them confirmed within their first hour. The
   * last hour's are left out: they still have time to confirm.
   */
  signup_emails: { signed_up_24h: number; confirmed_within_hour: number };
  billing: { events_24h: number; last_event_at: string | null; sync_errors_7d: number };
  /** What went wrong in the app and on the website. Missing from a database before 20270125090000. */
  problems?: {
    open: number;
    /** Open, and first met in the last 7 days. */
    new_7d: number;
    reports_7d: number;
    /** Of those reports, the ones that closed the app or left a page unopened. */
    stopped_7d: number;
  };
  /** Phone notifications. Missing from a database before 20270125090000. */
  notifications?: {
    on: boolean;
    phones: number;
    /** Due, and not sent yet. */
    waiting: number;
    sent_24h: number;
    failed_24h: number;
    /** Why nothing goes out, when Expo or Apple says so. */
    problem: string | null;
    problem_at: string | null;
    working_at: string | null;
  };
  /** The last 10 alert emails. */
  alerts_sent: Array<{ sent_at: string; kind: "urgent" | "morning"; subject: string; ok: boolean }>;
  /** The last 10 console changes. */
  recent_changes: PlatformAuditEntry[];
}

/** platform_today(): the items plus the health panels. */
export interface PlatformToday extends TodayItems {
  health: TodayHealth;
}

export interface SaveCostInput {
  /** Omit to add a cost. */
  id?: string;
  name: string;
  amount: number;
  period: "month" | "year";
}

// --- Owner controls (20270113090000_owner_console_controls.sql) --------------

export type ReportStatus = "open" | "closed";

export type RecipeFilter = "reported" | "hidden" | "flagged" | "all";

export interface PlatformRecipeIngredient {
  name: string;
  amount: number;
  unit: string;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  scanned?: boolean;
}

/** A recipe somebody shared: whose it is, never who reported it. */
export interface PlatformRecipe {
  id: string;
  code: string;
  name: string;
  servings: number;
  ingredients: PlatformRecipeIngredient[];
  instructions: string | null;
  /** One serving. */
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  /** False when other members see "Shared anonymously". */
  named: boolean;
  author_id: string;
  author_email: string | null;
  shared_at: string;
  updated_at: string;
  /** "waiting": reports hid it until somebody decides. */
  state: "live" | "waiting" | "hidden" | "unshared";
  /** Its author was asked about the figures and said they are right. */
  flagged: boolean;
  kept_at: string | null;
  /** Ingredients whose calories do not fit their macros. */
  odd: string[];
  people: number;
  /** Its author may not share recipes. */
  stopped: boolean;
  reports: { reason: string; note: string | null; created_at: string }[];
}

export interface PlatformRecipeList {
  total: number;
  counts: Record<RecipeFilter, number>;
  rows: PlatformRecipe[];
}

export interface PlatformRecipeRules {
  /** allowed: an exception, such as "turkey ham" for "ham". */
  terms: { term: string; allowed: boolean }[];
  stopped: { user_id: string; email: string | null; reason: string | null; created_at: string }[];
}

/** One community report: what was reported, never who reported it. */
export interface PlatformReport {
  id: string;
  created_at: string;
  reason: "spam" | "harassment" | "inappropriate" | "other" | string;
  note: string | null;
  resolved_at: string | null;
  resolution: "dismissed" | "post_removed" | null;
  community: {
    id: string;
    name: string;
    description: string;
    is_public: boolean;
    owner_id: string;
    owner_email: string | null;
    members: number;
  };
  /** Null for a report about the community itself, or when the post is already gone. */
  post: {
    id: string;
    kind: "update" | "event";
    title: string;
    body: string;
    location: string | null;
    created_at: string;
    author_id: string | null;
    author_email: string | null;
  } | null;
}

export interface PlatformReportList {
  total: number;
  /** Open reports, whatever the list shows. */
  open: number;
  rows: PlatformReport[];
}

export type CommunityFilter = "all" | "public" | "private" | "reported";

export interface PlatformCommunity {
  id: string;
  name: string;
  city: string | null;
  country: string | null;
  is_public: boolean;
  created_at: string;
  owner_id: string;
  owner_email: string | null;
  open_reports: number;
  members: number;
  posts: number;
  last_post_at: string | null;
}

export interface PlatformCommunityList {
  total: number;
  rows: PlatformCommunity[];
}

/** live: anyone can find it. hidden: taken down here. waiting: published, but no plan or suspended. off: not published. */
export type ListingState = "live" | "hidden" | "waiting" | "off";

export interface PlatformListing {
  tenant_id: string;
  name: string;
  kind: BusinessKind;
  state: ListingState;
  headline: string | null;
  bio: string | null;
  offer: string | null;
  city: string | null;
  country: string | null;
  price_from: number | null;
  currency: string | null;
  cover_path: string | null;
  logo_path: string | null;
  hidden_reason: string | null;
  hidden_at: string | null;
  updated_at: string;
  rating_avg: number | null;
  rating_count: number;
  waiting_requests: number;
}

export interface PlatformListingList {
  total: number;
  counts: Record<"all" | ListingState, number>;
  rows: PlatformListing[];
}

export type SwitchKey = "gym_signups" | "trainer_signups" | "marketplace" | "communities" | "ai_connector" | "reminders" | "notifications" | "public_pages" | "friend_invites" | "recipes";

export interface PlatformSwitch {
  key: SwitchKey;
  enabled: boolean;
  updated_at: string;
  /** False until the owner has ever changed it. */
  changed: boolean;
}

/** What inviting a friend gives, and how it is doing: counts only. */
export interface PlatformFriendOffer {
  /** Free days for a friend who joins. */
  friend_days: number;
  /** Free days for whoever sent the link; 0 gives them none. */
  reward_days: number;
  /** On how many days the friend has to log something first. */
  needed_days: number;
  /** How many of those rewards one person can have in a year. */
  yearly_rewards: number;
  updated_at: string;
  on: boolean;
  codes: number;
  joined: number;
  joined_30: number;
  active: number;
  bought: number;
  running: number;
  saved_days: number;
}

/** Automatic reminders across every business: counts only. */
export interface PlatformRemindersSummary {
  email_ready: boolean;
  /** When the function that sends the emails last called. */
  seen_at: string | null;
  businesses: number;
  emailed_7d: number;
  in_app_7d: number;
  by_hand_7d: number;
  waiting_email: number;
  failed_7d: number;
}

export type AnnouncementAudience = "everyone" | "gyms" | "trainers" | "customers";

export interface PlatformAnnouncement {
  id: string;
  audience: AnnouncementAudience;
  tone: "info" | "warning";
  message_en: string;
  message_ar: string;
  starts_at: string;
  ends_at: string | null;
  created_at: string;
  state: "live" | "scheduled" | "ended";
}

export interface SaveAnnouncementInput {
  id?: string;
  audience: AnnouncementAudience;
  tone: "info" | "warning";
  messageEn: string;
  messageAr: string;
  /** ISO; null starts it now (or keeps the start of one being changed). */
  startsAt: string | null;
  /** ISO; null shows it until it is ended. */
  endsAt: string | null;
}

export interface PlatformBusinessSettings {
  tenant_id: string;
  name: string;
  country: string | null;
  timezone: string | null;
  currency: string | null;
  /** Money is already recorded, so the currency can no longer change. */
  currency_locked: boolean;
  two_step_required: boolean;
  /** Null when the business never made a listing. */
  listing: { published: boolean; hidden: boolean; hidden_reason: string | null; hidden_at: string | null } | null;
}

/** Only what changes is sent. */
export interface UpdateBusinessInput {
  tenantId: string;
  reason: string;
  name?: string;
  country?: string;
  timezone?: string;
  currency?: string;
}

export interface PlatformOwner {
  email: string | null;
  note: string | null;
  added_at: string;
  last_sign_in_at: string | null;
  authenticators: number;
  is_you: boolean;
}

// --- Growth loops, app problems and page names (20270125090000_growth_loops_and_app_errors.sql)

export type InviteKind = "friend" | "business" | "member" | "community";

/** platform_loops(p_days): what the newer parts bring. Counts only, never who. */
export interface PlatformLoops {
  generated_at: string;
  days: RangeDays;
  /** Businesses' public pages. */
  pages: {
    /** Pages people can open now, without sandbox purchases. */
    gyms: number;
    trainers: number;
    views: number;
    /** Presses on WhatsApp, Instagram or a map. */
    contacts: number;
    enquiries: number;
    /** The same number of days before; null for 12 months (visits are kept for about 400 days). */
    before: { views: number; contacts: number; enquiries: number } | null;
    /** Oldest first. */
    daily: Array<{ day: string; views: number }>;
    sources: Array<{ source: string; views: number; enquiries: number }>;
    /** Leads that came from a page, and how many of them became customers. */
    leads: number;
    leads_won: number;
    /** The eight most opened. */
    top: Array<{ id: string; name: string; kind: BusinessKind; handle: string | null; views: number; contacts: number; enquiries: number }>;
  };
  invites: {
    kinds: Array<{ kind: InviteKind; opened: number; used: number }>;
    /** Whoever a business's link could not connect by itself asked to join. */
    asked: number;
    accepted: number;
    /** Not answered yet, whatever the range. */
    waiting: number;
  };
  friends: {
    on: boolean;
    joined: number;
    active: number;
    bought: number;
    inviters: number;
    days_given: number;
    /** All customers who signed up in the range. */
    new_customers: number;
  };
  notifications: {
    on: boolean;
    /** Notices are kept for 60 days, so a longer range shows those. */
    kept_days: number;
    phones: number;
    people: number;
    made: number;
    sent: number;
    read: number;
    failed: number;
    late: number;
    kinds: Array<{ kind: string; made: number; sent: number; read: number }>;
  };
  health: { connected: number; new: number; fresh: number; workouts: number };
}

export type ProblemApp = "ios" | "web";
/** The worst it did: they could not buy, or paid and it did not open; the app closed; a page did not open; or something failed and the rest went on. */
export type ProblemKind = "payment" | "crash" | "screen" | "error";
export type ProblemStatus = "open" | "fixed" | "ignored";

/** One thing that goes wrong for people, however many met it. Never who. */
export interface AppProblem {
  id: string;
  app: ProblemApp;
  kind: ProblemKind;
  message: string;
  screen: string | null;
  stack: string | null;
  first_version: string | null;
  last_version: string | null;
  last_system: string | null;
  last_language: "en" | "ar" | null;
  first_seen_at: string;
  last_seen_at: string;
  status: ProblemStatus;
  closed_at: string | null;
  /** The newest version anybody had when it was marked fixed. */
  closed_version: string | null;
  came_back_at: string | null;
  reports_7d: number;
  reports_30d: number;
  /** The last 14 days (UTC), oldest first. */
  days: number[];
}

export interface AppProblemList {
  generated_at: string;
  counts: Record<ProblemStatus, number>;
  total: number;
  /** MTDRB Go's versions on the phones seen in the last 30 days, newest first. */
  versions: Array<{ version: string; phones: number }>;
  rows: AppProblem[];
}

export type PageState = "none" | "hidden" | "paused" | "no_plan" | "off" | "live";

/** platform_page(p_tenant_id): a business's public page, for the owner. */
export interface PlatformPage {
  state: PageState;
  handle: string | null;
  /** The current one first; every one of them opens the page. */
  names: Array<{ handle: string; is_current: boolean; created_at: string }>;
  /** Names taken away from it. */
  held: Array<{ handle: string; reason: string; created_at: string }>;
  last_30: { views: number; contacts: number; enquiries: number };
}

/** A page name the owner took away: nobody can choose it. */
export interface HeldPageName {
  handle: string;
  /** Null when the business is gone. */
  tenant_id: string | null;
  business: string | null;
  reason: string;
  created_at: string;
}
