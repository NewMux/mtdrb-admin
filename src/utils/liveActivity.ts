// The dashboard's "Live activity" figures, from today's check-ins and classes.

export interface VisitEvent {
  member_id: string | null;
  direction: string;
  occurred_at: string;
}

/**
 * Who came today, and who is still here: a member is in from their latest check-in
 * until a check-out after it. "access" is a door that only knows someone went through.
 */
export function visitsToday(events: readonly VisitEvent[]): { inside: number; members: number } {
  const latest = new Map<string, VisitEvent>();
  const came = new Set<string>();
  for (const e of events) {
    if (!e.member_id) continue;
    if (e.direction !== "check_out") came.add(e.member_id);
    const known = latest.get(e.member_id);
    if (!known || Date.parse(e.occurred_at) >= Date.parse(known.occurred_at)) latest.set(e.member_id, e);
  }
  let inside = 0;
  for (const e of latest.values()) if (e.direction !== "check_out") inside += 1;
  return { inside, members: came.size };
}

export interface ScheduledClass {
  status: string | null;
  start_time: string;
  end_time: string;
}

/** Classes on right now, and how many of the ones given are still to start. Cancelled ones don't count. */
export function classesNow(classes: readonly ScheduledClass[], now: Date): { running: number; later: number } {
  const at = now.getTime();
  const on = classes.filter((c) => c.status !== "cancelled");
  return {
    running: on.filter((c) => Date.parse(c.start_time) <= at && at < Date.parse(c.end_time)).length,
    later: on.filter((c) => Date.parse(c.start_time) > at).length,
  };
}

/** What to show as a class's status: the database only ever says "scheduled", so the clock says the rest. */
export function classStatusNow(c: { status?: string | null; start_time: string; end_time: string }, now: Date): string {
  const status = c.status || "scheduled";
  if (status !== "scheduled" && status !== "in_progress") return status;
  const at = now.getTime();
  if (Date.parse(c.end_time) <= at) return "completed";
  return Date.parse(c.start_time) <= at ? "in_progress" : "scheduled";
}
