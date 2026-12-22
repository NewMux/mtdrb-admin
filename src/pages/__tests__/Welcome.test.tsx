import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import "../../i18n";

// /welcome against stand-ins for the account, its membership and the two
// business-making database functions.

const h = vi.hoisted(() => ({
  metadata: {} as Record<string, unknown>,
  membership: null as { tenant_id: string } | null,
  platformStatus: "not_admin",
  rpc: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("../../supabaseClient", () => {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.order = () => chain;
  chain.limit = () => chain;
  chain.maybeSingle = async () => ({ data: h.membership, error: null });
  return {
    supabase: {
      auth: { getUser: async () => ({ data: { user: { id: "u1", user_metadata: h.metadata } }, error: null }) },
      from: () => chain,
      rpc: (...args: unknown[]) => h.rpc(...args),
    },
  };
});
vi.mock("../../api/platformAdmin", () => ({ fetchPlatformAdminStatus: async () => h.platformStatus }));
vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => ({ signOut: h.signOut }) }));

import Welcome from "../Welcome";

const open = () =>
  render(
    <MemoryRouter initialEntries={["/welcome"]}>
      <Routes>
        <Route path="/welcome" element={<Welcome />} />
        <Route path="/subscribe" element={<div>subscribe page</div>} />
        <Route path="/superadmin" element={<div>owner console</div>} />
        <Route path="/login" element={<div>login page</div>} />
      </Routes>
    </MemoryRouter>,
  );

const calls = (name: string) => h.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  h.metadata = {};
  h.membership = null;
  h.platformStatus = "not_admin";
  h.rpc.mockReset();
  h.rpc.mockResolvedValue({ data: "new-tenant", error: null });
  h.signOut.mockReset();
});

describe("Welcome", () => {
  it("sends a customer's MTDRB Go account to its own area, and makes nothing", async () => {
    h.metadata = { intent: "client", first_name: "Sara" };
    open();
    expect(await screen.findByRole("heading", { name: "This is an MTDRB Go account" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open my account" })).toHaveAttribute("href", "/me");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(h.signOut).toHaveBeenCalled();
    expect(calls("create_tenant_with_membership")).toHaveLength(0);
    expect(calls("create_trainer_workspace")).toHaveLength(0);
  });

  it("makes the trainer's business from the sign-up, in the chosen country", async () => {
    h.metadata = { intent: "trainer", name: "Sara Haddad", country: "BH" };
    open();
    expect(await screen.findByText("subscribe page")).toBeInTheDocument();
    expect(calls("create_trainer_workspace")).toEqual([
      [
        "create_trainer_workspace",
        { p_display_name: "Sara Haddad", p_specialties: [], p_country: "BH", p_currency: "BHD", p_timezone: "Asia/Bahrain" },
      ],
    ]);
    expect(calls("create_tenant_with_membership")).toHaveLength(0);
  });

  it("asks a trainer who signed up in the app for what the app asks, then makes it", async () => {
    h.metadata = { intent: "trainer", first_name: "Sara", last_name: "Haddad" };
    open();
    expect(await screen.findByRole("heading", { name: "Your coaching business" })).toBeInTheDocument();
    expect(screen.getByLabelText("Your name or business name")).toHaveValue("Sara Haddad");

    fireEvent.change(screen.getByLabelText("Where you coach"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Create my business" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose the country you coach in.");
    expect(calls("create_trainer_workspace")).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("Where you coach"), { target: { value: "SA" } });
    expect(screen.getByText(/Time zone: Asia\/Riyadh/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create my business" }));
    expect(await screen.findByText("subscribe page")).toBeInTheDocument();
    expect(calls("create_trainer_workspace")[0][1]).toMatchObject({ p_country: "SA", p_currency: "SAR" });
  });

  it("asks an account that says neither, instead of giving it a gym", async () => {
    open();
    expect(await screen.findByRole("heading", { name: "Set up your business" })).toBeInTheDocument();
    expect(calls("create_tenant_with_membership")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /A gym/ }));
    fireEvent.click(screen.getByRole("button", { name: "Create my gym" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Gym Name"), { target: { value: "Iron House" } });
    fireEvent.click(screen.getByRole("button", { name: "Create my gym" }));
    expect(await screen.findByText("subscribe page")).toBeInTheDocument();
    expect(calls("create_tenant_with_membership")[0][1]).toMatchObject({ p_tenant_name: "Iron House" });
  });

  it("sends the platform owner to the console", async () => {
    h.platformStatus = "ok";
    open();
    expect(await screen.findByText("owner console")).toBeInTheDocument();
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("carries an account that already has a business on to it", async () => {
    h.metadata = { intent: "client" };
    h.membership = { tenant_id: "t1" };
    open();
    expect(await screen.findByText("subscribe page")).toBeInTheDocument();
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("still makes a gym sign-up's gym as before", async () => {
    h.metadata = { gym_name: "Iron House" };
    open();
    expect(await screen.findByText("subscribe page")).toBeInTheDocument();
    await waitFor(() => expect(calls("create_tenant_with_membership")).toHaveLength(1));
    expect(calls("create_trainer_workspace")).toHaveLength(0);
  });
});
