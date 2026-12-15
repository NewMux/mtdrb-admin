// Helpers for the OAuth approval page (/oauth/consent), where someone allows an
// AI app (ChatGPT, Claude, ...) to use their MTDRB Go account through the
// mtdrb-mcp connector. Supabase Auth's OAuth 2.1 server sends them here with an
// authorization_id; the page signs them in, shows who is asking, and approves or
// denies through supabase.auth.oauth.

/** The host an app will send the person back to, shown so a look-alike name can be spotted. */
export function returnHost(uri: string | null | undefined): string | null {
  if (!uri) return null;
  try {
    const url = new URL(uri);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.host
      : null;
  } catch {
    return null;
  }
}

/** Only web addresses are followed after approving or denying, never javascript: or data: URLs. */
export function safeRedirect(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:"
      ? parsed.toString()
      : null;
  } catch {
    return null;
  }
}

/**
 * Whether this login may connect an AI app. An OAuth access token is a whole
 * session for its owner, so gym staff and platform owners are refused here and
 * again by the connector itself (supabase/functions/mtdrb-mcp).
 */
export function isPersonalAccount(
  staffAccess: unknown,
  platformStatus: unknown,
): boolean {
  return (
    staffAccess === null &&
    (platformStatus === null || platformStatus === "not_admin")
  );
}

/**
 * What a failed Supabase Auth request on the approval page means for the person.
 *
 * - "signin": the browser's saved login is no good any more. Its user was
 *   deleted (403 user_not_found, "User from sub claim in JWT does not exist"),
 *   its session was ended (403 session_not_found), or the token was refused
 *   (401). The page drops that login and asks them to sign in again, keeping
 *   the authorization_id, so the request itself is not lost.
 * - "expired": the authorization request is gone or too old (404 or 410). Only
 *   then does the page say the link has expired.
 * - "error": anything else, such as a network failure or a server error.
 */
export type ConsentFailure = "signin" | "expired" | "error";

const STALE_LOGIN_CODES = new Set(["user_not_found", "session_not_found"]);

export function consentFailure(
  error:
    | { status?: number; code?: string; message?: string }
    | null
    | undefined,
): ConsentFailure {
  const status = error?.status;
  if (status === 401) return "signin";
  if (
    status === 403 &&
    (STALE_LOGIN_CODES.has(error?.code ?? "") ||
      /user from sub claim in jwt does not exist/i.test(error?.message ?? ""))
  )
    return "signin";
  if (status === 404 || status === 410) return "expired";
  return "error";
}

export const OAUTH_CONSENT_PATH = "/oauth/consent";

/** The approval page handles its own sign-in, so the app's sign-in redirects leave it alone. */
export const isOAuthConsentPath = (pathname: string) =>
  pathname === OAUTH_CONSENT_PATH;
