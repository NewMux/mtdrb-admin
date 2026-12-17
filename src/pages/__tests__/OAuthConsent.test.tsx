import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import "../../i18n";

// /oauth/consent against stand-ins for Supabase Auth: the browser's saved login,
// the OAuth 2.1 server's authorization requests, and the account checks.

const h = vi.hoisted(() => ({
  signedIn: true,
  details: vi.fn(),
  approve: vi.fn(),
  signOut: vi.fn(),
  signInWithPassword: vi.fn(),
}));

vi.mock("../../supabaseClient", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: {
          session: h.signedIn
            ? { access_token: "token", user: { email: "sara@example.com" } }
            : null,
        },
        error: null,
      }),
      signOut: (...a: unknown[]) => h.signOut(...a),
      signInWithPassword: (...a: unknown[]) => h.signInWithPassword(...a),
      signInWithOtp: vi.fn(),
    },
    // A personal account with the tracker subscription.
    rpc: async (name: string) => ({
      data:
        name === "platform_admin_status"
          ? "not_admin"
          : name === "portal_tracking_status"
            ? { unlocked: true }
            : null,
      error: null,
    }),
  },
}));
vi.mock("../../api/oauthConsent", () => ({
  oauthConsentApi: () => ({
    getAuthorizationDetails: (...a: unknown[]) => h.details(...a),
    approveAuthorization: (...a: unknown[]) => h.approve(...a),
    denyAuthorization: vi.fn(),
  }),
}));
vi.mock("../../components/LanguageSwitcher", () => ({ default: () => null }));

import OAuthConsent from "../OAuthConsent";

const REQUEST = {
  authorization_id: "auth-1",
  redirect_uri: "https://claude.ai/api/mcp/auth_callback",
  client: { id: "c1", name: "Claude", uri: "https://claude.ai", logo_uri: "" },
  user: { id: "u1", email: "sara@example.com" },
  scope: "openid email profile",
};
const fails = (status: number, code?: string, message = "refused") => ({
  data: null,
  error: { message, status, ...(code ? { code } : {}) },
});
const DELETED_USER = fails(
  403,
  "user_not_found",
  "User from sub claim in JWT does not exist",
);

const open = () =>
  render(
    <MemoryRouter initialEntries={["/oauth/consent?authorization_id=auth-1"]}>
      <OAuthConsent />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  h.signedIn = true;
  h.signOut.mockImplementation(async () => {
    h.signedIn = false;
    return { error: null };
  });
  h.signInWithPassword.mockImplementation(async () => {
    h.signedIn = true;
    return { data: {}, error: null };
  });
});

describe("AI app approval page", () => {
  it("a saved login whose user was deleted is signed out here, and signing in returns to the same request", async () => {
    h.details
      .mockResolvedValueOnce(DELETED_USER)
      .mockResolvedValue({ data: REQUEST, error: null });
    open();

    expect(
      await screen.findByRole("heading", { name: "Sign in to MTDRB Go" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("This link has expired")).not.toBeInTheDocument();
    // Only this browser's copy of the login is dropped; nothing is asked of the server.
    expect(h.signOut).toHaveBeenCalledWith({ scope: "local" });

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "sara@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "secret-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(
      await screen.findByRole("heading", { name: "Connect Claude to MTDRB Go" }),
    ).toBeInTheDocument();
    expect(h.details.mock.calls).toEqual([["auth-1"], ["auth-1"]]);
  });

  it("a refused token (401) also asks to sign in again", async () => {
    h.details.mockResolvedValue(fails(401, undefined, "invalid JWT"));
    open();
    expect(
      await screen.findByRole("heading", { name: "Sign in to MTDRB Go" }),
    ).toBeInTheDocument();
    expect(h.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("a deleted user found while allowing goes to sign-in, not an error", async () => {
    h.details.mockResolvedValue({ data: REQUEST, error: null });
    h.approve.mockResolvedValue(DELETED_USER);
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Allow" }));
    expect(
      await screen.findByRole("heading", { name: "Sign in to MTDRB Go" }),
    ).toBeInTheDocument();
    expect(h.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it.each([404, 410])(
    "only a gone or expired request (%i) says the link has expired",
    async (status) => {
      h.details.mockResolvedValue(fails(status, undefined, "not found"));
      open();
      expect(
        await screen.findByRole("heading", { name: "This link has expired" }),
      ).toBeInTheDocument();
      expect(h.signOut).not.toHaveBeenCalled();
    },
  );

  it("any other failure is an error, not an expired link, and keeps the login", async () => {
    h.details.mockResolvedValue(fails(500));
    open();
    expect(
      await screen.findByRole("heading", { name: "Something went wrong" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(h.signOut).not.toHaveBeenCalled());
  });
});
