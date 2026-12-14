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

export const OAUTH_CONSENT_PATH = "/oauth/consent";

/** The approval page handles its own sign-in, so the app's sign-in redirects leave it alone. */
export const isOAuthConsentPath = (pathname: string) =>
  pathname === OAUTH_CONSENT_PATH;
