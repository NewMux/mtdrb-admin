import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import { i18nReady } from "../../i18n";
import { mockInvitesRpc } from "../../mocks/invitesMock";
import { DEMO_ACCOUNT_KEY } from "../../mocks/oauthMock";
import { resetDemoPortal } from "../../mocks/portalMock";
import { dropInvite, keepInvite, waitingInvite } from "../../utils/inviteLink";

type User = { id: string; email: string; user_metadata: Record<string, unknown> } | null;
const auth = vi.hoisted(() => ({ user: null as unknown, isLoading: false }));
const answers = vi.hoisted(() => ({ access: null as unknown, session: false, signUpError: null as unknown, offline: false }));
const calls: Array<{ name: string; args?: Record<string, unknown> }> = [];
const api = vi.hoisted(() => ({ signUp: vi.fn(), updateUser: vi.fn(async () => ({ error: null })), signOut: vi.fn(async () => ({ error: null })) }));

vi.mock("../../contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("../../supabaseClient", () => ({
  supabase: {
    rpc: async (name: string, args?: Record<string, unknown>) => {
      calls.push({ name, args });
      if (answers.offline) return { data: null, error: { message: "Failed to fetch" } };
      if (name === "my_staff_access") return { data: answers.access, error: null };
      if (name === "platform_admin_status") return { data: "not_admin", error: null };
      return mockInvitesRpc(name, args, { rows: () => [], persist: () => undefined }) ?? { data: null, error: { message: `no ${name}` } };
    },
    auth: api,
  },
}));

import Invite from "../Invite";

const Elsewhere = () => {
  const { pathname, state } = useLocation();
  return <p>went to {pathname}{(state as { from?: { pathname: string } } | null)?.from ? ` from ${(state as { from: { pathname: string } }).from.pathname}` : ""}</p>;
};
/** `account` is the demo's name for who is signed in; none is signed out. */
const open = (code: string, account?: "customer" | "free" | "new_customer" | "no_business", meta: Record<string, unknown> = {}) => {
  sessionStorage.setItem("mock_logged_in", account ? "true" : "false");
  if (account) sessionStorage.setItem(DEMO_ACCOUNT_KEY, account);
  auth.user = account ? ({ id: "u1", email: "rana@example.com", user_metadata: meta } satisfies User) : null;
  return render(
    <MemoryRouter initialEntries={[`/j/${code}`]}>
      <Routes>
        <Route path="/j" element={<Invite />} />
        <Route path="/j/:code" element={<Invite />} />
        <Route path="*" element={<Elsewhere />} />
      </Routes>
    </MemoryRouter>,
  );
};
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const used = () => calls.filter((c) => c.name === "invite_use").length;

beforeEach(async () => {
  await i18nReady;
  calls.length = 0;
  // What an earlier test dealt with is remembered for the tab.
  for (const code of ["MEMBER22", "GYMLNK22", "FRNDDAYS", "SARAGO22"]) keepInvite(code);
  localStorage.clear();
  sessionStorage.clear();
  resetDemoPortal();
  Object.assign(answers, { access: null, session: false, signUpError: null, offline: false });
  api.signUp.mockReset().mockImplementation(async () => ({ data: { user: {}, session: answers.session ? {} : null }, error: answers.signUpError }));
  api.updateUser.mockClear();
});

describe("an invite, signed out", () => {
  it("makes the account the invite is for, and says what to do next", async () => {
    open("GYML-NK22");
    expect(await screen.findByRole("heading", { level: 1, name: "Connect with Pulse Fitness Club" })).toBeInTheDocument();
    expect(screen.getByText(/Use the address Pulse Fitness Club has for you/)).toBeInTheDocument();
    type("First name", "Rana");
    type("Email", " rana@example.com ");
    type("Password", "short");
    press("Create my account");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(api.signUp).not.toHaveBeenCalled();
    type("Password", "Correct-Horse-9");
    press("Create my account");
    expect(await screen.findByText(/We sent a link to rana@example.com/)).toBeInTheDocument();
    const [sent] = api.signUp.mock.calls[0] as [{ email: string; options: { data: Record<string, unknown>; emailRedirectTo: string } }];
    expect(sent.email).toBe("rana@example.com");
    // The account carries the code, so the emailed link works on another device.
    expect(sent.options.data).toEqual({ intent: "client", first_name: "Rana", last_name: "", invite_code: "GYMLNK22" });
    expect(sent.options.emailRedirectTo).toMatch(/\/welcome$/);
  });

  it("goes on at once when there is nothing to confirm", async () => {
    answers.session = true;
    open("FRND-DAYS");
    expect(await screen.findByRole("heading", { level: 1, name: "A friend gives you 14 days free" })).toBeInTheDocument();
    type("First name", "Rana");
    type("Email", "rana@example.com");
    type("Password", "Correct-Horse-9");
    press("Create my account");
    expect(await screen.findByText("went to /welcome")).toBeInTheDocument();
  });

  it("comes back after signing in", async () => {
    open("MEMB-ER22");
    fireEvent.click(await screen.findByRole("link", { name: "Sign in" }));
    expect(await screen.findByText("went to /login from /j/MEMB-ER22")).toBeInTheDocument();
    expect(waitingInvite(null)).toBe("MEMBER22");
    dropInvite("MEMBER22");
  });

  it("counts a visit once a day, and asks again for a code nobody has", async () => {
    const first = open("NOBODY22");
    expect(await screen.findByRole("heading", { level: 1, name: "We can't find this invite" })).toBeInTheDocument();
    type("Code", "gymlnk22");
    press("Continue");
    expect(await screen.findByRole("heading", { level: 1, name: "Connect with Pulse Fitness Club" })).toBeInTheDocument();
    expect(calls.filter((c) => c.name === "invite_open").map((c) => c.args)).toEqual([
      { p_code: "NOBODY22", p_count: true }, { p_code: "GYMLNK22", p_count: true },
    ]);
    first.unmount();
    open("GYML-NK22");
    await screen.findByRole("heading", { level: 1, name: "Connect with Pulse Fitness Club" });
    expect(calls.filter((c) => c.name === "invite_open").at(-1)?.args).toEqual({ p_code: "GYMLNK22", p_count: false });
  });

  it("says a used invite was used, and a community is in the app", async () => {
    const view = open("MEMB-ERUS");
    expect(await screen.findByRole("heading", { level: 1, name: "This invite has been used" })).toBeInTheDocument();
    view.unmount();
    open("CLUB-RUN2");
    expect(await screen.findByRole("heading", { level: 1, name: "Join Seef Run Club" })).toBeInTheDocument();
    expect(screen.getByText("Manama · 48 members")).toBeInTheDocument();
    expect(screen.queryByLabelText("Password")).not.toBeInTheDocument();
  });

  it("offers to try again without a connection", async () => {
    answers.offline = true;
    open("GYML-NK22");
    expect(await screen.findByRole("heading", { level: 1, name: "The invite didn't open" })).toBeInTheDocument();
    answers.offline = false;
    press("Try again");
    expect(await screen.findByRole("heading", { level: 1, name: "Connect with Pulse Fitness Club" })).toBeInTheDocument();
  });
});

describe("an invite, signed in", () => {
  it("connects only when asked: the browser may be shared", async () => {
    keepInvite("MEMBER22");
    open("MEMB-ER22", "new_customer");
    expect(await screen.findByText(/Signed in as rana@example.com/)).toBeInTheDocument();
    expect(used()).toBe(0);
    press("Connect to Pulse Fitness Club");
    expect(await screen.findByRole("heading", { level: 1, name: "You're connected to Pulse Fitness Club" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open my account" })).toHaveAttribute("href", "/me/memberships");
    expect(waitingInvite(null)).toBeNull();
  });

  it("goes through by itself for the account made with this code, once", async () => {
    open("MEMB-ER22", "new_customer", { invite_code: "MEMBER22" });
    expect(await screen.findByRole("heading", { level: 1, name: "You're connected to Pulse Fitness Club" })).toBeInTheDocument();
    expect(used()).toBe(1);
    expect(api.updateUser).toHaveBeenCalledWith({ data: { invite_code: null } });
    // The account in this tab still carries the code; nothing goes back to it.
    expect(waitingInvite(auth.user as User)).toBeNull();
  });

  it("lets somebody with another address say who they are", async () => {
    open("GYML-NK22", "new_customer", { first_name: "Rana" });
    press(await screen.findByRole("button", { name: "Connect to Pulse Fitness Club" }).then((b) => b.textContent as string));
    expect(await screen.findByRole("heading", { level: 2, name: "Tell Pulse Fitness Club who you are" })).toBeInTheDocument();
    expect(screen.getByLabelText("First name")).toHaveValue("Rana");
    type("First name", " ");
    press("Send");
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter your first name.");
    type("First name", "Rana");
    type("Phone", "3300 1122");
    press("Send");
    expect(await screen.findByRole("heading", { level: 1, name: "Pulse Fitness Club has your request" })).toBeInTheDocument();
    expect(calls.find((c) => c.name === "invite_ask")?.args).toEqual({ p_code: "GYMLNK22", p_first_name: "Rana", p_last_name: "", p_phone: "3300 1122" });
  });

  it("starts a friend's days, or keeps them for somebody whose tracker is open", async () => {
    const view = open("FRND-DAYS", "new_customer");
    fireEvent.click(await screen.findByRole("button", { name: "Start my 14 free days" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Your 14 free days have started" })).toBeInTheDocument();
    view.unmount();
    open("FRND-DAYS", "customer");
    fireEvent.click(await screen.findByRole("button", { name: "Start my 14 free days" }));
    expect(await screen.findByRole("heading", { level: 1, name: "14 free days are saved for you" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open my account" })).toHaveAttribute("href", "/me/account");
  });

  it("does nothing with a work account", async () => {
    answers.access = { kind: "gym", role: "admin" };
    open("MEMB-ER22", "customer", { invite_code: "MEMBER22" });
    expect(await screen.findByTestId("invite-work")).toHaveTextContent("rana@example.com");
    expect(screen.getByRole("button", { name: "Use another account" })).toBeInTheDocument();
    expect(used()).toBe(0);
  });

  it("says why it is refused for good, and lets go of it", async () => {
    open("SARA-GO22", "customer");
    expect(await screen.findByRole("heading", { level: 1, name: "This is your own invite" })).toBeInTheDocument();
    expect(waitingInvite({ user_metadata: { invite_code: "SARAGO22" } })).toBeNull();
  });
});
