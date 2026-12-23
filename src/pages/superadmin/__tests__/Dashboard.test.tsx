import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const fetchMoney = vi.fn();
const fetchGrowth = vi.fn();
const fetchToday = vi.fn();
vi.mock("../../../api/platformAdmin", () => ({
  fetchMoney: (...a: unknown[]) => fetchMoney(...a),
  fetchGrowth: (...a: unknown[]) => fetchGrowth(...a),
  fetchToday: (...a: unknown[]) => fetchToday(...a),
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

import Dashboard from "../Dashboard";
import { mockPlatformRpc } from "../../../mocks/platformAdminMock";
import { utcDayAgo, weekStartOf } from "../../../utils/platformMetrics";
import type { PlatformGrowth, PlatformMoney, PlatformToday, TodayItem } from "../../../types/platformAdmin";

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const snapshot = (daysAgo: number, counts: [number, number, number, number, number, number]) => {
  const [gym_month, gym_year, trainer_month, trainer_year, tracker_month, tracker] = counts;
  return {
    day: utcDayAgo(daysAgo),
    gym_month, gym_year, trainer_month, trainer_year, tracker_month, tracker,
    paying_businesses: gym_month + gym_year + trainer_month + trainer_year,
    paying_customers: tracker_month + tracker,
    active_people_7d: 0,
  };
};

const money = (over: Partial<PlatformMoney> = {}): PlatformMoney => ({
  generated_at: new Date().toISOString(),
  days: 30,
  plans: { gym_month: 15, gym_year: 3, trainer_month: 64, trainer_year: 41, tracker_month: 150, tracker: 80 },
  paying: { businesses: 123, customers: 230 },
  past_due: { gym_month: 1, gym_year: 0, trainer_month: 0, trainer_year: 0 },
  turning_off: { gym_month: 1, gym_year: 0, trainer_month: 3, trainer_year: 1 },
  trials: { gym_month: 2, gym_year: 1, trainer_month: 9, trainer_year: 4, tracker_month: 38, tracker: 17 },
  trials_turning_off: 12,
  // MRR 30 days ago: 13 × 24.99 + 2 × 249.99 / 12 + 56 × 12.99 + 36 × 129.99 / 12 + 130 × 4.99 + 70 × 49.99 / 12 = $2,424.25
  snapshots: [snapshot(35, [13, 2, 56, 36, 130, 70]), snapshot(30, [13, 2, 56, 36, 130, 70]), snapshot(0, [15, 3, 64, 41, 150, 80])],
  // By week, for the charts. "MRR this month" doesn't read these: the week
  // holding the window's first day (here the yearly trainer, 29 days ago) also
  // holds days before it.
  movements: [
    { week_start: weekStartOf(utcDayAgo(45)), plan_key: "gym_month", gained: 5, came_back: 0, lost: 0 },
    { week_start: weekStartOf(utcDayAgo(29)), plan_key: "trainer_year", gained: 1, came_back: 0, lost: 0 },
    { week_start: weekStartOf(utcDayAgo(3)), plan_key: "trainer_month", gained: 2, came_back: 0, lost: 0 },
    { week_start: weekStartOf(utcDayAgo(3)), plan_key: "gym_month", gained: 0, came_back: 1, lost: 0 },
    { week_start: weekStartOf(utcDayAgo(3)), plan_key: "tracker_month", gained: 0, came_back: 0, lost: 1 },
  ],
  // The last 30 days by event time: "MRR this month".
  recent: {
    days: 30,
    by_plan: {
      gym_month: { gained: 0, came_back: 1, lost: 0 },
      gym_year: { gained: 0, came_back: 0, lost: 0 },
      trainer_month: { gained: 2, came_back: 0, lost: 0 },
      trainer_year: { gained: 1, came_back: 0, lost: 0 },
      tracker_month: { gained: 0, came_back: 0, lost: 1 },
      tracker: { gained: 0, came_back: 0, lost: 0 },
    },
  },
  totals: { billed: 2214.6, commission: 332.19, tax: 140.27, proceeds: 1742.14, refunds_count: 1, refunds_amount: -9.99 },
  by_country: [],
  coming_up: { renewals: { gym_month: 0, gym_year: 0, trainer_month: 0, trainer_year: 0, tracker_month: 0, tracker: 0 }, free_ending: 0 },
  recent_events: [],
  costs: [],
  ...over,
});

const funnel = (signed_up: number, confirmed: number, first_member: number, subscribed: number) => ({
  signed_up, confirmed, first_member, subscribed,
});

const growth = (over: Partial<PlatformGrowth> = {}): PlatformGrowth => ({
  generated_at: new Date().toISOString(),
  days: 30,
  signups_daily: [
    { day: utcDayAgo(2), customers: 600, trainers: 40, gyms: 12 },
    { day: utcDayAgo(1), customers: 590, trainers: 32, gyms: 10 },
  ],
  previous_total: 1200,
  by_country: [],
  business_funnel: { gym: funnel(22, 20, 15, 9), trainer: funnel(72, 61, 48, 20), median_days_to_subscribe: 4.5 },
  customer_funnel: { signed_up: 1190, confirmed: 1071, active_week1: 702, linked: 388, bought_tracker: 86 },
  active_weekly: [],
  cohorts: [],
  activity: {
    workouts: [0, 0], meals: [0, 0], checkins: [0, 0], badges: [0, 0], sessions_booked: [0, 0],
    sessions_held: [0, 0], no_shows: [0, 0], gym_visits: [0, 0], community_events: [0, 0], event_signups: [0, 0],
  },
  active_people_7d: [2940, 2797],
  ...over,
});

const item = (key: string, urgency: TodayItem["urgency"], title: string): TodayItem => ({
  key, urgency, kind: key.split(":")[0] as TodayItem["kind"], title, detail: null, since: null, tenant_id: null, user_id: null, email: null,
});

const today = (items: TodayItem[] = []): PlatformToday => ({
  generated_at: new Date().toISOString(),
  headline: { new_accounts_24h: 40, paying: 123, open_items: items.length },
  items,
  hidden: [],
  job: { last_check_at: minutesAgo(6), last_morning_at: null },
  health: {
    site: { ok: true, consecutive_failures: 0, checked_at: minutesAgo(6), detail: null },
    site_days: [],
    setup: { ok: true, missing: [], checked_at: minutesAgo(6) },
    functions: [
      { name: "attendance-ingest", errors_24h: 3, errors_7d: 5, last_error_at: minutesAgo(9), last_message: "Bad signature" },
      { name: "invite-staff", errors_24h: 0, errors_7d: 0, last_error_at: null, last_message: null },
    ],
    signup_emails: { signed_up_24h: 40, confirmed_within_hour: 35 },
    billing: { events_24h: 9, last_event_at: minutesAgo(24), sync_errors_7d: 0 },
    alerts_sent: [],
    recent_changes: [],
  },
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <Dashboard />
    </MemoryRouter>,
  );

/** A tile (a link) by the label it starts with. */
const tile = (label: string) => screen.getByText(label, { selector: "p" }).closest("a") as HTMLElement;
/** Waits for the MRR tile to show the sample's $2,794.61 (the chart's last point shows it too). */
const mrrShown = () => waitFor(() => expect(tile("MRR")).toHaveTextContent("$2,794.61"));

beforeEach(() => {
  vi.clearAllMocks();
  fetchMoney.mockResolvedValue(money());
  fetchGrowth.mockResolvedValue(growth());
  fetchToday.mockResolvedValue(today());
});

describe("Dashboard", () => {
  it("shows MRR, ARR, proceeds and paying from the money figures, with the change from 30 days ago", async () => {
    renderPage();
    await mrrShown();
    expect(fetchMoney).toHaveBeenCalledWith(30);
    expect(fetchGrowth).toHaveBeenCalledWith(30);
    expect(fetchToday).toHaveBeenCalledTimes(1);

    expect(tile("MRR")).toHaveAttribute("href", "/superadmin/money");
    expect(tile("MRR")).toHaveTextContent("+15.3% vs 30 days ago");
    expect(tile("ARR")).toHaveTextContent("$33,535MRR × 12");
    expect(tile("Proceeds, last 30 days")).toHaveTextContent(
      "$1,742.14of $2,214.60 billed, after Apple’s commission and tax",
    );
    // 353 paying against 307 on the snapshot 30 days ago
    expect(tile("Paying")).toHaveTextContent("353+15.0% vs 30 days ago123 businesses · 230 trackers");
  });

  it("shows MRR this month from the last 30 days by event time, and what is at risk, valued at list prices", async () => {
    renderPage();
    const card = (await screen.findByRole("heading", { name: "MRR this month" })).closest("section") as HTMLElement;
    await within(card).findByText("New subscriptions");
    const line = (label: string) => within(card).getByText(label).closest("div")?.parentElement as HTMLElement;
    // recent: 2 × $12.99 + $129.99 / 12 (the yearly trainer 29 days ago, whatever day its week began)
    expect(line("New subscriptions")).toHaveTextContent("+$36.81");
    expect(line("New subscriptions")).toHaveTextContent("3 subscriptions");
    expect(line("Came back")).toHaveTextContent("+$24.99");
    expect(line("Cancelled or lapsed")).toHaveTextContent("−$4.99");
    expect(line("Net change")).toHaveTextContent("+$56.81");
    expect(card).toHaveTextContent("At risk: 5 set not to renew, $74.79 a month");
    expect(card).toHaveTextContent("Billing issues: 1, $24.99 a month");
  });

  it("takes MRR this month from recent, not from the weekly movements", async () => {
    fetchMoney.mockResolvedValue(
      money({
        // A whole week of movements that started before the window: none of it counts.
        movements: [{ week_start: weekStartOf(utcDayAgo(33)), plan_key: "gym_month", gained: 4, came_back: 0, lost: 0 }],
        recent: {
          days: 30,
          by_plan: {
            gym_month: { gained: 1, came_back: 0, lost: 0 },
            gym_year: { gained: 0, came_back: 0, lost: 0 },
            trainer_month: { gained: 0, came_back: 0, lost: 0 },
            trainer_year: { gained: 0, came_back: 0, lost: 0 },
            tracker_month: { gained: 0, came_back: 0, lost: 0 },
            tracker: { gained: 0, came_back: 0, lost: 0 },
          },
        },
      }),
    );
    renderPage();
    const card = (await screen.findByRole("heading", { name: "MRR this month" })).closest("section") as HTMLElement;
    await within(card).findByText("New subscriptions");
    const line = (label: string) => within(card).getByText(label).closest("div")?.parentElement as HTMLElement;
    expect(line("New subscriptions")).toHaveTextContent("1 subscription+$24.99");
    expect(line("Came back")).toHaveTextContent("0 subscriptions$0.00");
    expect(line("Net change")).toHaveTextContent("+$24.99");
  });

  it("calls the card MRR this week on the 7-day range", async () => {
    fetchMoney.mockResolvedValue(money({ days: 7, recent: { ...money().recent, days: 7 } }));
    renderPage();
    expect(await screen.findByRole("heading", { name: "MRR this week" })).toBeInTheDocument();
    expect(screen.getByText("Subscriptions in the last 7 days, at monthly list prices")).toBeInTheDocument();
  });

  it("charts MRR by week, with MRR 30 days ago, now and the change under it", async () => {
    renderPage();
    const chart = await screen.findByRole("img", { name: /^MRR by week, from \$2,424\.25 .* to \$2,794\.61/ });
    const card = chart.closest("section") as HTMLElement;
    const figures = Array.from(card.querySelectorAll("dl > div")).map((d) => d.textContent);
    expect(figures).toEqual(["30 days ago$2,424.25", "Now$2,794.61", "Change+$370.36 (+15.3%)"]);
  });

  it("says there is no history yet without snapshots, and still shows MRR", async () => {
    fetchMoney.mockResolvedValue(money({ snapshots: [] }));
    renderPage();
    expect(await screen.findByText("No history yet")).toBeInTheDocument();
    await mrrShown();
    expect(tile("MRR")).not.toHaveTextContent("%");
  });

  it("refetches money and growth with 90 days when the range changes", async () => {
    renderPage();
    await mrrShown();
    fetchMoney.mockResolvedValue(money({ days: 90 }));
    fetchGrowth.mockResolvedValue(growth({ days: 90 }));
    fireEvent.click(screen.getByRole("button", { name: "90 days" }));
    await waitFor(() => expect(fetchMoney).toHaveBeenLastCalledWith(90));
    expect(fetchGrowth).toHaveBeenLastCalledWith(90);
    expect(fetchToday).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Proceeds, last 90 days")).toBeInTheDocument();
    expect(screen.getByText("New accounts, 90 days")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "90 days" })).toHaveAttribute("aria-pressed", "true");
  });

  it("shows a failed growth load as its own error while MRR still shows, and tries again", async () => {
    fetchGrowth.mockRejectedValueOnce(new Error("growth broke"));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load growth and usage: growth broke");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    await mrrShown();
    expect(tile("Active people, 7 days")).toHaveTextContent("—");

    fireEvent.click(screen.getAllByRole("button", { name: "Try again" })[0]);
    await waitFor(() => expect(fetchGrowth).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Added a first client or member")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("counts new accounts and active people against the period before", async () => {
    renderPage();
    await screen.findByText("1,284");
    expect(tile("New accounts, 30 days")).toHaveAttribute("href", "/superadmin/growth");
    // 1,284 against 1,200 before
    expect(tile("New accounts, 30 days")).toHaveTextContent("+7.0% vs the 30 days before1,190 customers · 72 trainers · 22 gyms");
    expect(tile("Active people, 7 days")).toHaveTextContent("2,940+5.1% vs the 7 days before");
    expect(
      screen.getByRole("img", { name: /^New accounts per day over the last 30 days: 1,284 in all, 1,190 customers/ }),
    ).toBeInTheDocument();
  });

  it("shows the business funnel for gyms and trainers together, as shares of those who signed up", async () => {
    renderPage();
    const card = (await screen.findByRole("heading", { name: "Business sign-up funnel" })).closest("section") as HTMLElement;
    const steps = await within(card).findAllByRole("listitem");
    expect(steps.map((s) => s.textContent)).toEqual([
      "Signed up94100%",
      "Confirmed their email8186%",
      "Added a first client or member6367%",
      "Subscribed2931%",
    ]);
    expect(card).toHaveTextContent("A median 4.5 days from signing up to subscribing.");
  });

  it("lists the first three open items, urgent first, and links to Needs you", async () => {
    fetchToday.mockResolvedValue(
      today([
        item("function:attendance-ingest", "urgent", "attendance-ingest is failing"),
        item("payment:t1", "today", "Lagoon Gym: payment issue"),
        item("stuck:t2", "today", "Iron Temple hasn't subscribed"),
        item("stuck:t3", "today", "Coach Hamad hasn't subscribed"),
      ]),
    );
    renderPage();
    const card = (await screen.findByRole("heading", { name: "Needs you" })).closest("section") as HTMLElement;
    expect(await within(card).findByText("4 open")).toBeInTheDocument();
    expect(card).toHaveTextContent("· 1 urgent");
    expect(within(card).getByText("attendance-ingest is failing").closest("li")).toHaveTextContent("Urgent");
    expect(within(card).getByText("Lagoon Gym: payment issue").closest("li")).toHaveTextContent("Today");
    expect(within(card).getByText("Iron Temple hasn't subscribed")).toBeInTheDocument();
    expect(within(card).queryByText("Coach Hamad hasn't subscribed")).toBeNull();
    expect(card).toHaveTextContent("and 1 more item");
    expect(within(card).getByRole("link", { name: "Open Needs you" })).toHaveAttribute("href", "/superadmin/needs-you");
  });

  it("says nothing needs you when nothing is open", async () => {
    renderPage();
    expect(await screen.findByText("Nothing needs you")).toBeInTheDocument();
  });

  it("sums up health: site, server errors, sign-up emails, purchases and the alert check", async () => {
    renderPage();
    const card = (await screen.findByRole("heading", { name: "Health" })).closest("section") as HTMLElement;
    const rows = await within(card).findAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      "WebsiteUpChecked 6 min ago",
      "Server errors, 24 hours3 errors in 1 functionattendance-ingest",
      "Sign-up emails confirmed35 of 40 within an hourEmail sign-ups from 24 hours to 1 hour ago",
      "Purchases syncing9 App Store events in 24 hoursLast App Store event 24 min ago",
      "Alert checkRan 6 min agoRuns every 15 minutes",
    ]);
  });

  it("judges sign-up emails only once someone has had an hour to confirm", async () => {
    const quiet = today();
    quiet.health.signup_emails = { signed_up_24h: 0, confirmed_within_hour: 0 };
    fetchToday.mockResolvedValue(quiet);
    renderPage();
    const card = (await screen.findByRole("heading", { name: "Health" })).closest("section") as HTMLElement;
    await within(card).findAllByRole("listitem");
    const row = within(card).getByText("Sign-up emails confirmed").closest("li") as HTMLElement;
    expect(row).toHaveTextContent("Sign-up emails confirmedNo email sign-ups to checkFrom 24 hours to 1 hour ago");
    // Neutral: no status icon (so never red).
    expect(row.querySelector("svg")).toBeNull();
  });

  it("keeps money and growth when Needs you fails to load", async () => {
    fetchToday.mockRejectedValue(new Error("today broke"));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load what needs you: today broke");
    await mrrShown();
    expect(await screen.findByText("Subscribed")).toBeInTheDocument();
  });

  it("renders the demo backend's sample business", async () => {
    const rpc = (name: string, args?: Record<string, unknown>) => {
      const result = mockPlatformRpc(name, args);
      if (!result || result.error) throw new Error(result?.error?.message ?? "no mock");
      return Promise.resolve(result.data);
    };
    fetchMoney.mockImplementation((days: number) => rpc("platform_money", { p_days: days }));
    fetchGrowth.mockImplementation((days: number) => rpc("platform_growth", { p_days: days }));
    fetchToday.mockImplementation(() => rpc("platform_today"));
    renderPage();
    await mrrShown();
    expect(await screen.findByText("attendance-ingest is failing")).toBeInTheDocument();
    expect(await screen.findByRole("img", { name: /^New accounts per day over the last 30 days: 1,284 in all/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
