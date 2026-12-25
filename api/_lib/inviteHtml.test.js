import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answer } from "../join.js";
import { appStoreId } from "./backend.js";
import { goneInviteHtml, inviteHtml } from "./inviteHtml.js";

const shell = readFileSync("index.html", "utf8");
const where = { code: "ABCDEFGH", site: "https://mtdrb.net", photos: "https://db.example/storage/v1/object/public/marketplace-media" };
const metaOf = (html, name) => new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`).exec(html)?.[1];
const member = { kind: "member", state: "open", business: "Alpha Gym", business_kind: "gym", logo_path: "listings/t1/logo.png", cover_path: null };

describe("inviteHtml", () => {
  it("says who a member's invite is from, and nothing about the member", () => {
    const html = inviteHtml(shell, member, where);
    expect(html).toContain("<title>Alpha Gym invited you</title>");
    for (const name of ["og:title", "twitter:title"]) expect(metaOf(html, name)).toBe("Alpha Gym invited you");
    expect(metaOf(html, "og:url")).toBe("https://mtdrb.net/j/ABCD-EFGH");
    expect(metaOf(html, "og:image")).toBe(`${where.photos}/listings/t1/logo.png`);
    expect(metaOf(html, "twitter:card")).toBe("summary");
    expect(metaOf(html, "robots")).toBe("noindex, nofollow");
    // Still the website, with nothing of MTDRB's own description left.
    expect(html).toContain('<div id="root"></div>');
    expect(html).not.toContain("SoftwareApplication");
    expect(html).not.toContain("/screens/og-home.jpg");
  });

  it("speaks the language of the business's or the community's name", () => {
    expect(inviteHtml(shell, { ...member, kind: "business", business: "نادي ألفا" }, where)).toContain("<title>اربط حسابك مع نادي ألفا</title>");
    const html = inviteHtml(shell, { kind: "community", state: "open", name: "Seef Run Club", city: "Manama", members: 48 }, where);
    expect(html).toContain("<title>Join Seef Run Club</title>");
    expect(metaOf(html, "og:image")).toBe("https://mtdrb.net/screens/og-go.jpg");
    expect(metaOf(html, "twitter:card")).toBe("summary_large_image");
  });

  it("says a friend's days in both languages, whatever their number", () => {
    const say = (days) => metaOf(inviteHtml(shell, { kind: "friend", state: "open", days }, where), "og:title");
    expect(say(14)).toBe("14 free days of MTDRB Go · 14 يومًا مجانًا");
    expect(say(1)).toBe("1 free day of MTDRB Go · يوم مجاني");
    expect(say(2)).toBe("2 free days of MTDRB Go · يومان مجانًا");
    expect(say(7)).toBe("7 free days of MTDRB Go · 7 أيام مجانية");
  });

  it("promises nothing for an invite that is used, over or switched off", () => {
    for (const state of ["used", "expired", "closed"]) {
      const html = inviteHtml(shell, { ...member, state }, { ...where, appId: "6740000000" });
      expect(html).toContain("<title>An invite to MTDRB Go · دعوة إلى MTDRB Go</title>");
      expect(html).not.toContain("Alpha Gym");
      expect(metaOf(html, "apple-itunes-app")).toBeUndefined();
    }
  });

  it("opens the app from Safari's bar with the same code, once it is in the App Store", () => {
    expect(metaOf(inviteHtml(shell, member, { ...where, appId: "6740000000" }), "apple-itunes-app")).toBe("app-id=6740000000, app-argument=mtdrbgo://j/ABCD-EFGH");
  });

  it("treats a name as text, whatever it is", () => {
    const html = inviteHtml(shell, { ...member, business: `</title><script>alert(1)</script> $&` }, where);
    expect(html).not.toContain("<script>alert(1)");
    expect(metaOf(html, "og:title")).toBe("&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt; $&amp; invited you");
  });

  it("has a picture to show", () => {
    expect(existsSync("public/screens/og-go.jpg")).toBe(true);
  });
});

describe("the function", () => {
  const calls = [];
  let database;
  beforeEach(() => {
    calls.length = 0;
    vi.stubEnv("VITE_SUPABASE_URL", "https://db.example");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "public-key");
    vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", async (url, init) => {
      calls.push([String(url), init]);
      return String(url).endsWith("/index.html") ? new Response(shell) : database();
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const open = (code) => answer(new Request(`https://mtdrb.net/api/join?code=${code}`));

  it("looks without counting it as opened, and is never kept", async () => {
    database = () => Response.json(member);
    const res = await open("abcd-efgh");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.text()).toContain("<title>Alpha Gym invited you</title>");
    const [url, init] = calls.find(([u]) => u.includes("/rpc/"));
    expect(url).toBe("https://db.example/rest/v1/rpc/invite_open");
    expect(JSON.parse(init.body)).toEqual({ p_code: "ABCDEFGH", p_count: false });
  });
  it("answers 404 for a code nobody has, and asks nothing for one that cannot be", async () => {
    database = () => Response.json(null);
    const res = await open("ABCDEFGH");
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('<div id="root"></div>');
    calls.length = 0;
    expect((await open("..%2F<x>")).status).toBe(404);
    expect(calls.some(([u]) => u.includes("/rpc/"))).toBe(false);
  });
  it("leaves it to the browser when the database does not answer", async () => {
    database = () => new Response("down", { status: 503 });
    const res = await open("ABCDEFGH");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});

it("knows the app's number from the App Store address", () => {
  vi.stubEnv("VITE_APP_STORE_URL", "https://apps.apple.com/bh/app/mtdrb-go/id6740000000?l=ar");
  expect(appStoreId()).toBe("6740000000");
  vi.stubEnv("VITE_APP_STORE_URL", "");
  expect(appStoreId()).toBeNull();
  vi.unstubAllEnvs();
});

it("lets iPhones open invites and business pages in the app", () => {
  const { applinks, webcredentials } = JSON.parse(readFileSync("public/.well-known/apple-app-site-association", "utf8"));
  expect(applinks.details[0].appIDs).toEqual(["J898WS8X6R.com.app.trainercoachios"]);
  expect(webcredentials.apps).toEqual(applinks.details[0].appIDs);
  expect(applinks.details[0].components.map((c) => c["/"])).toEqual(["/j/?*", "/go/?*"]);
  // Apple reads it as JSON, and it has no ending that says so.
  const { headers } = JSON.parse(readFileSync("vercel.json", "utf8"));
  expect(headers.find((h) => h.source === "/.well-known/apple-app-site-association").headers).toEqual([{ key: "Content-Type", value: "application/json" }]);
});

it("says so when there is no such invite", () => {
  expect(metaOf(goneInviteHtml(shell), "robots")).toBe("noindex, nofollow");
  expect(metaOf(goneInviteHtml(shell), "og:image")).toBeUndefined();
});
