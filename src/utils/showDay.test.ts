import { describe, expect, it } from "vitest";
import { showDay } from "./showDay";

describe("showDay", () => {
  it("keeps the day whatever the browser's time zone", () => {
    expect(showDay("2026-12-23", "en-GB")).toBe("23 Dec 2026");
    expect(showDay("2026-12-23T00:00:00Z", "en-GB", "full")).toBe("Wednesday, 23 December 2026");
  });
  it("shows nothing for a day that isn't one", () => {
    expect(showDay("", "en-GB")).toBe("");
  });
});
