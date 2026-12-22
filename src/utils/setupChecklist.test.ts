import { describe, it, expect } from "vitest";
import { buildChecklist, checklistProgress, nextChecklistItem, checklistDismissKey, type ChecklistInput } from "./setupChecklist";

const empty: ChecklistInput = {
  configured: false, logo: false, plans: 0, team: 0, members: 0, classes: 0, checkIns: 0, listed: false, invoices: 0,
};
const full: ChecklistInput = {
  configured: true, logo: true, plans: 1, team: 1, members: 1, classes: 1, checkIns: 1, listed: true, invoices: 1,
};

describe("setup checklist", () => {
  it("starts with nothing done and points at configuring the gym first", () => {
    const items = buildChecklist(empty);
    expect(items.map((i) => i.id)).toEqual(["configure", "logo", "plan", "team", "member", "class", "checkIn", "listing", "invoice"]);
    expect(items.every((i) => !i.done)).toBe(true);
    expect(checklistProgress(items)).toEqual({ done: 0, total: 9, complete: false });
    expect(nextChecklistItem(items)?.id).toBe("configure");
  });

  it("derives each item from what the gym really has", () => {
    const done = (input: ChecklistInput) => buildChecklist(input).filter((i) => i.done).map((i) => i.id);
    expect(done({ ...empty, configured: true, plans: 2, classes: 1 })).toEqual(["configure", "plan", "class"]);
    expect(done({ ...empty, logo: true, team: 1, checkIns: 3, listed: true })).toEqual(["logo", "team", "checkIn", "listing"]);
    expect(nextChecklistItem(buildChecklist({ ...empty, configured: true, logo: true }))?.id).toBe("plan");
  });

  it("is complete only when everything is done, and then has no next step", () => {
    const items = buildChecklist(full);
    expect(checklistProgress(items)).toEqual({ done: 9, total: 9, complete: true });
    expect(nextChecklistItem(items)).toBeNull();
    expect(checklistProgress(buildChecklist({ ...full, listed: false })).complete).toBe(false);
  });

  it("gives a personal trainer their own four: package, client, session, listing", () => {
    expect(buildChecklist(empty, "trainer").map((i) => i.id)).toEqual(["plan", "member", "class", "listing"]);
    const items = buildChecklist({ ...empty, plans: 1, members: 1, classes: 1, listed: true }, "trainer");
    expect(checklistProgress(items).complete).toBe(true);
  });

  it("links every item to an in-app route", () => {
    for (const item of buildChecklist(empty)) expect(item.to).toMatch(/^\/(dashboard\/|onboarding\?step=)/);
  });

  it("keys the dismissal per gym", () => {
    expect(checklistDismissKey("a")).not.toBe(checklistDismissKey("b"));
  });
});
