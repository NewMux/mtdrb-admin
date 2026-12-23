// Which pages work without signing in, in one place: AuthProvider, the two-step check and
// the set-up of a new business all ask here. A public route in src/App.tsx that is missing
// from this list opens the sign-in page for everyone it was made for, so
// publicPaths.test.ts compares the two.

/** Pages to read. Nobody is moved off one, whether signed in, signed out or half set up. */
const OPEN = ["/terms", "/privacy", "/refund", "/support", "/discover", "/reminders", "/j"];
/** The same, with something after them: a page a trainer sent (/s/<code>), a business's page (/go/<name>), an invite (/j/<code>). */
const OPEN_UNDER = ["/s/", "/go/", "/j/"];

/** Signing in, signing up and setting up. Each looks after its own way on. */
const ACCOUNT = ["/", "/login", "/signup", "/subscribe", "/onboarding", "/welcome", "/reset-password", "/forgot-password", "/oauth/consent"];

const tidy = (pathname: string | null | undefined): string => (pathname ?? "").replace(/(.)\/+$/, "$1");

export function isOpenPath(pathname: string | null | undefined): boolean {
  const path = tidy(pathname);
  return OPEN.includes(path) || OPEN_UNDER.some((start) => path.startsWith(start));
}

/** An invite: open to everyone, and it acts for whoever is signed in, so it waits for their second step. */
export const isInvitePath = (pathname: string | null | undefined): boolean => (pathname ?? "").startsWith("/j/");

/** Whether somebody who is not signed in may be here. */
export function isPublicPath(pathname: string | null | undefined): boolean {
  return ACCOUNT.includes(tidy(pathname)) || isOpenPath(pathname);
}
