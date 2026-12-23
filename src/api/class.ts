import i18n from "../i18n";
import { supabase } from "../supabaseClient";
import { fetchAllRows } from "../utils/fetchAllRows";
import { toast } from "react-hot-toast";
import type { Class } from "../types";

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

// Bookings, check-in and the waitlist are in api/classRoster.ts.
