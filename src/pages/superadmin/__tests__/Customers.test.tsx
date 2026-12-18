import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const listCustomers = vi.fn();
vi.mock("../../../api/platformAdmin", () => ({ listCustomers: (...a: unknown[]) => listCustomers(...a) }));

import Customers from "../Customers";

const row = (over: Record<string, unknown> = {}) => ({
  user_id: "c1",
  email: "sara@mail.dev",
  created_at: "2026-11-01T00:00:00Z",
  last_sign_in_at: null,
  banned: false,
  tracking: { state: "none", expires_at: null, free_until: null, free_active: null },
  links: 0,
  ...over,
});

const renderAt = (search = "") =>
  render(
    <MemoryRouter initialEntries={[`/superadmin/customers${search}`]}>
      <Customers />
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.clearAllMocks();
  listCustomers.mockResolvedValue({
    total: 3,
    counts: { all: 3, subscribed: 1, free: 1, test: 0, lapsed: 0, none: 1, banned: 1 },
    rows: [
      row(),
      row({ user_id: "c2", email: "omar@mail.dev", tracking: { state: "free", expires_at: null, free_until: null, free_active: true } }),
      row({
        user_id: "c3",
        email: "noora@mail.dev",
        banned: true,
        links: 2,
        tracking: { state: "subscribed", expires_at: "2027-09-09T00:00:00Z", free_until: null, free_active: null },
      }),
    ],
  });
});

describe("Customers", () => {
  it("lists customers with their tracker, links and a link to each page", async () => {
    renderAt();
    const link = await screen.findAllByRole("link", { name: "noora@mail.dev" });
    expect(link[0]).toHaveAttribute("href", "/superadmin/customers/c3");
    expect(screen.getAllByText("Subscribed").length).toBeGreaterThan(0);
    expect(screen.getAllByText("No end date").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Banned").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/2 gyms or coaches/).length).toBeGreaterThan(0);
    expect(listCustomers).toHaveBeenCalledWith({ search: "", filter: "all", sort: "created_desc", limit: 25, offset: 0 });
  });

  it("shows the count of every filter and filters by tracker state", async () => {
    renderAt();
    const free = await screen.findByRole("button", { name: /^Free access\s*1$/ });
    fireEvent.click(free);
    await waitFor(() => expect(listCustomers).toHaveBeenLastCalledWith(expect.objectContaining({ filter: "free", offset: 0 })));
  });

  it("reads the filter and search from the URL and searches by email", async () => {
    renderAt("?filter=banned&q=noora");
    await waitFor(() => expect(listCustomers).toHaveBeenCalledWith(expect.objectContaining({ filter: "banned", search: "noora" })));
    fireEvent.change(screen.getByLabelText("Search customers by email"), { target: { value: "omar" } });
    await waitFor(() => expect(listCustomers).toHaveBeenLastCalledWith(expect.objectContaining({ search: "omar" })), { timeout: 2000 });
  });

  it("says when nothing matches, and clears the filters", async () => {
    listCustomers.mockResolvedValue({ total: 0, counts: { all: 0 }, rows: [] });
    renderAt("?filter=test");
    expect(await screen.findByText("No customers match")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(listCustomers).toHaveBeenLastCalledWith(expect.objectContaining({ filter: "all" })));
  });
});
