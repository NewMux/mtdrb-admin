import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { callName, cleanMessage, cleanPlace, cleanStack, describeThrown, isCodeFault, isMissingFile, isNoise, problemPrint, serverFault, systemName } from "./problemReport";

describe("cleanMessage", () => {
  // The same examples as the database's own test: one rule, kept in both places.
  const sql = readFileSync("supabase/tests/growth_loops_and_app_errors.test.sql", "utf8");
  const examples = [...sql.matchAll(/^ {2}\(\$\$(.*?)\$\$, \$\$(.*?)\$\$\),?$/gm)].map((m) => [m[1], m[2]] as const);

  it("has the database's examples to go by", () => expect(examples.length).toBeGreaterThan(12));
  it.each(examples)("%s", (said, kept) => expect(cleanMessage(said)).toBe(kept));

  it("is short, on one line, and nothing when nothing was said", () => {
    expect(cleanMessage("a \n b".repeat(200)).length).toBeLessThanOrEqual(300);
    expect(cleanMessage("a \n\t b")).toBe("a b");
    expect(cleanMessage("  ")).toBe("");
  });
});

describe("cleanStack", () => {
  it("keeps the calls and the places in the code, from Chrome and from Safari", () => {
    const chrome = `TypeError: Cannot read "Noor Khalil"
    at ClassRow (https://mtdrb.net/assets/Members-4f2a.js:1:4821)
    at async Promise.all (index 0)
    at https://mtdrb.net/assets/index-9c.js:12:33
    at new Thing (https://mtdrb.net/assets/index-9c.js:1:2)`;
    expect(cleanStack(chrome)).toBe("ClassRow (Members-4f2a.js:1:4821)\nanonymous (index-9c.js:12:33)\nThing (index-9c.js:1:2)");
    expect(cleanStack("ClassRow@https://mtdrb.net/assets/Members-4f2a.js:1:4821\n@https://mtdrb.net/assets/index-9c.js:12:33")).toBe("ClassRow (Members-4f2a.js:1:4821)\nanonymous (index-9c.js:12:33)");
  });
  it("is nothing when there is no place in it, and never longer than twenty calls", () => {
    expect(cleanStack("Error: Noor")).toBeNull();
    expect(cleanStack(undefined)).toBeNull();
    expect(cleanStack(Array(50).fill("    at a (x.js:1:2)").join("\n"))?.split("\n")).toHaveLength(20);
  });
});

describe("cleanPlace", () => {
  it.each([
    ["/me/log?day=2026-12-24#x", "/me/log"],
    ["/go/iron-peak", "/go/[name]"],
    ["/j/NRGK-22QF", "/j/[name]"],
    ["/s/abcdefghijk", "/s/[name]"],
    ["/superadmin/tenants/3f2504e0-4f89-11d3-9a0c-0305e82c3301", "/superadmin/tenants/[id]"],
    ["/dashboard/members", "/dashboard/members"],
    ["/x/نور", "/x/"],
  ])("%s", (path, kept) => expect(cleanPlace(path)).toBe(kept));
});

describe("describeThrown", () => {
  it("tells about a fault in the code", () => {
    const thrown = new TypeError("Cannot read properties of undefined (reading 'name')");
    expect(describeThrown(thrown)?.message).toBe("Cannot read properties of undefined (reading 'name')");
    expect(describeThrown("just words")?.message).toBe("just words");
    expect(isCodeFault(thrown)).toBe(true);
    expect(isCodeFault(new Error("This class is full"))).toBe(false);
  });
  it.each([
    ["no connection", new TypeError("Failed to fetch")],
    ["no connection in Safari", new TypeError("Load failed")],
    ["a file of an older version", new TypeError("Failed to fetch dynamically imported module: https://mtdrb.net/assets/Members-1.js")],
    ["called off", new DOMException("The user aborted a request.", "AbortError")],
    ["a script that says no more", "Script error."],
    ["the browser's own", new Error("ResizeObserver loop completed with undelivered notifications.")],
    ["an extension", Object.assign(new Error("x is null"), { stack: "a@safari-web-extension://1/x.js:1:2" })],
    ["an answer of the database", { code: "42P01", message: "relation does not exist" }],
    ["an answer of the sign-in service", Object.assign(new Error("Invalid login credentials"), { status: 400 })],
    ["an answer of a function", Object.assign(new Error("Edge Function returned a non-2xx status code"), { context: {} })],
    ["nothing", undefined],
  ])("says nothing of %s", (_, thrown) => expect(describeThrown(thrown)).toBeNull());
  it("tells noise and a missing file apart from the rest", () => {
    expect(isNoise(new Error("signal is aborted without reason"))).toBe(true);
    expect(isNoise(new TypeError("Failed to fetch"))).toBe(false);
    expect(isMissingFile(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isMissingFile(new Error("Unable to preload CSS for /assets/a.css"))).toBe(true);
    expect(isMissingFile(new TypeError("Failed to fetch"))).toBe(false);
  });
});

describe("serverFault", () => {
  it.each([
    [404, { code: "PGRST202", message: "Could not find the function public.x" }, "Could not find the function public.x"],
    [500, { code: "57014", message: "canceling statement due to statement timeout" }, "canceling statement due to statement timeout"],
    [400, { code: "42703", message: "column a.b does not exist" }, "column a.b does not exist"],
    [403, { code: "42501", message: "permission denied for table members" }, "permission denied for table members"],
    [400, { code: "23502", message: 'null value in column "x" violates not-null constraint' }, 'null value in column "x" violates not-null constraint'],
    [503, null, "HTTP 503"],
    [502, { error: "Could not send" }, "HTTP 502"],
  ])("%i %o", (status, answer, fault) => expect(serverFault(status, answer)).toBe(fault));
  it.each([
    [400, { code: "22023", message: "Reps are 1 to 1000" }],
    [403, { code: "42501", message: "Only an admin can do this" }],
    [409, { code: "23505", message: "duplicate key value violates unique constraint" }],
    [409, { code: "23503", message: "update or delete violates foreign key constraint" }],
    [409, { code: "23514", message: "That is too long" }],
    [406, { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" }],
    [401, { code: "PGRST301", message: "JWT expired" }],
    [401, null],
    [400, { error: "Enter a valid email" }],
    [429, { code: "over_request_rate_limit", message: "x" }],
  ])("%i %o is only a no", (status, answer) => expect(serverFault(status, answer)).toBeNull());
});

it("names the call and never the row or the file", () => {
  const base = "https://x.supabase.co";
  expect(callName(`${base}/rest/v1/rpc/member_save`, "POST")).toBe("member_save");
  expect(callName(`${base}/rest/v1/members?email=eq.noor@example.com`, "patch")).toBe("PATCH members");
  expect(callName(`${base}/functions/v1/invite-staff`)).toBe("function invite-staff");
  expect(callName(`${base}/storage/v1/object/client-files/Noor Khalil.pdf`)).toBe("storage object");
  expect(callName("https://api.pwnedpasswords.com/range/1")).toBeNull();
});

it.each([
  ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0", 0, "Edge 141, Windows"],
  ["Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36", 5, "Chrome 141, Android"],
  ["Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1", 5, "Safari 26, iPhone"],
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15", 5, "Safari 26, iPad"],
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15", 0, "Safari 26, Mac"],
  ["Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0", 0, "Firefox 140, Linux"],
  ["something else", 0, ""],
])("systemName %s", (agent, touch, name) => expect(systemName(agent, touch)).toBe(name));

it("rows 3 and 4 are one problem", () => expect(problemPrint("Row 3 is gone", "/a")).toBe(problemPrint("row 4 is gone", "/a")));
