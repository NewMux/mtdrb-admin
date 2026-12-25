// Reads what a person bought from RevenueCat, whichever kind of secret key the project
// has. Kept free of Deno imports so every branch is unit-tested (revenuecat.test.ts).
//
// RevenueCat has two REST APIs, and a secret key works in only one of them. New projects
// are given version 2 keys, which version 1 refuses, so version 2 is asked first:
//   GET /v2/projects                                    which project the key is for (once)
//   GET /v2/projects/{p}/customers/{id}/subscriptions   what they subscribed to
//   GET /v2/projects/{p}/products/{id}                  a product's App Store id (kept)
//   GET /v2/projects/{p}/customers/{id}/active_entitlements   only when Apple's billing
//                                                       grace period is running: its end
// An older project's version 1 key is refused there, and GET /v1/subscribers/{id} is
// asked instead.
//
// Either way the answer is version 1's subscriber, which is what handler.ts reads, so the
// rules about trials, grace periods and refunds are written once, there.
//
// Two things to keep:
//   * `gives_access` decides whether a version 2 subscription is open. RevenueCat says to
//     go by it and not by the status, and version 2 has no other sign of a refund.
//   * Test purchases (TestFlight, App Review) are only sure to be in an answer when they
//     are asked for by name, in both versions. So they are: App Review buys that way, and
//     has to see its plan open. A real purchase that is open always comes before one.
//
// The shapes come from RevenueCat's published OpenAPI description. Every field is read
// defensively, and something that can't be read is never taken for "bought nothing".

import { isAnnualProduct, planForProduct, type BillingPlan } from "../_shared/billing-plan.ts";
import type { FetchSubscriber } from "./handler.ts";

export interface RevenueCatOptions {
  /** REVENUECAT_SECRET_API_KEY. */
  key: string | null;
  /** REVENUECAT_PROJECT_ID: only needed when the key can see more than one project. */
  projectId: string | null;
  /** The name each plan's entitlement has in RevenueCat. */
  entitlements: Record<NonNullable<BillingPlan["plan"]>, string>;
  /** Whether test purchases count (REVENUECAT_ACCEPT_SANDBOX). */
  acceptSandbox: boolean;
  fetch(url: string, init: RequestInit): Promise<Response>;
  wait(ms: number): Promise<void>;
  now(): Date;
  log(message: string, detail?: unknown): void;
}

export interface RevenueCat {
  /** What this person bought, as version 1's subscriber. */
  fetchSubscriber(appUserId: string): Promise<FetchSubscriber>;
  /** What is still missing for a purchase to open its plan, in plain words; null when nothing is. */
  checkSetup(): Promise<string | null>;
}

type Json = Record<string, unknown>;
type Failure = { ok: false; status: number; reason: string | null };
type Answer = { ok: true; body: Json } | Failure;
type Listed = { ok: true; items: Json[] } | Failure;

const API = "https://api.revenuecat.com";
const TIMEOUT_MS = 8_000;
/** Worth asking once more: busy, locked while a receipt is read, or not reached. */
const PASSING = new Set([0, 409, 423, 429, 500, 502, 503, 504]);
const REFUSED = new Set([401, 403]);
const MAX_PAGES = 10;
/** Apple's shortest billing grace period: how long something open stays open when its end isn't told. */
const SHORTEST_GRACE_MS = 3 * 86_400_000;
/** A period longer than this is a year's. */
const HALF_YEAR_MS = 180 * 86_400_000;

// What to do comes first in a message: the owner console shows the first 200 characters.
const NEW_KEY =
  "Make a new secret key in RevenueCat: version V2, with Customer information and Project configuration on read only. Save it as REVENUECAT_SECRET_API_KEY.";
const NO_KEY = "REVENUECAT_SECRET_API_KEY is not set. It is a RevenueCat key of version V2, with Customer information and Project configuration on read only.";

/** The offering each plan is sold from in the app (mtdrb-go, shared/launch.ts). The trainer's is the current one. */
const OFFERINGS: RevenueCatOptions["entitlements"] = { trainer_pro: "", gym: "gym", tracking: "tracking" };

const record = (value: unknown): Json | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
const records = (value: unknown): Json[] => (Array.isArray(value) ? value.map(record).filter((item): item is Json => item !== null) : []);
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
/** A time version 2 gives in milliseconds. */
const ms = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 8.64e15 ? value : null);
const iso = (value: number | null): string | null => (value === null ? null : new Date(value).toISOString());

/** One subscription of version 2's list. */
interface Bought {
  raw: Json;
  /** RevenueCat's id of each entitlement it is attached to, by name. */
  entitlements: Map<string, string | null>;
  opens: boolean;
  sandbox: boolean;
  /** The end of the last period paid for (or of the trial). */
  ends: number | null;
}

function bought(raw: Json): Bought {
  const entitlements = new Map<string, string | null>();
  for (const item of records(record(raw.entitlements)?.items)) {
    const name = text(item.lookup_key);
    if (name) entitlements.set(name, text(item.id));
  }
  // They differ when Apple has already charged for the next period: `ends_at` is its end.
  const ends = [ms(raw.current_period_ends_at), ms(raw.ends_at)].filter((end): end is number => end !== null);
  return {
    raw,
    entitlements,
    opens: raw.gives_access === true,
    // Only what is said to be a real purchase counts as one. RevenueCat's own Test Store never is.
    sandbox: text(raw.environment)?.toLowerCase() !== "production" || text(raw.store) === "test_store",
    ends: ends.length > 0 ? Math.max(...ends) : null,
  };
}

/** What is open comes first, then what was really bought, then what ends last. */
const better = (a: Bought, b: Bought): number =>
  Number(b.opens) - Number(a.opens) || Number(a.sandbox) - Number(b.sandbox) || (b.ends ?? 0) - (a.ends ?? 0);

/** Open, though the dates say it is over: a grace period, or a renewal that is on its way. */
const openPastItsEnd = (item: Bought, at: number): boolean => item.opens && (item.ends === null || item.ends <= at);

/** One version 2 subscription in version 1's words. */
function asVersion1(item: Bought, productId: string, graceEnds: number | null, at: number): { entitlement: Json; subscription: Json } {
  const { raw } = item;
  const status = text(raw.status);
  const failing = status === "in_grace_period" || status === "in_billing_retry";
  const renewal = text(raw.auto_renewal_status);

  let expires = item.ends ?? at;
  let grace: number | null = null;
  if (openPastItsEnd(item, at)) {
    const until = graceEnds !== null && graceEnds > at ? graceEnds : at + SHORTEST_GRACE_MS;
    if (failing) grace = until;
    else expires = until;
  }

  // Version 1 keeps saying "trial" until a payment comes in, and so does this: a trial that
  // ended, or whose first payment is failing, was never paid for (platform_never_paid).
  const revenue = record(raw.total_revenue_in_usd)?.gross;
  const neverPaid = renewal !== "has_already_renewed" && (status === "trialing" || (status !== "active" && revenue === 0));

  const dates = {
    purchase_date: iso(ms(raw.current_period_starts_at)),
    expires_date: iso(expires),
    grace_period_expires_date: iso(grace),
  };
  return {
    entitlement: { product_identifier: productId, ...dates },
    subscription: {
      ...dates,
      store: text(raw.store) ?? "app_store",
      is_sandbox: item.sandbox,
      period_type: neverPaid ? "trial" : "normal",
      billing_issues_detected_at: failing ? iso(at) : null,
      unsubscribe_detected_at: renewal === "will_not_renew" ? iso(at) : null,
      // Taken back before the period was over: refunded, as far as anyone's access goes.
      refunded_at: !item.opens && expires > at ? iso(at) : null,
      // Version 2 gives no price here. Nothing needs it: the owner console's money comes
      // from the webhook's events and from each plan's own price.
    },
  };
}

export function revenueCat(options: RevenueCatOptions): RevenueCat {
  /** Which version the key works in, and its project. Kept for as long as this copy of the function runs. */
  let home: { version: 1 } | { version: 2; projectId: string; sure: boolean } | null = null;
  const productIds = new Map<string, string>();
  const names = Object.values(options.entitlements);

  async function once(path: string, headers: Record<string, string>): Promise<Answer & { after?: number }> {
    try {
      const response = await options.fetch(`${API}${path}`, {
        headers: { Authorization: `Bearer ${options.key}`, Accept: "application/json", ...headers },
        // Never on to another address with the key.
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = record(await response.json().catch(() => null));
      if (response.ok) return body ? { ok: true, body } : { ok: false, status: 0, reason: "the answer could not be read" };
      const after = Number(response.headers.get("Retry-After"));
      return {
        ok: false,
        status: response.status,
        reason: text(body?.message)?.slice(0, 160) ?? null,
        after: Number.isFinite(after) && after > 0 ? after * 1000 : undefined,
      };
    } catch {
      return { ok: false, status: 0, reason: null };
    }
  }

  async function get(path: string, headers: Record<string, string> = {}): Promise<Answer> {
    const first = await once(path, headers);
    if (first.ok || !PASSING.has(first.status)) return first;
    await options.wait(Math.min(first.after ?? 1_000, 3_000));
    return once(path, headers);
  }

  /** Every page of a list. */
  async function list(path: string): Promise<Listed> {
    const items: Json[] = [];
    let next: string | null = path;
    for (let page = 0; next !== null && page < MAX_PAGES; page += 1) {
      const answer: Answer = await get(next);
      if (!answer.ok) return answer;
      items.push(...records(answer.body.items));
      next = nextPage(answer.body.next_page);
    }
    return { ok: true, items };
  }

  const said = ({ status, reason }: Failure): string =>
    status === 0
      ? `RevenueCat could not be reached${reason ? `: ${reason}` : ""}.`
      : `RevenueCat answered ${status}${reason ? `: ${reason.replace(/\.+$/, "")}` : ""}.`;
  const why = (failure: Failure): string => (REFUSED.has(failure.status) ? `${NEW_KEY} ${said(failure)}` : said(failure));
  const failed = (failure: Failure): FetchSubscriber => ({ ok: false, status: failure.status, message: why(failure) });

  /** The project the key is for: the one set by hand, or the only one the key can see. */
  async function findProject(): Promise<{ ok: true; projectId: string; sure: boolean } | (Failure & { message: string })> {
    if (options.projectId) return { ok: true, projectId: options.projectId, sure: false };
    const projects = await list("/v2/projects?limit=20");
    if (!projects.ok) return { ...projects, message: why(projects) };
    const found = projects.items.flatMap((project) => {
      const id = text(project.id);
      return id ? [{ id, name: text(project.name) ?? id }] : [];
    });
    if (found.length === 1) return { ok: true, projectId: found[0].id, sure: true };
    const which = found.map(({ id, name }) => `${name.slice(0, 40)} is ${id}`).slice(0, 5).join(", ");
    return {
      ok: false,
      status: 404,
      reason: null,
      message:
        found.length === 0
          ? `${NEW_KEY} RevenueCat shows this one no project.`
          : `Save the right project as REVENUECAT_PROJECT_ID: this RevenueCat key can see ${found.length} (${which}).`,
    };
  }

  /** Whether the project is there. A person nobody has heard of and a wrong project both answer 404. */
  async function projectIsThere(): Promise<boolean> {
    if (home?.version !== 2) return false;
    if (!home.sure) home.sure = (await get(`${projectPath(home.projectId)}/products?limit=1`)).ok;
    return home.sure;
  }

  /** The App Store's id of what was bought, such as mtdrb_gym_annual. */
  async function productOf(item: Bought, projectId: string, entitlement: string): Promise<string> {
    const id = text(item.raw.product_id);
    if (!id) return `rc_promo_${entitlement}`; // given away in RevenueCat, which has no product
    const known = productIds.get(id);
    if (known) return known;
    const answer = await get(`${projectPath(projectId)}/products/${encodeURIComponent(id)}`);
    const name = answer.ok ? text(answer.body.store_identifier) : null;
    if (name) {
      productIds.set(id, name);
      return name;
    }
    // A plan that was paid for opens without its product's name; the next sync brings it.
    options.log("could not read a product's name from RevenueCat", answer.ok ? `${id} has no store identifier.` : said(answer));
    const starts = ms(item.raw.current_period_starts_at);
    return starts !== null && item.ends !== null && item.ends - starts > HALF_YEAR_MS ? `${id}_annual` : id;
  }

  /** When Apple's billing grace period ends, which version 2 only says on the entitlement. */
  async function graceEnd(customer: string, entitlementId: string | null): Promise<number | null> {
    const active = await list(`${customer}/active_entitlements?limit=100`);
    if (!active.ok) return null;
    const ends = active.items.filter((item) => text(item.entitlement_id) === entitlementId).map((item) => ms(item.expires_at));
    return ends.reduce<number | null>((last, end) => (end !== null && (last === null || end > last) ? end : last), null);
  }

  async function version2(projectId: string, appUserId: string): Promise<FetchSubscriber> {
    const customer = `${projectPath(projectId)}/customers/${encodeURIComponent(appUserId)}`;
    const at = options.now().getTime();
    const found: Bought[] = [];
    const ours = (item: Bought): boolean => names.some((name) => item.entitlements.has(name));
    for (const environment of options.acceptSandbox ? ["production", "sandbox"] : ["production"]) {
      const answer = await list(`${customer}/subscriptions?environment=${environment}&limit=100`);
      if (answer.ok) found.push(...answer.items.map(bought).filter((item) => options.acceptSandbox || !item.sandbox));
      else if (answer.status === 404) {
        if (!(await projectIsThere())) {
          return { ok: false, status: 404, message: "RevenueCat has no project with the id in REVENUECAT_PROJECT_ID, or the key is for another one." };
        }
      } else if (!found.some((item) => item.opens && ours(item))) return failed(answer); // a real plan never waits for the tests
    }

    const subscriber: { entitlements: Json; subscriptions: Json } = { entitlements: {}, subscriptions: {} };
    for (const name of names) {
      const [best] = found.filter((item) => item.entitlements.has(name)).sort(better);
      if (!best) continue;
      const productId = await productOf(best, projectId, name);
      const grace = openPastItsEnd(best, at) ? await graceEnd(customer, best.entitlements.get(name) ?? null) : null;
      const { entitlement, subscription } = asVersion1(best, productId, grace, at);
      subscriber.entitlements[name] = entitlement;
      subscriber.subscriptions[productId] = subscription;
    }

    // Somebody paid, and nothing opened: a product was left out of its entitlement.
    for (const item of found) {
      if (!item.opens || ours(item)) continue;
      options.log("a purchase opens nothing", `In RevenueCat, attach ${await productOf(item, projectId, "none")} to its entitlement (${names.join(", ")}).`);
    }
    return { ok: true, subscriber: { subscriber } };
  }

  /** Whether version 1's answer has any of our plans open. */
  function opensSomething(body: Json): boolean {
    const at = options.now().getTime();
    const held = record(record(body.subscriber)?.entitlements);
    return names.some((name) => {
      const entitlement = record(held?.[name]);
      if (!entitlement) return false;
      if (entitlement.expires_date === null) return true;
      return [entitlement.expires_date, entitlement.grace_period_expires_date].some((date) => Date.parse(text(date) ?? "") > at);
    });
  }

  async function version1(appUserId: string): Promise<{ ok: true; subscriber: Json } | Failure> {
    const path = `/v1/subscribers/${encodeURIComponent(appUserId)}`;
    const real = await get(path);
    if (!real.ok) return real;
    if (!options.acceptSandbox || opensSomething(real.body)) return { ok: true, subscriber: real.body };
    const test = await get(path, { "X-Is-Sandbox": "true" });
    return { ok: true, subscriber: test.ok && opensSomething(test.body) ? test.body : real.body };
  }

  return {
    async fetchSubscriber(appUserId) {
      if (!options.key) return { ok: false, status: 500, message: NO_KEY };
      if (home === null) {
        const project = await findProject();
        if (project.ok) home = { version: 2, projectId: project.projectId, sure: project.sure };
        else if (!REFUSED.has(project.status)) return { ok: false, status: project.status, message: project.message };
        else {
          // Refused by version 2: an older project's version 1 key, or no good at all.
          const old = await version1(appUserId);
          if (old.ok) home = { version: 1 };
          return old.ok ? old : failed(old);
        }
      }
      if (home.version === 2) return version2(home.projectId, appUserId);
      const old = await version1(appUserId);
      return old.ok ? old : failed(old);
    },

    async checkSetup() {
      if (!options.key) return NO_KEY;
      if (home?.version === 1) return null; // version 1 can't show how the project is set up
      const project = await findProject();
      if (!project.ok) return project.message;
      const path = projectPath(project.projectId);
      const [apps, entitlements, offerings] = await Promise.all([
        list(`${path}/apps?limit=100`),
        list(`${path}/entitlements?limit=100&expand=items.product`),
        list(`${path}/offerings?limit=100&expand=items.package&expand=items.package.product`),
      ]);
      for (const answer of [apps, entitlements, offerings]) {
        if (!answer.ok) return answer.status === 404 ? `Check REVENUECAT_PROJECT_ID. ${said(answer)}` : why(answer);
      }
      const active = (answer: Listed): Json[] => (answer.ok ? answer.items.filter((item) => item.state !== "inactive") : []);

      const appStore = active(apps).filter((app) => app.type === "app_store");
      if (appStore.length === 0) return "There is no App Store app in RevenueCat.";
      const missing: string[] = [];
      if (!appStore.some((app) => record(app.app_store)?.subscription_key_configured === true)) {
        missing.push("The App Store app has no in-app purchase key.");
      }

      /** A product by the month and one by the year, of this plan and no other. Those of RevenueCat's practice store sell nothing. */
      const appIds = new Set(appStore.map((app) => text(app.id)));
      const check = (where: string, plan: string, products: Json[]) => {
        const ids = products
          .filter((product) => product.state !== "inactive" && appIds.has(text(product.app_id)))
          .map((product) => text(product.store_identifier) ?? "");
        const own = ids.filter((id) => planForProduct(id).plan === plan);
        if (own.every(isAnnualProduct)) missing.push(`${where} has no monthly App Store product.`);
        if (!own.some(isAnnualProduct)) missing.push(`${where} has no yearly App Store product.`);
        for (const id of ids) if (planForProduct(id).plan && !own.includes(id)) missing.push(`${where} has ${id}, which is another plan's.`);
      };
      for (const plan of ["trainer_pro", "gym", "tracking"] as const) {
        const name = options.entitlements[plan];
        const entitlement = active(entitlements).find((item) => text(item.lookup_key) === name);
        if (entitlement) check(`Entitlement ${name}`, plan, records(record(entitlement.products)?.items));
        else missing.push(`There is no entitlement named ${name}.`);

        const sold = OFFERINGS[plan];
        const offering = active(offerings).find((item) => (sold ? text(item.lookup_key) === sold : item.is_current === true));
        const packages = records(record(offering?.packages)?.items);
        const products = packages.flatMap((item) => records(records(record(item.products)?.items).map((link) => link.product)));
        if (offering) check(sold ? `Offering ${sold}` : "The current offering", plan, products);
        else missing.push(sold ? `There is no offering named ${sold}.` : "There is no current offering.");
      }
      return missing.length > 0 ? missing.join(" ") : null;
    },
  };
}

const projectPath = (projectId: string): string => `/v2/projects/${encodeURIComponent(projectId)}`;

/** The path of a list's next page, only on RevenueCat's own address: the key goes nowhere else. */
function nextPage(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  try {
    const url = new URL(raw, API);
    return url.origin === API && url.pathname.startsWith("/v2/") ? `${url.pathname}${url.search}` : null;
  } catch {
    return null;
  }
}
