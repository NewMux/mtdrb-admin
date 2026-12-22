import i18n from "../i18n";
import { supabase } from "../supabaseClient";
import { fetchAllRows } from "../utils/fetchAllRows";
import { toast } from "react-hot-toast";
import { Class } from "../types";
import { toLocalDateString } from "../utils/analyticsRange";

// ============================================================================
// TYPES
// ============================================================================

export interface ClassStats {
  totalClasses: number;
  totalCapacity: number;
  bookedSpots: number;
  upcomingClasses: number;
  revenue: number;
  utilization: number;
}

export interface ClassAnalyticsData {
  popularTimes: {
    morning: number;
    afternoon: number;
    evening: number;
    night: number;
  };
  classTypes: {
    strength: number;
    cardio: number;
    yoga: number;
    other: number;
  };
  classRating: {
    average: number;
    totalReviews: number;
  };
  weeklyTrends: Array<{
    week: string;
    totalClasses: number;
    attendance: number;
  }>;
  capacityStats: {
    thisWeek: number;
    totalCapacity: number;
  };
  revenueGrowth: number;
}

// ============================================================================
// CORE CRUD OPERATIONS
// ============================================================================

export const getAllClasses = async (): Promise<Class[]> => {
  try {
    // Every page of them: one request stops at 1000 rows, which would leave out a busy
    // gym's newest classes, the ones the front desk needs.
    return await fetchAllRows<Class>((from, to) =>
      supabase
        .from("classes")
        .select("*, trainers(first_name, last_name, email)")
        .order("start_time", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to),
    );
  } catch (error) {
    console.error("Error fetching classes:", error);
    toast.error(i18n.t("toasts.classesFetchFailed"));
    return [];
  }
};

export const getClassById = async (id: string): Promise<Class | null> => {
  try {
    const { data, error } = await supabase
      .from("classes")
      .select(
        `
        *,
        trainers(first_name, last_name, email)
      `,
      )
      .eq("id", id)
      .single();

    if (error) throw error;
    return data;
  } catch (error) {
    console.error("Error fetching class:", error);
    toast.error(i18n.t("toasts.classDetailsFailed"));
    return null;
  }
};

export const createClass = async (
  classData: Omit<Class, "id" | "created_at">,
): Promise<Class | null> => {
  try {
    const { data, error } = await supabase
      .from("classes")
      .insert(classData)
      .select()
      .single();

    if (error) throw error;
    toast.success(i18n.t("toasts.classCreated"));
    return data;
  } catch (error) {
    console.error("Error creating class:", error);
    toast.error(i18n.t("toasts.classCreateFailed"));
    return null;
  }
};

export const updateClass = async (
  id: string,
  updates: Partial<Class>,
): Promise<Class | null> => {
  try {
    const { data, error } = await supabase
      .from("classes")
      .update(updates)
      .eq("id", id)
      .select()
      .single();

    if (error) throw error;
    toast.success(i18n.t("toasts.classUpdated"));
    return data;
  } catch (error) {
    console.error("Error updating class:", error);
    toast.error(i18n.t("toasts.classUpdateFailed"));
    return null;
  }
};

export const deleteClass = async (id: string): Promise<boolean> => {
  try {
    const { error } = await supabase.from("classes").delete().eq("id", id);

    if (error) throw error;
    toast.success(i18n.t("toasts.classDeleted"));
    return true;
  } catch (error) {
    console.error("Error deleting class:", error);
    toast.error(i18n.t("toasts.classDeleteFailed"));
    return false;
  }
};

// Bookings, check-in and the waitlist are in api/classRoster.ts.

// ============================================================================
// ANALYTICS & STATISTICS
// ============================================================================

export const getClassStats = async (): Promise<ClassStats> => {
  try {
    const { data: classes, error } = await supabase.from("classes").select("*");

    if (error) throw error;

    const now = new Date();
    const upcomingClasses =
      classes?.filter((c) => new Date(c.start_time) > now).length || 0;
    const totalClasses = classes?.length || 0;
    const totalCapacity =
      classes?.reduce((sum, c) => sum + (c.capacity || 0), 0) || 0;

    // Places taken (booked, checked in or completed): the database keeps this count.
    const bookedSpots =
      classes?.reduce((sum, c) => sum + (c.current_bookings || 0), 0) || 0;
    const utilization =
      totalCapacity > 0 ? (bookedSpots / totalCapacity) * 100 : 0;

    // Calculate revenue (assuming price field exists)
    const revenue = classes?.reduce((sum, c) => sum + (c.price || 0), 0) || 0;

    return {
      totalClasses,
      totalCapacity,
      bookedSpots,
      upcomingClasses,
      revenue,
      utilization: Math.round(utilization * 100) / 100,
    };
  } catch (error) {
    console.error("Error calculating class stats:", error);
    return {
      totalClasses: 0,
      totalCapacity: 0,
      bookedSpots: 0,
      upcomingClasses: 0,
      revenue: 0,
      utilization: 0,
    };
  }
};

export const getClassAnalytics = async (): Promise<ClassAnalyticsData> => {
  try {
    const { data: classes, error } = await supabase
      .from("classes")
      .select("*, trainers(rating)");

    if (error) throw error;

    const classIds = (classes || []).map((c) => c.id);
    const { data: bookings } = classIds.length
      ? await supabase
          .from("class_bookings")
          .select("class_id, check_in_time")
          .in("class_id", classIds)
      : { data: [] as { class_id: string; check_in_time: string | null }[] };

    const bookingsByClass = new Map<string, { total: number; checkedIn: number }>();
    (bookings || []).forEach((b) => {
      const entry = bookingsByClass.get(b.class_id) || { total: 0, checkedIn: 0 };
      entry.total += 1;
      if (b.check_in_time) entry.checkedIn += 1;
      bookingsByClass.set(b.class_id, entry);
    });

    const trainerRatings = (classes || [])
      .map((c) => (c.trainers as { rating: number | null } | null)?.rating)
      .filter((r): r is number => typeof r === "number");
    const averageTrainerRating =
      trainerRatings.length > 0
        ? trainerRatings.reduce((sum, r) => sum + r, 0) / trainerRatings.length
        : 0;

    // Calculate popular times
    const popularTimes = {
      morning: 0,
      afternoon: 0,
      evening: 0,
      night: 0,
    };

    classes?.forEach((classItem) => {
      const hour = new Date(classItem.start_time).getHours();
      if (hour >= 6 && hour < 12) popularTimes.morning++;
      else if (hour >= 12 && hour < 17) popularTimes.afternoon++;
      else if (hour >= 17 && hour < 22) popularTimes.evening++;
      else popularTimes.night++;
    });

    // Calculate class types (assuming type field exists)
    const classTypes = {
      strength:
        classes?.filter((c) => c.type?.toLowerCase().includes("strength"))
          .length || 0,
      cardio:
        classes?.filter((c) => c.type?.toLowerCase().includes("cardio"))
          .length || 0,
      yoga:
        classes?.filter((c) => c.type?.toLowerCase().includes("yoga")).length ||
        0,
      other:
        classes?.filter(
          (c) =>
            !c.type?.toLowerCase().includes("strength") &&
            !c.type?.toLowerCase().includes("cardio") &&
            !c.type?.toLowerCase().includes("yoga"),
        ).length || 0,
    };

    // Weekly trends (last 4 weeks)
    const weeklyTrends = [];
    const weeklyRevenue: number[] = [];
    for (let i = 3; i >= 0; i--) {
      // Whole days, Sunday to Saturday: starting from "now" left every week's last
      // day short of its closing time of day, so late-week classes fell in no week.
      const weekStart = new Date();
      weekStart.setDate(weekStart.getDate() - (weekStart.getDay() + i * 7));
      weekStart.setHours(0, 0, 0, 0);
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekStart.getDate() + 6);
      weekEnd.setHours(23, 59, 59, 999);

      const weekClasses =
        classes?.filter((c) => {
          const classDate = new Date(c.start_time);
          return classDate >= weekStart && classDate <= weekEnd;
        }) || [];

      const weekBookingTotals = weekClasses.reduce(
        (totals, c) => {
          const entry = bookingsByClass.get(c.id);
          if (entry) {
            totals.total += entry.total;
            totals.checkedIn += entry.checkedIn;
          }
          return totals;
        },
        { total: 0, checkedIn: 0 },
      );

      weeklyTrends.push({
        week: toLocalDateString(weekStart),
        totalClasses: weekClasses.length,
        attendance:
          weekBookingTotals.total > 0
            ? weekBookingTotals.checkedIn / weekBookingTotals.total
            : 0,
      });

      weeklyRevenue.push(
        weekClasses.reduce((sum, c) => sum + (c.price || 0), 0),
      );
    }

    const [, , previousWeekRevenue, currentWeekRevenue] = weeklyRevenue;
    const revenueGrowth =
      previousWeekRevenue > 0
        ? ((currentWeekRevenue - previousWeekRevenue) / previousWeekRevenue) *
          100
        : 0;

    return {
      popularTimes,
      classTypes,
      classRating: {
        average: Math.round(averageTrainerRating * 10) / 10,
        totalReviews: bookings?.length || 0,
      },
      weeklyTrends,
      capacityStats: {
        thisWeek:
          classes?.filter((c) => {
            const classDate = new Date(c.start_time);
            const now = new Date();
            const weekStart = new Date(now);
            weekStart.setDate(now.getDate() - now.getDay());
            const weekEnd = new Date(weekStart);
            weekEnd.setDate(weekStart.getDate() + 6);
            return classDate >= weekStart && classDate <= weekEnd;
          }).length || 0,
        totalCapacity:
          classes?.reduce((sum, c) => sum + (c.capacity || 0), 0) || 0,
      },
      revenueGrowth: Math.round(revenueGrowth * 10) / 10,
    };
  } catch (error) {
    console.error("Error calculating class analytics:", error);
    return {
      popularTimes: { morning: 0, afternoon: 0, evening: 0, night: 0 },
      classTypes: { strength: 0, cardio: 0, yoga: 0, other: 0 },
      classRating: { average: 0, totalReviews: 0 },
      weeklyTrends: [],
      capacityStats: { thisWeek: 0, totalCapacity: 0 },
      revenueGrowth: 0,
    };
  }
};
