import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ADDRESS = "https://example.supabase.co";
let calls: { url: string; init: RequestInit }[];
let answer: () => Response;

/** The module as a visitor's browser has it: a production build. */
async function load() {
  vi.resetModules();
  return import("./problemReports");
}
const report = (n = 0) => (JSON.parse(String(calls[n].init.body)) as { p_reports: Record<string, unknown>[] }).p_reports[0];
const reports = () => calls.filter((c) => c.url.endsWith("/app_problem_report"));
const settle = () => new Promise((done) => setTimeout(done, 5));

beforeEach(() => {
  calls = [];
  answer = () => new Response("1");
  localStorage.clear();
  window.history.replaceState(null, "", "/superadmin/tenants/3f2504e0-4f89-11d3-9a0c-0305e82c3301?tab=1");
  vi.stubEnv("DEV", false);
  vi.stubEnv("VITE_SUPABASE_URL", ADDRESS);
  vi.stubEnv("VITE_SUPABASE_ANON_KEY", "public-key");
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(answer());
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.head.querySelector('meta[name="site-version"]')?.remove();
});

describe("reportThrown", () => {
  it("sends what broke and where, with the public key and nothing of the person", async () => {
    document.head.insertAdjacentHTML("beforeend", '<meta name="site-version" content="2026.12.24.1530">');
    const { reportThrown } = await load();
    reportThrown(new TypeError('Cannot read "Noor Khalil" of noor@example.com'), "screen", "\n    at ClassRow (https://mtdrb.net/assets/Members-4f2a.js:1:4821)");
    expect(calls[0].url).toBe(`${ADDRESS}/rest/v1/rpc/app_problem_report`);
    expect(calls[0].init.headers).toEqual({ apikey: "public-key", "Content-Type": "application/json" });
    expect(calls[0].init.credentials).toBe("omit");
    expect(report()).toMatchObject({ app: "web", kind: "screen", message: "Cannot read '…' of (email)", screen: "/superadmin/tenants/[id]", version: "2026.12.24.1530", language: "en" });
    expect(String(report().stack)).toContain("ClassRow (Members-4f2a.js:1:4821)");
    expect(String(report().stack)).not.toContain("https://");
    expect(String(calls[0].init.body)).not.toMatch(/Noor|3f2504e0/);
  });

  it("tells the same problem once a day, after a reload too", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-24T10:00:00Z") });
    (await load()).reportThrown(new Error("Row 3 is broken"));
    (await load()).reportThrown(new Error("Row 4 is broken"));
    expect(calls).toHaveLength(1);
    vi.setSystemTime(new Date("2026-12-25T10:00:00Z"));
    (await load()).reportThrown(new Error("Row 4 is broken"));
    expect(calls).toHaveLength(2);
  });

  it("stops at twenty different ones a day", async () => {
    const { reportThrown } = await load();
    for (let n = 0; n < 40; n++) reportThrown(new Error(`Broken ${"x".repeat(n + 1)}`));
    expect(calls).toHaveLength(20);
  });

  it("works where the browser keeps nothing", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("closed"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("closed"); });
    const { reportThrown } = await load();
    reportThrown(new Error("Broken"));
    reportThrown(new Error("Broken"));
    expect(calls).toHaveLength(1);
    vi.restoreAllMocks();
  });

  it("says nothing from a developer's own copy, nor of a lost connection", async () => {
    const { reportThrown } = await load();
    reportThrown(new TypeError("Failed to fetch"));
    vi.stubEnv("DEV", true);
    reportThrown(new Error("Broken"));
    expect(calls).toHaveLength(0);
  });

  it("is not in anybody's way when the report cannot be sent", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    const { reportThrown } = await load();
    expect(() => reportThrown(new Error("Broken"))).not.toThrow();
    await settle();
  });
});

describe("watchedFetch", () => {
  const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status });

  it("hands every answer on as it came, and tells of a fault at the server", async () => {
    answer = json(404, { code: "PGRST202", message: "Could not find the function public.member_save in the schema cache" });
    const { watchedFetch } = await load();
    const response = await watchedFetch(`${ADDRESS}/rest/v1/rpc/member_save`, { method: "POST" });
    expect(await response.json()).toMatchObject({ code: "PGRST202" });
    await settle();
    expect(reports()).toHaveLength(1);
    expect(report(1)).toMatchObject({ kind: "error", message: "member_save: Could not find the function public.member_save in the schema cache" });
  });

  it("says nothing when the server only said no, or when all went well", async () => {
    const { watchedFetch } = await load();
    await watchedFetch(`${ADDRESS}/rest/v1/members`);
    answer = json(400, { code: "22023", message: "Reps are 1 to 1000" });
    await watchedFetch(`${ADDRESS}/rest/v1/rpc/portal_workout_save`, { method: "POST" });
    answer = json(401, { code: "PGRST301", message: "JWT expired" });
    await watchedFetch(`${ADDRESS}/rest/v1/members`);
    await settle();
    expect(reports()).toHaveLength(0);
  });

  it("names a function that is down", async () => {
    answer = () => new Response("Bad gateway", { status: 502 });
    const { watchedFetch } = await load();
    await watchedFetch(`${ADDRESS}/functions/v1/invite-staff`, { method: "POST" });
    await settle();
    expect(report(1)).toMatchObject({ message: "function invite-staff: HTTP 502" });
  });
});
