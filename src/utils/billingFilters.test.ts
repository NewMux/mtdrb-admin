import { describe, expect, it } from "vitest";
import { billingFigures, filterExpenses, filterInvoices, invoiceStatusOn, NO_BILLING_FILTERS } from "./billingFilters";

const today = "2026-06-15";
const inv = (id: string, over = {}) => ({
  id, members: { first_name: "Sara", last_name: "Ali" }, status: "paid", amount: 100, total: 105, issue_date: "2026-06-02", due_date: "2026-06-09",
  created_at: `2026-06-02T0${id}:00:00Z`, metadata: { invoice_number: `INV-${id}` }, ...over,
});
const invoices = [
  inv("1"),
  inv("2", { status: "pending" }),
  inv("3", { status: "pending", due_date: "2026-06-15", total: 20.505, amount: 20.505 }),
  inv("4", { issue_date: "2026-05-10", members: { first_name: "Omar", last_name: "" }, total: 210 }),
  inv("5", { status: "cancelled", issue_date: "2026-05-31" }),
];
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe("filterInvoices", () => {
  it("newest first, by number or member", () => {
    expect(ids(filterInvoices(invoices, NO_BILLING_FILTERS, today))).toEqual(["5", "4", "3", "2", "1"]);
    expect(ids(filterInvoices(invoices, { ...NO_BILLING_FILTERS, search: " omar" }, today))).toEqual(["4"]);
    expect(ids(filterInvoices(invoices, { ...NO_BILLING_FILTERS, search: "inv-3" }, today))).toEqual(["3"]);
  });

  it("an unpaid invoice becomes overdue the day after it was due", () => {
    expect(invoices.map((i) => invoiceStatusOn(i, today))).toEqual(["paid", "overdue", "pending", "paid", "cancelled"]);
    expect(ids(filterInvoices(invoices, { ...NO_BILLING_FILTERS, status: "overdue" }, today))).toEqual(["2"]);
  });

  it("by day, both ends included, and by amount", () => {
    expect(ids(filterInvoices(invoices, { ...NO_BILLING_FILTERS, from: "2026-05-10", to: "2026-05-31" }, today))).toEqual(["5", "4"]);
    expect(ids(filterInvoices(invoices, { ...NO_BILLING_FILTERS, min: "106" }, today))).toEqual(["4"]);
    expect(ids(filterInvoices(invoices, { ...NO_BILLING_FILTERS, max: "20.505" }, today))).toEqual(["3"]);
  });
});

const expenses = [
  { id: "a", title: "June rent", category: "Rent", amount: "500", date: "2026-06-01", status: "approved" },
  { id: "b", description: "Towels", vendor: "Linen Co", amount: 40, date: "2026-06-03", status: "pending" },
  { id: "c", title: "Refused", amount: 999, date: "2026-06-04", status: "rejected" },
];

it("filterExpenses searches the title, vendor and the category as it is shown", () => {
  expect(ids(filterExpenses(expenses, NO_BILLING_FILTERS))).toEqual(["c", "b", "a"]);
  expect(ids(filterExpenses(expenses, { ...NO_BILLING_FILTERS, search: "linen" }))).toEqual(["b"]);
  expect(ids(filterExpenses(expenses, { ...NO_BILLING_FILTERS, search: "إيجار" }, () => "الإيجار"))).toEqual(["a"]);
  expect(ids(filterExpenses(expenses, { ...NO_BILLING_FILTERS, min: "41", max: "600" }))).toEqual(["a"]);
});

it("billingFigures compares this month with last month, or with nothing", () => {
  const figures = billingFigures(invoices, expenses, today);
  expect(figures.revenue).toEqual({ total: 315, month: 105, change: -50 });
  expect(figures.invoices).toEqual({ total: 5, month: 3, change: 50 });
  expect(figures.expenses).toEqual({ total: 540, month: 540, change: null });
  expect(figures.unpaid).toBeCloseTo(125.505);
  expect(figures.overdue).toBe(105);
});
