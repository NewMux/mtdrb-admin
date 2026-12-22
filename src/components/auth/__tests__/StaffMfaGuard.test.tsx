import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n, { i18nReady } from "../../../i18n";
import { DEMO_MFA_KEY, mockMfa } from "../../../mocks/mfaMock";

const auth = vi.hoisted(() => ({ userMetadata: null as { mfa_required?: boolean } | null, user: { email: "rana@example.com" }, refreshSession: vi.fn(), signOut: vi.fn() }));
vi.mock("../../../contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("../../../supabaseClient", () => ({ supabase: { auth: { refreshSession: vi.fn(), get mfa() { return mockMfa; } } } }));

import StaffMfaGuard from "../StaffMfaGuard";

const open = () => render(<StaffMfaGuard><p>dashboard</p></StaffMfaGuard>);

beforeEach(async () => {
  vi.clearAllMocks();
  window.sessionStorage.removeItem(DEMO_MFA_KEY);
  await i18nReady;
  await i18n.changeLanguage("en");
});

describe("StaffMfaGuard", () => {
  it("stays out of the way when the business does not ask for a code", () => {
    auth.userMetadata = { mfa_required: false };
    open();
    expect(screen.getByText("dashboard")).toBeInTheDocument();
  });

  it("asks for a code first, and reads the account again once it is right", async () => {
    auth.userMetadata = { mfa_required: true };
    open();
    expect(screen.queryByText("dashboard")).toBeNull();
    const code = await screen.findByLabelText("6-digit code");
    fireEvent.change(code, { target: { value: "000000" } });
    fireEvent.click(screen.getByRole("button", { name: i18n.t("staffMfa.turnOn") }));
    expect(await screen.findByRole("alert")).toHaveTextContent(i18n.t("staffMfa.errors.wrongCode"));
    expect(auth.refreshSession).not.toHaveBeenCalled();
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: i18n.t("staffMfa.turnOn") }));
    await waitFor(() => expect(auth.refreshSession).toHaveBeenCalled());
  });

  it("speaks Arabic, and never about the platform console", async () => {
    await i18n.changeLanguage("ar");
    auth.userMetadata = { mfa_required: true };
    open();
    expect(await screen.findByRole("heading", { name: i18n.t("staffMfa.title") })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/Platform console/);
  });
});
