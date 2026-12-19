import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const fetchMoney = vi.fn();
const saveCost = vi.fn();
const deleteCost = vi.fn();
vi.mock("../../../api/platformAdmin", () => ({
  fetchMoney: (...a: unknown[]) => fetchMoney(...a),
  saveCost: (...a: unknown[]) => saveCost(...a),
  deleteCost: (...a: unknown[]) => deleteCost(...a),
}));
const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("react-hot-toast", () => ({
  toast: { success: (...a: unknown[]) => toastSuccess(...a), error: (...a: unknown[]) => toastError(...a) },
}));

// jsdom has no layout, so ResponsiveContainer would draw nothing: give charts a size.
vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("recharts")>();
  return {
    ...actual,
    ResponsiveContainer: ({ children, height }: { children: React.ReactElement; height?: number | string }) =>
      React.cloneElement(children, { width: 640, height: typeof height === "number" ? height : 240 }),
  };
});

import Money from "../Money";
import { utcDayAgo, weekStartOf } from "../../../utils/platformMetrics";
import type { BillingEventSummary, PlatformMoney } from "../../../types/platformAdmin";

const snapshot = (daysAgo: number, counts: [number, number, number, number, number]) => {
  const [gym_month, gym_year, trainer_month, trainer_year, tracker] = counts;
  return {
    day: utcDayAgo(daysAgo),
    gym_month, gym_year, trainer_month, trainer_year, tracker,
    paying_businesses: gym_month + gym_year + trainer_month + trainer_year,
    paying_customers: tracker,
    active_people_7d: 0,
  };
};

const event = (over: Partial<BillingEventSummary>): BillingEventSummary => ({
  event_id: "e1",
  event_at: new Date(Date.now() - 60 * 60_000).toISOString(),
  type: "RENEWAL",
  environment: "PRODUCTION",
  plan_key: "tracker",
  country_code: "AE",
  price: 19.99,
  proceeds: 16.18,
  cancel_reason: null,
  who_kind: "customer",
  who_name: null,
  tenant_id: null,
  user_id: "u1",
  ...over,
});

// The mockup's figures: MRR $1,813.95, proceeds $1,742.14 of $2,214.60 billed,
// running costs $54.50 a month (99/12 + 25 + 20 + 0 + 15/12).
const money = (over: Partial<PlatformMoney> = {}): PlatformMoney => ({
  generated_at: new Date().toISOString(),
  days: 30,
  plans: { gym_month: 18, gym_year: 0, trainer_month: 64, trainer_year: 41, tracker: 230 },
  paying: { businesses: 123, customers: 230 },
  past_due: { gym_month: 1, gym_year: 0, trainer_month: 0, trainer_year: 0 },
  turning_off: { gym_month: 1, gym_year: 0, trainer_month: 3, trainer_year: 1 },
  // MRR 30 days ago: 15 × 24.99 + 56 × 9.99 + 36 × 99.99 / 12 + 200 × 19.99 / 12 = $1,567.43
  snapshots: [snapshot(30, [15, 0, 56, 36, 200]), snapshot(0, [18, 0, 64, 41, 230])],
  movements: [
    // Lost: 2 × $9.99 + 1 × $19.99 / 12 = $21.65, 1.4% of $1,567.43.
    { week_start: weekStartOf(utcDayAgo(10)), plan_key: "trainer_month", gained: 3, came_back: 1, lost: 2 },
    { week_start: weekStartOf(utcDayAgo(3)), plan_key: "tracker", gained: 0, came_back: 0, lost: 1 },
  ],
  recent: {
    days: 30,
    by_plan: {
      gym_month: { gained: 0, came_back: 0, lost: 0 },
      gym_year: { gained: 0, came_back: 0, lost: 0 },
      trainer_month: { gained: 3, came_back: 1, lost: 2 },
      trainer_year: { gained: 0, came_back: 0, lost: 0 },
      tracker: { gained: 0, came_back: 0, lost: 1 },
    },
  },
  totals: { billed: 2214.6, commission: 332.19, tax: 140.27, proceeds: 1742.14, refunds_count: 0, refunds_amount: 0 },
  by_country: [
    { country_code: "SA", gym_month: 6, gym_year: 0, trainer_month: 22, trainer_year: 14, tracker: 78 },
    { country_code: "AE", gym_month: 5, gym_year: 0, trainer_month: 18, trainer_year: 11, tracker: 64 },
    { country_code: "unknown", gym_month: 0, gym_year: 0, trainer_month: 1, trainer_year: 0, tracker: 0 },
  ],
  coming_up: { renewals: { gym_month: 2, gym_year: 0, trainer_month: 0, trainer_year: 1, tracker: 3 }, free_ending: 1 },
  recent_events: [],
  costs: [
    { id: "c1", name: "Apple Developer Program", amount: 99, period: "year" },
    { id: "c2", name: "Supabase Pro", amount: 25, period: "month" },
    { id: "c3", name: "Vercel Pro", amount: 20, period: "month" },
    { id: "c4", name: "Resend", amount: 0, period: "month" },
    { id: "c5", name: "mtdrb.net domain", amount: 15, period: "year" },
  ],
  ...over,
});

function renderPage() {
  return render(
    <MemoryRouter>
      <Money />
    </MemoryRouter>,
  );
}

/** The stat tile whose label is `label`. */
const tile = (label: string) => screen.getByText(label, { selector: "p" }).parentElement as HTMLElement;
const card = (title: string) => screen.getByRole("region", { name: title });
/** Waits for the page to show its data. */
const loaded = () => screen.findByRole("region", { name: "By plan" });

beforeEach(() => {
  vi.clearAllMocks();
  fetchMoney.mockImplementation(async (days: number) => money({ days: days as PlatformMoney["days"] }));
  saveCost.mockResolvedValue("c9");
  deleteCost.mockResolvedValue(undefined);
});

describe("Money", () => {
  it("shows MRR, ARR, proceeds and revenue per business at list prices", async () => {
    renderPage();
    await loaded();
    expect(within(tile("MRR")).getByText("$1,813.95")).toBeInTheDocument();
    expect(fetchMoney).toHaveBeenCalledWith(30);
    // (1,813.95 − 1,567.43) / 1,567.43 = +15.7%
    expect(within(tile("MRR")).getByText(/\+15\.7%/)).toBeInTheDocument();
    expect(within(tile("ARR")).getByText("$21,767")).toBeInTheDocument();
    expect(within(tile("Proceeds, 30 days")).getByText("$1,742.14")).toBeInTheDocument();
    expect(within(tile("Proceeds, 30 days")).getByText("of $2,214.60 billed")).toBeInTheDocument();
    // Business MRR $1,430.81 across 123 businesses.
    expect(within(tile("Revenue per business")).getByText("$11.63")).toBeInTheDocument();
    expect(within(tile("Revenue per business")).getByText("a month, across 123 businesses")).toBeInTheDocument();
  });

  it("works out profit as proceeds less running costs for the window", async () => {
    renderPage();
    await loaded();
    // 1,742.14 − 54.50 × 30/30
    expect(within(tile("Profit, 30 days")).getByText("$1,687.64")).toBeInTheDocument();
    expect(within(tile("Profit, 30 days")).getByText("after $54.50 of running costs")).toBeInTheDocument();
    const went = card("Where the money went");
    expect(within(went).getByText("−$332.19")).toBeInTheDocument();
    expect(within(went).getByText("−$140.27")).toBeInTheDocument();
    expect(within(went).getByText("−$54.50")).toBeInTheDocument();
    expect(within(went).getByText("$1,687.64")).toBeInTheDocument();

    // 90 days: 54.50 × 90/30 = 163.50 of costs, against the same proceeds.
    fireEvent.click(screen.getByRole("button", { name: "90 days" }));
    await waitFor(() => expect(fetchMoney).toHaveBeenLastCalledWith(90));
    expect(await screen.findByText("Profit, 90 days")).toBeInTheDocument();
    expect(within(tile("Profit, 90 days")).getByText("$1,578.64")).toBeInTheDocument();
    expect(within(tile("Profit, 90 days")).getByText("after $163.50 of running costs")).toBeInTheDocument();
  });

  it("takes refunds off in Where the money went, and shows a loss with a minus sign", async () => {
    fetchMoney.mockResolvedValue(
      money({
        totals: { billed: 24.99, commission: 0.75, tax: 2.27, proceeds: 4.98, refunds_count: 1, refunds_amount: -19.99 },
      }),
    );
    renderPage();
    const went = await screen.findByRole("region", { name: "Where the money went" });
    expect(within(went).getByText("Refunds")).toBeInTheDocument();
    expect(within(went).getByText("1 refund")).toBeInTheDocument();
    expect(within(went).getByText("−$19.99")).toBeInTheDocument();
    // 4.98 − 54.50
    expect(within(tile("Profit, 30 days")).getByText("−$49.52")).toBeInTheDocument();
    expect(within(card("Coming up")).getByText("Refunds, last 30 days")).toBeInTheDocument();
  });

  it("gives money back when a refund from before the window is reversed in it", async () => {
    fetchMoney.mockResolvedValue(
      money({
        totals: { billed: 24.99, commission: 6.75, tax: 2.27, proceeds: 35.96, refunds_count: 0, refunds_amount: 19.99 },
      }),
    );
    renderPage();
    const went = await screen.findByRole("region", { name: "Where the money went" });
    const refunds = within(went).getByText("Refunds").closest("div")?.parentElement as HTMLElement;
    expect(refunds).toHaveTextContent("Refunds reversed+$19.99");
    expect(within(card("Coming up")).getByText("$19.99 back from reversed refunds", { exact: false })).toBeInTheDocument();
  });

  it("shows MRR lost in the window as a share of MRR at its start", async () => {
    renderPage();
    await loaded();
    expect(within(tile("MRR lost, 30 days")).getByText("1.4%")).toBeInTheDocument();
    expect(within(tile("MRR lost, 30 days")).getByText("$21.65 of $1,567.43")).toBeInTheDocument();
  });

  it("says there is no history yet without snapshots", async () => {
    fetchMoney.mockResolvedValue(money({ snapshots: [], movements: [] }));
    renderPage();
    expect(await screen.findByText("No history yet")).toBeInTheDocument();
    expect(within(tile("MRR lost, 30 days")).getByText("—")).toBeInTheDocument();
    expect(within(card("MRR gained and lost")).getByText(/No subscriptions started/)).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /MRR by plan/ })).toBeNull();
  });

  it("charts MRR by plan and MRR gained and lost, each named by its summary", async () => {
    renderPage();
    expect(await screen.findByRole("img", { name: /^MRR by plan, stacked by week, from \$1,567\.43/ })).toBeInTheDocument();
    // Gained: (3 + 1) × 9.99 = 39.96; lost 21.65.
    expect(
      screen.getByRole("img", { name: /\$39\.96 gained from new and returning subscriptions, \$21\.65 lost/ }),
    ).toBeInTheDocument();
  });

  it("values renewals coming up at each plan's price for its billing period", async () => {
    renderPage();
    const coming = await screen.findByRole("region", { name: "Coming up" });
    // 2 × 24.99 + 1 × 99.99 (a year) + 3 × 19.99 (a year) = 209.94
    expect(within(coming).getByText("$209.94", { exact: false })).toBeInTheDocument();
    // Set not to renew: 24.99 + 3 × 9.99 + 99.99 / 12 = 63.29 a month.
    expect(within(coming).getByText("· $63.29 a month", { exact: false })).toBeInTheDocument();
    expect(within(coming).getByText("· $24.99 a month", { exact: false })).toBeInTheDocument();
  });

  it("lists MRR by plan and by country, naming countries", async () => {
    renderPage();
    const byPlan = await screen.findByRole("region", { name: "By plan" });
    const gym = within(byPlan).getByRole("row", { name: /MTDRB Gym · monthly/ });
    expect(within(gym).getByText("$24.99 a month")).toBeInTheDocument();
    expect(within(gym).getByText("$449.82")).toBeInTheDocument();
    expect(within(gym).getByText("+3")).toBeInTheDocument();
    // No yearly gym plan is sold.
    expect(within(byPlan).queryByText("MTDRB Gym · yearly")).toBeNull();
    const total = within(byPlan).getByRole("row", { name: /Total/ });
    expect(within(total).getByText("353")).toBeInTheDocument();
    expect(within(total).getByText("$1,813.95")).toBeInTheDocument();

    const byCountry = card("By country");
    expect(within(byCountry).getByRole("rowheader", { name: "Saudi Arabia" })).toBeInTheDocument();
    expect(within(byCountry).getByRole("rowheader", { name: "United Arab Emirates" })).toBeInTheDocument();
    expect(within(byCountry).getByRole("rowheader", { name: "Not known yet" })).toBeInTheDocument();
  });

  it("lists App Store activity in words, marks test purchases and links businesses", async () => {
    fetchMoney.mockResolvedValue(
      money({
        recent_events: [
          event({
            event_id: "e1",
            type: "INITIAL_PURCHASE",
            plan_key: "trainer_year",
            price: 99.99,
            proceeds: 73.91,
            who_kind: "trainer",
            who_name: "Coach Sara",
            tenant_id: "t7",
            country_code: "SA",
          }),
          event({ event_id: "e2", type: "INITIAL_PURCHASE", environment: "SANDBOX", plan_key: "tracker" }),
          event({ event_id: "e3", type: "CANCELLATION", cancel_reason: "CUSTOMER_SUPPORT", price: -19.99, proceeds: -16.99 }),
          event({ event_id: "e4", type: "BILLING_ISSUE", plan_key: "gym_month", price: null, proceeds: null, who_kind: "gym", who_name: "Iron House Gym" }),
          event({ event_id: "e5", type: "REFUND_REVERSED", price: 19.99, proceeds: 16.99 }),
        ],
      }),
    );
    renderPage();
    const activity = await screen.findByRole("region", { name: "Latest App Store activity" });
    const rows = within(activity).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(5);

    expect(within(rows[0]).getByText("Go Pro yearly · new")).toBeInTheDocument();
    expect(within(rows[0]).getByRole("link", { name: "Coach Sara" })).toHaveAttribute("href", "/superadmin/tenants/t7");
    expect(within(rows[0]).getByText("$73.91")).toBeInTheDocument();
    expect(within(rows[0]).queryByText("Test")).toBeNull();

    expect(within(rows[1]).getByText("Test")).toBeInTheDocument();
    expect(within(rows[1]).getByText("A customer")).toBeInTheDocument();

    expect(within(rows[2]).getByText("Personal tracker · refunded")).toBeInTheDocument();
    expect(within(rows[2]).getByText("−$19.99")).toBeInTheDocument();
    expect(within(rows[2]).getByText("−$16.99")).toBeInTheDocument();

    expect(within(rows[3]).getByText("MTDRB Gym · billing issue")).toBeInTheDocument();
    expect(within(rows[3]).getAllByText("—")).toHaveLength(2);
    expect(within(rows[3]).queryByRole("link")).toBeNull();

    // A reversed refund: money back, so a positive amount.
    expect(within(rows[4]).getByText("Personal tracker · refund reversed")).toBeInTheDocument();
    expect(within(rows[4]).getByText("$19.99")).toBeInTheDocument();
    expect(within(rows[4]).getByText("$16.99")).toBeInTheDocument();
  });

  it("adds a running cost, then refreshes", async () => {
    renderPage();
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "Add a cost" }));
    const dialog = screen.getByRole("dialog", { name: "Add a running cost" });

    // Nothing is saved without a name and an amount.
    fireEvent.click(within(dialog).getByRole("button", { name: "Add cost" }));
    expect(await within(dialog).findByText("Give the cost a name.")).toBeInTheDocument();
    expect(within(dialog).getByText(/Enter the amount in US dollars/)).toBeInTheDocument();
    expect(saveCost).not.toHaveBeenCalled();

    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "  Sentry  " } });
    fireEvent.change(within(dialog).getByLabelText("Amount in US dollars"), { target: { value: "312" } });
    fireEvent.click(within(dialog).getByLabelText("Every year"));
    expect(within(dialog).getByText("Counts as $26.00 a month.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Add cost" }));

    await waitFor(() => expect(saveCost).toHaveBeenCalledWith({ id: undefined, name: "Sentry", amount: 312, period: "year" }));
    await waitFor(() => expect(fetchMoney).toHaveBeenCalledTimes(2));
    expect(toastSuccess).toHaveBeenCalledWith("Cost saved.");
  });

  it("edits a running cost", async () => {
    renderPage();
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "Edit Supabase Pro" }));
    const dialog = screen.getByRole("dialog", { name: "Change a running cost" });
    expect(within(dialog).getByLabelText("Name")).toHaveValue("Supabase Pro");
    expect(within(dialog).getByLabelText("Every month")).toBeChecked();
    fireEvent.change(within(dialog).getByLabelText("Amount in US dollars"), { target: { value: "35" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveCost).toHaveBeenCalledWith({ id: "c2", name: "Supabase Pro", amount: 35, period: "month" }));
    await waitFor(() => expect(fetchMoney).toHaveBeenCalledTimes(2));
  });

  it("asks before deleting a running cost", async () => {
    renderPage();
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "Delete Supabase Pro" }));
    const dialog = screen.getByRole("dialog", { name: "Delete this cost?" });
    expect(within(dialog).getByText(/Supabase Pro, \$25\.00 a month, comes off your running costs/)).toBeInTheDocument();
    expect(deleteCost).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete cost" }));
    await waitFor(() => expect(deleteCost).toHaveBeenCalledWith("c2"));
    await waitFor(() => expect(fetchMoney).toHaveBeenCalledTimes(2));
    expect(toastSuccess).toHaveBeenCalledWith("Cost deleted.");
  });

  it("deletes nothing when the owner cancels, and says so when a delete fails", async () => {
    deleteCost.mockRejectedValue(new Error("Cost not found"));
    renderPage();
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "Delete Resend" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete this cost?" })).getByRole("button", { name: "Cancel" }));
    expect(deleteCost).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete Vercel Pro" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Delete this cost?" })).toHaveTextContent("Vercel Pro"));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Delete this cost?" })).getByRole("button", { name: "Delete cost" }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("That didn't work: Cost not found"));
    expect(fetchMoney).toHaveBeenCalledTimes(1);
  });

  it("shows a failed load with Try again", async () => {
    fetchMoney.mockRejectedValueOnce(new Error("Network down"));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load money: Network down");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await loaded();
    expect(within(tile("MRR")).getByText("$1,813.95")).toBeInTheDocument();
  });
});
