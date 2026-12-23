import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("../supabaseClient", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import en from "../i18n";
import ar from "../i18n.ar";
import { fetchPromoCodeWaiting, parsePromoCodes, PROMO_ERRORS, promoErrorKey, quotePromoCode, savePromoCode } from "./promoCodes";
import { LEAD_ERRORS, LEAD_SOURCES, LEAD_STAGES, LOST_REASONS } from "./leads";
import { PROMO_PROBLEMS } from "./portal";

beforeEach(() => {
  rpc.mockReset();
  rpc.mockResolvedValue({ data: null, error: null });
});

describe("promo codes", () => {
  it("reads the list", () => {
    const [code] = parsePromoCodes([{ id: "1", code: "SUMMER50", kind: "amount", value: "50.00", plan_ids: ["p1", 7], max_uses: null, new_only: true, in_app: false, active: true, state: "used_up", uses: 3, given: 150, sold: 1200 }]);
    expect(code).toEqual({
      id: "1", code: "SUMMER50", kind: "amount", value: 50, planIds: ["p1"], startsOn: null, endsOn: null, maxUses: null, newOnly: true, inApp: false, active: true,
      state: "used_up", uses: 3, given: 150, sold: 1200,
    });
    expect(parsePromoCodes(null)).toEqual([]);
  });

  it("saves every choice", async () => {
    await savePromoCode(null, { code: "NEW10", kind: "percent", value: 10, planIds: [], startsOn: null, endsOn: "2027-02-01", maxUses: 5, newOnly: false, inApp: true, active: true });
    expect(rpc).toHaveBeenCalledWith("promo_code_save", {
      p_id: null, p_code: "NEW10", p_kind: "percent", p_value: 10, p_plan_ids: [], p_starts_on: null, p_ends_on: "2027-02-01", p_max_uses: 5, p_new_only: false, p_in_app: true, p_active: true,
    });
  });

  it("quotes a price, or says why the code does nothing", async () => {
    rpc.mockResolvedValue({ data: { code: "NEW10", price: 100, off: 10, final: 90 }, error: null });
    expect(await quotePromoCode("new10", "p1", "m1", 100)).toEqual({ code: "NEW10", price: 100, off: 10, final: 90 });
    rpc.mockResolvedValue({ data: null, error: { message: "This code cannot be used here", code: "22023", hint: "promo_ended" } });
    expect(promoErrorKey(await quotePromoCode("OLD", "p1", "m1", 100).catch((e: unknown) => e))).toBe("promo_ended");
  });

  it("finds the code a customer sent, if there is one", async () => {
    expect(await fetchPromoCodeWaiting("m1")).toBeNull();
    rpc.mockResolvedValue({ data: { code: "NEW10", plan_id: null }, error: null });
    expect(await fetchPromoCodeWaiting("m1")).toEqual({ code: "NEW10", planId: null });
  });
});

// These keys are built from stored values, which the scan in i18nKeys.test.ts cannot see.
it("every value and refusal has words in both languages", () => {
  const books = [en.getResourceBundle("en", "translation"), ar.translation] as Array<Record<string, never>>;
  const keys = [
    ...LEAD_ERRORS.map((k) => `leads.errors.${k}`), ...LEAD_STAGES.map((k) => `leads.stages.${k}`), ...[...LEAD_SOURCES, "app"].map((k) => `leads.sources.${k}`),
    ...LOST_REASONS.map((k) => `leads.reasons.${k}`), ...PROMO_ERRORS.map((k) => `promoCodes.errors.${k}`), ...PROMO_PROBLEMS.map((k) => `portal.promo.problems.${k}`),
  ];
  for (const book of books) {
    const missing = keys.filter((key) => typeof key.split(".").reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], book) !== "string");
    expect(missing).toEqual([]);
  }
});
