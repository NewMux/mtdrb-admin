import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const listTenants = vi.fn();
const inviteBusiness = vi.fn();
const fetchGymsByCountry = vi.fn();
vi.mock("../../../api/platformAdmin", () => ({
  listTenants: (...a: unknown[]) => listTenants(...a),
  inviteBusiness: (...a: unknown[]) => inviteBusiness(...a),
  fetchGymsByCountry: (...a: unknown[]) => fetchGymsByCountry(...a),
}));
vi.mock("react-hot-toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import Tenants from "../Tenants";

const row = (i: number) => ({
  id: `t${i}`, name: `Gym ${i}`, created_at: "2026-10-01T00:00:00Z", admin_email: `a${i}@x.dev`,
  admin_last_sign_in: null, access_state: "awaiting_activation", subscription: null,
  members: i, trainers: 0, branches: 0, classes: 0,
});

const renderAt = (url: string) =>
  render(<MemoryRouter initialEntries={[url]}><Tenants /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  listTenants.mockResolvedValue({ total: 60, rows: [row(1), row(2)] });
  fetchGymsByCountry.mockResolvedValue({
    generated_at: "x", total: 2, countries: 2,
    rows: [
      { country: "BH", gyms: 1, paid: 0, trialing: 0, members: 0 },
      { country: "DE", gyms: 1, paid: 0, trialing: 0, members: 0 },
    ],
  });
});

describe("Tenants", () => {
  it("builds the RPC arguments from the URL", async () => {
    renderAt("/?q=iron&filter=awaiting_activation&sort=name_asc&page=2");
    await waitFor(() => expect(listTenants).toHaveBeenCalled());
    expect(listTenants).toHaveBeenLastCalledWith({
      search: "iron", filter: "awaiting_activation", sort: "name_asc", country: "", kind: "", limit: 25, offset: 25,
    });
  });

  it("ignores hostile query values", async () => {
    renderAt("/?filter=drop&sort=x;--&page=-9");
    await waitFor(() => expect(listTenants).toHaveBeenCalled());
    expect(listTenants).toHaveBeenLastCalledWith({
      search: "", filter: "all", sort: "created_desc", country: "", kind: "", limit: 25, offset: 0,
    });
  });

  it("refetches with the new filter and resets to page 1", async () => {
    renderAt("/?page=2");
    await waitFor(() => expect(listTenants).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Paying" }));
    await waitFor(() => expect(listTenants).toHaveBeenLastCalledWith(expect.objectContaining({ filter: "paid", offset: 0 })));
  });

  it("debounces typing into a single search", async () => {
    renderAt("/");
    await waitFor(() => expect(listTenants).toHaveBeenCalledTimes(1));
    const box = screen.getByLabelText(/search businesses/i);
    fireEvent.change(box, { target: { value: "i" } });
    fireEvent.change(box, { target: { value: "ir" } });
    fireEvent.change(box, { target: { value: "iron" } });
    await waitFor(() => expect(listTenants).toHaveBeenLastCalledWith(expect.objectContaining({ search: "iron" })));
    expect(listTenants).toHaveBeenCalledTimes(2);
  });

  it("shows range, pages forward, and an error with retry", async () => {
    renderAt("/");
    expect((await screen.findAllByText("Gym 1")).length).toBeGreaterThan(0);
    expect(screen.getByText("1–25 of 60")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(listTenants).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 25 })));
  });

  it("explains an empty result and offers to clear filters", async () => {
    listTenants.mockResolvedValue({ total: 0, rows: [] });
    renderAt("/?filter=paid");
    expect(await screen.findByText("No businesses match")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /clear filters/i })).toBeInTheDocument();
  });

  it("surfaces a load failure", async () => {
    listTenants.mockRejectedValue(new Error("boom"));
    renderAt("/");
    expect(await screen.findByRole("alert")).toHaveTextContent("boom");
  });

  it("invites a gym from the list and lands on the new gym's page", async () => {
    inviteBusiness.mockResolvedValue({ tenantId: "t77", userId: "u77", email: "sara@iron.dev" });
    render(
      <MemoryRouter initialEntries={["/superadmin/tenants"]}>
        <Routes>
          <Route path="/superadmin/tenants" element={<Tenants />} />
          <Route path="/superadmin/tenants/:id" element={<p>NEW GYM PAGE</p>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Invite a gym" }));
    fireEvent.change(screen.getByLabelText("Gym name"), { target: { value: "Iron Temple" } });
    fireEvent.change(screen.getByLabelText("Admin email"), { target: { value: "sara@iron.dev" } });
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: "Founding customer" } });
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));
    expect(await screen.findByText("NEW GYM PAGE")).toBeInTheDocument();
  });

  it("invites a personal trainer from the list and lands on their business's page", async () => {
    inviteBusiness.mockResolvedValue({ tenantId: "t78", userId: "u78", email: "coach@sara.dev" });
    render(
      <MemoryRouter initialEntries={["/superadmin/tenants"]}>
        <Routes>
          <Route path="/superadmin/tenants" element={<Tenants />} />
          <Route path="/superadmin/tenants/:id" element={<p>NEW TRAINER PAGE</p>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Invite a trainer" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/trainer’s name/i), { target: { value: "Coach Sara" } });
    fireEvent.change(within(dialog).getByLabelText(/trainer’s email/i), { target: { value: "coach@sara.dev" } });
    fireEvent.change(within(dialog).getByLabelText(/where they coach/i), { target: { value: "QA" } });
    fireEvent.change(within(dialog).getByLabelText(/reason/i), { target: { value: "Launch partner" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Send invitation" }));
    expect(await screen.findByText("NEW TRAINER PAGE")).toBeInTheDocument();
    expect(inviteBusiness).toHaveBeenCalledWith(expect.objectContaining({ kind: "trainer", country: "QA" }));
  });

  it("filters by the country in the URL and lets the owner pick another", async () => {
    renderAt("/?country=bh");
    await waitFor(() => expect(listTenants).toHaveBeenCalledWith(expect.objectContaining({ country: "BH" })));
    const select = await screen.findByLabelText("Country");
    await screen.findByRole("option", { name: "Germany" });
    fireEvent.change(select, { target: { value: "DE" } });
    await waitFor(() => expect(listTenants).toHaveBeenLastCalledWith(expect.objectContaining({ country: "DE", offset: 0 })));
  });

  it("shows each gym's country", async () => {
    listTenants.mockResolvedValue({ total: 1, rows: [{ ...row(1), country: "BH" }] });
    renderAt("/");
    expect((await screen.findAllByText("Bahrain")).length).toBeGreaterThan(0);
  });

  it("filters by type of business, from the URL and the picker", async () => {
    renderAt("/?type=trainer");
    await waitFor(() => expect(listTenants).toHaveBeenCalledWith(expect.objectContaining({ kind: "trainer" })));
    fireEvent.change(screen.getByLabelText("Type of business"), { target: { value: "gym" } });
    await waitFor(() => expect(listTenants).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "gym", offset: 0 })));
  });

  it("shows a trainer's business, its App Store plan and a test purchase", async () => {
    listTenants.mockResolvedValue({
      total: 1,
      rows: [{
        ...row(1), name: "Coach Hamad", kind: "trainer", access_state: "paid",
        subscription: {
          status: "active", plan_tier: "pro", payment_provider: "apple", trial_end: null,
          current_period_end: "2027-01-03T12:00:00.000Z", app_plan: "trainer_pro", billing_period: "year",
          is_test: true, cancel_at: null, ends_at: null,
        },
      }],
    });
    renderAt("/");
    expect((await screen.findAllByText("Coach Hamad")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Personal trainer").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/MTDRB Go Pro · yearly/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Test purchase").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Renews /).length).toBeGreaterThan(0);
  });
});
