/**
 * Dev-only stand-in for the Leads page (lead_*, leads_waiting), used by the mock Supabase
 * client. The refusals and the figures follow
 * supabase/migrations/20270116090000_leads_and_promo_codes.sql, simplified.
 *
 * Production builds never include this file (IS_MOCK_MODE is a build-time
 * constant); scripts/check-dist-no-mock.mjs enforces that.
 */

import { addDays, isoDay } from "./memberGoalsMock";
import type { MockTables } from "./posMock";

type Row = Record<string, unknown>;
type MockResult = { data: unknown; error: { message: string; code?: string; hint?: string } | null };

const refuse = (message: string, code: string, hint?: string): MockResult => ({ data: null, error: { message, code, hint } });
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
export const phoneKey = (v: unknown) => String(v ?? "").replace(/\D/g, "").slice(-8);

/** Who has asked at the demo gym. Filled the first time it is looked at. */
export function demoLeads(tables: MockTables): Row[] {
  const rows = tables.rows("leads");
  if (rows.length === 0 && tables.rows("demo_leads_ready").length === 0) {
    tables.rows("demo_leads_ready").push({ id: "ready" });
    const today = isoDay(new Date());
    const seed = (n: number, first: string, last: string, extra: Row): Row => ({
      id: `1ead0000-0000-4000-8000-00000000000${n}`, first_name: first, last_name: last, phone: null, email: null, source: "walk_in", stage: "new", plan_id: null,
      note: null, message: null, from_page: false, class: null, class_at: null, next_on: null, lost_reason: null, member_id: null, contacted_at: null, closed_at: null, ...extra,
    });
    rows.push(
      seed(1, "Noor", "Al Khalifa", { phone: "3311 2200", source: "instagram", next_on: today, plan_id: "90000000-0000-0000-0000-000000000002", note: "Asked about the ladies' classes in the evening.", created_at: daysAgo(1) }),
      seed(2, "Rashid", "Saleh", { phone: "+973 3322 4400", source: "walk_in", created_at: daysAgo(0) }),
      seed(3, "Dana", "Yusuf", { email: "dana@email.demo", source: "website", from_page: true, message: "Is there a class for beginners in the evening?", stage: "contacted", next_on: addDays(today, 3), created_at: daysAgo(4), contacted_at: daysAgo(3) }),
      seed(4, "Omar", "Nasser", { phone: "+973 3344 5500", source: "referral", stage: "trial", next_on: addDays(today, 1), note: "Trial class with Ahmed.", created_at: daysAgo(6), contacted_at: daysAgo(5) }),
      seed(5, "Hind", "Jaber", { phone: "+973 3355 6600", source: "instagram", stage: "lost", lost_reason: "price", created_at: daysAgo(30), contacted_at: daysAgo(29), closed_at: daysAgo(20) }),
      seed(6, "Youssef", "Ibrahim", { phone: "+966 55 600 6006", source: "whatsapp", stage: "won", member_id: "30000000-0000-0000-0000-000000000006", created_at: daysAgo(12), contacted_at: daysAgo(11), closed_at: daysAgo(7) }),
    );
  }
  return rows;
}

const isOpen = (r: Row) => !["won", "lost"].includes(String(r.stage));

export function mockLeadsRpc(name: string, args: Record<string, unknown> = {}, tables: MockTables): MockResult | undefined {
  if (!/^leads?_/.test(name)) return undefined;
  const rows = demoLeads(tables);
  const today = isoDay(new Date());
  const due = (r: Row) => isOpen(r) && r.next_on !== null && String(r.next_on) <= today;
  const row = rows.find((r) => r.id === args.p_id);
  const plans = new Map(tables.rows("plans").map((p) => [p.id, p.name]));

  switch (name) {
    case "leads_waiting":
      return { data: rows.filter((r) => due(r) || (r.stage === "new" && r.next_on === null)).length, error: null };

    case "lead_list": {
      const words = String(args.p_search ?? "").toLowerCase().trim();
      const digits = words.replace(/\D/g, "");
      const shown = rows
        .filter((r) => isOpen(r) === (args.p_view !== "closed"))
        .filter((r) => !words || [r.first_name, r.last_name, r.email, r.note].join(" ").toLowerCase().includes(words)
          || (digits.length > 2 && String(r.phone ?? "").replace(/\D/g, "").includes(digits)))
        .sort((a, b) => (args.p_view === "closed"
          ? String(b.closed_at).localeCompare(String(a.closed_at))
          : String(a.next_on ?? "0").localeCompare(String(b.next_on ?? "0")) || String(b.created_at).localeCompare(String(a.created_at))));
      const from = Number(args.p_offset ?? 0);
      return {
        data: {
          total: shown.length, today,
          counts: { ...Object.fromEntries(["new", "contacted", "trial"].map((s) => [s, rows.filter((r) => r.stage === s).length])), due: rows.filter(due).length },
          app_requests: tables.rows("join_requests").filter((r) => r.status === "pending").length,
          items: shown.slice(from, from + Number(args.p_limit ?? 100)).map((r) => ({ ...r, plan: plans.get(r.plan_id as string) ?? null })),
        },
        error: null,
      };
    }

    case "lead_save": {
      const first = text(args.p_first_name);
      const phone = text(args.p_phone);
      const email = text(args.p_email);
      if (!first) return refuse("A lead needs a name", "22023", "lead_name");
      if (phone && phoneKey(phone).length < 7) return refuse("This phone number is not complete", "22023", "lead_phone");
      if (email && !/^\S+@\S+\.\S+$/.test(email)) return refuse("This email address is not complete", "22023", "lead_email");
      if (!phone && !email) return refuse("A lead needs a phone number or an email address", "22023", "lead_contact");
      if (rows.some((r) => r.id !== args.p_id && isOpen(r) && ((phone && r.phone && phoneKey(r.phone) === phoneKey(phone)) || (email && r.email === email)))) {
        return refuse("This person is already on your list", "23505", "lead_duplicate");
      }
      const values = { first_name: first, last_name: text(args.p_last_name) ?? "", phone, email, source: args.p_source, plan_id: args.p_plan_id ?? null, note: text(args.p_note), next_on: args.p_next_on ?? null };
      if (args.p_id && !row) return refuse("Lead not found", "P0002", "lead_gone");
      if (row) Object.assign(row, values);
      else rows.push({ id: crypto.randomUUID(), stage: "new", lost_reason: null, member_id: null, created_at: new Date().toISOString(), contacted_at: null, closed_at: null, ...values });
      tables.persist();
      return { data: row?.id ?? rows[rows.length - 1].id, error: null };
    }

    case "lead_move":
      if (!row) return refuse("Lead not found", "P0002", "lead_gone");
      if (row.stage === "won") return refuse("This person has already joined", "55000", "lead_joined");
      Object.assign(row, {
        stage: args.p_stage, next_on: args.p_stage === "lost" ? null : args.p_next_on ?? null, lost_reason: args.p_stage === "lost" ? args.p_lost_reason ?? "other" : null,
        closed_at: args.p_stage === "lost" ? new Date().toISOString() : null,
        contacted_at: args.p_stage === "new" ? row.contacted_at : row.contacted_at ?? new Date().toISOString(),
      });
      tables.persist();
      return { data: null, error: null };

    case "lead_convert": {
      if (!row) return refuse("Lead not found", "P0002", "lead_gone");
      if (row.stage === "won") return refuse("This person has already joined", "55000", "lead_joined");
      const members = tables.rows("members");
      const known = members.find((m) => (row.phone && phoneKey(m.phone) === phoneKey(row.phone)) || (row.email && m.email === row.email));
      const id = known ? String(known.id) : crypto.randomUUID();
      if (!known) {
        const full = [row.first_name, row.last_name].filter(Boolean).join(" ");
        members.unshift({
          id, tenant_id: members[0]?.tenant_id, first_name: row.first_name, last_name: row.last_name, name: full, full_name: full, email: row.email, phone: row.phone,
          status: "pending", membership_type: "New", membership_status: "inactive", join_date: today, expiry_date: null, metadata: { source: "lead" }, created_at: new Date().toISOString(),
        });
      }
      Object.assign(row, { stage: "won", member_id: id, next_on: null, closed_at: new Date().toISOString() });
      tables.persist();
      return { data: id, error: null };
    }

    case "lead_delete":
      if (!row) return refuse("Lead not found", "P0002", "lead_gone");
      rows.splice(rows.indexOf(row), 1);
      tables.persist();
      return { data: null, error: null };

    case "lead_summary": {
      const recent = rows.filter((r) => Date.parse(String(r.created_at)) > Date.now() - Number(args.p_days ?? 90) * 86_400_000);
      const joins = tables.rows("join_requests");
      const tally = (key: string, of: Row[]) => [...new Set(of.map((r) => r[key]))].map((value) => ({ value, rows: of.filter((r) => r[key] === value) }));
      const sources = tally("source", recent).map((g) => ({ source: g.value, asked: g.rows.length, joined: g.rows.filter((r) => r.stage === "won").length }));
      if (joins.length > 0) sources.push({ source: "app", asked: joins.length, joined: joins.filter((r) => r.status === "accepted").length });
      sources.sort((a, b) => b.asked - a.asked);
      const spans = recent.filter((r) => r.stage === "won").map((r) => Math.round((Date.parse(String(r.closed_at)) - Date.parse(String(r.created_at))) / 86_400_000)).sort((a, b) => a - b);
      return {
        data: {
          asked: sources.reduce((n, s) => n + s.asked, 0), joined: sources.reduce((n, s) => n + s.joined, 0), lost: recent.filter((r) => r.stage === "lost").length,
          days_to_join: spans[Math.floor(spans.length / 2)] ?? null, sources,
          reasons: tally("lost_reason", recent.filter((r) => r.stage === "lost")).map((g) => ({ reason: g.value, people: g.rows.length })),
        },
        error: null,
      };
    }

    default:
      return undefined;
  }
}
