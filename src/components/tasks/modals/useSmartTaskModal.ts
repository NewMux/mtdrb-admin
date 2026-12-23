import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import i18n from "../../../i18n";
import { supabase } from "../../../supabaseClient";
import { removePrivateFiles } from "../../../utils/storage";
import { useAuth } from "../../../contexts/AuthContext";
import type { Database } from "../../../types/supabase";
import type { TaskRow } from "../../../utils/tasks";

export interface Task {
  id: string;
  title: string;
  description: string;
  type:
    | "onboarding"
    | "class_setup"
    | "maintenance"
    | "cleaning"
    | "equipment_check"
    | "member_support"
    | "admin"
    | "custom";
  priority: "low" | "medium" | "high" | "urgent";
  status: "pending" | "in_progress" | "paused" | "completed" | "cancelled";
  /** A login of this business (api/team.ts); null for nobody. */
  assignedTo?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** YYYY-MM-DD: the column is a date, with no time of day. */
  dueDate?: string | null;
  completedAt?: string | null;
  tags: string[];
  /** What was said and attached when it was completed. */
  completion?: TaskCompletion;
}

export interface TaskCompletion {
  comment: string;
  outcome: string;
  attachments: string[];
}

/** The answers that leave a task to be done another day. */
export const ON_HOLD_OUTCOMES: readonly string[] = ["blocked", "deferred"];

type TaskUpdate = Database["public"]["Tables"]["tasks"]["Update"];

function completionOf(metadata: Record<string, unknown> | null): TaskCompletion | undefined {
  const saved = metadata?.completion as Partial<TaskCompletion> | null | undefined;
  if (!saved || typeof saved !== "object") return undefined;
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  return {
    comment: text(saved.comment),
    outcome: text(saved.outcome),
    attachments: Array.isArray(saved.attachments) ? saved.attachments.filter((path): path is string => typeof path === "string") : [],
  };
}

const rowToTask = (row: TaskRow): Task => ({
  id: row.id,
  title: row.title,
  description: row.description || "",
  type: row.type as Task["type"],
  priority: row.priority as Task["priority"],
  status: row.status as Task["status"],
  assignedTo: row.assigned_to,
  createdBy: row.created_by || "",
  createdAt: row.created_at ?? "",
  updatedAt: row.updated_at ?? "",
  dueDate: row.due_date?.slice(0, 10),
  completedAt: row.completed_at,
  tags: row.tags || [],
  completion: completionOf(row.metadata),
});

/** Reads one task (when given its id) and writes tasks, telling the person how it went. */
export const useSmartTaskModal = ({ taskId }: { taskId?: string } = {}) => {
  const { tenantId, user } = useAuth();
  const [loading, setLoading] = useState(false);
  const [task, setTask] = useState<Task | null>(null);

  useEffect(() => {
    if (!taskId) return;
    let current = true;
    void supabase.from("tasks").select("*").eq("id", taskId).single().then(({ data, error }) => {
      if (!current) return;
      if (error) toast.error(i18n.t("toasts.taskLoadFailed"));
      setTask(data ? rowToTask(data) : null);
    });
    return () => {
      current = false;
    };
  }, [taskId]);

  /** Runs a write; true when it worked. */
  const write = async (action: () => PromiseLike<{ error: unknown }>, done: string, failed: string): Promise<boolean> => {
    setLoading(true);
    try {
      const { error } = await action();
      if (error) throw error;
      toast.success(i18n.t(done));
      return true;
    } catch (error) {
      console.error("Saving a task failed:", error);
      toast.error(i18n.t(failed));
      return false;
    } finally {
      setLoading(false);
    }
  };

  const createTask = async (fields: Pick<Task, "title" | "description" | "type" | "priority" | "assignedTo" | "dueDate" | "tags">) => {
    if (!tenantId) return false;
    return write(
      () => supabase.from("tasks").insert([{
        tenant_id: tenantId,
        title: fields.title.trim(),
        description: fields.description.trim(),
        type: fields.type,
        priority: fields.priority,
        status: "pending",
        assigned_to: fields.assignedTo || null,
        created_by: user?.id,
        due_date: fields.dueDate || null,
        tags: fields.tags,
      }]),
      "toasts.taskCreated",
      "toasts.taskCreateFailed",
    );
  };

  const updateTask = async (current: Task, fields: Pick<Task, "title" | "description" | "type" | "priority" | "status" | "assignedTo" | "dueDate">) => {
    const update: TaskUpdate = {
      title: fields.title.trim(),
      description: fields.description,
      type: fields.type,
      priority: fields.priority,
      status: fields.status,
      assigned_to: fields.assignedTo || null,
      due_date: fields.dueDate || null,
    };
    // The day it was finished goes with the status, whichever way that changes.
    if (fields.status !== current.status) update.completed_at = fields.status === "completed" ? new Date().toISOString() : null;
    return write(() => supabase.from("tasks").update(update).eq("id", current.id).select("id").single(), "toasts.taskSaved", "toasts.taskSaveFailed");
  };

  /** Archiving keeps the task as cancelled; its status can be changed back by editing it. */
  const deleteTask = async (id: string, archive: boolean) => {
    if (archive) {
      return write(() => supabase.from("tasks").update({ status: "cancelled" }).eq("id", id), "toasts.taskArchived", "toasts.taskSaveFailed");
    }
    // What was attached to it goes with it.
    return write(
      async () => {
        const { data, error } = await supabase.from("tasks").delete().eq("id", id).select("metadata").single();
        if (!error) void removePrivateFiles("task-attachments", completionOf(data.metadata)?.attachments ?? []);
        return { error };
      },
      "toasts.taskDeleted",
      "toasts.taskSaveFailed",
    );
  };

  /** Finishes a task, or puts it on hold when the answer is that it could not be done now. */
  const completeTask = async (id: string, completion: TaskCompletion) => {
    const done = !ON_HOLD_OUTCOMES.includes(completion.outcome);
    const answeredAt = new Date().toISOString();
    return write(
      async () => {
        // Written back with what is kept there now, so nothing of it is lost.
        const { data, error } = await supabase.from("tasks").select("metadata").eq("id", id).single();
        if (error) return { error };
        const metadata = {
          ...data.metadata,
          completion: { ...completion, comment: completion.comment || undefined, completedAt: answeredAt },
        };
        return supabase.from("tasks")
          .update({ status: done ? "completed" : "paused", completed_at: done ? answeredAt : null, metadata }).eq("id", id).select("id").single();
      },
      done ? "toasts.taskCompleted" : "toasts.taskSaved",
      "toasts.taskSaveFailed",
    );
  };

  return { loading, task, createTask, updateTask, deleteTask, completeTask };
};
