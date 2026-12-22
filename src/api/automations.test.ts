import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("../supabaseClient", () => ({ supabase: { rpc } }));

import {
  answerFollowUp, automationErrorKey, fillTemplate, fetchFollowUps, FOLLOW_UPS_CHANGED_EVENT, parseSettings, reminderChoice, saveAutomation, unknownFields,
} from "./automations";

const rule = { kind: "renewal" as const, enabled: true, offsetDays: 7, via: ["staff" as const], templateEn: "Hi", templateAr: "مرحبًا" };

beforeEach(() => rpc.mockReset());

describe("templates", () => {
  it("names the fields a message cannot fill in", () => {
    expect(unknownFields("Hi {first_name}, {amount} {amount} {Name}", ["first_name", "gym"])).toEqual(["amount", "Name"]);
    expect(unknownFields("Hi {first_name}", ["first_name"])).toEqual([]);
  });

  it("fills what it has and leaves the rest", () => {
    expect(fillTemplate("Hi {first_name}, {gym} {what}", { first_name: "Sara", gym: "A $& B" })).toBe("Hi Sara, A $& B {what}");
  });
});

describe("answers from the database", () => {
  it("drops what it does not know", () => {
    const s = parseSettings({ email_ready: true, rules: [{ kind: "renewal", via: ["email", "pigeon"], fields: ["gym", "x"], offset_days: 7 }, { kind: "spam" }] });
    expect(s.rules).toHaveLength(1);
    expect(s.rules[0]).toMatchObject({ kind: "renewal", via: ["email"], fields: ["gym"], offsetDays: 7, enabled: false });
    expect(parseSettings(null)).toEqual({ emailReady: false, paused: false, optedOut: 0, rules: [] });
  });

  it("turns a refusal into words we have", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "x", code: "22023", hint: "fields" } });
    expect(automationErrorKey(await saveAutomation(rule).catch((e: unknown) => e))).toBe("fields");
    rpc.mockResolvedValueOnce({ data: null, error: { message: "x", code: "42501" } });
    expect(automationErrorKey(await fetchFollowUps("open").catch((e: unknown) => e))).toBe("not_allowed");
    expect(automationErrorKey(new Error("offline"))).toBe("failed");
  });

  it("tells the sidebar when a follow-up is dealt with, and not when it was refused", async () => {
    const heard = vi.fn();
    window.addEventListener(FOLLOW_UPS_CHANGED_EVENT, heard);
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await answerFollowUp("f1", false);
    expect(rpc).toHaveBeenCalledWith("followup_done", { p_id: "f1", p_sent: false });
    rpc.mockResolvedValueOnce({ data: null, error: { message: "x", code: "55000", hint: "answered" } });
    await answerFollowUp("f1", true).catch(() => undefined);
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener(FOLLOW_UPS_CHANGED_EVENT, heard);
  });

  it("reads a reminder link without changing it unless asked", async () => {
    rpc.mockResolvedValue({ data: { business: "Alpha", on: true }, error: null });
    expect(await reminderChoice("m1")).toEqual({ business: "Alpha", on: true });
    expect(rpc).toHaveBeenLastCalledWith("member_reminders_link", { p_message: "m1", p_on: null });
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await reminderChoice("m1", false)).toBeNull();
  });
});
