import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../../../i18n";
import SecondStepGate from "../SecondStepGate";

const h = vi.hoisted(() => ({
  listener: null as null | ((event: string, session: unknown) => void),
  verify: vi.fn(),
}));
vi.mock("../../../supabaseClient", () => ({
  supabase: {
    auth: {
      onAuthStateChange: (cb: (e: string, s: unknown) => void) => {
        h.listener = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
      signOut: vi.fn(),
      mfa: {
        listFactors: async () => ({ data: { totp: [{ id: "f1" }] }, error: null }),
        challengeAndVerify: h.verify,
      },
    },
  },
}));

const session = (aal: string, status: string) => ({
  access_token: `x.${btoa(JSON.stringify({ aal }))}.y`,
  user: { factors: [{ id: "f1", factor_type: "totp", status }] },
});
const open = (path: string, value: unknown) => {
  render(
    <MemoryRouter initialEntries={[path]}>
      <SecondStepGate>
        <p>the page</p>
      </SecondStepGate>
    </MemoryRouter>,
  );
  act(() => h.listener?.("SIGNED_IN", value));
};

describe("SecondStepGate", () => {
  beforeEach(() => h.verify.mockReset());

  it("stays out of the way without two-step sign-in, or once the code was given", () => {
    open("/dashboard", session("aal1", "unverified"));
    expect(screen.getByText("the page")).toBeInTheDocument();
    act(() => h.listener?.("TOKEN_REFRESHED", session("aal2", "verified")));
    expect(screen.getByText("the page")).toBeInTheDocument();
    act(() => h.listener?.("SIGNED_OUT", null));
    expect(screen.getByText("the page")).toBeInTheDocument();
  });

  it.each(["/dashboard", "/oauth/consent", "/reset-password", "/welcome"])(
    "replaces %s until the code is right",
    async (path) => {
      open(path, session("aal1", "verified"));
      expect(screen.queryByText("the page")).toBeNull();
      const type = (v: string) =>
        fireEvent.change(screen.getByRole("textbox"), { target: { value: v } });

      h.verify.mockResolvedValueOnce({ error: { message: "Invalid TOTP code entered" } });
      type("111 111");
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("isn't right");
      expect(h.verify).toHaveBeenCalledWith({ factorId: "f1", code: "111111" });

      h.verify.mockImplementationOnce(async () => {
        h.listener?.("MFA_CHALLENGE_VERIFIED", session("aal2", "verified"));
        return { error: null };
      });
      type("123456");
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      expect(await screen.findByText("the page")).toBeInTheDocument();
    },
  );

  it.each(["/", "/s/abc", "/privacy", "/superadmin"])("leaves %s open", (path) => {
    open(path, session("aal1", "verified"));
    expect(screen.getByText("the page")).toBeInTheDocument();
  });
});
