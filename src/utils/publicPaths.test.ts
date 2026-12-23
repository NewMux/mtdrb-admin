import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isInvitePath, isOpenPath, isPublicPath } from "./publicPaths";

describe("public paths", () => {
  it("has every public route of the app", () => {
    const app = readFileSync("src/App.tsx", "utf8");
    const from = app.indexOf("{/* Public routes */}");
    const to = app.indexOf("{/* Customers (no staff membership)");
    expect(from).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(from);
    const routes = [...app.slice(from, to).matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]);
    expect(routes.length).toBeGreaterThan(14);
    // An old address that only sends people on to /subscribe.
    const missing = routes.filter((path) => path !== "/subscribe/callback" && !isPublicPath(path.replace(/:\w+/g, "something")));
    expect(missing).toEqual([]);
  });

  it("knows pages to read from the ones that sign people in", () => {
    for (const path of ["/support", "/support/", "/s/abc", "/go/alpha", "/discover", "/privacy", "/j", "/j/ABCD-EFGH"]) expect(isOpenPath(path), path).toBe(true);
    for (const path of ["/", "/login", "/onboarding", "/s", "/go", "/going/x", "/dashboard", "/me", "/superadmin", "", null]) expect(isOpenPath(path), String(path)).toBe(false);
    for (const path of ["/", "/login", "/oauth/consent"]) expect(isPublicPath(path), path).toBe(true);
    for (const path of ["/j", "/join", "/support", null]) expect(isInvitePath(path), String(path)).toBe(false);
    expect(isInvitePath("/j/ABCD-EFGH")).toBe(true);
    for (const path of ["/dashboard", "/dashboard/support", "/me", "/superadmin", "/anything"]) expect(isPublicPath(path), path).toBe(false);
  });
});
