// Demo-backend stand-in for supabase.auth.oauth (Supabase Auth's OAuth 2.1
// server), so /oauth/consent can be tried and tested without a real AI app. It
// stores nothing; the real checks are Supabase Auth's and the connector's.
//
// The demo user is a gym admin, whom the page refuses. Setting
// sessionStorage["mtdrb.demoAccount"] = "customer" makes the demo answer as a
// personal MTDRB Go account instead (my_staff_access null, not a platform admin)
// with the tracker subscription; "free" is a personal account without it.
// sessionStorage["mtdrb.demoStaleLogin"] = "1" makes the saved login stale, as when
// its account was deleted: Supabase answers 403 user_not_found until signing out.
// Two more accounts without a business try /welcome (demoKind.ts): "trainer_signup",
// a personal trainer who signed up in MTDRB Go and never finished, and
// "no_business", an account that says neither.

export const DEMO_ACCOUNT_KEY = "mtdrb.demoAccount";
export const DEMO_STALE_LOGIN_KEY = "mtdrb.demoStaleLogin";

function demoStaleLogin(): boolean {
  try {
    return window.sessionStorage.getItem(DEMO_STALE_LOGIN_KEY) === "1";
  } catch {
    return false;
  }
}

/** Signing out drops the stale login, so the next sign-in is a good one. */
export function clearDemoStaleLogin(): void {
  try {
    window.sessionStorage.removeItem(DEMO_STALE_LOGIN_KEY);
  } catch {
    // Storage blocked: nothing was saved either.
  }
}

/** What the demo account signed up as when it belongs to no business, else null (the demo gym's admin). */
export function demoAccountWithoutBusiness(): "client" | "trainer" | "none" | null {
  try {
    const account = window.sessionStorage.getItem(DEMO_ACCOUNT_KEY);
    if (account === "customer" || account === "free") return "client";
    if (account === "trainer_signup") return "trainer";
    if (account === "no_business") return "none";
    return null;
  } catch {
    return null;
  }
}

/** The demo account has its business now (/welcome made one): back to the demo gym's admin. */
export function demoAccountGotBusiness(): void {
  try {
    const account = window.sessionStorage.getItem(DEMO_ACCOUNT_KEY);
    if (account === "trainer_signup" || account === "no_business") window.sessionStorage.removeItem(DEMO_ACCOUNT_KEY);
  } catch {
    // storage unavailable: nothing was set either
  }
}

export function isDemoCustomer(): boolean {
  try {
    const account = window.sessionStorage.getItem(DEMO_ACCOUNT_KEY);
    return account === "customer" || account === "free";
  } catch {
    return false;
  }
}

const DEMO_CLIENT = {
  id: "demo-client",
  name: "ChatGPT",
  uri: "https://chatgpt.com",
  logo_uri: "",
};
const back = (outcome: string) => ({
  data: {
    redirect_url: `${window.location.origin}/oauth/consent?demo=${outcome}`,
  },
  error: null,
});

export const mockOAuth = {
  getAuthorizationDetails: async (authorizationId: string) =>
    demoStaleLogin()
      ? {
          data: null,
          error: {
            message: "User from sub claim in JWT does not exist",
            status: 403,
            code: "user_not_found",
          },
        }
      : authorizationId === "expired"
      ? {
          data: null,
          error: { message: "authorization not found", status: 404 },
        }
      : {
          data: {
            authorization_id: authorizationId,
            redirect_uri:
              "https://chatgpt.com/connector_platform_oauth_redirect",
            client: DEMO_CLIENT,
            user: {
              id: "demo-user",
              email: isDemoCustomer() ? "sara@example.com" : "admin@demo.gym",
            },
            scope: "openid email profile",
          },
          error: null,
        },
  approveAuthorization: async () => back("approved"),
  denyAuthorization: async () => back("denied"),
  listGrants: async () => ({ data: [], error: null }),
  revokeGrant: async () => ({ data: {}, error: null }),
};

/** portal_tracking_status for the demo: a "free" account has no tracker subscription. */
export function mockOAuthRpc(
  name: string,
): { data: unknown; error: null } | undefined {
  if (name !== "portal_tracking_status") return undefined;
  let free = false;
  try {
    free = window.sessionStorage.getItem(DEMO_ACCOUNT_KEY) === "free";
  } catch {
    free = false;
  }
  return {
    data: {
      unlocked: !free,
      via: free ? null : "purchase",
      checked_in_today: false,
      checked_in_yesterday: false,
    },
    error: null,
  };
}
