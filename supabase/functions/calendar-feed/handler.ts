// A trainer's sessions as a calendar other apps can subscribe to (iCalendar,
// RFC 5545): GET /functions/v1/calendar-feed/<token>.ics. Kept free of Deno and
// Supabase imports so it is unit-tested; index.ts wires the database.
//
// The token is the only key: 64 random hex characters, of which the database
// keeps a hash (calendar_feeds). An unknown one, or one whose owner has left the
// business, is a plain 404. Clients are named only if the owner chose to.

export interface FeedEvent {
  id: string;
  name: string;
  start: string;
  end: string;
  room: string | null;
  updated: string | null;
  cancelled: boolean;
  clients: string | null;
}
export interface Feed {
  business: string;
  events: FeedEvent[];
}
export interface FeedDeps {
  load(token: string): Promise<Feed | null>;
  now(): Date;
  log(message: string, detail?: unknown): void;
}

/** RFC 5545 3.3.11: escapes text, and drops control characters. */
export function icsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n")
    // deno-lint-ignore no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ""); // eslint-disable-line no-control-regex
}

/** RFC 5545 3.1: lines of at most 75 bytes, never splitting a character. */
export function foldLine(line: string): string {
  const size = new TextEncoder();
  const parts: string[] = [];
  let part = "";
  let bytes = 0;
  for (const char of line) {
    const n = size.encode(char).length;
    if (bytes + n > (parts.length === 0 ? 75 : 74)) {
      parts.push(part);
      part = "";
      bytes = 0;
    }
    part += char;
    bytes += n;
  }
  parts.push(part);
  return parts.join("\r\n ");
}

const stamp = (value: string | Date) => new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

export function buildCalendar(feed: Feed, now: Date): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MTDRB//MTDRB Go//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsText(feed.business)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const event of feed.events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${event.id}@mtdrb.net`,
      `DTSTAMP:${stamp(event.updated ?? now)}`,
      `DTSTART:${stamp(event.start)}`,
      `DTEND:${stamp(event.end)}`,
      `SUMMARY:${icsText(event.clients ? `${event.name}: ${event.clients}` : event.name)}`,
      ...(event.room ? [`LOCATION:${icsText(event.room)}`] : []),
      `STATUS:${event.cancelled ? "CANCELLED" : "CONFIRMED"}`,
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}

export async function handleFeed(req: { method: string; path: string }, deps: FeedDeps) {
  const answer = (status: number, body: string, type = "text/plain; charset=utf-8") => ({
    status,
    body: req.method === "HEAD" ? "" : body,
    headers: { "Content-Type": type, "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" },
  });
  if (req.method !== "GET" && req.method !== "HEAD") return answer(405, "Method not allowed");
  const token = /\/([0-9a-f]{64})(?:\.ics)?$/.exec(req.path)?.[1];
  if (!token) return answer(404, "Not found");
  try {
    const feed = await deps.load(token);
    if (!feed) return answer(404, "Not found");
    return answer(200, buildCalendar(feed, deps.now()), "text/calendar; charset=utf-8");
  } catch (err) {
    deps.log("could not load the feed", err);
    return answer(500, "Try again later");
  }
}
