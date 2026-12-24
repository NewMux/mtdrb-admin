import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useOutletContext } from "react-router-dom";

const fetchToday = vi.fn();
const listReports = vi.fn();
vi.mock("../../../api/platformAdmin", () => ({
  fetchToday: (...a: unknown[]) => fetchToday(...a),
  listReports: (...a: unknown[]) => listReports(...a),
}));
vi.mock("../../../contexts/AuthContext", () => ({
  useAuth: () => ({ user: { email: "owner@mtdrb.example" }, signOut: vi.fn() }),
}));

import SuperAdminLayout, { type SuperAdminOutletContext } from "../SuperAdminLayout";

const item = (key: string, urgency: "urgent" | "today") => ({
  key, urgency, kind: key.split(":")[0], title: key, detail: null, since: null, tenant_id: null, user_id: null, email: null,
});
const today = (items: unknown[]) => ({
  generated_at: "2026-12-19T00:00:00Z",
  headline: { new_accounts_24h: 0, paying: 0, open_items: items.length },
  items,
  hidden: [],
  job: { last_check_at: null, last_morning_at: null },
  health: {},
});

function Child() {
  const ctx = useOutletContext<SuperAdminOutletContext | undefined>();
  return (
    <button type="button" onClick={() => ctx?.refreshNeedsYou()}>
      Hide something
    </button>
  );
}

const renderLayout = () =>
  render(
    <MemoryRouter initialEntries={["/superadmin"]}>
      <Routes>
        <Route path="/superadmin" element={<SuperAdminLayout />}>
          <Route index element={<Child />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  fetchToday.mockReset();
  listReports.mockReset().mockResolvedValue({ total: 0, open: 0, rows: [] });
});

describe("SuperAdminLayout", () => {
  it("lists the console's sections, Dashboard first", async () => {
    fetchToday.mockResolvedValue(today([]));
    renderLayout();
    const nav = screen.getByRole("navigation", { name: "Platform sections" });
    const names = Array.from(nav.querySelectorAll("a")).map((a) => a.textContent);
    expect(names).toEqual(["Dashboard", "Needs you", "Money", "Growth and usage", "Businesses", "Customers", "Moderation", "App problems", "Controls", "Activity"]);
    expect(screen.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Money" })).toHaveAttribute("href", "/superadmin/money");
    expect(screen.getByRole("link", { name: "Growth and usage" })).toHaveAttribute("href", "/superadmin/growth");
    await waitFor(() => expect(fetchToday).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("link", { name: "Needs you" })).toHaveAttribute("href", "/superadmin/needs-you");
  });

  it("shows how many items are open, and says when one is urgent", async () => {
    fetchToday.mockResolvedValue(today([item("function:attendance-ingest", "urgent"), item("stuck:t1", "today")]));
    renderLayout();
    expect(await screen.findByRole("link", { name: "Needs you 2 open, urgent" })).toHaveTextContent(/^Needs you 2/);
  });

  it("shows no count when it can't load, and re-reads it when a page asks", async () => {
    fetchToday.mockRejectedValueOnce(new Error("network down"));
    renderLayout();
    await waitFor(() => expect(fetchToday).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("link", { name: "Needs you" })).toHaveTextContent(/^Needs you$/);

    fetchToday.mockResolvedValueOnce(today([item("stuck:t1", "today")]));
    fireEvent.click(screen.getByRole("button", { name: "Hide something" }));
    expect(await screen.findByRole("link", { name: "Needs you 1 open" })).toBeInTheDocument();
    expect(fetchToday).toHaveBeenCalledTimes(2);
  });

  it("shows how many community reports are open, and re-reads that too", async () => {
    fetchToday.mockResolvedValue(today([]));
    listReports.mockResolvedValueOnce({ total: 3, open: 3, rows: [] });
    renderLayout();
    expect(await screen.findByRole("link", { name: "Moderation 3 open" })).toHaveAttribute("href", "/superadmin/moderation");
    fireEvent.click(screen.getByRole("button", { name: "Hide something" }));
    expect(await screen.findByRole("link", { name: "Moderation" })).toBeInTheDocument();
  });

  it("shows how many app problems are open, and nothing on a database that counts none", async () => {
    fetchToday.mockResolvedValueOnce({ ...today([]), health: { problems: { open: 4, new_7d: 1, reports_7d: 30, stopped_7d: 2 } } });
    renderLayout();
    expect(await screen.findByRole("link", { name: "App problems 4 open" })).toHaveAttribute("href", "/superadmin/problems");
    fetchToday.mockResolvedValueOnce(today([]));
    fireEvent.click(screen.getByRole("button", { name: "Hide something" }));
    expect(await screen.findByRole("link", { name: "App problems" })).toBeInTheDocument();
  });

  it("works without the reports count, on a database that has none yet", async () => {
    fetchToday.mockResolvedValue(today([]));
    listReports.mockRejectedValue(new Error("no such function"));
    renderLayout();
    await waitFor(() => expect(listReports).toHaveBeenCalled());
    expect(screen.getByRole("link", { name: "Moderation" })).toBeInTheDocument();
  });
});
