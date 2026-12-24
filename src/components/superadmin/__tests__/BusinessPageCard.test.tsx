import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

// The card, the API wrappers and the demo backend together: the stand-in refuses what the
// database refuses (supabase/tests/growth_loops_and_app_errors.test.sql).
vi.mock("../../../supabaseClient", () => ({
  supabase: {
    rpc: async (name: string, args?: Record<string, unknown>) =>
      (await import("../../../mocks/platformAdminMock")).mockPlatformRpc(name, args),
  },
}));
vi.mock("react-hot-toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import BusinessPageCard from "../BusinessPageCard";
import HeldNamesPanel from "../HeldNamesPanel";
import { mockPlatformRpc } from "../../../mocks/platformAdminMock";

const names = () => (mockPlatformRpc("platform_page", { p_tenant_id: "demo-t-8" })?.data as { names: Array<{ handle: string; is_current: boolean }> }).names;
const onChanged = vi.fn();
const show = (id = "demo-t-8", name = "Al Noor Fitness") => render(<MemoryRouter><BusinessPageCard business={{ id, name }} onChanged={onChanged} /></MemoryRouter>);
const dialog = () => screen.getByRole("dialog");
const type = (label: RegExp, value: string) => fireEvent.change(within(dialog()).getByLabelText(label), { target: { value } });

beforeEach(() => vi.clearAllMocks());

describe("a business's public page, for the owner", () => {
  it("shows whether it opens, how it does and every name that opens it", async () => {
    show();
    const card = await screen.findByRole("region", { name: "Public page" });
    expect(await within(card).findByText("Open to everyone")).toBeInTheDocument();
    const current = names()[0].handle;
    expect(within(card).getByRole("link", { name: /^Open the page/ })).toHaveAttribute("href", expect.stringMatching(new RegExp(`/go/${current}$`)));
    expect(card).toHaveTextContent(/Last 30 days: \d+ visits, \d+ presses on WhatsApp, Instagram or a map, \d+ enquiries\./);
    const list = within(card).getByRole("list", { name: "Names of the page" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(list).toHaveTextContent("The one it uses");
    expect(list).toHaveTextContent("An earlier one, which still opens the page");
  });

  it("says why a page does not open", async () => {
    show("demo-t-2", "Somebody new");
    expect(await screen.findByText("No page yet")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Open the page/ })).toBeNull();
  });

  it("gives it another name, tidied as it is typed, and keeps the old ones", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Change the name" }));
    const old = names()[0].handle;
    const save = within(dialog()).getByRole("button", { name: "Change it" });
    type(/New name/, "Al Noor  Seef!");
    expect(dialog()).toHaveTextContent(/\/go\/al-noor-seef/);
    expect(save).toBeDisabled();
    type(/Reason/, "They asked for it");
    expect(save).toBeEnabled();

    // Another business's name is refused in the dialog.
    type(/New name/, (mockPlatformRpc("platform_page", { p_tenant_id: "demo-t-9" })?.data as { handle: string }).handle);
    fireEvent.click(save);
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("Another business has this name. Take it away there first.");

    type(/New name/, "al-noor-seef");
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(names()[0]).toMatchObject({ handle: "al-noor-seef", is_current: true });
    expect(names().map((n) => n.handle)).toContain(old);
  });

  it("takes a name away for good, until it is let go, also from the list of all of them", async () => {
    const view = show();
    const row = (await screen.findByText(/\/go\/al-noor-seef$/)).closest("li") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "Take away" }));
    expect(dialog()).toHaveTextContent("nobody can choose it until you let it go");
    type(/Reason/, "It is somebody else's name");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Take it away" }));
    expect(await screen.findByText(/Taken away .*: It is somebody else's name/)).toBeInTheDocument();
    expect(names().map((n) => n.handle)).not.toContain("al-noor-seef");
    expect(names()[0].is_current).toBe(true);
    view.unmount();

    render(<MemoryRouter><HeldNamesPanel /></MemoryRouter>);
    const held = (await screen.findByRole("heading", { name: /\/go\/al-noor-seef$/ })).closest("li") as HTMLElement;
    expect(within(held).getByRole("link", { name: "Al Noor Fitness" })).toHaveAttribute("href", "/superadmin/tenants/demo-t-8");
    fireEvent.click(within(held).getByRole("button", { name: "Let it go" }));
    type(/Reason/, "Settled between them");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Let it go" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: /\/go\/al-noor-seef$/ })).toBeNull());
    expect(screen.getByRole("heading", { name: /\/go\/gold-gym$/ })).toBeInTheDocument();
  });
});
