import { withTimeout } from "./withTimeout";
import { getRegionPreset, type RegionPreset } from "../config/regions";
import { isCustomerAreaPath } from "./customerArea";

/** The few supabase-js calls ensureGym needs, so tests can supply a stub. */
export interface GymSetupClient {
  from(table: "memberships"): {
    select(columns: string): {
      eq(column: string, value: string): {
        order(column: string, opts: { ascending: boolean }): {
          limit(n: number): { maybeSingle(): PromiseLike<{ data: { tenant_id: string } | null; error: { message: string } | null }> };
        };
      };
    };
  };
  rpc(
    fn: "create_tenant_with_membership",
    args: { p_tenant_name: string; p_user_role: "admin"; p_tenant_metadata: Record<string, never> },
  ): PromiseLike<{ data: string | null; error: { message: string; hint?: string | null } | null }>;
}

/** The platform owner has paused new accounts of this kind (tenants_signups_guard). */
export class SignupsPausedError extends Error {}

export interface GymSetupUser {
  id: string;
  user_metadata?: Record<string, unknown> | null;
}

export const DEFAULT_GYM_NAME = "My Gym";

/** The gym name captured on the signup form, trimmed, or a placeholder. */
export function gymNameFor(user: GymSetupUser): string {
  const raw = user.user_metadata?.gym_name;
  return typeof raw === "string" && raw.trim() ? raw.trim().slice(0, 120) : DEFAULT_GYM_NAME;
}

/**
 * True for an account created through the signup form, which records the gym
 * name it asked for. Only those are sent to /welcome to get a gym: the platform
 * owner's login and invited admins have none (or already have a gym) and must
 * not have one created for them just by signing in.
 */
export function hasSignupGymName(user: GymSetupUser): boolean {
  const raw = user.user_metadata?.gym_name;
  return typeof raw === "string" && raw.trim().length > 0;
}

/**
 * What a signed-in account that belongs to no business is set up as on the web:
 * - "gym": it signed up on this site as a gym (the form records the gym's name);
 * - "trainer": it signed up as a personal trainer, here or in MTDRB Go, and has no
 *   business yet;
 * - "app_customer": it is a customer's MTDRB Go account, which never gets a business
 *   by signing in here;
 * - "choose": nothing says (an older account, or one whose gym removed it), so the
 *   person is asked rather than given a gym they didn't ask for.
 */
export type SetupKind = "gym" | "trainer" | "app_customer" | "choose";

export function setupKindFor(user: GymSetupUser): SetupKind {
  if (hasSignupGymName(user)) return "gym";
  const intent = user.user_metadata?.intent;
  if (intent === "trainer") return "trainer";
  if (intent === "client") return "app_customer";
  return "choose";
}

/** True when the sign-up said which business to make, so /welcome can make it without asking. */
export function hasSignupBusiness(user: GymSetupUser): boolean {
  const kind = setupKindFor(user);
  return kind === "gym" || kind === "trainer";
}

/**
 * Makes sure the signed-in user has a gym (tenant + admin membership) and
 * returns its id. Safe to call repeatedly: an existing membership is reused, so
 * a retry after a half-finished attempt - or a second tab - never creates a
 * duplicate gym. The database also allows one tenant per user.
 *
 * Signup used to create the gym inline, which only works when the signup
 * response already carries a session. With email confirmation on (the right
 * setting for a public product) the user comes back later from the email link,
 * so the same step has to be runnable from there.
 */
export async function ensureGym(client: GymSetupClient, user: GymSetupUser): Promise<string> {
  const existing = await existingTenantId(client, user);
  if (existing) return existing;

  const { data: tenantId, error } = await withTimeout(
    Promise.resolve(
      client.rpc("create_tenant_with_membership", {
        p_tenant_name: gymNameFor(user),
        p_user_role: "admin",
        p_tenant_metadata: {},
      }),
    ),
    15000,
    "Setting up your gym is taking longer than expected. Please check your connection and try again.",
  );
  if (error?.hint === "paused") throw new SignupsPausedError(error.message);
  if (error) throw new Error(error.message || "Failed to create organization");
  if (!tenantId) throw new Error("Failed to create organization: No tenant ID returned");
  return tenantId;
}

// ===== A personal trainer's own business =====

/** The few supabase-js calls ensureTrainerWorkspace needs, so tests can supply a stub. */
export interface TrainerSetupClient {
  from: GymSetupClient["from"];
  rpc(
    fn: "create_trainer_workspace",
    args: {
      p_display_name: string;
      p_specialties: string[];
      p_country: string;
      p_currency: string;
      p_timezone: string;
    },
  ): PromiseLike<{ data: string | null; error: { message: string; code?: string; hint?: string | null } | null }>;
}

/** The six Gulf states MTDRB Go is offered in, in the app's order (mtdrb-go/lib/gcc.ts). */
export const TRAINER_COUNTRIES: readonly RegionPreset[] = ["BH", "KW", "OM", "QA", "SA", "AE"].map(
  (code) => getRegionPreset(code) as RegionPreset,
);

/** A Gulf country by its code, or null for anything else. */
export function trainerCountry(code: unknown): RegionPreset | null {
  if (typeof code !== "string") return null;
  const upper = code.trim().toUpperCase();
  return TRAINER_COUNTRIES.find((c) => c.code === upper) ?? null;
}

/** The browser's Gulf country from its time zone, to start the choice there. */
export function guessTrainerCountry(): RegionPreset | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return TRAINER_COUNTRIES.find((c) => c.timezone === zone) ?? null;
  } catch {
    return null;
  }
}

/** The name the trainer signed up with: the name field, else first and last name (as the app records them). */
export function trainerNameFor(user: GymSetupUser): string {
  const meta = user.user_metadata ?? {};
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const name = text(meta.name) || [text(meta.first_name), text(meta.last_name)].filter(Boolean).join(" ");
  return name.slice(0, 120);
}

export interface TrainerBusinessInput {
  /** The name clients see; also the business's name. */
  name: string;
  /** One of TRAINER_COUNTRIES: prices use its currency and dates its time zone. */
  country: RegionPreset;
}

/**
 * Makes sure the signed-in user has their trainer business and returns its id. Like
 * ensureGym it reuses a membership the account already has, so a retry or a second
 * tab never makes a second one, and the database refuses a second one too (23505,
 * which here means another tab got there first). create_trainer_workspace() makes the
 * business, its owner membership, settings and the trainer's own coach record, the
 * same call MTDRB Go makes.
 */
export async function ensureTrainerWorkspace(
  client: TrainerSetupClient,
  user: GymSetupUser,
  input: TrainerBusinessInput,
): Promise<string> {
  const existing = await existingTenantId(client, user);
  if (existing) return existing;

  const name = input.name.trim().slice(0, 120);
  if (!name) throw new Error("Enter the name clients will see.");
  const { data: tenantId, error } = await withTimeout(
    Promise.resolve(
      client.rpc("create_trainer_workspace", {
        p_display_name: name,
        p_specialties: [],
        p_country: input.country.code,
        p_currency: input.country.currency,
        p_timezone: input.country.timezone,
      }),
    ),
    15000,
    "Setting up your business is taking longer than expected. Please check your connection and try again.",
  );
  if (error?.code === "23505") {
    const created = await existingTenantId(client, user);
    if (created) return created;
  }
  if (error?.hint === "paused") throw new SignupsPausedError(error.message);
  if (error) throw new Error(error.message || "Failed to set up your business");
  if (!tenantId) throw new Error("Failed to set up your business: no business was returned");
  return tenantId;
}

/** The business the account already belongs to (its oldest membership), if any. */
export async function existingTenantId(client: Pick<GymSetupClient, "from">, user: GymSetupUser): Promise<string | null> {
  const { data, error } = await withTimeout(
    Promise.resolve(
      client
        .from("memberships")
        .select("tenant_id")
        .eq("user_id", user.id)
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle(),
    ),
    10000,
    "Checking your account is taking longer than expected. Please try again.",
  );
  if (error) throw new Error(error.message || "Could not check your account");
  return data?.tenant_id ?? null;
}

/**
 * Pages a signed-in user with no gym may stay on without being sent to
 * /welcome: the auth pages themselves, /welcome, the legal pages, and the
 * customer area (/me and below), which never makes a business.
 */
const NO_GYM_ALLOWED_PATHS = [
  "/",
  "/login",
  "/signup",
  "/welcome",
  "/reset-password",
  "/forgot-password",
  "/terms",
  "/privacy",
  "/refund",
  "/reminders",
];

export function needsGymSetupRedirect(pathname: string): boolean {
  return !NO_GYM_ALLOWED_PATHS.includes(pathname) && !isCustomerAreaPath(pathname);
}
