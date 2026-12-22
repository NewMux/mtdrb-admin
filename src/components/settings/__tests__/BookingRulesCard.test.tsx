import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import toast from "react-hot-toast";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n, { i18nReady } from "../../../i18n";

const api = vi.hoisted(() => ({ fetchBookingRules: vi.fn(), saveBookingRules: vi.fn() }));
vi.mock("../../../supabaseClient", () => ({ supabase: {} }));
vi.mock("../../../api/bookingRules", () => api);
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { parseBookingRules } from "../../../utils/bookingRules";
import BookingRulesCard from "../BookingRulesCard";

const save = () => screen.getByRole("button", { name: "Save booking rules" });

beforeEach(async () => {
  vi.resetAllMocks();
  api.fetchBookingRules.mockResolvedValue(parseBookingRules({ open_days: 7 }));
  api.saveBookingRules.mockImplementation(async (rules: unknown) => rules);
  await i18nReady;
  await i18n.changeLanguage("en");
});

describe("BookingRulesCard", () => {
  it("shows what is saved and saves a change as a whole", async () => {
    render(<BookingRulesCard tenantId="t1" />);
    await waitFor(() => expect(screen.getByLabelText("Booking opens, days before")).toHaveValue(7));
    expect(save()).toBeDisabled();
    // What follows from a limit is only asked once there is one.
    expect(screen.queryByLabelText("Pause lasts, days")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Pause booking after"), { target: { value: "3" } });
    expect(screen.getByLabelText("Pause lasts, days")).toHaveValue(7);
    fireEvent.click(save());
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Booking rules saved."));
    expect(api.saveBookingRules).toHaveBeenCalledWith({ ...parseBookingRules({ open_days: 7 }), strikeLimit: 3 });
    expect(save()).toBeDisabled();
  });

  it("does not save a number the rule cannot be", async () => {
    render(<BookingRulesCard tenantId="t1" />);
    const closes = screen.getByLabelText("Booking closes, hours before");
    await waitFor(() => expect(closes).toBeEnabled());
    fireEvent.change(closes, { target: { value: "500" } });
    expect(closes).toHaveAccessibleDescription("A whole number from 0 to 168.");
    expect(save()).toBeDisabled();
  });

  it("offers no empty form when the rules could not be read", async () => {
    api.fetchBookingRules.mockRejectedValue(new Error("offline"));
    render(<BookingRulesCard tenantId="t1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByLabelText("Booking opens, days before")).not.toBeInTheDocument();
  });
});
