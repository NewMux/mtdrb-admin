// The customer area at /me (MTDRB Go on the web): where it is and who it is for.
// Routing only, like isPlatformAdminPath: a customer's data comes from the
// portal_* functions, which answer for the signed-in person alone whoever opens
// the page.

export const CUSTOMER_AREA_PATH = "/me";

/** True for /me and anything below it, on a segment boundary, so /members does not match. */
export function isCustomerAreaPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname === CUSTOMER_AREA_PATH || pathname.startsWith(`${CUSTOMER_AREA_PATH}/`);
}

/**
 * Where a signed-in account that opened /me belongs. Staff keep the dashboard and a
 * platform owner keeps the console (a customer area next to those would show an
 * account that is neither), everyone else stays. `null` means stay.
 *
 * `staffAccess` is the raw my_staff_access() answer (null for anyone without a staff
 * membership) and `platformStatus` the raw platform_admin_status() one.
 */
export function customerAreaRedirect(staffAccess: unknown, platformStatus: unknown): string | null {
  if (staffAccess !== null && staffAccess !== undefined) return "/dashboard";
  if (platformStatus !== null && platformStatus !== undefined && platformStatus !== "not_admin") return "/superadmin";
  return null;
}

/**
 * True for the hash Supabase comes back with when an emailed sign-in link has expired
 * or was already used (some mail scanners open every link), so sign-in can say why.
 */
export const isFailedAuthLink = (hash: string): boolean => new URLSearchParams(hash.replace(/^#/, "")).has("error");
