// What the connector's two sets of tools share: a customer's own log (handler.ts) and a
// personal trainer's clients (coach.ts). No Deno or Supabase imports, like handler.ts.

export interface McpUser {
  userId: string;
  firstName: string | null;
}

export interface McpAccount {
  /** Gym staff and the platform owner are refused (see STAFF_REFUSAL). */
  kind: "customer" | "trainer" | "staff" | "owner";
  /** A customer without personal tracking or a trainer without a plan: refused. */
  locked: boolean;
  /** A trainer who has not allowed this app to help with clients (see RECONNECT_REFUSAL). */
  reconnect: boolean;
  /** The platform owner has paused the connector for everyone (see PAUSED_REFUSAL). */
  paused: boolean;
}

export interface RateDecision {
  allowed: boolean;
  /** Seconds until it is worth trying again (0 when allowed). */
  retryAfter: number;
}

export interface RpcResult {
  data: unknown;
  error: { message: string; code?: string } | null;
}

export interface McpDeps {
  /** This connector's public URL (the OAuth "resource"). */
  resource: string;
  /** Supabase Auth's issuer, https://<ref>.supabase.co/auth/v1. */
  authorizationServer: string;
  /** Whose token this is, or null when it is not valid. */
  verify: (token: string) => Promise<McpUser | null>;
  /**
   * Counts `calls` against this person's limits. Asked before `account` and any
   * tool, so a looping AI app is stopped before it reaches the database's work.
   */
  rateLimit: (userId: string, calls: number) => Promise<RateDecision>;
  /** Whether the token's owner may use the connector. */
  account: (token: string) => Promise<McpAccount>;
  /** Runs a database function as the token's owner. */
  rpc: (
    token: string,
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<RpcResult>;
  /** Today's date for MTDRB Go's people (the Gulf), YYYY-MM-DD. */
  today: () => string;
}

export type Args = Record<string, unknown>;
export interface ToolResult {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export const DATE = {
  type: "string",
  pattern: "^\\d{4}-\\d{2}-\\d{2}$",
  description: "YYYY-MM-DD, the person's local date. Leave out for today.",
};
/** A real calendar date, so 2026-02-30 is refused here and not by a crash later. */
export const isDate = (v: unknown): v is string => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const time = Date.parse(`${v}T00:00:00Z`);
  return (
    Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === v
  );
};
export const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
export const n = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
export const rec = (v: unknown): Args =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Args) : {};
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const r1 = (v: number) => Math.round(v * 10) / 10;
export const r2 = (v: number) => Math.round(v * 100) / 100;

export const ok = (
  text: string,
  structured?: Record<string, unknown>,
): ToolResult => ({
  content: [{ type: "text", text }],
  ...(structured ? { structuredContent: structured } : {}),
});
export const fail = (text: string): ToolResult => ({
  content: [{ type: "text", text }],
  isError: true,
});

export class ToolInputError extends Error {}

export function day(args: Args, deps: McpDeps): string {
  if (args.date === undefined || args.date === null || args.date === "")
    return deps.today();
  if (!isDate(args.date))
    throw new ToolInputError("date must be a real date, YYYY-MM-DD");
  return args.date;
}

export interface WorkoutSet {
  exercise: string;
  reps: number;
  weight_kg: number | null;
  rpe?: number;
  /** A bike, a run or a plank is counted in time or distance; its reps are then 1. */
  seconds?: number;
  distance_m?: number;
}

/** What a set is counted in, for the tools that log one. */
export const EFFORT = {
  reps: {
    type: "integer",
    minimum: 1,
    maximum: 1000,
    description: "For anything counted in repetitions. Leave out for a timed set.",
  },
  seconds: {
    type: "integer",
    minimum: 1,
    maximum: 36000,
    description:
      "Instead of reps, for a bike, rower, run, plank, stretch or carry: 20 minutes is 1200.",
  },
  distance_m: {
    type: "integer",
    minimum: 1,
    maximum: 500000,
    description: "In metres, with seconds or alone: 5 km is 5000.",
  },
};

/** “20 min 5 km”, “45 sec”. "" for a set counted in reps. */
export function effortText(set: Args): string {
  const s = n(set.seconds);
  const m = n(set.distance_m);
  const rest = s === null ? 0 : s % 60;
  return [
    s === null
      ? ""
      : s < 60
      ? `${s} sec`
      : `${Math.floor(s / 60)}${rest ? `:${String(rest).padStart(2, "0")}` : ""} min`,
    m === null ? "" : m < 1000 ? `${m} m` : `${m / 1000} km`,
  ].filter(Boolean).join(" ");
}

/** Turns a tool's exercises, each with its sets, into the database's list of sets. */
export function workoutSets(
  args: Args,
): WorkoutSet[] {
  const sets: WorkoutSet[] = [];
  for (const ex of arr(args.exercises)) {
    const e = rec(ex);
    const name = str(e.name).slice(0, 60);
    if (!name) throw new ToolInputError("every exercise needs a name");
    const list = arr(e.sets);
    if (!list.length)
      throw new ToolInputError(`${name} needs at least one set`);
    for (const s of list) {
      const set = rec(s);
      const reps = n(set.reps);
      const kg = n(set.weight_kg);
      const seconds = n(set.seconds);
      const metres = n(set.distance_m);
      if (
        seconds !== null &&
        (!Number.isInteger(seconds) || seconds < 1 || seconds > 36000)
      )
        throw new ToolInputError(
          `seconds for ${name} must be a whole number from 1 to 36000`,
        );
      if (
        metres !== null &&
        (!Number.isInteger(metres) || metres < 1 || metres > 500000)
      )
        throw new ToolInputError(
          `distance_m for ${name} must be a whole number from 1 to 500000`,
        );
      const timed = seconds !== null || metres !== null;
      if (!timed && (reps === null || !Number.isInteger(reps) || reps < 1 || reps > 1000))
        throw new ToolInputError(
          `reps for ${name} must be a whole number from 1 to 1000; give seconds or distance_m for a timed exercise`,
        );
      if (kg !== null && (kg < 0 || kg > 1000))
        throw new ToolInputError(`weight for ${name} must be 0 to 1000 kg`);
      const rpe = n(set.rpe);
      if (rpe !== null && (rpe < 1 || rpe > 10))
        throw new ToolInputError(`effort for ${name} must be 1 to 10`);
      sets.push({
        exercise: name,
        reps: timed ? 1 : reps!,
        weight_kg: kg,
        ...(seconds === null ? {} : { seconds }),
        ...(metres === null ? {} : { distance_m: metres }),
        ...(rpe === null ? {} : { rpe }),
      });
    }
  }
  if (!sets.length)
    throw new ToolInputError("give at least one exercise with its sets");
  if (sets.length > 100)
    throw new ToolInputError("a workout holds up to 100 sets");
  return sets;
}

export async function call(
  deps: McpDeps,
  token: string,
  fn: string,
  args: Args,
): Promise<unknown> {
  const { data, error } = await deps.rpc(token, fn, args);
  if (error) throw new Error(error.message || "The request failed");
  return data;
}
