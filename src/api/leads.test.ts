import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("../supabaseClient", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { convertLead, fetchLeads, leadErrorKey, LEADS_CHANGED_EVENT, moveLead, parseLeads, parseLeadSummary, saveLead } from "./leads";
import { RefusedError } from "./rpc";

beforeEach(() => {
  rpc.mockReset();
  rpc.mockResolvedValue({ data: null, error: null });
});

describe("the lead list", () => {
  it("reads who asked, and leaves out what it cannot understand", () => {
    const list = parseLeads({
      total: 2, today: "2027-01-10", counts: { new: 1, contacted: 0, trial: 1, due: 1 }, app_requests: 3,
      items: [
        { id: "a", first_name: "Noor", last_name: "", phone: "3311 2200", source: "instagram", stage: "new", next_on: "2027-01-10", created_at: "2027-01-09T10:00:00Z" },
        { id: "b", first_name: "Omar", last_name: "Nasser", source: "carrier_pigeon", stage: "trial", created_at: "2027-01-01T10:00:00Z" },
        { id: "c", first_name: "Ghost", stage: "unheard_of" },
      ],
    });
    expect(list.items.map((l) => [l.name, l.source, l.stage])).toEqual([["Noor", "instagram", "new"], ["Omar Nasser", "other", "trial"]]);
    expect(list).toMatchObject({ total: 2, appRequests: 3, counts: { due: 1, trial: 1 } });
    expect(parseLeads(null)).toMatchObject({ total: 0, items: [] });
  });

  it("asks for one page at a time", async () => {
    await fetchLeads("closed", " noor ", 100);
    expect(rpc).toHaveBeenCalledWith("lead_list", { p_view: "closed", p_search: "noor", p_limit: 100, p_offset: 100 });
  });

  it("reads where they come from", () => {
    const s = parseLeadSummary({ asked: 5, joined: 2, lost: 1, days_to_join: null, sources: [{ source: "app", asked: 3, joined: 1 }, { source: "?", asked: 9 }], reasons: [{ reason: "price", people: 1 }] });
    expect(s).toEqual({ asked: 5, joined: 2, lost: 1, daysToJoin: null, sources: [{ source: "app", asked: 3, joined: 1 }], reasons: [{ reason: "price", people: 1 }] });
    expect(parseLeadSummary({ days_to_join: 0 }).daysToJoin).toBe(0);
  });
});

describe("changing a lead", () => {
  it("tells the sidebar, and sends empty choices as nothing", async () => {
    const heard = vi.fn();
    window.addEventListener(LEADS_CHANGED_EVENT, heard);
    await saveLead(null, { firstName: "Noor", lastName: "", phone: "3311 2200", email: "", source: "phone", planId: "", note: "", nextOn: "" });
    expect(rpc).toHaveBeenLastCalledWith("lead_save", expect.objectContaining({ p_id: null, p_plan_id: null, p_next_on: null, p_source: "phone" }));
    await moveLead("a", "lost", { reason: "price" });
    expect(rpc).toHaveBeenLastCalledWith("lead_move", { p_id: "a", p_stage: "lost", p_lost_reason: "price", p_next_on: null });
    rpc.mockResolvedValue({ data: "member-1", error: null });
    expect(await convertLead("a")).toBe("member-1");
    expect(heard).toHaveBeenCalledTimes(3);
    window.removeEventListener(LEADS_CHANGED_EVENT, heard);
  });

  it("knows why it was refused", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "already on your list", code: "23505", hint: "lead_duplicate" } });
    expect(leadErrorKey(await convertLead("a").catch((e: unknown) => e))).toBe("lead_duplicate");
    rpc.mockResolvedValue({ data: null, error: { message: "no", code: "42501" } });
    expect(leadErrorKey(await convertLead("a").catch((e: unknown) => e))).toBe("not_allowed");
    expect(leadErrorKey(new RefusedError("something_new", "x"))).toBe("failed");
    expect(leadErrorKey(new Error("offline"))).toBe("failed");
  });
});
