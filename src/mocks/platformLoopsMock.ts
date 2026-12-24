// Demo stand-in for 20270125090000_growth_loops_and_app_errors.sql: what public pages,
// invites, notifications and Apple Health bring, problems in the app and on the website, and
// the owner's say over page names, with the database's refusals. Nothing runs when this is
// imported.
import type { AppProblem, HeldPageName, PageState, PlatformLoops, PlatformPage, ProblemApp, ProblemKind, ProblemStatus, RangeDays, TodayHealth, TodayItem } from "../types/platformAdmin";
import type { MockBusiness, MockResult } from "./platformControlsMock";

export interface LoopsDeps {
  businesses: MockBusiness[];
  hasPlan: (id: string) => boolean;
  isTest: (id: string) => boolean;
  newCustomers: (days: number) => number;
  logAudit: (action: string, businessId: string | null, details: Record<string, unknown>) => void;
}

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const back = (ms: number) => new Date(Date.now() - ms).toISOString();
const fail = (message: string, code = "22023", hint?: string): MockResult => ({ data: null, error: { message, code, hint } });
const ok = (data: unknown): MockResult => ({ data, error: null });

interface PageName {
  handle: string;
  tenant_id: string;
  is_current: boolean;
  created_at: string;
}
interface State {
  problems: AppProblem[];
  names: PageName[];
  held: Array<Omit<HeldPageName, "business">>;
}
let state: State | null = null;

const handleFrom = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30);

function world(deps: LoopsDeps): State {
  if (state) return state;
  const problem = (over: Partial<AppProblem> & Pick<AppProblem, "id" | "message" | "days">): AppProblem => ({
    app: "ios", kind: "error", screen: null, stack: null, first_version: "1.0.0 (14)", last_version: "1.0.0 (15)", last_system: "iOS 26.1, iPhone",
    last_language: "en", first_seen_at: back(9 * DAY), last_seen_at: back(3 * HOUR), status: "open", closed_at: null, closed_version: null, came_back_at: null,
    reports_7d: over.days.slice(-7).reduce((a, b) => a + b, 0), reports_30d: over.days.reduce((a, b) => a + b, 0), ...over,
  });
  const names: PageName[] = deps.businesses
    .filter((b) => b.kind === "trainer" || deps.hasPlan(b.id))
    .map((b, i) => ({ handle: handleFrom(b.name), tenant_id: b.id, is_current: true, created_at: back((20 + i) * DAY) }))
    .filter((n) => n.handle.length >= 3);
  // The App Store gym chose a better name for itself once.
  const renamed = names.find((n) => n.tenant_id === "demo-t-8");
  if (renamed) {
    names.push({ ...renamed, is_current: false, created_at: back(40 * DAY) });
    renamed.handle = `${renamed.handle.slice(0, 23)}-seef`;
  }
  state = {
    problems: [
      problem({
        id: "demo-p-1", kind: "screen", message: "undefined is not an object (evaluating 'e.ends_at')", screen: "/(client)/book", last_language: "ar",
        stack: "ClassRow (main.jsbundle:1:482113)\nBookPage (main.jsbundle:1:483920)\nanonymous (main.jsbundle:1:90233)", first_seen_at: back(30 * HOUR),
        first_version: "1.0.0 (15)", days: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 7], last_seen_at: back(HOUR),
      }),
      problem({
        id: "demo-p-2", message: "column 'expires_on' does not exist", screen: "/membership/[id]", came_back_at: back(2 * DAY), first_seen_at: back(26 * DAY),
        first_version: "1.0.0 (11)", days: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 3, 1],
      }),
      problem({
        id: "demo-p-3", app: "web", message: "Cannot read properties of null (reading 'getBoundingClientRect')", screen: "/dashboard/classes", first_version: "2026.12.2.915",
        last_version: "2026.12.20.1108", last_system: "Safari 26, macOS", stack: "at Calendar (ClassesPage-Bx1.js:1:20433)\nat div", days: [1, 0, 2, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
      }),
      problem({
        id: "demo-p-4", kind: "crash", message: "Out of memory drawing a chart", screen: "/me/progress", status: "fixed", closed_at: back(6 * DAY), closed_version: "1.0.0 (14)",
        first_version: "1.0.0 (9)", last_version: "1.0.0 (13)", first_seen_at: back(40 * DAY), last_seen_at: back(7 * DAY), days: [3, 4, 2, 6, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0],
      }),
    ],
    names,
    held: [{ handle: "gold-gym", tenant_id: "demo-t-7", reason: "It is the name of another company", created_at: back(12 * DAY) }],
  };
  return state;
}

const badReason = (args: Record<string, unknown>): MockResult | null => {
  const reason = String(args.p_reason ?? "").trim();
  return reason.length < 3 || reason.length > 500 ? fail("A reason of 3 to 500 characters is required") : null;
};

function pageOf(w: State, deps: LoopsDeps, id: string): PlatformPage {
  const names = w.names
    .filter((n) => n.tenant_id === id)
    .sort((a, b) => Number(b.is_current) - Number(a.is_current) || b.created_at.localeCompare(a.created_at));
  const handle = names.find((n) => n.is_current)?.handle ?? null;
  const pageState: PageState = !handle ? "none" : !deps.hasPlan(id) ? "no_plan" : "live";
  const views = pageState === "live" ? 40 + (Number(id.replace(/\D/g, "")) || 1) * 17 : 0;
  return {
    state: pageState,
    handle,
    names: names.map((n) => ({ handle: n.handle, is_current: n.is_current, created_at: n.created_at })),
    held: w.held.filter((h) => h.tenant_id === id).map(({ handle: name, reason, created_at }) => ({ handle: name, reason, created_at })),
    last_30: { views, contacts: Math.round(views * 0.12), enquiries: Math.round(views * 0.04) },
  };
}

function loops(w: State, deps: LoopsDeps, days: RangeDays): PlatformLoops {
  const live = deps.businesses.filter((b) => deps.hasPlan(b.id) && !deps.isTest(b.id));
  const today = new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Riyadh" }) + "T00:00:00Z").getTime();
  // Busier towards the weekend, and growing since pages opened.
  const viewsOn = (ago: number) => Math.max(0, Math.round((190 - ago * 0.9) * (1 + 0.18 * Math.sin((new Date(today - ago * DAY).getUTCDay() / 7) * 2 * Math.PI))));
  const daily = Array.from({ length: days }, (_, i) => ({ day: new Date(today - (days - 1 - i) * DAY).toISOString().slice(0, 10), views: viewsOn(days - 1 - i) }));
  const sum = (from: number, count: number) => Array.from({ length: count }, (_, i) => viewsOn(from + i)).reduce((a, b) => a + b, 0);
  const views = sum(0, days);
  const share = (part: number) => Math.round(views * part);
  const often = (n: number) => Math.max(1, Math.round((n * days) / 30));
  const kept = Math.min(days, 60);
  const told = (n: number) => Math.max(1, Math.round((n * kept) / 30));
  const top = live
    .map((b) => ({ b, handle: w.names.find((n) => n.tenant_id === b.id && n.is_current)?.handle ?? null }))
    .filter((x) => x.handle !== null)
    .slice(0, 8)
    .map(({ b, handle }, i) => ({ id: b.id, name: b.name, kind: b.kind, handle, views: share(0.2 / (i + 1)), contacts: share(0.024 / (i + 1)), enquiries: share(0.008 / (i + 1)) }));
  const kinds: PlatformLoops["notifications"]["kinds"] = [
    { kind: "class_soon", made: told(2410), sent: told(2390), read: told(1105) },
    { kind: "message", made: told(1120), sent: told(1098), read: told(842) },
    { kind: "client_booked", made: told(640), sent: told(633), read: told(402) },
    { kind: "community_event", made: told(388), sent: told(381), read: told(150) },
    { kind: "lead", made: told(171), sent: told(171), read: told(160) },
    { kind: "friend_joined", made: told(41), sent: told(40), read: told(33) },
  ];
  const all = (key: "made" | "sent" | "read") => kinds.reduce((n, k) => n + k[key], 0);
  return {
    generated_at: new Date().toISOString(),
    days,
    pages: {
      gyms: live.filter((b) => b.kind === "gym").length,
      trainers: live.filter((b) => b.kind === "trainer").length,
      views,
      contacts: share(0.12),
      enquiries: share(0.04),
      before: days === 365 ? null : { views: sum(days, days), contacts: Math.round(sum(days, days) * 0.11), enquiries: Math.round(sum(days, days) * 0.035) },
      daily,
      sources: [
        { source: "instagram", views: share(0.46), enquiries: share(0.02) },
        { source: "whatsapp", views: share(0.21), enquiries: share(0.011) },
        { source: "qr", views: share(0.13), enquiries: share(0.004) },
        { source: "google", views: share(0.09), enquiries: share(0.003) },
        { source: "direct", views: share(0.08), enquiries: share(0.001) },
        { source: "discover", views: share(0.03), enquiries: share(0.001) },
      ],
      leads: share(0.04),
      leads_won: share(0.011),
      top,
    },
    invites: {
      kinds: [
        { kind: "friend", opened: often(412), used: often(41) },
        { kind: "business", opened: often(980), used: often(367) },
        { kind: "member", opened: often(155), used: often(118) },
        { kind: "community", opened: often(260), used: often(97) },
      ],
      asked: often(52),
      accepted: often(44),
      waiting: 5,
    },
    friends: { on: true, joined: often(41), active: often(26), bought: often(9), inviters: often(29), days_given: often(1354), new_customers: deps.newCustomers(days) },
    notifications: {
      on: true, kept_days: kept, phones: 1612, people: 1507, made: all("made"), sent: all("sent"), read: all("read"), failed: told(11), late: told(6), kinds,
    },
    health: { connected: 436, new: often(188), fresh: 391, workouts: often(2140) },
  };
}

const TITLES: Readonly<Record<ProblemKind, Record<ProblemApp, string>>> = {
  payment: { ios: "Buying a subscription does not work for somebody", web: "Buying a subscription does not work for somebody" },
  crash: { ios: "MTDRB Go closes by itself", web: "The website stops by itself" },
  screen: { ios: "A page in MTDRB Go does not open", web: "A page of the website does not open" },
  error: { ios: "Something in MTDRB Go keeps failing", web: "Something on the website keeps failing" },
};

/** Today and yesterday, as the database counts what is urgent. */
const lately = (p: AppProblem) => p.days.slice(-2).reduce((a, b) => a + b, 0);

/** The Needs you items problems give: at once when somebody could not buy, urgent from 5 reports when the app closed or a page did not open, from 10 otherwise. */
export function mockProblemItems(deps: LoopsDeps): Array<Pick<TodayItem, "key" | "urgency" | "kind" | "title" | "detail" | "since">> {
  return world(deps)
    .problems.filter((p) => p.status === "open" && lately(p) >= (p.kind === "error" ? 10 : 1))
    .map((p) => {
      const n = lately(p);
      const title = TITLES[p.kind][p.app];
      return {
        key: `crash:${p.id}`,
        urgency: p.kind === "payment" || (p.kind !== "error" && n >= 5) ? ("urgent" as const) : ("today" as const),
        kind: "crash" as const,
        title: p.screen ? `${title}: ${p.screen}` : title,
        detail: `${n} report${n === 1 ? "" : "s"} today and yesterday, newest version ${p.last_version ?? "unknown"}. ${p.message}`,
        since: p.first_seen_at,
      };
    });
}

export function mockProblemCounts(deps: LoopsDeps): NonNullable<TodayHealth["problems"]> {
  const all = world(deps).problems;
  const open = all.filter((p) => p.status === "open");
  const week = (rows: AppProblem[]) => rows.reduce((n, p) => n + p.reports_7d, 0);
  return {
    open: open.length,
    new_7d: open.filter((p) => Date.parse(p.first_seen_at) > Date.now() - 7 * DAY).length,
    reports_7d: week(all),
    stopped_7d: week(all.filter((p) => p.kind === "crash" || p.kind === "screen")),
  };
}

export function mockPlatformLoops(name: string, args: Record<string, unknown>, deps: LoopsDeps): MockResult | null {
  switch (name) {
    case "platform_loops": {
      const days = Number(args.p_days);
      if (![7, 30, 90, 365].includes(days)) return fail("Choose 7, 30, 90 or 365 days");
      return ok(loops(world(deps), deps, days as RangeDays));
    }

    case "platform_app_problems": {
      const w = world(deps);
      const status = String(args.p_status ?? "open") as ProblemStatus;
      const app = args.p_app ?? null;
      if (!["open", "fixed", "ignored"].includes(status) || (app !== null && app !== "ios" && app !== "web")) return fail("Unknown filter");
      const mine = w.problems.filter((p) => app === null || p.app === app);
      const how = (s: ProblemStatus) => mine.filter((p) => p.status === s).length;
      const worst = { payment: 0, crash: 1, screen: 2, error: 3 } as const;
      const rows = mine
        .filter((p) => p.status === status)
        .sort((a, b) => (status !== "open" ? (b.closed_at ?? "").localeCompare(a.closed_at ?? "") : 0) || worst[a.kind] - worst[b.kind] || b.reports_7d - a.reports_7d);
      const limit = Math.min(Math.max(Number(args.p_limit ?? 25), 1), 100);
      const offset = Math.max(Number(args.p_offset ?? 0), 0);
      return ok({
        generated_at: new Date().toISOString(),
        counts: { open: how("open"), fixed: how("fixed"), ignored: how("ignored") },
        total: rows.length,
        versions: [{ version: "1.0.0 (15)", phones: 1204 }, { version: "1.0.0 (14)", phones: 311 }, { version: "1.0.0 (13)", phones: 58 }],
        rows: rows.slice(offset, offset + limit).map((p) => ({ ...p, days: [...p.days] })),
      });
    }

    case "platform_app_problem_set": {
      const p = world(deps).problems.find((x) => x.id === args.p_id);
      const status = args.p_status as ProblemStatus;
      if (!["open", "fixed", "ignored"].includes(status)) return fail("Unknown status");
      if (!p) return fail("Problem not found", "P0002");
      if (p.status === status) return ok(null);
      deps.logAudit("set_problem", null, { id: p.id, app: p.app, message: p.message.slice(0, 120), from: p.status, to: status });
      Object.assign(p, {
        status, closed_at: status === "open" ? null : new Date().toISOString(), came_back_at: null,
        closed_version: status === "fixed" ? (p.app === "ios" ? "1.0.0 (15)" : "2026.12.20.1108") : null,
      });
      return ok(null);
    }

    case "platform_page": {
      const id = String(args.p_tenant_id);
      if (!deps.businesses.some((b) => b.id === id)) return fail("Tenant not found", "P0002");
      return ok(pageOf(world(deps), deps, id));
    }

    case "platform_page_rename": {
      const bad = badReason(args);
      if (bad) return bad;
      const w = world(deps);
      const id = String(args.p_tenant_id);
      const handle = String(args.p_handle ?? "").trim().toLowerCase();
      if (!deps.businesses.some((b) => b.id === id)) return fail("Tenant not found", "P0002");
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(handle) || handle.length < 3 || handle.length > 30) return fail("Use 3 to 30 letters (a to z), numbers and dashes");
      const owned = w.names.find((n) => n.handle === handle);
      if (owned && owned.tenant_id !== id) return fail("Another business has this name. Take it away there first.", "23505");
      if (!owned && /^mtdrb/.test(handle)) return fail("This name is kept for MTDRB itself");
      const old = w.names.find((n) => n.tenant_id === id && n.is_current);
      if (old?.handle !== handle) {
        if (old) old.is_current = false;
        if (owned) owned.is_current = true;
        else w.names.push({ handle, tenant_id: id, is_current: true, created_at: new Date().toISOString() });
        w.held = w.held.filter((h) => h.handle !== handle);
        deps.logAudit("page_rename", id, { from: old?.handle ?? null, to: handle, reason: String(args.p_reason).trim() });
      }
      return ok(pageOf(w, deps, id));
    }

    case "platform_page_name_take": {
      const bad = badReason(args);
      if (bad) return bad;
      const w = world(deps);
      const at = w.names.findIndex((n) => n.handle === args.p_handle);
      if (at < 0) return fail("No business has this name", "P0002");
      const [taken] = w.names.splice(at, 1);
      const reason = String(args.p_reason).trim();
      w.held.unshift({ handle: taken.handle, tenant_id: taken.tenant_id, reason, created_at: new Date().toISOString() });
      if (taken.is_current) {
        const next = w.names.filter((n) => n.tenant_id === taken.tenant_id).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
        if (next) next.is_current = true;
        else w.names.push({ handle: `${taken.handle.slice(0, 26)}-go`, tenant_id: taken.tenant_id, is_current: true, created_at: new Date().toISOString() });
      }
      deps.logAudit("page_name_take", taken.tenant_id, { name: taken.handle, reason, now: w.names.find((n) => n.tenant_id === taken.tenant_id && n.is_current)?.handle ?? null });
      return ok(pageOf(w, deps, taken.tenant_id));
    }

    case "platform_page_name_free": {
      const bad = badReason(args);
      if (bad) return bad;
      const w = world(deps);
      const held = w.held.find((h) => h.handle === args.p_handle);
      if (!held) return fail("This name is not held", "P0002");
      w.held = w.held.filter((h) => h !== held);
      deps.logAudit("page_name_free", held.tenant_id, { name: held.handle, reason: String(args.p_reason).trim() });
      return ok(null);
    }

    case "platform_page_names_held":
      return ok(
        world(deps).held.map((h) => ({ handle: h.handle, tenant_id: h.tenant_id, business: deps.businesses.find((b) => b.id === h.tenant_id)?.name ?? null, reason: h.reason, created_at: h.created_at })),
      );

    default:
      return null;
  }
}
