import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const api = { fetchFriendOffer: vi.fn(), saveFriendOffer: vi.fn() };
vi.mock("../../../api/platformAdmin", () => ({
  fetchFriendOffer: (...a: unknown[]) => api.fetchFriendOffer(...a),
  saveFriendOffer: (...a: unknown[]) => api.saveFriendOffer(...a),
}));
vi.mock("react-hot-toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import FriendOfferPanel from "../FriendOfferPanel";

const offer = {
  friend_days: 14, reward_days: 30, needed_days: 3, yearly_rewards: 12, updated_at: "2026-12-20T10:00:00Z", on: true,
  codes: 200, joined: 1063, joined_30: 41, active: 38, bought: 17, running: 22, saved_days: 480,
};
beforeEach(() => {
  vi.clearAllMocks();
  api.fetchFriendOffer.mockResolvedValue(offer);
  api.saveFriendOffer.mockResolvedValue(undefined);
});

describe("FriendOfferPanel", () => {
  it("shows how many people it brought", async () => {
    render(<FriendOfferPanel />);
    expect(await screen.findByText("1,063")).toBeInTheDocument();
    expect(screen.getByText("On")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save the offer" })).toBeDisabled();
  });

  it("changes the numbers with a reason, and says what changes first", async () => {
    render(<FriendOfferPanel />);
    fireEvent.change(await screen.findByLabelText("Free days for the friend"), { target: { value: "7" } });
    fireEvent.change(screen.getByLabelText("Days back for the sender"), { target: { value: "99" } });
    expect(screen.getByText("A number from 0 to 60.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save the offer" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Days back for the sender"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the offer" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Free days for the friend: 14 → 7")).toBeInTheDocument();
    expect(within(dialog).getByText("Days back for the sender: 30 → 0")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/reason/i), { target: { value: "Ramadan offer" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.saveFriendOffer).toHaveBeenCalledWith({ friend_days: 7, reward_days: 0, needed_days: 3, yearly_rewards: 12 }, "Ramadan offer"));
    expect(api.fetchFriendOffer).toHaveBeenCalledTimes(2);
  });
});
