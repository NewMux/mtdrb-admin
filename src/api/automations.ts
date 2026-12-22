// Automations (Settings > Automations), the Follow-ups list, and the page behind the link
// at the foot of a reminder email. The database decides who a message is about, what it
// says and that nobody gets it twice (supabase/migrations/
// 20270115090000_automations_and_follow_ups.sql); these functions ask and read.

import { supabase } from "../supabaseClient";

export const AUTOMATION_KINDS = ["renewal", "expired", "overdue_invoice", "birthday", "inactive", "welcome", "class_reminder"] as const;
export type AutomationKind = (typeof AUTOMATION_KINDS)[number];

export const AUTOMATION_WAYS = ["email", "app", "staff"] as const;
export type AutomationWay = (typeof AUTOMATION_WAYS)[number];

export const AUTOMATION_FIELDS = ["first_name", "gym", "days", "amount", "date", "class", "time"] as const;
export type AutomationField = (typeof AUTOMATION_FIELDS)[number];

/** The longest message the database takes. */
export const MESSAGE_LIMIT = 600;

/** Why something was refused, as a key under automations.errors. */
export const AUTOMATION_ERRORS = ["days", "via", "length", "fields", "answered", "gone", "not_allowed", "failed"] as const;
export type AutomationErrorKey = (typeof AUTOMATION_ERRORS)[number];

export class AutomationError extends Error {
  constructor(readonly key: AutomationErrorKey, message: string) {
    super(message);
    this.name = "AutomationError";
  }
}

export const automationErrorKey = (err: unknown): AutomationErrorKey => (err instanceof AutomationError ? err.key : "failed");

type DbError = { message: string; code?: string; hint?: string | null };
const client = supabase as unknown as {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: DbError | null }>;
};

async function call(fn: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await client.rpc(fn, args);
  if (error) {
    const key = AUTOMATION_ERRORS.find((k) => k === error.hint) ?? (error.code === "42501" ? "not_allowed" : "failed");
    throw new AutomationError(key, error.message);
  }
  return data;
}

type Rec = Record<string, unknown>;
const isRecord = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const list = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter(isRecord) : []);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const count = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
const known = <T extends string>(v: unknown, allowed: readonly T[]): T[] =>
  Array.isArray(v) ? allowed.filter((a) => v.includes(a)) : [];

// --- Settings ----------------------------------------------------------------------

export interface AutomationRule {
  kind: AutomationKind;
  enabled: boolean;
  offsetDays: number;
  minDays: number;
  maxDays: number;
  via: AutomationWay[];
  fields: AutomationField[];
  templateEn: string;
  templateAr: string;
  defaultEn: string;
  defaultAr: string;
  /** Messages in the last 30 days. */
  sent: number;
}

export interface AutomationSettings {
  /** Whether MTDRB can send email right now. */
  emailReady: boolean;
  /** MTDRB has paused everybody's reminders for now. */
  paused: boolean;
  /** Members with reminders turned off. */
  optedOut: number;
  rules: AutomationRule[];
}

export function parseSettings(data: unknown): AutomationSettings {
  const d = isRecord(data) ? data : {};
  return {
    emailReady: d.email_ready === true,
    paused: d.paused === true,
    optedOut: count(d.opted_out),
    rules: list(d.rules).flatMap((r) => {
      const kind = AUTOMATION_KINDS.find((k) => k === r.kind);
      if (!kind) return [];
      return [{
        kind,
        enabled: r.enabled === true,
        offsetDays: count(r.offset_days),
        minDays: count(r.min_days),
        maxDays: count(r.max_days),
        via: known(r.via, AUTOMATION_WAYS),
        fields: known(r.fields, AUTOMATION_FIELDS),
        templateEn: text(r.template_en),
        templateAr: text(r.template_ar),
        defaultEn: text(r.default_en),
        defaultAr: text(r.default_ar),
        sent: count(r.sent_30),
      }];
    }),
  };
}

export const fetchAutomations = async (): Promise<AutomationSettings> => parseSettings(await call("automation_settings"));

/** How many members the rule would be about now. */
export const fetchDueCount = async (kind: AutomationKind, offsetDays: number): Promise<number> =>
  count(await call("automation_due_count", { p_kind: kind, p_offset_days: offsetDays }));

export type AutomationInput = Pick<AutomationRule, "kind" | "enabled" | "offsetDays" | "via" | "templateEn" | "templateAr">;

export async function saveAutomation(rule: AutomationInput): Promise<AutomationSettings> {
  const answer = parseSettings(await call("automation_rule_save", {
    p_kind: rule.kind, p_enabled: rule.enabled, p_offset_days: rule.offsetDays, p_via: rule.via,
    p_template_en: rule.templateEn, p_template_ar: rule.templateAr,
  }));
  followUpsChanged();
  return answer;
}

/** The {words in braces} of a message that this automation has no value for. */
export function unknownFields(template: string, fields: readonly AutomationField[]): string[] {
  const used = [...template.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
  return [...new Set(used.filter((f) => !(fields as readonly string[]).includes(f)))];
}

export const fillTemplate = (template: string, values: Partial<Record<AutomationField, string>>): string =>
  template.replace(/\{(\w+)\}/g, (whole, field: AutomationField) => values[field] ?? whole);

// --- Follow-ups --------------------------------------------------------------------

/** Fired when a follow-up was dealt with, so the sidebar's number follows. */
export const FOLLOW_UPS_CHANGED_EVENT = "mtdrb:follow-ups-changed";
const followUpsChanged = () => window.dispatchEvent(new Event(FOLLOW_UPS_CHANGED_EVENT));

export const FOLLOW_UP_STATUSES = ["todo", "sent", "done", "skipped", "failed"] as const;
export type FollowUpStatus = (typeof FOLLOW_UP_STATUSES)[number];

export interface FollowUp {
  id: string;
  kind: AutomationKind;
  name: string;
  phone: string | null;
  language: "en" | "ar";
  body: string;
  channel: AutomationWay;
  status: FollowUpStatus;
  /** When it was sent or dealt with, or when it came onto the list. */
  at: string;
  /** It was meant to go by email, which did not work. */
  emailFailed: boolean;
  canUndo: boolean;
}

export interface FollowUpList {
  total: number;
  activeRules: number;
  items: FollowUp[];
}

export function parseFollowUps(data: unknown): FollowUpList {
  const d = isRecord(data) ? data : {};
  return {
    total: count(d.total),
    activeRules: count(d.active_rules),
    items: list(d.items).flatMap((i) => {
      const kind = AUTOMATION_KINDS.find((k) => k === i.kind);
      const status = FOLLOW_UP_STATUSES.find((s) => s === i.status);
      if (!kind || !status) return [];
      return [{
        id: text(i.id), kind, status, name: text(i.name), phone: text(i.phone) || null, body: text(i.body), at: text(i.at),
        language: i.language === "ar" ? "ar" : "en",
        channel: AUTOMATION_WAYS.find((w) => w === i.channel) ?? "staff",
        emailFailed: i.email_failed === true, canUndo: i.can_undo === true,
      }];
    }),
  };
}

export const fetchFollowUps = async (view: "open" | "history"): Promise<FollowUpList> =>
  parseFollowUps(await call("followups_list", { p_view: view }));

export const fetchFollowUpsWaiting = async (): Promise<number> => count(await call("followups_waiting"));

/** Sent by hand (true), or not needed (false). */
export async function answerFollowUp(id: string, sent: boolean): Promise<void> {
  await call("followup_done", { p_id: id, p_sent: sent });
  followUpsChanged();
}

export async function undoFollowUp(id: string): Promise<void> {
  await call("followup_undo", { p_id: id });
  followUpsChanged();
}

// --- The link in an email ----------------------------------------------------------

export interface ReminderChoice {
  business: string;
  on: boolean;
}

/** Reads, or with `on` changes, whether a business may send reminders to whoever got this email. Null: no such link. */
export async function reminderChoice(message: string, on?: boolean): Promise<ReminderChoice | null> {
  const data = await call("member_reminders_link", { p_message: message, p_on: on ?? null });
  return isRecord(data) ? { business: text(data.business), on: data.on === true } : null;
}
