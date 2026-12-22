import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import toast from "react-hot-toast";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n, { i18nReady } from "../../../i18n";

const api = vi.hoisted(() => ({ fetchStaffMfaRequired: vi.fn(), sessionHasMfa: vi.fn(), setStaffMfaRequired: vi.fn() }));
vi.mock("../../../api/staffMfa", () => api);
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../../auth/MfaGate", () => ({
  default: ({ onVerified }: { onVerified: () => void }) => <button onClick={onVerified}>right code</button>,
}));

import StaffMfaSetting from "../StaffMfaSetting";

const theSwitch = () => screen.getByRole("switch", { name: i18n.t("settings.staffMfa.title") });
const loaded = () => waitFor(() => expect(theSwitch()).toBeEnabled());

beforeEach(async () => {
  vi.resetAllMocks();
  api.fetchStaffMfaRequired.mockResolvedValue(false);
  api.setStaffMfaRequired.mockResolvedValue(undefined);
  await i18nReady;
  await i18n.changeLanguage("en");
});

describe("StaffMfaSetting", () => {
  it("turns on only after the admin's own code works, so they cannot lock themselves out", async () => {
    api.sessionHasMfa.mockResolvedValue(false);
    render(<StaffMfaSetting tenantId="t1" />);
    await loaded();
    fireEvent.click(theSwitch());
    const verify = await screen.findByText("right code");
    expect(api.setStaffMfaRequired).not.toHaveBeenCalled();
    fireEvent.click(verify);
    await waitFor(() => expect(api.setStaffMfaRequired).toHaveBeenCalledWith(true));
    await waitFor(() => expect(theSwitch()).toBeChecked());
  });

  it("saves at once for an admin who has already given a code", async () => {
    api.fetchStaffMfaRequired.mockResolvedValue(true);
    api.sessionHasMfa.mockResolvedValue(true);
    render(<StaffMfaSetting tenantId="t1" />);
    await loaded();
    fireEvent.click(theSwitch());
    await waitFor(() => expect(api.setStaffMfaRequired).toHaveBeenCalledWith(false));
    await waitFor(() => expect(theSwitch()).not.toBeChecked());
  });

  it("keeps showing what is saved when saving fails", async () => {
    api.sessionHasMfa.mockResolvedValue(true);
    api.setStaffMfaRequired.mockRejectedValue(new Error("no"));
    render(<StaffMfaSetting tenantId="t1" />);
    await loaded();
    fireEvent.click(theSwitch());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(i18n.t("toasts.staffMfaFailed")));
    expect(theSwitch()).not.toBeChecked();
  });

  it("does not guess when it cannot be read", async () => {
    api.fetchStaffMfaRequired.mockRejectedValueOnce(new Error("offline"));
    render(<StaffMfaSetting tenantId="t1" />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(theSwitch()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: i18n.t("settings.staffMfa.retry") }));
    await loaded();
  });
});
