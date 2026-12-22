// The short tour of the dashboard: what it points at, and who has already been asked.
// It is offered once per person. The answer goes on their login (user_metadata.tour_seen_at,
// a preference and nothing more, so it follows them to another device) and in this browser,
// which also covers a login that could not be updated.

import type { BusinessKind } from "../types/business";

export interface TourStep {
  id: "members" | "classes" | "attendance" | "plans" | "billing" | "settings" | "search";
  /** The data-tour value of what it points at */
  target: string;
  /** In the sidebar, which on a phone has to be opened first */
  inSidebar: boolean;
}

const link = (id: TourStep["id"], target: string): TourStep => ({ id, target, inSidebar: true });
const SEARCH: TourStep = { id: "search", target: "search", inSidebar: false };

const GYM_STEPS: readonly TourStep[] = [
  link("members", "/dashboard/members"),
  link("classes", "/dashboard/classes"),
  link("attendance", "/dashboard/attendance"),
  link("billing", "/dashboard/billing"),
  link("settings", "/dashboard/settings"),
  SEARCH,
];
const TRAINER_STEPS: readonly TourStep[] = [
  link("members", "/dashboard/members"),
  link("classes", "/dashboard/classes"),
  link("plans", "/dashboard/plans"),
  link("billing", "/dashboard/billing"),
  link("settings", "/dashboard/settings"),
  SEARCH,
];

function targets(step: TourStep): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("[data-tour]")).filter((el) => el.dataset.tour === step.target);
}

/** The element a step points at, once it is on screen. */
export function visibleTarget(step: TourStep): HTMLElement | null {
  return targets(step).find((el) => el.getClientRects().length > 0) ?? null;
}

/**
 * The steps this person can be shown: a screen their role or plan doesn't have has no
 * link, and the search box is not on a phone. A sidebar link only has to exist, because
 * on a phone the sidebar is opened for it.
 */
export function tourSteps(kind: BusinessKind): TourStep[] {
  return (kind === "trainer" ? TRAINER_STEPS : GYM_STEPS).filter((step) =>
    step.inSidebar ? targets(step).length > 0 : visibleTarget(step) !== null,
  );
}

export interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

const GAP = 12;

/** Where the card goes: beside a sidebar link when there is room, else under or over its target, always on screen. */
export function cardPosition(
  target: Box,
  card: { width: number; height: number },
  view: { width: number; height: number },
  { beside, isRTL }: { beside: boolean; isRTL: boolean },
): { top: number; left: number } {
  const clamp = (value: number, max: number) => Math.max(GAP, Math.min(value, Math.max(GAP, max)));
  const maxLeft = view.width - card.width - GAP;
  const maxTop = view.height - card.height - GAP;
  const besideLeft = isRTL ? target.left - GAP - card.width : target.left + target.width + GAP;
  if (beside && besideLeft >= GAP && besideLeft <= maxLeft) return { top: clamp(target.top, maxTop), left: besideLeft };
  const under = target.top + target.height + GAP;
  return {
    top: clamp(under <= maxTop ? under : target.top - GAP - card.height, maxTop),
    left: clamp(isRTL ? target.left + target.width - card.width : target.left, maxLeft),
  };
}

// --- Asked once per person ---

interface TourUser {
  id: string;
  user_metadata?: Record<string, unknown> | null;
}

export const tourSeenKey = (userId: string): string => `mtdrb.tourSeen.${userId}`;

export function hasSeenTour(user: TourUser): boolean {
  const seenAt = user.user_metadata?.tour_seen_at;
  if (typeof seenAt === "string" && seenAt !== "") return true;
  try {
    return window.localStorage.getItem(tourSeenKey(user.id)) === "1";
  } catch {
    return false;
  }
}

/** Takes the login's own update call, so nothing else on the login is written. */
export async function rememberTour(
  user: TourUser,
  updateUser: (attributes: { data: { tour_seen_at: string } }) => Promise<unknown>,
): Promise<void> {
  try {
    window.localStorage.setItem(tourSeenKey(user.id), "1");
  } catch {
    // private mode: the login below still remembers it
  }
  try {
    await updateUser({ data: { tour_seen_at: new Date().toISOString() } });
  } catch (err) {
    console.warn("Could not remember the tour on the account:", err);
  }
}
