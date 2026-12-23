import { supabase } from "../supabaseClient";
import type { ActivityBooking, ActivityClass } from "../utils/classStats";
import { fetchAllRows } from "../utils/fetchAllRows";

export interface ActivityMember {
  status: string | null;
  plan_id?: string | null;
  membership_type: string | null;
  metadata: unknown;
}
export type ActivityBookingRow = ActivityBooking & { members: ActivityMember | null };

/**
 * A business's classes that start in [from, to) and the bookings on them. The bookings go by
 * their class's day (the inner join), not by the day they were made. Paged: one answer holds
 * at most 1000 rows, which a busy gym passes in a month.
 */
export async function fetchClassActivity(tenantId: string, from: Date, to: Date): Promise<{ classes: ActivityClass[]; bookings: ActivityBookingRow[] }> {
  const start = from.toISOString();
  const end = to.toISOString();
  const [classes, bookings] = await Promise.all([
    fetchAllRows<ActivityClass>((a, b) =>
      supabase
        .from("classes")
        .select("id, name, trainer_id, start_time, end_time, capacity, status, metadata")
        .eq("tenant_id", tenantId)
        .gte("start_time", start)
        .lt("start_time", end)
        .order("id")
        .range(a, b),
    ),
    fetchAllRows<ActivityBookingRow>((a, b) =>
      supabase
        .from("class_bookings")
        .select("class_id, member_id, status, members(status, plan_id, membership_type, metadata), classes!inner(start_time)")
        .eq("tenant_id", tenantId)
        .gte("classes.start_time", start)
        .lt("classes.start_time", end)
        .order("id")
        .range(a, b),
    ),
  ]);
  return { classes, bookings };
}
