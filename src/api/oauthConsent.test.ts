import { describe, expect, it, vi } from "vitest";

vi.mock("../supabaseClient", () => ({
  supabase: { auth: {} },
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",
}));

import { restOAuthConsentApi } from "./oauthConsent";

const reply = (status: number, body: unknown) =>
  vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
  );

const api = (fetcher: typeof fetch, token: string | null = "user-token") =>
  restOAuthConsentApi({
    url: "https://ref.supabase.co/",
    anonKey: "anon-key",
    accessToken: async () => token,
    fetch: fetcher,
  });

describe("OAuth approval requests", () => {
  it("reads an authorization as the signed-in person, like auth-js", async () => {
    const details = {
      authorization_id: "auth-1",
      redirect_uri: "https://claude.ai/api/mcp/auth_callback",
      client: {
        id: "c1",
        name: "Claude",
        uri: "https://claude.ai",
        logo_uri: "",
      },
      user: { id: "u1", email: "sara@example.com" },
      scope: "openid email profile",
    };
    const fetcher = reply(200, details);
    expect(await api(fetcher).getAuthorizationDetails("auth-1")).toEqual({
      data: details,
      error: null,
    });
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe(
      "https://ref.supabase.co/auth/v1/oauth/authorizations/auth-1",
    );
    expect(init).toMatchObject({
      method: "GET",
      headers: {
        apikey: "anon-key",
        Authorization: "Bearer user-token",
        "X-Supabase-Api-Version": "2024-01-01",
      },
    });
    expect(init?.body).toBeUndefined();
  });

  it("approves and denies through the consent endpoint", async () => {
    const fetcher = reply(200, {
      redirect_url: "https://claude.ai/api/mcp/auth_callback?code=xyz",
    });
    const consent = api(fetcher);
    expect((await consent.approveAuthorization("auth-1")).data).toEqual({
      redirect_url: "https://claude.ai/api/mcp/auth_callback?code=xyz",
    });
    await consent.denyAuthorization("auth-1");
    expect(fetcher.mock.calls.map(([u, i]) => [u, i?.method, i?.body])).toEqual(
      [
        [
          "https://ref.supabase.co/auth/v1/oauth/authorizations/auth-1/consent",
          "POST",
          '{"action":"approve"}',
        ],
        [
          "https://ref.supabase.co/auth/v1/oauth/authorizations/auth-1/consent",
          "POST",
          '{"action":"deny"}',
        ],
      ],
    );
  });

  it("keeps an id from changing the path", async () => {
    const fetcher = reply(200, {});
    await api(fetcher).getAuthorizationDetails("../../admin/users");
    expect(fetcher.mock.calls[0]![0]).toBe(
      "https://ref.supabase.co/auth/v1/oauth/authorizations/..%2F..%2Fadmin%2Fusers",
    );
  });

  it("returns Auth's message on failure, and refuses without a session", async () => {
    expect(
      await api(
        reply(404, { code: 404, msg: "authorization not found" }),
      ).getAuthorizationDetails("x"),
    ).toEqual({
      data: null,
      error: { message: "authorization not found", status: 404 },
    });
    const fetcher = reply(200, {});
    expect((await api(fetcher, null).approveAuthorization("x")).error).toEqual({
      message: "Not signed in",
      status: 401,
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("passes on Auth's status and error code, so a deleted user's login can be told from an expired request", async () => {
    // API version 2024-01-01: the error code is in `code`.
    expect(
      (
        await api(
          reply(403, {
            code: "user_not_found",
            message: "User from sub claim in JWT does not exist",
          }),
        ).getAuthorizationDetails("x")
      ).error,
    ).toEqual({
      message: "User from sub claim in JWT does not exist",
      status: 403,
      code: "user_not_found",
    });
    // Older replies: `code` is the HTTP status and the error code is `error_code`.
    expect(
      (
        await api(
          reply(403, {
            code: 403,
            error_code: "user_not_found",
            msg: "User from sub claim in JWT does not exist",
          }),
        ).approveAuthorization("x")
      ).error,
    ).toEqual({
      message: "User from sub claim in JWT does not exist",
      status: 403,
      code: "user_not_found",
    });
  });
});
