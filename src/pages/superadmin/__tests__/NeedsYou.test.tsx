import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";

const fetchToday = vi.fn();
const hideTodayItem = vi.fn();
const unhideTodayItem = vi.fn();
const fetchTenantDetail = vi.fn();
const grantAccess = vi.fn();
vi.mock("../../../api/platformAdmin", () => ({
  fetchToday: (...a: unknown[]) => fetchToday(...a),
  hideTodayItem: (...a: unknown[]) => hideTodayItem(...a),
  unhideTodayItem: (...a: unknown[]) => unhideTodayItem(...a),
  fetchTenantDetail: (...a: unknown[]) => fetchTenantDetail(...a),
  grantAccess: (...a: unknown[]) => grantAccess(...a),
}));
const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("react-hot-toast", () => ({
  toast: { success: (...a: unknown[]) => toastSuccess(...a), error: (...a: unknown[]) => toastError(...a) },
}));

import NeedsYou from "../NeedsYou";

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

const item = (over: Record<string, unknown>) => ({
  detail: null,
  since: null,
  tenant_id: null,
  user_id: null,
  email: null,
  ...over,
});

const functionItem = item({
  key: "function:attendance-ingest",
  urgency: "urgent",
  kind: "function",
  title: "attendance-ingest is failing",
  detail: "3 errors in the last hour. Latest: device key not found",
  since: minutesAgo(42),
});
const paymentItem = item({
  key: "payment:t1",
  urgency: "today",
  kind: "payment",
  title: "Payment failing: Iron House Gym",
  detail: "The renewal payment failed",
  since: daysAgo(2),
  tenant_id: "t1",
  email: "admin@ironhouse.example",
});
const stuckItem = item({
  key: "stuck:t2",
  urgency: "today",
  kind: "stuck",
  title: "Coach Faisal has not subscribed",
  detail: "Signed up 4 days ago and has no plan yet",
  since: daysAgo(1),
  tenant_id: "t2",
  email: "faisal@coach.example",
});
const trackerItem = item({
  key: "ending-tracker:u1",
  urgency: "today",
  kind: "ending-tracker",
  title: "Free tracker ends soon: sam@example.com",
  since: daysAgo(1),
  user_id: "u1",
  email: "sam@example.com",
});

const health = (over: Record<string, unknown> = {}) => ({
  site: {
    ok: true,
    consecutive_failures: 0,
    checked_at: minutesAgo(6),
    detail: {
      addresses: [
        { url: "https://mtdrb.net", ok: true, status: 200, ms: 184, error: null },
        { url: "https://www.mtdrb.net", ok: false, status: 503, ms: 950, error: null },
      ],
    },
  },
  site_days: Array.from({ length: 30 }, (_, i) => ({
    day: new Date(Date.now() - (29 - i) * 86_400_000).toISOString().slice(0, 10),
    checks: 96,
    failed: i === 10 ? 2 : 0,
  })),
  setup: { ok: false, missing: ["RESEND_API_KEY"], checked_at: minutesAgo(6) },
  functions: [
    { name: "attendance-ingest", errors_24h: 3, errors_7d: 5, last_error_at: minutesAgo(9), last_message: "device key not found" },
    { name: "delete-account", errors_24h: 0, errors_7d: 0, last_error_at: null, last_message: null },
    { name: "push-send", errors_24h: 0, errors_7d: 0, last_error_at: null, last_message: null },
    { name: "member-automations", errors_24h: 0, errors_7d: 0, last_error_at: null, last_message: null },
    { name: "calendar-feed", errors_24h: 0, errors_7d: 0, last_error_at: null, last_message: null },
  ],
  signup_emails: { signed_up_24h: 43, confirmed_within_hour: 37 },
  billing: { events_24h: 41, last_event_at: minutesAgo(14), sync_errors_7d: 0 },
  alerts_sent: [{ sent_at: minutesAgo(35), kind: "urgent", subject: "MTDRB: 1 urgent – attendance-ingest is failing", ok: true }],
  recent_changes: [
    {
      id: 7,
      created_at: minutesAgo(3),
      actor_email: "owner@mtdrb.example",
      action: "hide_item",
      tenant_id: null,
      tenant_name: null,
      details: { key: "stuck:t9" },
    },
    {
      id: 6,
      created_at: minutesAgo(30),
      actor_email: "owner@mtdrb.example",
      action: "save_cost",
      tenant_id: null,
      tenant_name: null,
      details: { name: "Supabase", amount: 25, period: "month" },
    },
  ],
  ...over,
});

const today = (items: unknown[], hidden: unknown[] = []) => ({
  generated_at: new Date().toISOString(),
  headline: { new_accounts_24h: 51, paying: 18, open_items: items.length },
  items,
  hidden,
  job: { last_check_at: minutesAgo(3), last_morning_at: null },
  health: health(),
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <NeedsYou />
    </MemoryRouter>,
  );

/** Inside the console's layout, which hands pages refreshNeedsYou(). */
const renderInLayout = (refreshNeedsYou: () => void) =>
  render(
    <MemoryRouter initialEntries={["/superadmin/needs-you"]}>
      <Routes>
        <Route path="/superadmin" element={<Outlet context={{ refreshNeedsYou }} />}>
          <Route path="needs-you" element={<NeedsYou />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  hideTodayItem.mockResolvedValue(undefined);
  unhideTodayItem.mockResolvedValue(undefined);
  grantAccess.mockResolvedValue(undefined);
});

describe("NeedsYou", () => {
  it("lists urgent items before today's, each under its own heading", async () => {
    // The page groups by urgency whatever order the rows arrive in.
    fetchToday.mockResolvedValue(today([paymentItem, functionItem]));
    renderPage();
    const urgent = await screen.findByRole("region", { name: "Urgent · emailed to you within 15 minutes" });
    const todayGroup = screen.getByRole("region", { name: "Today · in your 07:00 morning email" });
    expect(urgent.compareDocumentPosition(todayGroup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(urgent).getByRole("heading", { name: "attendance-ingest is failing" })).toBeInTheDocument();
    expect(within(urgent).queryByText("Payment failing: Iron House Gym")).toBeNull();
    expect(within(todayGroup).getByRole("heading", { name: "Payment failing: Iron House Gym" })).toBeInTheDocument();
    expect(within(urgent).getByText("42 minutes ago")).toBeInTheDocument();
    expect(within(todayGroup).getByRole("link", { name: "Open business" })).toHaveAttribute("href", "/superadmin/tenants/t1");
    expect(screen.getByText(/Alert check ran/)).toHaveTextContent("Alert check ran 3 minutes ago");
  });

  it("links a failing function to its logs in this build's own Supabase project, in a new tab", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://abcdefghijklmnopqrst.supabase.co");
    fetchToday.mockResolvedValue(today([functionItem]));
    renderPage();
    const urgent = await screen.findByRole("region", { name: /^Urgent/ });
    const logs = within(urgent).getByRole("link", { name: /Open the function’s logs/ });
    expect(logs).toHaveAttribute(
      "href",
      "https://supabase.com/dashboard/project/abcdefghijklmnopqrst/functions/attendance-ingest/logs",
    );
    expect(logs).toHaveAttribute("target", "_blank");
    expect(logs).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(urgent).queryByRole("link", { name: "Open business" })).toBeNull();
    vi.unstubAllEnvs();
  });

  it("has no logs link when this build does not talk to a project on supabase.co", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://db.example.com");
    fetchToday.mockResolvedValue(today([functionItem]));
    renderPage();
    const urgent = await screen.findByRole("region", { name: /^Urgent/ });
    expect(within(urgent).queryByRole("link", { name: /logs/ })).toBeNull();
    vi.unstubAllEnvs();
  });

  it("hides an item for 7 days, then reloads the page and the count in the nav", async () => {
    fetchToday.mockResolvedValue(today([functionItem, paymentItem]));
    const refreshNeedsYou = vi.fn();
    renderInLayout(refreshNeedsYou);
    const todayGroup = await screen.findByRole("region", { name: /^Today/ });
    expect(fetchToday).toHaveBeenCalledTimes(1);
    fireEvent.click(within(todayGroup).getByRole("button", { name: "Hide for 7 days" }));
    await waitFor(() => expect(hideTodayItem).toHaveBeenCalledWith("payment:t1"));
    await waitFor(() => expect(fetchToday).toHaveBeenCalledTimes(2));
    expect(refreshNeedsYou).toHaveBeenCalledTimes(1);
    expect(toastSuccess).toHaveBeenCalledWith("Hidden for 7 days.");
  });

  it("says so when hiding fails, and reloads nothing", async () => {
    fetchToday.mockResolvedValue(today([functionItem]));
    hideTodayItem.mockRejectedValue(new Error("Unknown item"));
    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Hide for 7 days" }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("That didn't work: Unknown item"));
    expect(fetchToday).toHaveBeenCalledTimes(1);
  });

  it("shows the hidden items behind Show, each with Unhide", async () => {
    const hidden = [{ key: "stuck:t9", title: "Al Noor Fitness has not subscribed", hidden_until: daysAgo(-5) }];
    fetchToday.mockResolvedValue(today([paymentItem], hidden));
    renderPage();
    const toggle = await screen.findByRole("button", { name: "1 hidden · Show" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Al Noor Fitness has not subscribed")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole("button", { name: "1 hidden · Hide list" })).toHaveAttribute("aria-expanded", "true");
    const list = screen.getByRole("group", { name: "Hidden for 7 days" });
    expect(within(list).getByText("Al Noor Fitness has not subscribed")).toBeInTheDocument();
    fireEvent.click(within(list).getByRole("button", { name: "Unhide" }));
    await waitFor(() => expect(unhideTodayItem).toHaveBeenCalledWith("stuck:t9"));
    await waitFor(() => expect(fetchToday).toHaveBeenCalledTimes(2));
    expect(toastSuccess).toHaveBeenCalledWith("Shown again.");
  });

  it("says nothing needs you when no item is open, and still offers the hidden ones", async () => {
    const hidden = [{ key: "setup:alert-job", title: "The alert check is not running", hidden_until: daysAgo(-2) }];
    fetchToday.mockResolvedValue(today([], hidden));
    renderPage();
    expect(await screen.findByText("Nothing needs you")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /^Urgent/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Hide for 7 days" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "1 hidden · Show" }));
    expect(screen.getByText("The alert check is not running")).toBeInTheDocument();
  });

  it("offers to email the admin of a business stuck at sign-up, and to give it free access", async () => {
    fetchToday.mockResolvedValue(today([stuckItem, trackerItem]));
    fetchTenantDetail.mockResolvedValue({
      tenant: { id: "t2", name: "Coach Faisal", created_at: daysAgo(4), kind: "trainer" },
      access_state: "awaiting_activation",
      suspension: null,
      subscription: null,
      staff: [],
      usage: { members: 2, active_members: 0, trainers: 0, branches: 1, classes: 0, last_activity_at: null },
      audit: [],
    });
    renderPage();
    const todayGroup = await screen.findByRole("region", { name: /^Today/ });
    expect(within(todayGroup).getByRole("link", { name: "Email the admin" })).toHaveAttribute(
      "href",
      "mailto:faisal@coach.example",
    );
    expect(within(todayGroup).getByRole("link", { name: "Open customer" })).toHaveAttribute(
      "href",
      "/superadmin/customers/u1",
    );
    fireEvent.click(within(todayGroup).getByRole("button", { name: "Give free access" }));
    await waitFor(() => expect(fetchTenantDetail).toHaveBeenCalledWith("t2"));
    const dialog = await screen.findByRole("dialog", { name: /give free access/i });
    expect(within(dialog).getByText("MTDRB Go Pro, free")).toBeInTheDocument();
  });

  it("shows whether everything is working", async () => {
    fetchToday.mockResolvedValue(today([]));
    renderPage();
    const website = await screen.findByRole("region", { name: "Website" });
    expect(within(website).getByText("mtdrb.net")).toBeInTheDocument();
    expect(within(website).getByText("Status 200 in 184 ms")).toBeInTheDocument();
    expect(within(website).getByText("Status 503 in 950 ms")).toBeInTheDocument();
    expect(within(website).getByText("Up")).toBeInTheDocument();
    expect(within(website).getByText("Down")).toBeInTheDocument();
    // 2 of 2,880 checks failed.
    expect(within(website).getByText("99.93%")).toBeInTheDocument();
    expect(within(website).getByRole("img").getAttribute("aria-label")).toMatch(/checks failed on 1 day/);

    const setup = screen.getByRole("region", { name: "Setup" });
    expect(within(setup).getByText("Missing")).toBeInTheDocument();
    expect(within(setup).getAllByText("Set")).toHaveLength(2);
    expect(within(setup).getByText("Running")).toBeInTheDocument();
    expect(within(setup).getByText("Last ran 3 minutes ago")).toBeInTheDocument();

    const signups = screen.getByRole("region", { name: "Sign-ups and purchases" });
    expect(within(signups).getByText("37 of 43")).toBeInTheDocument();
    expect(within(signups).getByText("Of the email sign-ups from 24 hours to 1 hour ago")).toBeInTheDocument();
    expect(within(signups).getByText("14 minutes ago")).toBeInTheDocument();

    const functions = screen.getByRole("region", { name: "Server functions" });
    const row = within(functions).getByRole("row", { name: /attendance-ingest/ });
    expect(row).toHaveTextContent("Gym door check-ins");
    expect(row).toHaveTextContent("“device key not found”");
    // Every function says what it is for.
    expect(within(functions).queryAllByRole("cell", { name: "—" })).toHaveLength(4);

    const alerts = screen.getByRole("region", { name: "Alerts sent" });
    expect(within(alerts).getByText("MTDRB: 1 urgent – attendance-ingest is failing")).toBeInTheDocument();

    // The app reports its own problems now.
    expect(screen.getByRole("region", { name: "Not connected yet" })).not.toHaveTextContent("App crashes");

    const changes = screen.getByRole("region", { name: "Recent changes" });
    expect(within(changes).getByText("Hid stuck:t9 for 7 days")).toBeInTheDocument();
    expect(within(changes).getByText("Saved a running cost: Supabase")).toBeInTheDocument();
    expect(within(changes).getByText("$25.00 a month")).toBeInTheDocument();
  });

  it("leaves out what a database before the app's reports does not count", async () => {
    fetchToday.mockResolvedValue(today([]));
    renderPage();
    await screen.findByRole("region", { name: "Website" });
    expect(screen.queryByRole("region", { name: "App and website problems" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Phone notifications" })).toBeNull();
  });

  it("shows the app's problems, and says when notifications are not going out", async () => {
    const problems = { open: 3, new_7d: 1, reports_7d: 41, stopped_7d: 12 };
    const notifications = { on: true, phones: 1612, waiting: 0, sent_24h: 187, failed_24h: 2, problem: null, problem_at: null, working_at: minutesAgo(2) };
    fetchToday.mockResolvedValueOnce({ ...today([]), health: health({ problems, notifications }) });
    const first = renderPage();
    const card = await screen.findByRole("region", { name: "App and website problems" });
    expect(within(card).getByText("Open problems").closest("div")?.parentElement).toHaveTextContent("3");
    expect(within(card).getByText("Of 41 reports")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Open them" })).toHaveAttribute("href", "/superadmin/problems");
    const phones = screen.getByRole("region", { name: "Phone notifications" });
    expect(within(phones).getByText("Going out")).toBeInTheDocument();
    expect(within(phones).getByText("1,612")).toBeInTheDocument();
    expect(within(phones).getByText("2 more could not be delivered")).toBeInTheDocument();
    first.unmount();

    fetchToday.mockResolvedValueOnce({
      ...today([]),
      health: health({ problems, notifications: { ...notifications, problem: "Expo did not accept the access token", problem_at: minutesAgo(3) } }),
    });
    const second = renderPage();
    expect(await screen.findByText("Not going out")).toBeInTheDocument();
    expect(screen.getByText("Expo did not accept the access token")).toBeInTheDocument();
    second.unmount();

    fetchToday.mockResolvedValueOnce({ ...today([]), health: health({ problems, notifications: { ...notifications, on: false } }) });
    renderPage();
    expect(await screen.findByText("Paused by you")).toBeInTheDocument();
  });

  it("leads from a problem to it, and from stopped notifications to their figures", async () => {
    fetchToday.mockResolvedValue(
      today([
        item({ key: "crash:0b7a4a0e-1111-4222-8333-444455556666", urgency: "urgent", kind: "crash", title: "A page in MTDRB Go does not open: /(client)/book", since: minutesAgo(50) }),
        item({ key: "push:stopped", urgency: "urgent", kind: "push", title: "Phone notifications are not going out", since: minutesAgo(70) }),
      ]),
    );
    renderPage();
    expect(await screen.findByRole("link", { name: "Open the problem" })).toHaveAttribute("href", "/superadmin/problems?problem=0b7a4a0e-1111-4222-8333-444455556666");
    expect(screen.getByRole("link", { name: "See notifications" })).toHaveAttribute("href", "/superadmin/growth");
  });

  it("shows sign-up emails as neutral, not failing, while no one has had an hour to confirm", async () => {
    fetchToday.mockResolvedValue({ ...today([]), health: health({ signup_emails: { signed_up_24h: 0, confirmed_within_hour: 0 } }) });
    renderPage();
    const signups = await screen.findByRole("region", { name: "Sign-ups and purchases" });
    const value = within(signups).getByText("None to check");
    // The row: no status icon, so never red.
    expect(value.parentElement?.querySelector("svg")).toBeNull();
    expect(value.parentElement).toHaveTextContent("Sign-up emails confirmed within an hour");
  });

  it("offers to try again when it cannot load", async () => {
    fetchToday.mockRejectedValueOnce(new Error("You do not have access to this."));
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("You do not have access to this.");
    fetchToday.mockResolvedValue(today([]));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Nothing needs you")).toBeInTheDocument();
  });
});
