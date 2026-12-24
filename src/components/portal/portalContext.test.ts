import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { PortalError } from "../../api/portal";
import { usePortalError } from "./portalContext";

const say = (error: unknown) => renderHook(() => usePortalError()).result.current(error);

describe("usePortalError", () => {
  beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));
  afterEach(async () => {
    vi.restoreAllMocks();
    await i18n.changeLanguage("en");
  });

  it("has words for a refusal, and for a lost connection", () => {
    expect(say(new PortalError("Whatever", "55000", "waitlist_full"))).toBe(i18n.t("portal.errors.waitlistFull"));
    expect(say(new PortalError("TypeError: Failed to fetch"))).toBe("There is no connection to the server. Check your internet and try again.");
  });

  it("shows a refusal it has no words for to an English reader only", async () => {
    const refusal = new PortalError("A challenge is 1 to 31 days", "22023");
    expect(say(refusal)).toBe("A challenge is 1 to 31 days");
    await i18n.changeLanguage("ar");
    expect(say(refusal)).toBe(i18n.t("portal.errors.generic"));
  });

  it("never shows what the server says to itself", () => {
    for (const error of [
      new PortalError("canceling statement due to statement timeout", "57014"),
      new PortalError("permission denied for table fitness_food", "42P01"),
      new PortalError("Unexpected response from the server."),
      new TypeError("Cannot read properties of undefined (reading 'name')"),
    ]) expect(say(error)).not.toMatch(/statement|table|server\.|undefined/);
  });
});
