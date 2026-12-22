// Demo-mode stand-in for a gym that has only just subscribed: no settings, branch, plan,
// member or class yet, and a set-up wizard nobody finished. The default demo gym is long
// since set up. Only the dev mock backend imports this, and it reads sessionStorage lazily
// (scripts/check-dist-no-mock.mjs).

/** sessionStorage key the e2e helper (useDemoNewGym) sets to "new". */
export const DEMO_SETUP_KEY = "mtdrb.demoSetup";

/** What even a brand new gym has: itself, its owner, and lists that are not the gym's own. */
const TABLES_OF_A_NEW_GYM = ["tenants", "memberships", "class_categories", "health_check"];

export function isDemoNewGym(): boolean {
  try {
    return window.sessionStorage.getItem(DEMO_SETUP_KEY) === "new";
  } catch {
    return false;
  }
}

/** The rows a table starts with in this demo. */
export function withDemoSetup<T>(table: string, rows: readonly T[]): readonly T[] {
  return isDemoNewGym() && !TABLES_OF_A_NEW_GYM.includes(table) ? [] : rows;
}

/** When the demo gym's owner was shown the tour: long ago. */
export const DEMO_TOUR_SEEN_AT = "2025-01-01T00:00:00.000Z";

/** A new gym's owner has not been through the old wizard or the tour either. */
export function withDemoSetupUser<T extends { user_metadata?: Record<string, unknown> }>(user: T): T {
  if (!isDemoNewGym()) return user;
  const metadata = { ...(user.user_metadata ?? {}) };
  delete metadata.onboarding_completed;
  if (metadata.tour_seen_at === DEMO_TOUR_SEEN_AT) delete metadata.tour_seen_at;
  return { ...user, user_metadata: metadata };
}
