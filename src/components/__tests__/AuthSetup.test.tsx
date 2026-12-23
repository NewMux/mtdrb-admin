import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const rpc = vi.fn();
const maybeMembership = vi.fn();
const rows: Record<string, unknown> = {};
let userMetadata: Record<string, unknown> = { gym_name: "Test Gym" };

vi.mock("../../supabaseClient", () => {
  const chain = (table: string, result: () => unknown) => {
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = () => q;
    q.limit = () => Promise.resolve({ error: null });
    q.single = () => Promise.resolve(result());
    q.maybeSingle = () => Promise.resolve(table === "memberships" ? result() : { data: rows[table] ?? null, error: null });
    return q;
  };
  return {
    IS_MOCK_MODE: false,
    supabase: {
      from: (table: string) =>
        table === "tenants"
          ? chain(table, () => ({ error: null }))
          : chain(table, () => maybeMembership()),
      rpc: (...args: unknown[]) => rpc(...args),
      auth: {
        getSession: async () => ({
          data: { session: { expires_at: Math.floor(Date.now() / 1000) + 3600 } },
          error: null,
        }),
        getUser: async () => ({
          data: { user: { id: "u1", user_metadata: userMetadata } },
          error: null,
        }),
        refreshSession: async () => ({ error: null }),
      },
    },
  };
});

import AuthSetup from "../AuthSetup";

const NO_MEMBERSHIP = { data: null, error: null };
const HAS_MEMBERSHIP = { data: { id: "m1", tenant_id: "t1", role: "admin" }, error: null };

function renderAt() {
  return render(
    <MemoryRouter initialEntries={["/dashboard"]}>
      <Routes>
        <Route
          path="/dashboard"
          element={
            <AuthSetup>
              <div>gym dashboard</div>
            </AuthSetup>
          }
        />
        <Route path="/superadmin" element={<div>owner console</div>} />
        <Route path="/welcome" element={<div>business setup</div>} />
        <Route path="/me" element={<div>customer area</div>} />
        <Route path="/onboarding" element={<div>set-up wizard</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

const rpcCalls = (name: string) => rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  rpc.mockReset();
  maybeMembership.mockReset();
  userMetadata = { gym_name: "Test Gym" };
  for (const table of Object.keys(rows)) delete rows[table];
});

describe("AuthSetup and the set-up wizard", () => {
  const paid = { status: "active", plan_tier: "pro" };

  it("sends the admin of a paid gym that was never set up to it", async () => {
    maybeMembership.mockReturnValue(HAS_MEMBERSHIP);
    rows.platform_subscriptions = paid;
    renderAt();
    expect(await screen.findByText("set-up wizard")).toBeInTheDocument();
  });

  it.each([
    ["the gym has been set up", { gym_settings: { metadata: { setup: { onboarded_at: "2026-12-01T00:00:00Z" } } } }, "admin"],
    ["the business is a personal trainer's", { tenants: { kind: "trainer" } }, "admin"],
    ["the person is other staff", {}, "employee"],
  ])("opens the dashboard when %s", async (_label, more, role) => {
    maybeMembership.mockReturnValue({ data: { id: "m1", tenant_id: "t1", role }, error: null });
    Object.assign(rows, { platform_subscriptions: paid }, more);
    renderAt();
    expect(await screen.findByText("gym dashboard")).toBeInTheDocument();
  });
});

describe("AuthSetup platform-owner routing", () => {
  it("sends a membership-less platform admin to the console WITHOUT creating a tenant", async () => {
    maybeMembership.mockReturnValue(NO_MEMBERSHIP);
    rpc.mockImplementation(async (name: string) =>
      name === "platform_admin_status" ? { data: "ok", error: null } : { data: "new-tenant", error: null },
    );
    renderAt();
    expect(await screen.findByText("owner console")).toBeInTheDocument();
    expect(rpcCalls("create_tenant_with_membership")).toHaveLength(0);
  });

  it("also routes an allowlisted admin who still needs MFA", async () => {
    maybeMembership.mockReturnValue(NO_MEMBERSHIP);
    rpc.mockImplementation(async (name: string) =>
      name === "platform_admin_status" ? { data: "mfa_required", error: null } : { data: "x", error: null },
    );
    renderAt();
    expect(await screen.findByText("owner console")).toBeInTheDocument();
    expect(rpcCalls("create_tenant_with_membership")).toHaveLength(0);
  });

  it("still creates a gym for an ordinary new user", async () => {
    maybeMembership.mockReturnValue(NO_MEMBERSHIP);
    rpc.mockImplementation(async (name: string) =>
      name === "platform_admin_status" ? { data: "not_admin", error: null } : { data: "new-tenant", error: null },
    );
    renderAt();
    expect(await screen.findByText("gym dashboard")).toBeInTheDocument();
    expect(rpcCalls("create_tenant_with_membership")).toHaveLength(1);
  });

  it("keeps the old behaviour when the platform check itself fails", async () => {
    maybeMembership.mockReturnValue(NO_MEMBERSHIP);
    rpc.mockImplementation(async (name: string) =>
      name === "platform_admin_status"
        ? { data: null, error: { message: "function does not exist" } }
        : { data: "new-tenant", error: null },
    );
    renderAt();
    expect(await screen.findByText("gym dashboard")).toBeInTheDocument();
    expect(rpcCalls("create_tenant_with_membership")).toHaveLength(1);
  });

  it("does not even ask when the user already has a gym", async () => {
    maybeMembership.mockReturnValue(HAS_MEMBERSHIP);
    renderAt();
    await waitFor(() => expect(screen.getByText("gym dashboard")).toBeInTheDocument());
    expect(rpcCalls("platform_admin_status")).toHaveLength(0);
  });
});

describe("AuthSetup with accounts that didn't sign up here as a gym", () => {
  const notAdmin = async (name: string) =>
    name === "platform_admin_status" ? { data: "not_admin", error: null } : { data: "new-tenant", error: null };

  it.each([
    ["a customer's MTDRB Go account", { intent: "client", first_name: "Sara" }, "customer area"],
    ["a personal trainer without a business yet", { intent: "trainer", first_name: "Sara" }, "business setup"],
    ["an account that says neither", {}, "business setup"],
  ])("sends %s to its own page and makes no gym for it", async (_label, metadata, landing) => {
    userMetadata = metadata;
    maybeMembership.mockReturnValue(NO_MEMBERSHIP);
    rpc.mockImplementation(notAdmin);
    renderAt();
    expect(await screen.findByText(landing)).toBeInTheDocument();
    expect(rpcCalls("create_tenant_with_membership")).toHaveLength(0);
    expect(rpcCalls("create_trainer_workspace")).toHaveLength(0);
  });

  it("lets such an account in once it has a business", async () => {
    userMetadata = { intent: "trainer" };
    maybeMembership.mockReturnValue(HAS_MEMBERSHIP);
    renderAt();
    expect(await screen.findByText("gym dashboard")).toBeInTheDocument();
  });
});
