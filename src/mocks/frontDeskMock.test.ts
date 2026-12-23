import { describe, expect, it, vi } from "vitest";
import { createMockSupabaseClient } from "./mockSupabaseClient";
import { DEMO_CLASSES, DEMO_MEMBERS } from "./demoData";
import { fetchMemberActivity, fetchMemberAttention } from "../api/memberActivity";
import { bookMember, fetchRoster, setBookingStatus } from "../api/classRoster";
import { fetchMemberPage } from "../api/memberList";
import { toZonedDateString } from "../utils/periodBoundaries";

// The demo backend answers the roster and activity calls by the database's rules.
const client = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("../supabaseClient", () => ({
  supabase: {
    from: (...a: unknown[]) => (client.current as { from: (...x: unknown[]) => unknown }).from(...a),
    rpc: (...a: unknown[]) => (client.current as { rpc: (...x: unknown[]) => unknown }).rpc(...a),
  },
}));
client.current = createMockSupabaseClient();

const id = (firstName: string) => DEMO_MEMBERS.find((m) => m.first_name === firstName)?.id ?? "";
const BOXING = DEMO_CLASSES[6].id;
const list = (segment: "at_risk" | "no_visit" | "lapsed" | "regulars", days?: number) =>
  fetchMemberPage({ tenantId: DEMO_MEMBERS[0].tenant_id, page: 1, pageSize: 50, search: "", filter: "all", today: toZonedDateString(new Date(), "Asia/Riyadh"), monthStart: "", segment, days });

describe("member activity in the demo", () => {
  it("flags the members who went quiet, and not the one who always comes", async () => {
    const found = await fetchMemberActivity(DEMO_MEMBERS.map((m) => m.id));
    expect(found.get(id("Emily"))?.reasons).toEqual(["no_visit"]);
    expect(found.get(id("Mohammed"))?.reasons).toEqual(["visits_down"]);
    expect(found.get(id("Rania"))?.reasons).toEqual(["new_quiet"]);
    expect(found.get(id("Fatima"))?.reasons).toEqual([]);
    expect(found.get(id("Aisha"))?.lapsed).toBe(true);
  });

  it("shows as many members in a list as the card counts", async () => {
    const card = await fetchMemberAttention();
    expect((await list("at_risk")).total).toBe(card.atRisk);
    expect((await list("no_visit", 14)).total).toBe(card.noVisit14);
    expect((await list("lapsed")).total).toBe(card.lapsed);
    expect((await list("regulars")).rows.map((m) => m.id)).toContain(id("Fatima"));
  });
});

describe("the class roster in the demo", () => {
  it("refuses a full class and gives a freed place to the next member who may book", async () => {
    await expect(bookMember(BOXING, id("Emily"))).rejects.toMatchObject({ key: "class_full" });
    const before = await fetchRoster(BOXING);
    expect(before.waitlist.map((w) => w.memberId)).toEqual([id("Aisha"), id("Emily"), id("Rania")]);
    const after = await setBookingStatus(before.bookings[0].id, "cancelled");
    expect(after.taken).toBe(after.capacity);
    expect(after.bookings.find((b) => b.memberId === id("Emily"))).toMatchObject({ status: "booked", fromWaitlist: true });
    expect(after.waitlist.map((w) => w.memberId)).toEqual([id("Aisha"), id("Rania")]);
  });

  it("keeps the no-show for after the start", async () => {
    const roster = await fetchRoster(BOXING);
    const booked = roster.bookings.find((b) => b.status === "booked");
    await expect(setBookingStatus(booked?.id ?? "", "no_show")).rejects.toMatchObject({ key: "not_started" });
  });
});
