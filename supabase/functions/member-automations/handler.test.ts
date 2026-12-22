import { describe, expect, it, vi } from "vitest";
import { buildEmail, handleAutomations, readResult, senderName, type AutomationDeps, type QueuedMessage, type SendResult } from "./handler";

const message = (id: string, patch: Partial<QueuedMessage> = {}): QueuedMessage => ({
  id,
  to: `${id}@example.com`,
  language: "en",
  title: "Your membership ends soon",
  body: "Hi Sara, this is Alpha Gym.\nSee you soon.",
  business: "Alpha Gym",
  reply_to: "hello@alpha.test",
  ...patch,
});

function setup(messages: QueuedMessage[], results: SendResult[] = [], over: Partial<AutomationDeps> = {}) {
  let clock = 0;
  let sent = 0;
  const reports: [string, string, string | null][] = [];
  const base = {
    secret: "sesame",
    emailReady: true,
    fromAddress: "reminders@mtdrb.net",
    appUrl: "https://mtdrb.net",
    claim: vi.fn<AutomationDeps["claim"]>(async () => messages),
    report: vi.fn<AutomationDeps["report"]>(async (id, outcome, error) => void reports.push([id, outcome, error])),
    send: vi.fn<AutomationDeps["send"]>(async () => results[sent++] ?? { status: 200 }),
    wait: vi.fn<AutomationDeps["wait"]>(async (ms) => void (clock += ms)),
    now: () => clock,
    log: vi.fn<AutomationDeps["log"]>(),
  };
  const deps = { ...base, ...over } as typeof base;
  const run = (req: { method?: string; cronSecret?: string | null } = {}) =>
    handleAutomations({ method: "POST", cronSecret: "sesame", ...req }, deps);
  return { deps, reports, run, tick: (ms: number) => (clock += ms) };
}

const bodyOf = (answer: { body: string | null }) => JSON.parse(answer.body ?? "null") as Record<string, unknown>;

describe("who may call it", () => {
  it("only the database's job", async () => {
    const { run, deps } = setup([message("a")]);
    expect((await run({ method: "GET" })).status).toBe(405);
    expect((await run({ cronSecret: null })).status).toBe(401);
    expect((await run({ cronSecret: "sesam" })).status).toBe(401);
    expect(deps.claim).not.toHaveBeenCalled();
  });

  it("nobody while the secret is not set", async () => {
    const { run } = setup([], [], { secret: null });
    expect((await run()).status).toBe(503);
  });
});

describe("a run", () => {
  it("sends each message once, spaced out, and reports it", async () => {
    const { run, deps, reports } = setup([message("a"), message("b")]);
    const answer = await run();
    expect(answer.status).toBe(200);
    expect(bodyOf(answer)).toEqual({ ok: true, email_ready: true, sent: 2, retry: 0, refused: 0, later: 0 });
    expect(deps.send.mock.calls.map(([email, key]) => [email.to, key])).toEqual([[["a@example.com"], "a"], [["b@example.com"], "b"]]);
    expect(deps.wait).toHaveBeenCalledTimes(1);
    expect(reports).toEqual([["a", "sent", null], ["b", "sent", null]]);
  });

  it("says when it cannot send, so nothing is queued for it", async () => {
    const { run, deps } = setup([], [], { emailReady: false });
    expect(bodyOf(await run())).toMatchObject({ ok: true, email_ready: false, sent: 0 });
    expect(deps.claim).toHaveBeenCalledWith(false, 25);
    expect(deps.send).not.toHaveBeenCalled();
  });

  it("goes on after one bad address", async () => {
    const { run, reports } = setup([message("a"), message("b")], [{ status: 422, name: "validation_error", message: "Invalid to" }]);
    await run();
    expect(reports).toEqual([["a", "refused", "Resend answered 422: Invalid to"], ["b", "sent", null]]);
  });

  it("stops at a limit and gives the rest back untried", async () => {
    const { run, deps, reports } = setup([message("a"), message("b"), message("c")], [{ status: 200 }, { status: 429, message: "Too many requests" }]);
    expect(bodyOf(await run())).toMatchObject({ sent: 1, later: 2 });
    expect(deps.send).toHaveBeenCalledTimes(2);
    expect(reports.map(([id, outcome]) => [id, outcome])).toEqual([["a", "sent"], ["b", "later"], ["c", "later"]]);
    expect(deps.log).toHaveBeenCalledTimes(1);
  });

  it("stops when its time is up", async () => {
    const box = setup([message("a"), message("b")]);
    box.deps.send.mockImplementation(async () => {
      box.tick(95_000);
      return { status: 200 };
    });
    expect(bodyOf(await box.run())).toMatchObject({ sent: 1, later: 1 });
  });

  it("answers 500 when the database does not", async () => {
    const claim = setup([], [], { claim: async () => Promise.reject(new Error("down")) });
    expect((await claim.run()).status).toBe(500);
    const report = setup([message("a")], [], { report: async () => Promise.reject(new Error("down")) });
    expect((await report.run()).status).toBe(500);
    expect(report.deps.log).toHaveBeenCalled();
  });
});

describe("what an answer means", () => {
  it.each([
    [{ status: 200 }, "sent", false],
    [{ status: 409, name: "invalid_idempotent_request" }, "sent", false],
    [{ status: 409, name: "concurrent_idempotent_requests" }, "retry", false],
    [{ status: null, message: "timed out" }, "retry", false],
    [{ status: 503 }, "retry", false],
    [{ status: 429 }, "later", true],
    [{ status: 401 }, "later", true],
    [{ status: 403 }, "later", true],
    [{ status: 422 }, "refused", false],
  ] as [SendResult, string, boolean][])("%o is %s", (result, outcome, stop) => {
    expect(readResult(result)).toEqual({ outcome, stop });
  });
});

describe("the email", () => {
  it("escapes what people typed and keeps its lines", () => {
    const email = buildEmail(message("a", { body: "Hi <b>Sara</b>\nBye", business: 'A "Gym" <x@y.z>\r\nBcc: z' }), "r@mtdrb.net", "https://mtdrb.net");
    expect(email.html).toContain("Hi &lt;b&gt;Sara&lt;/b&gt;<br>Bye");
    expect(email.from).toBe('"A Gym x@y.z Bcc: z via MTDRB" <r@mtdrb.net>');
    expect(email.subject).not.toMatch(/[\r\n]/);
  });

  it("carries a way to stop, in the header, the page and the plain text", () => {
    const email = buildEmail(message("a"), "r@mtdrb.net", "https://mtdrb.net");
    expect(email.headers["List-Unsubscribe"]).toBe("<https://mtdrb.net/reminders?m=a&lang=en>");
    expect(email.html).toContain("https://mtdrb.net/reminders?m=a&amp;lang=en");
    expect(email.text).toContain("Stop these reminders: https://mtdrb.net/reminders?m=a&lang=en");
  });

  it("is right to left in Arabic", () => {
    const email = buildEmail(message("a", { language: "ar", title: "عيد ميلاد سعيد" }), "r@mtdrb.net", "https://mtdrb.net");
    expect(email.html).toContain('<html lang="ar" dir="rtl">');
    expect(email.html).toContain("إيقاف هذه التذكيرات");
  });

  it("is answered to the business, when it has an address", () => {
    expect(buildEmail(message("a"), "r@mtdrb.net", "https://x.test").reply_to).toBe("hello@alpha.test");
    expect(buildEmail(message("a", { reply_to: null }), "r@mtdrb.net", "https://x.test")).not.toHaveProperty("reply_to");
    expect(buildEmail(message("a", { reply_to: "ask at the desk" }), "r@mtdrb.net", "https://x.test")).not.toHaveProperty("reply_to");
  });

  it("always has a sender", () => {
    expect(senderName('""')).toBe('"MTDRB via MTDRB"');
  });
});
