import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const h = vi.hoisted(() => ({ kind: undefined as string | undefined }));
vi.mock("../../../contexts/AuthContext", () => ({
  useAuth: () => ({ userMetadata: h.kind ? { business_kind: h.kind } : null }),
}));

import GymOnly from "../GymOnly";

const open = () =>
  render(
    <MemoryRouter initialEntries={["/dashboard/pos"]}>
      <Routes>
        <Route path="/dashboard" element={<div>dashboard</div>} />
        <Route path="/dashboard/pos" element={<GymOnly><div>point of sale</div></GymOnly>} />
      </Routes>
    </MemoryRouter>,
  );

describe("GymOnly", () => {
  it("shows a gym its page", () => {
    h.kind = "gym";
    open();
    expect(screen.getByText("point of sale")).toBeInTheDocument();
  });

  it("treats a business whose kind isn't loaded yet as a gym", () => {
    h.kind = undefined;
    open();
    expect(screen.getByText("point of sale")).toBeInTheDocument();
  });

  it("sends a personal trainer's business to the dashboard, as MTDRB Go has no such page for it", () => {
    h.kind = "trainer";
    open();
    expect(screen.getByText("dashboard")).toBeInTheDocument();
    expect(screen.queryByText("point of sale")).toBeNull();
  });
});
