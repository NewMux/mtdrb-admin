import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const fetchGrowth = vi.fn();
vi.mock("../../../api/platformAdmin", () => ({
  fetchGrowth: (...a: unknown[]) => fetchGrowth(...a),
}));
// Their own requests and their own tests (src/components/superadmin/__tests__/{FeatureUse,Loops}.test.tsx).
vi.mock("../../../components/superadmin/FeatureUse", () => ({ default: () => null }));
vi.mock("../../../components/superadmin/Loops", () => ({ default: () => null }));

// jsdom has no layout, so ResponsiveContainer would draw nothing: give charts a size.
vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("recharts")>();
  return {
    ...actual,
    ResponsiveContainer: ({ children, height }: { children: React.ReactElement; height?: number | string }) =>
      React.cloneElement(children, { width: 640, height: typeof height === "number" ? height : 240 }),
  };
});

import Growth from "../Growth";
import { mockPlatformRpc } from "../../../mocks/platformAdminMock";
import { utcDayAgo, weekStartOf } from "../../../utils/platformMetrics";
import type { BusinessFunnelSteps, PlatformGrowth } from "../../../types/platformAdmin";

const funnel = (signed_up: number, confirmed: number, first_member: number, subscribed: number): BusinessFunnelSteps => ({
  signed_up, confirmed, first_member, subscribed,
});

const NOW = new Date().toISOString();
const THIS_WEEK = weekStartOf(NOW);
const mondayBefore = (weeks: number) =>
  new Date(Date.parse(`${THIS_WEEK}T00:00:00Z`) - weeks * 7 * 86_400_000).toISOString().slice(0, 10);

const growth = (over: Partial<PlatformGrowth> = {}): PlatformGrowth => ({
  generated_at: NOW,
  days: 30,
  signups_daily: [
    { day: utcDayAgo(1), customers: 600, trainers: 40, gyms: 12 },
    { day: utcDayAgo(0), customers: 590, trainers: 32, gyms: 10 },
  ],
  previous_total: 1150,
  by_country: [
    { country: "SA", businesses: 38, subscribed: 12 },
    { country: "AE", businesses: 25, subscribed: 8 },
    { country: "FR", businesses: 2, subscribed: 0 },
    { country: "unknown", businesses: 4, subscribed: 1 },
  ],
  business_funnel: { gym: funnel(22, 20, 15, 9), trainer: funnel(72, 61, 48, 20), median_days_to_subscribe: 4.5 },
  customer_funnel: { signed_up: 1190, confirmed: 1071, active_week1: 702, linked: 388, bought_tracker: 86 },
  active_weekly: [
    { week_start: mondayBefore(2), people: 2610 },
    { week_start: mondayBefore(1), people: 2797 },
    { week_start: THIS_WEEK, people: 1940 },
  ],
  cohorts: [
    { week_start: mondayBefore(2), people: 268, weeks: [100, 64, 52, null, null, null, null, null] },
    { week_start: mondayBefore(1), people: 301, weeks: [47, null, null, null, null, null, null, null] },
    { week_start: THIS_WEEK, people: 0, weeks: [null, null, null, null, null, null, null, null] },
  ],
  activity: {
    workouts: [6812, 6537],
    meals: [14205, 13401],
    checkins: [3118, 3054],
    badges: [512, 470],
    sessions_booked: [1042, 998],
    sessions_held: [911, 880],
    no_shows: [47, 52],
    gym_visits: [4390, 4215],
    community_events: [22, 0],
    event_signups: [318, 275],
  },
  active_people_7d: [2940, 2797],
  ...over,
});

const renderPage = () => render(<Growth />);

/** A tile by its label. */
const tile = (label: string) => screen.getByText(label, { selector: "p" }).parentElement as HTMLElement;
/** A card (a region named by its title). */
const card = (title: string) => screen.getByRole("region", { name: title });
/** A table row by its row heading, inside `scope`. */
const row = (scope: HTMLElement, heading: string) =>
  within(scope).getByRole("rowheader", { name: heading }).closest("tr") as HTMLElement;
const cells = (tr: HTMLElement) => Array.from(tr.querySelectorAll("td")).map((td) => td.textContent);
const loaded = () => screen.findByText("1,284");

beforeEach(() => {
  vi.clearAllMocks();
  fetchGrowth.mockResolvedValue(growth());
});

describe("Growth and usage", () => {
  it("loads the last 30 days and shows the six tiles", async () => {
    renderPage();
    expect(screen.getByRole("heading", { level: 1, name: "Growth and usage" })).toBeInTheDocument();
    expect(
      screen.getByText("Who signs up, how far they get, and how much MTDRB Go is used. All from your own database."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "30 days" })).toHaveAttribute("aria-pressed", "true");
    await loaded();
    expect(fetchGrowth).toHaveBeenCalledWith(30);

    // 1,284 against 1,150 in the 30 days before
    expect(tile("New accounts, 30 days")).toHaveTextContent(
      "1,284+11.7% vs the 30 days before1,190 customers · 72 trainers · 22 gyms",
    );
    expect(tile("New businesses")).toHaveTextContent("9472 trainers · 22 gyms");
    expect(tile("Businesses that subscribed")).toHaveTextContent("31%29 of 94, in a median 4.5 days");
    expect(tile("Customers active in week 1")).toHaveTextContent("59%702 of 1,190 logged something");
    expect(tile("Bought the tracker")).toHaveTextContent("7.2%86 of 1,190 new customers");
    expect(tile("Active people, 7 days")).toHaveTextContent("2,940+5.1% vs the 7 days before");
  });

  it("shows — for the subscribed share when no business signed up", async () => {
    fetchGrowth.mockResolvedValue(
      growth({ business_funnel: { gym: funnel(0, 0, 0, 0), trainer: funnel(0, 0, 0, 0), median_days_to_subscribe: null } }),
    );
    renderPage();
    await loaded();
    expect(tile("Businesses that subscribed")).toHaveTextContent("—No new businesses yet");
    expect(card("Business funnel")).not.toHaveTextContent("Biggest drop");
  });

  it("leaves the median out when no business has subscribed", async () => {
    fetchGrowth.mockResolvedValue(
      growth({ business_funnel: { gym: funnel(3, 2, 1, 0), trainer: funnel(2, 2, 0, 0), median_days_to_subscribe: null } }),
    );
    renderPage();
    await loaded();
    expect(tile("Businesses that subscribed")).toHaveTextContent("0%0 of 5");
    expect(tile("Businesses that subscribed")).not.toHaveTextContent("median");
  });

  it("charts new accounts per day by kind, with each kind's total in the legend", async () => {
    renderPage();
    await loaded();
    const chart = screen.getByRole("img", {
      name: "New accounts per day over the last 30 days: 1,284 in all, 1,190 customers, 72 trainers and 22 gyms.",
    });
    const legend = Array.from(chart.parentElement?.querySelectorAll("ul li") ?? []).map((li) => li.textContent);
    expect(legend).toEqual(["Customers1,190", "Trainers72", "Gyms22"]);
  });

  it("names the countries of businesses that signed up, the rest by code", async () => {
    renderPage();
    await loaded();
    const table = within(card("Businesses by country")).getByRole("table");
    expect(table.closest("div")).toHaveClass("relative", "overflow-x-auto");
    expect(cells(row(table, "Saudi Arabia"))).toEqual(["38", "12"]);
    expect(cells(row(table, "United Arab Emirates"))).toEqual(["25", "8"]);
    expect(cells(row(table, "FR"))).toEqual(["2", "0"]);
    expect(cells(row(table, "Not known yet"))).toEqual(["4", "1"]);
  });

  it("shows the business funnel for gyms, trainers and all, with all as shares of those who signed up", async () => {
    renderPage();
    await loaded();
    const table = within(card("Business funnel")).getByRole("table");
    expect(cells(row(table, "Signed up"))).toEqual(["22", "72", "94"]);
    expect(cells(row(table, "Confirmed their email"))).toEqual(["20", "61", "8186%"]);
    expect(cells(row(table, "Added a first client or member"))).toEqual(["15", "48", "6367%"]);
    expect(cells(row(table, "Subscribed"))).toEqual(["9", "20", "2931%"]);
  });

  it("names the step with the biggest drop in all businesses, with each kind's figures", async () => {
    renderPage();
    await loaded();
    // All: 94 → 81 → 63 → 29; the largest fall is 63 → 29.
    expect(card("Business funnel")).toHaveTextContent(
      "Biggest drop: between adding a first client or member and subscribing (63 → 29; gyms 15 → 9, trainers 48 → 20).",
    );
  });

  it("finds the biggest drop wherever it is, even when a later step is larger than the one before", async () => {
    // All: 20 → 11 → 4 → 8. Steps are counted independently, so subscribing can outnumber adding a member.
    fetchGrowth.mockResolvedValue(
      growth({ business_funnel: { gym: funnel(10, 2, 1, 3), trainer: funnel(10, 9, 3, 5), median_days_to_subscribe: 2 } }),
    );
    renderPage();
    await loaded();
    const funnelCard = card("Business funnel");
    expect(funnelCard).toHaveTextContent(
      "Biggest drop: between signing up and confirming their email (20 → 11; gyms 10 → 2, trainers 10 → 9).",
    );
    expect(cells(row(within(funnelCard).getByRole("table"), "Subscribed"))).toEqual(["3", "5", "840%"]);
  });

  it("says nothing about a drop when no step falls", async () => {
    fetchGrowth.mockResolvedValue(
      growth({ business_funnel: { gym: funnel(2, 2, 2, 2), trainer: funnel(1, 1, 1, 1), median_days_to_subscribe: 1 } }),
    );
    renderPage();
    await loaded();
    expect(card("Business funnel")).not.toHaveTextContent("Biggest drop");
  });

  it("shows the customer funnel as shares of those who signed up", async () => {
    renderPage();
    await loaded();
    const steps = within(card("Customer funnel")).getAllByRole("listitem");
    expect(steps.map((s) => s.textContent)).toEqual([
      "Signed up1,190",
      "Confirmed their email1,07190%",
      "Logged something in week 170259%",
      "Joined a gym or coach38833%",
      "Bought the personal tracker867.2%",
    ]);
    const bars = steps.map((s) => (s.querySelector("[aria-hidden] > div") as HTMLElement).style.width);
    expect(bars[0]).toBe("100%");
    expect(bars[4]).toMatch(/^7\.2/);
  });

  it("charts active people per week, marking the week still running", async () => {
    renderPage();
    await loaded();
    expect(screen.getByRole("img", { name: /^Active people per week, from 2,610 in the week of .* to 1,940 in the week of .* \(so far\)\.$/ }))
      .toBeInTheDocument();
  });

  it("shades the cohort table, with — for a week that isn't over and a sentence explaining the shading", async () => {
    renderPage();
    await loaded();
    const region = card("Do customers keep coming back?");
    const table = within(region).getByRole("table");
    expect(table.closest("div")).toHaveClass("relative", "overflow-x-auto");
    const headers = within(table).getAllByRole("columnheader").map((h) => h.textContent);
    expect(headers).toEqual(["Week of", "People", "Week 0", "Week 1", "Week 2", "Week 3", "Week 4", "Week 5", "Week 6", "Week 7"]);

    const [first, second, third] = within(table).getAllByRole("row").slice(1);
    expect(cells(first)).toEqual(["268", "100%", "64%", "52%", "—", "—", "—", "—", "—"]);
    expect(cells(second)).toEqual(["301", "47%", "—", "—", "—", "—", "—", "—", "—"]);
    expect(cells(third)).toEqual(["0", "—", "—", "—", "—", "—", "—", "—", "—"]);

    const cell = (text: string) => within(first).getByText(text) as HTMLElement;
    expect(cell("100%")).toHaveStyle({ backgroundColor: "#1757ac", color: "#ffffff" });
    expect(cell("64%")).toHaveStyle({ backgroundColor: "#2370cd", color: "#ffffff" });
    expect(cell("52%")).toHaveStyle({ backgroundColor: "#6aabf1", color: "#111827" });
    expect(within(second).getByText("47%")).toHaveStyle({ backgroundColor: "#9dc8f7", color: "#111827" });

    expect(region).toHaveTextContent("Week 0 is the week they signed up");
    expect(region).toHaveTextContent("darkest 100%, dark 60–99%, light 50–59%, lightest under 50%");
    expect(region).toHaveTextContent("“—” means that week isn’t over yet.");
  });

  it("lists what people did in the last 7 days against the 7 before, with the change", async () => {
    renderPage();
    await loaded();
    const table = within(card("What people did")).getByRole("table");
    expect(table.closest("div")).toHaveClass("relative", "overflow-x-auto");
    expect(
      within(table)
        .getAllByRole("rowheader")
        .map((h) => h.textContent),
    ).toEqual([
      "Workouts logged",
      "Meals logged",
      "Daily check-ins",
      "Badges earned",
      "Sessions booked",
      "Sessions held",
      "No-shows",
      "Gym visits recorded",
      "Community events held",
      "Event sign-ups",
    ]);
    expect(cells(row(table, "No-shows"))).toEqual(["47", "52", "−9.6%"]);
    expect(cells(row(table, "Workouts logged"))).toEqual(["6,812", "6,537", "+4.2%"]);
    // Nothing the week before: no change to show.
    expect(cells(row(table, "Community events held"))).toEqual(["22", "0", "—"]);
  });

  it("refetches with 90 days when the range changes", async () => {
    renderPage();
    await loaded();
    fetchGrowth.mockResolvedValue(growth({ days: 90 }));
    fireEvent.click(screen.getByRole("button", { name: "90 days" }));
    await waitFor(() => expect(fetchGrowth).toHaveBeenLastCalledWith(90));
    expect(await screen.findByText("New accounts, 90 days")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "90 days" })).toHaveAttribute("aria-pressed", "true");
    expect(card("Customer funnel")).toHaveTextContent("Customers who signed up in the last 90 days");
  });

  it("shows a failed load with Try again, which loads it again", async () => {
    fetchGrowth.mockRejectedValueOnce(new Error("growth broke"));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load growth and usage: growth broke");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await loaded();
    expect(fetchGrowth).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders the demo backend's sample data", async () => {
    fetchGrowth.mockImplementation((days: number) => {
      const result = mockPlatformRpc("platform_growth", { p_days: days });
      if (!result || result.error) throw new Error(result?.error?.message ?? "no mock");
      return Promise.resolve(result.data);
    });
    renderPage();
    expect(
      await screen.findByRole("img", { name: /^New accounts per day over the last 30 days: 1,284 in all/ }),
    ).toBeInTheDocument();
    expect(card("Business funnel")).toHaveTextContent("Biggest drop:");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
