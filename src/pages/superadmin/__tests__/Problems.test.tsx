import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom";

vi.mock("../../../supabaseClient", () => ({
  supabase: {
    rpc: async (name: string, args?: Record<string, unknown>) =>
      (await import("../../../mocks/platformAdminMock")).mockPlatformRpc(name, args),
  },
}));
const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("react-hot-toast", () => ({
  toast: { success: (...a: unknown[]) => toastSuccess(...a), error: (...a: unknown[]) => toastError(...a) },
}));

import Problems from "../Problems";

const refreshNeedsYou = vi.fn();
const show = (path = "/superadmin/problems") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/superadmin" element={<Outlet context={{ refreshNeedsYou }} />}>
          <Route path="problems" element={<Problems />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
const row = async (message: RegExp) => (await screen.findByRole("heading", { level: 2, name: message })).closest("li") as HTMLElement;
const rows = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);

beforeEach(() => vi.clearAllMocks());

describe("App problems", () => {
  it("lists what goes wrong, the worst first, with the page, the versions and reports a day", async () => {
    show();
    const first = await row(/evaluating 'e.ends_at'/);
    expect(rows()[0]).toMatch(/ends_at/);
    expect(first).toHaveTextContent("A page did not open");
    expect(first).toHaveTextContent("/(client)/book · 1.0.0 (15)");
    expect(within(first).getByRole("img", { name: /^Reports a day over the last 14 days, oldest first: 0, .*5, 7$/ })).toBeInTheDocument();
    expect(await row(/expires_on/)).toHaveTextContent(/Came back/);
    expect(screen.getByText(/MTDRB Go on phones, last 30 days: 1\.0\.0 \(15\) on 1,204/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open3" })).toHaveAttribute("aria-pressed", "true");
  });

  it("opens the one Needs you points at, with where in the code", async () => {
    show("/superadmin/problems?problem=demo-p-1");
    const wanted = await row(/ends_at/);
    expect(within(wanted).getByRole("button", { name: "Less" })).toHaveAttribute("aria-expanded", "true");
    expect(within(wanted).getByRole("region", { name: "Where in the code" })).toHaveTextContent("ClassRow (main.jsbundle:1:482113)");
    expect(wanted).toHaveTextContent("Last seen oniOS 26.1, iPhone, Arabic");
    const other = await row(/expires_on/);
    const details = within(other).getByRole("button", { name: "Details" });
    expect(details).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(details);
    expect(within(other).getByText("The report did not say where in the code.")).toBeVisible();
  });

  it("copies everything a developer needs, or shows it when copying is not allowed", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    show();
    const first = await row(/ends_at/);
    fireEvent.click(within(first).getByRole("button", { name: "Copy for a developer" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Copied, ready to paste."));
    expect(writeText.mock.calls[0][0]).toMatch(/^MTDRB Go: a page did not open\nundefined is not an object \(evaluating 'e\.ends_at'\)\n\nPage: \/\(client\)\/book\nVersions: 1\.0\.0 \(15\)\n/);
    expect(writeText.mock.calls[0][0]).toContain("Where in the code:\nClassRow (main.jsbundle:1:482113)");

    writeText.mockRejectedValueOnce(new Error("not allowed"));
    fireEvent.click(within(first).getByRole("button", { name: "Copy for a developer" }));
    await waitFor(() => expect(toastError).toHaveBeenCalled());
    expect(within(first).getByRole("button", { name: "Less" })).toBeInTheDocument();
  });

  it("marks one as fixed, opens it again and ignores it, and refreshes the count in the menu", async () => {
    show();
    fireEvent.click(within(await row(/expires_on/)).getByRole("button", { name: "Mark as fixed" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: /expires_on/ })).toBeNull());
    expect(toastSuccess).toHaveBeenCalledWith("Marked as fixed. It opens again by itself if a newer version reports it.");
    expect(refreshNeedsYou).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /^Fixed/ }));
    const fixed = await row(/expires_on/);
    expect(fixed).toHaveTextContent(/fixed /);
    fireEvent.click(within(fixed).getByRole("button", { name: "Open again" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: /expires_on/ })).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: /^Open\d/ }));
    fireEvent.click(within(await row(/expires_on/)).getByRole("button", { name: "Ignore" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: /expires_on/ })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /^Ignored/ }));
    fireEvent.click(within(await row(/expires_on/)).getByRole("button", { name: "Open again" }));
    expect(await screen.findByText("Nothing ignored.")).toBeInTheDocument();
  });

  it("shows only the website's when asked", async () => {
    show();
    await row(/ends_at/);
    fireEvent.click(screen.getByRole("button", { name: "Website" }));
    await waitFor(() => expect(rows()).toEqual([expect.stringMatching(/getBoundingClientRect/)]));
  });
});
