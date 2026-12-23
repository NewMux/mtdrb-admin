/**
 * Dev-only stand-in for promo codes (promo_code_*), used by the mock Supabase client; its
 * assign_member_plan takes a code through applyPromo(). What a code takes off and when it is
 * refused follow supabase/migrations/20270116090000_leads_and_promo_codes.sql.
 *
 * Production builds never include this file (IS_MOCK_MODE is a build-time
 * constant); scripts/check-dist-no-mock.mjs enforces that.
 */

import { addDays, isoDay } from "./memberGoalsMock";
import type { MockTables } from "./posMock";

type Row = Record<string, unknown>;
type MockResult = { data: unknown; error: { message: string; code?: string; hint?: string } | null };

const refuse = (message: string, code: string, hint?: string): MockResult => ({ data: null, error: { message, code, hint } });
const key = (code: unknown) => String(code ?? "").toUpperCase().replace(/[\s-]/g, "");

function codes(tables: MockTables): Row[] {
  const rows = tables.rows("promo_codes");
  if (rows.length === 0 && tables.rows("demo_promo_ready").length === 0) {
    tables.rows("demo_promo_ready").push({ id: "ready" });
    const today = isoDay(new Date());
    const seed = (n: number, code: string, extra: Row): Row => ({
      id: `c0de0000-0000-4000-8000-00000000000${n}`, code, kind: "percent", value: 20, plan_ids: [], starts_on: null, ends_on: null, max_uses: null,
      new_only: false, in_app: true, active: true, ...extra,
    });
    rows.push(
      seed(1, "WELCOME20", { new_only: true }),
      seed(2, "SUMMER50", { kind: "amount", value: 50, plan_ids: ["90000000-0000-0000-0000-000000000002"], ends_on: addDays(today, 20), max_uses: 40 }),
      seed(3, "NATIONALDAY", { value: 15, starts_on: addDays(today, -40), ends_on: addDays(today, -30), in_app: false }),
    );
    tables.rows("promo_code_uses").push(
      { id: "use-1", promo_code_id: "c0de0000-0000-4000-8000-000000000002", member_id: "30000000-0000-0000-0000-000000000006", plan: "Premium Monthly", off: 50, paid: 449, at: new Date(Date.now() - 3 * 86_400_000).toISOString() },
      { id: "use-2", promo_code_id: "c0de0000-0000-4000-8000-000000000003", member_id: "30000000-0000-0000-0000-000000000007", plan: "Basic Monthly", off: 44.85, paid: 254.15, at: new Date(Date.now() - 35 * 86_400_000).toISOString() },
    );
  }
  return rows;
}

function problem(c: Row | undefined, planId: unknown, memberId: unknown, tables: MockTables): string | null {
  const today = isoDay(new Date());
  if (!c || !c.active) return "promo_unknown";
  if (c.starts_on && String(c.starts_on) > today) return "promo_early";
  if (c.ends_on && String(c.ends_on) < today) return "promo_ended";
  const plans = c.plan_ids as unknown[];
  if (plans.length > 0 && planId && !plans.includes(planId)) return "promo_plan";
  const uses = tables.rows("promo_code_uses").filter((u) => u.promo_code_id === c.id);
  if (c.max_uses && uses.length >= Number(c.max_uses)) return "promo_used_up";
  if (memberId && uses.some((u) => u.member_id === memberId)) return "promo_used";
  if (c.new_only && memberId && tables.rows("invoices").some((i) => i.member_id === memberId && i.status === "paid")) return "promo_new_only";
  return null;
}

/** What `price` comes to with a code, or why it does nothing. `use` records the sale, as assign_member_plan() does. */
export function applyPromo(code: unknown, plan: { id: string; name: string }, memberId: unknown, price: number, tables: MockTables, use = false): { problem: string } | { code: string; row: Row; final: number } {
  const c = codes(tables).find((x) => x.code === key(code));
  const no = problem(c, plan.id, memberId, tables);
  if (no || !c) return { problem: no ?? "promo_unknown" };
  const cut = c.kind === "percent" ? (price * (100 - Number(c.value))) / 100 : Math.max(price - Number(c.value), 0);
  const final = Math.round(cut * 100) / 100;
  if (use) {
    tables.rows("promo_code_uses").push({ id: crypto.randomUUID(), promo_code_id: c.id, member_id: memberId, plan: plan.name, off: price - final, paid: final, at: new Date().toISOString() });
    tables.persist();
  }
  return { code: String(c.code), row: c, final };
}

export function mockPromoCodesRpc(name: string, args: Record<string, unknown> = {}, tables: MockTables): MockResult | undefined {
  if (!name.startsWith("promo_code_")) return undefined;
  const rows = codes(tables);
  const uses = tables.rows("promo_code_uses");
  const sum = (of: Row[], field: string) => of.reduce((n, u) => n + Number(u[field] ?? 0), 0);

  switch (name) {
    case "promo_code_list":
      return {
        data: rows.map((c) => {
          const own = uses.filter((u) => u.promo_code_id === c.id);
          const no = problem(c, null, null, tables);
          return {
            ...c, uses: own.length, given: sum(own, "off"), sold: sum(own, "paid"),
            state: no === null ? "on" : no === "promo_unknown" ? "off" : no.replace("promo_", ""),
          };
        }),
        error: null,
      };

    case "promo_code_people": {
      const members = new Map(tables.rows("members").map((m) => [m.id, m]));
      return {
        data: uses.filter((u) => u.promo_code_id === args.p_id).map((u) => ({ member_id: u.member_id, name: members.get(u.member_id as string)?.full_name ?? null, plan: u.plan, off: u.off, at: u.at })),
        error: null,
      };
    }

    case "promo_code_quote": {
      const plan = tables.rows("plans").find((p) => p.id === args.p_plan_id);
      if (!plan) return refuse("Plan not found", "P0002");
      const price = Number(args.p_price ?? plan.price);
      const q = applyPromo(args.p_code, { id: String(plan.id), name: String(plan.name) }, args.p_member_id, price, tables);
      if ("problem" in q) return refuse("This code cannot be used here", "22023", q.problem);
      return { data: { code: q.code, kind: q.row.kind, value: q.row.value, price, final: q.final, off: price - q.final }, error: null };
    }

    // The code a customer sent with a request that was accepted, or to renew.
    case "promo_code_waiting": {
      const sent = [
        ...tables.rows("join_requests").filter((r) => r.member_id === args.p_member_id && r.status === "accepted"),
        ...tables.rows("membership_requests").filter((r) => r.member_id === args.p_member_id && r.kind === "renew" && ["pending", "approved"].includes(String(r.status))),
      ].find((r) => r.promo_code && problem(rows.find((c) => c.code === key(r.promo_code)), r.plan_id, args.p_member_id, tables) === null);
      return { data: sent ? { code: key(sent.promo_code), plan_id: sent.plan_id ?? null } : null, error: null };
    }

    case "promo_code_save": {
      const code = key(args.p_code);
      const value = Number(args.p_value);
      if (!/^[A-Z0-9]{3,20}$/.test(code)) return refuse("A code is 3 to 20 letters and digits", "22023", "promo_code");
      if (!(value > 0) || value > (args.p_kind === "percent" ? 100 : 999_999)) return refuse("The discount is out of range", "22023", "promo_value");
      if (args.p_starts_on && args.p_ends_on && String(args.p_ends_on) < String(args.p_starts_on)) return refuse("It ends before it starts", "22023", "promo_dates");
      if (args.p_max_uses !== null && (!Number.isInteger(args.p_max_uses) || Number(args.p_max_uses) < 1)) return refuse("The number of uses is out of range", "22023", "promo_uses");
      if (rows.some((c) => c.code === code && c.id !== args.p_id)) return refuse("You already have this code", "23505", "promo_taken");
      const values = {
        code, kind: args.p_kind, value, plan_ids: args.p_plan_ids ?? [], starts_on: args.p_starts_on, ends_on: args.p_ends_on, max_uses: args.p_max_uses,
        new_only: args.p_new_only, in_app: args.p_in_app, active: args.p_active,
      };
      const existing = rows.find((c) => c.id === args.p_id);
      if (existing) Object.assign(existing, values);
      else rows.unshift({ id: crypto.randomUUID(), ...values });
      tables.persist();
      return { data: existing?.id ?? rows[0].id, error: null };
    }

    case "promo_code_delete": {
      if (uses.some((u) => u.promo_code_id === args.p_id)) return refuse("This code has been used: turn it off instead", "55000", "promo_has_uses");
      const at = rows.findIndex((c) => c.id === args.p_id);
      if (at < 0) return refuse("Code not found", "P0002", "promo_gone");
      rows.splice(at, 1);
      tables.persist();
      return { data: null, error: null };
    }

    default:
      return undefined;
  }
}
