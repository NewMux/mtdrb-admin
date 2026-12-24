import React from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

const fetchLoops = vi.fn();
vi.mock("../../../api/platformAdmin", () => ({ fetchLoops: (...a: unknown[]) => fetchLoops(...a) }));
// jsdom has no layout, so ResponsiveContainer would draw nothing: give charts a size.
vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("recharts")>();
  return {
    ...actual,
    ResponsiveContainer: ({ children, height }: { children: React.ReactElement; height?: number | string }) =>
      React.cloneElement(children, { width: 640, height: typeof height === "number" ? height : 240 }),
  };
});

import Loops from "../Loops";
import { mockPlatformRpc } from "../../../mocks/platformAdminMock";
import type { PlatformLoops, RangeDays } from "../../../types/platformAdmin";

const none: PlatformLoops = {
  generated_at: new Date().toISOString(),
  days: 7,
  pages: {
    gyms: 1, trainers: 0, views: 0, contacts: 0, enquiries: 0, before: { views: 0, contacts: 0, enquiries: 0 },
    daily: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${18 + i}`, views: 0 })), sources: [], leads: 0, leads_won: 0, top: [],
  },
  invites: { kinds: (["friend", "business", "member", "community"] as const).map((kind) => ({ kind, opened: 0, used: 0 })), asked: 0, accepted: 0, waiting: 0 },
  friends: { on: true, joined: 0, active: 0, bought: 0, inviters: 0, days_given: 0, new_customers: 0 },
  notifications: { on: true, kept_days: 7, phones: 0, people: 0, made: 0, sent: 0, read: 0, failed: 0, late: 0, kinds: [] },
  health: { connected: 0, new: 0, fresh: 0, workouts: 0 },
};
const demo = (days: RangeDays) => mockPlatformRpc("platform_loops", { p_days: days })?.data as PlatformLoops;
const show = (days: RangeDays = 30) => render(<MemoryRouter><Loops days={days} /></MemoryRouter>);
const region = (name: string) => screen.getByRole("region", { name });
const cells = (row: HTMLElement) => within(row).getAllByRole("cell").map((c) => c.textContent);

beforeEach(() => vi.clearAllMocks());

describe("Loops", () => {
  it("shows what pages bring: visits, where from, and who became a customer", async () => {
    fetchLoops.mockResolvedValue({
      ...none, days: 30,
      pages: {
        ...none.pages, gyms: 6, trainers: 1, views: 1200, contacts: 90, enquiries: 30, before: { views: 1000, contacts: 80, enquiries: 40 },
        daily: Array.from({ length: 30 }, (_, i) => ({ day: `2026-11-${String(i + 1).padStart(2, "0")}`, views: 40 })),
        sources: [{ source: "instagram", views: 900, enquiries: 25 }, { source: "qr", views: 300, enquiries: 5 }], leads: 28, leads_won: 7,
        top: [{ id: "t1", name: "Iron House", kind: "gym", handle: "iron", views: 700, contacts: 50, enquiries: 20 }],
      },
    });
    show();
    const pages = await screen.findByRole("region", { name: "Public pages" });
    expect(fetchLoops).toHaveBeenCalledWith(30);
    expect(pages).toHaveTextContent("Pages open now76 gyms, 1 trainer");
    expect(pages).toHaveTextContent("Visits1,200+20.0% vs the 30 days before90 presses on WhatsApp, Instagram or a map");
    expect(pages).toHaveTextContent("Enquiries30−25.0% vs the 30 days before2.5% of visits");
    expect(pages).toHaveTextContent("Became customers7of 28 leads from a page");
    expect(cells(within(pages).getByRole("row", { name: /^Instagram/ }))).toEqual(["900", "75%", "25"]);
    expect(within(pages).getByRole("link", { name: "Iron House" })).toHaveAttribute("href", "/superadmin/tenants/t1");
    expect(within(pages).getByRole("link", { name: "Page names" })).toHaveAttribute("href", "/superadmin/moderation?tab=names");
    expect(within(pages).getByRole("img", { name: "Visits to public pages a day over the last 30 days: 1,200 in all, 40 today." })).toBeInTheDocument();
  });

  it("adds long ranges up into weeks, and compares with nothing over 12 months", async () => {
    fetchLoops.mockResolvedValue(demo(365));
    show(365);
    const pages = await screen.findByRole("region", { name: "Public pages" });
    expect(within(pages).getByRole("img", { name: /^Visits to public pages a week over the last 12 months/ })).toBeInTheDocument();
    expect(pages).not.toHaveTextContent("before");
    // Notices are kept for 60 days, and the card says so.
    expect(region("Phone notifications")).toHaveTextContent("Notices made in the last 60 days, as long as they are kept");
  });

  it("shows invites, friends, notifications and Apple Health from the demo, with a name for everything", async () => {
    fetchLoops.mockResolvedValue(demo(30));
    show();
    await screen.findByRole("region", { name: "Public pages" });
    expect(cells(within(region("Invites")).getByRole("row", { name: /^A business’s own link/ }))).toEqual(["980", "367", "37%"]);
    expect(region("Invites")).toHaveTextContent("52 people asked to join where a link could not connect them by itself; 44 accepted. 5 requests wait for an answer now.");
    expect(region("Friends who came through friends")).toHaveTextContent("Bought the tracker9free trials left out");
    expect(cells(within(region("Phone notifications")).getByRole("row", { name: /^Class soon/ }))).toEqual(["2,410", "2,390", "46%"]);
    expect(region("Apple Health")).toHaveTextContent("Connected now436188 new in 30 days");
    const names = screen.getAllByRole("rowheader").map((h) => h.textContent ?? "");
    expect(names.length).toBeGreaterThan(15);
    expect(names.filter((n) => /_/.test(n))).toEqual([]);
  });

  it("reads well with nothing to show, and says when a part is paused", async () => {
    fetchLoops.mockResolvedValue({ ...none, friends: { ...none.friends, on: false } });
    show(7);
    const pages = await screen.findByRole("region", { name: "Public pages" });
    expect(within(pages).getAllByText("No visits in the last 7 days.")).toHaveLength(2);
    expect(pages).toHaveTextContent("Enquiries0— of visits");
    expect(region("Invites")).toHaveTextContent("Nobody had to ask to join. No request waits for an answer.");
    expect(region("Friends who came through friends")).toHaveTextContent("Paused");
    expect(region("Phone notifications")).toHaveTextContent("None failed, and none came too late to send.");
  });

  it("offers another try when it fails, leaving the rest of the page", async () => {
    fetchLoops.mockRejectedValueOnce(new Error("Too slow")).mockResolvedValue(none);
    show(7);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load what the new parts bring: Too slow");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Public pages" })).toBeInTheDocument();
  });
});
