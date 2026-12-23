import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const api = {
  fetchCustomerDetail: vi.fn(),
  grantTracking: vi.fn(),
  revokeTracking: vi.fn(),
  banUser: vi.fn(),
  unbanUser: vi.fn(),
  resetUserMfa: vi.fn(),
  deleteUser: vi.fn(),
  sendSignInEmail: vi.fn(),
  confirmEmail: vi.fn(),
};
vi.mock("../../../api/platformAdmin", () => ({
  fetchCustomerDetail: (...a: unknown[]) => api.fetchCustomerDetail(...a),
  grantTracking: (...a: unknown[]) => api.grantTracking(...a),
  revokeTracking: (...a: unknown[]) => api.revokeTracking(...a),
  banUser: (...a: unknown[]) => api.banUser(...a),
  unbanUser: (...a: unknown[]) => api.unbanUser(...a),
  resetUserMfa: (...a: unknown[]) => api.resetUserMfa(...a),
  deleteUser: (...a: unknown[]) => api.deleteUser(...a),
  sendSignInEmail: (...a: unknown[]) => api.sendSignInEmail(...a),
  confirmEmail: (...a: unknown[]) => api.confirmEmail(...a),
}));
vi.mock("react-hot-toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import CustomerDetail from "../CustomerDetail";

const detail = (over: Record<string, unknown> = {}) => ({
  customer: {
    user_id: "c1",
    email: "sara@mail.dev",
    created_at: "2026-11-01T00:00:00Z",
    last_sign_in_at: "2026-12-17T10:00:00Z",
    banned: false,
    mfa_factors: 0,
  },
  tracking: { state: "none", purchase: null, free_access: null },
  links: [],
  communities: { owner: 0, admin: 1, member: 3 },
  audit: [],
  ...over,
});

const open = () =>
  render(
    <MemoryRouter initialEntries={["/superadmin/customers/c1"]}>
      <Routes>
        <Route path="/superadmin/customers/:userId" element={<CustomerDetail />} />
        <Route path="/superadmin/customers" element={<p>CUSTOMER LIST</p>} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  api.fetchCustomerDetail.mockResolvedValue(detail());
  api.grantTracking.mockResolvedValue(undefined);
  api.revokeTracking.mockResolvedValue(undefined);
  api.banUser.mockResolvedValue(undefined);
});

describe("CustomerDetail", () => {
  it("shows what friends' invites gave, in numbers only", async () => {
    api.fetchCustomerDetail.mockResolvedValue(
      detail({
        tracking: {
          state: "free", purchase: null, free_access: null,
          friends: { until: new Date(Date.now() + 9 * 86_400_000).toISOString(), saved_days: 30, came_from_friend: true, invited: 2, earned: 1 },
        },
      }),
    );
    open();
    expect(await screen.findByText("Free days from friends until")).toBeInTheDocument();
    expect(screen.getByText("30 days")).toBeInTheDocument();
    expect(screen.getByText("Joined from a friend’s link. 2 friends joined from theirs, 1 rewarded")).toBeInTheDocument();
  });

  it("deletes a customer after their email is typed, warning about Apple's billing", async () => {
    api.deleteUser.mockResolvedValue(undefined);
    api.fetchCustomerDetail.mockResolvedValue(
      detail({
        tracking: {
          state: "subscribed", free_access: null,
          purchase: { status: "active", product_id: "mtdrb_tracking_annual", sandbox: false, purchased_at: null, expires_at: "2027-10-01T00:00:00Z" },
        },
      }),
    );
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Delete customer" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(/doesn’t stop Apple billing them/);
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: "They asked us to" } });
    const confirm = screen.getByRole("button", { name: "Delete customer permanently" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/to confirm/i), { target: { value: "sara@mail.dev" } });
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(api.deleteUser).toHaveBeenCalledWith({ userId: "c1", confirmEmail: "sara@mail.dev", reason: "They asked us to" }),
    );
    expect(await screen.findByText("CUSTOMER LIST")).toBeInTheDocument();
  });

  it("shows the account, community counts, and the gyms and coaches they belong to", async () => {
    api.fetchCustomerDetail.mockResolvedValue(
      detail({ links: [{ tenant_id: "t9", name: "Al Noor Fitness", kind: "gym", member_status: "active" }] }),
    );
    open();
    expect(await screen.findByRole("heading", { level: 1, name: "sara@mail.dev" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Al Noor Fitness" })).toHaveAttribute("href", "/superadmin/tenants/t9");
    expect(screen.getByText("Admin of").nextSibling).toHaveTextContent("1");
    expect(screen.getByText(/Counts only/)).toBeInTheDocument();
    expect(api.fetchCustomerDetail).toHaveBeenCalledWith("c1");
  });

  it("gives the tracker free, then refreshes", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Give tracker free" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/reason/i), { target: { value: "App Review demo" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Give free access" }));
    await waitFor(() => expect(api.grantTracking).toHaveBeenCalledWith(expect.objectContaining({ userId: "c1", reason: "App Review demo" })));
    await waitFor(() => expect(api.fetchCustomerDetail).toHaveBeenCalledTimes(2));
  });

  it("offers to change or end free access the customer already has", async () => {
    api.fetchCustomerDetail.mockResolvedValue(
      detail({ tracking: { state: "free", purchase: null, free_access: { until: null, active: true, given_at: "2026-12-01T00:00:00Z" } } }),
    );
    open();
    expect(await screen.findByRole("button", { name: "Change free tracker" })).toBeInTheDocument();
    expect(screen.getByText("No end date")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "End free tracker" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/reason/i), { target: { value: "Review finished" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "End free tracker" }));
    await waitFor(() => expect(api.revokeTracking).toHaveBeenCalledWith("c1", "Review finished"));
  });

  it("never offers free access over an App Store subscription, and says who can cancel it", async () => {
    api.fetchCustomerDetail.mockResolvedValue(
      detail({
        tracking: {
          state: "subscribed",
          purchase: { status: "active", product_id: "mtdrb_tracking_annual", sandbox: false, purchased_at: "2026-09-09T00:00:00Z", expires_at: "2027-09-09T00:00:00Z" },
          free_access: null,
        },
      }),
    );
    open();
    expect(await screen.findByText(/pays for the personal tracker through the App Store/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Give tracker free" })).toBeNull();
    expect(screen.getByText("mtdrb_tracking_annual")).toBeInTheDocument();
    expect(screen.getByText("Yearly subscription")).toBeInTheDocument();
  });

  it.each([
    [null, "First payment"],
    ["2026-12-30T00:00:00Z", "Ends (renewal is off)"],
  ])("shows a free trial as one, and what happens when it ends (renewal off: %s)", async (cancel_at, label) => {
    api.fetchCustomerDetail.mockResolvedValue(
      detail({
        tracking: {
          state: "trial",
          purchase: {
            status: "active", product_id: "mtdrb_tracking_month", sandbox: false, purchased_at: "2026-12-23T00:00:00Z",
            expires_at: "2026-12-30T00:00:00Z", billing_period: "month", is_trial: true, cancel_at,
          },
          free_access: null,
        },
      }),
    );
    open();
    expect(await screen.findByText(/on the personal tracker’s free trial/)).toBeInTheDocument();
    expect(screen.getByText("Monthly free trial")).toBeInTheDocument();
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Give tracker free" })).toBeNull();
  });

  it("bans a customer, with a reason", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Ban" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/reason/i), { target: { value: "Spam reports" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Ban customer" }));
    await waitFor(() => expect(api.banUser).toHaveBeenCalledWith("c1", "Spam reports"));
  });

  it("says when the customer can't be found", async () => {
    api.fetchCustomerDetail.mockRejectedValue(new Error("Customer not found"));
    open();
    expect(await screen.findByRole("alert")).toHaveTextContent("Customer not found");
    expect(screen.getByRole("link", { name: /back to customers/i })).toHaveAttribute("href", "/superadmin/customers");
  });
});
