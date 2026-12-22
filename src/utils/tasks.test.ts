import { describe, expect, it } from "vitest";
import { filterTasks, isTaskOverdue, NO_TASK_FILTERS, taskAnalytics, type TaskRow } from "./tasks";

const now = new Date("2026-06-09T22:30:00Z"); // already the 10th in Bahrain
const tz = "Asia/Bahrain";
const task = (over: Partial<TaskRow>): TaskRow =>
  ({ id: "t", tenant_id: "x", title: "Mop", description: null, status: "pending", priority: "medium", assigned_to: null, due_date: null, tags: [], created_at: "2026-06-08T10:00:00Z", updated_at: "2026-06-08T10:00:00Z", completed_at: null, ...over }) as TaskRow;

describe("isTaskOverdue", () => {
  it("gives a task the whole of its day, and never calls a finished one late", () => {
    expect(isTaskOverdue(task({ due_date: "2026-06-10" }), "2026-06-10")).toBe(false);
    expect(isTaskOverdue(task({ due_date: "2026-06-09" }), "2026-06-10")).toBe(true);
    expect(isTaskOverdue(task({ due_date: "2026-06-09", status: "completed" }), "2026-06-10")).toBe(false);
    expect(isTaskOverdue(task({ due_date: "2026-06-09", status: "cancelled" }), "2026-06-10")).toBe(false);
  });
});

describe("filterTasks", () => {
  const tasks = [
    task({ id: "a", title: "Mop the floor", assigned_to: "u1", due_date: "2026-06-12", priority: "high" }),
    task({ id: "b", title: "Order towels", status: "in_progress", tags: ["Supplies"] }),
    task({ id: "c", title: "Call Sara", assigned_to: "u2", due_date: "2026-07-01" }),
  ];
  const ids = (over: Partial<typeof NO_TASK_FILTERS>) => filterTasks(tasks, { ...NO_TASK_FILTERS, ...over }, { u1: "Noor", u2: "Ali" }, "u1").map((t) => t.id);

  it("searches titles, tags and the assignee's name", () => {
    expect(ids({})).toEqual(["a", "b", "c"]);
    expect(ids({ search: " noor" })).toEqual(["a"]);
    expect(ids({ search: "suppl" })).toEqual(["b"]);
  });
  it("filters by status, priority, person and due day", () => {
    expect(ids({ status: "in_progress" })).toEqual(["b"]);
    expect(ids({ priority: "high" })).toEqual(["a"]);
    expect(ids({ assignee: "me" })).toEqual(["a"]);
    expect(ids({ assignee: "unassigned" })).toEqual(["b"]);
    expect(ids({ assignee: "u2" })).toEqual(["c"]);
    expect(ids({ dueFrom: "2026-06-12", dueTo: "2026-06-30" })).toEqual(["a"]);
  });
});

describe("taskAnalytics", () => {
  it("has no rate or average where there is nothing to work them out from", () => {
    expect(taskAnalytics([], tz, now)).toMatchObject({ total: 0, completionRate: null, daysToComplete: null, people: [] });
  });

  it("counts from the tasks themselves", () => {
    const a = taskAnalytics([
      task({ status: "completed", assigned_to: "u1", created_at: "2026-06-05T10:00:00Z", completed_at: "2026-06-09T22:00:00Z" }),
      task({ status: "completed", assigned_to: "u1", created_at: "2026-06-06T10:00:00Z", completed_at: "2026-06-08T10:00:00Z" }),
      task({ due_date: "2026-06-09", priority: "urgent", assigned_to: "u2" }),
      task({ updated_at: "2026-05-20T10:00:00Z", created_at: "2026-05-20T10:00:00Z" }),
      task({ status: "cancelled" }),
    ], tz, now);
    expect(a).toMatchObject({ total: 5, completed: 2, open: 2, overdue: 1, importantOverdue: 1, untouched: 1, unassigned: 1, completionRate: 50 });
    expect(a.daysToComplete).toBeCloseTo((4.5 + 2) / 2);
    expect(a.people).toEqual([{ userId: "u1", completed: 2, open: 0, overdue: 0 }, { userId: "u2", completed: 0, open: 1, overdue: 1 }]);
    // The evening of the 9th in UTC is the 10th for the gym.
    expect(a.days).toHaveLength(30);
    expect(a.days[29]).toEqual({ day: "2026-06-10", created: 0, completed: 1 });
    expect(a.byStatus.find((s) => s.key === "cancelled")?.count).toBe(1);
  });
});
