import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const h = vi.hoisted(() => ({ status: "active", kind: "gym", unfinished: true, asked: 0 }));

vi.mock("react-i18next", async (original) => ({
  ...(await original<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string, options?: { returnObjects?: boolean }) => (options?.returnObjects ? [] : key) }),
}));
vi.mock("../supabaseClient", () => ({
  IS_MOCK_MODE: false,
  supabase: { auth: { getUser: async () => ({ data: { user: { id: "u1", user_metadata: {} } } }) } },
}));
const auth = vi.hoisted(() => () => ({ isLoading: false, tenantId: "t1", userMetadata: { role: "admin", business_kind: h.kind } }));
vi.mock("../contexts/auth-context", () => ({ useAuth: auth }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: auth }));
vi.mock("../contexts/SubscriptionContext", () => ({
  useSubscription: () => ({ isLoading: false, subscription: { status: h.status }, refresh: async () => {} }),
}));
vi.mock("../api/onboarding", () => ({
  needsGymOnboarding: async () => {
    h.asked += 1;
    return h.unfinished;
  },
}));

import Subscribe from "./Subscribe";

function open(state?: unknown) {
  render(
    <MemoryRouter initialEntries={[{ pathname: "/subscribe", state }]}>
      <Routes>
        <Route path="/subscribe" element={<Subscribe />} />
        <Route path="/onboarding" element={<div>set-up wizard</div>} />
        <Route path="/dashboard" element={<div>dashboard</div>} />
        <Route path="/dashboard/members" element={<div>members</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => Object.assign(h, { status: "active", kind: "gym", unfinished: true, asked: 0 }));

describe("Subscribe once the plan is active", () => {
  it("goes to the set-up wizard when the gym has not been set up", async () => {
    open({ from: { pathname: "/dashboard/members" } });
    expect(await screen.findByText("set-up wizard")).toBeInTheDocument();
  });

  it("goes back to where they were otherwise", async () => {
    h.unfinished = false;
    open({ from: { pathname: "/dashboard/members" } });
    expect(await screen.findByText("members")).toBeInTheDocument();
  });

  it("never asks for a personal trainer's business", async () => {
    h.kind = "trainer";
    open();
    expect(await screen.findByText("dashboard")).toBeInTheDocument();
    expect(h.asked).toBe(0);
  });

  it("stays while there is no active plan", async () => {
    h.status = "expired";
    open();
    expect(await screen.findByText("subscribe.inAppTitle")).toBeInTheDocument();
    expect(h.asked).toBe(0);
  });
});
