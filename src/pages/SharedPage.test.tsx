import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SharedPage from "./SharedPage";
import { mockShareRpc } from "../mocks/shareMock";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("../supabaseClient", () => ({ supabase: { rpc } }));

const open = (token: string) =>
  render(
    <MemoryRouter initialEntries={[`/s/${token}`]}>
      <Routes>
        <Route path="/s/:token" element={<SharedPage />} />
      </Routes>
    </MemoryRouter>,
  );

describe("SharedPage", () => {
  beforeEach(() => {
    rpc.mockReset().mockImplementation(async (name: string, args: Record<string, unknown>) => mockShareRpc(name, args));
  });

  it("shows a workout with its sets and records", async () => {
    open("demo-workout");
    expect(await screen.findByRole("heading", { name: "Leg day" })).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith("share_open", { p_token: "demo-workout" });
    expect(screen.getByText("92.5 kg × 5")).toBeTruthy();
    expect(screen.getAllByText("New record")).toHaveLength(1);
  });

  it("shows what is left to pay on a part-paid invoice", async () => {
    open("demo-invoice");
    expect(await screen.findByText("To pay")).toBeTruthy();
    expect(screen.getByText("Left to pay").parentElement?.textContent).toContain("70");
  });

  it("is in the language it was sent in, whatever the browser's", async () => {
    const { container } = open("demo-month-ar");
    expect(await screen.findByRole("heading", { name: "شهر Sara" })).toBeTruthy();
    expect(container.querySelector('[dir="rtl"][lang="ar"]')).toBeTruthy();
  });

  it("says when a link is closed, and when it could not load", async () => {
    const first = open("nope");
    expect(await screen.findByText("This page is closed")).toBeTruthy();
    first.unmount();
    rpc.mockResolvedValue({ data: null, error: { message: "down" } });
    open("demo-month");
    expect(await screen.findByText("This page didn't load")).toBeTruthy();
  });
});
