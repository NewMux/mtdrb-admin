// The "get set up" checklist shown to the admin on a new business's dashboard. Every item
// is derived from real data (never a stored tick-box), so it can't drift from what the
// business has actually done. A gym and a personal trainer's business have their own list.

import type { BusinessKind } from "../types/business";

export type ChecklistItemId =
  | "configure"
  | "logo"
  | "plan"
  | "team"
  | "member"
  | "class"
  | "checkIn"
  | "listing"
  | "invoice";

export interface ChecklistInput {
  /** The owner has saved Settings > Business & tax (or the wizard's first step) */
  configured: boolean;
  /** A logo is on the gym or on its marketplace listing */
  logo: boolean;
  plans: number;
  /** Staff besides the person who made the gym, invited ones included */
  team: number;
  members: number;
  classes: number;
  /** Member credentials issued plus check-ins recorded */
  checkIns: number;
  /** The marketplace listing is published */
  listed: boolean;
  invoices: number;
}

export interface ChecklistItem {
  id: ChecklistItemId;
  done: boolean;
  /** In-app route that does the thing */
  to: string;
}

const TRAINER_ITEMS: readonly ChecklistItemId[] = ["plan", "member", "class", "listing"];

export function buildChecklist(input: ChecklistInput, kind: BusinessKind = "gym"): ChecklistItem[] {
  const items: ChecklistItem[] = [
    { id: "configure", done: input.configured, to: "/dashboard/settings?tab=business" },
    { id: "logo", done: input.logo, to: "/onboarding?step=gym" },
    { id: "plan", done: input.plans > 0, to: "/dashboard/plans" },
    { id: "team", done: input.team > 0, to: "/dashboard/settings?tab=team" },
    { id: "member", done: input.members > 0, to: "/dashboard/members" },
    { id: "class", done: input.classes > 0, to: "/dashboard/classes" },
    { id: "checkIn", done: input.checkIns > 0, to: "/dashboard/attendance" },
    { id: "listing", done: input.listed, to: "/dashboard/settings?tab=marketplace" },
    { id: "invoice", done: input.invoices > 0, to: "/dashboard/billing" },
  ];
  return kind === "trainer" ? items.filter((item) => TRAINER_ITEMS.includes(item.id)) : items;
}

export function checklistProgress(items: readonly ChecklistItem[]): { done: number; total: number; complete: boolean } {
  const done = items.filter((i) => i.done).length;
  return { done, total: items.length, complete: done === items.length };
}

/** The first thing still to do, so the card can point at one next step. */
export function nextChecklistItem(items: readonly ChecklistItem[]): ChecklistItem | null {
  return items.find((i) => !i.done) ?? null;
}

export function checklistDismissKey(tenantId: string): string {
  return `mtdrb.setupChecklist.dismissed.${tenantId}`;
}
