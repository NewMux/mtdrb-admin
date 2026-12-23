import { describe, expect, it, vi } from "vitest";
import { handlePush, readTicket, toMessage, type ExpoAnswer, type ExpoTicket, type PushDeps, type PushItem, type PushResult } from "./handler";

const item = (n: number, patch: Partial<PushItem> = {}): PushItem => ({
  notice: `notice-${n}`,
  token: `ExponentPushToken[${n}]`,
  kind: "booked",
  about: { class: "c1" },
  member: "m1",
  title: "You are booked",
  body: "Alpha Gym booked you in: Yoga",
  badge: 2,
  ...patch,
});
const items = (count: number, from = 0) => Array.from({ length: count }, (_, i) => item(from + i));
const ticket = (id: string): ExpoTicket => ({ status: "ok", id });
const refusal = (error: string, message = "No"): ExpoTicket => ({ status: "error", message, details: { error } });

/** batches: what each claim returns. answers: what Expo says to each request, in order; by default it takes them all. */
function setup(batches: PushItem[][], answers: ExpoAnswer[] = [], over: Partial<PushDeps> = {}) {
  let clock = 0;
  let asked = 0;
  let claimed = 0;
  const reports: PushResult[][] = [];
  const base = {
    secret: "sesame",
    claim: vi.fn<PushDeps["claim"]>(async () => batches[claimed++] ?? []),
    report: vi.fn<PushDeps["report"]>(async (results) => void reports.push(results)),
    receiptsDue: vi.fn<PushDeps["receiptsDue"]>(async () => []),
    receiptsReport: vi.fn<PushDeps["receiptsReport"]>(async () => undefined),
    problem: vi.fn<PushDeps["problem"]>(async () => undefined),
    send: vi.fn<PushDeps["send"]>(async (messages) => {
      clock += 1_000;
      return answers[asked++] ?? { status: 200, data: messages.map((m) => ticket(`t-${m.data.notice}`)) };
    }),
    receipts: vi.fn<PushDeps["receipts"]>(async () => ({ status: 200, data: {} })),
    now: () => clock,
    log: vi.fn<PushDeps["log"]>(),
  };
  const deps = { ...base, ...over } as typeof base;
  const run = async (req: { method?: string; cronSecret?: string | null } = {}) => {
    const answer = await handlePush({ method: "POST", cronSecret: "sesame", ...req }, deps);
    return { status: answer.status, body: JSON.parse(answer.body ?? "null") as Record<string, unknown> };
  };
  return { deps, reports, run };
}
const outcomes = (reports: PushResult[][]) => reports.flat().map((r) => r.outcome);

describe("who may call it", () => {
  it("only the database's job", async () => {
    const { run, deps } = setup([[item(1)]]);
    expect((await run({ method: "GET" })).status).toBe(405);
    expect((await run({ cronSecret: null })).status).toBe(401);
    expect((await run({ cronSecret: "sesam" })).status).toBe(401);
    expect(deps.claim).not.toHaveBeenCalled();
  });

  it("nobody while the secret is not set", async () => {
    expect((await setup([], [], { secret: null }).run()).status).toBe(503);
  });
});

describe("what a phone is sent", () => {
  it("is the words, how many are new, and what to open", () => {
    expect(toMessage(item(1))).toEqual({
      to: "ExponentPushToken[1]",
      title: "You are booked",
      body: "Alpha Gym booked you in: Yoga",
      sound: "default",
      badge: 2,
      ttl: 86400,
      data: { notice: "notice-1", kind: "booked", about: { class: "c1" }, member: "m1" },
    });
  });
});

describe("a run", () => {
  it("sends what is waiting until nothing is, and reports it", async () => {
    const { run, deps, reports } = setup([items(2), items(1, 2)]);
    const answer = await run();
    expect(answer).toEqual({ status: 200, body: { ok: true, sent: 3, gone: 0, failed: 0, later: 0, receipts: 0 } });
    expect(deps.send).toHaveBeenCalledTimes(2);
    expect(reports[0]).toEqual([
      { notice: "notice-0", token: "ExponentPushToken[0]", outcome: "sent", ticket: "t-notice-0" },
      { notice: "notice-1", token: "ExponentPushToken[1]", outcome: "sent", ticket: "t-notice-1" },
    ]);
  });

  it("hands Expo 100 at a time and reports a claim in one go", async () => {
    const { run, deps, reports } = setup([items(230)]);
    await run();
    expect(deps.send.mock.calls.map(([messages]) => messages.length)).toEqual([100, 100, 30]);
    expect(reports.map((r) => r.length)).toEqual([230]);
  });

  it("asks for nothing when nothing is waiting", async () => {
    const { run, deps } = setup([]);
    await run();
    expect(deps.send).not.toHaveBeenCalled();
    expect(deps.report).not.toHaveBeenCalled();
  });

  it("stops taking more when its time is up", async () => {
    const { run, deps } = setup(Array.from({ length: 80 }, (_, i) => items(1, i)));
    await run();
    expect(deps.claim).toHaveBeenCalledTimes(50);
  });

  it("says so when the database cannot be reached, and still asks for receipts", async () => {
    const { run, deps } = setup([], [], {
      claim: vi.fn(async () => {
        throw new Error("down");
      }),
    });
    expect((await run()).status).toBe(500);
    expect(deps.log).toHaveBeenCalled();
    expect(deps.receiptsDue).toHaveBeenCalled();
  });
});

describe("what Expo says about one", () => {
  it.each([
    [ticket("t1"), "sent"],
    [refusal("DeviceNotRegistered"), "gone"],
    [refusal("MessageTooBig"), "failed"],
    [refusal("DeveloperError"), "failed"],
    [refusal("MessageRateExceeded"), "later"],
    [refusal("ExpoError"), "later"],
    [refusal("ProviderError"), "later"],
    [refusal("InvalidCredentials"), "later"],
    [{ status: "error", message: "Something new" }, "failed"],
    [undefined, "failed"],
  ])("%j is %s", (given, outcome) => {
    expect(readTicket(given as ExpoTicket | undefined).outcome).toBe(outcome);
  });

  it("is about that one only", async () => {
    const { run, reports } = setup([items(3)], [{ status: 200, data: [ticket("a"), refusal("DeviceNotRegistered"), refusal("MessageTooBig")] }]);
    expect((await run()).body).toMatchObject({ sent: 1, gone: 1, failed: 1 });
    expect(reports[0]![1]).toMatchObject({ outcome: "gone", error: "DeviceNotRegistered: No" });
  });
});

describe("when Expo takes none", () => {
  it.each([[429], [500], [503], [408]])("%i: they wait, and nothing more is taken", async (status) => {
    const { run, deps, reports } = setup([items(2), items(2, 2)], [{ status, message: "busy" }]);
    expect((await run()).body).toMatchObject({ ok: true, later: 2, sent: 0 });
    expect(deps.claim).toHaveBeenCalledTimes(1);
    expect(reports[0]![0]!.error).toBe(`Expo answered ${status}: busy`);
    expect(deps.problem).not.toHaveBeenCalled();
  });

  it("no connection: they wait", async () => {
    const { run, reports } = setup([items(1)], [{ status: null, message: "connection refused" }]);
    await run();
    expect(outcomes(reports)).toEqual(["later"]);
  });

  it("no answer in time: it may have been taken, so it is not sent again", async () => {
    const { run, reports } = setup([items(2)], [{ status: null, timedOut: true }]);
    await run();
    expect(outcomes(reports)).toEqual(["failed", "failed"]);
  });

  it("the rest of what was claimed waits with them", async () => {
    const { run, deps, reports } = setup([items(150)], [{ status: 503 }]);
    await run();
    expect(deps.send).toHaveBeenCalledTimes(1);
    expect(outcomes(reports).filter((o) => o === "later")).toHaveLength(150);
  });

  it("a bad key is the owner's to know", async () => {
    const { run, deps } = setup([items(1), items(1, 1)], [{ status: 200, data: [refusal("InvalidCredentials")] }]);
    await run();
    expect(deps.claim).toHaveBeenCalledTimes(1);
    expect(deps.problem).toHaveBeenCalledWith(expect.stringContaining("Apple's push key"));
  });

  it("so is a refused access token", async () => {
    const { run, deps, reports } = setup([items(1)], [{ status: 401 }]);
    await run();
    expect(outcomes(reports)).toEqual(["later"]);
    expect(deps.problem).toHaveBeenCalledWith(expect.stringContaining("EXPO_ACCESS_TOKEN"));
  });

  it("an answer that makes no sense is not tried again", async () => {
    const { run, reports } = setup([items(2)], [{ status: 200, data: [ticket("only one")] }]);
    await run();
    expect(outcomes(reports)).toEqual(["failed", "failed"]);
  });
});

it("finds the one message Expo refuses the others for", async () => {
  const send = vi.fn<PushDeps["send"]>(async (messages) =>
    messages.some((m) => m.data.notice === "notice-5") ? { status: 400, message: "VALIDATION_ERROR" } : { status: 200, data: messages.map(() => ticket("t")) },
  );
  const { run, reports } = setup([items(8)], [], { send });
  expect((await run()).body).toMatchObject({ sent: 7, failed: 1 });
  expect(reports[0]!.find((r) => r.outcome === "failed")).toMatchObject({ notice: "notice-5", error: "Expo answered 400: VALIDATION_ERROR" });
  expect(reports[0]!.map((r) => r.notice)).toEqual(items(8).map((i) => i.notice));
});

describe("receipts", () => {
  it("tell which phones are gone; one that is not answered for is asked about again", async () => {
    const { run, deps } = setup([], [], {
      receiptsDue: vi.fn(async () => ["a", "b", "c"]),
      receipts: vi.fn(async () => ({ status: 200, data: { a: { status: "ok" }, b: refusal("DeviceNotRegistered") } })),
    });
    expect((await run()).body).toMatchObject({ ok: true, receipts: 2 });
    expect(deps.receiptsReport).toHaveBeenCalledWith([
      { ticket: "a", gone: false },
      { ticket: "b", gone: true },
    ]);
    expect(deps.problem).toHaveBeenCalledWith(null);
  });

  it("tell when Apple refuses the push key", async () => {
    const { run, deps } = setup([], [], {
      receiptsDue: vi.fn(async () => ["a", "b"]),
      receipts: vi.fn(async () => ({ status: 200, data: { a: refusal("InvalidCredentials"), b: { status: "ok" } } })),
    });
    await run();
    expect(deps.problem.mock.calls).toEqual([[expect.stringContaining("Apple's push key")]]);
  });

  it("are left for later when Expo does not answer", async () => {
    const { run, deps } = setup([], [], { receiptsDue: vi.fn(async () => ["a"]), receipts: vi.fn(async () => ({ status: 503 })) });
    expect((await run()).status).toBe(200);
    expect(deps.receiptsReport).not.toHaveBeenCalled();
    expect(deps.log).toHaveBeenCalled();
  });
});
