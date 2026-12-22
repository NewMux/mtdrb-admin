import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import type { MemberAttention } from "../../api/memberActivity";

const fetchAttention = vi.hoisted(() => vi.fn());
const can = vi.hoisted(() => vi.fn(() => true));
vi.mock("../../supabaseClient", () => ({ supabase: {} }));
vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => ({ can }) }));
vi.mock("../../api/memberActivity", async (original) => ({
  ...(await original<typeof import("../../api/memberActivity")>()),
  fetchMemberAttention: fetchAttention,
}));

import NeedsAttention from "./NeedsAttention";

const answer = (over: Partial<MemberAttention> = {}): MemberAttention => ({
  tracking: true, atRisk: 1, noVisit14: 1, expiring7: 0, expiring30: 0, lapsed: 0, regulars: 0, overdue: 2, current: 9,
  people: [{ memberId: "a", name: "Emily Chen", quietDays: 21, daysToExpiry: null, reasons: ["no_visit"] }],
  ...over,
} as MemberAttention);
const show = () => render(<MemoryRouter><NeedsAttention /></MemoryRouter>);

beforeEach(() => {
  can.mockReturnValue(true);
  fetchAttention.mockReset();
});

describe("NeedsAttention", () => {
  it("links each count to its list and each person to the members screen", async () => {
    fetchAttention.mockResolvedValue(answer());
    show();
    expect((await screen.findByRole("link", { name: "Emily Chen" })).getAttribute("href")).toBe("/dashboard/members?search=Emily%20Chen");
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/dashboard/members?segment=no_visit&days=14");
    expect(hrefs).toContain("/dashboard/members?segment=overdue");
    expect(screen.getByText("No visit in 21 days")).toBeTruthy();
  });

  it("says nothing about absence when visits are not recorded, nor about invoices this person may not see", async () => {
    fetchAttention.mockResolvedValue(answer({ tracking: false, overdue: null, people: [], atRisk: 0 }));
    show();
    await screen.findAllByRole("link");
    const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href") ?? "");
    expect(hrefs.some((h) => h.includes("no_visit") || h.includes("overdue"))).toBe(false);
  });

  it("says it failed instead of showing zeros", async () => {
    fetchAttention.mockRejectedValue(new Error("no"));
    show();
    await vi.waitFor(() => expect(screen.getByTestId("needs-attention").textContent).not.toMatch(/Loading/));
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("is not there, and asks for nothing, without members.manage", () => {
    can.mockReturnValue(false);
    show();
    expect(screen.queryByTestId("needs-attention")).toBeNull();
    expect(fetchAttention).not.toHaveBeenCalled();
  });
});
