// The Leads page: people who asked about joining and are not members yet. The rules (a name
// and a way to reach them, one open entry per person, who becomes which member) are in
// supabase/migrations/20270116090000_leads_and_promo_codes.sql; these functions ask and read.

import { callRpc, isRecord, numberOf, records, RefusedError, textOf, textOrNull } from "./rpc";

export const LEAD_SOURCES = ["walk_in", "phone", "whatsapp", "instagram", "tiktok", "snapchat", "google", "referral", "website", "other"] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

/** Still open, in the order they usually go through them. */
export const OPEN_STAGES = ["new", "contacted", "trial"] as const;
export const LEAD_STAGES = [...OPEN_STAGES, "won", "lost"] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

export const LOST_REASONS = ["price", "location", "timing", "elsewhere", "no_answer", "other"] as const;
export type LostReason = (typeof LOST_REASONS)[number];

/** Why something was refused, as a key under leads.errors. */
export const LEAD_ERRORS = [
  "lead_name", "lead_contact", "lead_phone", "lead_email", "lead_note", "lead_day", "lead_duplicate", "lead_gone", "lead_joined", "not_allowed", "failed",
] as const;
export type LeadErrorKey = (typeof LEAD_ERRORS)[number];
export const leadErrorKey = (err: unknown): LeadErrorKey =>
  (err instanceof RefusedError ? LEAD_ERRORS.find((k) => k === err.key) : undefined) ?? "failed";

export interface Lead {
  id: string;
  firstName: string;
  lastName: string;
  name: string;
  phone: string | null;
  email: string | null;
  source: LeadSource;
  stage: LeadStage;
  planId: string | null;
  plan: string | null;
  /** What staff wrote about them. */
  note: string | null;
  /** What they wrote themselves, on the business's page. */
  message: string | null;
  fromPage: boolean;
  /** The class they asked to try. */
  className: string | null;
  classAt: string | null;
  /** The day to get back to them, yyyy-mm-dd. */
  nextOn: string | null;
  lostReason: LostReason | null;
  memberId: string | null;
  createdAt: string;
  contactedAt: string | null;
  closedAt: string | null;
}

export interface LeadList {
  total: number;
  /** Today where the business is. */
  today: string;
  counts: { new: number; contacted: number; trial: number; due: number };
  /** People waiting in Members > Requests, who asked to join in MTDRB Go. */
  appRequests: number;
  items: Lead[];
}

export function parseLeads(data: unknown): LeadList {
  const d = isRecord(data) ? data : {};
  const c = isRecord(d.counts) ? d.counts : {};
  return {
    total: numberOf(d.total),
    today: textOf(d.today),
    counts: { new: numberOf(c.new), contacted: numberOf(c.contacted), trial: numberOf(c.trial), due: numberOf(c.due) },
    appRequests: numberOf(d.app_requests),
    items: records(d.items).flatMap((i) => {
      const stage = LEAD_STAGES.find((s) => s === i.stage);
      if (!stage || !textOf(i.id)) return [];
      return [{
        id: textOf(i.id), stage, firstName: textOf(i.first_name), lastName: textOf(i.last_name),
        name: [textOf(i.first_name), textOf(i.last_name)].filter(Boolean).join(" "),
        phone: textOrNull(i.phone), email: textOrNull(i.email),
        source: LEAD_SOURCES.find((s) => s === i.source) ?? "other",
        planId: textOrNull(i.plan_id), plan: textOrNull(i.plan), note: textOrNull(i.note), nextOn: textOrNull(i.next_on),
        message: textOrNull(i.message), fromPage: i.from_page === true, className: textOrNull(i.class), classAt: textOrNull(i.class_at),
        lostReason: LOST_REASONS.find((r) => r === i.lost_reason) ?? null, memberId: textOrNull(i.member_id),
        createdAt: textOf(i.created_at), contactedAt: textOrNull(i.contacted_at), closedAt: textOrNull(i.closed_at),
      }];
    }),
  };
}

export const LEADS_PAGE = 100;

export const fetchLeads = async (view: "open" | "closed", search = "", offset = 0): Promise<LeadList> =>
  parseLeads(await callRpc("lead_list", { p_view: view, p_search: search.trim() || null, p_limit: LEADS_PAGE, p_offset: offset }));

/** Fired when a lead changed, so the sidebar's number follows. */
export const LEADS_CHANGED_EVENT = "mtdrb:leads-changed";
const changed = () => window.dispatchEvent(new Event(LEADS_CHANGED_EVENT));

export const fetchLeadsWaiting = async (): Promise<number> => numberOf(await callRpc("leads_waiting"));

export interface LeadInput {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  source: LeadSource;
  planId: string;
  note: string;
  nextOn: string;
}

export async function saveLead(id: string | null, input: LeadInput): Promise<void> {
  await callRpc("lead_save", {
    p_id: id, p_first_name: input.firstName, p_last_name: input.lastName, p_phone: input.phone, p_email: input.email,
    p_source: input.source, p_plan_id: input.planId || null, p_note: input.note, p_next_on: input.nextOn || null,
  });
  changed();
}

export async function moveLead(id: string, stage: Exclude<LeadStage, "won">, options: { reason?: LostReason; nextOn?: string | null } = {}): Promise<void> {
  await callRpc("lead_move", { p_id: id, p_stage: stage, p_lost_reason: options.reason ?? null, p_next_on: options.nextOn || null });
  changed();
}

/** They joined. Answers with the member they are now. */
export async function convertLead(id: string): Promise<string> {
  const member = textOf(await callRpc("lead_convert", { p_id: id }));
  changed();
  return member;
}

export async function deleteLead(id: string): Promise<void> {
  await callRpc("lead_delete", { p_id: id });
  changed();
}

export interface LeadSummary {
  asked: number;
  joined: number;
  lost: number;
  /** The usual number of days from asking to joining; null while nobody has. */
  daysToJoin: number | null;
  /** "app" is whoever asked in MTDRB Go. */
  sources: Array<{ source: LeadSource | "app"; asked: number; joined: number }>;
  reasons: Array<{ reason: LostReason; people: number }>;
}

export function parseLeadSummary(data: unknown): LeadSummary {
  const d = isRecord(data) ? data : {};
  return {
    asked: numberOf(d.asked), joined: numberOf(d.joined), lost: numberOf(d.lost),
    daysToJoin: d.days_to_join === null || d.days_to_join === undefined ? null : numberOf(d.days_to_join),
    sources: records(d.sources).flatMap((s) => {
      const source = ([...LEAD_SOURCES, "app"] as const).find((x) => x === s.source);
      return source ? [{ source, asked: numberOf(s.asked), joined: numberOf(s.joined) }] : [];
    }),
    reasons: records(d.reasons).flatMap((r) => {
      const reason = LOST_REASONS.find((x) => x === r.reason);
      return reason ? [{ reason, people: numberOf(r.people) }] : [];
    }),
  };
}

export const fetchLeadSummary = async (days: number): Promise<LeadSummary> => parseLeadSummary(await callRpc("lead_summary", { p_days: days }));
