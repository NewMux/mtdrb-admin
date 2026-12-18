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
    /** change_role */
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
  | "revoke_tracking";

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
  /** Customers' yearly personal tracker subscriptions. */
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
 * App Review purchase, free access from this console, a year (or free access)
 * that ended, or never.
 */
export type CustomerTrackingState = "subscribed" | "test" | "free" | "lapsed" | "none";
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
    /** When the App Store year ends (or ended). */
    expires_at: string | null;
    /** When free access ends; null with free_active for no end date. */
    free_until: string | null;
    free_active: boolean | null;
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
  };
  tracking: {
    state: CustomerTrackingState;
    purchase: {
      status: string;
      product_id: string | null;
      sandbox: boolean;
      purchased_at: string | null;
      expires_at: string | null;
    } | null;
    free_access: { until: string | null; active: boolean; given_at: string } | null;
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
