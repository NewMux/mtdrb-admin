import React from "react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";

const fetchFeatureUse = vi.fn();
vi.mock("../../../api/platformAdmin", () => ({
  fetchFeatureUse: (...a: unknown[]) => fetchFeatureUse(...a),
}));

import FeatureUse from "../FeatureUse";
import { mockPlatformRpc } from "../../../mocks/platformAdminMock";
import type { PlatformFeatureUse } from "../../../types/platformAdmin";

const USE: PlatformFeatureUse = {
  generated_at: new Date().toISOString(),
  days: 30,
  businesses: { gyms: 6, trainers: 2 },
  features: [
    { key: "leads", now: false, gyms: 3, trainers: 1, uses: 1240 },
    { key: "app_members", now: true, gyms: 1, trainers: 0, uses: 5 },
    { key: "shop", now: false, gyms: 0, trainers: 0, uses: 0 },
  ],
  customers: 10,
  customer_features: [
    { key: "meals", now: false, people: 4, uses: 90 },
    { key: "communities", now: true, people: 12, uses: 15 },
  ],
  quiet_total: 25,
  quiet: [
    { id: "t-1", name: "Never Gym", kind: "gym", last_used: null, last_sign_in: null },
    { id: "t-2", name: "Old Coach", kind: "trainer", last_used: "2025-03-04T10:00:00Z", last_sign_in: "2025-03-05T10:00:00Z" },
  ],
};

const show = () => render(<MemoryRouter><FeatureUse days={30} /></MemoryRouter>);
const rowOf = (name: RegExp) => screen.getByRole("rowheader", { name }).closest("tr") as HTMLElement;
const cells = (name: RegExp) => within(rowOf(name)).getAllByRole("cell").map((c) => c.textContent);

beforeEach(() => fetchFeatureUse.mockReset());

describe("FeatureUse", () => {
  it("shows the share of businesses that use each part", async () => {
    fetchFeatureUse.mockResolvedValue(USE);
    show();
    await screen.findByRole("heading", { name: "What businesses use" });
    expect(fetchFeatureUse).toHaveBeenCalledWith(30);
    expect(cells(/^Leads/)).toEqual(["50%", "3", "1", "1,240"]);
    expect(cells(/^Members with MTDRB Go · now/)).toEqual(["13%", "1", "0", "5"]);
    expect(cells(/^Shop sales/)).toEqual(["0%", "0", "0", "0"]);
  });

  it("gives customers' shares of who was active, but none for what they have now", async () => {
    fetchFeatureUse.mockResolvedValue(USE);
    show();
    await screen.findByRole("heading", { name: "What customers use" });
    expect(cells(/^Food/)).toEqual(["40%", "4", "90"]);
    expect(cells(/^In a community/)).toEqual(["—", "12", "15"]);
  });

  it("lists who has gone quiet, with a link to each and how many more", async () => {
    fetchFeatureUse.mockResolvedValue(USE);
    show();
    await screen.findByRole("heading", { name: "Gone quiet (25)" });
    expect(screen.getByRole("link", { name: "Never Gym" })).toHaveAttribute("href", "/superadmin/tenants/t-1");
    expect(screen.getByText("Last used: never · signed in: never")).toBeInTheDocument();
    expect(screen.getByText("Last used: Mar 4, 2025 · signed in: Mar 5, 2025")).toBeInTheDocument();
    expect(screen.getByText("and 23 more")).toBeInTheDocument();
  });

  it("says so when there is nobody to share and nobody quiet", async () => {
    fetchFeatureUse.mockResolvedValue({ ...USE, businesses: { gyms: 0, trainers: 0 }, quiet: [], quiet_total: 0 });
    show();
    await screen.findByText(/Every business with a plan has used it/);
    expect(cells(/^Shop sales/)[0]).toBe("—");
  });

  it("offers another try when it fails", async () => {
    fetchFeatureUse.mockRejectedValueOnce(new Error("Too slow")).mockResolvedValue(USE);
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load what people use: Too slow");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Gone quiet (25)" })).toBeInTheDocument();
  });

  it("has a name for every part the demo sends", async () => {
    fetchFeatureUse.mockResolvedValue(mockPlatformRpc("platform_feature_use", { p_days: 30 })?.data);
    show();
    await screen.findByRole("heading", { name: "What businesses use" });
    const names = screen.getAllByRole("rowheader").map((h) => h.textContent ?? "");
    expect(names).toHaveLength(38);
    expect(names.filter((n) => /_/.test(n))).toEqual([]);
  });
});
