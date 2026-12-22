// The gym set-up wizard (/onboarding): its steps, and what gym_settings.metadata.setup
// says about how far this gym is. The answer lives on the gym, not on a login, so every
// admin of the gym sees the same thing and a half-finished set-up is picked up again on
// any device.
//
//   setup { configured_at,        Settings > Business & tax (or the first step) was saved
//           onboarding_step,      the step to come back to
//           onboarded_at,         the wizard was finished, or skipped
//           onboarding_skipped }  true when it was skipped with steps still open

import type { BusinessHours, DayBusinessHours } from "../types";
import { parseNumber } from "../components/portal/parseNumber";

export const ONBOARDING_PATH = "/onboarding";
/** The front-desk scanner screen: a check-in tablet must never be sent to the wizard. */
const KIOSK_PATH = "/dashboard/attendance/kiosk";

export const ONBOARDING_STEPS = ["gym", "location", "team", "plans", "members", "checkIn", "listing", "app"] as const;
export type OnboardingStepId = (typeof ONBOARDING_STEPS)[number];

type Metadata = Record<string, unknown>;

const obj = (value: unknown): Metadata =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Metadata) : {};
const filled = (value: unknown): boolean => typeof value === "string" && value.length > 0;

export function isOnboardingStep(value: unknown): value is OnboardingStepId {
  return typeof value === "string" && (ONBOARDING_STEPS as readonly string[]).includes(value);
}

/** The step to open the wizard at: where this gym left it, else the first one. */
export function savedOnboardingStep(settingsMetadata: unknown): OnboardingStepId {
  const step = obj(obj(settingsMetadata).setup).onboarding_step;
  return isOnboardingStep(step) ? step : ONBOARDING_STEPS[0];
}

/**
 * Whether the gym is through the wizard. A gym that was set up before the wizard recorded
 * itself here has only configured_at (the old wizard saved everything at its last step);
 * with a step on record, configured_at only says that the first step is done.
 */
export function isGymOnboarded(settingsMetadata: unknown): boolean {
  const setup = obj(obj(settingsMetadata).setup);
  if (filled(setup.onboarded_at)) return true;
  return filled(setup.configured_at) && !isOnboardingStep(setup.onboarding_step);
}

const withSetup = (metadata: unknown, change: Metadata): Metadata => {
  const meta = obj(metadata);
  return { ...meta, setup: { ...obj(meta.setup), ...change } };
};

/** `metadata` with the step to come back to. */
export function withOnboardingStep(metadata: unknown, step: OnboardingStepId): Metadata {
  return withSetup(metadata, { onboarding_step: step });
}

/**
 * `metadata` with the wizard over: finished, or skipped (the step stays, so the checklist
 * can lead back to it). The first onboarded_at is kept when the wizard is run again.
 */
export function withOnboardingDone(metadata: unknown, now: Date, skipped: boolean): Metadata {
  const setup = obj(obj(metadata).setup);
  const next = withSetup(metadata, {
    onboarded_at: filled(setup.onboarded_at) ? setup.onboarded_at : now.toISOString(),
    onboarding_skipped: skipped,
  });
  if (!skipped) delete (next.setup as Metadata).onboarding_step;
  return next;
}

/** False for the screens an unfinished set-up must not interrupt, the wizard itself included. */
export function mayInterruptForOnboarding(pathname: string): boolean {
  return pathname !== KIOSK_PATH && pathname !== ONBOARDING_PATH;
}

// --- Opening hours, in the shape Branches edits (branches.metadata.business_hours) ---

export const WEEK_DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];

const USUAL_HOURS: DayBusinessHours = { is_open: true, open_time: "06:00", close_time: "22:00" };

/** A starting point to correct: the same hours every day, as the days off differ by country. */
export function startingBusinessHours(): BusinessHours {
  return Object.fromEntries(WEEK_DAYS.map((day) => [day, { ...USUAL_HOURS }])) as unknown as BusinessHours;
}

/** Stored hours, with any missing day filled in as closed so the form always has seven. */
export function completeBusinessHours(stored: BusinessHours | null | undefined): BusinessHours {
  if (!stored) return startingBusinessHours();
  return Object.fromEntries(
    WEEK_DAYS.map((day) => [day, stored[day] ? { ...stored[day] } : { is_open: false }]),
  ) as unknown as BusinessHours;
}

/** One day opened or closed; opening it again brings the usual hours when it has none. */
export function toggleDay(hours: DayBusinessHours, open: boolean): DayBusinessHours {
  if (!open) return { ...hours, is_open: false };
  return {
    is_open: true,
    open_time: hours.open_time || USUAL_HOURS.open_time,
    close_time: hours.close_time || USUAL_HOURS.close_time,
  };
}

/** The open days whose times are missing, or the same: "06:00 to 06:00" says nothing. */
export function badHours(hours: BusinessHours): WeekDay[] {
  return WEEK_DAYS.filter((day) => {
    const h = hours[day];
    return h?.is_open && (!h.open_time || !h.close_time || h.open_time === h.close_time);
  });
}

// --- First membership plans ---

export const PLAN_TEMPLATES = [
  { id: "monthly", days: 30 },
  { id: "quarterly", days: 90 },
  { id: "annual", days: 365 },
] as const;
export type PlanTemplateId = (typeof PLAN_TEMPLATES)[number]["id"];

/**
 * What was typed as a price: null when left empty, NaN when it is not one. A comma is
 * refused rather than guessed at: "12,500" is twelve thousand to some and twelve and a
 * half dinars to others. So is a part smaller than the currency has ("9.999" dollars).
 */
export function readPrice(text: string, decimals: number): number | null {
  const value = text.includes(",") ? NaN : parseNumber(text);
  if (value === null) return null;
  return Number.isFinite(value) && value >= 0 && Number(value.toFixed(decimals)) === value ? value : NaN;
}

/** The templates the gym has no plan of that length for yet. */
export function openPlanTemplates(existing: ReadonlyArray<{ duration: number }>) {
  return PLAN_TEMPLATES.filter((template) => !existing.some((plan) => Number(plan.duration) === template.days));
}

// --- The logo ---

/** What the gym-logos bucket takes. */
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"] as const;
export const LOGO_MAX_BYTES = 5 * 1024 * 1024;

/** Why a file can't be the logo, as a key under onboarding.gym, or null. */
export function logoProblem(file: { type: string; size: number }): "logoWrongType" | "logoTooBig" | null {
  if (!(LOGO_TYPES as readonly string[]).includes(file.type)) return "logoWrongType";
  return file.size > LOGO_MAX_BYTES ? "logoTooBig" : null;
}
