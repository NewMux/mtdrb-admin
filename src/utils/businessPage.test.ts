import { beforeEach, describe, expect, it } from "vitest";
import { clockIn, firstVisitToday, openNow, pageLink, pageSource, parseBusinessPage, shortLink, tidyHandle, WEEK_DAYS, type Hours } from "./businessPage";

const raw = {
  handle: "alpha-gym", tenant_id: "t1", listed: true, kind: "gym", name: "Alpha Gym", headline: "", bio: null, city: "Manama", country_code: "BH",
  specialties: ["Boxing", "", 3], languages: ["English"], price_from: "30", currency: "BHD", offers_in_person: true, offers_online: false, accepting: true,
  cover_path: null, logo_path: null, offer: null, rating_avg: null, rating_count: 2, whatsapp: "97333112200", instagram: null,
  plans: [{ id: "p1", name: "Gold", description: null, price: "30.000", duration_days: 30 }, { name: "no id" }],
  team: [{ first_name: "Hala", specialties: ["Boxing"] }, { first_name: "" }],
  classes: [{ id: "c1", name: "Boxing", starts_at: "2026-12-24T15:00:00Z", ends_at: "2026-12-24T16:00:00Z", coach: "Hala", full: true }, { id: "c2", name: "Bad", starts_at: "soon" }],
  locations: [
    { name: "Seef", address: "Road 2819", hours: { sunday: { open: "06:00", close: "22:00" }, friday: null } },
    { name: "New", address: null, hours: { sunday: null } },
  ],
  time_zone: "Asia/Bahrain",
};

describe("parseBusinessPage", () => {
  it("reads a page and drops what is not whole", () => {
    const page = parseBusinessPage(raw);
    expect(page).toMatchObject({ handle: "alpha-gym", headline: null, specialties: ["Boxing"], priceFrom: 30, ratingAvg: null, ratingCount: 2, accepting: true });
    expect(page?.plans).toEqual([{ id: "p1", name: "Gold", description: null, price: 30, durationDays: 30 }]);
    expect(page?.team).toHaveLength(1);
    expect(page?.classes.map((c) => c.id)).toEqual(["c1"]);
    expect(page?.locations[0].hours?.sunday).toEqual({ open: "06:00", close: "22:00" });
    expect(page?.locations[0].hours?.monday).toBeNull();
    expect(page?.locations[1].hours).toBeNull();
  });
  it("is null for no page", () => {
    for (const data of [null, undefined, "x", [], {}, { handle: "a" }]) expect(parseBusinessPage(data)).toBeNull();
  });
});

describe("pageSource", () => {
  const own = "mtdrb.net";
  it("believes the link's own mark first", () => {
    expect(pageSource("?s=qr", "https://l.instagram.com/", own)).toBe("qr");
    expect(pageSource("?utm_source=TikTok", "", own)).toBe("tiktok");
    expect(pageSource("?s=poster", "", own)).toBe("other");
  });
  it("then the page before", () => {
    expect(pageSource("", "https://l.instagram.com/?u=x", own)).toBe("instagram");
    expect(pageSource("", "https://www.google.com.bh/", own)).toBe("google");
    expect(pageSource("", "https://t.co/abc", own)).toBe("x");
    expect(pageSource("", "https://notgoogle.example/", own)).toBe("other");
    expect(pageSource("", "https://mtdrb.net/discover", own)).toBe("direct");
    expect(pageSource("", "not an address", own)).toBe("direct");
  });
  it("then the app it opened in", () => {
    expect(pageSource("", "", own, "Mozilla/5.0 (iPhone) Instagram 300.0")).toBe("instagram");
    expect(pageSource("", "", own, "Mozilla/5.0 (iPhone) Safari/604.1")).toBe("direct");
  });
});

describe("links and names", () => {
  it("tidies what somebody types", () => {
    expect(tidyHandle("Gold's Gym")).toBe("golds-gym");
    expect(tidyHandle("https://mtdrb.net/go/Alpha")).toBe("alpha");
    expect(tidyHandle("نادي")).toBe("");
    expect(tidyHandle("a".repeat(50))).toHaveLength(30);
  });
  it("writes the address", () => {
    expect(pageLink("alpha", "qr")).toBe(`${window.location.origin}/go/alpha?s=qr`);
    expect(shortLink("alpha")).toBe(`${window.location.host}/go/alpha`);
  });
});

describe("firstVisitToday", () => {
  beforeEach(() => localStorage.clear());
  it("counts a browser once a day for each page", () => {
    expect(firstVisitToday("alpha", "2026-12-24")).toBe(true);
    expect(firstVisitToday("alpha", "2026-12-24")).toBe(false);
    expect(firstVisitToday("bravo", "2026-12-24")).toBe(true);
    expect(firstVisitToday("alpha", "2026-12-25")).toBe(true);
  });
});

describe("opening hours", () => {
  const every = (open: string, close: string): Hours => Object.fromEntries(WEEK_DAYS.map((d) => [d, { open, close }])) as Hours;
  // Thursday 24 December 2026, 21:30 in Bahrain.
  const evening = new Date("2026-12-24T18:30:00Z");
  it("reads the clock where the business is", () => {
    expect(clockIn("Asia/Bahrain", evening)).toEqual({ day: "thursday", time: "21:30" });
    expect(clockIn("Asia/Bahrain", new Date("2026-12-24T21:05:00Z"))).toEqual({ day: "friday", time: "00:05" });
  });
  it("knows whether it is open", () => {
    expect(openNow(every("06:00", "22:00"), "Asia/Bahrain", evening)).toBe(true);
    expect(openNow(every("06:00", "21:30"), "Asia/Bahrain", evening)).toBe(false);
    expect(openNow({ ...every("06:00", "22:00"), thursday: null }, "Asia/Bahrain", evening)).toBe(false);
  });
  it("follows a late night into the next day", () => {
    const late = every("16:00", "01:00");
    const afterMidnight = new Date("2026-12-24T21:30:00Z");
    expect(openNow(late, "Asia/Bahrain", evening)).toBe(true);
    expect(openNow(late, "Asia/Bahrain", afterMidnight)).toBe(true);
    expect(openNow({ ...late, thursday: null }, "Asia/Bahrain", afterMidnight)).toBe(false);
    expect(openNow(every("00:00", "00:00"), "Asia/Bahrain", evening)).toBe(true);
  });
});
