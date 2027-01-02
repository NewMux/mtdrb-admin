// Demo stand-in for 20270113090000_owner_console_controls.sql: community reports,
// communities, marketplace listings, switches, announcements, a business's details,
// sign-in help and who has owner access, with the database's refusals. Switches and
// announcements are kept in sessionStorage, so what the demo's owner turns off or
// announces shows on the other demo screens too. Nothing runs when this is imported.

export interface MockResult {
  data: unknown;
  error: { message: string; code?: string; hint?: string } | null;
}

export interface MockBusiness {
  id: string;
  name: string;
  kind: "gym" | "trainer";
  country: string | null;
  members: number;
}

/** What this module needs from the rest of the console's demo backend. */
export interface ControlsDeps {
  businesses: MockBusiness[];
  hasPlan: (id: string) => boolean;
  findAccount: (userId: unknown) => { user: { user_id: string; email: string } } | null;
  emailConfirmed: (userId: string) => boolean;
  confirmEmail: (userId: string) => void;
  customerEmail: (userId: string) => string | null;
  logAudit: (action: string, businessId: string | null, details: Record<string, unknown>) => void;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const back = (ms: number) => new Date(Date.now() - ms).toISOString();
const fail = (message: string, code = "22023", hint?: string): MockResult => ({ data: null, error: { message, code, hint } });
const ok = (data: unknown): MockResult => ({ data, error: null });

// --- Switches and announcements, shared with the other demo screens

/** sessionStorage key: { off: SwitchKey[], changed: SwitchKey[], announcements: MockAnnouncement[] } */
export const DEMO_CONTROLS_KEY = "mtdrb.demoControls";
const SWITCH_KEYS = ["gym_signups", "trainer_signups", "marketplace", "communities", "ai_connector", "reminders", "notifications", "public_pages", "friend_invites", "recipes"];

interface MockAnnouncement {
  id: string;
  audience: string;
  tone: string;
  message_en: string;
  message_ar: string;
  starts_at: string;
  ends_at: string | null;
  created_at: string;
}
interface DemoControls {
  off: string[];
  changed: Record<string, string>;
  announcements: MockAnnouncement[];
}

function readControls(): DemoControls {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(DEMO_CONTROLS_KEY) ?? "{}") as Partial<DemoControls>;
    return { off: stored.off ?? [], changed: stored.changed ?? {}, announcements: stored.announcements ?? [] };
  } catch {
    return { off: [], changed: {}, announcements: [] };
  }
}

function writeControls(next: DemoControls): void {
  try {
    window.sessionStorage.setItem(DEMO_CONTROLS_KEY, JSON.stringify(next));
  } catch {
    // storage unavailable: the change lasts no longer than the call
  }
}

const announcementState = (a: MockAnnouncement): "live" | "scheduled" | "ended" =>
  a.ends_at && Date.parse(a.ends_at) <= Date.now() ? "ended" : Date.parse(a.starts_at) > Date.now() ? "scheduled" : "live";

/** What anyone's app reads: app_switches(), my_announcements(), marketplace_listing_notice(). */
export function mockAppNoticesRpc(name: string, audience: "gyms" | "trainers" | "customers"): MockResult | null {
  if (name === "app_switches") {
    const { off } = readControls();
    return ok(Object.fromEntries(SWITCH_KEYS.map((k) => [k, !off.includes(k)])));
  }
  if (name === "my_announcements") {
    return ok(
      readControls()
        .announcements.filter((a) => announcementState(a) === "live" && (a.audience === "everyone" || a.audience === audience))
        .slice(0, 3)
        .map(({ id, tone, message_en, message_ar }) => ({ id, tone, message_en, message_ar })),
    );
  }
  if (name === "marketplace_listing_notice") return ok(null);
  return null;
}

// --- The owner's side

let offerNow: { friend_days: number; reward_days: number; needed_days: number; yearly_rewards: number; updated_at: string } | null = null;
const friendOffer = () => ({
  ...(offerNow ?? { friend_days: 14, reward_days: 30, needed_days: 3, yearly_rewards: 12, updated_at: back(12 * DAY) }),
  on: !readControls().off.includes("friend_invites"),
  codes: 214, joined: 63, joined_30: 41, active: 38, bought: 17, running: 22, saved_days: 480,
});

interface MockCommunity {
  id: string;
  name: string;
  description: string;
  city: string | null;
  country: string | null;
  is_public: boolean;
  created_at: string;
  owner_id: string;
  members: number;
  posts: number;
  last_post_at: string | null;
}
interface MockReport {
  id: string;
  community_id: string;
  created_at: string;
  reason: string;
  note: string | null;
  resolved_at: string | null;
  resolution: "dismissed" | "post_removed" | null;
  post: { id: string; kind: string; title: string; body: string; location: string | null; created_at: string; author_id: string } | null;
}
interface MockListing {
  tenant_id: string;
  published: boolean;
  headline: string;
  bio: string;
  offer: string | null;
  city: string;
  price_from: number | null;
  currency: string;
  rating_avg: number | null;
  rating_count: number;
  waiting_requests: number;
  hidden_reason: string | null;
  hidden_at: string | null;
}
interface State {
  communities: MockCommunity[];
  reports: MockReport[];
  listings: MockListing[];
  settings: Map<string, { name: string; country: string | null; timezone: string | null; currency: string | null }>;
}

let state: State | null = null;

function world(): State {
  if (state) return state;
  const community = (
    id: string, name: string, owner_id: string, members: number, posts: number, is_public = true, city: string | null = "Manama",
  ): MockCommunity => ({
    id, name, owner_id, members, posts, is_public, city, country: "BH",
    description: `${name}: training together, all levels welcome.`,
    created_at: back(members * DAY), last_post_at: posts > 0 ? back(posts * 5 * HOUR) : null,
  });
  const listing = (tenant_id: string, headline: string, city: string, extra: Partial<MockListing> = {}): MockListing => ({
    tenant_id, headline, city, published: true, bio: "Small groups, clear plans and coaches who know your name.", offer: null,
    price_from: 25, currency: "BHD", rating_avg: null, rating_count: 0, waiting_requests: 0, hidden_reason: null, hidden_at: null, ...extra,
  });
  state = {
    communities: [
      community("demo-com-1", "Corniche Morning Runners", "demo-c-1", 64, 12),
      community("demo-com-2", "Pearl Runners", "demo-c-2", 31, 7),
      community("demo-com-3", "Beginner Lifters", "demo-c-5", 22, 4),
      community("demo-com-4", "Coaches' Corner", "demo-c-6", 9, 2, false, null),
      community("demo-com-5", "Weekend Hikers", "demo-c-6", 17, 0),
      community("demo-com-6", "Padel Fridays", "demo-c-6", 12, 3, false),
    ],
    reports: [
      {
        id: "demo-rep-1", community_id: "demo-com-2", created_at: back(5 * HOUR), reason: "spam", note: "Same advert every day",
        resolved_at: null, resolution: null,
        post: {
          id: "demo-post-1", kind: "update", title: "Cheap supplements, message me", body: "Half price this week only. Send me your number.",
          location: null, created_at: back(8 * HOUR), author_id: "demo-c-4",
        },
      },
      {
        id: "demo-rep-0", community_id: "demo-com-1", created_at: back(12 * DAY), reason: "other", note: null,
        resolved_at: back(11 * DAY), resolution: "dismissed", post: null,
      },
    ],
    listings: [
      listing("demo-t-8", "Strength and classes in Seef", "Manama", { rating_avg: 4.7, rating_count: 12, waiting_requests: 2, offer: "First week free" }),
      listing("demo-t-9", "Online and in-person coaching", "Kuwait City", { currency: "KWD", price_from: 40, rating_avg: 4.9, rating_count: 7 }),
      listing("demo-t-4", "Three branches, one membership", "Manama"),
      listing("demo-t-7", "CrossFit by the sea", "Jeddah", { currency: "SAR", price_from: 300 }),
      listing("demo-t-10", "Fitness for new mothers", "Dubai", { currency: "AED", price_from: 250, published: false }),
    ],
    settings: new Map(),
  };
  return state;
}

const badReason = (args: Record<string, unknown>): MockResult | null => {
  const reason = String(args.p_reason ?? "").trim();
  return reason.length < 3 || reason.length > 500 ? fail("A reason of 3 to 500 characters is required") : null;
};
const page = <T>(rows: T[], args: Record<string, unknown>) => {
  const limit = Math.min(Math.max(Number(args.p_limit ?? 25), 1), 100);
  const offset = Math.max(Number(args.p_offset ?? 0), 0);
  return rows.slice(offset, offset + limit);
};

/** How many communities and open reports there are, for the dashboard's overview. */
export function mockCommunityFacts() {
  const w = world();
  const open = w.reports.filter((r) => !r.resolved_at);
  return {
    total: w.communities.length,
    open_reports: open.length,
    oldest_open_report_at: open.map((r) => r.created_at).sort()[0] ?? null,
  };
}

const TIME_ZONES: Record<string, string> = {
  BH: "Asia/Bahrain", KW: "Asia/Kuwait", OM: "Asia/Muscat", QA: "Asia/Qatar", SA: "Asia/Riyadh", AE: "Asia/Dubai",
};
const CURRENCIES: Record<string, string> = { BH: "BHD", KW: "KWD", OM: "OMR", QA: "QAR", SA: "SAR", AE: "AED" };

export function mockPlatformControls(name: string, args: Record<string, unknown>, deps: ControlsDeps): MockResult | null {
  switch (name) {
    case "platform_list_reports": {
      const w = world();
      const status = args.p_status ?? "open";
      if (status !== "open" && status !== "closed") return fail("Unknown status");
      const rows = w.reports
        .filter((r) => (status === "open" ? !r.resolved_at : !!r.resolved_at))
        .sort((a, b) =>
          status === "open"
            ? Date.parse(a.created_at) - Date.parse(b.created_at)
            : Date.parse(b.resolved_at ?? "") - Date.parse(a.resolved_at ?? ""),
        );
      return ok({
        total: rows.length,
        open: w.reports.filter((r) => !r.resolved_at).length,
        rows: page(rows, args).map(({ community_id, post, ...r }) => {
          const c = w.communities.find((x) => x.id === community_id) as MockCommunity;
          return {
            ...r,
            community: {
              id: c.id, name: c.name, description: c.description, is_public: c.is_public, owner_id: c.owner_id,
              owner_email: deps.customerEmail(c.owner_id), members: c.members,
            },
            post: post ? { ...post, author_email: deps.customerEmail(post.author_id) } : null,
          };
        }),
      });
    }

    case "platform_resolve_report": {
      const bad = badReason(args);
      if (bad) return bad;
      const w = world();
      if (args.p_action !== "dismiss" && args.p_action !== "remove_post") return fail("Unknown action");
      const report = w.reports.find((r) => r.id === args.p_id);
      if (!report) return fail("Report not found", "P0002");
      if (report.resolved_at) return fail("This report is already closed", "55000");
      const community = w.communities.find((c) => c.id === report.community_id) as MockCommunity;
      const reason = String(args.p_reason).trim();
      const now = new Date().toISOString();
      if (args.p_action === "dismiss") {
        Object.assign(report, { resolved_at: now, resolution: "dismissed" });
        deps.logAudit("dismiss_report", null, { reason, name: community.name, user_id: community.owner_id });
        return ok({ id: report.id, resolution: "dismissed" });
      }
      const post = report.post;
      if (!post) return fail("This report is not about a post, or the post is already gone", "55000");
      const same = w.reports.filter((r) => !r.resolved_at && r.post?.id === post.id);
      same.forEach((r) => Object.assign(r, { resolved_at: now, resolution: "post_removed", post: null }));
      community.posts = Math.max(0, community.posts - 1);
      deps.logAudit("remove_post", null, { reason, name: community.name, reports: same.length, user_id: post.author_id });
      return ok({ id: report.id, resolution: "post_removed" });
    }

    case "platform_list_communities": {
      const w = world();
      const filter = String(args.p_filter ?? "all");
      if (!["all", "public", "private", "reported"].includes(filter)) return fail("Unknown filter");
      const search = String(args.p_search ?? "").trim().toLowerCase();
      const openReports = (id: string) => w.reports.filter((r) => !r.resolved_at && r.community_id === id).length;
      const rows = w.communities
        .map((c) => ({ ...c, owner_email: deps.customerEmail(c.owner_id), open_reports: openReports(c.id) }))
        .filter((c) => !search || c.name.toLowerCase().includes(search) || (c.owner_email ?? "").toLowerCase().includes(search))
        .filter((c) => filter === "all" || (filter === "reported" ? c.open_reports > 0 : c.is_public === (filter === "public")));
      return ok({ total: rows.length, rows: page(rows, args) });
    }

    case "platform_delete_community": {
      const bad = badReason(args);
      if (bad) return bad;
      const w = world();
      const community = w.communities.find((c) => c.id === args.p_id);
      if (!community) return fail("Community not found", "P0002");
      if (String(args.p_confirm_name ?? "").trim() !== community.name) {
        return fail("The confirmation name does not match this community");
      }
      w.communities = w.communities.filter((c) => c !== community);
      w.reports = w.reports.filter((r) => r.community_id !== community.id);
      deps.logAudit("delete_community", null, {
        reason: String(args.p_reason).trim(), name: community.name, user_id: community.owner_id,
      });
      return ok({ id: community.id, deleted: true });
    }

    case "platform_list_listings": {
      const w = world();
      const filter = String(args.p_filter ?? "all");
      if (!["all", "live", "hidden", "waiting", "off"].includes(filter)) return fail("Unknown filter");
      const search = String(args.p_search ?? "").trim().toLowerCase();
      const all = w.listings.flatMap((l) => {
        const business = deps.businesses.find((b) => b.id === l.tenant_id);
        if (!business) return [];
        const { published, ...rest } = l;
        const listingState = l.hidden_at ? "hidden" : !published ? "off" : deps.hasPlan(l.tenant_id) ? "live" : "waiting";
        return [{
          ...rest, name: business.name, kind: business.kind, country: business.country, state: listingState,
          cover_path: null, logo_path: null, updated_at: back(3 * DAY),
        }];
      });
      const n = (s: string) => all.filter((l) => l.state === s).length;
      const rows = all
        .filter((l) => !search || l.name.toLowerCase().includes(search) || l.city.toLowerCase().includes(search))
        .filter((l) => filter === "all" || l.state === filter);
      return ok({
        total: rows.length,
        counts: { all: all.length, live: n("live"), hidden: n("hidden"), waiting: n("waiting"), off: n("off") },
        rows: page(rows, args),
      });
    }

    case "platform_hide_listing":
    case "platform_show_listing": {
      const bad = badReason(args);
      if (bad) return bad;
      const business = deps.businesses.find((b) => b.id === args.p_tenant_id);
      if (!business) return fail("Tenant not found", "P0002");
      const listing = world().listings.find((l) => l.tenant_id === business.id);
      const reason = String(args.p_reason).trim();
      if (name === "platform_hide_listing") {
        if (listing) Object.assign(listing, { hidden_reason: reason, hidden_at: new Date().toISOString() });
        deps.logAudit("hide_listing", business.id, { reason });
      } else {
        if (!listing?.hidden_at) return fail("This listing is not hidden", "55000");
        Object.assign(listing, { hidden_reason: null, hidden_at: null });
        deps.logAudit("show_listing", business.id, { reason });
      }
      return ok(null);
    }

    case "platform_list_switches": {
      const { off, changed } = readControls();
      return ok(
        SWITCH_KEYS.map((key) => ({
          key, enabled: !off.includes(key), updated_at: changed[key] ?? back(30 * DAY), changed: key in changed,
        })),
      );
    }

    case "platform_reminders_summary":
      return ok({ email_ready: true, seen_at: back(6 * MIN), businesses: 7, emailed_7d: 184, in_app_7d: 61, by_hand_7d: 23, waiting_email: 4, failed_7d: 2 });

    case "platform_set_switch": {
      const bad = badReason(args);
      if (bad) return bad;
      if (typeof args.p_enabled !== "boolean") return fail("Choose on or off");
      const key = String(args.p_key);
      if (!SWITCH_KEYS.includes(key)) return fail("Unknown switch");
      const controls = readControls();
      writeControls({
        ...controls,
        off: args.p_enabled ? controls.off.filter((k) => k !== key) : [...new Set([...controls.off, key])],
        changed: { ...controls.changed, [key]: new Date().toISOString() },
      });
      deps.logAudit("set_switch", null, { reason: String(args.p_reason).trim(), key, enabled: args.p_enabled });
      return ok(null);
    }

    case "platform_friend_offer":
      return ok(friendOffer());

    case "platform_friend_offer_save": {
      const bad = badReason(args);
      if (bad) return bad;
      const within = (value: unknown, min: number, max: number) => Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
      if (!within(args.p_friend_days, 1, 60) || !within(args.p_reward_days, 0, 60) || !within(args.p_needed_days, 1, 14) || !within(args.p_yearly_rewards, 1, 50)) {
        return fail("A number is out of range");
      }
      const offer = {
        friend_days: Number(args.p_friend_days), reward_days: Number(args.p_reward_days), needed_days: Number(args.p_needed_days), yearly_rewards: Number(args.p_yearly_rewards),
      };
      offerNow = { ...offer, updated_at: new Date().toISOString() };
      deps.logAudit("set_friend_offer", null, { ...offer, reason: String(args.p_reason).trim() });
      return ok(friendOffer());
    }

    case "platform_list_announcements":
      return ok(readControls().announcements.map((a) => ({ ...a, state: announcementState(a) })));

    case "platform_save_announcement": {
      const text = (value: unknown) => String(value ?? "").trim();
      const message_en = text(args.p_message_en);
      const message_ar = text(args.p_message_ar);
      if (!["everyone", "gyms", "trainers", "customers"].includes(String(args.p_audience))) return fail("Choose who sees it");
      if (!["info", "warning"].includes(String(args.p_tone))) return fail("Unknown tone");
      if ([message_en, message_ar].some((m) => m.length < 3 || m.length > 300)) {
        return fail("Write the message in English and Arabic, 3 to 300 characters each");
      }
      const controls = readControls();
      const existing = args.p_id ? controls.announcements.find((a) => a.id === args.p_id) : undefined;
      if (args.p_id && (!existing || announcementState(existing) === "ended")) {
        return fail("This announcement has ended or is gone", "55000");
      }
      const starts_at = (args.p_starts_at as string | null) ?? existing?.starts_at ?? new Date().toISOString();
      const ends_at = (args.p_ends_at as string | null) ?? null;
      if (ends_at && Date.parse(ends_at) <= Math.max(Date.parse(starts_at), Date.now())) {
        return fail("It must end after it starts, and in the future");
      }
      const saved: MockAnnouncement = {
        id: existing?.id ?? `demo-ann-${Date.now()}`, audience: String(args.p_audience), tone: String(args.p_tone),
        message_en, message_ar, starts_at, ends_at, created_at: existing?.created_at ?? new Date().toISOString(),
      };
      writeControls({
        ...controls,
        announcements: existing
          ? controls.announcements.map((a) => (a.id === saved.id ? saved : a))
          : [saved, ...controls.announcements],
      });
      deps.logAudit("save_announcement", null, { audience: saved.audience, message: message_en });
      return ok(saved.id);
    }

    case "platform_end_announcement": {
      const controls = readControls();
      const existing = controls.announcements.find((a) => a.id === args.p_id);
      if (!existing) return fail("Announcement not found", "P0002");
      if (announcementState(existing) === "ended") return fail("This announcement has already ended", "55000");
      const scheduled = announcementState(existing) === "scheduled";
      const now = new Date().toISOString();
      writeControls({
        ...controls,
        announcements: controls.announcements.map((a) =>
          a.id === existing.id ? { ...a, starts_at: scheduled ? now : a.starts_at, ends_at: now } : a,
        ),
      });
      deps.logAudit("end_announcement", null, { audience: existing.audience, message: existing.message_en });
      return ok(null);
    }

    case "platform_business_settings":
    case "platform_update_business": {
      const w = world();
      const business = deps.businesses.find((b) => b.id === args.p_tenant_id);
      if (!business) return fail("Tenant not found", "P0002");
      const current = w.settings.get(business.id) ?? {
        name: business.name, country: business.country, timezone: TIME_ZONES[business.country ?? ""] ?? null,
        currency: CURRENCIES[business.country ?? ""] ?? null,
      };
      const locked = business.members > 20;
      if (name === "platform_business_settings") {
        const listing = w.listings.find((l) => l.tenant_id === business.id);
        return ok({
          tenant_id: business.id, ...current, currency_locked: locked, two_step_required: business.id === "demo-t-4",
          listing: listing
            ? { published: listing.published, hidden: !!listing.hidden_at, hidden_reason: listing.hidden_reason, hidden_at: listing.hidden_at }
            : null,
        });
      }
      const bad = badReason(args);
      if (bad) return bad;
      const next = { ...current };
      const changes: Record<string, [string | null, string | null]> = {};
      for (const field of ["name", "country", "timezone", "currency"] as const) {
        const value = args[`p_${field}`];
        if (typeof value !== "string" || value === current[field]) continue;
        if (field === "currency" && locked) {
          return fail("This business has already recorded money, so its currency cannot be changed", "55000");
        }
        changes[field] = [current[field], value];
        next[field] = value;
      }
      if (Object.keys(changes).length === 0) return fail("Nothing to change");
      w.settings.set(business.id, next);
      business.name = next.name;
      business.country = next.country;
      deps.logAudit("update_business", business.id, { reason: String(args.p_reason).trim(), changes });
      return ok(null);
    }

    case "platform_confirm_email":
    case "platform_record_sign_in_email": {
      if (name === "platform_confirm_email") {
        const bad = badReason(args);
        if (bad) return bad;
      } else if (args.p_kind !== "reset" && args.p_kind !== "confirmation") return fail("Unknown email");
      const account = deps.findAccount(args.p_user_id);
      if (!account) return fail("User not found", "P0002");
      const { user_id, email } = account.user;
      if ((name === "platform_confirm_email" || args.p_kind === "confirmation") && deps.emailConfirmed(user_id)) {
        return fail("This email is already confirmed", "55000");
      }
      if (name === "platform_confirm_email") {
        deps.confirmEmail(user_id);
        deps.logAudit("confirm_email", null, { reason: String(args.p_reason).trim(), email, user_id });
        return ok(null);
      }
      deps.logAudit(args.p_kind === "reset" ? "send_reset_email" : "send_confirmation_email", null, { email, user_id });
      return ok(email);
    }

    case "platform_list_owners":
      return ok([
        { email: "owner@mtdrb.example", note: "Founder", added_at: back(200 * DAY), last_sign_in_at: back(2 * HOUR), authenticators: 1, is_you: true },
      ]);

    default:
      return null;
  }
}
