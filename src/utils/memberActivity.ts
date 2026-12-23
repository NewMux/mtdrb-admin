import { memberStanding } from "./memberTableRow";

// Who counts as an active member. Nothing changes a member's status when their plan runs
// out, so the status alone is not enough: member_can_book_on() is the same rule in the database.

export interface MemberActivityRow {
  status: string;
  membership_status?: string | null;
  join_date: string;
  expiry_date?: string | null;
  freeze_from?: string | null;
  freeze_until?: string | null;
}
export const MEMBER_ACTIVITY_COLUMNS = "id, plan_id, status, membership_status, join_date, expiry_date, freeze_from, freeze_until";

/** Where a members row stands on a day of the business's calendar. */
export const standingOf = (m: Omit<MemberActivityRow, "join_date">, day: string) =>
  memberStanding(
    {
      status: m.status,
      membership_status: m.membership_status,
      planEnd: m.expiry_date,
      freeze: m.freeze_from && m.freeze_until ? { from: m.freeze_from, until: m.freeze_until } : undefined,
    },
    day,
  );

export const isMemberActive = (m: Omit<MemberActivityRow, "join_date">, today: string) => ["active", "trial"].includes(standingOf(m, today));

/** The same rule for the database to apply: `status` active, and both of these. */
export const activeFilters = (today: string) => ["membership_status.is.null,membership_status.in.(active,trial)", `expiry_date.is.null,expiry_date.gte.${today}`];
/** Everybody else, for the same day. */
export const notActiveFilter = (today: string) => `status.neq.active,membership_status.not.in.(active,trial),expiry_date.lt.${today}`;

/**
 * Whether they were a member on a day gone by, from the dates alone: the status then is not
 * kept, so somebody who left before their plan ended still counts for those days.
 */
export const wasMemberActiveOn = (m: Pick<MemberActivityRow, "join_date" | "expiry_date">, day: string) =>
  m.join_date <= day && (!m.expiry_date || m.expiry_date >= day);

export const shiftDay = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);

/** Of those who joined 90 days ago or more, the share still active (0-100); null when there are none. */
export function retentionRate(members: readonly MemberActivityRow[], today: string): number | null {
  const longer = members.filter((m) => m.join_date <= shiftDay(today, -90));
  return longer.length > 0 ? (longer.filter((m) => isMemberActive(m, today)).length / longer.length) * 100 : null;
}
