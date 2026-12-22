import { describe, expect, it } from "vitest";
import {
  consentFailure,
  isOAuthConsentPath,
  parseAiAccount,
  returnHost,
  safeRedirect,
} from "./oauthConsent";

describe("AI app approval helpers", () => {
  it("tells customers and personal trainers from the logins that are refused", () => {
    expect(parseAiAccount({ kind: "customer" })).toEqual({ kind: "customer" });
    expect(parseAiAccount({ kind: "trainer", business: "Delta PT", active: true })).toEqual({
      kind: "trainer",
      business: "Delta PT",
      active: true,
    });
    expect(parseAiAccount({ kind: "trainer" })).toEqual({ kind: "trainer", business: "", active: false });
    expect(parseAiAccount({ kind: "staff" })).toEqual({ kind: "refused" });
    expect(parseAiAccount({ kind: "owner" })).toEqual({ kind: "refused" });
    // Unreadable is an error, never an approval.
    for (const bad of [null, undefined, "customer", {}, { kind: "new" }]) expect(parseAiAccount(bad)).toBeNull();
  });

  it("follows only web addresses after a decision", () => {
    expect(safeRedirect("https://chatgpt.com/cb?code=abc&state=x")).toBe(
      "https://chatgpt.com/cb?code=abc&state=x",
    );
    expect(safeRedirect("http://localhost:6274/oauth/callback?code=1")).toBe(
      "http://localhost:6274/oauth/callback?code=1",
    );
    expect(safeRedirect("javascript:alert(1)")).toBeNull();
    expect(safeRedirect("data:text/html,hi")).toBeNull();
    expect(safeRedirect("not a url")).toBeNull();
    expect(safeRedirect(undefined)).toBeNull();
  });

  it("shows the host a person will be sent back to", () => {
    expect(returnHost("https://claude.ai/api/mcp/auth_callback")).toBe(
      "claude.ai",
    );
    expect(
      returnHost("https://chatgpt.com/connector_platform_oauth_redirect"),
    ).toBe("chatgpt.com");
    expect(returnHost("myapp://callback")).toBeNull();
    expect(returnHost("")).toBeNull();
  });

  it("a deleted user's or ended login means sign in again; only 404 and 410 mean expired", () => {
    const stale = {
      status: 403,
      code: "user_not_found",
      message: "User from sub claim in JWT does not exist",
    };
    expect(consentFailure(stale)).toBe("signin");
    expect(consentFailure({ ...stale, code: undefined })).toBe("signin");
    expect(consentFailure({ status: 403, code: "session_not_found" })).toBe("signin");
    expect(consentFailure({ status: 401, message: "invalid JWT" })).toBe("signin");
    expect(consentFailure({ status: 404, message: "authorization not found" })).toBe("expired");
    expect(consentFailure({ status: 410 })).toBe("expired");
    // Other refusals and failures are not an expired link.
    expect(consentFailure({ status: 403, code: "bad_jwt" })).toBe("error");
    expect(consentFailure({ status: 500 })).toBe("error");
    expect(consentFailure({ message: "Network error" })).toBe("error");
    expect(consentFailure(null)).toBe("error");
  });

  it("matches the approval page path exactly", () => {
    expect(isOAuthConsentPath("/oauth/consent")).toBe(true);
    expect(isOAuthConsentPath("/oauth/consent/x")).toBe(false);
    expect(isOAuthConsentPath("/dashboard")).toBe(false);
  });
});
