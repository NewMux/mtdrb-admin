import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { buildChecklist, type ChecklistItem } from "../../../utils/setupChecklist";

const h = vi.hoisted(() => ({
  items: null as ChecklistItem[] | null,
  tenantId: "t1" as string | null,
  role: "admin",
  kind: "gym",
}));
const progress = {
  configured: true, logo: false, plans: 0, team: 0, members: 0, classes: 0, checkIns: 0, listed: false, invoices: 0,
};

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k: string, o?: Record<string, unknown>) => (o ? `${k} ${JSON.stringify(o)}` : k) }),
}));
const auth = vi.hoisted(() => () => ({ tenantId: h.tenantId, userMetadata: { role: h.role, business_kind: h.kind } }));
vi.mock("../../../contexts/auth-context", () => ({ useAuth: auth }));
vi.mock("../../../contexts/AuthContext", () => ({ useAuth: auth }));
vi.mock("../../../hooks/useSetupProgress", () => ({ useSetupProgress: () => ({ items: h.items }) }));

import SetupChecklist from "../SetupChecklist";

const show = () =>
  render(
    <MemoryRouter>
      <SetupChecklist />
    </MemoryRouter>,
  );

beforeEach(() => {
  window.localStorage.clear();
  h.tenantId = "t1";
  h.role = "admin";
  h.kind = "gym";
  h.items = buildChecklist(progress);
});

describe("SetupChecklist", () => {
  it("shows progress and links each open step to where it is done", () => {
    show();
    expect(screen.getByText(/setupChecklist.progress/)).toHaveTextContent('{"done":1,"total":9}');
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    expect(screen.getByRole("link", { name: /items.member.title/ })).toHaveAttribute("href", "/dashboard/members");
  });

  it("lists only what is left to do", () => {
    show();
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
    expect(screen.queryByText(/items.configure.title/)).toBeNull();
  });

  it("is for the admin only", () => {
    h.role = "employee";
    expect(show().container).toBeEmptyDOMElement();
  });

  it("leads back to the wizard, which a personal trainer doesn't have", () => {
    const gym = show();
    expect(screen.getByRole("link", { name: "setupChecklist.openGuide" })).toHaveAttribute("href", "/onboarding");
    gym.unmount();
    h.kind = "trainer";
    h.items = buildChecklist(progress, "trainer");
    show();
    expect(screen.queryByRole("link", { name: "setupChecklist.openGuide" })).toBeNull();
    expect(screen.getAllByRole("link")).toHaveLength(4);
  });

  it("renders nothing while the data is loading or unreadable", () => {
    h.items = null;
    const { container } = show();
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing once everything is done", () => {
    h.items = buildChecklist({ configured: true, logo: true, plans: 1, team: 1, members: 1, classes: 1, checkIns: 1, listed: true, invoices: 1 });
    const { container } = show();
    expect(container).toBeEmptyDOMElement();
  });

  it("can be dismissed, and stays dismissed for that gym only", () => {
    const first = show();
    fireEvent.click(screen.getByRole("button", { name: "setupChecklist.dismiss" }));
    expect(first.container).toBeEmptyDOMElement();
    first.unmount();

    show();
    expect(screen.queryByRole("progressbar")).toBeNull();

    h.tenantId = "t2";
    render(
      <MemoryRouter>
        <SetupChecklist />
      </MemoryRouter>,
    );
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
  });
});
