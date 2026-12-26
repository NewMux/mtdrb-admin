import { describe, expect, it, vi } from "vitest";
import {
  ESTIMATE_NOTE,
  LOCKED_REFUSAL,
  MAX_BATCH,
  PAUSED_REFUSAL,
  RATE_LIMITS,
  STAFF_REFUSAL,
  TOOLS,
  createMcpHandler,
  createRateLimiter,
  foodItems,
  gulfToday,
  localTime,
  workoutSets,
  type McpDeps,
  type McpUser,
} from "./handler";

const BASE = "https://ref.supabase.co/functions/v1/mtdrb-mcp";
const customer: McpUser = { userId: "user-1", firstName: "Sara" };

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
      ["good", "staff", "free"].includes(token) ? customer : null,
    ),
    rateLimit: vi.fn<McpDeps["rateLimit"]>(async () => ({
      allowed: true,
      retryAfter: 0,
    })),
    account: vi.fn<McpDeps["account"]>(async (token: string) => ({
      kind: token === "staff" ? "staff" : "customer",
      locked: token === "free",
      reconnect: false,
      paused: false,
    })),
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

/** Answers each database function from `answers`; anything else is null. */
const answering = (answers: Record<string, unknown>) =>
  vi.fn<McpDeps["rpc"]>(async (_token, fn) => ({
    data: answers[fn] ?? null,
    error: null,
  }));

async function resultOf(
  deps: McpDeps,
  name: string,
  args: Record<string, unknown>,
) {
  const res = await createMcpHandler(deps)(callTool(name, args));
  const { result } = await res.json();
  return {
    isError: result.isError as boolean | undefined,
    text: result.content[0].text as string,
    data: result.structuredContent,
  };
}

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

  it("refuses a customer without personal tracking, and runs nothing for them", async () => {
    const deps = makeDeps();
    const res = await createMcpHandler(deps)(
      post({ jsonrpc: "2.0", id: 1, method: "initialize" }, "free"),
    );
    expect(res.status).toBe(403);
    expect((await res.json()).error_description).toBe(LOCKED_REFUSAL);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it("does nothing while the owner has paused AI apps, and keeps the connection", async () => {
    const deps = makeDeps({
      account: vi.fn<McpDeps["account"]>(async () => ({ kind: "customer", locked: false, reconnect: false, paused: true })),
    });
    const res = await createMcpHandler(deps)(callTool("log_food", { name: "Eggs" }));
    // 503, not 401 or 403: the AI app must not think its sign-in has ended.
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("3600");
    expect(await res.json()).toMatchObject({ id: 7, error: { message: PAUSED_REFUSAL } });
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
      "log_sport",
      "log_food",
      "log_weight",
      "log_water",
      "get_goal",
      "preview_goal",
      "set_goal",
      "get_weight_trend",
      "get_week_summary",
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
    expect(hint("get_goal").readOnlyHint).toBe(true);
    expect(hint("preview_goal").readOnlyHint).toBe(true);
    expect(hint("get_week_summary").readOnlyHint).toBe(true);
    expect(hint("log_food").readOnlyHint).toBe(false);
    // portal_progress records badges and weekly goals as it reads.
    expect(hint("get_progress")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
    expect(hint("set_goal")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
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
    expect(workoutSets({ exercises: [{ name: "Bike", sets: [{ seconds: 1200 }] }] })).toEqual([{ exercise: "Bike", reps: 1, weight_kg: null, seconds: 1200 }]);
    expect(() => workoutSets({ exercises: [{ name: "Bike", sets: [{ seconds: 0 }] }] })).toThrow(/seconds/);
    expect(() => workoutSets({ exercises: [{ name: "Bike", sets: [{ distance_m: 1.5 }] }] })).toThrow(/distance_m/);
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
    expect(result.content[0].text).toContain(
      "date must be a real date, YYYY-MM-DD",
    );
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

describe("log_sport", () => {
  const say = async (args: Record<string, unknown>, deps = makeDeps()) => ({
    deps,
    result: (await (await createMcpHandler(deps)(callTool("log_sport", args))).json()).result,
  });

  it("saves the time, the score and how hard it was", async () => {
    const { deps, result } = await say({ sport: "padel", minutes: 90, score: " 6-4 6-3 ", effort: 7 });
    expect(result.content[0].text).toMatch(/^Saved Padel on 2026-12-14: 90 min, 6-4 6-3\. Entry id /);
    expect(deps.rpc).toHaveBeenCalledWith("good", "portal_sport_save", {
      p_id: null, p_day: "2026-12-14", p_sport: "padel", p_minutes: 90, p_name: null, p_distance_m: null,
      p_effort: 7, p_score: "6-4 6-3", p_notes: null, p_calories_burned: null,
    });
  });

  it("takes a distance where there is one, and any other sport by its name", async () => {
    expect((await say({ sport: "swim", minutes: 40, distance_m: 1500 })).result.content[0].text).toContain("40 min 1.5 km");
    const { deps } = await say({ sport: "other", name: "Fencing", minutes: 30, score: "15-12" });
    expect(deps.rpc).toHaveBeenCalledWith("good", "portal_sport_save", expect.objectContaining({ p_sport: "other", p_name: "Fencing" }));
  });

  it("refuses what makes no sense without calling the database", async () => {
    for (const [args, words] of [
      [{ sport: "chess", minutes: 30 }, "pick a sport"],
      [{ sport: "other", minutes: 30 }, "name of the sport"],
      [{ sport: "football" }, "minutes"],
      [{ sport: "football", minutes: 60, distance_m: 9000 }, "no distance"],
      [{ sport: "swim", minutes: 60, score: "3-0" }, "no score"],
      [{ sport: "tennis", minutes: 60, effort: 12 }, "effort"],
    ] as const) {
      const { deps, result } = await say(args);
      expect(result.isError, words).toBe(true);
      expect(result.content[0].text).toContain(words);
      expect(deps.rpc).not.toHaveBeenCalled();
    }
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
      "Added to lunch on 2026-12-14: about 574 kcal (an estimate from the figures given). Entry id f-1.",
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

  it("says what is already in when a later item fails, so a retry doesn't double it", async () => {
    const rpc = vi.fn<McpDeps["rpc"]>(async (_token, fn, args) =>
      fn === "portal_food_save"
        ? { data: "f-1", error: null }
        : args.p_name === "Juice"
          ? { data: "f-2", error: null }
          : { data: null, error: { message: "Too many entries" } },
    );
    const r = await resultOf(makeDeps({ rpc }), "log_food", {
      meal: "lunch",
      items: [
        { name: "Rice", grams: 100, kcal_per_100g: 130 },
        { name: "Juice", calories: 90 },
        { name: "Cake", calories: 300 },
      ],
    });
    expect(r.isError).toBe(true);
    expect(r.text).toContain(
      "the dish with ingredients, Juice (entry ids f-1, f-2). Not saved: Cake, because: Too many entries.",
    );
    expect(r.data).toMatchObject({ ids: ["f-1", "f-2"], partial: true });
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
        carbs_target_g: 220,
        water_target_ml: 2800,
        water_ml: 750,
        weight: { weight_kg: 80.1, body_fat_pct: null, trend_kg: 80.4 },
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
    expect(text).toContain(
      "Carbs 0 g of 220 g, fat 0 g, water 750 ml of 2800 ml.",
    );
    expect(text).toContain("Weigh-in: 80.1 kg (trend 80.4).");
    expect(text).toContain(ESTIMATE_NOTE);
    expect(text).toContain("- lunch: Chicken machboos, 574 kcal (id f-1)");
    expect(text).toContain(
      "- Pull day: Lat pulldown, Pull-ups (2 sets; id w-1)",
    );
  });

  it.each([
    ["get_day", "portal_fitness_day"],
    ["get_week_summary", "portal_week_summary"],
    ["get_weight_trend", "portal_weight_trend"],
    ["get_goal", "portal_fitness_profile"],
    ["get_progress", "portal_progress"],
  ])(
    "%s says when what came from Apple Health was left out, and not otherwise",
    async (tool, fn) => {
      const note = /recorded through Apple Health .* doesn't share it with AI apps/;
      const left = await resultOf(
        makeDeps({ rpc: answering({ [fn]: { health_left_out: true } }) }),
        tool,
        {},
      );
      expect(left.text).toMatch(note);
      expect(left.data).toMatchObject({ health_left_out: true });
      const whole = await resultOf(
        makeDeps({ rpc: answering({ [fn]: { health_left_out: false } }) }),
        tool,
        {},
      );
      expect(whole.text).not.toMatch(/Apple Health/);
      expect(whole.data).toMatchObject({ health_left_out: false });
    },
  );

  it("passes on a weigh-in's figures only", async () => {
    const weight = {
      weight_kg: 80.1,
      body_fat_pct: null,
      trend_kg: 80.4,
      source: "manual",
    };
    const seen = await resultOf(
      makeDeps({
        rpc: answering({
          portal_fitness_day: { weight, health: null },
        }),
      }),
      "get_day",
      {},
    );
    expect(seen.data.weight).toEqual({
      weight_kg: 80.1,
      body_fat_pct: null,
      trend_kg: 80.4,
    });
    expect(seen.data).not.toHaveProperty("health");
    const trend = await resultOf(
      makeDeps({
        rpc: answering({
          portal_weight_trend: { entries: [{ day: "2026-12-14", ...weight }] },
        }),
      }),
      "get_weight_trend",
      {},
    );
    expect(trend.data.entries).toEqual([
      {
        day: "2026-12-14",
        weight_kg: 80.1,
        body_fat_pct: null,
        trend_kg: 80.4,
      },
    ]);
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
        goal: { goal_type: "get_stronger", current_kg: 80 },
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
    expect(text).toContain("Goal: get stronger; now 80 kg.");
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
            start_time: "2026-12-15T15:00:00+00:00",
            end_time: "2026-12-15T16:00:00+00:00",
            time_zone: "Asia/Dubai",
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
      "- 2026-12-15 19:00: HIIT at Iron House with Omar",
    );
    expect(result.structuredContent.upcoming[0]).toMatchObject({
      start: "2026-12-15 19:00",
      end: "2026-12-15 20:00",
    });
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

const profile = (goal: Record<string, unknown> | null, more = {}) => ({
  onboarded: true,
  profile: {
    sex: "female",
    birth_date: "1994-03-02",
    age: 32,
    pregnant_or_nursing: false,
  },
  latest_weight_kg: 80,
  missing: [],
  goal,
  targets: { tdee: 2100, maintenance_only: false },
  progress: null,
  ...more,
});
const savedGoal = {
  goal_type: "lose_weight",
  target_weight_kg: 72,
  weekly_rate_kg: 0.4,
  targets_mode: "auto",
  calorie_target: 1660,
  protein_target_g: 160,
  carbs_target_g: 111,
  fat_target_g: 64,
  water_target_ml: 2800,
  steps_target: 9000,
  weekly_workouts: 4,
};
const progress = {
  goal_type: "lose_weight",
  start_weight_kg: 84,
  current_kg: 80,
  current_source: "trend",
  target_weight_kg: 72,
  status: "ahead",
  projected_date: "2027-03-20",
};
const plan = {
  complete: true,
  allowed: true,
  missing: [],
  tdee: 2100,
  adjustment: -550,
  weekly_rate_kg: 0.5,
  calories: 1550,
  protein_g: 160,
  carbs_g: 84,
  fat_g: 64,
  water_ml: 2800,
  maintenance_only: false,
  projected_date: "2027-04-05",
};

describe("goals", () => {
  it("reads the goal and targets as estimates, without the profile behind them", async () => {
    const rpc = answering({
      portal_fitness_profile: profile(savedGoal, { progress }),
    });
    const r = await resultOf(makeDeps({ rpc }), "get_goal", {});
    expect(r.text).toContain(
      "Goal: lose weight; started at 84 kg, now 80 kg (trend), target 72 kg; moving faster than the planned pace.",
    );
    expect(r.text).toContain("around 2027-03-20 (an estimate)");
    expect(r.text).toContain(
      "Daily targets (estimates worked out by MTDRB Go): 1660 kcal, 160 g protein, 111 g carbs, 64 g fat, 2800 ml water.",
    );
    expect(r.text).toContain(ESTIMATE_NOTE);
    expect(JSON.stringify(r)).not.toMatch(/birth_date|1994|"sex"|nursing"/);
  });

  it("says when there is no goal, and what the profile still needs", async () => {
    const rpc = answering({
      portal_fitness_profile: profile(null, {
        targets: null,
        missing: ["birth_date", "height_cm"],
      }),
    });
    const r = await resultOf(makeDeps({ rpc }), "get_goal", {});
    expect(r.text).toContain("No goal picked yet.");
    expect(r.text).toContain("still needs birth date, height before");
  });

  it("previews without saving, and says how to save", async () => {
    const rpc = answering({
      portal_fitness_profile: profile(null),
      portal_goal_preview: plan,
    });
    const r = await resultOf(makeDeps({ rpc }), "preview_goal", {
      goal_type: "lose_weight",
      target_weight_kg: 72,
    });
    expect(rpc.mock.calls.map((c) => c[1])).toEqual([
      "portal_fitness_profile",
      "portal_goal_preview",
    ]);
    expect(rpc).toHaveBeenCalledWith("good", "portal_goal_preview", {
      p_goal_type: "lose_weight",
      p_target_weight_kg: 72,
      p_weekly_rate_kg: null,
    });
    expect(r.text).toContain("Estimated daily targets: 1550 kcal");
    expect(r.text).toContain("(the target is -550 kcal from that)");
    expect(r.text).toContain(ESTIMATE_NOTE);
    expect(r.text).toContain(
      "Nothing is saved yet. If they agree, call set_goal with goal_type lose_weight, target_weight_kg 72, agreed_calories 1550.",
    );
    expect(r.data).toMatchObject({
      saved: false,
      estimate: true,
      calories: 1550,
    });
  });

  it("never says why someone is kept at maintenance", async () => {
    const rpc = answering({
      portal_fitness_profile: profile(null),
      portal_goal_preview: {
        ...plan,
        maintenance_only: true,
        maintenance_reason: "pregnant_or_nursing",
        adjustment: 0,
        weekly_rate_kg: 0,
        calories: 2100,
        projected_date: null,
      },
    });
    const r = await resultOf(makeDeps({ rpc }), "preview_goal", {
      goal_type: "lose_weight",
    });
    expect(r.text).toContain("keeps their calories at maintenance");
    expect(JSON.stringify(r)).not.toContain("pregnant_or_nursing");
  });

  it("explains a goal the calculator refuses, and an incomplete profile", async () => {
    const refused = makeDeps({
      rpc: answering({
        portal_fitness_profile: profile(null),
        portal_goal_preview: { ...plan, allowed: false, reason: "underweight" },
      }),
    });
    expect(
      (await resultOf(refused, "preview_goal", { goal_type: "lose_weight" }))
        .text,
    ).toContain("with a BMI under 18.5");
    const set = await resultOf(refused, "set_goal", {
      goal_type: "lose_weight",
      target_weight_kg: null,
      agreed_calories: 1550,
    });
    expect(set).toMatchObject({ isError: true });
    expect(refused.rpc).not.toHaveBeenCalledWith(
      "good",
      "portal_goal_set",
      expect.anything(),
    );
    const incomplete = makeDeps({
      rpc: answering({
        portal_fitness_profile: profile(null),
        portal_goal_preview: { complete: false, missing: ["sex"] },
      }),
    });
    expect(
      (await resultOf(incomplete, "preview_goal", { goal_type: "maintain" }))
        .text,
    ).toContain("still needs sex before");
  });

  it("saves nothing until the previewed calories are agreed to", async () => {
    for (const agreed of [undefined, 1400]) {
      const rpc = answering({
        portal_fitness_profile: profile(savedGoal),
        portal_goal_preview: plan,
      });
      const r = await resultOf(makeDeps({ rpc }), "set_goal", {
        goal_type: "lose_weight",
        target_weight_kg: 72,
        agreed_calories: agreed,
      });
      expect(r.isError).toBe(true);
      expect(r.text).toContain("Not saved");
      expect(r.text).toContain("1550 kcal");
      expect(rpc.mock.calls.map((c) => c[1])).not.toContain("portal_goal_set");
    }
  });

  it("saves an agreed goal, keeping its target, steps and the person's own water", async () => {
    const rpc = answering({
      portal_fitness_profile: profile({ ...savedGoal, water_target_ml: 3500 }),
      portal_goal_preview: plan,
    });
    const r = await resultOf(makeDeps({ rpc }), "set_goal", {
      goal_type: "lose_weight",
      target_weight_kg: 72,
      weekly_rate_kg: 0.5,
      agreed_calories: 1550,
    });
    expect(r.isError).toBeUndefined();
    expect(rpc).toHaveBeenLastCalledWith("good", "portal_goal_set", {
      p_goal_type: "lose_weight",
      p_target_weight_kg: 72,
      p_weekly_rate_kg: 0.5,
      p_mode: "auto",
      p_water_target_ml: 3500,
      p_steps_target: 9000,
    });
    expect(r.text).toMatch(/^Saved\./);
    expect(r.data).toMatchObject({ saved: true, water_ml: 3500 });
  });

  it("never fills in a target weight the caller didn't name", async () => {
    const rpc = answering({
      portal_fitness_profile: profile(savedGoal),
      portal_goal_preview: plan,
    });
    const deps = makeDeps({ rpc });
    const args = { goal_type: "lose_weight", agreed_calories: 1550 };
    const r = await resultOf(deps, "set_goal", args);
    expect(r.isError).toBe(true);
    expect(r.text).toContain("give target_weight_kg as preview_goal showed it");
    expect(rpc).not.toHaveBeenCalled();
    // null means no target weight, not "the one the goal had".
    await resultOf(deps, "set_goal", { ...args, target_weight_kg: null });
    expect(rpc).toHaveBeenLastCalledWith(
      "good",
      "portal_goal_set",
      expect.objectContaining({ p_target_weight_kg: null }),
    );
  });

  it("lets a worked-out water target follow the weight, and drops the target weight for other goals", async () => {
    const rpc = answering({
      // One 50 ml step behind today's weight: still the calculator's own.
      portal_fitness_profile: profile({ ...savedGoal, water_target_ml: 2850 }),
      portal_goal_preview: { ...plan, calories: 2100 },
    });
    await resultOf(makeDeps({ rpc }), "set_goal", {
      goal_type: "maintain",
      target_weight_kg: 72,
      agreed_calories: 2100,
    });
    expect(rpc.mock.lastCall![2]).toMatchObject({
      p_goal_type: "maintain",
      p_target_weight_kg: null,
      p_weekly_rate_kg: null,
      p_water_target_ml: null,
    });
  });

  it("refuses an unknown goal without calling the database", async () => {
    const deps = makeDeps();
    const r = await resultOf(deps, "preview_goal", { goal_type: "bulk" });
    expect(r.isError).toBe(true);
    expect(deps.rpc).not.toHaveBeenCalled();
  });
});

describe("weight and water", () => {
  it("logs a weigh-in with the trend and the goal", async () => {
    const rpc = answering({
      portal_weight_trend: { entries: [], trend_kg: 80.4 },
      portal_weight_log: { trend_kg: 80.3, goal: progress },
    });
    const r = await resultOf(makeDeps({ rpc }), "log_weight", {
      weight_kg: 79.8,
    });
    expect(rpc).toHaveBeenLastCalledWith("good", "portal_weight_log", {
      p_day: "2026-12-14",
      p_weight_kg: 79.8,
      p_body_fat_pct: null,
    });
    expect(r.text).toContain("Logged 79.8 kg on 2026-12-14.");
    expect(r.text).toContain("Trend: 80.3 kg");
    expect(r.text).toContain("Goal: lose weight");
    expect(r.text).not.toMatch(/great|well done|congrat/i);
  });

  it("corrects a day without losing its body fat, and says what it replaced", async () => {
    const rpc = answering({
      portal_weight_trend: {
        entries: [{ day: "2026-12-10", weight_kg: 81, body_fat_pct: 24.5 }],
        trend_kg: 80.4,
      },
      portal_weight_log: { trend_kg: 80.3, goal: null },
    });
    const r = await resultOf(makeDeps({ rpc }), "log_weight", {
      weight_kg: 80.1,
      date: "2026-12-10",
    });
    expect(rpc.mock.lastCall![2]).toMatchObject({ p_body_fat_pct: 24.5 });
    expect(r.text).toContain("replacing 81 kg");
  });

  it("questions a weight that looks like pounds, and refuses an impossible one", async () => {
    const rpc = answering({
      portal_weight_trend: {
        entries: [{ day: "2026-12-12", weight_kg: 80 }],
        trend_kg: 80,
      },
      portal_weight_log: { trend_kg: 89.6, goal: null },
    });
    expect(
      (await resultOf(makeDeps({ rpc }), "log_weight", { weight_kg: 176 }))
        .text,
    ).toContain("check the number and that it is in kg");
    const deps = makeDeps();
    expect(
      (await resultOf(deps, "log_weight", { weight_kg: 400 })).isError,
    ).toBe(true);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it("doesn't question the right weight when it corrects a mistyped one", async () => {
    const rpc = answering({
      portal_weight_trend: {
        entries: [
          { day: "2026-12-12", weight_kg: 88.5 },
          { day: "2026-12-14", weight_kg: 194 },
        ],
        trend_kg: 116.7,
      },
      portal_weight_log: { trend_kg: 88.8, goal: null },
    });
    const r = await resultOf(makeDeps({ rpc }), "log_weight", {
      weight_kg: 87.9,
    });
    expect(r.text).toContain("replacing 194 kg");
    expect(r.text).not.toContain("check the number");
  });

  it("rounds as the database does, and refuses a date that doesn't exist", async () => {
    const rpc = answering({
      portal_weight_trend: { entries: [] },
      portal_weight_log: { trend_kg: 82.42, goal: null },
    });
    const deps = makeDeps({ rpc });
    const r = await resultOf(deps, "log_weight", { weight_kg: 82.41912 });
    expect(r.text).toContain("Logged 82.42 kg on");
    expect(rpc.mock.lastCall![2]).toMatchObject({ p_weight_kg: 82.42 });
    rpc.mockClear();
    for (const date of ["2026-13-45", "2026-02-30"])
      expect(
        (await resultOf(deps, "log_weight", { weight_kg: 80, date })).text,
      ).toContain("date must be a real date");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("passes on the tracking gate's refusal", async () => {
    const rpc = vi.fn<McpDeps["rpc"]>(async (_t, fn) =>
      fn === "portal_weight_log"
        ? { data: null, error: { message: "Subscribe to add to your log" } }
        : { data: {}, error: null },
    );
    expect(
      await resultOf(makeDeps({ rpc }), "log_weight", { weight_kg: 80 }),
    ).toMatchObject({
      isError: true,
      text: "MTDRB Go couldn't do that: Subscribe to add to your log",
    });
  });

  it("reads the trend over the days asked for", async () => {
    const rpc = answering({
      portal_weight_trend: {
        latest: { day: "2026-12-14", weight_kg: 79.8 },
        trend_kg: 80.3,
        rate_14d_kg: -0.6,
        rate_28d_kg: -0.45,
        entries: [
          {
            day: "2026-12-14",
            weight_kg: 79.8,
            body_fat_pct: null,
            trend_kg: 80.3,
          },
        ],
        trend: [{ day: "2026-12-14", trend_kg: 80.3 }],
        goal: progress,
      },
    });
    const r = await resultOf(makeDeps({ rpc }), "get_weight_trend", {
      days: 30,
    });
    expect(rpc).toHaveBeenCalledWith("good", "portal_weight_trend", {
      p_from: "2026-11-15",
      p_to: "2026-12-14",
    });
    expect(r.text).toContain(
      "Trend: 80.3 kg, -0.45 kg a week over the 28 days",
    );
    expect(r.text).toContain("- 2026-12-14: 79.8 kg (trend 80.3)");
    expect(
      (await resultOf(makeDeps(), "get_weight_trend", { days: 1000 })).isError,
    ).toBe(true);
    expect((await resultOf(makeDeps(), "get_weight_trend", {})).text).toBe(
      "No weigh-ins logged yet.",
    );
  });

  it("adds water and takes it back", async () => {
    const rpc = answering({
      portal_water_add: { ml: 1250, target_ml: 2800 },
    });
    const deps = makeDeps({ rpc });
    expect((await resultOf(deps, "log_water", { amount_ml: 500 })).text).toBe(
      "Added 500 ml. Water on 2026-12-14: 1250 ml of a 2800 ml target.",
    );
    expect(rpc).toHaveBeenCalledWith("good", "portal_water_add", {
      p_day: "2026-12-14",
      p_delta_ml: 500,
    });
    expect(
      (await resultOf(deps, "log_water", { amount_ml: -250 })).text,
    ).toContain("Took back 250 ml.");
    for (const amount_ml of [0, 0.5, 6000, "500"])
      expect((await resultOf(deps, "log_water", { amount_ml })).isError).toBe(
        true,
      );
  });

  it("deletes a weigh-in only by its date", async () => {
    const deps = makeDeps();
    expect(
      (await resultOf(deps, "delete_entry", { kind: "weight" })).isError,
    ).toBe(true);
    expect(deps.rpc).not.toHaveBeenCalled();
    await resultOf(deps, "delete_entry", {
      kind: "weight",
      date: "2026-12-10",
    });
    expect(deps.rpc).toHaveBeenCalledWith("good", "portal_weight_delete", {
      p_day: "2026-12-10",
    });
  });
});

describe("get_week_summary", () => {
  const week = {
    week_start: "2026-12-07",
    week_end: "2026-12-13",
    complete: true,
    targets: {
      calorie_target: 1660,
      protein_target_g: 160,
      water_target_ml: 2800,
    },
    food: { days_logged: 5, avg_calories: 1720, avg_protein_g: 141.2 },
    workouts: { logged: 3, active_days: 4, weekly_goal: 4 },
    weight: { weigh_ins: 4, trend_end_kg: 80.3, change_kg: -0.45 },
    water: { days_logged: 6, avg_ml: 2100, days_at_target: 1 },
    prs: [{ exercise: "Squat", weight_kg: 90, reps: 5, day: "2026-12-09" }],
    goal: progress,
    checkin: {
      available: true,
      decided: false,
      estimated_tdee: 2210,
      suggested_calories: 1770,
      current_calories: 1660,
      suggest_change: true,
    },
  };

  it("reads last week in words, with the suggestion as an estimate", async () => {
    const rpc = answering({ portal_week_summary: week });
    const r = await resultOf(makeDeps({ rpc }), "get_week_summary", {
      weeks_ago: 1,
    });
    expect(rpc).toHaveBeenCalledWith("good", "portal_week_summary", {
      p_week_start: "2026-12-07",
    });
    expect(r.text).toContain(
      "Food, average over the 5 days logged: 1720 kcal (target 1660), 141.2 g protein (target 160).",
    );
    expect(r.text).toContain(
      "Workouts: 3 logged, active on 4 days of a goal of 4.",
    );
    expect(r.text).toContain("Weight trend: 80.3 kg (-0.45 kg), 4 weigh-ins.");
    expect(r.text).toContain("Records: Squat 90 kg x 5.");
    expect(r.text).toContain(
      "suggests a target of 1770 kcal a day instead of 1660 (an estimate); they accept or decline it in MTDRB Go.",
    );
    expect(r.text).toContain(ESTIMATE_NOTE);
  });

  it("projects nothing from a past week, offers no expired check-in and keeps measurements back", async () => {
    const rpc = answering({
      portal_week_summary: {
        ...week,
        workouts: { ...week.workouts, training_days: 5 },
        measurements: { waist_cm: -2 },
      },
    });
    const deps = makeDeps({ rpc });
    const last = await resultOf(deps, "get_week_summary", { weeks_ago: 1 });
    expect(last.text).toContain("are as they stand today.");
    expect(last.text).toContain("Goal: lose weight");
    expect(last.text).toContain("suggests a target");
    expect(JSON.stringify(last)).not.toMatch(
      /2027-03-20|waist_cm|training_days/,
    );
    const old = await resultOf(deps, "get_week_summary", { weeks_ago: 3 });
    expect(old.text).not.toMatch(/check-in/i);
    expect(old.data.checkin).toBeNull();
  });

  it("invents nothing for an empty week still running", async () => {
    const rpc = answering({
      portal_week_summary: {
        week_start: "2026-12-14",
        week_end: "2026-12-20",
        complete: false,
        targets: {},
        food: { days_logged: 0, avg_calories: null },
        workouts: { logged: 0, active_days: 0, weekly_goal: null },
        weight: { weigh_ins: 0, trend_end_kg: null },
        water: { days_logged: 0 },
        prs: [],
        goal: null,
        checkin: null,
      },
    });
    const r = await resultOf(makeDeps({ rpc }), "get_week_summary", {});
    expect(r.text).toBe(
      "Week 2026-12-14 to 2026-12-20 (not finished yet).\nNo food logged.\nWorkouts: 0 logged, active on 0 days.\nNo weigh-ins.",
    );
  });

  it("says what a check-in still needs, or how it was answered", async () => {
    const text = async (checkin: unknown) =>
      (
        await resultOf(
          makeDeps({
            rpc: answering({ portal_week_summary: { ...week, checkin } }),
          }),
          "get_week_summary",
          { weeks_ago: 1 },
        )
      ).text;
    expect(
      await text({ available: false, reason: "not_enough_weigh_ins" }),
    ).toContain("No check-in suggestion: it needs more regular weigh-ins.");
    expect(
      await text({ available: true, decided: true, accepted: false }),
    ).toContain("Check-in answered: kept the targets as they were.");
  });
});

describe("rate limit", () => {
  it("answers 429 with Retry-After and runs nothing", async () => {
    const deps = makeDeps({
      rateLimit: vi.fn(async () => ({ allowed: false, retryAfter: 42 })),
    });
    const res = await createMcpHandler(deps)(
      callTool("log_water", { amount_ml: 250 }),
    );
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect(await res.json()).toMatchObject({
      jsonrpc: "2.0",
      id: 7,
      error: { code: -32000, message: expect.stringContaining("42 seconds") },
    });
    // Stopped before the three account checks, not only before the tool.
    expect(deps.account).not.toHaveBeenCalled();
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it("counts a batch once per tool call, and refuses an oversized one", async () => {
    const deps = makeDeps();
    const handler = createMcpHandler(deps);
    const tool = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "get_recent" },
    };
    await handler(post({ jsonrpc: "2.0", id: 1, method: "ping" }));
    expect(deps.rateLimit).toHaveBeenLastCalledWith("user-1", 1);
    await handler(
      post([tool, tool, tool, { jsonrpc: "2.0", id: 2, method: "ping" }]),
    );
    expect(deps.rateLimit).toHaveBeenLastCalledWith("user-1", 3);
    const big = await handler(post(Array(MAX_BATCH + 1).fill(tool)));
    expect(big.status).toBe(400);
  });

  it("answers 503, not a new sign-in, when the account can't be checked", async () => {
    const deps = makeDeps({
      account: vi.fn(async () => {
        throw new Error("down");
      }),
    });
    const res = await createMcpHandler(deps)(callTool("get_day", {}));
    expect(res.status).toBe(503);
    expect(res.headers.get("WWW-Authenticate")).toBeNull();
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  /** check_rate_limit()'s own rule, in memory. */
  function counter() {
    let now = Date.parse("2026-12-14T09:00:00Z");
    const rows = new Map<string, { start: number; count: number }>();
    const limiter = createRateLimiter({
      now: () => now,
      onError: () => undefined,
      check: async (key, max, seconds) => {
        const row = rows.get(key);
        if (!row || row.start < now - seconds * 1000)
          rows.set(key, { start: now, count: 1 });
        else row.count++;
        return rows.get(key)!.count <= max;
      },
      windowStart: async (key) =>
        rows.has(key) ? new Date(rows.get(key)!.start).toISOString() : null,
    });
    return { limiter, wait: (seconds: number) => (now += seconds * 1000) };
  }

  it("limits each person on their own, and says when the window ends", async () => {
    const { limiter, wait } = counter();
    const perMinute = RATE_LIMITS[0].max;
    for (let i = 0; i < perMinute; i++)
      expect((await limiter("a", 1)).allowed).toBe(true);
    wait(15);
    expect(await limiter("a", 1)).toEqual({ allowed: false, retryAfter: 45 });
    expect((await limiter("b", 1)).allowed).toBe(true);
    wait(46);
    expect((await limiter("a", 1)).allowed).toBe(true);
    expect((await limiter("b", perMinute + 1)).allowed).toBe(false);
  });

  it("falls back to the whole window, and never locks anyone out over a fault", async () => {
    const onError = vi.fn();
    const base = { onError, windowStart: async () => null };
    expect(
      await createRateLimiter({ ...base, check: async () => false })("a", 1),
    ).toEqual({ allowed: false, retryAfter: 60 });
    const broken = createRateLimiter({
      ...base,
      check: async () => {
        throw new Error("no database");
      },
    });
    expect((await broken("a", 1)).allowed).toBe(true);
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe("gulfToday", () => {
  it("uses UTC+3", () => {
    expect(gulfToday(new Date("2026-12-14T20:59:00Z"))).toBe("2026-12-14");
    expect(gulfToday(new Date("2026-12-14T21:00:00Z"))).toBe("2026-12-15");
  });
});

describe("localTime", () => {
  it("reads the clock where the class is, and gives the moment as it is without a zone", () => {
    expect(localTime("2026-12-15T21:30:00+00:00", "Asia/Riyadh")).toBe("2026-12-16 00:30");
    expect(localTime("2026-12-15T21:30:00+00:00", undefined)).toBe("2026-12-15T21:30:00+00:00");
    expect(localTime("2026-12-15T21:30:00+00:00", "Not/AZone")).toBe("2026-12-15T21:30:00+00:00");
    expect(localTime(null, "Asia/Riyadh")).toBe("");
  });
});
