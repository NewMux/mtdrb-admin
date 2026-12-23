import i18n from "../i18n";
import { useState, useEffect, useCallback } from "react";
import { formatInTimeZone } from "date-fns-tz";
import { toast } from "react-hot-toast";
import { useAuth } from "../contexts/AuthContext";
import { useGymConfig } from "../contexts/gym-config-context";
import { supabase } from "../supabaseClient";
import { overlapping, type Session } from "../utils/classSeries";

export interface SmartClass {
  id: string;
  name: string;
  description?: string;
  type: string;
  trainer_id?: string;
  trainer_name?: string;
  /** HH:mm on the gym's clock, on `date` there. */
  start_time: string;
  end_time: string;
  date: string;
  capacity: number;
  enrolled_count: number;
  waitlist_count: number;
  location?: string;
  room_id?: string;
  status: string;
  created_at: string;
  updated_at: string;
  price?: number;
  cost?: number;
  color?: string;
  metadata?: Record<string, unknown>;
}

export interface SmartTrainer {
  id: string;
  name: string;
}

export interface SmartRoom {
  id: string;
  name: string;
  capacity: number;
}

/** What the add, edit and repeat forms save on each class. */
export interface ClassDetails {
  name: string;
  description: string;
  type: string;
  trainer_id: string;
  /** The room's name: that is what a class keeps. */
  room: string;
  capacity: number;
  price: number | null;
}

export interface ClassConflict extends Session {
  id: string;
  name: string;
}

export const useSmartClassModal = ({ classId }: { classId?: string }) => {
  // The gym of the signed-in staff member (from the membership), never user_metadata.
  const { tenantId } = useAuth();
  const { config } = useGymConfig();
  const timezone = config.timezone;
  const [classData, setClassData] = useState<SmartClass | null>(null);
  const [trainers, setTrainers] = useState<SmartTrainer[]>([]);
  const [rooms, setRooms] = useState<SmartRoom[]>([]);
  const [loading, setLoading] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);

  const fetchClass = useCallback(async () => {
    if (!classId) return;
    setLoading(true);
    try {
      const { data: row, error } = await supabase
        .from("classes")
        .select(`
          *,
          trainers(first_name, last_name, email)
        `)
        .eq("id", classId)
        .single();
      if (error) throw error;
      if (!row) throw new Error("Class not found");

      const { count: bookingCount } = await supabase
        .from("class_bookings")
        .select("*", { count: "exact", head: true })
        .eq("class_id", classId)
        .in("status", ["booked", "checked_in", "completed"]);
      const { count: waitlistCount } = await supabase
        .from("class_waitlist")
        .select("*", { count: "exact", head: true })
        .eq("class_id", classId)
        .in("status", ["waiting", "notified"]);

      setClassData({
        id: row.id,
        name: row.name,
        type: typeof row.metadata?.type === "string" ? row.metadata.type : "",
        trainer_name: row.trainers ? `${row.trainers.first_name || ""} ${row.trainers.last_name || ""}`.trim() : "",
        start_time: formatInTimeZone(row.start_time, timezone, "HH:mm"),
        end_time: formatInTimeZone(row.end_time, timezone, "HH:mm"),
        date: formatInTimeZone(row.start_time, timezone, "yyyy-MM-dd"),
        capacity: row.capacity,
        enrolled_count: bookingCount || 0,
        waitlist_count: waitlistCount || 0,
        status: row.status,
        created_at: row.created_at ?? "",
        updated_at: row.updated_at ?? row.created_at ?? "",
        description: row.description || "",
        location: row.room || "",
        room_id: row.room || "",
        trainer_id: row.trainer_id,
        price: row.price ?? undefined,
        cost: Number(row.metadata?.cost) || 0,
        color: typeof row.metadata?.color === "string" ? row.metadata.color : undefined,
        metadata: row.metadata || {},
      });
    } catch (error) {
      console.error("Error fetching class:", error);
      toast.error(i18n.t("toasts.classFetchFailed"));
    } finally {
      setLoading(false);
    }
  }, [classId, timezone]);

  const fetchTrainers = useCallback(async () => {
    if (!tenantId) return;
    const { data, error } = await supabase
      .from("trainers")
      .select("id, first_name, last_name, email")
      .eq("tenant_id", tenantId)
      .eq("status", "active");
    if (error) return console.error("Error fetching trainers:", error);
    setTrainers((data || []).map((t) => ({ id: t.id, name: `${t.first_name || ""} ${t.last_name || ""}`.trim() || t.email })));
  }, [tenantId]);

  const fetchRooms = useCallback(async () => {
    if (!tenantId) return;
    const { data, error } = await supabase
      .from("rooms")
      .select("id, name, capacity")
      .eq("tenant_id", tenantId)
      .eq("is_active", true)
      .order("name", { ascending: true });
    if (error) return console.error("Error fetching rooms:", error);
    setRooms(data || []);
  }, [tenantId]);

  /** Only an admin may add a room (RLS); anyone else is told it failed. */
  const createRoom = useCallback(
    async (name: string, capacity: number): Promise<SmartRoom | null> => {
      if (!tenantId) return null;
      const { data, error } = await supabase.from("rooms").insert({ tenant_id: tenantId, name, capacity }).select("id, name, capacity").single();
      if (error) {
        console.error("Error creating room:", error);
        toast.error(i18n.t("toasts.roomCreateFailed"));
        return null;
      }
      setRooms((prev) => [...prev, data].sort((a, b) => a.name.localeCompare(b.name)));
      return data;
    },
    [tenantId],
  );

  /** The trainer's other classes that share time with these sessions. */
  const findConflicts = useCallback(
    async (trainerId: string, sessions: Session[]): Promise<ClassConflict[]> => {
      if (!tenantId || !trainerId || sessions.length === 0) return [];
      const { data, error } = await supabase
        .from("classes")
        .select("id, name, start_time, end_time")
        .eq("tenant_id", tenantId)
        .eq("trainer_id", trainerId)
        .neq("status", "cancelled")
        .lt("start_time", sessions[sessions.length - 1].end_time)
        .gt("end_time", sessions[0].start_time)
        .order("start_time", { ascending: true });
      if (error) {
        console.error("Error checking conflicts:", error);
        return [];
      }
      return overlapping(sessions, (data ?? []) as ClassConflict[]).filter((c) => c.id !== classId);
    },
    [tenantId, classId],
  );

  /**
   * Saves the class being edited, or creates one class per session. The sessions of a
   * series carry its id and rule in `metadata`, so they can be told apart from classes
   * that only share a name.
   */
  const saveClasses = useCallback(
    async (details: ClassDetails, sessions: Session[], recurrence: string): Promise<boolean> => {
      if (!tenantId) {
        toast.error(i18n.t("toasts.noWorkspace"));
        return false;
      }
      setLoading(true);
      try {
        const columns = {
          name: details.name.trim(),
          description: details.description.trim(),
          trainer_id: details.trainer_id,
          room: details.room || null,
          capacity: details.capacity,
          price: details.price,
        };
        if (classId) {
          // Its status is not this form's to change: a cancelled class stays cancelled.
          const { error } = await supabase
            .from("classes")
            .update({ ...columns, ...sessions[0], metadata: { ...classData?.metadata, type: details.type } })
            .eq("id", classId)
            .select("id")
            .single();
          if (error) throw error;
          toast.success(i18n.t("toasts.classUpdated"));
          return true;
        }
        const series = recurrence !== "none" ? { series_id: crypto.randomUUID() } : {};
        const { error } = await supabase.from("classes").insert(
          sessions.map((session) => ({
            tenant_id: tenantId,
            ...columns,
            ...session,
            status: "scheduled" as const,
            metadata: { type: details.type, color: "#0071E3", recurrence_rule: recurrence, ...series },
          })),
        );
        if (error) throw error;
        toast.success(sessions.length === 1 ? i18n.t("toasts.classCreated") : i18n.t("toasts.classesScheduled", { count: sessions.length }));
        return true;
      } catch (error) {
        console.error("Error saving class:", error);
        toast.error(i18n.t(sessions.length === 1 ? "toasts.classSaveFailed" : "toasts.scheduleFailed"));
        return false;
      } finally {
        setLoading(false);
      }
    },
    [tenantId, classId, classData],
  );

  const deleteClass = useCallback(async (): Promise<boolean> => {
    if (!classId) return false;
    setDeleteLoading(true);
    try {
      const { error } = await supabase.from("classes").delete().eq("id", classId).select("id").single();
      if (error) throw error;
      toast.success(i18n.t("toasts.classDeleted"));
      return true;
    } catch (error) {
      console.error("Error deleting class:", error);
      toast.error(i18n.t("toasts.classDeleteFailed"));
      return false;
    } finally {
      setDeleteLoading(false);
    }
  }, [classId]);

  useEffect(() => {
    void fetchTrainers();
    void fetchRooms();
    void fetchClass();
  }, [fetchTrainers, fetchRooms, fetchClass]);

  return { classData, trainers, rooms, loading, deleteLoading, fetchClass, createRoom, findConflicts, saveClasses, deleteClass };
};
