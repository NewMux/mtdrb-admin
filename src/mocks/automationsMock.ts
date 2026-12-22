/**
 * Dev-only stand-in for automations and follow-ups (automation_settings,
 * automation_rule_save, automation_due_count, followups_*, followup_*,
 * member_reminders_link), used by the mock Supabase client. The demo has no email, so
 * every message waits on the Follow-ups list. Who is due follows automation_due() in
 * supabase/migrations/20270115090000_automations_and_follow_ups.sql, simplified; the
 * wording and the refusals are the same.
 *
 * Production builds never include this file (IS_MOCK_MODE is a build-time
 * constant); scripts/check-dist-no-mock.mjs enforces that.
 */

import { daysPhrase, longDay } from "../utils/reminderText";
import { DEMO_KIND_KEY } from "./demoKind";
import { memberFacts } from "./memberActivityMock";
import { addDays, isoDay } from "./memberGoalsMock";
import type { MockTables } from "./posMock";

type Row = Record<string, unknown>;
type MockResult = { data: unknown; error: { message: string; code?: string; hint?: string } | null };

interface Kind { min: number; max: number; days: number; via: string[]; fields: string[]; en: string; ar: string }

const TO_STAFF = ["email", "staff"];
const KINDS: Record<string, Kind> = {
  renewal: {
    min: 1, max: 60, days: 7, via: TO_STAFF, fields: ["first_name", "gym", "days", "date"],
    en: "Hi {first_name}, this is {gym}. Your membership ends on {date}. Would you like to renew it?",
    ar: "مرحبًا {first_name}، معك {gym}. تنتهي عضويتك في {date}. هل ترغب في التجديد؟",
  },
  expired: {
    min: 1, max: 60, days: 3, via: TO_STAFF, fields: ["first_name", "gym", "days", "date"],
    en: "Hi {first_name}, this is {gym}. Your membership ended on {date}. Would you like to come back?",
    ar: "مرحبًا {first_name}، معك {gym}. انتهت عضويتك في {date}. هل ترغب في العودة إلينا؟",
  },
  overdue_invoice: {
    min: 1, max: 60, days: 3, via: TO_STAFF, fields: ["first_name", "gym", "days", "amount", "date"],
    en: "Hi {first_name}, this is {gym}. A payment of {amount} has been due since {date}. If you have already paid, please ignore this message.",
    ar: "مرحبًا {first_name}، معك {gym}. لديك دفعة بقيمة {amount} مستحقة منذ {date}. إذا كنت قد دفعت فتجاهل هذه الرسالة.",
  },
  birthday: {
    min: 0, max: 14, days: 0, via: TO_STAFF, fields: ["first_name", "gym"],
    en: "Happy birthday, {first_name}! Best wishes from everyone at {gym}.",
    ar: "عيد ميلاد سعيد يا {first_name}! أطيب التمنيات من {gym}.",
  },
  inactive: {
    min: 7, max: 90, days: 14, via: TO_STAFF, fields: ["first_name", "gym", "days"],
    en: "Hi {first_name}, this is {gym}. We haven't seen you for {days}. Is there anything we can do to help you get back to training?",
    ar: "مرحبًا {first_name}، معك {gym}. لم نرك منذ {days}. هل يمكننا مساعدتك على العودة إلى التدريب؟",
  },
  welcome: {
    min: 0, max: 30, days: 0, via: TO_STAFF, fields: ["first_name", "gym"],
    en: "Welcome to {gym}, {first_name}! We're glad you joined. Ask us anything, any time.",
    ar: "أهلًا بك في {gym} يا {first_name}! سعداء بانضمامك إلينا. اسألنا عن أي شيء في أي وقت.",
  },
  class_reminder: {
    min: 1, max: 3, days: 1, via: ["email"], fields: ["first_name", "gym", "class", "date", "time"],
    en: "Hi {first_name}, this is {gym}. A reminder that you are booked on {class}, {date} at {time}. If you can't come, please cancel so someone else can have the place.",
    ar: "مرحبًا {first_name}، معك {gym}. نذكّرك بحجزك في {class} يوم {date} الساعة {time}. إن لم تتمكن من الحضور فألغِ الحجز ليستفيد غيرك من المكان.",
  },
};
/** On in the demo from the start, so there is something to look at. */
const DEMO_ON = ["renewal", "overdue_invoice", "inactive"];

const refuse = (message: string, code: string, hint?: string): MockResult => ({ data: null, error: { message, code, hint } });
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** A trainer's customers buy packages. */
function words(text: string): string {
  let trainer = false;
  try {
    trainer = window.sessionStorage.getItem(DEMO_KIND_KEY) === "trainer";
  } catch {
    // storage unavailable: a gym
  }
  return trainer ? text.replace("Your membership", "Your package").replace("عضويتك", "باقتك") : text;
}

interface Due { member: Row; period: string; days: number; about: string; amount?: string; class?: string; time?: string }

function due(kind: string, offset: number, tables: MockTables): Due[] {
  const today = isoDay(new Date());
  const facts = memberFacts(tables).filter((f) => f.member.reminders_ok !== false);
  if (kind === "overdue_invoice") {
    return facts.flatMap(({ member }) => {
      const owed = tables.rows("invoices").filter((i) =>
        i.member_id === member.id && ["pending", "overdue"].includes(String(i.status)) && String(i.due_date) < today);
      const newest = owed.map((i) => String(i.due_date).slice(0, 10)).filter((d) => daysBetween(d, today) >= offset).sort().pop();
      if (!newest) return [];
      const rest = owed.reduce((sum, i) => sum + Number(i.total ?? i.amount) - Number(i.paid_amount ?? 0), 0);
      return [{ member, period: newest, days: daysBetween(newest, today), about: newest, amount: `${rest.toFixed(2)} ${String(owed[0].currency ?? "USD")}` }];
    });
  }
  if (kind === "class_reminder") {
    const classes = new Map(tables.rows("classes").map((c) => [c.id, c]));
    return tables.rows("class_bookings").flatMap((b) => {
      const cls = classes.get(b.class_id);
      const member = facts.find((f) => f.member.id === b.member_id)?.member;
      const start = cls ? new Date(String(cls.start_time)) : null;
      if (!cls || !member || !start || b.status !== "booked" || start.getTime() <= Date.now() || isoDay(start) > addDays(today, offset)) return [];
      return [{ member, period: `${String(cls.id)} ${isoDay(start)}`, days: daysBetween(today, isoDay(start)), about: isoDay(start), class: String(cls.name), time: start.toTimeString().slice(0, 5) }];
    });
  }
  return facts.flatMap(({ member, current, lapsed, toExpiry, quiet, lastVisit, next }): Due[] => {
    const expiry = String(member.expiry_date ?? "").slice(0, 10);
    const joined = String(member.join_date ?? "").slice(0, 10);
    const born = String((member.metadata as Row | undefined)?.date_of_birth ?? "").slice(5, 10);
    switch (kind) {
      case "renewal":
        return current && !member.cancel_at && toExpiry !== null && toExpiry >= 0 && toExpiry <= offset ? [{ member, period: expiry, days: toExpiry, about: expiry }] : [];
      case "expired":
        return lapsed && toExpiry !== null && -toExpiry >= offset && -toExpiry <= offset + 7 ? [{ member, period: expiry, days: -toExpiry, about: expiry }] : [];
      case "inactive":
        return current && !next && quiet !== null && quiet >= offset && quiet <= offset + 14 ? [{ member, period: lastVisit ?? "none", days: quiet, about: lastVisit ?? today }] : [];
      case "welcome": {
        const age = joined ? daysBetween(joined, today) : -1;
        return current && age >= offset && age <= offset + 7 ? [{ member, period: "once", days: age, about: joined }] : [];
      }
      case "birthday": {
        const day = Array.from({ length: offset + 1 }, (_, n) => addDays(today, n)).find((d) => born !== "" && d.endsWith(born));
        return current && day ? [{ member, period: day.slice(0, 4), days: daysBetween(today, day), about: day }] : [];
      }
      default:
        return [];
    }
  });
}

function ruleRow(kind: string, tables: MockTables): Row {
  return tables.rows("automation_rules").find((r) => r.kind === kind)
    ?? { kind, enabled: DEMO_ON.includes(kind), offset_days: KINDS[kind].days, via: KINDS[kind].via, template_en: null, template_ar: null };
}

/** As automation_business(): the name in its settings, or the one it signed up with. */
function gymName(tables: MockTables): string {
  const meta = tables.rows("gym_settings")[0]?.metadata as { general?: { gym_name?: string } } | undefined;
  return meta?.general?.gym_name?.trim() || String(tables.rows("tenants")[0]?.name ?? "Demo Gym");
}

/** As automation_build(): adds what has fallen due and drops what is no longer true. */
function build(tables: MockTables) {
  const rows = tables.rows("automation_deliveries");
  const gym = gymName(tables);
  for (const kind of Object.keys(KINDS)) {
    const rule = ruleRow(kind, tables);
    const now = rule.enabled && (rule.via as string[]).includes("staff") ? due(kind, Number(rule.offset_days), tables) : [];
    for (const row of rows) {
      if (row.kind === kind && row.status === "todo" && !now.some((d) => d.member.id === row.member_id && d.period === row.period_key)) row.status = "expired";
    }
    for (const d of now) {
      if (rows.some((r) => r.kind === kind && r.member_id === d.member.id && r.period_key === d.period)) continue;
      const language = (d.member.metadata as Row | undefined)?.language === "Arabic" ? "ar" : "en";
      const values: Record<string, string> = {
        first_name: String(d.member.first_name), gym, days: daysPhrase(d.days, language), date: longDay(new Date(`${d.about}T12:00:00`), language),
        amount: d.amount ?? "", class: d.class ?? "", time: d.time ?? "",
      };
      const template = String(rule[`template_${language}`] ?? words(KINDS[kind][language]));
      rows.push({
        id: crypto.randomUUID(), member_id: d.member.id, kind, period_key: d.period, channel: "staff", status: "todo", language,
        body: template.replace(/\{(\w+)\}/g, (whole, field: string) => values[field] ?? whole), about_on: d.about, sent_at: null, created_at: new Date().toISOString(),
      });
    }
  }
  tables.persist();
}

function settings(tables: MockTables): MockResult {
  const since = Date.now() - 30 * 86_400_000;
  return {
    data: {
      email_ready: false,
      paused: false,
      opted_out: tables.rows("members").filter((m) => m.reminders_ok === false).length,
      rules: Object.entries(KINDS).map(([kind, k]) => {
        const rule = ruleRow(kind, tables);
        return {
          kind, enabled: rule.enabled, offset_days: rule.offset_days, min_days: k.min, max_days: k.max, via: rule.via, fields: k.fields,
          template_en: rule.template_en ?? words(k.en), template_ar: rule.template_ar ?? words(k.ar), default_en: words(k.en), default_ar: words(k.ar),
          sent_30: tables.rows("automation_deliveries").filter((d) => d.kind === kind && d.status === "done" && Date.parse(String(d.sent_at)) > since).length,
        };
      }),
    },
    error: null,
  };
}

const NAMES = ["automation_settings", "automation_rule_save", "automation_due_count", "followups_list", "followups_waiting", "followup_done", "followup_undo", "member_reminders_link"];
/** The demo's own link: /reminders?m=<this>. */
export const DEMO_REMINDER_ID = "00000000-0000-4000-8000-00000000a001";

export function mockAutomationsRpc(name: string, args: Record<string, unknown> = {}, tables: MockTables): MockResult | undefined {
  if (!NAMES.includes(name)) return undefined;
  const rows = tables.rows("automation_deliveries");
  const kind = KINDS[String(args.p_kind)];
  const offset = Number(args.p_offset_days);

  switch (name) {
    case "automation_settings":
      return settings(tables);

    case "automation_due_count":
      if (!kind || offset < kind.min || offset > kind.max) return refuse("The number of days is out of range", "22023", "days");
      return {
        data: due(String(args.p_kind), offset, tables).filter((d) =>
          !rows.some((r) => r.kind === args.p_kind && r.member_id === d.member.id && r.period_key === d.period && r.status !== "todo")).length,
        error: null,
      };

    case "automation_rule_save": {
      if (!kind || offset < kind.min || offset > kind.max) return refuse("The number of days is out of range", "22023", "days");
      const own = (text: unknown, original: string) => (typeof text === "string" && text.trim() && text.trim() !== words(original) ? text.trim() : null);
      const rule = {
        kind: args.p_kind, enabled: args.p_enabled, offset_days: offset, via: args.p_via,
        template_en: own(args.p_template_en, kind.en), template_ar: own(args.p_template_ar, kind.ar),
      };
      const rules = tables.rows("automation_rules");
      const at = rules.findIndex((r) => r.kind === args.p_kind);
      if (at < 0) rules.push(rule);
      else rules[at] = rule;
      for (let i = rows.length - 1; i >= 0; i -= 1) if (rows[i].kind === args.p_kind && rows[i].status === "todo") rows.splice(i, 1);
      build(tables);
      return settings(tables);
    }

    case "followups_waiting":
      build(tables);
      return { data: rows.filter((r) => r.status === "todo").length, error: null };

    case "followups_list": {
      const open = args.p_view !== "history";
      if (open) build(tables);
      const members = new Map(tables.rows("members").map((m) => [m.id, m]));
      const shown = rows.filter((r) => members.has(r.member_id) && (open ? r.status === "todo" : ["sent", "done", "skipped", "failed"].includes(String(r.status))));
      if (!open) shown.sort((a, b) => String(b.sent_at).localeCompare(String(a.sent_at)));
      return {
        data: {
          total: shown.length,
          active_rules: Object.keys(KINDS).filter((k) => ruleRow(k, tables).enabled).length,
          items: shown.map((r) => {
            const m = members.get(r.member_id) as Row;
            return {
              id: r.id, kind: r.kind, member_id: r.member_id, name: `${String(m.first_name)} ${String(m.last_name)}`.trim(), phone: m.phone ?? null,
              language: r.language, body: r.body, about_on: r.about_on, channel: r.channel, status: r.status, at: r.sent_at ?? r.created_at,
              email_failed: false, can_undo: r.status === "done" || r.status === "skipped",
            };
          }),
        },
        error: null,
      };
    }

    case "followup_done":
    case "followup_undo": {
      const row = rows.find((r) => r.id === args.p_id);
      if (!row) return refuse("Follow-up not found", "P0002", "gone");
      const undo = name === "followup_undo";
      if (undo !== (row.status === "done" || row.status === "skipped")) {
        return undo ? refuse("This can no longer be put back", "55000", "gone") : refuse("A colleague has already dealt with this", "55000", "answered");
      }
      row.status = undo ? "todo" : args.p_sent === false ? "skipped" : "done";
      row.sent_at = undo ? null : new Date().toISOString();
      tables.persist();
      return { data: null, error: null };
    }

    default: {
      if (args.p_message !== DEMO_REMINDER_ID) return { data: null, error: null };
      const choice = tables.rows("demo_reminder_choice");
      if (typeof args.p_on === "boolean") {
        choice.splice(0, choice.length, { on: args.p_on });
        tables.persist();
      }
      return { data: { business: gymName(tables), on: choice[0]?.on ?? true }, error: null };
    }
  }
}
