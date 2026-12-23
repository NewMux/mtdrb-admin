import { planNameOf } from "./memberDetails";
import { amountOwed, countsAsExpense, invoiceStatusOn, type StoredExpense } from "./billingFilters";
import { isPaid, issuedIn, paidIn, revenueOf, type DayRange } from "./invoiceDays";
import { resolveInvoiceGrossAmount } from "./invoiceMath";
import { monthsBegun } from "./calendarPeriods";
import { isMemberActive, shiftDay, type MemberActivityRow } from "./memberActivity";

// The Analytics tab of Billing. Money counts on the day it was paid, invoices on the day
// they were issued (invoiceDays.ts), and expenses as the Billing page counts them.

export interface PayingMember extends MemberActivityRow {
  id: string;
  plan_id?: string | null;
  membership_type: string | null;
  assigned_branch_id: string | null;
}
export interface CountedInvoice {
  member_id: string;
  type: string | null;
  status: string;
  issue_date: string | null;
  paid_date: string | null;
  created_at: string | null;
  due_date: string | null;
  payment_method: string | null;
  total: number | null;
  amount: number;
}
export interface FinancialFilters {
  branch?: string;
  plan?: string;
  method?: string;
}

const share = <T>(rows: readonly T[], keyOf: (row: T) => string, amountOf: (row: T) => number) => {
  const sums = new Map<string, number>();
  for (const row of rows) sums.set(keyOf(row), (sums.get(keyOf(row)) ?? 0) + amountOf(row));
  return [...sums].map(([key, amount]) => ({ key, amount })).sort((a, b) => b.amount - a.amount);
};

export function financialFigures(input: {
  invoices: readonly CountedInvoice[];
  expenses: readonly StoredExpense[];
  members: readonly PayingMember[];
  days: DayRange;
  today: string;
  filters?: FinancialFilters;
}) {
  const { days, today, filters = {} } = input;
  const memberById = new Map(input.members.map((m) => [m.id, m]));
  const members = input.members.filter((m) => (!filters.branch || m.assigned_branch_id === filters.branch) && (!filters.plan || planNameOf(m) === filters.plan));
  const chosen = new Set(members.map((m) => m.id));
  const narrowed = Boolean(filters.branch || filters.plan);
  const invoices = input.invoices.filter((i) => (!narrowed || chosen.has(i.member_id)) && (!filters.method || i.payment_method === filters.method));

  const paid = paidIn(invoices, days);
  const revenue = revenueOf(paid);
  const paidBy = (who: (m: PayingMember) => boolean) =>
    revenueOf(
      paid.filter((i) => {
        const member = memberById.get(i.member_id);
        return member !== undefined && who(member);
      }),
    );
  const active = members.filter((m) => isMemberActive(m, today)).length;

  // A draft was not sent and a cancelled one is not owed.
  const issued = issuedIn(invoices, days);
  const sent = issued.filter((i) => i.status !== "draft" && i.status !== "cancelled");
  const overdue = sent.filter((i) => invoiceStatusOn(i, today) === "overdue");

  // An expense belongs to the whole business, so it cannot be set against part of its money.
  const spent = input.expenses.filter(countsAsExpense);
  const expenses = narrowed || filters.method ? null : spent.reduce((sum, e) => sum + Number(e.amount ?? 0), 0);

  return {
    revenue,
    perMonth: revenue / monthsBegun(days, today),
    perMember: active > 0 ? revenue / active : null,
    fromNew: paidBy((m) => m.join_date >= days.from && m.join_date <= days.to),
    fromPlans: revenueOf(paid.filter((i) => i.type === "membership")),
    issued: sent.length,
    paid: sent.filter(isPaid).length,
    average: sent.length > 0 ? revenueOf(sent) / sent.length : null,
    overdue: overdue.length,
    overdueAmount: overdue.reduce((sum, i) => sum + amountOwed(i), 0),
    lateRate: sent.length > 0 ? (overdue.length / sent.length) * 100 : null,
    cancelled: issued.filter((i) => i.status === "cancelled").length,
    expenses,
    profit: expenses === null ? null : revenue - expenses,
    margin: expenses === null || revenue === 0 ? null : ((revenue - expenses) / revenue) * 100,
    topExpenses: expenses === null ? [] : share(spent, (e) => e.category?.trim() || "Other", (e) => Number(e.amount ?? 0)).slice(0, 5),
    /** Paid by members whose plan runs out in the next 30 days. */
    ending: paidBy((m) => isMemberActive(m, today) && m.expiry_date != null && m.expiry_date <= shiftDay(today, 30)),
    /** Paid by members who are not active any more. */
    left: paidBy((m) => !isMemberActive(m, today)),
    byBranch: share(paid, (i) => memberById.get(i.member_id)?.assigned_branch_id ?? "", resolveInvoiceGrossAmount),
    byMethod: share(paid, (i) => i.payment_method ?? "", resolveInvoiceGrossAmount),
    byPlan: share(paid, (i) => planNameOf(memberById.get(i.member_id) ?? {}), resolveInvoiceGrossAmount),
  };
}
export type FinancialFigures = ReturnType<typeof financialFigures>;
