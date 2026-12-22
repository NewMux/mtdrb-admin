import { describe, expect, it } from "vitest";
import { customerAreaRedirect, isCustomerAreaPath, isFailedAuthLink } from "./customerArea";

describe("isCustomerAreaPath", () => {
  it("is /me and what is below it, on a segment boundary", () => {
    for (const p of ["/me", "/me/", "/me/goal", "/me/setup"]) expect(isCustomerAreaPath(p), p).toBe(true);
    for (const p of ["/", "/members", "/metrics", "/dashboard/me", "", null, undefined]) expect(isCustomerAreaPath(p), String(p)).toBe(false);
  });
});

describe("customerAreaRedirect", () => {
  it("keeps a customer, and sends staff and owners to their own screens", () => {
    expect(customerAreaRedirect(null, "not_admin")).toBeNull();
    expect(customerAreaRedirect(null, null)).toBeNull();
    expect(customerAreaRedirect({ role: "trainer" }, "not_admin")).toBe("/dashboard");
    expect(customerAreaRedirect(null, "ok")).toBe("/superadmin");
    expect(customerAreaRedirect(null, "mfa_required")).toBe("/superadmin");
  });
});

describe("isFailedAuthLink", () => {
  it("knows an expired link from a working one and from a plain address", () => {
    expect(isFailedAuthLink("#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid")).toBe(true);
    expect(isFailedAuthLink("#access_token=abc&type=magiclink")).toBe(false);
    expect(isFailedAuthLink("")).toBe(false);
  });
});
