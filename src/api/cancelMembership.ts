// Ending a membership from the dashboard (Members > Cancel membership): now, or at the
// end of the period that is already paid. Both keep a record of who left and why on the
// member (metadata.cancellation) and give back the class places they can't use.

import { supabase } from "../supabaseClient";
import type { Json } from "../types/supabase";
import { toZonedDateString } from "../utils/periodBoundaries";
import { zonedTimeToUtc } from "date-fns-tz";

export type CancellationType = "immediate" | "end_of_period";

export const CANCELLATION_REASONS = [
  "member_request", "relocation", "financial", "health", "dissatisfied", "inactivity", "violation", "other",
] as const;
export type CancellationReason = (typeof CANCELLATION_REASONS)[number];

export interface CancelMembershipInput {
  memberId: string;
  tenantId: string;
  type: CancellationType;
  reason: CancellationReason;
  notes?: string;
  /** The gym's time zone: a membership ends with the gym's day, not the browser's. */
  timezone: string;
  now?: Date;
}

/** The last day of the membership, once cancelled, and the first instant after it. */
export function cancellationEnd(
  type: CancellationType,
  expiryDate: string | null,
  timezone: string,
  now: Date,
): { lastDay: string; bookingsFrom: Date } | null {
  const today = toZonedDateString(now, timezone);
  const expiry = expiryDate?.slice(0, 10) || null;
  if (type === "immediate") {
    // One that had already run out keeps the day it really ended.
    return { lastDay: expiry && expiry < today ? expiry : today, bookingsFrom: now };
  }
  if (!expiry || expiry < today) return null; // no paid period left to run out
  const [y, m, d] = expiry.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  return { lastDay: expiry, bookingsFrom: zonedTimeToUtc(`${next}T00:00:00`, timezone) };
}

/** Why it could not be done; `code` is a key under members.cancelForm.errors. */
export class CancelMembershipError extends Error {
  constructor(readonly code: "noPeriod" | "notAllowed" | "bookings", message: string) {
    super(message);
    this.name = "CancelMembershipError";
  }
}

/** Ends the membership and returns its last day and how many bookings were cancelled. */
export async function cancelMembership(input: CancelMembershipInput): Promise<{ lastDay: string; cancelledBookings: number }> {
  const { memberId, tenantId, type, reason, timezone } = input;
  const now = input.now ?? new Date();

  const { data: member, error: readError } = await supabase
    .from("members")
    .select("first_name, last_name, status, membership_status, expiry_date, metadata")
    .eq("id", memberId)
    .eq("tenant_id", tenantId)
    .single();
  if (readError) throw new Error(readError.message);

  const end = cancellationEnd(type, member.expiry_date, timezone, now);
  if (!end) throw new CancelMembershipError("noPeriod", "There is no paid period left to run out");

  const metadata = (member.metadata as Record<string, Json> | null) ?? {};
  const { data: changed, error: updateError } = await supabase
    .from("members")
    .update({
      // At the end of the period the member simply runs out: until then they keep coming.
      ...(type === "immediate" ? { status: "inactive", membership_status: "inactive", expiry_date: end.lastDay } : {}),
      metadata: {
        ...metadata,
        cancellation: { type, reason, notes: input.notes?.trim() || null, at: now.toISOString(), ends_on: end.lastDay },
      },
    })
    .eq("id", memberId)
    .eq("tenant_id", tenantId)
    .select("id");
  if (updateError) throw new Error(updateError.message);
  // Row level security answers a refused update with no rows, not an error.
  if (!changed?.length) throw new CancelMembershipError("notAllowed", "You can't change this member");

  let cancelledBookings = 0;
  try {
    const { data: places, error } = await supabase
      .from("class_bookings")
      .select("id, classes!inner(start_time)")
      .eq("tenant_id", tenantId)
      .eq("member_id", memberId)
      .eq("status", "booked")
      .gte("classes.start_time", end.bookingsFrom.toISOString());
    if (error) throw error;
    const ids = (places ?? []).map((p) => p.id);
    if (ids.length > 0) {
      const { data: freed, error: cancelError } = await supabase.from("class_bookings").update({ status: "cancelled" }).in("id", ids).select("id");
      if (cancelError) throw cancelError;
      // As with the member: refused rows are left out of the answer, not reported.
      if ((freed?.length ?? 0) < ids.length) throw new Error("Some bookings were not cancelled");
      cancelledBookings = ids.length;
    }
  } catch (error) {
    // Half a cancellation would leave someone who has left holding places: put the member back.
    await supabase
      .from("members")
      .update({ status: member.status, membership_status: member.membership_status, expiry_date: member.expiry_date, metadata: member.metadata })
      .eq("id", memberId)
      .eq("tenant_id", tenantId);
    throw new CancelMembershipError("bookings", (error as { message?: string }).message ?? "The bookings could not be cancelled");
  }

  // Nor may they be given a place they were waiting for: until the last day they still count
  // as a member, so the waitlist would book them into a class after it.
  const { data: queued, error: queueError } = await supabase
    .from("class_waitlist")
    .select("id, classes!inner(start_time)")
    .eq("tenant_id", tenantId)
    .eq("member_id", memberId)
    .gte("classes.start_time", end.bookingsFrom.toISOString());
  const waiting = (queued ?? []).map((w) => w.id);
  const { error: leaveError } = waiting.length > 0 ? await supabase.from("class_waitlist").delete().in("id", waiting) : { error: null };
  // The bookings are gone by now, so this can't undo the cancellation.
  if (queueError || leaveError) console.error("Leaving the waitlists failed:", queueError ?? leaveError);

  // The activity list is a convenience: failing to write to it doesn't undo a cancellation.
  await supabase.from("activities").insert({
    tenant_id: tenantId,
    type: "member",
    title: "Membership Cancelled",
    description: `Membership for ${member.first_name} ${member.last_name} ends on ${end.lastDay}`,
    status: "success",
    metadata: { member_id: memberId, type, reason, ends_on: end.lastDay },
  });

  return { lastDay: end.lastDay, cancelledBookings };
}
