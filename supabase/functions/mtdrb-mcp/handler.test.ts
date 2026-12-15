import { describe, expect, it, vi } from "vitest";
import {
  LOCKED_REFUSAL,
  STAFF_REFUSAL,
  TOOLS,
  createMcpHandler,
  foodItems,
  gulfToday,
  workoutSets,
  type McpDeps,
  type McpUser,
} from "./handler";

const BASE = "https://ref.supabase.co/functions/v1/mtdrb-mcp";
const customer: McpUser = { userId: "user-1", firstName: "Sara", staff: false };

function makeDeps(over: Partial<McpDeps> = {}) {
  const rpc = vi.fn<McpDeps["rpc"]>(async (_token, fn) => {
    if (fn === "portal_workout_save") return { data: "w-1", error: null };
    if (fn === "portal_food_save") return { data: "f-1", error: null };
    if (fn === "portal_food_add") return { data: "f-2", error: null };
    return { data: null, error: null };
  });
  return {
    resource: BASE,
    authorizationServer: "https://ref.supabase.co/auth/v1",
    verify: vi.fn(async (token: string) =>
      token === "good"
        ? customer
        : token === "staff"
          ? { ...customer, staff: true }
          : token === "free"
            ? { ...customer, locked: true }
            : null,
    ),
    rpc,
    today: () => "2026-12-14",
    ...over,
  } satisfies McpDeps;
}

const post = (
  body: unknown,
  token: string | null = "good",
  headers: Record<string, string> = {},
) =>
  new Request(BASE, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const callTool = (name: string, args: Record<string, unknown>) =>
  post({
    jsonrpc: "2.0",
    id: 7,
    method: "tools/call",
    params: { name, arguments: args },
  });

describe("sign-in discovery", () => {
  it("answers a call without a token with 401 and where to sign in", async () => {
    const res = await createMcpHandler(makeDeps())(
      post({ jsonrpc: "2.0", id: 1, method: "initialize" }, null),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe(
      `Bearer resource_metadata="${BASE}/.well-known/oauth-protected-resource"`,
    );
  });

  it("marks a bad token as invalid_token", async () => {
    const res = await createMcpHandler(makeDeps())(
      post({ jsonrpc: "2.0", id: 1, method: "ping" }, "expired"),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toContain(
      'error="invalid_token"',
    );
  });

  it("publishes protected resource metadata without a token", async () => {
    const res = await createMcpHandler(makeDeps())(
      new Request(`${BASE}/.well-known/oauth-protected-resource`),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      resource: BASE,
      authorization_servers: ["https://ref.supabase.co/auth/v1"],
      bearer_methods_supported: ["header"],
    });
  });

  it("answers a CORS preflight", async () => {
    const res = await createMcpHandler(makeDeps())(
      new Request(BASE, { method: "OPTIONS" }),
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain(
      "authorization",
    );
  });

  it("refuses gym staff logins, and runs nothing for them", async () => {
    const deps = makeDeps();
    const res = await createMcpHandler(deps)(
      post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, "staff"),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).error_description).toBe(STAFF_REFUSAL);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it("refuses a customer without the tracker unlock, and runs nothing for them", async () => {
    const deps = makeDeps();
    const res = await createMcpHandler(deps)(
      post({ jsonrpc: "2.0", id: 1, method: "initialize" }, "free"),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).error_description).toBe(LOCKED_REFUSAL);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it("has no server-sent stream (GET is 405 once signed in)", async () => {
    const res = await createMcpHandler(makeDeps())(
      new Request(BASE, { headers: { Authorization: "Bearer good" } }),
    );
    expect(res.status).toBe(405);
  });
});

describe("JSON-RPC", () => {
  it("initializes with the client's protocol version when supported", async () => {
    const res = await createMcpHandler(makeDeps())(
      post({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26" },
      }),
    );
    const body = await res.json();
    expect(body.result.protocolVersion).toBe("2025-03-26");
    expect(body.result.capabilities).toEqual({ tools: { listChanged: false } });
    expect(body.result.serverInfo.name).toBe("mtdrb-go");
    expect(body.result.instructions).toContain("You are helping Sara.");
  });

  it("falls back to a version it supports", async () => {
    const res = await createMcpHandler(makeDeps())(
      post({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "1999-01-01" },
      }),
    );
    expect((await res.json()).result.protocolVersion).toBe("2025-06-18");
  });

  it("accepts notifications with 202 and no body", async () => {
    const res = await createMcpHandler(makeDeps())(
      post({ jsonrpc: "2.0", method: "notifications/initialized" }),
    );
    expect(res.status).toBe(202);
    expect(await res.text()).toBe("");
  });

  it("lists the tools, each with a schema and hints", async () => {
    const res = await createMcpHandler(makeDeps())(
      post({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    );
    const { result } = await res.json();
    expect(result.tools.map((t: { name: string }) => t.name)).toEqual([
      "log_workout",
      "log_food",
      "get_day",
      "get_progress",
      "get_exercise_history",
      "get_recent",
      "get_schedule",
      "delete_entry",
    ]);
    for (const t of result.tools) {
      expect(t.inputSchema.type).toBe("object");
      expect(typeof t.annotations.readOnlyHint).toBe("boolean");
    }
  });

  it("marks only reading tools read-only, and delete as destructive", () => {
    const hint = (n: string) => TOOLS.find((t) => t.name === n)!.annotations;
    expect(hint("get_day").readOnlyHint).toBe(true);
    expect(hint("log_food").readOnlyHint).toBe(false);
    expect(hint("delete_entry")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
  });

  it("reports unknown methods and tools, and bad JSON", async () => {
    const handler = createMcpHandler(makeDeps());
    expect(
      (
        await (
          await handler(
            post({ jsonrpc: "2.0", id: 3, method: "resources/list" }),
          )
        ).json()
      ).error.code,
    ).toBe(-32601);
    expect(
      (await (await handler(callTool("drop_tables", {}))).json()).error.code,
    ).toBe(-32602);
    const bad = await handler(post("{not json"));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe(-32700);
  });

  it("answers a batch in one array", async () => {
    const res = await createMcpHandler(makeDeps())(
      post([
        { jsonrpc: "2.0", id: 1, method: "ping" },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 2, method: "ping" },
      ]),
    );
    expect(await res.json()).toEqual([
      { jsonrpc: "2.0", id: 1, result: {} },
      { jsonrpc: "2.0", id: 2, result: {} },
    ]);
  });
});

describe("log_workout", () => {
  it("saves one session with every set, as the caller", async () => {
    const deps = makeDeps();
    const res = await createMcpHandler(deps)(
      callTool("log_workout", {
        title: "Pull day",
        exercises: [
          {
            name: "Lat pulldown",
            sets: [
              { reps: 10, weight_kg: 50 },
              { reps: 10, weight_kg: 50 },
              { reps: 8, weight_kg: 55 },
            ],
          },
          { name: "Pull-ups", sets: [{ reps: 8 }, { reps: 6 }] },
        ],
        duration_min: 55,
      }),
    );
    const { result } = await res.json();
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toBe(
      "Saved “Pull day” on 2026-12-14: 2 exercises, 5 sets. Entry id w-1.",
    );
    expect(deps.rpc).toHaveBeenCalledWith("good", "portal_workout_save", {
      p_id: null,
      p_day: "2026-12-14",
      p_title: "Pull day",
      p_sets: [
        { exercise: "Lat pulldown", reps: 10, weight_kg: 50 },
        { exercise: "Lat pulldown", reps: 10, weight_kg: 50 },
        { exercise: "Lat pulldown", reps: 8, weight_kg: 55 },
        { exercise: "Pull-ups", reps: 8, weight_kg: null },
        { exercise: "Pull-ups", reps: 6, weight_kg: null },
      ],
      p_notes: null,
      p_duration_min: 55,
      p_calories_burned: null,
    });
  });

  it("refuses bad sets without calling the database", async () => {
    expect(() =>
      workoutSets({ exercises: [{ name: "Squat", sets: [{ reps: 0 }] }] }),
    ).toThrow(/reps/);
    expect(() =>
      workoutSets({ exercises: [{ name: "Squat", sets: [{ reps: 2.5 }] }] }),
    ).toThrow(/whole number/);
    expect(() =>
      workoutSets({ exercises: [{ name: "Squat", sets: [] }] }),
    ).toThrow(/at least one set/);
    expect(() => workoutSets({ exercises: [] })).toThrow(
      /at least one exercise/,
    );
    const deps = makeDeps();
    const res = await createMcpHandler(deps)(
      callTool("log_workout", {
        date: "14/12/2026",
        exercises: [{ name: "Squat", sets: [{ reps: 5 }] }],
      }),
    );
    const { result } = await res.json();
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("date must be YYYY-MM-DD");
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it("passes the database's own refusal back as a tool error", async () => {
    const deps = makeDeps({
      rpc: vi.fn(async () => ({
        data: null,
        error: { message: "Pick a date that is not in the future" },
      })),
    });
    const res = await createMcpHandler(deps)(
      callTool("log_workout", {
        date: "2027-01-01",
        exercises: [{ name: "Squat", sets: [{ reps: 5 }] }],
      }),
    );
    const { result } = await res.json();
    expect(result).toMatchObject({
      isError: true,
      content: [
        {
          text: "MTDRB Go couldn't do that: Pick a date that is not in the future",
        },
      ],
    });
  });
});

describe("log_food", () => {
  it("sends ingredients for the database to total, never totals", async () => {
    const deps = makeDeps();
    const res = await createMcpHandler(deps)(
      callTool("log_food", {
        meal: "lunch",
        name: "Chicken machboos",
        items: [
          {
            name: "Basmati rice, cooked",
            grams: 200,
            kcal_per_100g: 130,
            protein_per_100g: 2.7,
            carbs_per_100g: 28,
            fat_per_100g: 0.3,
          },
          {
            name: "Chicken thigh",
            grams: 150,
            kcal_per_100g: 209,
            protein_per_100g: 26,
            fat_per_100g: 10.9,
          },
        ],
      }),
    );
    const { result } = await res.json();
    expect(result.content[0].text).toBe(
      "Added to lunch on 2026-12-14: about 574 kcal. Entry id f-1.",
    );
    const [, fn, args] = vi.mocked(deps.rpc).mock.calls[0]!;
    expect(fn).toBe("portal_food_save");
    expect(args).toEqual({
      p_id: null,
      p_day: "2026-12-14",
      p_meal: "lunch",
      p_name: "Chicken machboos",
      p_ingredients: [
        {
          name: "Basmati rice, cooked",
          amount: 200,
          unit: "g",
          kcal: 130,
          protein_g: 2.7,
          carbs_g: 28,
          fat_g: 0.3,
        },
        {
          name: "Chicken thigh",
          amount: 150,
          unit: "g",
          kcal: 209,
          protein_g: 26,
          carbs_g: null,
          fat_g: 10.9,
        },
      ],
    });
    expect(JSON.stringify(args)).not.toContain("calories");
  });

  it("names an unnamed dish from its ingredients", async () => {
    const deps = makeDeps();
    await createMcpHandler(deps)(
      callTool("log_food", {
        meal: "breakfast",
        items: [
          { name: "Oats", grams: 50, kcal_per_100g: 389 },
          { name: "Milk", grams: 200, unit: "ml", kcal_per_100g: 64 },
        ],
      }),
    );
    expect(vi.mocked(deps.rpc).mock.calls[0]![2]).toMatchObject({
      p_name: "Oats + Milk",
    });
    expect(
      (
        vi.mocked(deps.rpc).mock.calls[0]![2].p_ingredients as {
          unit: string;
        }[]
      )[1]!.unit,
    ).toBe("ml");
  });

  it("logs a calories-only item as a quick entry", async () => {
    const deps = makeDeps();
    const res = await createMcpHandler(deps)(
      callTool("log_food", {
        meal: "snack",
        date: "2026-12-13",
        items: [{ name: "Protein bar", calories: 210 }],
      }),
    );
    expect((await res.json()).result.content[0].text).toBe(
      "Added to snack on 2026-12-13: about 210 kcal. Entry id f-2.",
    );
    expect(deps.rpc).toHaveBeenCalledWith("good", "portal_food_add", {
      p_day: "2026-12-13",
      p_meal: "snack",
      p_name: "Protein bar",
      p_calories: 210,
    });
  });

  it("refuses an item with no figures, and an unknown meal", async () => {
    expect(() => foodItems({ items: [{ name: "Something" }] })).toThrow(
      /grams with kcal_per_100g, or total calories/,
    );
    const res = await createMcpHandler(makeDeps())(
      callTool("log_food", {
        meal: "brunch",
        items: [{ name: "Eggs", calories: 150 }],
      }),
    );
    expect((await res.json()).result.isError).toBe(true);
  });
});

describe("reading tools", () => {
  it("summarises a day with ids for undo", async () => {
    const rpc = vi.fn(async () => ({
      data: {
        day: "2026-12-14",
        calorie_target: 2200,
        protein_target_g: 140,
        food: [
          {
            id: "f-1",
            meal: "lunch",
            name: "Chicken machboos",
            calories: 574,
            protein_g: 44.4,
          },
        ],
        workouts: [
          {
            id: "w-1",
            title: "Pull day",
            source: "",
            sets: [
              { exercise: "Lat pulldown", reps: 10, weight_kg: 50 },
              { exercise: "Pull-ups", reps: 8, weight_kg: null },
            ],
          },
        ],
      },
      error: null,
    }));
    const res = await createMcpHandler(makeDeps({ rpc }))(
      callTool("get_day", {}),
    );
    const text = (await res.json()).result.content[0].text as string;
    expect(rpc).toHaveBeenCalledWith("good", "portal_fitness_day", {
      p_day: "2026-12-14",
    });
    expect(text).toContain(
      "2026-12-14: 574 kcal eaten of a 2200 kcal target, 44.4 g protein of 140 g.",
    );
    expect(text).toContain("- lunch: Chicken machboos, 574 kcal (id f-1)");
    expect(text).toContain(
      "- Pull day: Lat pulldown, Pull-ups (2 sets; id w-1)",
    );
  });

  it("states this season's level and what is left to the next", async () => {
    const rpc = vi.fn(async () => ({
      data: {
        streak: 4,
        weekly_goal: 3,
        week_workouts: 2,
        xp: 2100,
        season: { from: "2026-10-01", to: "2026-12-31", xp: 950 },
        recent_prs: [
          {
            exercise: "Bench press",
            weight_kg: 80,
            reps: 5,
            day: "2026-12-12",
          },
        ],
        badges: [{ badge: "first_workout" }],
      },
      error: null,
    }));
    const res = await createMcpHandler(makeDeps({ rpc }))(
      callTool("get_progress", {}),
    );
    const text = (await res.json()).result.content[0].text as string;
    expect(rpc).toHaveBeenCalledWith("good", "portal_progress", {
      p_today: "2026-12-14",
    });
    expect(text).toContain("Streak: 4 days.");
    expect(text).toContain("This week: 2 of 3 workouts.");
    expect(text).toContain("Gold, 950 XP (650 XP to Platinum)");
    expect(text).toContain("Bench press 80 kg x 5 (2026-12-12)");
  });

  it("gives schedule and memberships without anyone else's data", async () => {
    const rpc = vi.fn(async () => ({
      data: {
        memberships: [
          {
            tenant_name: "Iron House",
            plan_name: "Monthly",
            days_left: 12,
            amount_due: 0,
            currency: "SAR",
            member_id: "m-1",
          },
        ],
        upcoming: [
          {
            booking_id: "b-1",
            name: "HIIT",
            start_time: "2026-12-15T18:00:00+03:00",
            tenant_name: "Iron House",
            trainer_name: "Omar",
          },
        ],
        invoices: [{ id: "i-1" }],
      },
      error: null,
    }));
    const res = await createMcpHandler(makeDeps({ rpc }))(
      callTool("get_schedule", {}),
    );
    const { result } = await res.json();
    expect(result.content[0].text).toContain(
      "- 2026-12-15T18:00:00+03:00: HIIT at Iron House with Omar",
    );
    expect(result.content[0].text).toContain(
      "- Iron House: Monthly, 12 days left",
    );
    expect(JSON.stringify(result.structuredContent)).not.toMatch(
      /member_id|booking_id|invoices/,
    );
  });

  it("deletes by id through the caller's own delete function", async () => {
    const deps = makeDeps();
    const id = "6f1c2b9e-0d7a-4f3e-9a51-1b2c3d4e5f60";
    await createMcpHandler(deps)(
      callTool("delete_entry", { kind: "workout", id }),
    );
    expect(deps.rpc).toHaveBeenCalledWith("good", "portal_workout_delete", {
      p_id: id,
    });
    const res = await createMcpHandler(deps)(
      callTool("delete_entry", { kind: "food", id: "1; drop" }),
    );
    expect((await res.json()).result.isError).toBe(true);
  });
});

describe("gulfToday", () => {
  it("uses UTC+3", () => {
    expect(gulfToday(new Date("2026-12-14T20:59:00Z"))).toBe("2026-12-14");
    expect(gulfToday(new Date("2026-12-14T21:00:00Z"))).toBe("2026-12-15");
  });
});
