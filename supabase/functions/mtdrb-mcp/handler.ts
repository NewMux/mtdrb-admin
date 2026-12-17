// MTDRB Go's connector for ChatGPT, Claude and other MCP clients.
//
// A person adds this function's URL as a connector in their own AI app. The
// first request has no token, so it gets a 401 that points at the protected
// resource metadata below; the AI app then signs the person in through Supabase
// Auth's OAuth 2.1 server (its approval page is mtdrb.net/oauth/consent) and
// calls again with that person's access token. Every tool runs the same
// portal_* database functions as the MTDRB Go app, as that person, so they see
// and change only their own log, under the same limits.
//
// The protocol is MCP over "streamable HTTP", answered statelessly with plain
// JSON (no server-sent events, no sessions): initialize, ping, tools/list and
// tools/call. This file has no Deno or Supabase imports so it can be tested
// anywhere; index.ts wires it to Supabase.

export interface McpUser {
  userId: string;
  firstName: string | null;
  /** Gym staff or platform owner: refused (see STAFF_REFUSAL). */
  staff: boolean;
  /** A customer without personal tracking: refused (see LOCKED_REFUSAL). */
  locked?: boolean;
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
  /** Runs a database function as the token's owner. */
  rpc: (
    token: string,
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<RpcResult>;
  /** Today's date for MTDRB Go's people (the Gulf), YYYY-MM-DD. */
  today: () => string;
}

// An OAuth access token is a whole Supabase session for its owner, not one
// limited to this connector's tools. For a customer that is only their own log
// (portal_* functions); for gym staff it would also be the gym's member data,
// so staff and platform-owner logins are refused here and on the consent page.
export const STAFF_REFUSAL =
  "This connector is for MTDRB Go customer accounts. Gym staff logins can't connect an AI app, because it would hold the gym's access too. Sign in with a personal account instead.";

// Logging from an AI app is part of the customer's yearly personal tracker
// subscription (app_entitlements; the database refuses new entries without it anyway).
export const LOCKED_REFUSAL =
  "AI apps come with MTDRB Go's personal tracker subscription. Subscribe in the MTDRB Go app (Account → Personal tracker), then connect again.";

export const SUPPORTED_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
];
const DEFAULT_VERSION = "2025-06-18";

const INSTRUCTIONS = [
  "MTDRB Go is this person's training and food log (and their gym or coach memberships).",
  "Log each gym session with one log_workout call that lists every exercise and every set as done.",
  "Log food with log_food. For home-cooked or mixed food, list ingredients with grams and typical figures per 100 g;",
  "say your numbers are estimates. Use total calories only when the person gives them.",
  "Dates are YYYY-MM-DD in the person's own time; leave date out for today.",
  "Call get_day before answering questions about what they ate or trained, and never make data up.",
  "Each log_* result includes the entry's id, which delete_entry needs to remove a mistake.",
].join(" ");

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

const DATE = {
  type: "string",
  pattern: "^\\d{4}-\\d{2}-\\d{2}$",
  description: "YYYY-MM-DD, the person's local date. Leave out for today.",
};
const MEAL = {
  type: "string",
  enum: ["breakfast", "lunch", "dinner", "snack"],
};

export const TOOLS = [
  {
    name: "log_workout",
    title: "Log a workout",
    description:
      "Use this when the person says what they trained, e.g. “pull day: pulldowns 3x10 at 50 kg, rows 4x8 at 60”. Saves one session with every set to their MTDRB Go log.",
    inputSchema: {
      type: "object",
      properties: {
        title: {
          type: "string",
          maxLength: 60,
          description: "Short name such as “Pull day”.",
        },
        date: DATE,
        exercises: {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            properties: {
              name: { type: "string", minLength: 1, maxLength: 60 },
              sets: {
                type: "array",
                minItems: 1,
                items: {
                  type: "object",
                  properties: {
                    reps: { type: "integer", minimum: 1, maximum: 1000 },
                    weight_kg: {
                      type: "number",
                      minimum: 0,
                      maximum: 1000,
                      description: "Leave out for bodyweight.",
                    },
                  },
                  required: ["reps"],
                },
              },
            },
            required: ["name", "sets"],
          },
        },
        duration_min: { type: "integer", minimum: 1, maximum: 600 },
        notes: { type: "string", maxLength: 500 },
      },
      required: ["exercises"],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: "log_food",
    title: "Log food",
    description:
      "Use this when the person says what they ate or drank. Give each item either grams with its figures per 100 g (preferred; for a home-cooked dish list its ingredients), or total calories when that is all you know.",
    inputSchema: {
      type: "object",
      properties: {
        meal: MEAL,
        date: DATE,
        name: {
          type: "string",
          maxLength: 80,
          description: "Name of the dish, e.g. “Chicken machboos”.",
        },
        items: {
          type: "array",
          minItems: 1,
          maxItems: 30,
          items: {
            type: "object",
            properties: {
              name: { type: "string", minLength: 1, maxLength: 60 },
              grams: {
                type: "number",
                exclusiveMinimum: 0,
                maximum: 5000,
                description: "Amount eaten, in g (or ml for drinks).",
              },
              unit: { type: "string", enum: ["g", "ml"] },
              kcal_per_100g: { type: "number", minimum: 0, maximum: 900 },
              protein_per_100g: { type: "number", minimum: 0, maximum: 100 },
              carbs_per_100g: { type: "number", minimum: 0, maximum: 100 },
              fat_per_100g: { type: "number", minimum: 0, maximum: 100 },
              calories: {
                type: "integer",
                minimum: 0,
                maximum: 5000,
                description:
                  "Total calories, only when the figures per 100 g are unknown.",
              },
            },
            required: ["name"],
          },
        },
      },
      required: ["meal", "items"],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: "get_day",
    title: "Read a day's log",
    description:
      "Use this to see what the person ate and trained on a day: calories and protein against their targets, each food and workout with its id.",
    inputSchema: { type: "object", properties: { date: DATE } },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "get_progress",
    title: "Read progress",
    description:
      "Use this for questions like “how's my week?”: streak, workouts this week against the weekly goal, XP and level this season, recent personal records and badges.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "get_exercise_history",
    title: "Read an exercise's history",
    description:
      "Use this to plan or compare: the person's best set and recent sessions for one exercise, e.g. “Bench press”.",
    inputSchema: {
      type: "object",
      properties: { exercise: { type: "string", minLength: 1, maxLength: 60 } },
      required: ["exercise"],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "get_recent",
    title: "Read recent exercises and foods",
    description:
      "Use this to match the names the person usually logs (their recent exercises and foods) before logging.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "get_schedule",
    title: "Read bookings and memberships",
    description:
      "Use this for questions about upcoming classes or sessions and their gym or coach memberships (plan, days left, amount to pay).",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "delete_entry",
    title: "Delete a log entry",
    description:
      "Use this to undo a mistake: deletes one food entry or one of the person's own workouts by its id (from log_* or get_day).",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["food", "workout"] },
        id: { type: "string", format: "uuid" },
      },
      required: ["kind", "id"],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
] as const;

type Args = Record<string, unknown>;
interface ToolResult {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

const LEVELS = [0, 300, 800, 1600, 2600, 4000];
const LEVEL_NAMES = [
  "Bronze",
  "Silver",
  "Gold",
  "Platinum",
  "Diamond",
  "Elite",
];

const isDate = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const n = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const rec = (v: unknown): Args =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Args) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const r1 = (v: number) => Math.round(v * 10) / 10;

const ok = (
  text: string,
  structured?: Record<string, unknown>,
): ToolResult => ({
  content: [{ type: "text", text }],
  ...(structured ? { structuredContent: structured } : {}),
});
const fail = (text: string): ToolResult => ({
  content: [{ type: "text", text }],
  isError: true,
});

export class ToolInputError extends Error {}

function day(args: Args, deps: McpDeps): string {
  if (args.date === undefined || args.date === null || args.date === "")
    return deps.today();
  if (!isDate(args.date)) throw new ToolInputError("date must be YYYY-MM-DD");
  return args.date;
}

/** Turns log_workout's arguments into portal_workout_save's sets. */
export function workoutSets(
  args: Args,
): { exercise: string; reps: number; weight_kg: number | null }[] {
  const sets: { exercise: string; reps: number; weight_kg: number | null }[] =
    [];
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
      if (reps === null || !Number.isInteger(reps) || reps < 1 || reps > 1000)
        throw new ToolInputError(
          `reps for ${name} must be a whole number from 1 to 1000`,
        );
      if (kg !== null && (kg < 0 || kg > 1000))
        throw new ToolInputError(`weight for ${name} must be 0 to 1000 kg`);
      sets.push({ exercise: name, reps, weight_kg: kg });
    }
  }
  if (!sets.length)
    throw new ToolInputError("give at least one exercise with its sets");
  if (sets.length > 100)
    throw new ToolInputError("a workout holds up to 100 sets");
  return sets;
}

/** Splits log_food's items into ingredients (grams + per 100 g) and totals-only foods. */
export function foodItems(args: Args) {
  const ingredients: Args[] = [];
  const totals: { name: string; calories: number }[] = [];
  for (const it of arr(args.items)) {
    const i = rec(it);
    const name = str(i.name).slice(0, 60);
    if (!name) throw new ToolInputError("every item needs a name");
    const grams = n(i.grams);
    const kcal = n(i.kcal_per_100g);
    const calories = n(i.calories);
    if (grams !== null && kcal !== null) {
      ingredients.push({
        name,
        amount: r1(grams),
        unit: i.unit === "ml" ? "ml" : "g",
        kcal: r1(kcal),
        protein_g:
          n(i.protein_per_100g) === null ? null : r1(n(i.protein_per_100g)!),
        carbs_g: n(i.carbs_per_100g) === null ? null : r1(n(i.carbs_per_100g)!),
        fat_g: n(i.fat_per_100g) === null ? null : r1(n(i.fat_per_100g)!),
      });
    } else if (calories !== null) {
      totals.push({ name, calories: Math.round(calories) });
    } else {
      throw new ToolInputError(
        `${name} needs grams with kcal_per_100g, or total calories`,
      );
    }
  }
  if (!ingredients.length && !totals.length)
    throw new ToolInputError("give at least one item");
  return { ingredients, totals };
}

const kcalOf = (ingredients: Args[]) =>
  Math.round(
    ingredients.reduce(
      (sum, i) => sum + ((i.amount as number) * (i.kcal as number)) / 100,
      0,
    ),
  );

function levelOf(xp: number) {
  let level = 0;
  for (let i = 0; i < LEVELS.length; i++) if (xp >= LEVELS[i]!) level = i;
  const next = LEVELS[level + 1];
  return {
    name: LEVEL_NAMES[level]!,
    next:
      next === undefined
        ? null
        : { name: LEVEL_NAMES[level + 1]!, xpToGo: next - xp },
  };
}

async function call(
  deps: McpDeps,
  token: string,
  fn: string,
  args: Args,
): Promise<unknown> {
  const { data, error } = await deps.rpc(token, fn, args);
  if (error) throw new Error(error.message || "The request failed");
  return data;
}

export async function runTool(
  name: string,
  args: Args,
  token: string,
  deps: McpDeps,
): Promise<ToolResult> {
  try {
    switch (name) {
      case "log_workout": {
        const sets = workoutSets(args);
        const date = day(args, deps);
        const title = str(args.title).slice(0, 60) || "Workout";
        const id = await call(deps, token, "portal_workout_save", {
          p_id: null,
          p_day: date,
          p_title: title,
          p_sets: sets,
          p_notes: str(args.notes).slice(0, 500) || null,
          p_duration_min: n(args.duration_min),
          p_calories_burned: null,
        });
        const exercises = new Set(sets.map((s) => s.exercise.toLowerCase()))
          .size;
        return ok(
          `Saved “${title}” on ${date}: ${exercises} exercise${exercises === 1 ? "" : "s"}, ${sets.length} set${sets.length === 1 ? "" : "s"}. Entry id ${String(id)}.`,
          {
            id,
            date,
            title,
            exercises,
            sets: sets.length,
          },
        );
      }
      case "log_food": {
        const meal = str(args.meal);
        if (!["breakfast", "lunch", "dinner", "snack"].includes(meal))
          throw new ToolInputError(
            "meal must be breakfast, lunch, dinner or snack",
          );
        const date = day(args, deps);
        const { ingredients, totals } = foodItems(args);
        const ids: string[] = [];
        let calories = 0;
        if (ingredients.length) {
          const dish = (
            str(args.name) ||
            ingredients.map((i) => i.name as string).join(" + ")
          ).slice(0, 80);
          ids.push(
            String(
              await call(deps, token, "portal_food_save", {
                p_id: null,
                p_day: date,
                p_meal: meal,
                p_name: dish,
                p_ingredients: ingredients,
              }),
            ),
          );
          calories += kcalOf(ingredients);
        }
        for (const t of totals) {
          ids.push(
            String(
              await call(deps, token, "portal_food_add", {
                p_day: date,
                p_meal: meal,
                p_name: t.name,
                p_calories: t.calories,
              }),
            ),
          );
          calories += t.calories;
        }
        return ok(
          `Added to ${meal} on ${date}: about ${calories} kcal. Entry id${ids.length === 1 ? "" : "s"} ${ids.join(", ")}.`,
          { ids, date, meal, calories },
        );
      }
      case "get_day": {
        const date = day(args, deps);
        const d = rec(
          await call(deps, token, "portal_fitness_day", { p_day: date }),
        );
        const food = arr(d.food).map(rec);
        const workouts = arr(d.workouts).map(rec);
        const kcal = food.reduce((sum, f) => sum + (n(f.calories) ?? 0), 0);
        const protein = r1(
          food.reduce((sum, f) => sum + (n(f.protein_g) ?? 0), 0),
        );
        const lines = [
          `${date}: ${kcal} kcal eaten${n(d.calorie_target) ? ` of a ${d.calorie_target} kcal target` : ""}, ${protein} g protein${n(d.protein_target_g) ? ` of ${d.protein_target_g} g` : ""}.`,
          ...(food.length
            ? [
                "Food:",
                ...food.map(
                  (f) =>
                    `- ${f.meal}: ${f.name}, ${f.calories} kcal (id ${f.id})`,
                ),
              ]
            : ["No food logged."]),
          ...(workouts.length
            ? [
                "Workouts:",
                ...workouts.map((w) => {
                  const sets = arr(w.sets).map(rec);
                  const names = [
                    ...new Set(sets.map((s) => String(s.exercise))),
                  ];
                  return `- ${w.title || "Workout"}: ${names.join(", ")} (${sets.length} sets${w.source ? `, logged by ${w.source}` : ""}; id ${w.id})`;
                }),
              ]
            : ["No workouts logged."]),
        ];
        return ok(lines.join("\n"), {
          date,
          calories: kcal,
          protein_g: protein,
          food,
          workouts,
        });
      }
      case "get_progress": {
        const p = rec(
          await call(deps, token, "portal_progress", { p_today: deps.today() }),
        );
        const season = rec(p.season);
        const seasonXp = n(season.xp) ?? 0;
        const level = levelOf(seasonXp);
        const prs = arr(p.recent_prs).map(rec);
        const goal = n(p.weekly_goal);
        const lines = [
          `Streak: ${p.streak} day${p.streak === 1 ? "" : "s"}.`,
          goal
            ? `This week: ${p.week_workouts} of ${goal} workouts.`
            : `This week: ${p.week_workouts} workout${p.week_workouts === 1 ? "" : "s"} (no weekly goal set).`,
          `Season ${season.from} to ${season.to}: ${level.name}, ${seasonXp} XP${level.next ? ` (${level.next.xpToGo} XP to ${level.next.name})` : " (top level)"}. Lifetime XP ${p.xp}.`,
          prs.length
            ? `Recent records: ${prs.map((r) => `${r.exercise} ${r.weight_kg} kg x ${r.reps} (${r.day})`).join("; ")}.`
            : "No new records in the last two weeks.",
          `Badges: ${arr(p.badges).length}.`,
        ];
        return ok(lines.join("\n"), { ...p, level: level.name });
      }
      case "get_exercise_history": {
        const exercise = str(args.exercise).slice(0, 60);
        if (!exercise) throw new ToolInputError("name the exercise");
        const h = rec(
          await call(deps, token, "portal_exercise_history", {
            p_exercise: exercise,
          }),
        );
        const best = rec(h.best);
        const sessions = arr(h.sessions).map(rec);
        if (!sessions.length)
          return ok(`No ${exercise} logged yet.`, { exercise, sessions: [] });
        const lines = [
          n(best.weight_kg) !== null
            ? `Best: ${best.weight_kg} kg x ${best.reps} on ${best.day}.`
            : "",
          ...sessions.slice(0, 6).map(
            (s) =>
              `- ${s.day}: ${arr(s.sets)
                .map(rec)
                .map(
                  (x) =>
                    `${x.reps}${n(x.weight_kg) !== null ? ` x ${x.weight_kg} kg` : ""}`,
                )
                .join(", ")}`,
          ),
        ].filter(Boolean);
        return ok(`${exercise}\n${lines.join("\n")}`, h);
      }
      case "get_recent": {
        const r = rec(await call(deps, token, "portal_fitness_recents", {}));
        const exercises = arr(r.exercises).map(String);
        const foods = arr(r.foods).map(rec);
        return ok(
          [
            `Recent exercises: ${exercises.join(", ") || "none"}.`,
            `Recent foods: ${foods.map((f) => `${f.name} (${f.calories} kcal)`).join(", ") || "none"}.`,
          ].join("\n"),
          { exercises, foods },
        );
      }
      case "get_schedule": {
        const o = rec(await call(deps, token, "portal_overview", {}));
        const upcoming = arr(o.upcoming).map(rec).slice(0, 10);
        const memberships = arr(o.memberships).map(rec);
        const lines = [
          upcoming.length ? "Coming up:" : "Nothing booked.",
          ...upcoming.map(
            (b) =>
              `- ${b.start_time}: ${b.name} at ${b.tenant_name}${b.trainer_name ? ` with ${b.trainer_name}` : ""}`,
          ),
          memberships.length ? "Memberships:" : "No gym or coach memberships.",
          ...memberships.map(
            (m) =>
              `- ${m.tenant_name}: ${m.plan_name || "no package"}${n(m.days_left) !== null ? `, ${m.days_left} days left` : ""}${(n(m.amount_due) ?? 0) > 0 ? `, ${m.amount_due} ${m.currency ?? ""} to pay` : ""}`,
          ),
        ];
        return ok(lines.join("\n"), {
          upcoming: upcoming.map((b) => ({
            name: b.name,
            start: b.start_time,
            end: b.end_time,
            place: b.tenant_name,
            trainer: b.trainer_name,
            status: b.status,
          })),
          memberships: memberships.map((m) => ({
            place: m.tenant_name,
            plan: m.plan_name,
            days_left: m.days_left,
            amount_due: m.amount_due,
            currency: m.currency,
          })),
        });
      }
      case "delete_entry": {
        const kind = str(args.kind);
        const id = str(args.id);
        if (!/^[0-9a-f-]{36}$/i.test(id))
          throw new ToolInputError("id must be an entry id");
        if (kind !== "food" && kind !== "workout")
          throw new ToolInputError("kind must be food or workout");
        await call(
          deps,
          token,
          kind === "food" ? "portal_food_delete" : "portal_workout_delete",
          { p_id: id },
        );
        return ok(`Deleted that ${kind} entry.`, { id, kind });
      }
      default:
        return fail(`Unknown tool ${name}.`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail(
      error instanceof ToolInputError
        ? `Check the request: ${message}.`
        : `MTDRB Go couldn't do that: ${message}`,
    );
  }
}

// ---------------------------------------------------------------------------
// HTTP and JSON-RPC
// ---------------------------------------------------------------------------

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers":
    "authorization, content-type, mcp-protocol-version, mcp-session-id, accept",
  "Access-Control-Expose-Headers": "www-authenticate, mcp-session-id",
};

const json = (
  body: unknown,
  status = 200,
  extra: Record<string, string> = {},
) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS, ...extra },
  });

export const metadataUrl = (resource: string) =>
  `${resource.replace(/\/+$/, "")}/.well-known/oauth-protected-resource`;

/** RFC 9728 protected resource metadata: where to sign in for this connector. */
export function resourceMetadata(deps: McpDeps) {
  return {
    resource: deps.resource,
    authorization_servers: [deps.authorizationServer],
    bearer_methods_supported: ["header"],
    scopes_supported: ["openid", "email", "profile"],
    resource_name: "MTDRB Go",
    resource_documentation: "https://mtdrb.net",
  };
}

interface RpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Args;
}

async function answer(
  message: RpcMessage,
  token: string,
  user: McpUser,
  deps: McpDeps,
): Promise<unknown | undefined> {
  const id = message.id;
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  const error = (code: number, text: string) => ({
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code, message: text },
  });
  if (typeof message.method !== "string")
    return error(-32600, "Invalid request");
  // Notifications (no id) get no answer.
  if (id === undefined) return undefined;
  switch (message.method) {
    case "initialize": {
      const asked = str(rec(message.params).protocolVersion);
      return reply({
        protocolVersion: SUPPORTED_VERSIONS.includes(asked)
          ? asked
          : DEFAULT_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "mtdrb-go", title: "MTDRB Go", version: "1.0.0" },
        instructions: `${INSTRUCTIONS}${user.firstName ? ` You are helping ${user.firstName}.` : ""}`,
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: TOOLS });
    case "tools/call": {
      const params = rec(message.params);
      const name = str(params.name);
      if (!TOOLS.some((t) => t.name === name))
        return error(-32602, `Unknown tool: ${name}`);
      return reply(await runTool(name, rec(params.arguments), token, deps));
    }
    default:
      return error(-32601, `Method not found: ${message.method}`);
  }
}

export function createMcpHandler(
  deps: McpDeps,
): (req: Request) => Promise<Response> {
  return async (req: Request) => {
    const url = new URL(req.url);
    if (req.method === "OPTIONS")
      return new Response(null, { status: 204, headers: CORS });
    if (
      req.method === "GET" &&
      url.pathname.endsWith("/.well-known/oauth-protected-resource")
    )
      return json(resourceMetadata(deps));

    const challenge = (error?: string) =>
      json(
        {
          error: error ?? "unauthorized",
          error_description: "Sign in to MTDRB Go to use this connector.",
        },
        401,
        {
          "WWW-Authenticate": `Bearer resource_metadata="${metadataUrl(deps.resource)}"${error ? `, error="${error}"` : ""}`,
        },
      );

    const header = req.headers.get("authorization") ?? "";
    const token = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim() ?? "";
    if (!token) return challenge();
    const user = await deps.verify(token).catch(() => null);
    if (!user) return challenge("invalid_token");
    if (user.staff)
      return json(
        { error: "insufficient_scope", error_description: STAFF_REFUSAL },
        403,
      );
    if (user.locked)
      return json(
        { error: "insufficient_scope", error_description: LOCKED_REFUSAL },
        403,
      );

    // Streamable HTTP: no server-sent stream or sessions here.
    if (req.method !== "POST")
      return new Response(null, {
        status: 405,
        headers: { ...CORS, Allow: "POST, OPTIONS" },
      });

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return json(
        {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        },
        400,
      );
    }
    const messages = Array.isArray(body)
      ? (body as RpcMessage[])
      : [body as RpcMessage];
    const answers = (
      await Promise.all(
        messages.map((m) => answer(rec(m) as RpcMessage, token, user, deps)),
      )
    ).filter((a) => a !== undefined);
    if (!answers.length)
      return new Response(null, { status: 202, headers: CORS });
    return json(Array.isArray(body) ? answers : answers[0]);
  };
}

/** Today's date in the Gulf (UTC+3, which most of MTDRB Go's countries use). */
export function gulfToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
}
