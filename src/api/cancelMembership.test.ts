import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; verb: string; values?: Record<string, unknown>; filters: Array<[string, string, unknown]> };
const calls: Call[] = [];
let member: Record<string, unknown>;
let bookingsError: { message: string } | null = null;
let memberRowsChanged = 1;
let bookingRowsFreed = 2;

vi.mock("../supabaseClient", () => ({
  supabase: {
    from: (table: string) => {
      const call: Call = { table, verb: "select", filters: [] };
      calls.push(call);
      const answer = () => {
        if (table === "members") return call.verb === "select" ? { data: member, error: null } : { data: Array(memberRowsChanged).fill({ id: "m1" }), error: null };
        if (table === "class_bookings") {
          if (bookingsError) return { data: null, error: bookingsError };
          return { data: [{ id: "b1" }, { id: "b2" }].slice(0, call.verb === "update" ? bookingRowsFreed : 2), error: null };
        }
        if (table === "class_waitlist") return { data: [{ id: "w1" }], error: null };
        return { data: null, error: null };
      };
      const q: Record<string, unknown> = {
        select: () => q,
        update: (values: Record<string, unknown>) => Object.assign(call, { verb: "update", values }) && q,
        insert: (values: Record<string, unknown>) => Object.assign(call, { verb: "insert", values }) && q,
        delete: () => Object.assign(call, { verb: "delete" }) && q,
        single: () => Promise.resolve(answer()),
        then: (resolve: (v: unknown) => unknown) => Promise.resolve(answer()).then(resolve),
      };
      for (const op of ["eq", "gte", "in"]) q[op] = (field: string, value: unknown) => call.filters.push([op, field, value]) && q;
      return q;
    },
  },
}));

import { cancelMembership, cancellationEnd } from "./cancelMembership";

// 22:30 UTC on the 9th is already the 10th in Bahrain.
const now = new Date("2026-06-09T22:30:00Z");
const input = { memberId: "m1", tenantId: "t1", reason: "relocation", timezone: "Asia/Bahrain", now } as const;
const bookingsAsked = () => calls.find((c) => c.table === "class_bookings" && c.verb === "select")?.filters.find(([, f]) => f === "classes.start_time")?.[2];

beforeEach(() => {
  calls.length = 0;
  bookingsError = null;
  memberRowsChanged = 1;
  bookingRowsFreed = 2;
  member = { first_name: "Sara", last_name: "Hassan", status: "active", membership_status: "active", expiry_date: "2026-06-30", metadata: { address: "Road 12" } };
});

describe("cancellationEnd", () => {
  it("uses the gym's day, and keeps the day a finished membership really ended", () => {
    expect(cancellationEnd("immediate", "2026-06-30", "Asia/Bahrain", now)?.lastDay).toBe("2026-06-10");
    expect(cancellationEnd("immediate", null, "Asia/Bahrain", now)?.lastDay).toBe("2026-06-10");
    expect(cancellationEnd("immediate", "2026-05-01", "Asia/Bahrain", now)?.lastDay).toBe("2026-05-01");
  });

  it("has no end of period without a paid period left", () => {
    expect(cancellationEnd("end_of_period", null, "Asia/Bahrain", now)).toBeNull();
    expect(cancellationEnd("end_of_period", "2026-06-09", "Asia/Bahrain", now)).toBeNull();
  });
});

describe("cancelMembership", () => {
  it("now: inactive from today, and every class that hasn't started is given back", async () => {
    await expect(cancelMembership({ ...input, type: "immediate" })).resolves.toEqual({ lastDay: "2026-06-10", cancelledBookings: 2 });
    const update = calls.find((c) => c.table === "members" && c.verb === "update");
    expect(update?.values).toMatchObject({
      status: "inactive", expiry_date: "2026-06-10",
      metadata: { address: "Road 12", cancellation: { type: "immediate", reason: "relocation", ends_on: "2026-06-10" } },
    });
    expect(bookingsAsked()).toBe(now.toISOString());
    expect(calls.find((c) => c.table === "class_bookings" && c.verb === "update")).toMatchObject({ values: { status: "cancelled" }, filters: [["in", "id", ["b1", "b2"]]] });
  });

  it("end of period: the member stays active, and only classes after the last day are given back", async () => {
    await cancelMembership({ ...input, type: "end_of_period" });
    const update = calls.find((c) => c.table === "members" && c.verb === "update");
    expect(update?.values).not.toHaveProperty("status");
    expect(update?.values).not.toHaveProperty("expiry_date");
    expect(update?.values).toMatchObject({ metadata: { cancellation: { ends_on: "2026-06-30" } } });
    expect(bookingsAsked()).toBe("2026-06-30T21:00:00.000Z"); // midnight after the 30th in Bahrain
  });

  it("puts the member back as they were when the bookings can't be cancelled", async () => {
    bookingsError = { message: "boom" };
    await expect(cancelMembership({ ...input, type: "immediate" })).rejects.toMatchObject({ code: "bookings" });
    const updates = calls.filter((c) => c.table === "members" && c.verb === "update");
    expect(updates[1].values).toEqual({ status: "active", membership_status: "active", expiry_date: "2026-06-30", metadata: { address: "Road 12" } });
  });

  it("puts the member back when the database quietly leaves bookings uncancelled", async () => {
    bookingRowsFreed = 0;
    await expect(cancelMembership({ ...input, type: "immediate" })).rejects.toMatchObject({ code: "bookings" });
    expect(calls.filter((c) => c.table === "members" && c.verb === "update")[1].values).toMatchObject({ status: "active" });
  });

  it("leaves the waitlists of classes after the last day, so no place is given to someone who is leaving", async () => {
    await cancelMembership({ ...input, type: "end_of_period" });
    const [asked, left] = calls.filter((c) => c.table === "class_waitlist");
    expect(asked.filters).toContainEqual(["gte", "classes.start_time", "2026-06-30T21:00:00.000Z"]);
    expect(left).toMatchObject({ verb: "delete", filters: [["in", "id", ["w1"]]] });
  });

  it("says so when the database refuses the change", async () => {
    memberRowsChanged = 0;
    await expect(cancelMembership({ ...input, type: "immediate" })).rejects.toMatchObject({ code: "notAllowed" });
    expect(calls.some((c) => c.table === "class_bookings")).toBe(false);
  });
});
