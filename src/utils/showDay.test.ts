import { describe, expect, it } from "vitest";
import { showDay, showInstant, showTime } from "./showDay";

describe("showDay", () => {
  it("keeps the day whatever the browser's time zone", () => {
    expect(showDay("2026-12-23", "en-GB")).toBe("23 Dec 2026");
    expect(showDay("2026-12-23T00:00:00Z", "en-GB", "full")).toBe("Wednesday, 23 December 2026");
  });
  it("shows nothing for a day that isn't one", () => {
    expect(showDay("", "en-GB")).toBe("");
  });
});

describe("showTime", () => {
  it("is the business's clock", () => {
    expect(showTime("2026-12-23T22:30:00Z", "en-GB", "Asia/Riyadh")).toBe("01:30");
    expect(showTime("", "en-GB", "Asia/Riyadh")).toBe("");
  });
});

describe("showInstant", () => {
  it("uses the business's clock", () => {
    expect(showInstant("2026-12-23T22:30:00Z", "en-GB", "Asia/Riyadh")).toBe("24 Dec 2026");
    expect(showInstant("2026-12-23T22:30:00Z", "en-GB", "Asia/Riyadh", "short")).toBe("24 Dec 2026, 01:30");
    expect(showInstant("", "en-GB", "Asia/Riyadh")).toBe("");
  });
});
