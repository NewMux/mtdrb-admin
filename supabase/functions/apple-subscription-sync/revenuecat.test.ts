import { describe, expect, it, vi } from "vitest";
import { desiredSubscription, desiredTracking, rowIsLive } from "./handler";
import { revenueCat, type RevenueCatOptions } from "./revenuecat";

const NOW = new Date("2026-12-25T12:00:00Z");
const USER = "11111111-2222-4333-8444-555555555555";
const DAY = 86_400_000;
const inDays = (days: number) => NOW.getTime() + days * DAY;
const date = (days: number) => new Date(inDays(days)).toISOString();
const KEY = "sk_example";
const APP = "appstore1";
const PRODUCTS: Record<string, string> = {
  prodtrainermonth: "mtdrb_go_pro_month",
  prodtraineryear: "mtdrb_go_pro_annual",
  prodgymmonth: "mtdrb_gym_month",
  prodgymyear: "mtdrb_gym_annual",
  prodtrackmonth: "mtdrb_tracking_month",
  prodtrackyear: "mtdrb_tracking_annual",
};
const ATTACHED: Record<string, string[]> = {
  pro: ["prodtrainermonth", "prodtraineryear"],
  gym: ["prodgymmonth", "prodgymyear"],
  tracking: ["prodtrackmonth", "prodtrackyear"],
};

type Json = Record<string, unknown>;
type Reply = { status: number; body?: unknown; headers?: Record<string, string> };

const page = (items: Json[], next: string | null = null) => ({ object: "list", items, next_page: next, url: "/v2/list" });
const product = (storeId: string, more: Json = {}): Json => ({ object: "product", state: "active", id: `prod${storeId}`, store_identifier: storeId, type: "subscription", app_id: APP, ...more });
const entitlement = (name: string, products: Json[], more: Json = {}): Json => ({ object: "entitlement", state: "active", id: `entl${name}`, lookup_key: name, display_name: name, products: page(products), ...more });
/** As RevenueCat gives it with its packages and their products: a package for each product. */
const offering = (name: string, products: Json[], more: Json = {}): Json => ({
  object: "offering",
  state: "active",
  id: `ofrng${name}`,
  lookup_key: name,
  is_current: false,
  packages: page(products.map((item, index) => ({ object: "package", id: `pkge${index}`, lookup_key: index ? "$rc_annual" : "$rc_monthly", products: page([{ product: item, eligibility_criteria: "all" }]) }))),
  ...more,
});
const soldAs = (name: string): Json[] => ATTACHED[name].map((id) => product(PRODUCTS[id]));
/** A project set up as release-checklist.md says. */
const READY = {
  apps: [
    { object: "app", id: "apptest1", name: "Test Store", type: "test_store" },
    { object: "app", id: APP, name: "MTDRB Go", type: "app_store", app_store: { bundle_id: "com.example", app_store_connect_api_key_configured: false, subscription_key_configured: true } },
  ] as Json[],
  entitlements: ["pro", "gym", "tracking"].map((name) => entitlement(name, soldAs(name))),
  offerings: [offering("default", soldAs("pro"), { is_current: true }), offering("gym", soldAs("gym")), offering("tracking", soldAs("tracking"))],
};

/** A version 2 subscription: a paid month in the middle of its period, unless told otherwise. */
const subscription = (entitlement: string | null, more: Json = {}): Json => ({
  object: "subscription",
  id: "sub1a2b3c4d5e",
  customer_id: USER,
  original_customer_id: USER,
  product_id: entitlement ? ATTACHED[entitlement][0] : "prodgymmonth",
  starts_at: inDays(-45),
  current_period_starts_at: inDays(-15),
  current_period_ends_at: inDays(15),
  ends_at: inDays(15),
  gives_access: true,
  pending_payment: false,
  auto_renewal_status: "will_renew",
  status: "active",
  total_revenue_in_usd: { currency: "USD", gross: 25.98, commission: 3.9, tax: 0, proceeds: 22.08 },
  presented_offering_id: null,
  entitlements: page(entitlement ? [{ object: "entitlement", state: "active", id: `entl${entitlement}`, lookup_key: entitlement, display_name: entitlement }] : []),
  environment: "production",
  store: "app_store",
  store_subscription_identifier: "2000000000000001",
  ownership: "purchased",
  management_url: null,
  ...more,
});

/** RevenueCat, scripted: a path answers what is written here, or as a project set up properly would. */
function project(script: Record<string, Reply | Reply[]> = {}, options: Partial<RevenueCatOptions> = {}) {
  const asked: string[] = [];
  const headers: Record<string, string>[] = [];
  const answer = (path: string, sent: Record<string, string>): Reply => {
    const written = script[sent["X-Is-Sandbox"] ? `${path} (test purchases)` : path];
    if (Array.isArray(written)) return written.length > 1 ? written.shift()! : written[0];
    if (written) return written;
    const [where] = path.split("?");
    if (where === "/v2/projects") return { status: 200, body: page([{ object: "project", id: "proj1", name: "MTDRB Go", created_at: 1 }]) };
    if (/^\/v2\/projects\/proj1\/customers\/[^/]+\/(subscriptions|active_entitlements)$/.test(where)) return { status: 200, body: page([]) };
    if (where === "/v2/projects/proj1/apps") return { status: 200, body: page(READY.apps) };
    if (where === "/v2/projects/proj1/entitlements") return { status: 200, body: page(READY.entitlements) };
    if (where === "/v2/projects/proj1/offerings") return { status: 200, body: page(READY.offerings) };
    const asking = /\/v2\/projects\/proj1\/products\/(\w+)$/.exec(where)?.[1];
    if (asking && PRODUCTS[asking]) return { status: 200, body: product(PRODUCTS[asking], { id: asking }) };
    if (where === "/v2/projects/proj1/products") return { status: 200, body: page([]) };
    return { status: 404, body: { object: "error", type: "resource_missing", message: "Not found.", retryable: false } };
  };
  const log = vi.fn();
  const wait = vi.fn(async () => undefined);
  const reader = revenueCat({
    key: KEY,
    projectId: null,
    entitlements: { trainer_pro: "pro", gym: "gym", tracking: "tracking" },
    acceptSandbox: true,
    fetch: async (url, init) => {
      const { origin, pathname, search } = new URL(url);
      expect(origin).toBe("https://api.revenuecat.com");
      const sent = init.headers as Record<string, string>;
      expect(sent.Authorization).toBe(`Bearer ${KEY}`);
      asked.push(`${pathname}${search}`);
      headers.push(sent);
      const { status, body, headers: given } = answer(`${pathname}${search}`, sent);
      return new Response(body === undefined ? "" : JSON.stringify(body), { status, headers: given });
    },
    wait,
    now: () => NOW,
    log,
    ...options,
  });
  return { reader, asked, headers, log, wait };
}

const REAL = `/v2/projects/proj1/customers/${USER}/subscriptions?environment=production&limit=100`;
const TEST = `/v2/projects/proj1/customers/${USER}/subscriptions?environment=sandbox&limit=100`;
const ACTIVE = `/v2/projects/proj1/customers/${USER}/active_entitlements?limit=100`;
const OLD = `/v1/subscribers/${USER}`;
const REFUSED: Reply = { status: 403, body: { object: "error", type: "authorization_error", message: "This key can't be used with this API version." } };

/** What the database would be told about this person, by the same rules as ever. */
async function read(reader: ReturnType<typeof project>["reader"]) {
  const fetched = await reader.fetchSubscriber(USER);
  if (!fetched.ok) throw new Error(fetched.message);
  return {
    trainer: desiredSubscription(fetched.subscriber, "pro", USER, NOW, "trainer"),
    gym: desiredSubscription(fetched.subscriber, "gym", USER, NOW, "gym"),
    tracker: desiredTracking(fetched.subscriber, "tracking", NOW),
  };
}
const holding = (...items: Json[]) => project({ [REAL]: { status: 200, body: page(items) } });

describe("a version 2 key", () => {
  it("opens a paid plan until the end of its period, by its App Store product", async () => {
    const { trainer, gym, tracker } = await read(holding(subscription("gym", { product_id: "prodgymyear", current_period_ends_at: inDays(300), ends_at: inDays(300) })).reader);
    expect(gym).toMatchObject({
      status: "active",
      plan_tier: "pro",
      payment_provider: "apple",
      current_period_end: date(300),
      cancel_at: null,
      metadata: { product_id: "mtdrb_gym_annual", billing_period: "year", plan: "gym", period_type: "normal", sandbox: false, store: "app_store" },
    });
    expect(trainer).toBeNull();
    expect(tracker).toBeNull();
  });

  it("opens the free trial as one that was not paid for", async () => {
    const trial = { status: "trialing", current_period_starts_at: inDays(-2), current_period_ends_at: inDays(5), ends_at: inDays(5), total_revenue_in_usd: { currency: "USD", gross: 0 } };
    const { trainer } = await read(holding(subscription("pro", trial)).reader);
    expect(trainer).toMatchObject({ status: "trialing", trial_end: date(5), cancel_at: null, metadata: { period_type: "trial", product_id: "mtdrb_go_pro_month" } });
    const { tracker } = await read(holding(subscription("tracking", { ...trial, auto_renewal_status: "will_not_renew" })).reader);
    expect(tracker).toEqual({
      status: "active",
      product_id: "mtdrb_tracking_month",
      store: "app_store",
      sandbox: false,
      purchased_at: date(-2),
      expires_at: date(5),
      billing_period: "month",
      is_trial: true,
      cancel_at: date(5),
    });
  });

  it("counts a trial as paid once Apple has charged for what comes after it", async () => {
    const { trainer } = await read(
      holding(subscription("pro", { status: "trialing", current_period_ends_at: inDays(0.5), ends_at: inDays(30.5), auto_renewal_status: "has_already_renewed" })).reader,
    );
    expect(trainer).toMatchObject({ status: "active", current_period_end: date(30.5), metadata: { period_type: "normal" } });
  });

  it("never counts a trial as paid when it lapses, or while its first payment is failing", async () => {
    const free = { current_period_ends_at: inDays(-1), ends_at: inDays(-1), total_revenue_in_usd: { currency: "USD", gross: 0 } };
    const lapsed = (await read(holding(subscription("pro", { ...free, status: "expired", gives_access: false })).reader)).trainer!;
    expect(lapsed).toMatchObject({ status: "expired", metadata: { period_type: "trial" } });
    const failing = (await read(holding(subscription("pro", { ...free, status: "in_grace_period" })).reader)).trainer!;
    expect(failing).toMatchObject({ status: "past_due", metadata: { period_type: "trial" } });
  });

  it("stays open to the end of what was paid for when renewal is off, and says when it ends", async () => {
    const { gym } = await read(holding(subscription("gym", { auto_renewal_status: "will_not_renew" })).reader);
    expect(gym).toMatchObject({ status: "active", current_period_end: date(15), cancel_at: date(15) });
  });

  it("stays open through Apple's grace period, to the end RevenueCat gives", async () => {
    const grace = { status: "in_grace_period", current_period_ends_at: inDays(-2), ends_at: inDays(-2) };
    const { reader, asked } = project({
      [REAL]: { status: 200, body: page([subscription("tracking", grace)]) },
      [ACTIVE]: { status: 200, body: page([{ entitlement_id: "entlother", expires_at: inDays(90) }, { entitlement_id: "entltracking", expires_at: inDays(14) }]) },
    });
    const { tracker } = await read(reader);
    expect(tracker).toMatchObject({ status: "active", expires_at: date(14), is_trial: false });
    expect(asked).toContain(ACTIVE);

    const gym = (await read(holding(subscription("gym", grace)).reader)).gym!;
    expect(gym).toMatchObject({ status: "past_due", current_period_end: date(-2), grace_until: date(3) });
    expect(rowIsLive(gym, NOW)).toBe(true);
  });

  it("goes by what RevenueCat says is open, not by the date: a renewal on its way, a refund, a payment being tried again", async () => {
    const renewing = (await read(holding(subscription("gym", { current_period_ends_at: inDays(-0.01), ends_at: inDays(-0.01) })).reader)).gym!;
    expect(renewing).toMatchObject({ status: "active", current_period_end: date(3) });

    const refunded = await read(holding(subscription("gym", { gives_access: false, status: "expired" }), subscription("tracking", { gives_access: false, status: "expired" })).reader);
    expect(refunded.gym).toMatchObject({ status: "cancelled" });
    expect(rowIsLive(refunded.gym!, NOW)).toBe(false);
    expect(refunded.tracker).toMatchObject({ status: "revoked" });

    const retrying = await read(holding(subscription("tracking", { gives_access: false, status: "in_billing_retry", current_period_ends_at: inDays(-20), ends_at: inDays(-20) })).reader);
    expect(retrying.tracker).toMatchObject({ status: "revoked", expires_at: date(-20) });
  });

  it("never takes a plan without an end for one that lasts for ever", async () => {
    const paused = await read(holding(subscription("gym", { gives_access: false, status: "paused", current_period_ends_at: null, ends_at: null })).reader);
    expect(paused.gym).toMatchObject({ status: "expired" });
    const given = await read(
      holding(subscription("gym", { product_id: null, store: "promotional", current_period_ends_at: null, ends_at: null })).reader,
    );
    expect(given.gym).toMatchObject({ status: "active", current_period_end: date(3), metadata: { product_id: "rc_promo_gym", store: "promotional" } });
  });

  it("asks which project the key is for once, and for a product's name once", async () => {
    const { reader, asked } = holding(subscription("gym"));
    await read(reader);
    await read(reader);
    expect(asked).toEqual(["/v2/projects?limit=20", REAL, TEST, "/v2/projects/proj1/products/prodgymmonth", REAL, TEST]);
  });

  it("chooses what is open over what has ended, then a real purchase over a test one, then the one that lasts", async () => {
    const ended = { gives_access: false, status: "expired", current_period_ends_at: inDays(-3), ends_at: inDays(-3) };
    const open = (days: number, more: Json = {}) => subscription("tracking", { product_id: "prodtrackyear", current_period_ends_at: inDays(days), ends_at: inDays(days), ...more });
    const { tracker } = await read(holding(subscription("tracking", ended), open(40), open(200, { environment: "sandbox" }), open(90)).reader);
    expect(tracker).toMatchObject({ status: "active", expires_at: date(90), sandbox: false, billing_period: "year" });
  });

  it("reads every page of a long list, and never takes the key to another address", async () => {
    const more = `/v2/projects/proj1/customers/${USER}/subscriptions?starting_after=sub1`;
    const { reader } = project({ [REAL]: { status: 200, body: page([], more) }, [more]: { status: 200, body: page([subscription("gym")]) } });
    expect((await read(reader)).gym).toMatchObject({ status: "active" });

    const elsewhere = project({ [REAL]: { status: 200, body: page([], "https://example.com/v2/projects") } });
    expect((await read(elsewhere.reader)).gym).toBeNull(); // the script refuses any other address
  });
});

describe("test purchases (TestFlight, App Review)", () => {
  const bought = { status: 200, body: page([subscription("pro", { environment: "sandbox" })]) };

  it("are asked for by name, and open the plan as a test, also for somebody with a real plan of another kind", async () => {
    const { trainer } = await read(project({ [TEST]: bought }).reader);
    expect(trainer).toMatchObject({ status: "active", metadata: { sandbox: true } });

    const both = await read(project({ [REAL]: { status: 200, body: page([subscription("tracking")]) }, [TEST]: bought }).reader);
    expect(both.trainer).toMatchObject({ status: "active", metadata: { sandbox: true } });
    expect(both.tracker).toMatchObject({ status: "active", sandbox: false });
  });

  it("never come before a real plan, or hold it up", async () => {
    const real = { status: 200, body: page([subscription("pro")]) };
    const longer = { status: 200, body: page([subscription("pro", { environment: "sandbox", current_period_ends_at: inDays(300), ends_at: inDays(300) })]) };
    expect((await read(project({ [REAL]: real, [TEST]: longer }).reader)).trainer).toMatchObject({ current_period_end: date(15), metadata: { sandbox: false } });
    expect((await read(project({ [REAL]: real, [TEST]: { status: 500, body: {} } }).reader)).trainer).toMatchObject({ status: "active" });
    // With nothing real open, not knowing is an error.
    expect(await project({ [TEST]: { status: 500, body: {} } }).reader.fetchSubscriber(USER)).toMatchObject({ ok: false, status: 500 });
  });

  it("are not asked for when they don't count", async () => {
    const closed = project({ [REAL]: bought, [TEST]: bought }, { acceptSandbox: false });
    expect((await read(closed.reader)).trainer).toBeNull();
    expect(closed.asked).not.toContain(TEST);
  });

  it("count as tests when RevenueCat doesn't say, and when they come from its own Test Store", async () => {
    for (const more of [{ environment: undefined }, { store: "test_store" }]) {
      const { trainer } = await read(holding(subscription("pro", more)).reader);
      expect(trainer).toMatchObject({ metadata: { sandbox: true } });
    }
  });
});

describe("what can't be read is never taken for nothing bought", () => {
  const missing: Reply = { status: 404, body: { object: "error", type: "resource_missing", message: "Not found." } };

  it("knows somebody who never opened a paywall from a project that isn't there", async () => {
    const nobody = project({ [REAL]: missing, [TEST]: missing });
    expect(await read(nobody.reader)).toEqual({ trainer: null, gym: null, tracker: null });

    const wrong = project({}, { projectId: "projwrong" });
    expect(await wrong.reader.fetchSubscriber(USER)).toMatchObject({ ok: false, status: 404, message: expect.stringContaining("REVENUECAT_PROJECT_ID") });

    const right = project({ [REAL]: missing, [TEST]: missing }, { projectId: "proj1" });
    expect(await read(right.reader)).toEqual({ trainer: null, gym: null, tracker: null });
    expect(right.asked).not.toContain("/v2/projects?limit=20");
  });

  it("asks a busy RevenueCat once more, then says so", async () => {
    const busy: Reply = { status: 429, body: { message: "Rate limit exceeded." }, headers: { "Retry-After": "2" } };
    const once = project({ [REAL]: [busy, { status: 200, body: page([subscription("gym")]) }] });
    expect((await read(once.reader)).gym).toMatchObject({ status: "active" });
    expect(once.wait).toHaveBeenCalledWith(2000);

    const still = project({ [REAL]: busy });
    expect(await still.reader.fetchSubscriber(USER)).toEqual({ ok: false, status: 429, message: "RevenueCat answered 429: Rate limit exceeded." });
  });

  it("says so when RevenueCat can't be reached, or answers something else", async () => {
    const { reader } = project({}, { fetch: async () => { throw new Error("offline"); } });
    expect(await reader.fetchSubscriber(USER)).toEqual({ ok: false, status: 0, message: "RevenueCat could not be reached." });
    const odd = project({ [REAL]: { status: 200 } });
    expect(await odd.reader.fetchSubscriber(USER)).toMatchObject({ ok: false, message: "RevenueCat could not be reached: the answer could not be read." });
  });

  it("opens a paid plan even when its product's name can't be read, by the month or by the year", async () => {
    const down: Reply = { status: 500, body: {} };
    const year = subscription("gym", { product_id: "prodgymyear", current_period_ends_at: inDays(350), ends_at: inDays(350) });
    const { reader, log } = project({ [REAL]: { status: 200, body: page([year, subscription("tracking")]) }, "/v2/projects/proj1/products/prodgymyear": down, "/v2/projects/proj1/products/prodtrackmonth": down });
    const { gym, tracker } = await read(reader);
    expect(gym).toMatchObject({ status: "active", metadata: { billing_period: "year" } });
    expect(tracker).toMatchObject({ status: "active", billing_period: "month" });
    expect(log).toHaveBeenCalledWith("could not read a product's name from RevenueCat", "RevenueCat answered 500.");
  });

  it("tells MTDRB about a purchase that is attached to no plan", async () => {
    const { reader, log } = holding(subscription(null));
    expect(await read(reader)).toEqual({ trainer: null, gym: null, tracker: null });
    expect(log).toHaveBeenCalledWith("a purchase opens nothing", "In RevenueCat, attach mtdrb_gym_month to its entitlement (pro, gym, tracking).");
  });
});

describe("the key", () => {
  const subscriber = (expires: string | null, more: Json = {}): Reply => ({
    status: 200,
    body: { subscriber: { entitlements: expires ? { pro: { product_identifier: "mtdrb_go_pro_month", expires_date: expires } } : {}, subscriptions: { mtdrb_go_pro_month: { period_type: "normal", ...more } } } },
  });

  it("of version 1 is used where it works, from then on", async () => {
    const { reader, asked } = project({ "/v2/projects?limit=20": REFUSED, [OLD]: subscriber(date(20)) });
    expect((await read(reader)).trainer).toMatchObject({ status: "active", current_period_end: date(20) });
    await read(reader);
    expect(asked).toEqual(["/v2/projects?limit=20", OLD, OLD]);
  });

  it("of version 1 finds test purchases too, which it leaves out unless they are asked for", async () => {
    const script = { "/v2/projects?limit=20": REFUSED, [OLD]: subscriber(null), [`${OLD} (test purchases)`]: subscriber(date(1), { is_sandbox: true }) };
    const { reader, headers } = project(script);
    expect((await read(reader)).trainer).toMatchObject({ status: "active", metadata: { sandbox: true } });
    expect(headers.map((sent) => sent["X-Is-Sandbox"])).toEqual([undefined, undefined, "true"]);

    const real = project(script, { acceptSandbox: false });
    expect((await read(real.reader)).trainer).toBeNull();
    expect(real.asked).toHaveLength(2);
  });

  it("refused by both says which one to make, and is tried again the next time", async () => {
    const { reader, asked } = project({ "/v2/projects?limit=20": REFUSED, [OLD]: REFUSED });
    const answer = await reader.fetchSubscriber(USER);
    expect(answer).toMatchObject({ ok: false, status: 403 });
    // The owner console shows 200 characters, after "webhook sync failed: ": what to do has to fit.
    const message = answer.ok ? "" : (answer.message ?? "");
    expect(message.slice(0, 175)).toMatch(/^Make a new secret key in RevenueCat: version V2, .*read only\. Save it as REVENUECAT_SECRET_API_KEY\./);
    expect(message).toContain("RevenueCat answered 403: This key can't be used with this API version.");
    expect(JSON.stringify(answer)).not.toContain(KEY);
    await reader.fetchSubscriber(USER);
    expect(asked).toHaveLength(4);
  });

  it("is not blamed when RevenueCat is only busy", async () => {
    const { reader, asked } = project({ "/v2/projects?limit=20": { status: 503, body: {} } });
    expect(await reader.fetchSubscriber(USER)).toEqual({ ok: false, status: 503, message: "RevenueCat answered 503." });
    expect(asked).not.toContain(OLD);
  });

  it("that sees more than one project asks which", async () => {
    const two = { "/v2/projects?limit=20": { status: 200, body: page([{ id: "proj1", name: "MTDRB Go" }, { id: "proj2", name: "Practice" }]) } };
    expect(await project(two).reader.fetchSubscriber(USER)).toMatchObject({
      ok: false,
      message: "Save the right project as REVENUECAT_PROJECT_ID: this RevenueCat key can see 2 (MTDRB Go is proj1, Practice is proj2).",
    });
    const told = project({ ...two, [REAL]: { status: 200, body: page([subscription("gym")]) } }, { projectId: "proj1" });
    expect((await read(told.reader)).gym).toMatchObject({ status: "active" });
  });

  it("that isn't set says so without asking anybody", async () => {
    const { reader, asked } = project({}, { key: null });
    expect(await reader.fetchSubscriber(USER)).toMatchObject({ ok: false, message: expect.stringMatching(/^REVENUECAT_SECRET_API_KEY is not set/) });
    expect(await reader.checkSetup()).toMatch(/^REVENUECAT_SECRET_API_KEY is not set/);
    expect(asked).toHaveLength(0);
  });
});

describe("checkSetup", () => {
  const at = (what: "apps" | "entitlements" | "offerings") =>
    `/v2/projects/proj1/${what}?limit=100${{ apps: "", entitlements: "&expand=items.product", offerings: "&expand=items.package&expand=items.package.product" }[what]}`;
  const found = (what: "apps" | "entitlements" | "offerings", items: Json[]) => ({ [at(what)]: { status: 200, body: page(items) } });

  it("finds nothing missing in a project that is set up", async () => {
    const { reader, asked } = project();
    expect(await reader.checkSetup()).toBeNull();
    expect(asked).toEqual(["/v2/projects?limit=20", at("apps"), at("entitlements"), at("offerings")]);
  });

  it("starts with the App Store app and its key, without which nothing is recorded", async () => {
    expect(await project(found("apps", [READY.apps[0]])).reader.checkSetup()).toBe("There is no App Store app in RevenueCat.");
    const noKey = { ...READY.apps[1], app_store: { bundle_id: "com.example", subscription_key_configured: false } };
    expect(await project(found("apps", [noKey])).reader.checkSetup()).toBe("The App Store app has no in-app purchase key.");
  });

  it("names what each plan still lacks to open once it is bought", async () => {
    const { reader } = project(
      found("entitlements", [
        entitlement("pro", soldAs("pro")),
        // Those of RevenueCat's practice store sell nothing, whatever they are called.
        entitlement("gym", [product("mtdrb_gym_month", { app_id: "apptest1" }), product("mtdrb_gym_annual"), product("mtdrb_go_pro_month")]),
        entitlement("tracking", soldAs("tracking"), { state: "inactive" }),
      ]),
    );
    expect(await reader.checkSetup()).toBe(
      "Entitlement gym has no monthly App Store product. Entitlement gym has mtdrb_go_pro_month, which is another plan's. There is no entitlement named tracking.",
    );
  });

  it("names what the app would have nothing to sell from", async () => {
    const practice = [product("monthly", { app_id: "apptest1" }), product("yearly", { app_id: "apptest1" })];
    const { reader } = project(
      found("offerings", [offering("default", practice, { is_current: true }), offering("gym", [product("mtdrb_gym_month"), product("mtdrb_gym_annual", { state: "inactive" })])]),
    );
    expect(await reader.checkSetup()).toBe(
      "The current offering has no monthly App Store product. The current offering has no yearly App Store product. " +
        "Offering gym has no yearly App Store product. There is no offering named tracking.",
    );
    expect(await project(found("offerings", READY.offerings.slice(1))).reader.checkSetup()).toBe("There is no current offering.");
  });

  it("says what is wrong with the key or the project", async () => {
    expect(await project({ "/v2/projects?limit=20": REFUSED }).reader.checkSetup()).toMatch(/^Make a new secret key/);
    expect(await project({ [at("offerings")]: REFUSED }).reader.checkSetup()).toMatch(/^Make a new secret key/);
    expect(await project({}, { projectId: "projwrong" }).reader.checkSetup()).toBe("Check REVENUECAT_PROJECT_ID. RevenueCat answered 404: Not found.");
    expect(await project({ [at("entitlements")]: { status: 500, body: {} } }).reader.checkSetup()).toBe("RevenueCat answered 500.");
  });

  it("has nothing to say about a version 1 key that works", async () => {
    const { reader } = project({ "/v2/projects?limit=20": REFUSED, [OLD]: { status: 200, body: { subscriber: { entitlements: {} } } } });
    await read(reader);
    expect(await reader.checkSetup()).toBeNull();
  });
});
