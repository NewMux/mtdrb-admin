// Demo-backend stand-in for supabase.auth.oauth (Supabase Auth's OAuth 2.1
// server), so /oauth/consent can be tried and tested without a real AI app. It
// stores nothing; the real checks are Supabase Auth's and the connector's.
//
// The demo user is a gym admin, whom the page refuses. Setting
// sessionStorage["mtdrb.demoAccount"] = "customer" makes the demo answer as a
// personal MTDRB Go account instead (my_staff_access null, not a platform admin)
// with the tracker unlock; "free" is a personal account without it.

export const DEMO_ACCOUNT_KEY = "mtdrb.demoAccount";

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
    authorizationId === "expired"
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

/** portal_tracking_status for the demo: a "free" account has no tracker unlock. */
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
