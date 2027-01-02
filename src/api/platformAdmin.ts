import { supabase } from "../supabaseClient";
import { parsePlatformAdminStatus } from "../utils/platformAdmin";
import type { FriendOfferNumbers } from "../utils/platformControls";
import type {
  AppProblemList,
  CommunityFilter,
  GrantAccessParams,
  ListTenantsParams,
  GymRole,
  HeldPageName,
  InviteBusinessParams,
  InviteBusinessResult,
  ListCustomersParams,
  PlatformCustomerDetail,
  PlatformCustomerList,
  ListingState,
  PlatformAdminStatus,
  PlatformAnnouncement,
  PlatformAuditList,
  PlatformBusinessSettings,
  PlatformCommunityList,
  PlatformFeatureUse,
  PlatformFriendOffer,
  PlatformGrowth,
  PlatformGymsByCountry,
  PlatformListingList,
  PlatformLoops,
  PlatformMoney,
  PlatformOverview,
  PlatformOwner,
  PlatformPage,
  PlatformRecipeList,
  PlatformRecipeRules,
  PlatformReportList,
  RecipeFilter,
  PlatformRemindersSummary,
  PlatformSwitch,
  PlatformTenantDetail,
  PlatformTenantList,
  PlatformToday,
  ProblemApp,
  ProblemStatus,
  RangeDays,
  ReportStatus,
  SaveAnnouncementInput,
  SaveCostInput,
  SwitchKey,
  UpdateBusinessInput,
} from "../types/platformAdmin";

/**
 * Thin wrappers over the platform_* RPCs (supabase/migrations/
 * 20261019090000_create_platform_admin_console.sql). Authorisation is enforced
 * by the database; these functions only shape requests and responses.
 *
 * Responses are validated before use: the dev mock client answers unknown RPC
 * names with an unrelated object, and a stale/partial deploy could return
 * anything, so nothing is assumed about the payload.
 */

type RpcResult = PromiseLike<{
  data: unknown;
  error: { message: string; code?: string } | null;
}>;

const client = supabase as unknown as {
  rpc: (fn: string, args?: Record<string, unknown>) => RpcResult;
};

export class PlatformAdminError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "PlatformAdminError";
    this.code = code;
  }
}

async function call(fn: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await client.rpc(fn, args);
  if (error) {
    // Every denial is the same generic "forbidden" from the database.
    const message =
      error.code === "42501" ? "You do not have access to this." : error.message;
    throw new PlatformAdminError(message, error.code);
  }
  return data;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function expectObject<T>(value: unknown, what: string, keys: string[]): T {
  if (!isObject(value) || keys.some((k) => !(k in value))) {
    throw new PlatformAdminError(`Unexpected response from the server (${what}).`);
  }
  return value as T;
}

/** expectObject, and each of `lists` must be an array. */
function expectObjectWithLists<T>(value: unknown, what: string, keys: string[], lists: string[]): T {
  const data = expectObject<Record<string, unknown>>(value, what, [...keys, ...lists]);
  if (lists.some((k) => !Array.isArray(data[k]))) {
    throw new PlatformAdminError(`Unexpected response from the server (${what}).`);
  }
  return data as T;
}

/**
 * Throws on a transport/RPC error so callers can show a retry state. Only a
 * clean 'ok' / 'mfa_required' answer is ever treated as an admin.
 */
export async function fetchPlatformAdminStatus(): Promise<PlatformAdminStatus> {
  return parsePlatformAdminStatus(await call("platform_admin_status"));
}

export async function fetchOverview(): Promise<PlatformOverview> {
  return expectObject<PlatformOverview>(await call("platform_overview"), "overview", [
    "totals",
    "by_state",
    "awaiting_activation",
  ]);
}

export async function fetchGymsByCountry(): Promise<PlatformGymsByCountry> {
  const data = expectObject<PlatformGymsByCountry>(
    await call("platform_gyms_by_country"),
    "gyms by country",
    ["total", "countries", "rows"],
  );
  if (!Array.isArray(data.rows)) {
    throw new PlatformAdminError("Unexpected response from the server (gyms by country).");
  }
  return data;
}

export async function listTenants(
  params: ListTenantsParams = {},
): Promise<PlatformTenantList> {
  const args: Record<string, unknown> = {
    p_search: params.search?.trim() || null,
    p_filter: params.filter ?? "all",
    p_sort: params.sort ?? "created_desc",
    p_limit: params.limit ?? 25,
    p_offset: params.offset ?? 0,
    p_country: params.country || null,
  };
  // Sent only when chosen, so the list still loads against a database from
  // before 20261223090000 (which has no p_kind).
  if (params.kind) args.p_kind = params.kind;
  const data = await call("platform_list_tenants", args);
  const list = expectObject<PlatformTenantList>(data, "tenant list", ["total", "rows"]);
  if (!Array.isArray(list.rows)) {
    throw new PlatformAdminError("Unexpected response from the server (tenant list).");
  }
  return list;
}

export async function fetchTenantDetail(tenantId: string): Promise<PlatformTenantDetail> {
  return expectObject<PlatformTenantDetail>(
    await call("platform_tenant_detail", { p_tenant_id: tenantId }),
    "tenant detail",
    ["tenant", "access_state", "staff", "usage"],
  );
}

export async function listAuditLog(
  tenantId: string | null = null,
  limit = 50,
  offset = 0,
): Promise<PlatformAuditList> {
  const data = await call("platform_list_audit_log", {
    p_tenant_id: tenantId,
    p_limit: limit,
    p_offset: offset,
  });
  return expectObject<PlatformAuditList>(data, "audit log", ["total", "rows"]);
}

export async function grantAccess(params: GrantAccessParams): Promise<void> {
  await call("platform_grant_access", {
    p_tenant_id: params.tenantId,
    p_plan_tier: params.planTier,
    p_until: params.until,
    p_reason: params.reason.trim(),
  });
}

export async function revokeAccess(tenantId: string, reason: string): Promise<void> {
  await call("platform_revoke_access", {
    p_tenant_id: tenantId,
    p_reason: reason.trim(),
  });
}

export async function addNote(tenantId: string, note: string): Promise<void> {
  await call("platform_add_note", { p_tenant_id: tenantId, p_note: note.trim() });
}

// --- Gym and user controls (20261021150000_platform_admin_gym_and_user_controls.sql)
// Every call needs a reason; the destructive ones also need the typed
// confirmation (gym name / user email), which the database re-checks.

export async function suspendGym(tenantId: string, reason: string): Promise<void> {
  await call("platform_suspend_gym", { p_tenant_id: tenantId, p_reason: reason.trim() });
}

export async function unsuspendGym(tenantId: string, reason: string): Promise<void> {
  await call("platform_unsuspend_gym", { p_tenant_id: tenantId, p_reason: reason.trim() });
}

export async function deleteGym(params: {
  tenantId: string;
  confirmName: string;
  reason: string;
  deleteUsers: boolean;
}): Promise<{ filesRemoved: boolean }> {
  // An Edge Function (supabase/functions/platform-delete-business): it calls
  // platform_delete_gym() as the owner, then removes the files the business uploaded,
  // which the database cannot.
  const { data, error } = await (supabase as unknown as FunctionsClient).functions.invoke("platform-delete-business", {
    body: {
      tenantId: params.tenantId,
      confirmName: params.confirmName.trim(),
      reason: params.reason.trim(),
      deleteUsers: params.deleteUsers,
    },
  });
  if (error) throw new PlatformAdminError(await functionErrorMessage(error, "delete"));
  const result = expectObject<{ deleted: boolean; filesRemoved: boolean }>(data, "deletion", ["deleted", "filesRemoved"]);
  return { filesRemoved: result.filesRemoved === true };
}

// --- Customers (20261225090000_owner_console_customers.sql): MTDRB Go accounts
// that run no business, and the owner's free personal tracker access.

export async function listCustomers(params: ListCustomersParams = {}): Promise<PlatformCustomerList> {
  const data = await call("platform_list_customers", {
    p_search: params.search?.trim() || null,
    p_filter: params.filter ?? "all",
    p_sort: params.sort ?? "created_desc",
    p_limit: params.limit ?? 25,
    p_offset: params.offset ?? 0,
  });
  const list = expectObject<PlatformCustomerList>(data, "customer list", ["total", "rows"]);
  if (!Array.isArray(list.rows)) {
    throw new PlatformAdminError("Unexpected response from the server (customer list).");
  }
  return list;
}

export async function fetchCustomerDetail(userId: string): Promise<PlatformCustomerDetail> {
  return expectObject<PlatformCustomerDetail>(
    await call("platform_customer_detail", { p_user_id: userId }),
    "customer detail",
    ["customer", "tracking", "links", "communities", "audit"],
  );
}

/** Free personal tracker access until `until` (ISO), or with no end date (null). */
export async function grantTracking(params: { userId: string; until: string | null; reason: string }): Promise<void> {
  await call("platform_grant_tracking", {
    p_user_id: params.userId,
    p_until: params.until,
    p_reason: params.reason.trim(),
  });
}

export async function revokeTracking(userId: string, reason: string): Promise<void> {
  await call("platform_revoke_tracking", { p_user_id: userId, p_reason: reason.trim() });
}

export async function banUser(userId: string, reason: string): Promise<void> {
  await call("platform_ban_user", { p_user_id: userId, p_reason: reason.trim() });
}

export async function unbanUser(userId: string, reason: string): Promise<void> {
  await call("platform_unban_user", { p_user_id: userId, p_reason: reason.trim() });
}

export async function resetUserMfa(userId: string, reason: string): Promise<void> {
  await call("platform_reset_user_mfa", { p_user_id: userId, p_reason: reason.trim() });
}

export async function changeUserRole(params: {
  tenantId: string;
  userId: string;
  role: GymRole;
  reason: string;
}): Promise<void> {
  await call("platform_change_user_role", {
    p_tenant_id: params.tenantId,
    p_user_id: params.userId,
    p_role: params.role,
    p_reason: params.reason.trim(),
  });
}

export async function deleteUser(params: {
  userId: string;
  confirmEmail: string;
  reason: string;
}): Promise<void> {
  await call("platform_delete_user", {
    p_user_id: params.userId,
    p_confirm_email: params.confirmEmail.trim(),
    p_reason: params.reason.trim(),
  });
}

// --- Dashboard, Money, Growth and usage, Needs you
// (20261226090000_owner_console_dashboard.sql). Each page reads one RPC; the
// Dashboard reads all three. p_days must be 7, 30, 90 or 365.

export async function fetchMoney(days: RangeDays): Promise<PlatformMoney> {
  const data = expectObjectWithLists<PlatformMoney>(
    await call("platform_money", { p_days: days }),
    "money",
    ["generated_at", "days", "plans", "paying", "past_due", "turning_off", "recent", "totals", "coming_up"],
    ["snapshots", "movements", "by_country", "recent_events", "costs"],
  );
  if (!isObject(data.recent) || !isObject(data.recent.by_plan)) {
    throw new PlatformAdminError("Unexpected response from the server (money).");
  }
  return data;
}

export async function fetchGrowth(days: RangeDays): Promise<PlatformGrowth> {
  return expectObjectWithLists<PlatformGrowth>(
    await call("platform_growth", { p_days: days }),
    "growth",
    [
      "generated_at",
      "days",
      "previous_total",
      "business_funnel",
      "customer_funnel",
      "activity",
      "active_people_7d",
    ],
    ["signups_daily", "by_country", "active_weekly", "cohorts"],
  );
}

/** Which parts of the product businesses and customers use, and who has gone quiet. */
export async function fetchFeatureUse(days: RangeDays): Promise<PlatformFeatureUse> {
  return expectObjectWithLists<PlatformFeatureUse>(
    await call("platform_feature_use", { p_days: days }),
    "what people use",
    ["generated_at", "days", "businesses", "customers", "quiet_total"],
    ["features", "customer_features", "quiet"],
  );
}

export async function fetchToday(): Promise<PlatformToday> {
  const data = expectObjectWithLists<PlatformToday>(
    await call("platform_today"),
    "needs you",
    ["generated_at", "headline", "job", "health"],
    ["items", "hidden"],
  );
  if (!isObject(data.health)) {
    throw new PlatformAdminError("Unexpected response from the server (needs you).");
  }
  return data;
}

/** Adds a running cost (no id) or changes one; resolves to its id. */
export async function saveCost(input: SaveCostInput): Promise<string> {
  const id = await call("platform_save_cost", {
    p_id: input.id ?? null,
    p_name: input.name.trim(),
    p_amount: input.amount,
    p_period: input.period,
  });
  if (typeof id !== "string" || !id) {
    throw new PlatformAdminError("Unexpected response from the server (running cost).");
  }
  return id;
}

export async function deleteCost(id: string): Promise<void> {
  await call("platform_delete_cost", { p_id: id });
}

/** Hides a Needs you item for 7 days (it comes back then if its cause is still there). */
export async function hideTodayItem(key: string): Promise<void> {
  await call("platform_hide_today_item", { p_key: key });
}

export async function unhideTodayItem(key: string): Promise<void> {
  await call("platform_unhide_today_item", { p_key: key });
}

// --- Owner controls (20270113090000_owner_console_controls.sql): community
// reports, communities, marketplace listings, switches, announcements, a
// business's details, help with signing in, and who has owner access.

function expectList<T>(value: unknown, what: string): T[] {
  if (!Array.isArray(value)) throw new PlatformAdminError(`Unexpected response from the server (${what}).`);
  return value as T[];
}

export async function listReports(params: { status?: ReportStatus; limit?: number; offset?: number } = {}): Promise<PlatformReportList> {
  return expectObjectWithLists<PlatformReportList>(
    await call("platform_list_reports", {
      p_status: params.status ?? "open",
      p_limit: params.limit ?? 25,
      p_offset: params.offset ?? 0,
    }),
    "reports",
    ["total", "open"],
    ["rows"],
  );
}

/** "remove_post" deletes the reported post and closes every report about it. */
export async function resolveReport(id: string, action: "dismiss" | "remove_post", reason: string): Promise<void> {
  await call("platform_resolve_report", { p_id: id, p_action: action, p_reason: reason.trim() });
}

export async function listRecipes(
  params: { filter?: RecipeFilter; search?: string; limit?: number; offset?: number } = {},
): Promise<PlatformRecipeList> {
  return expectObjectWithLists<PlatformRecipeList>(
    await call("platform_list_recipes", {
      p_filter: params.filter ?? "reported",
      p_search: params.search?.trim() || null,
      p_limit: params.limit ?? 20,
      p_offset: params.offset ?? 0,
    }),
    "recipes",
    ["total", "counts"],
    ["rows"],
  );
}

/** "keep" closes its reports, "hide" takes it down, "stop" hides all its author shares and lets them share no more. */
export async function decideRecipe(id: string, action: "keep" | "hide" | "stop", reason: string): Promise<void> {
  await call("platform_recipe_decide", { p_id: id, p_action: action, p_reason: reason.trim() });
}

export async function fetchRecipeRules(): Promise<PlatformRecipeRules> {
  return expectObjectWithLists<PlatformRecipeRules>(await call("platform_recipe_rules"), "the word list", [], ["terms", "stopped"]);
}

export async function setBlockedTerm(term: string, state: "blocked" | "allowed" | "none", reason: string): Promise<void> {
  await call("platform_blocked_term_set", { p_term: term.trim(), p_state: state, p_reason: reason.trim() });
}

export async function allowRecipes(userId: string, reason: string): Promise<void> {
  await call("platform_recipe_allow_person", { p_user: userId, p_reason: reason.trim() });
}

export async function listCommunities(
  params: { search?: string; filter?: CommunityFilter; limit?: number; offset?: number } = {},
): Promise<PlatformCommunityList> {
  return expectObjectWithLists<PlatformCommunityList>(
    await call("platform_list_communities", {
      p_search: params.search?.trim() || null,
      p_filter: params.filter ?? "all",
      p_limit: params.limit ?? 25,
      p_offset: params.offset ?? 0,
    }),
    "communities",
    ["total"],
    ["rows"],
  );
}

export async function deleteCommunity(params: { id: string; confirmName: string; reason: string }): Promise<void> {
  await call("platform_delete_community", {
    p_id: params.id,
    p_confirm_name: params.confirmName.trim(),
    p_reason: params.reason.trim(),
  });
}

export async function listListings(
  params: { search?: string; filter?: "all" | ListingState; limit?: number; offset?: number } = {},
): Promise<PlatformListingList> {
  return expectObjectWithLists<PlatformListingList>(
    await call("platform_list_listings", {
      p_search: params.search?.trim() || null,
      p_filter: params.filter ?? "all",
      p_limit: params.limit ?? 25,
      p_offset: params.offset ?? 0,
    }),
    "listings",
    ["total", "counts"],
    ["rows"],
  );
}

/** Takes a listing out of the marketplace. The business is shown the reason. */
export async function hideListing(tenantId: string, reason: string): Promise<void> {
  await call("platform_hide_listing", { p_tenant_id: tenantId, p_reason: reason.trim() });
}

export async function showListing(tenantId: string, reason: string): Promise<void> {
  await call("platform_show_listing", { p_tenant_id: tenantId, p_reason: reason.trim() });
}

export async function listSwitches(): Promise<PlatformSwitch[]> {
  return expectList<PlatformSwitch>(await call("platform_list_switches"), "switches");
}

/** Automatic reminders over the last seven days, for every business together. */
export async function fetchRemindersSummary(): Promise<PlatformRemindersSummary> {
  return expectObject<PlatformRemindersSummary>(
    await call("platform_reminders_summary"), "reminders", ["businesses", "emailed_7d", "in_app_7d", "by_hand_7d", "waiting_email", "failed_7d"],
  );
}

/** What inviting a friend gives, and how many people it brought. */
export async function fetchFriendOffer(): Promise<PlatformFriendOffer> {
  return expectObject<PlatformFriendOffer>(
    await call("platform_friend_offer"), "friend offer", ["friend_days", "reward_days", "needed_days", "yearly_rewards", "joined", "joined_30", "active", "bought", "running", "saved_days"],
  );
}

export async function saveFriendOffer(offer: FriendOfferNumbers, reason: string): Promise<void> {
  await call("platform_friend_offer_save", {
    p_friend_days: offer.friend_days, p_reward_days: offer.reward_days, p_needed_days: offer.needed_days, p_yearly_rewards: offer.yearly_rewards, p_reason: reason.trim(),
  });
}

export async function setSwitch(key: SwitchKey, enabled: boolean, reason: string): Promise<void> {
  await call("platform_set_switch", { p_key: key, p_enabled: enabled, p_reason: reason.trim() });
}

export async function listAnnouncements(): Promise<PlatformAnnouncement[]> {
  return expectList<PlatformAnnouncement>(await call("platform_list_announcements"), "announcements");
}

export async function saveAnnouncement(input: SaveAnnouncementInput): Promise<void> {
  await call("platform_save_announcement", {
    p_id: input.id ?? null,
    p_audience: input.audience,
    p_tone: input.tone,
    p_message_en: input.messageEn.trim(),
    p_message_ar: input.messageAr.trim(),
    p_starts_at: input.startsAt,
    p_ends_at: input.endsAt,
  });
}

export async function endAnnouncement(id: string): Promise<void> {
  await call("platform_end_announcement", { p_id: id });
}

export async function fetchBusinessSettings(tenantId: string): Promise<PlatformBusinessSettings> {
  return expectObject<PlatformBusinessSettings>(
    await call("platform_business_settings", { p_tenant_id: tenantId }),
    "business settings",
    ["name", "currency_locked"],
  );
}

export async function updateBusiness(input: UpdateBusinessInput): Promise<void> {
  await call("platform_update_business", {
    p_tenant_id: input.tenantId,
    p_reason: input.reason.trim(),
    p_name: input.name?.trim() || null,
    p_country: input.country || null,
    p_timezone: input.timezone || null,
    p_currency: input.currency || null,
  });
}

/** Marks an address as confirmed, for someone whose confirmation email never came. */
export async function confirmEmail(userId: string, reason: string): Promise<void> {
  await call("platform_confirm_email", { p_user_id: userId, p_reason: reason.trim() });
}

// --- Growth loops, app problems and page names

/** What public pages, invites, notifications and Apple Health bring: counts only. */
export async function fetchLoops(days: RangeDays): Promise<PlatformLoops> {
  return expectObject<PlatformLoops>(await call("platform_loops", { p_days: days }), "what the newer parts bring", [
    "pages", "invites", "friends", "notifications", "health",
  ]);
}

/** What goes wrong for people in MTDRB Go and on the website, the worst first. */
export async function listAppProblems(
  params: { status?: ProblemStatus; app?: ProblemApp | null; limit?: number; offset?: number } = {},
): Promise<AppProblemList> {
  return expectObjectWithLists<AppProblemList>(
    await call("platform_app_problems", {
      p_status: params.status ?? "open",
      p_app: params.app ?? null,
      p_limit: params.limit ?? 25,
      p_offset: params.offset ?? 0,
    }),
    "app problems",
    ["total", "counts"],
    ["versions", "rows"],
  );
}

export async function setAppProblem(id: string, status: ProblemStatus): Promise<void> {
  await call("platform_app_problem_set", { p_id: id, p_status: status });
}

const pageKeys = (value: unknown) => expectObjectWithLists<PlatformPage>(value, "public page", ["state", "handle", "last_30"], ["names", "held"]);

export async function fetchBusinessPage(tenantId: string): Promise<PlatformPage> {
  return pageKeys(await call("platform_page", { p_tenant_id: tenantId }));
}

/** Gives a business another name for its page; the old ones keep opening it. */
export async function renameBusinessPage(tenantId: string, handle: string, reason: string): Promise<void> {
  pageKeys(await call("platform_page_rename", { p_tenant_id: tenantId, p_handle: handle.trim(), p_reason: reason.trim() }));
}

/** Takes a name away: its address stops at once, and nobody can choose it. */
export async function takePageName(handle: string, reason: string): Promise<void> {
  pageKeys(await call("platform_page_name_take", { p_handle: handle, p_reason: reason.trim() }));
}

/** Lets a held name go: anybody can choose it again. */
export async function freePageName(handle: string, reason: string): Promise<void> {
  await call("platform_page_name_free", { p_handle: handle, p_reason: reason.trim() });
}

export async function listHeldPageNames(): Promise<HeldPageName[]> {
  return expectList<HeldPageName>(await call("platform_page_names_held"), "page names");
}

type AuthEmailClient = {
  auth: {
    resetPasswordForEmail: (
      email: string,
      options: { redirectTo: string; captchaToken?: string },
    ) => Promise<{ error: { message: string } | null }>;
    resend: (params: {
      type: "signup";
      email: string;
      options: { emailRedirectTo: string; captchaToken?: string };
    }) => Promise<{ error: { message: string } | null }>;
  };
};

/**
 * Sends someone the ordinary "reset your password" or "confirm your email" message
 * again. The database checks the account may be helped, records it and answers with
 * the address; the message itself is Supabase Auth's own.
 */
export async function sendSignInEmail(
  userId: string,
  kind: "reset" | "confirmation",
  captchaToken?: string,
): Promise<string> {
  const email = await call("platform_record_sign_in_email", { p_user_id: userId, p_kind: kind });
  if (typeof email !== "string" || !email) {
    throw new PlatformAdminError("Unexpected response from the server (sign-in email).");
  }
  const appUrl = import.meta.env.VITE_APP_URL || window.location.origin;
  const { auth } = supabase as unknown as AuthEmailClient;
  const { error } =
    kind === "reset"
      ? await auth.resetPasswordForEmail(email, { redirectTo: `${appUrl}/reset-password`, captchaToken })
      : await auth.resend({ type: "signup", email, options: { emailRedirectTo: `${appUrl}/welcome`, captchaToken } });
  if (error) throw new PlatformAdminError(`The email could not be sent: ${error.message}`);
  return email;
}

export async function listOwners(): Promise<PlatformOwner[]> {
  return expectList<PlatformOwner>(await call("platform_list_owners"), "owner access");
}

// --- Create a business and invite its admin (supabase/functions/platform-invite-gym)
// An Edge Function, not an RPC: sending the invitation email needs the Auth
// admin API. It verifies the caller is a platform admin itself, then provisions
// the business through platform_provision_gym (a gym) or
// platform_provision_trainer (a personal trainer's) with the caller's own JWT.

type FunctionsClient = {
  functions: {
    invoke: (
      name: string,
      options: { body: unknown },
    ) => Promise<{ data: unknown; error: unknown }>;
  };
};

async function functionErrorMessage(error: unknown, service: "invite" | "delete"): Promise<string> {
  const ctx = (error as { context?: { status?: number; json?: () => Promise<unknown> } } | null)?.context;
  if (ctx?.json) {
    try {
      const body = await ctx.json();
      if (isObject(body) && typeof body.error === "string") return body.error;
    } catch {
      // fall through to the generic messages
    }
  }
  if (ctx?.status === 404) return `The ${service} service isn't deployed yet.`;
  return `Could not reach the ${service} service. Try again.`;
}

export async function inviteBusiness(params: InviteBusinessParams): Promise<InviteBusinessResult> {
  const name = params.name.trim();
  const common = {
    adminEmail: params.adminEmail.trim(),
    planTier: params.planTier,
    until: params.until,
    reason: params.reason.trim(),
  };
  // A gym also sends gymName, the field the service read before trainers could be
  // invited. A trainer's invitation never does, so a service that predates
  // trainers refuses it instead of making a gym.
  const body =
    params.kind === "trainer"
      ? { kind: "trainer", name, country: params.country ?? null, ...common }
      : { kind: "gym", name, gymName: name, ...common };
  const { data, error } = await (supabase as unknown as FunctionsClient).functions.invoke("platform-invite-gym", { body });
  if (error) throw new PlatformAdminError(await functionErrorMessage(error, "invite"));
  return expectObject<InviteBusinessResult>(data, "invitation", ["tenantId", "userId", "email"]);
}
