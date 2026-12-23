// Promo codes on a business's own plans (Plans > Promo codes, and selling a plan with one).
// What a code takes off, when it is refused and how often it was used are the database's
// (supabase/migrations/20270116090000_leads_and_promo_codes.sql); these functions ask.

import { callRpc, isRecord, numberOf, records, RefusedError, textOf, textOrNull } from "./rpc";

/** Why something was refused, as a key under promoCodes.errors. */
export const PROMO_ERRORS = [
  "promo_code", "promo_value", "promo_dates", "promo_uses", "promo_taken", "promo_too_many", "promo_has_uses", "promo_gone",
  "promo_unknown", "promo_early", "promo_ended", "promo_plan", "promo_used_up", "promo_used", "promo_new_only", "promo_plan_first", "promo_slow_down",
  "not_allowed", "failed",
] as const;
export type PromoErrorKey = (typeof PROMO_ERRORS)[number];
export const promoErrorKey = (err: unknown): PromoErrorKey =>
  (err instanceof RefusedError ? PROMO_ERRORS.find((k) => k === err.key) : undefined) ?? "failed";

export const PROMO_STATES = ["on", "off", "early", "ended", "used_up"] as const;
export type PromoState = (typeof PROMO_STATES)[number];

export interface PromoCode {
  id: string;
  code: string;
  kind: "percent" | "amount";
  value: number;
  /** The plans it is for. Empty: every plan. */
  planIds: string[];
  startsOn: string | null;
  endsOn: string | null;
  maxUses: number | null;
  newOnly: boolean;
  /** Customers can send it from MTDRB Go. */
  inApp: boolean;
  active: boolean;
  state: PromoState;
  uses: number;
  /** What it has taken off, and what the sales made with it came to. */
  given: number;
  sold: number;
}

export const parsePromoCodes = (data: unknown): PromoCode[] =>
  records(data).map((c) => ({
    id: textOf(c.id), code: textOf(c.code), kind: c.kind === "amount" ? "amount" : "percent", value: numberOf(c.value),
    planIds: Array.isArray(c.plan_ids) ? c.plan_ids.filter((x): x is string => typeof x === "string") : [],
    startsOn: textOrNull(c.starts_on), endsOn: textOrNull(c.ends_on), maxUses: c.max_uses === null || c.max_uses === undefined ? null : numberOf(c.max_uses),
    newOnly: c.new_only === true, inApp: c.in_app !== false, active: c.active !== false,
    state: PROMO_STATES.find((s) => s === c.state) ?? "off", uses: numberOf(c.uses), given: numberOf(c.given), sold: numberOf(c.sold),
  }));

export const fetchPromoCodes = async (): Promise<PromoCode[]> => parsePromoCodes(await callRpc("promo_code_list"));

export type PromoCodeInput = Pick<PromoCode, "code" | "kind" | "value" | "planIds" | "startsOn" | "endsOn" | "maxUses" | "newOnly" | "inApp" | "active">;

export const savePromoCode = async (id: string | null, c: PromoCodeInput): Promise<void> => {
  await callRpc("promo_code_save", {
    p_id: id, p_code: c.code, p_kind: c.kind, p_value: c.value, p_plan_ids: c.planIds, p_starts_on: c.startsOn, p_ends_on: c.endsOn,
    p_max_uses: c.maxUses, p_new_only: c.newOnly, p_in_app: c.inApp, p_active: c.active,
  });
};

export const deletePromoCode = async (id: string): Promise<void> => { await callRpc("promo_code_delete", { p_id: id }); };

export interface PromoCodeUse {
  /** Null once the member was deleted. */
  name: string | null;
  plan: string | null;
  off: number;
  at: string;
}

export const fetchPromoCodeUses = async (id: string): Promise<PromoCodeUse[]> =>
  records(await callRpc("promo_code_people", { p_id: id })).map((u) => ({ name: textOrNull(u.name), plan: textOrNull(u.plan), off: numberOf(u.off), at: textOf(u.at) }));

export interface PromoQuote {
  code: string;
  price: number;
  off: number;
  final: number;
}

/** What a plan comes to with a code, for this member. */
export async function quotePromoCode(code: string, planId: string, memberId: string, price: number): Promise<PromoQuote> {
  const q = await callRpc("promo_code_quote", { p_code: code, p_plan_id: planId, p_member_id: memberId, p_price: price });
  const d = isRecord(q) ? q : {};
  return { code: textOf(d.code), price: numberOf(d.price), off: numberOf(d.off), final: numberOf(d.final) };
}

/** The code a member sent with their request to join or renew, while it still works for them. */
export async function fetchPromoCodeWaiting(memberId: string): Promise<{ code: string; planId: string | null } | null> {
  const d = await callRpc("promo_code_waiting", { p_member_id: memberId });
  return isRecord(d) && textOf(d.code) ? { code: textOf(d.code), planId: textOrNull(d.plan_id) } : null;
}
