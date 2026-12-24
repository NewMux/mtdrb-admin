import { afterEach, describe, expect, it, vi } from "vitest";
import { bringUpToDate, siteVersion } from "./siteVersion";

const running = (version: string) => document.head.insertAdjacentHTML("beforeend", `<meta name="site-version" content="${version}">`);
const serving = (page: string) => vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(page))));

describe("bringUpToDate", () => {
  afterEach(() => {
    document.head.querySelector('meta[name="site-version"]')?.remove();
    vi.unstubAllGlobals();
  });

  it("stays when this is the version the site serves", async () => {
    running("2026.12.24.1530");
    serving('<head><meta name="site-version" content="2026.12.24.1530"></head>');
    expect(siteVersion()).toBe("2026.12.24.1530");
    expect(await bringUpToDate()).toBe(false);
    expect(fetch).toHaveBeenCalledWith("/index.html", { cache: "no-store" });
  });

  it("stays when the site cannot be reached, or says something else", async () => {
    running("2026.12.24.1530");
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    expect(await bringUpToDate()).toBe(false);
    serving("<h1>Sign in to the hotel's Wi-Fi</h1>");
    expect(await bringUpToDate()).toBe(false);
  });

  it("does not ask on a developer's own server", async () => {
    serving("");
    expect(await bringUpToDate()).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });
});
