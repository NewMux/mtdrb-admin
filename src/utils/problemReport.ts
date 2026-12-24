// What a problem report may say: what broke, on which page and where in the code. Never who
// it was or what they wrote. The database takes the same things out once more
// (app_problem_clean(), app_problem_place()), and the app has the same rules in
// mtdrb-go/lib/problems.ts: change all three together.

/** The app has a fourth, "payment": nothing is sold on the web. */
export type ProblemKind = "crash" | "screen" | "error";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ARABIC = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+(\s+[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+)*/g;
/** Words that come before a name out of the code. Anything else in quotes may be somebody's. */
const NAMED =
  /\b(property|properties|evaluating|reading|setting|method|constraint|column|relation|table|function|module|component|hook|prop|key|variable|parameter|named|type|enum|role|schema|policy|index|trigger|sequence|extension|operator|record|field|requirenativecomponent|getenforcing\(\.\.\.\))(:? \(?)(["'`])([^"'`\n]{1,120})\3/gi;

/** The message of an error with everything taken out that could be somebody's. */
export function cleanMessage(text: string): string {
  return text
    .slice(0, 8000)
    .replace(/[‹›“”«»]/g, (mark) => (mark === "‹" ? "<" : mark === "›" ? ">" : '"'))
    .replace(/[^\s"'`<>()]+@[^\s"'`<>()]+\.[^\s"'`<>().,;:]{2,}/g, "(email)")
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>()]*/gi, "(address)")
    .replace(UUID, "(id)")
    .replace(ARABIC, "(text)")
    .replace(NAMED, "$1$2‹$4›")
    .replace(/"[^"\n]*("|$)/gm, "‹…›")
    .replace(/`[^`\n]*(`|$)/gm, "‹…›")
    .replace(/(^|[^A-Za-z0-9])'[^'\n]*'(?![A-Za-z0-9])/gm, "$1‹…›")
    .replace(/\b(?=[a-z_-]*[0-9])(?=[0-9_-]*[a-z])[a-z0-9_-]{24,}\b/gi, "(code)")
    .replace(/\+?[0-9][0-9 ().-]{6,}[0-9]/g, "(number)")
    .replace(/[0-9]{5,}/g, "(number)")
    .replace(/\s+/g, " ")
    .replace(/[‹›]/g, "'")
    .trim()
    .slice(0, 300)
    .trim();
}

/** The calls that led to it and nothing else of the stack: "ClassRow (Members-4f2a.js:1:4821)". */
export function cleanStack(stack: string | null | undefined): string | null {
  const calls: string[] = [];
  for (const line of (stack ?? "").split("\n")) {
    const place = /([\w.$[\]-]+\.[\w-]+):(\d+):(\d+)\)?\s*$/.exec(line);
    if (!place) continue;
    const name = /^\s*at (?:async |new )?([^\s(]+) .*\(/.exec(line)?.[1] ?? /^\s*([^@\s/]+)@/.exec(line)?.[1];
    calls.push(`${name ?? "anonymous"} (${place[1]}:${place[2]}:${place[3]})`);
    if (calls.length === 20) break;
  }
  return calls.join("\n").slice(0, 2000) || null;
}

/** The page without what names a person, a business or a link. */
export function cleanPlace(path: string): string {
  return path
    .split(/[?#]/)[0]
    .replace(UUID, "[id]")
    .replace(/^\/(s|go|j)\/[^/]+/, "/$1/[name]")
    .replace(/\/[^/]*[0-9]{3,}[^/]*/g, "/[id]")
    .replace(/[^A-Za-z0-9/_().[\]-]/g, "")
    .slice(0, 120);
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** An error's name, its message, and where it was thrown. */
function said(thrown: unknown): { name: string; message: string; stack: string } {
  const error = (typeof thrown === "object" && thrown !== null ? thrown : { message: thrown }) as Record<string, unknown>;
  return { name: text(error.name), message: text(error.message), stack: text(error.stack) };
}

/** The browser itself, one of its extensions, or something the person called off: nothing to mend or to say. */
export function isNoise(thrown: unknown): boolean {
  const { name, message, stack } = said(thrown);
  return name === "AbortError" || /resizeobserver loop|^script error|\baborted\b|-extension:\/\//i.test(message) || /-extension:\/\//.test(stack);
}

/** A file of the website that did not come: no connection, or a tab left open while a new version came out. */
export function isMissingFile(thrown: unknown): boolean {
  return /dynamically imported module|importing a module|unable to preload|javascript mime type/i.test(said(thrown).message);
}

const OFFLINE = /network request failed|failed to fetch|fetch failed|load failed|networkerror|network error|connection was lost|appears to be offline|timed out/i;

/** An answer of the server, which serverFault() has already read. */
function isAnswer(thrown: unknown): boolean {
  if (typeof thrown !== "object" || thrown === null) return false;
  const { status, statusCode, context, code } = thrown as Record<string, unknown>;
  return status !== undefined || statusCode !== undefined || context !== undefined || SERVER_CODE.test(text(code));
}

/** What something thrown says about itself, or null when there is nothing of ours to mend. */
export function describeThrown(thrown: unknown): { message: string; stack: string | null } | null {
  const { message, stack } = said(thrown);
  if (isNoise(thrown) || isMissingFile(thrown) || isAnswer(thrown) || OFFLINE.test(message)) return null;
  const kept = cleanMessage(message);
  return kept ? { message: kept, stack: cleanStack(stack) } : null;
}

/** The code itself broke. Everything else that is thrown has words for the person. */
export const isCodeFault = (thrown: unknown): boolean =>
  thrown instanceof TypeError || thrown instanceof ReferenceError || thrown instanceof RangeError || thrown instanceof SyntaxError;

/** PostgreSQL's codes, and those of the part that answers for it. */
const SERVER_CODE = /^([0-9A-Z]{5}|PGRST\w+)$/;
const REFUSALS = ["22023", "28000", "54000", "55000", "P0001", "P0002", "LC001"];

/** Our database functions saying no, in a sentence written for people. */
export const isRefusal = (code: string, message: string): boolean =>
  REFUSALS.includes(code) ||
  (code === "42501" && !/^(permission denied for|new row violates row-level security)/i.test(message)) ||
  (/^23/.test(code) && !message.includes(" violates "));

/** What went wrong at the server, or null when it only said no: a refusal, a row that is gone, a session that ran out. */
export function serverFault(status: number, answer: unknown): string | null {
  const reply = (typeof answer === "object" && answer !== null ? answer : {}) as { code?: unknown; message?: unknown };
  const code = text(reply.code);
  const message = text(reply.message);
  if (status === 401) return null;
  if (!SERVER_CODE.test(code)) return status >= 500 ? `HTTP ${status}` : null;
  // 23503, 23505: still used by something, already there. PGRST116: no such row. PGRST30x: the session ran out.
  if (isRefusal(code, message) || /^(23503|23505|PGRST116|PGRST30\d)$/.test(code)) return null;
  return message || `HTTP ${status}`;
}

/** Which call it was: "member_save", "PATCH members", "function invite-staff". Never the file or the row. */
export function callName(address: string, method = "GET"): string | null {
  const [, part, rest] = /\/(rest|functions|auth|storage)\/v1\/([^?#]*)/.exec(address) ?? [];
  if (!part) return null;
  if (part === "rest") return rest.startsWith("rpc/") ? rest.slice(4) : `${method.toUpperCase()} ${rest}`;
  return `${part === "functions" ? "function" : part} ${rest.split("/")[0]}`;
}

/** "Chrome 141, Android". */
export function systemName(agent: string, touchPoints = 0): string {
  const browser = (
    [
      [/Edg(?:A|iOS)?\/(\d+)/, "Edge"],
      [/OPR\/(\d+)/, "Opera"],
      [/SamsungBrowser\/(\d+)/, "Samsung Internet"],
      [/(?:FxiOS|Firefox)\/(\d+)/, "Firefox"],
      [/(?:CriOS|Chrome)\/(\d+)/, "Chrome"],
      [/Version\/(\d+)[\d.]* .*Safari/, "Safari"],
    ] as const
  )
    .map(([pattern, name]) => ({ name, version: pattern.exec(agent)?.[1] }))
    .find((b) => b.version);
  const system = (
    [
      [/iPhone/, "iPhone"],
      [/iPad/, "iPad"],
      // An iPad says it is a Mac, but no Mac has a touch screen.
      [/Macintosh/, touchPoints > 1 ? "iPad" : "Mac"],
      [/Android/, "Android"],
      [/Windows/, "Windows"],
      [/CrOS/, "ChromeOS"],
      [/Linux/, "Linux"],
    ] as const
  ).find(([pattern]) => pattern.test(agent))?.[1];
  return [browser && `${browser.name} ${browser.version}`, system].filter(Boolean).join(", ");
}

/** The same for the same problem, whatever row or number it was about. */
export const problemPrint = (message: string, screen: string) => `${message.toLowerCase().replace(/[0-9]+/g, "#")}|${screen}`;
