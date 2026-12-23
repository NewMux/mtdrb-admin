import { describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("../supabaseClient", () => ({ supabase: { rpc: (...args: unknown[]) => rpc(...args) } }));

import {
  acceptInvite, askBusiness, inviteErrorKey, isFinal, openInvite, parseBusinessInvite, parseInvite, parseInviteResult, parseMyFriends, parseRequestMatches,
} from "./invites";
import { RefusedError } from "./rpc";

const answer = (data: unknown, error: unknown = null) => rpc.mockResolvedValueOnce({ data, error });

describe("what a code is", () => {
  it("reads each kind", () => {
    expect(parseInvite({ kind: "member", state: "open", business: "Alpha", business_kind: "trainer", logo_path: "l/a.png", cover_path: null }))
      .toMatchObject({ kind: "member", state: "open", name: "Alpha", businessKind: "trainer", logoPath: "l/a.png", coverPath: null });
    expect(parseInvite({ kind: "community", state: "yours", name: "Run club", city: "Manama", members: 41 }))
      .toMatchObject({ kind: "community", state: "yours", name: "Run club", city: "Manama", members: 41 });
    expect(parseInvite({ kind: "friend", state: "own", days: 14 })).toMatchObject({ kind: "friend", state: "own", days: 14, name: "" });
  });
  it("is nothing for a code nobody has, and closed for a state it does not know", () => {
    for (const nothing of [null, undefined, [], "x", {}, { kind: "gift", state: "open" }]) expect(parseInvite(nothing)).toBeNull();
    expect(parseInvite({ kind: "business", state: "resting", business: "Alpha" })?.state).toBe("closed");
  });
  it("counts only when asked to", async () => {
    answer(null);
    expect(await openInvite("ABCD", false)).toBeNull();
    expect(rpc).toHaveBeenLastCalledWith("invite_open", { p_code: "ABCD", p_count: false });
  });
});

describe("using one", () => {
  it("says what happened", async () => {
    answer({ kind: "business", result: "unmatched", member_id: null, tenant_name: "Alpha", tenant_kind: "gym" });
    expect(await acceptInvite("ABCD")).toEqual({ result: "unmatched", name: "Alpha", days: 0, until: null });
    answer({ kind: "business", result: "asked", tenant_name: "Alpha" });
    expect((await askBusiness("ABCD", { firstName: "Sara", lastName: "", phone: "" })).result).toBe("asked");
    expect(rpc).toHaveBeenLastCalledWith("invite_ask", { p_code: "ABCD", p_first_name: "Sara", p_last_name: "", p_phone: null });
    expect(parseInviteResult({ kind: "friend", result: "started", days: 14, until: "2027-01-01T00:00:00Z" })).toMatchObject({ days: 14, until: "2027-01-01T00:00:00Z" });
    expect(parseInviteResult({ kind: "community", result: "joined", name: "Run club" }).name).toBe("Run club");
    expect(() => parseInviteResult(null)).toThrow();
  });

  it("tells the refusals apart by their hint, then by their sentence", async () => {
    const refusals: Array<[string, string | null, string]> = [
      ["This link is not in use any more", "link_closed", "link_closed"],
      ["This is your own invite. Send it to a friend.", "friend_own", "friend_own"],
      ["Friend invites are paused for now. Please try again later.", "paused", "paused"],
      ["This code is not valid or has expired", null, "badCode"],
      ["This membership is already connected to another account", null, "codeUsed"],
      ["Your account is already connected to another membership here", null, "alreadyConnected"],
      ["You can't join this community", null, "banned"],
      ["Please enter your name", null, "name"],
      ["Too many requests today, try again tomorrow", null, "tomorrow"],
      ["Too many attempts, try again later", null, "tooMany"],
      ["Sign in first", null, "signIn"],
      ["deadlock detected", null, "failed"],
    ];
    for (const [message, hint, key] of refusals) {
      answer(null, { message, code: message.startsWith("You can't") || message === "Sign in first" ? "42501" : "P0001", hint });
      const err = await acceptInvite("ABCD").catch((e: unknown) => e);
      expect(inviteErrorKey(err), message).toBe(key);
    }
    expect(inviteErrorKey(new Error("Failed to fetch"))).toBe("failed");
    expect(isFinal("badCode")).toBe(true);
    expect(isFinal("failed")).toBe(false);
  });
});

describe("the business's side", () => {
  it("reads the link and its figures", () => {
    expect(parseBusinessInvite({ code: "ABCDEFGH", on: true, works: false, can_edit: true, people: 512, connected: 37, no_email: 80, waiting: 3 }))
      .toEqual({ code: "ABCDEFGH", on: true, works: false, canEdit: true, people: 512, connected: 37, noEmail: 80, waiting: 3 });
    expect(() => parseBusinessInvite({ on: true })).toThrow(RefusedError);
  });
  it("reads who a request might be", () => {
    expect(parseRequestMatches([
      { member_id: "m1", first_name: "Sara", last_name: "Ali", email: "s@x.io", phone: null, plan_name: "Monthly", expiry_date: "2027-02-01", same: ["name", "email", "shoe"] },
      { first_name: "Nobody" },
    ])).toEqual([{ memberId: "m1", name: "Sara Ali", email: "s@x.io", phone: null, plan: "Monthly", expiryDate: "2027-02-01", same: ["email", "name"] }]);
    expect(parseRequestMatches(null)).toEqual([]);
  });
});

describe("friends", () => {
  it("reads the offer and what was earned", () => {
    expect(parseMyFriends({
      on: true, code: "FRNDCODE", friend_days: 14, reward_days: 30, needed_days: 3, yearly_rewards: 12, rewards_left: 11, joined: 2, under_way: 1, earned: 1,
      saved: [30, 0, "x"], running_until: null, open_anyway: false,
    })).toMatchObject({ on: true, code: "FRNDCODE", friendDays: 14, rewardDays: 30, neededDays: 3, rewardsLeft: 11, joined: 2, underWay: 1, earned: 1, saved: [30], runningUntil: null, openAnyway: false });
    expect(() => parseMyFriends(null)).toThrow();
  });
});
