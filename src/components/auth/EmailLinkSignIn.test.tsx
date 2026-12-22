import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n, { i18nReady } from "../../i18n";
import type { CaptchaState } from "../../hooks/useCaptcha";

const signInWithOtp = vi.fn();
vi.mock("../../supabaseClient", () => ({ supabase: { auth: { signInWithOtp: (...a: unknown[]) => signInWithOtp(...a) } } }));
import EmailLinkSignIn from "./EmailLinkSignIn";

const captcha = { token: "captcha-token", pending: false, reset: vi.fn() } as unknown as CaptchaState;
const registerFailure = vi.fn();
const show = (email: string) =>
  render(<EmailLinkSignIn email={email} captcha={captcha} isLocked={false} registerFailure={registerFailure} />);
const send = () => fireEvent.click(screen.getByRole("button", { name: "Email me a sign-in link" }));

beforeEach(async () => {
  signInWithOtp.mockReset();
  registerFailure.mockReset();
  await i18nReady;
  await i18n.changeLanguage("en");
});

describe("EmailLinkSignIn", () => {
  it("asks for a link that opens /me and never makes an account", async () => {
    signInWithOtp.mockResolvedValue({ error: null });
    show(" rana@example.com ");
    send();
    expect(await screen.findByRole("status")).toHaveTextContent("rana@example.com");
    expect(signInWithOtp).toHaveBeenCalledWith({
      email: "rana@example.com",
      options: expect.objectContaining({ shouldCreateUser: false, captchaToken: "captcha-token", emailRedirectTo: expect.stringMatching(/\/me$/) }),
    });
  });

  it("says the same when nobody has the address, so it can't be used to find out who does", async () => {
    signInWithOtp.mockResolvedValue({ error: { code: "otp_disabled", message: "Signups not allowed for otp" } });
    show("nobody@example.com");
    send();
    expect(await screen.findByRole("status")).toHaveTextContent("If nobody@example.com has an account");
    expect(registerFailure).not.toHaveBeenCalled();
  });

  it("says the same for a second request within the minute, which only a real address is refused", async () => {
    signInWithOtp.mockResolvedValue({
      error: { code: "over_email_send_rate_limit", message: "For security purposes, you can only request this after 42 seconds." },
    });
    show("rana@example.com");
    send();
    expect(await screen.findByRole("status")).toHaveTextContent("If rana@example.com has an account");
    expect(registerFailure).not.toHaveBeenCalled();
  });

  it("counts any other refusal as a failed attempt", async () => {
    signInWithOtp.mockResolvedValue({ error: { message: "rate limit" } });
    show("rana@example.com");
    send();
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be sent");
    expect(registerFailure).toHaveBeenCalledTimes(1);
  });

  it("needs an address first", () => {
    show("");
    send();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter your email above first.");
    expect(signInWithOtp).not.toHaveBeenCalled();
  });
});
