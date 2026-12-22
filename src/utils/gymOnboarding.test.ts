import { describe, expect, it } from "vitest";
import {
  badHours,
  completeBusinessHours,
  isGymOnboarded,
  logoProblem,
  mayInterruptForOnboarding,
  openPlanTemplates,
  readPrice,
  savedOnboardingStep,
  startingBusinessHours,
  toggleDay,
  withOnboardingDone,
  withOnboardingStep,
} from "./gymOnboarding";

const now = new Date("2026-12-22T10:00:00Z");

describe("whether a gym is through the wizard", () => {
  it("is not, with nothing recorded", () => {
    for (const metadata of [null, undefined, {}, { setup: {} }, { setup: "x" }, []]) expect(isGymOnboarded(metadata)).toBe(false);
  });

  it("is not while a step is on record, even though the first step saved the business details", () => {
    expect(isGymOnboarded({ setup: { configured_at: "2026-12-01T00:00:00Z", onboarding_step: "plans" } })).toBe(false);
  });

  it("is once finished or skipped", () => {
    expect(isGymOnboarded(withOnboardingDone({}, now, false))).toBe(true);
    expect(isGymOnboarded(withOnboardingDone({ setup: { onboarding_step: "team" } }, now, true))).toBe(true);
  });

  it("is for a gym the old wizard set up, which recorded only the business details here", () => {
    expect(isGymOnboarded({ setup: { configured_at: "2026-01-01T00:00:00Z" } })).toBe(true);
  });
});

describe("where the wizard is", () => {
  it("opens at the saved step, or the first one", () => {
    expect(savedOnboardingStep(withOnboardingStep({}, "listing"))).toBe("listing");
    expect(savedOnboardingStep({ setup: { onboarding_step: "nonsense" } })).toBe("gym");
    expect(savedOnboardingStep(null)).toBe("gym");
  });

  it("keeps everything else in the metadata", () => {
    const metadata = { security: { session_timeout: 30 }, setup: { configured_at: "x" } };
    expect(withOnboardingStep(metadata, "team")).toEqual({
      security: { session_timeout: 30 },
      setup: { configured_at: "x", onboarding_step: "team" },
    });
  });

  it("keeps the step when skipped, drops it when finished, and keeps the first date", () => {
    const skipped = withOnboardingDone({ setup: { onboarding_step: "team" } }, now, true);
    expect(skipped.setup).toEqual({ onboarding_step: "team", onboarded_at: now.toISOString(), onboarding_skipped: true });
    const finished = withOnboardingDone(skipped, new Date("2027-01-01T00:00:00Z"), false);
    expect(finished.setup).toEqual({ onboarded_at: now.toISOString(), onboarding_skipped: false });
  });

  it("never interrupts the front-desk screen, or the wizard itself", () => {
    expect(mayInterruptForOnboarding("/onboarding")).toBe(false);
    expect(mayInterruptForOnboarding("/dashboard")).toBe(true);
    expect(mayInterruptForOnboarding("/dashboard/attendance/kiosk")).toBe(false);
  });
});

describe("opening hours", () => {
  it("start open every day, in the shape Branches edits", () => {
    const hours = startingBusinessHours();
    expect(Object.keys(hours)).toEqual(["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]);
    expect(hours.friday).toEqual({ is_open: true, open_time: "06:00", close_time: "22:00" });
    expect(badHours(hours)).toEqual([]);
  });

  it("fill in the days a stored week is missing as closed", () => {
    const hours = completeBusinessHours({ monday: { is_open: true, open_time: "09:00", close_time: "17:00" } } as never);
    expect(hours.monday.open_time).toBe("09:00");
    expect(hours.sunday).toEqual({ is_open: false });
  });

  it("need two different times on an open day only", () => {
    const hours = startingBusinessHours();
    hours.monday = { is_open: true, open_time: "", close_time: "22:00" };
    hours.tuesday = { is_open: true, open_time: "06:00", close_time: "06:00" };
    hours.wednesday = { is_open: false };
    hours.thursday = { is_open: true, open_time: "18:00", close_time: "02:00" }; // past midnight is fine
    expect(badHours(hours)).toEqual(["monday", "tuesday"]);
  });

  it("bring times back when a closed day is opened", () => {
    expect(toggleDay({ is_open: false }, true)).toEqual({ is_open: true, open_time: "06:00", close_time: "22:00" });
    const closed = toggleDay({ is_open: true, open_time: "09:00", close_time: "12:00" }, false);
    expect(toggleDay(closed, true)).toEqual({ is_open: true, open_time: "09:00", close_time: "12:00" });
  });
});

describe("plans and logo", () => {
  it("reads a price, and never guesses at a comma", () => {
    expect(readPrice(" ", 3)).toBeNull();
    expect(readPrice("12.5", 3)).toBe(12.5);
    expect(readPrice("١٢٠", 3)).toBe(120);
    expect(readPrice("0", 3)).toBe(0);
    expect(readPrice("19.999", 3)).toBe(19.999);
    expect(readPrice("19.999", 2)).toBeNaN();
    expect(readPrice("1.1", 2)).toBe(1.1);
    for (const text of ["12,500", "abc", "-5", "1e999"]) expect(readPrice(text, 3)).toBeNaN();
  });

  it("offers only the lengths the gym has no plan for", () => {
    expect(openPlanTemplates([]).map((p) => p.id)).toEqual(["monthly", "quarterly", "annual"]);
    expect(openPlanTemplates([{ duration: 30 }, { duration: 14 }]).map((p) => p.id)).toEqual(["quarterly", "annual"]);
  });

  it("refuses what the logo bucket would", () => {
    expect(logoProblem({ type: "image/png", size: 10 })).toBeNull();
    expect(logoProblem({ type: "application/pdf", size: 10 })).toBe("logoWrongType");
    expect(logoProblem({ type: "image/png", size: 6 * 1024 * 1024 })).toBe("logoTooBig");
  });
});
