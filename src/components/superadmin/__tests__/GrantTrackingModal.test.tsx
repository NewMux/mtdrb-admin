import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const grantTracking = vi.fn();
vi.mock("../../../api/platformAdmin", () => ({ grantTracking: (...a: unknown[]) => grantTracking(...a) }));
vi.mock("react-hot-toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import GrantTrackingModal from "../GrantTrackingModal";

function open(isChange = false) {
  const onDone = vi.fn();
  render(
    <GrantTrackingModal isOpen onClose={vi.fn()} onDone={onDone} customer={{ userId: "c1", email: "sara@mail.dev" }} isChange={isChange} />,
  );
  return { onDone };
}
const submit = () => fireEvent.click(screen.getByRole("button", { name: /^(give free access|save)$/i }));

beforeEach(() => {
  vi.clearAllMocks();
  grantTracking.mockResolvedValue(undefined);
});

describe("GrantTrackingModal", () => {
  it("gives 30 days by default, with a reason", async () => {
    const { onDone } = open();
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: "App Review demo" } });
    submit();
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const args = grantTracking.mock.calls[0][0];
    expect(args).toMatchObject({ userId: "c1", reason: "App Review demo" });
    const days = (Date.parse(args.until) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
  });

  it("needs a reason", async () => {
    open();
    submit();
    expect(await screen.findByText(/at least 3 characters/)).toBeInTheDocument();
    expect(grantTracking).not.toHaveBeenCalled();
  });

  it("asks for the customer's email before giving it with no end date", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "No end date" }));
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: "Partner" } });
    submit();
    expect(await screen.findByText(/Type the customer's email/)).toBeInTheDocument();
    expect(grantTracking).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Customer's email"), { target: { value: "SARA@mail.dev" } });
    submit();
    await waitFor(() => expect(grantTracking).toHaveBeenCalledWith({ userId: "c1", until: null, reason: "Partner" }));
  });

  it("shows the database's refusal", async () => {
    grantTracking.mockRejectedValueOnce(new Error("This customer pays for the personal tracker through the App Store."));
    open();
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: "Try it" } });
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("through the App Store");
  });

  it("says Change and Save when the customer already has free access", () => {
    open(true);
    expect(screen.getByText("Change free personal tracker")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });
});
