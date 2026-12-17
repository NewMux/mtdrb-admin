// Supabase Auth's OAuth 2.1 server, from the approval page (/oauth/consent).
//
// supabase-js 2.120+ has these as supabase.auth.oauth; this dashboard is on an
// older supabase-js (newer ones do not fit its hand-written database types), so
// the same three requests are made here exactly as auth-js makes them: the
// signed-in person's access token, the project's anon key, and the 2024-01-01
// Auth API version. When supabase.auth.oauth exists (the demo backend's
// stand-in, or a later supabase-js), it is used instead.
import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from "../supabaseClient";

export interface OAuthClientInfo {
  id: string;
  name: string;
  uri: string;
  logo_uri: string;
}

export interface OAuthAuthorizationDetails {
  authorization_id: string;
  redirect_uri: string;
  client: OAuthClientInfo;
  user: { id: string; email: string };
  scope: string;
}

/** Answer when the person allowed this app before: where to continue. */
export interface OAuthRedirect {
  redirect_url: string;
}

/**
 * A failed request. status and code are Supabase Auth's HTTP status and error
 * code (for example 403 and "user_not_found"), so the page can tell a stale
 * login from an expired request (utils/oauthConsent.ts, consentFailure).
 */
export interface OAuthError {
  message: string;
  status?: number;
  code?: string;
}

export type OAuthResult<T> =
  | { data: T; error: null }
  | { data: null; error: OAuthError };

export interface OAuthConsentApi {
  getAuthorizationDetails(
    authorizationId: string,
  ): Promise<OAuthResult<OAuthAuthorizationDetails | OAuthRedirect>>;
  approveAuthorization(
    authorizationId: string,
    options?: { skipBrowserRedirect?: boolean },
  ): Promise<OAuthResult<OAuthRedirect>>;
  denyAuthorization(
    authorizationId: string,
    options?: { skipBrowserRedirect?: boolean },
  ): Promise<OAuthResult<OAuthRedirect>>;
}

export interface RestDeps {
  url: string;
  anonKey: string;
  accessToken: () => Promise<string | null>;
  fetch: typeof fetch;
}

export function restOAuthConsentApi(deps: RestDeps): OAuthConsentApi {
  async function request<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<OAuthResult<T>> {
    const token = await deps.accessToken();
    if (!token)
      return { data: null, error: { message: "Not signed in", status: 401 } };
    let response: Response;
    try {
      response = await deps.fetch(
        `${deps.url.replace(/\/+$/, "")}/auth/v1${path}`,
        {
          method,
          headers: {
            apikey: deps.anonKey,
            Authorization: `Bearer ${token}`,
            "X-Supabase-Api-Version": "2024-01-01",
            ...(body === undefined
              ? {}
              : { "Content-Type": "application/json;charset=UTF-8" }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        },
      );
    } catch {
      return { data: null, error: { message: "Network error" } };
    }
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const j = (json ?? {}) as Record<string, unknown>;
      const message = [j.msg, j.message, j.error_description, j.error].find(
        (v) => typeof v === "string",
      );
      // API version 2024-01-01 puts the error code in `code`; older replies use
      // `error_code` (with `code` the HTTP status), as auth-js reads them.
      const code = [j.code, j.error_code].find((v) => typeof v === "string");
      return {
        data: null,
        error: {
          message:
            (message as string | undefined) ??
            `Request failed (${response.status})`,
          status: response.status,
          ...(code ? { code: code as string } : {}),
        },
      };
    }
    return { data: json as T, error: null };
  }
  const id = (authorizationId: string) => encodeURIComponent(authorizationId);
  return {
    getAuthorizationDetails: (authorizationId) =>
      request("GET", `/oauth/authorizations/${id(authorizationId)}`),
    approveAuthorization: (authorizationId) =>
      request("POST", `/oauth/authorizations/${id(authorizationId)}/consent`, {
        action: "approve",
      }),
    denyAuthorization: (authorizationId) =>
      request("POST", `/oauth/authorizations/${id(authorizationId)}/consent`, {
        action: "deny",
      }),
  };
}

export function oauthConsentApi(): OAuthConsentApi {
  const builtIn = (supabase.auth as unknown as { oauth?: OAuthConsentApi })
    .oauth;
  if (builtIn) return builtIn;
  return restOAuthConsentApi({
    url: SUPABASE_URL,
    anonKey: SUPABASE_ANON_KEY,
    accessToken: async () =>
      (await supabase.auth.getSession()).data.session?.access_token ?? null,
    fetch: (...args) => fetch(...args),
  });
}
