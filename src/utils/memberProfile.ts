import { planNameOf } from "./memberDetails";
import { isMemberActive, shiftDay, wasMemberActiveOn, type MemberActivityRow } from "./memberActivity";

// Who a business's members are: the Analytics tab of the members page.

export interface ProfiledMember extends MemberActivityRow {
  plan_id?: string | null;
  membership_type: string | null;
  metadata: unknown;
}
export const AGES = ["under18", "18-24", "25-34", "35-44", "45-54", "55+"] as const;
export type AgeGroup = (typeof AGES)[number];

/** Whole years on a day; the age typed in when no date of birth is kept. */
export function ageOn(day: string, details: { date_of_birth?: string | null; age?: number | string | null } | null): number | null {
  const born = /^\d{4}-\d{2}-\d{2}/.exec(details?.date_of_birth ?? "")?.[0];
  const age = born ? Number(day.slice(0, 4)) - Number(born.slice(0, 4)) - (day.slice(5) < born.slice(5) ? 1 : 0) : Number(details?.age);
  return Number.isFinite(age) && age > 0 && age < 120 ? age : null;
}
const groupOf = (age: number): AgeGroup => (age < 18 ? "under18" : age < 25 ? "18-24" : age < 35 ? "25-34" : age < 45 ? "35-44" : age < 55 ? "45-54" : "55+");

const countBy = <T, K extends string>(rows: readonly T[], keyOf: (row: T) => K) => {
  const counts = new Map<K, number>();
  for (const row of rows) counts.set(keyOf(row), (counts.get(keyOf(row)) ?? 0) + 1);
  return [...counts].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count);
};

/** `months` are "YYYY-MM", oldest first, the last one being this month. */
export function memberProfile(members: readonly ProfiledMember[], today: string, months: readonly string[]) {
  const active = members.filter((m) => isMemberActive(m, today));
  const monthAgo = shiftDay(today, -30);
  const details = (m: ProfiledMember) => (m.metadata ?? {}) as { gender?: string; date_of_birth?: string; age?: number };
  const ages = active.flatMap((m) => ageOn(today, details(m)) ?? []);
  return {
    active: active.length,
    joined: members.filter((m) => m.join_date > monthAgo && m.join_date <= today).length,
    /** The plan ran out in the last 30 days and they are not back. */
    ended: members.filter((m) => m.expiry_date && m.expiry_date >= monthAgo && m.expiry_date < today && !isMemberActive(m, today)).length,
    genders: countBy(active, (m) => {
      const gender = (details(m).gender ?? "").toLowerCase();
      return gender === "male" || gender === "female" ? gender : "other";
    }),
    ages: AGES.map((key) => ({ key, count: ages.filter((age) => groupOf(age) === key).length })),
    noAge: active.length - ages.length,
    plans: countBy(active, planNameOf),
    /** Members on the last day of each month; today for this one. */
    growth: months.map((month) => {
      const next = `${month}-01` > today ? today : shiftDay(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1)).toISOString().slice(0, 10), -1);
      return { month, count: next >= today ? active.length : members.filter((m) => wasMemberActiveOn(m, next)).length };
    }),
  };
}
