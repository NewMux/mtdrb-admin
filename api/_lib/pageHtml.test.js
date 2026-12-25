import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answer as answerPage } from "../go.js";
import { answer as answerSitemap } from "../sitemap.js";
import { goneHtml, pageHtml, sitemapXml, structuredData } from "./pageHtml.js";

const shell = readFileSync("index.html", "utf8");
const where = { handle: "alpha", site: "https://mtdrb.net", photos: "https://db.example/storage/v1/object/public/marketplace-media" };
const page = {
  handle: "alpha", tenant_id: "t1", listed: true, kind: "gym", name: "Alpha Gym", headline: "Boxing and strength", bio: null, city: "Manama", country_code: "BH",
  currency: "BHD", cover_path: "listings/t1/cover photo.jpg", logo_path: null, rating_avg: 4.5, rating_count: 12, instagram: "alpha.gym",
  plans: [{ id: "p1", name: "Monthly", price: 30, duration_days: 30 }],
  locations: [{ name: "Main", address: "Road 1", hours: { sunday: { open: "06:00", close: "23:00" }, monday: null } }],
};
/** What a tag says: metaOf(html, "og:title"). */
const metaOf = (html, name) => new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)"`).exec(html)?.[1];
const dataOf = (html) => /<script type="application\/json" id="mtdrb-page" data-handle="([^"]*)">([\s\S]*?)<\/script>/.exec(html);

describe("pageHtml", () => {
  it("says who the business is where link previews and search engines look", () => {
    const html = pageHtml(shell, page, where);
    expect(html).toContain("<title>Alpha Gym · Gym · Manama</title>");
    for (const name of ["og:title", "twitter:title"]) expect(metaOf(html, name)).toBe("Alpha Gym · Gym · Manama");
    for (const name of ["description", "og:description", "twitter:description"]) expect(metaOf(html, name)).toBe("Boxing and strength");
    for (const name of ["og:image", "twitter:image"]) expect(metaOf(html, name)).toBe(`${where.photos}/listings/t1/cover%20photo.jpg`);
    expect(metaOf(html, "og:url")).toBe("https://mtdrb.net/go/alpha");
    expect(metaOf(html, "robots")).toBe("index, follow");
    expect(html).toContain('<link rel="canonical" href="https://mtdrb.net/go/alpha" />');
    // Nothing of MTDRB's own description is left, and each tag is there once.
    expect(html).not.toContain("SoftwareApplication");
    expect(html).not.toContain("/screens/og-home.jpg");
    for (const name of ["description", "robots", "og:title", "og:image", "twitter:card"]) expect(html.split(`="${name}" `).length - 1, name).toBe(1);
    // Still the website.
    expect(html).toContain('<div id="root"></div>');
    expect(html).toContain('<script type="module" src="/src/main.tsx"></script>');
  });

  it("carries the page's data, under the name that was asked for", () => {
    const [, handle, json] = dataOf(pageHtml(shell, page, { ...where, handle: "alpha-old" }));
    expect(handle).toBe("alpha-old");
    expect(JSON.parse(json)).toEqual(page);
  });

  it("offers the app in Safari once it is in the App Store", () => {
    expect(metaOf(pageHtml(shell, page, where), "apple-itunes-app")).toBeUndefined();
    expect(metaOf(pageHtml(shell, page, { ...where, appId: "6740000000" }), "apple-itunes-app")).toBe("app-id=6740000000, app-argument=mtdrbgo://go/alpha");
  });

  it("treats what a business wrote as text, whatever it is", () => {
    const nasty = { ...page, name: `</title><script>alert(1)</script> $& "A" & 'B'`, headline: "$1 a day </script><!-- \u2028", bio: "x" };
    const html = pageHtml(shell, nasty, where);
    expect(html).not.toContain("<script>alert(1)");
    expect(html).toContain("&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt; $&amp; &quot;A&quot; &amp; &#39;B&#39;");
    expect(metaOf(html, "description")).toBe("$1 a day &lt;/script&gt;&lt;!--");
    expect(JSON.parse(dataOf(html)[2]).headline).toBe(nasty.headline);
    expect(html.match(/<\/script>/g)).toHaveLength(3); // the website's, the data and the structured data
  });

  it("keeps a page that is only for people with the link out of search engines", () => {
    expect(metaOf(pageHtml(shell, { ...page, listed: false }, where), "robots")).toBe("noindex, nofollow");
  });

  it("does without a photo, and speaks the business's language", () => {
    const html = pageHtml(shell, { ...page, kind: "trainer", name: "سارة", headline: null, cover_path: null }, where);
    expect(metaOf(html, "og:image")).toBeUndefined();
    expect(metaOf(html, "og:image:alt")).toBeUndefined();
    expect(metaOf(html, "twitter:card")).toBe("summary");
    expect(html).toContain("<title>سارة · مدرب شخصي · Manama</title>");
    expect(metaOf(html, "description")).toBe("الباقات والأسعار وكيف تبدأ.");
  });
});

describe("structuredData", () => {
  it("describes a gym with one place, its hours, prices and rating", () => {
    const data = structuredData(page, "https://mtdrb.net/go/alpha", null);
    expect(data).toMatchObject({
      "@type": "ExerciseGym", name: "Alpha Gym", address: { streetAddress: "Road 1", addressLocality: "Manama", addressCountry: "BH" },
      openingHoursSpecification: [{ dayOfWeek: "Sunday", opens: "06:00", closes: "23:00" }],
      aggregateRating: { ratingValue: 4.5, ratingCount: 12 }, makesOffer: [{ name: "Monthly", price: 30, priceCurrency: "BHD" }],
    });
    expect(data).not.toHaveProperty("image");
  });
  it("leaves out a rating too few people gave", () => {
    expect(structuredData({ ...page, rating_avg: null, rating_count: 2 }, "a", null)).not.toHaveProperty("aggregateRating");
  });
});

it("says when there is no page", () => {
  const html = goneHtml(shell);
  expect(metaOf(html, "robots")).toBe("noindex, nofollow");
  expect(html).toContain("<title>This page isn't here · MTDRB</title>".replace("'", "&#39;"));
});

it("lists only names in the sitemap", () => {
  const xml = sitemapXml("https://mtdrb.net", [{ handle: "alpha", updated_at: "2027-01-20T10:00:00Z" }, { handle: "<bad>" }, null]);
  expect(xml).toContain("<url><loc>https://mtdrb.net/go/alpha</loc><lastmod>2027-01-20</lastmod></url>");
  expect(xml).toContain("<loc>https://mtdrb.net/discover</loc>");
  expect(xml).not.toContain("bad");
});

describe("the functions", () => {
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
  // The built page is not there in a test, unless somebody just built it.
  const open = (handle) => answerPage(new Request(`https://mtdrb.net/api/go?handle=${handle}`));

  it("asks the database as a visitor and answers with the page", async () => {
    database = () => Response.json(page);
    const res = await open("ALPHA");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("<title>Alpha Gym · Gym · Manama</title>");
    const [url, init] = calls.find(([u]) => u.includes("/rpc/"));
    expect(url).toBe("https://db.example/rest/v1/rpc/public_page");
    expect(JSON.parse(init.body)).toEqual({ p_handle: "alpha" });
    expect(init.headers.apikey).toBe("public-key");
  });
  it("answers 404 for a name nobody has, and asks nothing for one that cannot be", async () => {
    database = () => Response.json(null);
    expect((await open("nobody")).status).toBe(404);
    calls.length = 0;
    expect((await open("..%2F<x>")).status).toBe(404);
    expect(calls.some(([u]) => u.includes("/rpc/"))).toBe(false);
  });
  it("leaves it to the browser when the database does not answer, and keeps nothing of that", async () => {
    database = () => new Response("down", { status: 503 });
    const res = await open("alpha");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toContain('<div id="root"></div>');
  });
  it("makes the sitemap, with or without the database", async () => {
    database = () => Response.json([{ handle: "alpha", updated_at: null }]);
    expect(await (await answerSitemap()).text()).toContain("https://mtdrb.net/go/alpha");
    database = () => new Response("down", { status: 503 });
    const res = await answerSitemap();
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toContain("https://mtdrb.net/discover");
  });
});

it("reaches the functions before the rule that sends everything to the website", () => {
  const config = JSON.parse(readFileSync("vercel.json", "utf8"));
  const sources = config.rewrites.map((r) => r.source);
  expect(sources.at(-1)).toBe("/(.*)");
  expect(config.rewrites.find((r) => r.source === "/go/:handle").destination).toBe("/api/go?handle=:handle");
  expect(config.rewrites.find((r) => r.source === "/j/:code").destination).toBe("/api/join?code=:code");
  expect(config.rewrites.find((r) => r.source === "/sitemap.xml").destination).toBe("/api/sitemap");
  for (const file of ["api/go.js", "api/join.js"]) expect(config.functions[file].includeFiles).toBe("dist/index.html");
});
