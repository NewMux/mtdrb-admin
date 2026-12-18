import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const fetchOverview = vi.fn();
const grantAccess = vi.fn();
const fetchGymsByCountry = vi.fn();
vi.mock("../../../api/platformAdmin", () => ({
  fetchOverview: (...a: unknown[]) => fetchOverview(...a),
  grantAccess: (...a: unknown[]) => grantAccess(...a),
  fetchGymsByCountry: (...a: unknown[]) => fetchGymsByCountry(...a),
}));
vi.mock("react-hot-toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import Overview from "../Overview";

const overview = (awaiting: unknown[]) => ({
  generated_at: "2026-10-19T00:00:00Z",
  totals: { tenants: 4, new_7d: 2, new_30d: 3 },
  by_state: { awaiting_activation: awaiting.length, paid: 1, complimentary: 1, trialing: 0, inactive: 1 },
  no_expiry_comps: 1,
  awaiting_activation: awaiting,
  ending_soon: [],
  recent_changes: [],
});
const queued = { id: "t1", name: "Iron Temple", created_at: new Date().toISOString(), admin_email: "sara@x.dev", admin_last_sign_in: null, members: 3 };

/** What platform_overview returns since 20261223090000. */
const now = (awaiting: unknown[]) => ({
  ...overview(awaiting),
  totals: { tenants: 5, gyms: 3, trainers: 2, new_7d: 2, new_30d: 3 },
  by_state: { awaiting_activation: awaiting.length, paid: 4, complimentary: 1, trialing: 0, past_due: 0, inactive: 0 },
  app_store: { gym_month: 2, gym_year: 0, trainer_month: 1, trainer_year: 1, payment_issue: 0, turning_off: 1, test: 2 },
  paddle_live: 1,
  customers: { accounts: 40, new_7d: 4, new_30d: 12, linked: 9 },
  tracking: { active: 12, test: 1, lapsed: 2 },
  communities: { total: 3, open_reports: 1, oldest_open_report_at: new Date(Date.now() - 2 * 86_400_000).toISOString() },
});

const renderPage = () => render(<MemoryRouter><Overview /></MemoryRouter>);

beforeEach(() => {
  vi.clearAllMocks();
  grantAccess.mockResolvedValue(undefined);
  fetchGymsByCountry.mockResolvedValue({
    generated_at: "2026-10-19T00:00:00Z",
    total: 3,
    countries: 2,
    rows: [
      { country: "BH", gyms: 2, paid: 1, trialing: 0, members: 5 },
      { country: "DE", gyms: 1, paid: 0, trialing: 1, members: 0 },
    ],
  });
});

describe("Overview", () => {
  it("lists businesses not subscribed yet, with free access as the exception", async () => {
    fetchOverview.mockResolvedValue(overview([queued]));
    renderPage();
    expect(await screen.findByText("Iron Temple")).toBeInTheDocument();
    expect(screen.getByText("sara@x.dev")).toBeInTheDocument();
    expect(screen.getByText(/never signed in/i)).toBeInTheDocument();
    expect(screen.getByText(/subscribe themselves in MTDRB Go/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Activate" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Give free access" }));
    expect(await screen.findByRole("dialog", { name: /give free access/i })).toBeInTheDocument();
  });

  it("says clients, not members, for a trainer not subscribed yet", async () => {
    fetchOverview.mockResolvedValue(overview([{ ...queued, name: "Coach Yousef", kind: "trainer", members: 2 }]));
    renderPage();
    expect(await screen.findByText("Coach Yousef")).toBeInTheDocument();
    expect(screen.getByText("Personal trainer")).toBeInTheDocument();
    expect(screen.getByText(/2 clients/)).toBeInTheDocument();
  });

  it("deep-links the stat tiles into filtered lists", async () => {
    fetchOverview.mockResolvedValue(overview([queued]));
    renderPage();
    await screen.findByText("Iron Temple");
    const tile = screen.getByText("Not subscribed", { selector: "p" }).closest("a");
    expect(tile).toHaveAttribute("href", "/superadmin/tenants?filter=awaiting_activation");
    expect(screen.getByText("Paying", { selector: "p" }).closest("a")).toHaveAttribute(
      "href",
      "/superadmin/tenants?filter=paid",
    );
    expect(screen.getByText("1 with no end date")).toBeInTheDocument();
  });

  it("celebrates an empty queue", async () => {
    fetchOverview.mockResolvedValue(overview([]));
    renderPage();
    expect(await screen.findByText("All caught up")).toBeInTheDocument();
  });

  it("shows an error with retry when the first load fails", async () => {
    fetchOverview.mockRejectedValueOnce(new Error("nope")).mockResolvedValueOnce(overview([]));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("nope");
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    await waitFor(() => expect(screen.getByText("All caught up")).toBeInTheDocument());
  });

  it("shows gyms by country, and a failure there does not hide the rest", async () => {
    fetchOverview.mockResolvedValue(overview([]));
    renderPage();
    expect(await screen.findByText("Bahrain")).toBeInTheDocument();
    expect(screen.getByText("Germany")).toBeInTheDocument();
    expect(screen.getByText(/2 countries · 3 businesses/)).toBeInTheDocument();
  });

  it("labels gyms without a country as not set yet", async () => {
    fetchOverview.mockResolvedValue(overview([]));
    fetchGymsByCountry.mockResolvedValue({
      generated_at: "x", total: 1, countries: 0,
      rows: [{ country: null, gyms: 1, paid: 0, trialing: 0, members: 0 }],
    });
    renderPage();
    expect(await screen.findByText("Not set yet")).toBeInTheDocument();
  });

  it("keeps the overview when the country report fails", async () => {
    fetchOverview.mockResolvedValue(overview([]));
    fetchGymsByCountry.mockRejectedValue(new Error("boom"));
    renderPage();
    expect(await screen.findByText("Businesses by country")).toBeInTheDocument();
    expect(await screen.findByText(/boom|could not load businesses by country/i)).toBeInTheDocument();
    expect(screen.getByText("Overview")).toBeInTheDocument();
  });

  it("shows App Store subscriptions by plan, test purchases apart, and a revenue estimate", async () => {
    fetchOverview.mockResolvedValue(now([]));
    renderPage();
    expect(await screen.findByText("App Store")).toBeInTheDocument();
    expect(screen.getByText("MTDRB Gym · monthly")).toBeInTheDocument();
    expect(screen.getByText("MTDRB Go Pro · yearly")).toBeInTheDocument();
    expect(screen.getByText("Personal tracker · yearly")).toBeInTheDocument();
    // 2 × 24.99 + 1 × 9.99 + 99.99 / 12 + 12 × 19.99 / 12 = 88.29
    expect(screen.getByText("$88.29")).toBeInTheDocument();
    expect(screen.getByText(/3 test purchases/)).toBeInTheDocument();
    expect(screen.getByText(/1 subscription set not to renew/)).toBeInTheDocument();
    expect(screen.getByText(/1 gym still billed by Paddle/)).toBeInTheDocument();
    expect(screen.getByText("incl. 2 test purchases")).toBeInTheDocument();
  });

  it("counts gyms and trainers, MTDRB Go customers and communities", async () => {
    fetchOverview.mockResolvedValue(now([]));
    renderPage();
    expect(await screen.findByText(/3 gyms · 2 trainers/)).toBeInTheDocument();
    expect(screen.getByText("MTDRB Go customers")).toBeInTheDocument();
    expect(screen.getByText("Linked to a gym or coach")).toBeInTheDocument();
    expect(screen.getByText("Communities", { selector: "h2" })).toBeInTheDocument();
    expect(screen.getByText("Open reports")).toBeInTheDocument();
    expect(screen.getByText(/no names or content/i)).toBeInTheDocument();
  });

  it("lists access that will end: free access running out and renewals turned off", async () => {
    fetchOverview.mockResolvedValue({
      ...now([]),
      ending_soon: [{
        id: "t9", name: "Coach Hamad", kind: "trainer", plan_tier: "pro", payment_provider: "apple",
        access_state: "paid", app_plan: "trainer_pro", billing_period: "year", is_test: false,
        current_period_end: new Date(Date.now() + 9 * 86_400_000).toISOString(),
        ends_at: new Date(Date.now() + 9 * 86_400_000).toISOString(),
      }],
    });
    renderPage();
    expect(await screen.findByText("Coach Hamad")).toBeInTheDocument();
    expect(screen.getByText(/MTDRB Go Pro · yearly · ends /)).toBeInTheDocument();
  });

  it("leaves out the new sections against a database from before them", async () => {
    fetchOverview.mockResolvedValue(overview([]));
    renderPage();
    expect(await screen.findByText("All caught up")).toBeInTheDocument();
    expect(screen.queryByText("App Store")).toBeNull();
    expect(screen.queryByText("MTDRB Go customers")).toBeNull();
  });
});
