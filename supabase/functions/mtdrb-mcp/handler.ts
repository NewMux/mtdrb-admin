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
// A personal trainer gets other tools (coach.ts): their clients' sessions and programmes,
// through coach_ai_* database functions made for an AI app. Which of the two a person gets
// is the database's answer (my_ai_account()).
//
// The protocol is MCP over "streamable HTTP", answered statelessly with plain
// JSON (no server-sent events, no sessions): initialize, ping, tools/list and
// tools/call. This file has no Deno or Supabase imports so it can be tested
// anywhere; index.ts wires it to Supabase.

import {
  DATE,
  EFFORT,
  ToolInputError,
  arr,
  call,
  day,
  effortText,
  fail,
  isDate,
  n,
  ok,
  r1,
  r2,
  rec,
  str,
  workoutSets,
  type Args,
  type McpDeps,
  type McpUser,
  type ToolResult,
} from "./tool.ts";
import { COACH_INSTRUCTIONS, COACH_TOOLS, runCoachTool } from "./coach.ts";

import { SPORTS } from "./sports.ts";

export { ToolInputError, workoutSets };
export type { McpAccount, McpDeps, McpUser, RateDecision, RpcResult } from "./tool.ts";

// An OAuth access token is a whole Supabase session for its owner, not one limited to this
// connector's tools. The database closes a business's data to any token an AI app holds
// (from_ai_app()), and gym staff and platform owners are refused here and on the approval
// page as well.
export const STAFF_REFUSAL =
  "AI apps work with MTDRB Go's customer and personal trainer accounts. A gym's staff login can't connect one. Sign in with a personal account instead.";

// Logging from an AI app is part of the customer's personal tracker
// subscription (app_entitlements; the database refuses new entries without it anyway).
export const LOCKED_REFUSAL =
  "AI apps come with MTDRB Go's personal tracker subscription. Subscribe in the MTDRB Go app (Account → Personal tracker), then connect again.";

// The trainer's own subscription (platform_subscriptions).
export const TRAINER_LOCKED_REFUSAL =
  "AI apps for clients come with MTDRB Go Pro, and this business has no active plan. Subscribe in the MTDRB Go app (Account), then try again.";

// Allowed before they were a trainer, or before trainers could use AI apps: the approval
// page never asked them about their clients (trainer_ai_allow()).
export const RECONNECT_REFUSAL =
  "This AI app hasn't been allowed to help with clients yet. Disconnect it in MTDRB Go (More → AI apps), then connect it again and choose Allow.";

// The owner's switch (platform_switches, ai_connector): nothing is read or logged while it is off.
export const PAUSED_REFUSAL =
  "MTDRB Go has paused AI apps for now. Nothing was read or saved; everything is still in the MTDRB Go app. Try again later.";

// Shown with every set of targets, as the apps do (CLAUDE.md, goals and targets).
export const ESTIMATE_NOTE =
  "These targets are estimates from general formulas, not medical advice. They should talk to a doctor or dietitian before changing how they eat, especially if pregnant or nursing, under 18, or with a health condition.";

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
  "Log a sport (football, padel, swimming, kayaking, a run outside…) with log_sport instead: it takes the time played, and a distance or a score.",
  "Log food with log_food. For home-cooked or mixed food, list ingredients with grams and typical figures per 100 g;",
  "say your numbers are estimates. Use total calories only when the person gives them.",
  "Daily targets, projected dates, body-fat figures and calories used a day are estimates too: always call them estimates, and never present them as medical advice.",
  "Weights are in kg (convert pounds first) and water in ml.",
  "To change the goal, call preview_goal, show the person the targets, and call set_goal only after they agree to them.",
  "Describe weight and calories neutrally: don't praise eating less or weighing less, and don't suggest going under the calorie target.",
  "Dates are YYYY-MM-DD in the person's own time; leave date out for today.",
  "Call get_day before answering questions about what they ate or trained, and never make data up.",
  "log_workout, log_sport and log_food return the entry's id, which delete_entry needs to remove a mistake; a weigh-in is corrected by logging that date again, and water by a negative amount.",
  "If a call answers that there were too many requests, wait as long as it says and don't repeat it in a loop.",
].join(" ");

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

const GOAL_TYPES = [
  "lose_weight",
  "gain_muscle",
  "maintain",
  "recomp",
  "get_stronger",
  "endurance",
  "general_fitness",
] as const;
const GOAL_CHOICE = {
  goal_type: { type: "string", enum: GOAL_TYPES },
  target_weight_kg: {
    type: "number",
    minimum: 30,
    maximum: 300,
    description:
      "Only for lose_weight and gain_muscle. Leave out to keep the one the current goal of this type has.",
  },
  weekly_rate_kg: {
    type: "number",
    exclusiveMinimum: 0,
    maximum: 2,
    description:
      "Pace in kg a week, only for lose_weight and gain_muscle; MTDRB Go keeps it within safe limits. Leave out to keep the current goal's pace, or the default for a new goal.",
  },
} as const;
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
                    ...EFFORT,
                    weight_kg: {
                      type: "number",
                      minimum: 0,
                      maximum: 1000,
                      description: "Leave out for bodyweight.",
                    },
                  },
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
    name: "log_sport",
    title: "Log a sport",
    description:
      "Use this when the person played or did a sport rather than a gym session, e.g. “played padel for 90 minutes, won 6-4 6-3” or “swam 1.5 km in 40 minutes”. Ask how long it lasted if they didn't say.",
    inputSchema: {
      type: "object",
      properties: {
        sport: {
          type: "string",
          enum: SPORTS.map((s) => s.key),
          description:
            "Football is soccer. Use other, with name, for one that is not in the list.",
        },
        name: {
          type: "string",
          maxLength: 60,
          description: "Only with other: what the sport is called.",
        },
        minutes: { type: "integer", minimum: 1, maximum: 600 },
        distance_m: {
          type: "integer",
          minimum: 1,
          maximum: 500000,
          description:
            `In metres, 5 km is 5000. Only for ${SPORTS.filter((s) => s.shape === "distance").map((s) => s.key).join(", ")} and other.`,
        },
        effort: {
          type: "integer",
          minimum: 1,
          maximum: 10,
          description:
            "How hard it was, when they say: easy 3, moderate 5, hard 7, all out 9.",
        },
        score: {
          type: "string",
          maxLength: 40,
          description:
            "As they gave it, e.g. “6-4 6-3” or “3-2”. Only for games with one.",
        },
        date: DATE,
        notes: { type: "string", maxLength: 500 },
      },
      required: ["sport", "minutes"],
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
    name: "log_weight",
    title: "Log a weigh-in",
    description:
      "Use this when the person says what they weigh, e.g. “82.4 this morning”. One weigh-in a day: logging a date again corrects it.",
    inputSchema: {
      type: "object",
      properties: {
        weight_kg: {
          type: "number",
          minimum: 30,
          maximum: 300,
          description: "In kg. Convert pounds first (1 lb = 0.4536 kg).",
        },
        body_fat_pct: {
          type: "number",
          minimum: 3,
          maximum: 70,
          description: "Only when the person gives it.",
        },
        date: DATE,
      },
      required: ["weight_kg"],
    },
    // It replaces a weigh-in already logged for that date.
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "log_water",
    title: "Log water",
    description:
      "Use this when the person says they drank water. Adds to the day's total; a negative amount takes a mistake back.",
    inputSchema: {
      type: "object",
      properties: {
        amount_ml: {
          type: "integer",
          minimum: -5000,
          maximum: 5000,
          description: "Millilitres to add (a glass is about 250).",
        },
        date: DATE,
      },
      required: ["amount_ml"],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  {
    name: "get_goal",
    title: "Read the goal and targets",
    description:
      "Use this for “what's my goal / calorie target?” and “how is my cut going?”: the goal, daily calorie, protein, carbs, fat and water targets, and progress towards the target weight.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "preview_goal",
    title: "Preview a goal's targets",
    description:
      "Use this before set_goal: works out the daily targets a goal would give, without saving anything. Show the person the numbers as estimates and ask whether to save them.",
    inputSchema: {
      type: "object",
      properties: GOAL_CHOICE,
      required: ["goal_type"],
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "set_goal",
    title: "Set the goal",
    description:
      "Use this only after preview_goal, when the person has seen its targets and agreed. Give the goal, target weight (null for none), pace and daily calories the preview showed. Replaces the current goal and targets (the old goal stays in their goal history).",
    inputSchema: {
      type: "object",
      properties: {
        ...GOAL_CHOICE,
        target_weight_kg: {
          ...GOAL_CHOICE.target_weight_kg,
          type: ["number", "null"],
          description:
            "For lose_weight and gain_muscle: the target weight preview_goal showed, or null when it showed none.",
        },
        agreed_calories: {
          type: "integer",
          minimum: 800,
          maximum: 6000,
          description:
            "The daily calories from preview_goal that the person agreed to. Nothing is saved if they no longer match.",
        },
      },
      required: ["goal_type", "agreed_calories"],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: "get_weight_trend",
    title: "Read the weight trend",
    description:
      "Use this for “how is my weight going?”: recent weigh-ins, the smoothed trend, the weekly rate and progress towards the target weight.",
    inputSchema: {
      type: "object",
      properties: {
        days: {
          type: "integer",
          minimum: 1,
          maximum: 730,
          description: "How many days back to look. 90 when left out.",
        },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "get_week_summary",
    title: "Read a week's summary",
    description:
      "Use this to review a week (Monday to Sunday): average food against the targets, workouts, weight change, water, records and, for a finished week, the check-in suggestion.",
    inputSchema: {
      type: "object",
      properties: {
        weeks_ago: {
          type: "integer",
          minimum: 0,
          maximum: 104,
          description: "0 for this week (the default), 1 for last week.",
        },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "get_day",
    title: "Read a day's log",
    description:
      "Use this to see what the person ate, drank and trained on a day: calories, protein, carbs, fat and water against their targets, the weigh-in, and each food and workout with its id.",
    inputSchema: { type: "object", properties: { date: DATE } },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "get_progress",
    title: "Read progress",
    description:
      "Use this for questions like “how's my week?”: streak, workouts this week against the weekly goal, XP and level this season, recent personal records, badges and how the goal is going.",
    inputSchema: { type: "object", properties: {} },
    // portal_progress also records the badges and weekly goals it finds reached.
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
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
      "Use this to undo a mistake: deletes one food entry or one of the person's own workouts by its id (from log_workout, log_sport, log_food or get_day), or a weigh-in by its date.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["food", "workout", "weight"] },
        id: {
          type: "string",
          format: "uuid",
          description: "For food and workout.",
        },
        date: {
          ...DATE,
          description: "For weight: the weigh-in's date, YYYY-MM-DD.",
        },
      },
      required: ["kind"],
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
] as const;

const LEVELS = [0, 300, 800, 1600, 2600, 4000];
const LEVEL_NAMES = [
  "Bronze",
  "Silver",
  "Gold",
  "Platinum",
  "Diamond",
  "Elite",
];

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

// ---------------------------------------------------------------------------
// Goals, weight and the week, in words
// ---------------------------------------------------------------------------

const GOAL_NAMES: Record<string, string> = {
  lose_weight: "lose weight",
  gain_muscle: "gain muscle",
  maintain: "maintain weight",
  recomp: "body recomposition",
  get_stronger: "get stronger",
  endurance: "improve endurance",
  general_fitness: "general fitness",
};
const goalName = (v: unknown) => GOAL_NAMES[String(v)] ?? String(v);
const hasTarget = (goal: unknown) =>
  goal === "lose_weight" || goal === "gain_muscle";

// The calculator's refusals (fitness_goal_refusal() says the same after saving).
const REFUSALS: Record<string, string> = {
  underweight:
    "with a BMI under 18.5, losing weight is not offered; pick another goal",
  target_below_healthy_bmi: "pick a target weight with a BMI of at least 18.5",
  target_not_below: "to lose weight, pick a target below the current weight",
  target_not_above: "to gain muscle, pick a target above the current weight",
};

const MISSING: Record<string, string> = {
  sex: "sex",
  birth_date: "birth date",
  height_cm: "height",
  weight_kg: "weight",
  activity_level: "activity level",
};
const missingText = (missing: unknown) =>
  `Their MTDRB Go profile still needs ${arr(missing)
    .map((m) => MISSING[String(m)] ?? String(m))
    .join(
      ", ",
    )} before targets can be worked out. They fill that in themselves in MTDRB Go.`;

// Why is theirs to know: the app explains it. The reason (age, pregnancy) is
// not sent to the AI app.
const MAINTENANCE_NOTE =
  "Because of something in their profile, MTDRB Go keeps their calories at maintenance whatever the goal; the app explains why.";

// Apple's rule: what the app reads from Apple Health goes to nobody but the person (and a
// coach they share their log with). The database leaves it out for an AI app and says so.
const HEALTH_LEFT_OUT =
  "Not included: what a watch, a band or a scale recorded through Apple Health (workouts, steps, weigh-ins). MTDRB Go shows it to them and doesn't share it with AI apps, so don't take these figures as everything they did.";

const leftOut = (answer: Args): string[] =>
  answer.health_left_out === true ? [HEALTH_LEFT_OUT] : [];

const signed = (v: number) => `${v > 0 ? "+" : ""}${v}`;

const STATUS: Record<string, string> = {
  reached: "at the target",
  on_track: "moving at about the planned pace",
  ahead: "moving faster than the planned pace",
  behind: "moving slower than the planned pace",
  moving_away: "moving away from the target",
  steady: "holding steady",
  drifting: "drifting from steady",
  not_enough_data: "not enough weigh-ins yet to say how it is going",
};

/** The goal's progress (fitness_goal_progress) in plain, neutral words. */
function progressLines(value: unknown): string[] {
  const p = rec(value);
  if (!p.goal_type) return [];
  const start = n(p.start_weight_kg);
  const current = n(p.current_kg);
  const target = n(p.target_weight_kg);
  const weights = [
    start !== null ? `started at ${start} kg` : "",
    current !== null
      ? `now ${current} kg${p.current_source === "trend" ? " (trend)" : ""}`
      : "",
    target !== null ? `target ${target} kg` : "",
  ].filter(Boolean);
  const status = STATUS[String(p.status)];
  return [
    `Goal: ${goalName(p.goal_type)}${weights.length ? `; ${weights.join(", ")}` : ""}${status ? `; ${status}` : ""}.`,
    ...(p.projected_date
      ? [
          `At the recent rate the target would be reached around ${p.projected_date} (an estimate).`,
        ]
      : []),
  ];
}

/** Daily targets as one line, whichever of them are set. */
function targetText(t: {
  calories: unknown;
  protein: unknown;
  carbs: unknown;
  fat: unknown;
  water: unknown;
}): string {
  return [
    n(t.calories) !== null ? `${t.calories} kcal` : "",
    n(t.protein) !== null ? `${t.protein} g protein` : "",
    n(t.carbs) !== null ? `${t.carbs} g carbs` : "",
    n(t.fat) !== null ? `${t.fat} g fat` : "",
    n(t.water) !== null ? `${t.water} ml water` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

const daysBefore = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000)
    .toISOString()
    .slice(0, 10);

/** A whole number within limits, or `fallback` when it was left out. */
function wholeNumber(
  value: unknown,
  label: string,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value === undefined || value === null) return fallback;
  const v = n(value);
  if (v === null || !Number.isInteger(v) || v < min || v > max)
    throw new ToolInputError(
      `${label} must be a whole number from ${min} to ${max}`,
    );
  return v;
}

/**
 * A moment as the clock reads where it happens: the database answers in UTC, and an AI
 * app doesn't know which country the gym is in. Without a usable zone, the moment as given.
 */
export function localTime(at: unknown, zone: unknown): string {
  const text = str(at);
  const moment = new Date(text);
  if (!str(zone) || Number.isNaN(moment.getTime())) return text;
  try {
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: str(zone),
      dateStyle: "short",
      timeStyle: "short",
    }).format(moment);
  } catch {
    return text;
  }
}

interface GoalPreview {
  goal: string;
  target: number | null;
  rate: number | null;
  /** The saved goal, for what set_goal has to carry over. */
  current: Args;
  /** portal_goal_preview's answer. */
  plan: Args;
}

/**
 * What a goal would give. The same goal type keeps the target weight and pace it
 * has when they are left out, so "make it 0.4 kg a week" does not lose the target.
 * exactTarget (for saving) takes the target weight as given, null included.
 */
async function previewGoal(
  args: Args,
  token: string,
  deps: McpDeps,
  exactTarget = false,
): Promise<GoalPreview> {
  const goal = str(args.goal_type);
  if (!(GOAL_TYPES as readonly string[]).includes(goal))
    throw new ToolInputError(
      `goal_type must be one of ${GOAL_TYPES.join(", ")}`,
    );
  for (const key of ["target_weight_kg", "weekly_rate_kg"])
    if (args[key] !== undefined && args[key] !== null && n(args[key]) === null)
      throw new ToolInputError(`${key} must be a number of kg`);
  const saved = rec(await call(deps, token, "portal_fitness_profile", {}));
  const current = rec(saved.goal);
  const kept = current.goal_type === goal ? current : {};
  const target = hasTarget(goal)
    ? (n(args.target_weight_kg) ??
      (exactTarget ? null : n(kept.target_weight_kg)))
    : null;
  const rate = hasTarget(goal)
    ? (n(args.weekly_rate_kg) ?? n(kept.weekly_rate_kg))
    : null;
  const plan = rec(
    await call(deps, token, "portal_goal_preview", {
      p_goal_type: goal,
      p_target_weight_kg: target,
      p_weekly_rate_kg: rate,
    }),
  );
  return { goal, target, rate, current, plan };
}

/** Why a goal can't be saved, or null when it can. */
function goalBlocked({ plan }: GoalPreview): string | null {
  if (plan.complete !== true) return missingText(plan.missing);
  if (plan.allowed !== true)
    return `MTDRB Go doesn't offer that goal: ${REFUSALS[String(plan.reason)] ?? "this goal is not available"}.`;
  return null;
}

/**
 * The water target to save: one the person chose stays theirs. The calculator's
 * own (35 ml per kg) can be a step behind while the weight moves by up to 1 kg.
 */
function chosenWater({ current, plan }: GoalPreview): number | null {
  const water = n(current.water_target_ml);
  const formula = n(plan.water_ml);
  return water !== null && formula !== null && Math.abs(water - formula) > 50
    ? water
    : null;
}

function previewText(p: GoalPreview): string[] {
  const { goal, target, plan, current } = p;
  const rate = n(plan.weekly_rate_kg) ?? 0;
  const change = n(plan.adjustment) ?? 0;
  const limited =
    plan.rate_capped === true ||
    plan.deficit_capped === true ||
    plan.surplus_capped === true ||
    plan.floor_applied === true;
  return [
    `Goal: ${goalName(goal)}${target !== null ? `, target ${target} kg` : hasTarget(goal) ? ", no target weight" : ""}${rate > 0 ? `, about ${rate} kg a week` : ""}.`,
    `Estimated daily targets: ${targetText({
      calories: plan.calories,
      protein: plan.protein_g,
      carbs: plan.carbs_g,
      fat: plan.fat_g,
      water: chosenWater(p) ?? plan.water_ml,
    })}.`,
    `Estimated calories used a day: ${plan.tdee} kcal${change !== 0 ? ` (the target is ${signed(change)} kcal from that)` : ""}.`,
    ...(limited
      ? ["The pace was limited to keep the targets within safe limits."]
      : []),
    ...(plan.maintenance_only === true ? [MAINTENANCE_NOTE] : []),
    ...(plan.projected_date
      ? [
          `At that pace the target would be reached around ${plan.projected_date} (an estimate).`,
        ]
      : []),
    ...(current.targets_mode === "manual" && n(current.calorie_target) !== null
      ? [
          `Saving it replaces the numbers they have now (${current.calorie_target} kcal a day).`,
        ]
      : []),
    ESTIMATE_NOTE,
  ];
}

const previewData = (p: GoalPreview) => ({
  goal_type: p.goal,
  target_weight_kg: p.target,
  weekly_rate_kg: n(p.plan.weekly_rate_kg),
  calories: n(p.plan.calories),
  protein_g: n(p.plan.protein_g),
  carbs_g: n(p.plan.carbs_g),
  fat_g: n(p.plan.fat_g),
  water_ml: chosenWater(p) ?? n(p.plan.water_ml),
  estimated_calories_used: n(p.plan.tdee),
  projected_date: p.plan.projected_date ?? null,
  estimate: true,
});

const average = (value: unknown, unit: string, target: unknown) =>
  n(value) !== null
    ? `${value} ${unit}${n(target) !== null ? ` (target ${target})` : ""}`
    : "";

// Why a finished week has no check-in suggestion, when the person can change it.
const NO_CHECKIN: Record<string, string> = {
  no_goal: "they have no goal set",
  profile_incomplete: "their profile isn't complete",
  not_enough_food_days: "it needs food logged on more days",
  not_enough_weigh_ins: "it needs more regular weigh-ins",
  implausible: "the food log and weigh-ins don't add up, usually unlogged food",
};

/**
 * What of portal_week_summary to pass on. The body measurements and the
 * profile's training days stay in MTDRB Go: the consent page doesn't name them.
 * The goal is always as it stands today, so a finished week gets no projected
 * date (the database counts it from that week's end), and only the last two
 * finished weeks have a check-in that can still be answered.
 */
function weekData(w: Args, weeksAgo: number): Args {
  const workouts = rec(w.workouts);
  const answered = rec(w.checkin).decided === true;
  return {
    week_start: w.week_start,
    week_end: w.week_end,
    complete: w.complete === true,
    targets: rec(w.targets),
    food: rec(w.food),
    workouts: {
      logged: workouts.logged,
      active_days: workouts.active_days,
      weekly_goal: workouts.weekly_goal,
    },
    weight: rec(w.weight),
    water: rec(w.water),
    prs: arr(w.prs),
    goal:
      w.goal && w.complete === true
        ? { ...rec(w.goal), projected_date: null }
        : (w.goal ?? null),
    checkin: answered || weeksAgo <= 2 ? (w.checkin ?? null) : null,
    health_left_out: w.health_left_out === true,
  };
}

function weekLines(w: Args): string[] {
  const targets = rec(w.targets);
  const food = rec(w.food);
  const workouts = rec(w.workouts);
  const weight = rec(w.weight);
  const water = rec(w.water);
  const checkin = rec(w.checkin);
  const prs = arr(w.prs).map(rec);
  const change = n(weight.change_kg);
  const days = n(food.days_logged) ?? 0;
  const waterDays = n(water.days_logged) ?? 0;
  const goal = n(workouts.weekly_goal);
  const lines = [
    `Week ${w.week_start} to ${w.week_end}${w.complete === true ? "" : " (not finished yet)"}.`,
    days > 0
      ? `Food, average over the ${days} day${days === 1 ? "" : "s"} logged: ${[
          average(food.avg_calories, "kcal", targets.calorie_target),
          average(food.avg_protein_g, "g protein", targets.protein_target_g),
          average(food.avg_carbs_g, "g carbs", targets.carbs_target_g),
          average(food.avg_fat_g, "g fat", targets.fat_target_g),
        ]
          .filter(Boolean)
          .join(", ")}.`
      : "No food logged.",
    `Workouts: ${workouts.logged ?? 0} logged, active on ${workouts.active_days ?? 0} day${workouts.active_days === 1 ? "" : "s"}${goal ? ` of a goal of ${goal}` : ""}.`,
    n(weight.trend_end_kg) !== null
      ? `Weight trend: ${weight.trend_end_kg} kg${change !== null ? ` (${signed(change)} kg)` : ""}, ${weight.weigh_ins} weigh-in${weight.weigh_ins === 1 ? "" : "s"}.`
      : "No weigh-ins.",
    ...(waterDays > 0
      ? [
          `Water: ${average(water.avg_ml, "ml", targets.water_target_ml)} on average over ${waterDays} day${waterDays === 1 ? "" : "s"}.`,
        ]
      : []),
    ...(prs.length
      ? [
          `Records: ${prs.map((r) => `${r.exercise} ${r.weight_kg} kg x ${r.reps}`).join("; ")}.`,
        ]
      : []),
    ...(w.complete === true && (w.goal || n(targets.calorie_target) !== null)
      ? ["Targets and goal progress here are as they stand today."]
      : []),
    ...progressLines(w.goal),
  ];
  lines.push(...leftOut(w));
  if (checkin.decided === true)
    lines.push(
      `Check-in answered: ${checkin.accepted === true ? `moved to ${checkin.suggested_calories} kcal a day` : "kept the targets as they were"}.`,
    );
  else if (checkin.available === true)
    lines.push(
      `Check-in: they used an estimated ${checkin.estimated_tdee} kcal a day. ${
        checkin.suggest_change === true
          ? `MTDRB Go suggests a target of ${checkin.suggested_calories} kcal a day${n(checkin.current_calories) !== null ? ` instead of ${checkin.current_calories}` : ""} (an estimate); they accept or decline it in MTDRB Go.`
          : "Their targets still fit."
      }`,
    );
  else if (NO_CHECKIN[String(checkin.reason)])
    lines.push(
      `No check-in suggestion: ${NO_CHECKIN[String(checkin.reason)]}.`,
    );
  if (n(targets.calorie_target) !== null || checkin.available === true)
    lines.push(ESTIMATE_NOTE);
  return lines;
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
      case "log_sport": {
        const sport = SPORTS.find((s) => s.key === str(args.sport));
        if (!sport) throw new ToolInputError("pick a sport from the list, or other with its name");
        const name = sport.name || str(args.name).slice(0, 60);
        if (!name) throw new ToolInputError("give the name of the sport");
        const minutes = n(args.minutes);
        if (minutes === null || !Number.isInteger(minutes) || minutes < 1 || minutes > 600)
          throw new ToolInputError("minutes must be a whole number from 1 to 600");
        const metres = n(args.distance_m);
        if (metres !== null && (!Number.isInteger(metres) || metres < 1 || metres > 500000))
          throw new ToolInputError("distance_m must be a whole number from 1 to 500000");
        if (metres !== null && !["distance", "any"].includes(sport.shape))
          throw new ToolInputError(`${name} has no distance; leave distance_m out`);
        const score = str(args.score);
        if (score.length > 40) throw new ToolInputError("keep the score under 40 characters");
        if (score && !["match", "any"].includes(sport.shape))
          throw new ToolInputError(`${name} has no score; leave score out`);
        const effort = n(args.effort);
        if (effort !== null && (effort < 1 || effort > 10))
          throw new ToolInputError("effort must be 1 to 10");
        const date = day(args, deps);
        const id = await call(deps, token, "portal_sport_save", {
          p_id: null,
          p_day: date,
          p_sport: sport.key,
          p_minutes: minutes,
          p_name: sport.name ? null : name,
          p_distance_m: metres,
          p_effort: effort,
          p_score: score || null,
          p_notes: str(args.notes).slice(0, 500) || null,
          p_calories_burned: null,
        });
        const what = [effortText({ seconds: minutes * 60, distance_m: metres }), score].filter(Boolean).join(", ");
        return ok(`Saved ${name} on ${date}: ${what}. Entry id ${String(id)}.`, {
          id,
          date,
          sport: sport.key,
          name,
          minutes,
        });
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
        try {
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
        } catch (error) {
          // Each entry is saved on its own. Say which ones are in already, or a
          // retry of the whole call would log them twice.
          if (!ids.length) throw error;
          const names = [
            ...(ingredients.length ? ["the dish with ingredients"] : []),
            ...totals.map((t) => t.name),
          ];
          return {
            ...fail(
              `Only part of that was saved to ${meal} on ${date}: ${names.slice(0, ids.length).join(", ")} (entry id${ids.length === 1 ? "" : "s"} ${ids.join(", ")}). Not saved: ${names.slice(ids.length).join(", ")}, because: ${error instanceof Error ? error.message : String(error)}. Don't log the saved part again.`,
            ),
            structuredContent: { ids, date, meal, calories, partial: true },
          };
        }
        return ok(
          `Added to ${meal} on ${date}: about ${calories} kcal${ingredients.length ? " (an estimate from the figures given)" : ""}. Entry id${ids.length === 1 ? "" : "s"} ${ids.join(", ")}.`,
          { ids, date, meal, calories, estimate: ingredients.length > 0 },
        );
      }
      case "log_weight": {
        const asked = n(args.weight_kg);
        // As the database stores it: pounds rarely convert to a round figure.
        const kg = asked === null ? null : r2(asked);
        if (kg === null || kg < 30 || kg > 300)
          throw new ToolInputError("weight_kg must be 30 to 300 kg");
        const given = n(args.body_fat_pct);
        if (given !== null && (given < 3 || given > 70))
          throw new ToolInputError("body_fat_pct must be 3 to 70");
        const date = day(args, deps);
        const before = rec(
          await call(deps, token, "portal_weight_trend", {
            p_from: daysBefore(date, 60),
            p_to: date,
          }),
        );
        const entries = arr(before.entries).map(rec);
        const replaced = entries.find((e) => e.day === date) ?? {};
        // Compared with an earlier day, not the trend: the trend already holds
        // the mistake when this call corrects one.
        const previous = entries.filter((e) => e.day !== date).at(-1) ?? {};
        const w = rec(
          await call(deps, token, "portal_weight_log", {
            p_day: date,
            p_weight_kg: kg,
            // Saving replaces the day's whole weigh-in, so the body fat already
            // logged for it is sent back rather than lost.
            p_body_fat_pct: given ?? n(replaced.body_fat_pct),
          }),
        );
        const usual = n(previous.weight_kg);
        const lines = [
          `Logged ${kg} kg${given !== null ? ` and ${given}% body fat` : ""} on ${date}${n(replaced.weight_kg) !== null ? `, replacing ${replaced.weight_kg} kg` : ""}.`,
          ...(usual !== null && Math.abs(kg - usual) > 0.1 * usual
            ? [
                `That is far from the ${usual} kg on ${previous.day}: check the number and that it is in kg.`,
              ]
            : []),
          ...(n(w.trend_kg) !== null
            ? [`Trend: ${w.trend_kg} kg (smooths day-to-day swings).`]
            : []),
          ...progressLines(w.goal),
        ];
        return ok(lines.join("\n"), {
          date,
          weight_kg: kg,
          replaced_kg: n(replaced.weight_kg),
          trend_kg: n(w.trend_kg),
          goal: w.goal ?? null,
        });
      }
      case "log_water": {
        const ml = n(args.amount_ml);
        if (
          ml === null ||
          !Number.isInteger(ml) ||
          ml === 0 ||
          Math.abs(ml) > 5000
        )
          throw new ToolInputError(
            "amount_ml must be a whole number up to 5000, and not 0",
          );
        const date = day(args, deps);
        const w = rec(
          await call(deps, token, "portal_water_add", {
            p_day: date,
            p_delta_ml: ml,
          }),
        );
        return ok(
          `${ml > 0 ? `Added ${ml} ml` : `Took back ${-ml} ml`}. Water on ${date}: ${w.ml} ml${n(w.target_ml) !== null ? ` of a ${w.target_ml} ml target` : ""}.`,
          { date, ml: w.ml, target_ml: n(w.target_ml) },
        );
      }
      case "get_goal": {
        const p = rec(await call(deps, token, "portal_fitness_profile", {}));
        const g = rec(p.goal);
        const calc = rec(p.targets);
        const missing = arr(p.missing);
        const targets = targetText({
          calories: g.calorie_target,
          protein: g.protein_target_g,
          carbs: g.carbs_target_g,
          fat: g.fat_target_g,
          water: g.water_target_ml,
        });
        const lines = [
          ...(g.goal_type
            ? progressLines(p.progress)
            : ["No goal picked yet. preview_goal shows what one would give."]),
          targets
            ? `Daily targets (${g.targets_mode === "auto" ? "estimates worked out by MTDRB Go" : "their own numbers or an accepted check-in"}): ${targets}.`
            : "No daily targets set.",
          ...(n(g.steps_target) !== null
            ? [`Steps target: ${g.steps_target} a day.`]
            : []),
          ...(n(g.weekly_workouts) !== null
            ? [`Weekly goal: ${g.weekly_workouts} workouts.`]
            : []),
          ...(calc.maintenance_only === true && g.targets_mode === "auto"
            ? [MAINTENANCE_NOTE]
            : []),
          ...(missing.length ? [missingText(missing)] : []),
          ...leftOut(p),
          ...(targets ? [ESTIMATE_NOTE] : []),
        ];
        // Only the goal: the profile itself (birth date, sex, pregnancy) stays
        // in MTDRB Go, because what a tool returns goes to the AI app's maker.
        return ok(lines.join("\n"), {
          goal: p.goal ?? null,
          progress: p.progress ?? null,
          latest_weight_kg: n(p.latest_weight_kg),
          estimated_calories_used: n(calc.tdee),
          profile_missing: missing,
          health_left_out: p.health_left_out === true,
          estimate: true,
        });
      }
      case "preview_goal": {
        const p = await previewGoal(args, token, deps);
        const blocked = goalBlocked(p);
        if (blocked)
          return ok(blocked, { goal_type: p.goal, available: false });
        return ok(
          [
            ...previewText(p),
            `Nothing is saved yet. If they agree, call set_goal with goal_type ${p.goal}${hasTarget(p.goal) ? `, target_weight_kg ${p.target}` : ""}${p.rate !== null ? `, weekly_rate_kg ${p.rate}` : ""}, agreed_calories ${p.plan.calories}.`,
          ].join("\n"),
          { ...previewData(p), available: true, saved: false },
        );
      }
      case "set_goal": {
        // The calories hardly depend on the target weight, so agreeing to them
        // says nothing about it: it has to be named, never filled in unseen.
        if (hasTarget(args.goal_type) && args.target_weight_kg === undefined)
          throw new ToolInputError(
            "give target_weight_kg as preview_goal showed it, or null for none; nothing was saved",
          );
        const p = await previewGoal(args, token, deps, true);
        const blocked = goalBlocked(p);
        if (blocked) return fail(`Not saved. ${blocked}`);
        // The targets are shown before they are saved: the caller has to name
        // the calories the person agreed to, and they must still be right.
        if (n(args.agreed_calories) !== n(p.plan.calories))
          return {
            ...fail(
              [
                "Not saved: agreed_calories doesn't match what this goal gives now. Show the person these targets and ask first.",
                ...previewText(p),
              ].join("\n"),
            ),
            structuredContent: { ...previewData(p), saved: false },
          };
        await call(deps, token, "portal_goal_set", {
          p_goal_type: p.goal,
          p_target_weight_kg: p.target,
          p_weekly_rate_kg: p.rate,
          p_mode: "auto",
          // portal_goal_set clears what it isn't given.
          p_water_target_ml: chosenWater(p),
          p_steps_target: n(p.current.steps_target),
        });
        return ok(["Saved.", ...previewText(p)].join("\n"), {
          ...previewData(p),
          saved: true,
        });
      }
      case "get_weight_trend": {
        const days = wholeNumber(args.days, "days", 1, 730, 90);
        const to = deps.today();
        const from = daysBefore(to, days - 1);
        const w = rec(
          await call(deps, token, "portal_weight_trend", {
            p_from: from,
            p_to: to,
          }),
        );
        const entries = arr(w.entries).map(rec);
        const latest = rec(w.latest);
        const rate = n(w.rate_28d_kg) ?? n(w.rate_14d_kg);
        const lines = [
          n(latest.weight_kg) !== null
            ? `Latest weigh-in: ${latest.weight_kg} kg on ${latest.day}. Trend: ${w.trend_kg} kg${rate !== null ? `, ${signed(rate)} kg a week over the ${n(w.rate_28d_kg) !== null ? 28 : 14} days before it` : ""}.`
            : "No weigh-ins logged yet.",
          ...(entries.length
            ? [
                `Weigh-ins since ${from}${entries.length > 14 ? ` (latest 14 of ${entries.length})` : ""}:`,
                ...entries
                  .slice(-14)
                  .map(
                    (e) =>
                      `- ${e.day}: ${e.weight_kg} kg (trend ${e.trend_kg})${n(e.body_fat_pct) !== null ? `, ${e.body_fat_pct}% body fat` : ""}`,
                  ),
              ]
            : n(latest.weight_kg) !== null
              ? [`None since ${from}.`]
              : []),
          ...progressLines(w.goal),
          ...leftOut(w),
        ];
        return ok(lines.join("\n"), {
          from,
          to,
          latest: w.latest ?? null,
          trend_kg: n(w.trend_kg),
          rate_14d_kg: n(w.rate_14d_kg),
          rate_28d_kg: n(w.rate_28d_kg),
          entries: entries.map((e) => ({
            day: e.day,
            weight_kg: e.weight_kg,
            body_fat_pct: n(e.body_fat_pct),
            trend_kg: e.trend_kg,
          })),
          goal: w.goal ?? null,
          health_left_out: w.health_left_out === true,
        });
      }
      case "get_week_summary": {
        const ago = wholeNumber(args.weeks_ago, "weeks_ago", 0, 104, 0);
        const w = weekData(
          rec(
            await call(deps, token, "portal_week_summary", {
              p_week_start: daysBefore(deps.today(), 7 * ago),
            }),
          ),
          ago,
        );
        return ok(weekLines(w).join("\n"), w);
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
        const grams = (key: string) =>
          r1(food.reduce((sum, f) => sum + (n(f[key]) ?? 0), 0));
        const weighed = rec(d.weight);
        const water = n(d.water_ml) ?? 0;
        const of = (target: unknown, unit: string) =>
          n(target) !== null ? ` of ${target} ${unit}` : "";
        const lines = [
          `${date}: ${kcal} kcal eaten${n(d.calorie_target) ? ` of a ${d.calorie_target} kcal target` : ""}, ${protein} g protein${n(d.protein_target_g) ? ` of ${d.protein_target_g} g` : ""}.`,
          `Carbs ${grams("carbs_g")} g${of(d.carbs_target_g, "g")}, fat ${grams("fat_g")} g${of(d.fat_target_g, "g")}, water ${water} ml${of(d.water_target_ml, "ml")}.`,
          ...(n(weighed.weight_kg) !== null
            ? [`Weigh-in: ${weighed.weight_kg} kg (trend ${weighed.trend_kg}).`]
            : []),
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
                  if (str(w.sport) && sets[0])
                    return `- ${sets[0].exercise}: ${[effortText(sets[0]), str(w.score)].filter(Boolean).join(", ")} (${w.source ? `logged by ${w.source}; ` : ""}id ${w.id})`;
                  const names = [
                    ...new Set(sets.map((s) => String(s.exercise))),
                  ];
                  return `- ${w.title || "Workout"}: ${names.join(", ")} (${sets.length} sets${w.source ? `, logged by ${w.source}` : ""}; id ${w.id})`;
                }),
              ]
            : ["No workouts logged."]),
          ...leftOut(d),
          ...(n(d.calorie_target) !== null ? [ESTIMATE_NOTE] : []),
        ];
        return ok(lines.join("\n"), {
          date,
          calories: kcal,
          protein_g: protein,
          carbs_g: grams("carbs_g"),
          fat_g: grams("fat_g"),
          water_ml: water,
          weight:
            n(weighed.weight_kg) !== null
              ? {
                  weight_kg: weighed.weight_kg,
                  body_fat_pct: n(weighed.body_fat_pct),
                  trend_kg: weighed.trend_kg,
                }
              : null,
          targets: {
            calories: n(d.calorie_target),
            protein_g: n(d.protein_target_g),
            carbs_g: n(d.carbs_target_g),
            fat_g: n(d.fat_target_g),
            water_ml: n(d.water_target_ml),
          },
          food,
          workouts,
          health_left_out: d.health_left_out === true,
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
          ...progressLines(p.goal),
          ...leftOut(p),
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
            ? `Best: ${best.weight_kg} kg x ${effortText(best) || best.reps} on ${best.day}.`
            : "",
          ...sessions.slice(0, 6).map(
            (s) =>
              `- ${s.day}: ${arr(s.sets)
                .map(rec)
                .map(
                  (x) =>
                    `${effortText(x) || x.reps}${n(x.weight_kg) !== null ? ` x ${x.weight_kg} kg` : ""}`,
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
          upcoming.length ? "Coming up, in the time of the place:" : "Nothing booked.",
          ...upcoming.map(
            (b) =>
              `- ${localTime(b.start_time, b.time_zone)}: ${b.name} at ${b.tenant_name}${b.trainer_name ? ` with ${b.trainer_name}` : ""}`,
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
            start: localTime(b.start_time, b.time_zone),
            end: localTime(b.end_time, b.time_zone),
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
        if (kind === "weight") {
          // Never today by default: a deletion names its date.
          if (!isDate(args.date))
            throw new ToolInputError(
              "date must be the weigh-in's date, YYYY-MM-DD",
            );
          await call(deps, token, "portal_weight_delete", { p_day: args.date });
          return ok(`Deleted the weigh-in on ${args.date}.`, {
            date: args.date,
            kind,
          });
        }
        const id = str(args.id);
        if (!/^[0-9a-f-]{36}$/i.test(id))
          throw new ToolInputError("id must be an entry id");
        if (kind !== "food" && kind !== "workout")
          throw new ToolInputError("kind must be food, workout or weight");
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
  "Access-Control-Expose-Headers":
    "www-authenticate, mcp-session-id, retry-after",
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
  trainer: boolean,
): Promise<unknown | undefined> {
  const id = message.id;
  const tools: readonly { name: string }[] = trainer ? COACH_TOOLS : TOOLS;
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
        serverInfo: { name: "mtdrb-go", title: "MTDRB Go", version: "1.2.0" },
        instructions: `${trainer ? COACH_INSTRUCTIONS : INSTRUCTIONS}${user.firstName ? ` You are helping ${user.firstName}.` : ""}`,
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools });
    case "tools/call": {
      const params = rec(message.params);
      const name = str(params.name);
      if (!tools.some((t) => t.name === name))
        return error(-32602, `Unknown tool: ${name}`);
      const run = trainer ? runCoachTool : runTool;
      return reply(await run(name, rec(params.arguments), token, deps));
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

    // Streamable HTTP: no server-sent stream or sessions here.
    if (req.method !== "POST")
      return new Response(null, {
        status: 405,
        headers: { ...CORS, Allow: "POST, OPTIONS" },
      });

    const problem = (
      status: number,
      code: number,
      message: string,
      id: RpcMessage["id"] = null,
      extra: Record<string, string> = {},
    ) => json({ jsonrpc: "2.0", id, error: { code, message } }, status, extra);

    const body: unknown = await req.json().catch(() => undefined);
    const messages = (Array.isArray(body) ? body : [body]).map(
      (m) => rec(m) as RpcMessage,
    );
    if (messages.length > MAX_BATCH)
      return problem(
        400,
        -32600,
        `Send at most ${MAX_BATCH} messages in one request`,
      );

    // Every request counts once, and a batch once for each tool it calls, so
    // batching is no way round the limit. Nothing has run yet when it refuses.
    const calls = messages.filter((m) => m.method === "tools/call").length;
    const { allowed, retryAfter } = await deps.rateLimit(
      user.userId,
      Math.max(1, calls),
    );
    if (!allowed)
      return problem(
        429,
        -32000,
        `Too many requests to MTDRB Go from this account. Nothing was done; try again in ${retryAfter} seconds.`,
        Array.isArray(body) ? null : (messages[0]!.id ?? null),
        { "Retry-After": String(retryAfter) },
      );
    if (body === undefined) return problem(400, -32700, "Parse error");

    const account = await deps.account(token).catch(() => null);
    // Not a 401: the sign-in is fine, and a 401 would make the AI app ask for it again.
    if (!account)
      return problem(
        503,
        -32603,
        "MTDRB Go couldn't check this account just now. Try again in a minute.",
        Array.isArray(body) ? null : (messages[0]!.id ?? null),
        { "Retry-After": "60" },
      );
    // Not a 403 either: the connection is kept, and works again when it is turned on.
    if (account.paused)
      return problem(
        503,
        -32000,
        PAUSED_REFUSAL,
        Array.isArray(body) ? null : (messages[0]!.id ?? null),
        { "Retry-After": "3600" },
      );
    const trainer = account.kind === "trainer";
    const refusal =
      !trainer && account.kind !== "customer"
        ? STAFF_REFUSAL
        : account.locked
          ? trainer
            ? TRAINER_LOCKED_REFUSAL
            : LOCKED_REFUSAL
          : trainer && account.reconnect
            ? RECONNECT_REFUSAL
            : null;
    if (refusal)
      return json(
        { error: "insufficient_scope", error_description: refusal },
        403,
      );

    const answers = (
      await Promise.all(messages.map((m) => answer(m, token, user, deps, trainer)))
    ).filter((a) => a !== undefined);
    if (!answers.length)
      return new Response(null, { status: 202, headers: CORS });
    return json(Array.isArray(body) ? answers : answers[0]);
  };
}

// Per person, whichever AI app is asking. A conversation makes a few requests
// before its first tool call, and a person logging a day by chat makes a handful;
// only a loop gets near these. (The database has its own limit on new entries.)
export const RATE_LIMITS = [
  { name: "minute", max: 60, seconds: 60 },
  { name: "hour", max: 600, seconds: 3600 },
] as const;

/** The most JSON-RPC messages one request may carry. */
export const MAX_BATCH = 20;

/** McpDeps.rateLimit over check_rate_limit()'s fixed windows. */
export function createRateLimiter(options: {
  /** check_rate_limit(): counts one, and says whether it is within the limit. */
  check: (key: string, max: number, seconds: number) => Promise<boolean>;
  /** When the key's current window began (ISO), or null when unknown. */
  windowStart: (key: string) => Promise<string | null>;
  onError: (error: unknown) => void;
  now?: () => number;
}): McpDeps["rateLimit"] {
  const now = options.now ?? Date.now;
  return async (userId, calls) => {
    try {
      for (let i = 0; i < calls; i++)
        for (const { name, max, seconds } of RATE_LIMITS) {
          const key = `mcp:${name}:${userId}`;
          if (await options.check(key, max, seconds)) continue;
          const started = Date.parse(
            (await options.windowStart(key).catch(() => null)) ?? "",
          );
          const left = Math.ceil((started + seconds * 1000 - now()) / 1000);
          return {
            allowed: false,
            retryAfter: Number.isFinite(left)
              ? Math.min(seconds, Math.max(1, left))
              : seconds,
          };
        }
    } catch (error) {
      // A broken counter is recorded, not a reason to lock everyone out of
      // their own log: every tool still runs under the database's own limits.
      options.onError(error);
    }
    return { allowed: true, retryAfter: 0 };
  };
}

/** Today's date in the Gulf (UTC+3, which most of MTDRB Go's countries use). */
export function gulfToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
}
