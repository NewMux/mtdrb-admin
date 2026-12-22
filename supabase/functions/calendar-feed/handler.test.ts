import { describe, expect, it, vi } from "vitest";
import { buildCalendar, foldLine, handleFeed, icsText, type Feed } from "./handler";

const TOKEN = "a1".repeat(32);
const feed: Feed = {
  business: "Delta, PT",
  events: [
    { id: "e1", name: "PT; morning", start: "2026-12-22T06:00:00+00:00", end: "2026-12-22T07:00:00Z", room: "Studio\n2", updated: "2026-12-20T00:00:00Z", cancelled: false, clients: "Sara A, Omar" },
    { id: "e2", name: "حصة", start: "2026-12-23T06:00:00Z", end: "2026-12-23T07:00:00Z", room: null, updated: null, cancelled: true, clients: null },
  ],
};
const deps = (load = vi.fn(async (_t: string): Promise<Feed | null> => feed)) => ({ load, now: () => new Date("2026-12-22T00:00:00Z"), log: vi.fn() });

describe("calendar feed", () => {
  it("writes events a calendar app can read", () => {
    const ics = buildCalendar(feed, new Date("2026-12-22T00:00:00Z"));
    expect(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("X-WR-CALNAME:Delta\\, PT\r\n");
    expect(ics).toContain("DTSTART:20261222T060000Z\r\nDTEND:20261222T070000Z\r\nSUMMARY:PT\\; morning: Sara A\\, Omar\r\nLOCATION:Studio\\n2\r\nSTATUS:CONFIRMED");
    expect(ics).toContain("DTSTAMP:20261222T000000Z");
    expect(ics).toContain("SUMMARY:حصة\r\nSTATUS:CANCELLED");
  });

  it("escapes text so a name cannot add lines of its own", () => {
    expect(icsText("a\r\nBEGIN:VEVENT\\;\u0007")).toBe("a\\nBEGIN:VEVENT\\\\\\;");
  });

  it("folds long lines at 75 bytes without breaking a character", () => {
    const folded = foldLine(`SUMMARY:${"ح".repeat(100)}`).split("\r\n");
    expect(folded.every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(folded.map((l, i) => (i ? l.slice(1) : l)).join("")).toBe(`SUMMARY:${"ح".repeat(100)}`);
  });

  it("answers only a well-formed address that is in use", async () => {
    const d = deps();
    const ok = await handleFeed({ method: "GET", path: `/calendar-feed/${TOKEN}.ics` }, d);
    expect(ok.status).toBe(200);
    expect(ok.headers["Content-Type"]).toContain("text/calendar");
    expect(d.load).toHaveBeenCalledWith(TOKEN);
    expect((await handleFeed({ method: "GET", path: "/calendar-feed/nope" }, d)).status).toBe(404);
    expect(d.load).toHaveBeenCalledTimes(1);
    expect((await handleFeed({ method: "GET", path: `/calendar-feed/${TOKEN}` }, deps(vi.fn(async () => null)))).status).toBe(404);
    expect((await handleFeed({ method: "POST", path: `/calendar-feed/${TOKEN}` }, d)).status).toBe(405);
  });

  it("hides a failure's details and logs it", async () => {
    const d = deps(vi.fn(async () => { throw new Error("db secret"); }));
    const res = await handleFeed({ method: "GET", path: `/calendar-feed/${TOKEN}` }, d);
    expect(res).toMatchObject({ status: 500, body: "Try again later" });
    expect(d.log).toHaveBeenCalled();
  });
});
