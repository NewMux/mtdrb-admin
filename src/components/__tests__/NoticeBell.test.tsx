import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import NoticeBell from "../NoticeBell";
import { staffNoticeLink } from "../../utils/noticeLinks";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("../../supabaseClient", () => ({ supabase: { rpc } }));
vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));

const notice = (id: string, over: Record<string, unknown> = {}) => ({
  id, kind: "lead", title: `Title ${id}`, body: `Body ${id}`, member_name: null, about: {}, at: "2026-12-22T15:00:00Z", read: false, ...over,
});
let items: Record<string, unknown>[] = [];
const show = (waiting?: React.ComponentProps<typeof NoticeBell>["waiting"]) =>
  render(
    <MemoryRouter>
      <NoticeBell side="business" linkFor={staffNoticeLink} timeZone="Asia/Bahrain" buttonClassName="" waiting={waiting} />
    </MemoryRouter>,
  );
const bell = () => screen.getByRole("button", { expanded: false });

beforeEach(() => {
  items = [notice("a"), notice("b", { kind: "client_linked", member_name: "Sara Ali", read: true }), notice("c", { kind: "join_request" })];
  rpc.mockReset();
  rpc.mockImplementation(async (name: string) => (name === "my_notices" ? { data: { unread: 2, items }, error: null } : { data: null, error: null }));
});

describe("the bell", () => {
  it("counts what is new, and lists it with where it leads", async () => {
    show();
    await waitFor(() => expect(bell()).toHaveTextContent("2"));
    fireEvent.click(bell());
    expect(screen.getByRole("link", { name: /Title a/ })).toHaveAttribute("href", "/dashboard/leads");
    expect(screen.getByRole("link", { name: /Title b/ })).toHaveAttribute("href", "/dashboard/members?search=Sara%20Ali");
    expect(screen.getByText(/6:00/, { selector: "li:first-child *" })).toBeInTheDocument();
  });

  it("marks one read when it is opened, and asks again", async () => {
    show();
    await waitFor(() => expect(bell()).toHaveTextContent("2"));
    fireEvent.click(bell());
    items = items.map((n) => ({ ...n, read: true }));
    await act(async () => fireEvent.click(screen.getByRole("link", { name: /Title a/ })));
    expect(rpc).toHaveBeenCalledWith("my_notices_read", { p_ids: ["a"], p_side: "business" });
    expect(rpc).toHaveBeenCalledWith("my_notices", expect.objectContaining({ p_side: "business" }));
    await waitFor(() => expect(bell()).not.toHaveTextContent("2"));
  });

  it("says requests once: in the lines above, not again as notices", async () => {
    show({ count: 3, label: "3 waiting", kinds: ["join_request"], lines: [{ id: "j", title: "3 people asked to join", hint: "Answer", to: "/dashboard/members?tab=requests" }] });
    await waitFor(() => expect(bell()).toHaveTextContent("4"));
    fireEvent.click(bell());
    expect(screen.getByRole("link", { name: /3 people asked to join/ })).toBeInTheDocument();
    expect(screen.queryByText("Title c")).toBeNull();
  });

  it("says so when there is nothing", async () => {
    items = [];
    show();
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    fireEvent.click(bell());
    expect(screen.queryByRole("list")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(bell()).toBeInTheDocument());
  });
});
