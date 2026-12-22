// What the Tasks screen works out from the tasks table: which ones are late, which match
// the filters, and the figures of its analytics tab. Dates are the business's own days.

import type { Database } from "../types/supabase";
import { toZonedDateString } from "./periodBoundaries";

export type TaskRow = Database["public"]["Tables"]["tasks"]["Row"];
export type TaskStatus = "pending" | "in_progress" | "paused" | "completed" | "cancelled";
export const TASK_PRIORITIES = ["low", "medium", "high", "urgent"] as const;

const DAY = 86_400_000;

/** Someone still has to do it. */
export const isTaskOpen = (task: Pick<TaskRow, "status">): boolean => task.status !== "completed" && task.status !== "cancelled";

/** Late once its day is over: a task due today still has today. */
export const isTaskOverdue = (task: Pick<TaskRow, "status" | "due_date">, today: string): boolean =>
  isTaskOpen(task) && Boolean(task.due_date) && (task.due_date as string).slice(0, 10) < today;

export interface TaskFilters {
  search: string;
  /** "all" or a status. */
  status: string;
  priority: string;
  /** "" for everyone, "unassigned", "me", or a person's user id. */
  assignee: string;
  dueFrom: string;
  dueTo: string;
}

export const NO_TASK_FILTERS: TaskFilters = { search: "", status: "all", priority: "", assignee: "", dueFrom: "", dueTo: "" };

export function filterTasks<T extends TaskRow>(tasks: T[], filters: TaskFilters, names: Record<string, string>, selfId: string | null): T[] {
  const words = filters.search.trim().toLowerCase();
  return tasks.filter((task) => {
    if (filters.status !== "all" && task.status !== filters.status) return false;
    if (filters.priority && task.priority !== filters.priority) return false;
    if (filters.assignee === "unassigned" && task.assigned_to) return false;
    if (filters.assignee === "me" && (!selfId || task.assigned_to !== selfId)) return false;
    if (!["", "me", "unassigned"].includes(filters.assignee) && task.assigned_to !== filters.assignee) return false;
    const due = task.due_date?.slice(0, 10) ?? "";
    if (filters.dueFrom && (!due || due < filters.dueFrom)) return false;
    if (filters.dueTo && (!due || due > filters.dueTo)) return false;
    if (!words) return true;
    return [task.title, task.description, task.assigned_to ? names[task.assigned_to] : "", ...(task.tags ?? [])]
      .some((text) => text?.toLowerCase().includes(words));
  });
}

export interface TaskAnalytics {
  total: number;
  completed: number;
  open: number;
  overdue: number;
  /** Urgent or high, and overdue. */
  importantOverdue: number;
  /** Open, and nobody has touched it for a week. */
  untouched: number;
  unassigned: number;
  /** 0-100 of the tasks that were not cancelled; null with none. */
  completionRate: number | null;
  /** Average days from written to done; null until something is done. */
  daysToComplete: number | null;
  days: Array<{ day: string; created: number; completed: number }>;
  byStatus: Array<{ key: TaskStatus; count: number }>;
  byPriority: Array<{ key: (typeof TASK_PRIORITIES)[number]; count: number }>;
  /** Everyone with a task, most done first. */
  people: Array<{ userId: string; completed: number; open: number; overdue: number }>;
}

export function taskAnalytics(tasks: TaskRow[], timezone: string, now: Date = new Date(), windowDays = 30): TaskAnalytics {
  const day = (at: string | Date) => toZonedDateString(new Date(at), timezone);
  const today = day(now);
  const done = tasks.filter((t) => t.status === "completed");
  const open = tasks.filter(isTaskOpen);
  const overdue = open.filter((t) => isTaskOverdue(t, today));
  const wanted = tasks.length - tasks.filter((t) => t.status === "cancelled").length;

  const created = new Map<string, number>();
  const completed = new Map<string, number>();
  const count = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
  for (const t of tasks) if (t.created_at) count(created, day(t.created_at));
  for (const t of done) if (t.completed_at) count(completed, day(t.completed_at));
  const [y, m, d] = today.split("-").map(Number);
  const days = Array.from({ length: windowDays }, (_, i) => {
    const key = new Date(Date.UTC(y, m - 1, d - (windowDays - 1 - i))).toISOString().slice(0, 10);
    return { day: key, created: created.get(key) ?? 0, completed: completed.get(key) ?? 0 };
  });

  const timed = done.filter((t) => t.completed_at && t.created_at);
  const people = new Map<string, TaskAnalytics["people"][number]>();
  for (const t of tasks) {
    if (!t.assigned_to || t.status === "cancelled") continue;
    const person = people.get(t.assigned_to) ?? { userId: t.assigned_to, completed: 0, open: 0, overdue: 0 };
    if (t.status === "completed") person.completed += 1;
    else person.open += 1;
    if (isTaskOverdue(t, today)) person.overdue += 1;
    people.set(t.assigned_to, person);
  }

  return {
    total: tasks.length,
    completed: done.length,
    open: open.length,
    overdue: overdue.length,
    importantOverdue: overdue.filter((t) => t.priority === "high" || t.priority === "urgent").length,
    untouched: open.filter((t) => now.getTime() - new Date(t.updated_at ?? t.created_at ?? now).getTime() > 7 * DAY).length,
    unassigned: open.filter((t) => !t.assigned_to).length,
    completionRate: wanted > 0 ? (done.length / wanted) * 100 : null,
    daysToComplete: timed.length
      ? timed.reduce((sum, t) => sum + Math.max(0, new Date(t.completed_at as string).getTime() - new Date(t.created_at as string).getTime()), 0) / timed.length / DAY
      : null,
    days,
    byStatus: (["pending", "in_progress", "paused", "completed", "cancelled"] as const).map((key) => ({ key, count: tasks.filter((t) => t.status === key).length })),
    byPriority: TASK_PRIORITIES.map((key) => ({ key, count: open.filter((t) => t.priority === key).length })),
    people: [...people.values()].sort((a, b) => b.completed - a.completed || b.open - a.open),
  };
}
