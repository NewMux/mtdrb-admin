import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { customerNoticeLink, staffNoticeLink } from "./noticeLinks";

// The kinds the database can send, read from the newest migration that lists them all.
const sql = readFileSync("supabase/migrations/20270122090000_invites_and_friends.sql", "utf8");
const kinds = [...sql.matchAll(/^\s+\('([a-z_]+)', '(customer|business)', '[a-z]+', \d/gm)].map(([, kind, side]) => ({ kind: kind!, side: side! }));

describe("where a notice leads", () => {
  it("knows every kind for staff", () => {
    const staff = kinds.filter((k) => k.side === "business");
    expect(staff.length).toBeGreaterThan(8);
    expect(staff.filter(({ kind }) => staffNoticeLink({ kind, memberName: null }) === null)).toEqual([]);
  });

  it("opens the person it is about by name", () => {
    expect(staffNoticeLink({ kind: "programme_done", memberName: "Sara Al-Ali" })).toBe("/dashboard/members?search=Sara%20Al-Ali");
  });

  it("leaves what only the app has without a link", () => {
    const none = kinds.filter((k) => k.side === "customer" && customerNoticeLink({ kind: k.kind, memberName: null }) === null).map((k) => k.kind);
    expect(none).toEqual(["programme", "goal", "community_post", "community_event", "event_cancelled", "event_back", "event_moved", "event_place", "event_soon"]);
    expect(staffNoticeLink({ kind: "something_new", memberName: null })).toBeNull();
  });
});
