import { describe, expect, it, vi, type Mock } from "vitest";
import {
  escapeHtml,
  handleAlerts,
  nextFailures,
  SITE_URLS,
  type AlertDeps,
  type TodayItem,
  type TodayItems,
} from "./handler";

const SECRET = "cron-secret-value";
const CONSOLE = "https://mtdrb.net/superadmin";

const item = (key: string, patch: Partial<TodayItem> = {}): TodayItem => ({
  key,
  urgency: "urgent",
  kind: key.split(":")[0],
  title: `Title of ${key}`,
  detail: null,
  since: "2026-12-19T08:00:00Z",
  tenant_id: null,
  user_id: null,
  email: null,
  ...patch,
});

const today = (items: TodayItem[] = [], headline: Partial<TodayItems["headline"]> = {}): TodayItems => ({
  generated_at: "2026-12-19T10:00:00Z",
  headline: { new_accounts_24h: 4, paying: 7, open_items: items.length, ...headline },
  items,
  hidden: [],
  job: { last_check_at: null, last_morning_at: null },
});

interface LoggedAlert {
  kind: string;
  item_key: string | null;
  subject: string;
  ok: boolean;
  error: string | null;
  sent_at: Date;
}

type Fakes = {
  fetchSite: Mock<AlertDeps["fetchSite"]>;
  sendEmail: Mock<AlertDeps["sendEmail"]>;
  log: Mock<AlertDeps["log"]>;
};
type FakeOverrides = Partial<Omit<AlertDeps, keyof Fakes>> & Partial<Fakes>;

function setup(over: FakeOverrides = {}, start = "2026-12-19T10:00:00Z") {
  let clock = new Date(start);
  let current = today();
  const alertLog: LoggedAlert[] = [];
  const db = {
    saveCheck: vi.fn(async (_name: "site" | "setup", _ok: boolean, _detail: unknown) => undefined),
    addSiteCheck: vi.fn(async (_ok: boolean) => undefined),
    snapshot: vi.fn(async () => undefined),
    todayItems: vi.fn(async () => current),
    ownerEmails: vi.fn(async () => ["owner@example.com"]),
    // Only rows that were sent (ok = true) count, as in the database.
    sentSince: vi.fn(async (kind: "urgent" | "morning", key: string | null, since: Date) =>
      alertLog.some((r) => r.ok && r.kind === kind && r.item_key === key && r.sent_at.getTime() >= since.getTime()),
    ),
    logAlert: vi.fn(async (row: Omit<LoggedAlert, "sent_at">) => {
      alertLog.push({ ...row, sent_at: clock });
    }),
    purge: vi.fn(async (_now: Date) => undefined),
    cleanStorage: vi.fn(async () => 0),
  };
  const deps = {
    secret: SECRET,
    resendKey: "re_test_key",
    from: "MTDRB Alerts <alerts@mtdrb.net>",
    consoleUrl: CONSOLE,
    requiredSecrets: { RESEND_API_KEY: true, REVENUECAT_SECRET_API_KEY: true, REVENUECAT_WEBHOOK_AUTH: true },
    fetchSite: vi.fn<AlertDeps["fetchSite"]>(async () => ({ ok: true, status: 200, ms: 120 })),
    db,
    sendEmail: vi.fn<AlertDeps["sendEmail"]>(async () => undefined),
    now: () => clock,
    log: vi.fn<AlertDeps["log"]>(),
    ...over,
  };
  return {
    deps: deps as AlertDeps & Fakes & { db: typeof db },
    db,
    alertLog,
    setNow: (iso: string) => {
      clock = new Date(iso);
    },
    setItems: (items: TodayItems) => {
      current = items;
    },
  };
}

const run = (deps: AlertDeps, cronSecret: string | null = SECRET, method = "POST") => handleAlerts({ method, cronSecret }, deps);
const json = (r: { body: string | null }) => JSON.parse(r.body ?? "null");

describe("who may run it", () => {
  it("is POST only", async () => {
    const t = setup();
    expect((await run(t.deps, SECRET, "GET")).status).toBe(405);
    expect(t.db.saveCheck).not.toHaveBeenCalled();
  });

  it("is refused (503) while PLATFORM_ALERTS_CRON_SECRET is not set, whatever is sent", async () => {
    const t = setup({ secret: null });
    expect((await run(t.deps, "")).status).toBe(503);
    expect((await run(t.deps, "anything")).status).toBe(503);
    expect(t.deps.fetchSite).not.toHaveBeenCalled();
    expect(t.deps.log).not.toHaveBeenCalled();
  });

  it("is refused (401) with a wrong or missing x-cron-secret", async () => {
    const t = setup();
    expect((await run(t.deps, "wrong")).status).toBe(401);
    expect((await run(t.deps, `${SECRET}x`)).status).toBe(401);
    expect((await run(t.deps, null)).status).toBe(401);
    expect(t.deps.fetchSite).not.toHaveBeenCalled();
    expect(t.db.snapshot).not.toHaveBeenCalled();
    expect(t.deps.sendEmail).not.toHaveBeenCalled();
  });
});

describe("each run", () => {
  it("checks the site and the setup, takes the snapshot, cleans up, and answers with counts only", async () => {
    const t = setup();
    t.setItems(today([item("function:invite-staff"), item("stuck:t1", { urgency: "today" })]));
    const r = await run(t.deps);
    expect(r.status).toBe(200);
    expect(t.deps.fetchSite.mock.calls.map((c) => c[0])).toEqual(SITE_URLS);
    expect(SITE_URLS).toEqual(["https://mtdrb.net", "https://www.mtdrb.net"]);
    expect(t.db.saveCheck).toHaveBeenCalledWith("site", true, {
      addresses: [
        { url: "https://mtdrb.net", ok: true, status: 200, ms: 120, error: null },
        { url: "https://www.mtdrb.net", ok: true, status: 200, ms: 120, error: null },
      ],
    });
    expect(t.db.addSiteCheck).toHaveBeenCalledWith(true);
    expect(t.db.saveCheck).toHaveBeenCalledWith("setup", true, { missing: [] });
    expect(t.db.snapshot).toHaveBeenCalledTimes(1);
    expect(t.db.purge).toHaveBeenCalledWith(new Date("2026-12-19T10:00:00Z"));
    expect(t.db.cleanStorage).toHaveBeenCalled();
    expect(json(r)).toEqual({
      ok: true,
      site_ok: true,
      setup_missing: 0,
      open_items: 2,
      urgent_emailed: 1,
      morning_emailed: true,
      failed: [],
    });
  });

  it("saves the site as not OK when either address fails, times out or answers 400 or more", async () => {
    const down = setup({
      fetchSite: vi.fn<AlertDeps["fetchSite"]>(async (url: string) =>
        url.includes("www") ? { ok: false, status: null, ms: 10_000, error: "No answer within 10 seconds" } : { ok: true, status: 200, ms: 90 },
      ),
    });
    await run(down.deps);
    expect(down.db.saveCheck).toHaveBeenCalledWith("site", false, {
      addresses: [
        { url: "https://mtdrb.net", ok: true, status: 200, ms: 90, error: null },
        { url: "https://www.mtdrb.net", ok: false, status: null, ms: 10_000, error: "No answer within 10 seconds" },
      ],
    });
    expect(down.db.addSiteCheck).toHaveBeenCalledWith(false);

    const broken = setup({ fetchSite: vi.fn<AlertDeps["fetchSite"]>(async () => ({ ok: true, status: 503, ms: 40 })) });
    await run(broken.deps);
    expect(broken.db.saveCheck).toHaveBeenCalledWith("site", false, expect.anything());

    const throwing = setup({ fetchSite: vi.fn<AlertDeps["fetchSite"]>(async () => Promise.reject(new Error("dns failure"))) });
    const r = await run(throwing.deps);
    expect(throwing.db.saveCheck).toHaveBeenCalledWith("site", false, {
      addresses: SITE_URLS.map((url) => ({ url, ok: false, status: null, ms: 0, error: "dns failure" })),
    });
    expect(json(r).site_ok).toBe(false);
  });

  it("names the missing secrets in the setup check, never their values", async () => {
    const t = setup({ requiredSecrets: { RESEND_API_KEY: true, REVENUECAT_SECRET_API_KEY: false, REVENUECAT_WEBHOOK_AUTH: false } });
    const r = await run(t.deps);
    expect(t.db.saveCheck).toHaveBeenCalledWith("setup", false, { missing: ["REVENUECAT_SECRET_API_KEY", "REVENUECAT_WEBHOOK_AUTH"] });
    expect(json(r).setup_missing).toBe(2);
    expect(r.body).not.toContain("re_test_key");
  });

  it("keeps going when one step fails, and answers 500 naming it", async () => {
    const t = setup();
    t.db.snapshot.mockRejectedValueOnce(new Error("statement timeout"));
    t.setItems(today([item("site:down")]));
    const r = await run(t.deps);
    expect(r.status).toBe(500);
    expect(json(r)).toMatchObject({ ok: false, failed: ["snapshot"], urgent_emailed: 1 });
    expect(t.db.purge).toHaveBeenCalled();
    expect(t.deps.log).toHaveBeenCalledWith("snapshot failed", expect.any(Error));
  });

  it("sends nothing when the items can't be read", async () => {
    const t = setup();
    t.db.todayItems.mockRejectedValueOnce(new Error("permission denied for function platform_today_items"));
    const r = await run(t.deps);
    expect(json(r)).toMatchObject({ ok: false, failed: ["read items"], open_items: null });
    expect(t.deps.sendEmail).not.toHaveBeenCalled();
    expect(t.db.purge).toHaveBeenCalled();
  });
});

describe("the urgent email", () => {
  it("goes out once per item, not again within 24 hours, and again after", async () => {
    const t = setup({}, "2026-12-19T02:00:00Z"); // before the morning email
    t.setItems(today([item("function:delete-account", { title: "delete-account is failing" })]));

    await run(t.deps);
    expect(t.deps.sendEmail).toHaveBeenCalledTimes(1);
    const [to, subject] = t.deps.sendEmail.mock.calls[0];
    expect(to).toEqual(["owner@example.com"]);
    expect(subject).toBe("MTDRB: 1 urgent – delete-account is failing");
    expect(t.alertLog).toEqual([
      expect.objectContaining({ kind: "urgent", item_key: "function:delete-account", subject, ok: true, error: null }),
    ]);

    t.setNow("2026-12-19T02:15:00Z");
    await run(t.deps);
    t.setNow("2026-12-19T03:59:00Z");
    await run(t.deps);
    t.setNow("2026-12-20T01:45:00Z"); // 23 h 45 min later
    await run(t.deps);
    expect(t.deps.sendEmail.mock.calls.filter((c) => c[1].startsWith("MTDRB: "))).toHaveLength(1);

    // The same quarter-hour run the next day sends it again (a little cron jitter is allowed for).
    t.setNow("2026-12-20T01:59:58Z");
    await run(t.deps);
    expect(t.deps.sendEmail.mock.calls.filter((c) => c[1].startsWith("MTDRB: "))).toHaveLength(2);
  });

  it("sends only the items not yet emailed, all in one email, and leaves Today items to the morning", async () => {
    const t = setup({}, "2026-12-19T01:00:00Z");
    t.setItems(today([item("reports:c1", { title: "Report open 21 h" }), item("stuck:t1", { urgency: "today" })]));
    await run(t.deps);
    t.setNow("2026-12-19T01:15:00Z");
    t.setItems(
      today([
        item("reports:c1", { title: "Report open 21 h" }),
        item("site:down", { title: "mtdrb.net is down" }),
        item("email:unconfirmed", { title: "No sign-up confirmed" }),
        item("stuck:t1", { urgency: "today" }),
      ]),
    );
    await run(t.deps);
    expect(t.deps.sendEmail).toHaveBeenCalledTimes(2);
    expect(t.deps.sendEmail.mock.calls[1][1]).toBe("MTDRB: 2 urgent – mtdrb.net is down");
    expect(t.alertLog.map((r) => r.item_key)).toEqual(["reports:c1", "site:down", "email:unconfirmed"]);
    expect(t.alertLog.some((r) => r.item_key === "stuck:t1")).toBe(false);
  });

  it("is logged as failed when Resend refuses, and the next run tries again", async () => {
    const sendEmail = vi.fn<AlertDeps["sendEmail"]>(async () => Promise.reject(new Error("Resend answered 500: Internal server error")));
    const t = setup({ sendEmail }, "2026-12-19T01:00:00Z");
    t.setItems(today([item("site:down")]));
    const r = await run(t.deps);
    expect(r.status).toBe(500);
    expect(json(r)).toMatchObject({ urgent_emailed: 0, failed: ["urgent email"] });
    expect(t.alertLog).toEqual([
      expect.objectContaining({ item_key: "site:down", ok: false, error: "Resend answered 500: Internal server error" }),
    ]);
    expect(t.deps.log).toHaveBeenCalledWith("could not send the urgent email", expect.any(Error));

    sendEmail.mockResolvedValueOnce(undefined);
    t.setNow("2026-12-19T01:15:00Z");
    await run(t.deps);
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(t.alertLog[1]).toMatchObject({ item_key: "site:down", ok: true, error: null });
  });

  it("is logged as failed when no platform owner has an email address", async () => {
    const t = setup({}, "2026-12-19T01:00:00Z");
    t.db.ownerEmails.mockResolvedValue([]);
    t.setItems(today([item("site:down")]));
    await run(t.deps);
    expect(t.deps.sendEmail).not.toHaveBeenCalled();
    expect(t.alertLog).toEqual([expect.objectContaining({ ok: false, error: "No platform owner has an email address." })]);
  });

  it("escapes every value in the HTML, and keeps the subject on one line", async () => {
    const t = setup({}, "2026-12-19T01:00:00Z");
    t.setItems(
      today([
        item("reports:c1", {
          title: 'Community <script>alert("x")</script>\r\nBcc: someone',
          detail: "<img src=x onerror=alert(1)>",
          email: "o'wner@example.com",
        }),
      ]),
    );
    await run(t.deps);
    const [, subject, html] = t.deps.sendEmail.mock.calls[0];
    expect(subject).not.toMatch(/[\r\n]/);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(html).toContain("o&#39;wner@example.com");
    expect(html).toContain(`href="${CONSOLE}/needs-you"`);
  });
});

describe("the morning email", () => {
  it("goes out on the first run at or after 04:00 UTC, once a day", async () => {
    const t = setup({}, "2026-12-19T03:59:00Z");
    await run(t.deps);
    expect(t.deps.sendEmail).not.toHaveBeenCalled();

    t.setNow("2026-12-19T04:00:00Z");
    const r = await run(t.deps);
    expect(json(r).morning_emailed).toBe(true);
    expect(t.deps.sendEmail).toHaveBeenCalledTimes(1);
    expect(t.alertLog).toEqual([expect.objectContaining({ kind: "morning", item_key: null, ok: true })]);

    t.setNow("2026-12-19T04:15:00Z");
    await run(t.deps);
    t.setNow("2026-12-19T23:45:00Z");
    await run(t.deps);
    t.setNow("2026-12-20T03:45:00Z");
    await run(t.deps);
    expect(t.deps.sendEmail).toHaveBeenCalledTimes(1);

    t.setNow("2026-12-20T04:00:00Z");
    await run(t.deps);
    expect(t.deps.sendEmail).toHaveBeenCalledTimes(2);
  });

  it("goes out with nothing open, saying so", async () => {
    const t = setup({}, "2026-12-19T04:00:00Z");
    await run(t.deps);
    const [, subject, html] = t.deps.sendEmail.mock.calls[0];
    expect(subject).toBe("MTDRB morning: nothing needs you");
    expect(html).toContain("Nothing needs you");
    expect(html).toContain(">4<"); // new accounts
    expect(html).toContain(">7<"); // paying
  });

  it("lists every open item, Urgent then Today, with links into the console", async () => {
    const t = setup({}, "2026-12-19T04:00:00Z");
    t.setItems(
      today([
        item("site:down", { title: "mtdrb.net is down" }),
        item("stuck:t1", { urgency: "today", title: "Iron Temple is stuck at sign-up", tenant_id: "t1", email: "admin@iron.example" }),
        item("ending-tracker:u1", { urgency: "today", title: "Free tracker ends in 2 days", user_id: "u1" }),
      ]),
    );
    await run(t.deps);
    // The urgent email first, then the morning one.
    expect(t.deps.sendEmail).toHaveBeenCalledTimes(2);
    const [, subject, html] = t.deps.sendEmail.mock.calls[1];
    expect(subject).toBe("MTDRB morning: 3 open, 1 urgent");
    expect(html.indexOf("Urgent")).toBeLessThan(html.indexOf("mtdrb.net is down"));
    expect(html.indexOf("mtdrb.net is down")).toBeLessThan(html.indexOf("Iron Temple"));
    expect(html).toContain(`href="${CONSOLE}/tenants/t1"`);
    expect(html).toContain(`href="${CONSOLE}/customers/u1"`);
    expect(html).toContain("admin@iron.example");
    expect(html).not.toContain("Nothing needs you");
  });

  it("is retried on the next run after Resend fails", async () => {
    const sendEmail = vi.fn<AlertDeps["sendEmail"]>(async () => Promise.reject(new Error("The operation was aborted due to timeout")));
    const t = setup({ sendEmail }, "2026-12-19T04:00:00Z");
    await run(t.deps);
    expect(t.alertLog).toEqual([expect.objectContaining({ kind: "morning", ok: false, error: "The operation was aborted due to timeout" })]);
    sendEmail.mockResolvedValueOnce(undefined);
    t.setNow("2026-12-19T04:15:00Z");
    const r = await run(t.deps);
    expect(json(r).morning_emailed).toBe(true);
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });
});

describe("without RESEND_API_KEY", () => {
  it("sends and logs nothing, but still checks, snapshots and cleans up", async () => {
    const t = setup(
      { resendKey: null, requiredSecrets: { RESEND_API_KEY: false, REVENUECAT_SECRET_API_KEY: true, REVENUECAT_WEBHOOK_AUTH: true } },
      "2026-12-19T04:00:00Z",
    );
    t.setItems(today([item("site:down")]));
    const r = await run(t.deps);
    expect(r.status).toBe(200);
    expect(t.deps.sendEmail).not.toHaveBeenCalled();
    expect(t.db.logAlert).not.toHaveBeenCalled();
    expect(t.db.saveCheck).toHaveBeenCalledWith("site", true, expect.anything());
    expect(t.db.saveCheck).toHaveBeenCalledWith("setup", false, { missing: ["RESEND_API_KEY"] });
    expect(t.db.snapshot).toHaveBeenCalled();
    expect(t.db.purge).toHaveBeenCalled();
    expect(json(r)).toMatchObject({ urgent_emailed: 0, morning_emailed: false });
  });
});

describe("helpers", () => {
  it("counts failed site checks in a row, and resets on a good one (site:down needs two)", () => {
    expect(nextFailures(0, false)).toBe(1);
    expect(nextFailures(1, false)).toBe(2);
    expect(nextFailures(null, false)).toBe(1);
    expect(nextFailures(5, true)).toBe(0);
  });

  it("escapes HTML", () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
    expect(escapeHtml(null)).toBe("");
    expect(escapeHtml(3)).toBe("3");
  });
});
