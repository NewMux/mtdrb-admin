// Words for the owner console's newest screens (English only, like the rest of it): where a
// visit to a page came from, what a notice was about, what a problem did to people, and the
// text of a problem to hand to a developer.
import { formatDateTime } from "./platformAdmin";
import type { AppProblem, InviteKind, PageState, ProblemApp, ProblemKind } from "../types/platformAdmin";

const SOURCES: Readonly<Record<string, string>> = {
  direct: "Opened directly",
  qr: "QR code",
  instagram: "Instagram",
  whatsapp: "WhatsApp",
  google: "Google",
  tiktok: "TikTok",
  snapchat: "Snapchat",
  facebook: "Facebook",
  x: "X",
  discover: "Discover on mtdrb.net",
  app: "MTDRB Go",
  other: "Another website",
};
export const sourceName = (key: string): string => SOURCES[key] ?? key;

const INVITES: Readonly<Record<InviteKind, string>> = {
  friend: "Friends",
  business: "A business’s own link",
  member: "One member’s invite",
  community: "Communities",
};
export const inviteName = (kind: InviteKind): string => INVITES[kind] ?? kind;

/** Every kind in notice_kinds(); a new one needs its words here (platformLoops.test.ts). */
const NOTICES: Readonly<Record<string, string>> = {
  message: "A message from a gym or coach",
  free_tracking: "Free tracker given",
  booked: "Booked by staff",
  place_free: "A place on a waitlist",
  booking_cancelled: "Booking cancelled",
  class_cancelled: "Class cancelled",
  class_back: "Class back on",
  class_moved: "Class moved",
  class_soon: "Class soon",
  programme: "New programme",
  goal: "New goal",
  join_accepted: "Join request accepted",
  join_declined: "Join request declined",
  request_approved: "Membership request approved",
  request_declined: "Membership request declined",
  community_post: "Community post",
  community_event: "Community event",
  event_cancelled: "Event cancelled",
  event_back: "Event back on",
  event_moved: "Event moved",
  event_place: "A place at an event",
  event_soon: "Event soon",
  friend_joined: "A friend joined",
  friend_days: "Free days earned",
  free_days_ending: "Free days ending",
  lead: "New lead (staff)",
  join_request: "Somebody asks to join (staff)",
  membership_request: "Membership request (staff)",
  client_booked: "A client booked (staff)",
  client_cancelled: "A client cancelled (staff)",
  day_ahead: "The day ahead (staff)",
  programme_done: "Programme finished (staff)",
  form_filled: "Form filled in (staff)",
  client_linked: "A client connected (staff)",
  task: "Task (staff)",
};
export const noticeName = (kind: string): string => NOTICES[kind] ?? kind;

/** What a page's state means to somebody opening it. */
export const PAGE_STATES: Readonly<Record<PageState, { label: string; tone: "green" | "red" | "amber" | "gray"; why: string }>> = {
  live: { label: "Open to everyone", tone: "green", why: "" },
  none: { label: "No page yet", tone: "gray", why: "It gets one when it subscribes, or publishes in the marketplace." },
  off: { label: "Switched off", tone: "gray", why: "The business has switched its page off." },
  no_plan: { label: "Not shown", tone: "amber", why: "The business has no plan, so its page answers like a name nobody has." },
  hidden: { label: "Hidden by you", tone: "red", why: "You have hidden its marketplace listing, and its page with it." },
  paused: { label: "Paused", tone: "amber", why: "Public pages are paused for everybody, under Controls." },
};

export const PROBLEM_KINDS: Readonly<Record<ProblemKind, { label: string; tone: "red" | "amber" | "gray" }>> = {
  payment: { label: "Could not buy", tone: "red" },
  crash: { label: "The app closed", tone: "red" },
  screen: { label: "A page did not open", tone: "amber" },
  error: { label: "Something failed", tone: "gray" },
};

const APPS: Readonly<Record<ProblemApp, string>> = { ios: "MTDRB Go", web: "Website" };
export const problemApp = (app: ProblemApp | string | undefined): string => APPS[app as ProblemApp] ?? "MTDRB Go";

/** "1.0.0 (12) to 1.0.0 (14)", "1.0.0 (14)", or null when no report said. */
export function problemVersions(p: Pick<AppProblem, "first_version" | "last_version">): string | null {
  const { first_version: first, last_version: last } = p;
  if (!first || !last) return first ?? last;
  return first === last ? last : `${first} to ${last}`;
}

/** Everything known about a problem, as text a developer can work from. */
export function problemForDeveloper(p: AppProblem): string {
  const line = (label: string, value: string | null) => (value ? `${label}: ${value}` : null);
  return [
    `${problemApp(p.app)}: ${PROBLEM_KINDS[p.kind].label.toLowerCase()}`,
    p.message,
    "",
    line("Page", p.screen),
    line("Versions", problemVersions(p)),
    line("Last seen on", [p.last_system, p.last_language === "ar" ? "Arabic" : p.last_language === "en" ? "English" : null].filter(Boolean).join(", ") || null),
    line("Reports", `${p.reports_7d} in 7 days, ${p.reports_30d} in 30 days`),
    line("First seen", formatDateTime(p.first_seen_at)),
    line("Last seen", formatDateTime(p.last_seen_at)),
    line("Marked fixed after", p.came_back_at ? p.closed_version : null),
    line("Came back", p.came_back_at ? formatDateTime(p.came_back_at) : null),
    ...(p.stack ? ["", "Where in the code:", p.stack] : []),
  ]
    .filter((x): x is string => x !== null)
    .join("\n");
}
