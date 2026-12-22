import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cardPosition, hasSeenTour, rememberTour, tourSteps } from "./productTour";

const shown = (el: HTMLElement) => {
  el.getClientRects = () => [{}] as unknown as DOMRectList;
  return el;
};
function target(name: string, visible = true) {
  const el = document.createElement("a");
  el.dataset.tour = name;
  document.body.append(visible ? shown(el) : el);
}

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  document.body.innerHTML = "";
});

describe("the tour's steps", () => {
  it("leave out what this person has no link to", () => {
    target("/dashboard/members");
    target("/dashboard/settings");
    target("search");
    expect(tourSteps("gym").map((s) => s.id)).toEqual(["members", "settings", "search"]);
  });

  it("keep a sidebar link that is only closed away on a phone, but not a hidden search box", () => {
    target("/dashboard/members", false);
    target("search", false);
    expect(tourSteps("gym").map((s) => s.id)).toEqual(["members"]);
  });

  it("show a trainer their packages, and no front desk", () => {
    for (const path of ["members", "classes", "plans", "attendance", "billing", "settings"]) target(`/dashboard/${path}`);
    expect(tourSteps("trainer").map((s) => s.id)).toEqual(["members", "classes", "plans", "billing", "settings"]);
  });
});

describe("where the card goes", () => {
  const card = { width: 320, height: 160 };
  const wide = { width: 1280, height: 800 };

  it("beside a sidebar link, on the reading side", () => {
    expect(cardPosition({ top: 100, left: 10, width: 200, height: 28 }, card, wide, { beside: true, isRTL: false })).toEqual({ top: 100, left: 222 });
    expect(cardPosition({ top: 100, left: 1070, width: 200, height: 28 }, card, wide, { beside: true, isRTL: true })).toEqual({ top: 100, left: 738 });
  });

  it("under it when there is no room beside, over it at the bottom, and never off the screen", () => {
    const phone = { width: 393, height: 700 };
    expect(cardPosition({ top: 100, left: 10, width: 200, height: 28 }, card, phone, { beside: true, isRTL: false })).toEqual({ top: 140, left: 12 });
    expect(cardPosition({ top: 600, left: 10, width: 200, height: 28 }, card, phone, { beside: true, isRTL: false }).top).toBe(428);
    expect(cardPosition({ top: 10, left: 1200, width: 60, height: 28 }, card, wide, { beside: false, isRTL: false }).left).toBe(948);
  });
});

describe("asking once per person", () => {
  it("remembers on the login and in the browser, for that person only", async () => {
    const update = vi.fn().mockResolvedValue({});
    expect(hasSeenTour({ id: "a" })).toBe(false);
    await rememberTour({ id: "a" }, update);
    expect(update).toHaveBeenCalledWith({ data: { tour_seen_at: expect.any(String) } });
    expect(hasSeenTour({ id: "a" })).toBe(true);
    expect(hasSeenTour({ id: "b" })).toBe(false);
    expect(hasSeenTour({ id: "b", user_metadata: { tour_seen_at: "2026-12-22" } })).toBe(true);
  });

  it("still remembers here when the login can't be updated", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await rememberTour({ id: "a" }, () => Promise.reject(new Error("offline")));
    expect(hasSeenTour({ id: "a" })).toBe(true);
  });
});
