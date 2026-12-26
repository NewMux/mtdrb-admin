import { describe, expect, it, vi } from "vitest";
import { COACH_INSTRUCTIONS, COACH_TOOLS, programmeBlocks, setsText } from "./coach";
import {
  LOCKED_REFUSAL,
  RECONNECT_REFUSAL,
  STAFF_REFUSAL,
  TOOLS,
  TRAINER_LOCKED_REFUSAL,
  createMcpHandler,
  type McpAccount,
  type McpDeps,
} from "./handler";

const BASE = "https://ref.supabase.co/functions/v1/mtdrb-mcp";
const SARA = "22222222-0000-4000-8000-0000000000d1";
const PROGRAMME = "33333333-0000-4000-8000-0000000000d1";
const SESSION = "44444444-0000-4000-8000-0000000000d1";

const client = {
  client_id: SARA,
  first_name: "Sara",
  status: "active",
  away: null,
  package: { name: "Ten sessions", ends_on: "2027-02-01", sessions_left: 2 },
  last_session: "2026-12-10",
  next_session: "2026-12-16 18:00",
  programme: "Strength",
};
const detail = {
  ...client,
  goal: { type: "get_stronger", sessions_a_week: 3, target_date: null },
  programme: {
    programme_id: PROGRAMME,
    name: "Strength",
    sessions_done: 4,
    sessions_planned: 24,
    next: {
      position: 4,
      week: 2,
      day: { name: "Day A", notes: "", exercises: [{ name: "Back Squat", sets: 4, reps_min: 5, reps_max: 8, weight_kg: 80, rpe: 8, notes: "Brace" }] },
    },
  },
  recent_sessions: [
    {
      session_id: SESSION,
      date: "2026-12-10",
      title: "Day B",
      sets: [
        { exercise: "Bench Press", reps: 8, weight_kg: 40 },
        { exercise: "Bench Press", reps: 6, weight_kg: 40 },
        { exercise: "Plank", reps: 1, weight_kg: null },
      ],
    },
  ],
  injuries: null,
};

function makeDeps(answers: Record<string, unknown> = {}, account: Partial<McpAccount> = {}) {
  return {
    resource: BASE,
    authorizationServer: "https://ref.supabase.co/auth/v1",
    verify: vi.fn(async () => ({ userId: "trainer-1", firstName: "Dana" })),
    rateLimit: vi.fn<McpDeps["rateLimit"]>(async () => ({ allowed: true, retryAfter: 0 })),
    account: vi.fn<McpDeps["account"]>(async () => ({ kind: "trainer", locked: false, reconnect: false, paused: false, ...account })),
    rpc: vi.fn<McpDeps["rpc"]>(async (_token, fn) =>
      fn in answers ? { data: answers[fn], error: null } : { data: null, error: { message: "Client not found" } },
    ),
    today: () => "2026-12-14",
  } satisfies McpDeps;
}

const send = (deps: McpDeps, method: string, params: Record<string, unknown> = {}) =>
  createMcpHandler(deps)(
    new Request(BASE, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer good" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
  );
async function use(deps: McpDeps, name: string, args: Record<string, unknown> = {}) {
  const { result } = await (await send(deps, "tools/call", { name, arguments: args })).json();
  return { isError: result.isError as boolean | undefined, text: result.content[0].text as string, data: result.structuredContent };
}

describe("who gets the trainer's tools", () => {
  it("gives a personal trainer their own tools and instructions, not the customer's", async () => {
    const deps = makeDeps();
    const { result } = await (await send(deps, "tools/list")).json();
    expect(result.tools.map((t: { name: string }) => t.name)).toEqual(COACH_TOOLS.map((t) => t.name));
    const start = await (await send(deps, "initialize", { protocolVersion: "2025-06-18" })).json();
    expect(start.result.instructions).toContain(COACH_INSTRUCTIONS);
    expect(start.result.instructions).toContain("You are helping Dana.");
    const other = await (await send(deps, "tools/call", { name: "log_food", arguments: {} })).json();
    expect(other.error.message).toBe("Unknown tool: log_food");
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it("never gives a customer a trainer's tool", async () => {
    const deps = makeDeps({}, { kind: "customer" });
    const { result } = await (await send(deps, "tools/list")).json();
    expect(result.tools).toHaveLength(TOOLS.length);
    const call = await (await send(deps, "tools/call", { name: "find_clients", arguments: {} })).json();
    expect(call.error.message).toBe("Unknown tool: find_clients");
    expect(deps.rpc).not.toHaveBeenCalled();
    const names = new Set<string>(TOOLS.map((t) => t.name));
    expect(COACH_TOOLS.some((t) => names.has(t.name))).toBe(false);
  });

  it.each([
    ["a gym's staff", { kind: "staff" }, STAFF_REFUSAL],
    ["the platform owner", { kind: "owner" }, STAFF_REFUSAL],
    ["a trainer without a plan", { locked: true }, TRAINER_LOCKED_REFUSAL],
    ["a trainer who never allowed this app for clients", { reconnect: true }, RECONNECT_REFUSAL],
    ["a customer without the tracker", { kind: "customer", locked: true }, LOCKED_REFUSAL],
  ] as const)("refuses %s, and runs nothing", async (_who, account, message) => {
    const deps = makeDeps({}, account);
    const res = await send(deps, "tools/list");
    expect(res.status).toBe(403);
    expect((await res.json()).error_description).toBe(message);
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it("marks only the two writing tools as writing, and none as destructive", () => {
    expect(COACH_TOOLS.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name)).toEqual(["save_programme_draft", "log_client_session"]);
    expect(COACH_TOOLS.some((t) => t.annotations.destructiveHint)).toBe(false);
  });
});

describe("reading", () => {
  it("lists clients in a line each", async () => {
    const deps = makeDeps({ coach_ai_clients: [client] });
    const { text, data } = await use(deps, "find_clients", { name: " sara " });
    expect(deps.rpc).toHaveBeenCalledWith("good", "coach_ai_clients", { p_query: "sara" });
    expect(text).toBe(
      `1 client for “sara”:\n- Sara: package Ten sessions, 2 sessions left, ends 2027-02-01, last session 2026-12-10, next 2026-12-16 18:00, programme Strength (client_id ${SARA})`,
    );
    expect(data.clients).toEqual([client]);
  });

  it("says when nobody matches", async () => {
    expect((await use(makeDeps({ coach_ai_clients: [] }), "find_clients", { name: "Zed" })).text).toContain("No client called “Zed”");
    expect((await use(makeDeps({ coach_ai_clients: [] }), "find_clients")).text).toBe("No clients yet.");
  });

  it("prepares a session: goal, what is next, and the last sets", async () => {
    const { text } = await use(makeDeps({ coach_ai_client: detail }), "get_client", { client_id: SARA });
    expect(text).toContain("Goal: get stronger, 3 a week.");
    expect(text).toContain("Programme: Strength, 4 of 24 sessions done.");
    expect(text).toContain("Next on it (programme_position 4, week 2): Day A: Back Squat 4x5-8 at 80 kg (effort 8, Brace)");
    expect(text).toContain(`2026-12-10 Day B: Bench Press 40 kg x 8, 6; Plank x 1 (session_id ${SESSION})`);
    expect(text).toContain("Injuries aren't shared with AI apps.");
  });

  it("gives injuries only as the trainer shares them", async () => {
    const shared = { ...detail, injuries: [{ area: "Left knee", severity: "moderate", avoid: ["Jumps"], since: null }] };
    expect((await use(makeDeps({ coach_ai_client: shared }), "get_client", { client_id: SARA })).text).toContain("- Left knee, moderate, avoid Jumps");
    expect((await use(makeDeps({ coach_ai_client: { ...detail, injuries: [] } }), "get_client", { client_id: SARA })).text).toContain("No injuries in the client's file.");
  });

  it("asks for an id from find_clients, not a name", async () => {
    const deps = makeDeps();
    const { isError, text } = await use(deps, "get_client", { client_id: "Sara" });
    expect(isError).toBe(true);
    expect(text).toBe("Check the request: client_id is the id find_clients gives.");
    expect(deps.rpc).not.toHaveBeenCalled();
  });

  it("sums up the day and who needs attention", async () => {
    const { text } = await use(
      makeDeps({
        coach_ai_overview: {
          business: "Delta PT",
          active_clients: 3,
          today: { from: "2026-12-14", to: "2026-12-14", sessions: [{ name: "Strength", starts: "2026-12-14 18:00", ends: "19:00", clients: [{ first_name: "Sara", status: "booked" }, { first_name: "Omar", status: "no_show" }] }] },
          quiet: [{ client_id: SARA, first_name: "Lina", days: 30 }],
          falling: [],
          ending: [{ client_id: SARA, first_name: "Omar", ends_on: "2026-12-19", sessions_left: 1 }],
          last_30_days: { attended: 9, no_shows: 1, cancelled: 0, unmarked: 2 },
          requests_waiting: 1,
          drafts_waiting: 0,
        },
      }),
      "get_overview",
    );
    expect(text).toContain("- 2026-12-14 18:00 to 19:00 Strength: Sara, Omar (no show)");
    expect(text).toContain("Gone quiet:\n- Lina");
    expect(text).toContain("30 days since the last session");
    expect(text).not.toContain("Coming less often");
    expect(text).toContain("ends 2026-12-19, 1 session left");
    expect(text).toContain("1 request waiting in MTDRB Go.");
    expect(text).not.toContain("draft");
  });

  it("reads the calendar for the dates asked, and refuses one that doesn't exist", async () => {
    const deps = makeDeps({ coach_ai_schedule: { from: "2026-12-15", to: "2026-12-16", time_zone: "Asia/Bahrain", sessions: [] } });
    expect((await use(deps, "get_sessions", { from: "2026-12-15", to: "2026-12-16" })).text).toBe("No sessions on 2026-12-15 to 2026-12-16.");
    expect(deps.rpc).toHaveBeenCalledWith("good", "coach_ai_schedule", { p_from: "2026-12-15", p_to: "2026-12-16" });
    expect((await use(deps, "get_sessions", { from: "2026-02-30" })).isError).toBe(true);
    await use(deps, "get_sessions");
    expect(deps.rpc).toHaveBeenLastCalledWith("good", "coach_ai_schedule", { p_from: null, p_to: null });
  });

  it("lists programmes and reads one", async () => {
    const deps = makeDeps({
      coach_ai_programmes: [{ programme_id: PROGRAMME, name: "Base", draft: true, weeks: 4, training_days: 3, clients: 0 }],
      coach_ai_programme: { programme_id: PROGRAMME, name: "Base", description: "", draft: false, written_for: null, blocks: [{ name: "", weeks: 4, days: [{ name: "A", exercises: [{ name: "Row", sets: 3, reps_min: 10, reps_max: 10 }] }] }] },
    });
    expect((await use(deps, "list_programmes")).text).toBe(`- Base (draft, not checked yet): 4 weeks, 3 training days, 0 clients on it (programme_id ${PROGRAMME})`);
    expect((await use(deps, "get_programme", { programme_id: PROGRAMME })).text).toBe(`Base (programme_id ${PROGRAMME})\nBlock 1, 4 weeks:\n- A: Row 3x10`);
  });
});

describe("writing", () => {
  const blocks = [{ name: "Base", weeks: 4, days: [{ name: "Day A", exercises: [{ name: "Back Squat", sets: 4, reps_min: 5 }] }] }];

  it("saves a draft and says the trainer has to check it", async () => {
    const deps = makeDeps({ coach_ai_programme_draft: { programme_id: PROGRAMME, name: "Strength", draft: true, blocks: [], written_for: { first_name: "Sara" } } });
    const { text } = await use(deps, "save_programme_draft", { name: "Strength", client_id: SARA, blocks });
    expect(text).toContain("Saved as a draft. Nobody is on it");
    expect(text).toContain("Strength (draft, not checked yet), for Sara");
    const [, fn, args] = deps.rpc.mock.calls[0]!;
    expect(fn).toBe("coach_ai_programme_draft");
    expect(args).toMatchObject({ p_id: null, p_name: "Strength", p_client_id: SARA });
    expect((args.p_blocks as { days: { exercises: unknown[] }[] }[])[0]!.days[0]!.exercises[0]).toMatchObject({ name: "Back Squat", sets: 4, reps_min: 5, reps_max: 5 });
  });

  it("refuses an empty programme before the database", async () => {
    const deps = makeDeps();
    for (const bad of [[], [{ weeks: 2, days: [] }], [{ weeks: 2, days: [{ name: "A", exercises: [] }] }]])
      expect((await use(deps, "save_programme_draft", { name: "X", blocks: bad })).isError).toBe(true);
    expect((await use(deps, "save_programme_draft", { name: " ", blocks })).text).toContain("name is 1 to 80");
    expect(deps.rpc).not.toHaveBeenCalled();
    expect(programmeBlocks([{ days: [{ exercises: [{ name: "Row", sets: 3 }] }] }])[0]).toMatchObject({ weeks: 1 });
  });

  it("logs what a client did, and marks the programme's session done", async () => {
    const deps = makeDeps({ coach_ai_session_save: { ...detail, session_id: SESSION, programme: { ...detail.programme, sessions_done: 5 } } });
    const { text } = await use(deps, "log_client_session", {
      client_id: SARA,
      title: "Day A",
      programme_position: 4,
      exercises: [{ name: "Back Squat", sets: [{ reps: 8, weight_kg: 60, rpe: 7 }, { reps: 8, weight_kg: 60 }] }],
    });
    expect(text).toBe(`Saved for Sara on 2026-12-14: Back Squat 60 kg x 8, 8. session_id ${SESSION}. Strength: 5 of 24 sessions done.`);
    expect(deps.rpc).toHaveBeenCalledWith("good", "coach_ai_session_save", {
      p_client_id: SARA,
      p_session_id: null,
      p_day: "2026-12-14",
      p_title: "Day A",
      p_sets: [
        { exercise: "Back Squat", reps: 8, weight_kg: 60, rpe: 7 },
        { exercise: "Back Squat", reps: 8, weight_kg: 60 },
      ],
      p_duration_min: null,
      p_programme_position: 4,
    });
  });

  it("passes the database's refusal on", async () => {
    const { isError, text } = await use(makeDeps(), "log_client_session", { client_id: SARA, exercises: [{ name: "Row", sets: [{ reps: 8 }] }] });
    expect(isError).toBe(true);
    expect(text).toBe("MTDRB Go couldn't do that: Client not found");
  });

  it("logs and reads back what is counted in time and distance", async () => {
    const deps = makeDeps({ coach_ai_log_session: { first_name: "Sara", session_id: PROGRAMME } });
    await use(deps, "log_client_session", { client_id: SARA, exercises: [{ name: "Assault Bike", sets: [{ seconds: 1200, distance_m: 8000 }] }, { name: "Plank", sets: [{ seconds: 45 }] }] });
    const saved = deps.rpc.mock.calls.map((c) => c[2] as { p_sets?: unknown }).find((a) => a.p_sets)?.p_sets;
    expect(saved).toEqual([
      { exercise: "Assault Bike", reps: 1, weight_kg: null, seconds: 1200, distance_m: 8000 },
      { exercise: "Plank", reps: 1, weight_kg: null, seconds: 45 },
    ]);
    expect(setsText([...(saved as unknown[]), { exercise: "Farmer's Carry", reps: 1, weight_kg: 24, seconds: 90 }])).toBe("Assault Bike x 20 min 8 km; Plank x 45 sec; Farmer's Carry 24 kg x 1:30 min");
  });

  it("refuses an effort outside 1 to 10", async () => {
    expect((await use(makeDeps(), "log_client_session", { client_id: SARA, exercises: [{ name: "Row", sets: [{ reps: 8, rpe: 12 }] }] })).text).toContain("effort for Row must be 1 to 10");
  });
});

it("groups sets in the order they were done", () => {
  expect(
    setsText([
      { exercise: "Squat", reps: 5, weight_kg: 40, warmup: true },
      { exercise: "Squat", reps: 5, weight_kg: 80 },
      { exercise: "Row", reps: 8, weight_kg: null },
      { exercise: "Squat", reps: 3, weight_kg: 80 },
    ]),
  ).toBe("Squat (warm-up) 40 kg x 5; Squat 80 kg x 5; Row x 8; Squat 80 kg x 3");
});
