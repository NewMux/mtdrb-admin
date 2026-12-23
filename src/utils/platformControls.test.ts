import { describe, expect, it } from "vitest";
import { FRIEND_OFFER_FIELDS, friendOfferChanges, friendOfferProblem, isoToLocal, localToIso, reportAge, switchLabel } from "./platformControls";

const now = Date.parse("2026-12-22T12:00:00Z");
const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();

describe("reportAge", () => {
  it("is late from 20 hours, before Apple's day is up", () => {
    expect(reportAge(hoursAgo(0.5), now)).toEqual({ label: "under an hour ago", late: false });
    expect(reportAge(hoursAgo(1), now)).toEqual({ label: "1 hour ago", late: false });
    expect(reportAge(hoursAgo(19.9), now).late).toBe(false);
    expect(reportAge(hoursAgo(20), now)).toEqual({ label: "20 hours ago", late: true });
    expect(reportAge(hoursAgo(72), now)).toEqual({ label: "3 days ago", late: true });
  });
});

describe("the date fields", () => {
  it("go to ISO and back unchanged, and empty means none", () => {
    expect(isoToLocal(localToIso("2026-12-24T18:30"))).toBe("2026-12-24T18:30");
    expect(localToIso("")).toBeNull();
    expect(localToIso("not a date")).toBeNull();
    expect(isoToLocal(null)).toBe("");
  });
});

describe("the friend offer", () => {
  const now14 = { friend_days: 14, reward_days: 30, needed_days: 3, yearly_rewards: 12 };
  it("keeps the database's limits", () => {
    const field = (key: string) => FRIEND_OFFER_FIELDS.find((f) => f.key === key)!;
    expect(friendOfferProblem(field("reward_days"), 0)).toBeNull();
    expect(friendOfferProblem(field("friend_days"), 0)).toBe("A number from 1 to 60.");
    expect(friendOfferProblem(field("needed_days"), 15)).toBe("A number from 1 to 14.");
    expect(friendOfferProblem(field("yearly_rewards"), 2.5)).toBe("A number from 1 to 50.");
    expect(friendOfferProblem(field("friend_days"), NaN)).toBe("A number from 1 to 60.");
  });
  it("says only what changes", () => {
    expect(friendOfferChanges(now14, now14)).toEqual([]);
    expect(friendOfferChanges(now14, { ...now14, friend_days: 7, reward_days: 0 })).toEqual(["Free days for the friend: 14 → 7", "Days back for the sender: 30 → 0"]);
  });
});

it("names a switch this version doesn't know by its key", () => {
  expect(switchLabel("ai_connector")).toBe("ChatGPT and Claude");
  expect(switchLabel("something_new")).toBe("something_new");
});
