import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const inviteBusiness = vi.fn();
vi.mock("../../../api/platformAdmin", () => ({ inviteBusiness: (...a: unknown[]) => inviteBusiness(...a) }));
vi.mock("react-hot-toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import InviteBusinessModal from "../InviteBusinessModal";

function open(kind: "gym" | "trainer" = "gym") {
  const onDone = vi.fn();
  const onClose = vi.fn();
  render(<InviteBusinessModal kind={kind} isOpen onClose={onClose} onDone={onDone} />);
  return { onDone, onClose };
}
const send = () => screen.getByRole("button", { name: "Send invitation" });
const fill = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const fillAll = () => {
  fill(/gym name/i, "Iron Temple");
  fill(/admin email/i, "sara@iron.dev");
  fill(/reason/i, "Founding customer");
};

beforeEach(() => {
  vi.clearAllMocks();
  inviteBusiness.mockResolvedValue({ tenantId: "t9", userId: "u9", email: "sara@iron.dev" });
});

describe("InviteBusinessModal: a gym", () => {
  it("stays disabled until name, a valid email and a reason are given", () => {
    open();
    expect(send()).toBeDisabled();
    fill(/gym name/i, "Iron Temple");
    fill(/admin email/i, "not-an-email");
    fill(/reason/i, "Founding customer");
    expect(send()).toBeDisabled();
    fill(/admin email/i, "sara@iron.dev");
    expect(send()).toBeEnabled();
    fill(/reason/i, "ab");
    expect(send()).toBeDisabled();
  });

  it("gives MTDRB Gym free for 30 days by default, with no plan or country to pick, and says what happens after", () => {
    open();
    expect(screen.queryByLabelText(/^plan$/i)).toBeNull();
    expect(screen.queryByLabelText(/where they coach/i)).toBeNull();
    expect(screen.getByLabelText(/MTDRB Gym free for/i)).toHaveValue("30d");
    expect(screen.getByText(/free access ends/i)).toHaveTextContent(/gym’s admin subscribes in MTDRB Go/);
  });

  it("offers time-limited access only (no end date stays on the business's own dialog)", () => {
    open();
    const options = Array.from(screen.getByLabelText(/MTDRB Gym free for/i).querySelectorAll("option")).map((o) => o.textContent);
    expect(options).toEqual(["14 days", "30 days", "90 days", "1 year"]);
  });

  it("sends the invitation with a computed end date, then reports the new gym", async () => {
    const { onDone } = open();
    fillAll();
    fill(/MTDRB Gym free for/i, "90d");
    fireEvent.click(send());
    await waitFor(() => expect(onDone).toHaveBeenCalledWith({ tenantId: "t9", userId: "u9", email: "sara@iron.dev" }));
    const args = inviteBusiness.mock.calls[0][0];
    // always the full plan, stored as "pro" like an App Store gym
    expect(args).toMatchObject({ kind: "gym", name: "Iron Temple", adminEmail: "sara@iron.dev", planTier: "pro", reason: "Founding customer" });
    expect(args).not.toHaveProperty("country");
    const days = (Date.parse(args.until) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThan(90.1);
  });

  it("shows the service's refusal and lets the owner fix it and retry", async () => {
    inviteBusiness.mockRejectedValueOnce(new Error("That email already has an account."));
    const { onDone } = open();
    fillAll();
    fireEvent.click(send());
    expect(await screen.findByRole("alert")).toHaveTextContent("already has an account");
    expect(onDone).not.toHaveBeenCalled();
    fill(/admin email/i, "other@iron.dev");
    fireEvent.click(send());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });
});

describe("InviteBusinessModal: a personal trainer", () => {
  it("speaks of the trainer and MTDRB Go Pro", () => {
    open("trainer");
    expect(screen.getByText("Invite a personal trainer")).toBeInTheDocument();
    expect(screen.getByLabelText(/trainer’s name or business name/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/trainer’s email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/MTDRB Go Pro free for/i)).toHaveValue("30d");
    expect(screen.getByText(/free access ends/i)).toHaveTextContent(/trainer subscribes to MTDRB Go Pro in MTDRB Go/);
  });

  it("offers only the six Gulf countries, and needs one", () => {
    open("trainer");
    const countries = Array.from(screen.getByLabelText(/where they coach/i).querySelectorAll("option")).map((o) => o.getAttribute("value"));
    expect(countries).toEqual(["", "BH", "KW", "OM", "QA", "SA", "AE"]);
    fill(/trainer’s name/i, "Coach Sara");
    fill(/trainer’s email/i, "sara@coach.dev");
    fill(/reason/i, "Launch partner");
    expect(send()).toBeDisabled();
    fill(/where they coach/i, "KW");
    expect(send()).toBeEnabled();
  });

  it("sends a trainer's invitation with the country", async () => {
    const { onDone } = open("trainer");
    fill(/trainer’s name/i, "Coach Sara");
    fill(/trainer’s email/i, "sara@coach.dev");
    fill(/where they coach/i, "AE");
    fill(/reason/i, "Launch partner");
    fireEvent.click(send());
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(inviteBusiness.mock.calls[0][0]).toMatchObject({
      kind: "trainer",
      name: "Coach Sara",
      adminEmail: "sara@coach.dev",
      country: "AE",
      planTier: "pro",
      reason: "Launch partner",
    });
  });
});
