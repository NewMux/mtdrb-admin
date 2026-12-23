import { beforeEach, describe, expect, it } from "vitest";
import {
  appInviteLink, codeOfAccount, dropInvite, inviteLink, isAppleMobile, keepInvite, readCode, shortInviteLink, tidyCode, waitingInvite,
} from "./inviteLink";

describe("codes and links", () => {
  it("reads a code however it is typed, and out of a pasted link", () => {
    for (const typed of ["abcd-efgh", " ABCD EFGH ", "AbCd_EfGh", "https://mtdrb.net/j/ABCD-EFGH", "mtdrb.net/j/abcd-efgh?utm_source=whatsapp", "mtdrbgo://j/ABCD-EFGH#x"]) {
      expect(tidyCode(typed), typed).toBe("ABCDEFGH");
    }
    expect(tidyCode("")).toBe("");
    expect(tidyCode("x".repeat(80))).toHaveLength(24);
  });
  it("writes it the way people read it out", () => {
    expect(readCode("abcdefgh")).toBe("ABCD-EFGH");
    expect(readCode("abc")).toBe("ABC");
    expect(inviteLink("abcdefgh")).toBe(`${window.location.origin}/j/ABCD-EFGH`);
    expect(shortInviteLink("abcdefgh")).not.toMatch(/^https?:/);
    expect(appInviteLink("abcdefgh")).toBe("mtdrbgo://j/ABCD-EFGH");
  });
  it("knows which devices can have the app", () => {
    expect(isAppleMobile({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)", maxTouchPoints: 5 })).toBe(true);
    expect(isAppleMobile({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 5 })).toBe(true);
    expect(isAppleMobile({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", maxTouchPoints: 0 })).toBe(false);
    expect(isAppleMobile({ userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9)", maxTouchPoints: 5 })).toBe(false);
  });
});

describe("the invite somebody is in the middle of", () => {
  beforeEach(() => localStorage.clear());

  it("waits a day in this browser", () => {
    keepInvite("wait-aaaa", 1_000);
    expect(waitingInvite(null, 2_000)).toBe("WAITAAAA");
    expect(waitingInvite(null, 1_000 + 86_400_000)).toBeNull();
    expect(waitingInvite(null, 0)).toBeNull();
  });
  it("is over once it was dealt with, and can be asked for again", () => {
    keepInvite("wait-bbbb");
    dropInvite("WAIT-BBBB");
    expect(waitingInvite(null)).toBeNull();
    keepInvite("wait-bbbb");
    expect(waitingInvite(null)).toBe("WAITBBBB");
  });
  it("comes from the account when that was made for one", () => {
    const account = { user_metadata: { invite_code: "MADE-FORX" } };
    keepInvite("wait-cccc");
    expect(codeOfAccount(account)).toBe("MADEFORX");
    expect(waitingInvite(account)).toBe("MADEFORX");
    dropInvite("MADEFORX");
    // The account still says so until Supabase has saved the change.
    expect(codeOfAccount(account)).toBeNull();
    expect(waitingInvite(account)).toBeNull();
    for (const metadata of [undefined, {}, { invite_code: null }, { invite_code: 7 }, { invite_code: " " }]) expect(codeOfAccount({ user_metadata: metadata })).toBeNull();
  });
  it("ignores what is not ours", () => {
    for (const saved of ["{", "7", '{"code":7,"at":1}', '{"code":"ABCD"}', "null"]) {
      localStorage.setItem("mtdrb.invite", saved);
      expect(waitingInvite(null, 2), saved).toBeNull();
    }
  });
});
