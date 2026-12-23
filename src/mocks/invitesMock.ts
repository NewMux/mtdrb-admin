/**
 * Dev-only stand-in for invites (mtdrb.net/j/<code>), the business's own link and inviting
 * friends: invite_open, invite_use, invite_ask, business_invite*, join_request_matches,
 * my_friends and friend_days_start. The real rules are in
 * supabase/migrations/20270122090000_invites_and_friends.sql.
 *
 * Codes to try: MEMBER22 (a gym's code for one member), GYMLNK22 (a gym's link: the
 * "no_business" account is on its list, a "new_customer" is not and has to ask),
 * CLUBRUN2 (a community), FRNDDAYS (a friend), MEMBERUS (used) and MEMBERXP (run out).
 * Anything else is nobody's. Who is signed in is oauthMock.ts's.
 *
 * Production builds never include this file (IS_MOCK_MODE is a build-time constant);
 * scripts/check-dist-no-mock.mjs enforces that.
 */

import { addDays, isoDay } from "./memberGoalsMock";
import { DEMO_ACCOUNT_KEY, isDemoCustomer } from "./oauthMock";
import { DEMO_BUSINESS, DEMO_MEMBER_ID, demoCustomer } from "./portalMock";
import type { MockTables } from "./posMock";

type Row = Record<string, unknown>;
type MockError = { message: string; code?: string; hint?: string };
type MockResult = { data: unknown; error: MockError | null };

const ok = (data: unknown): MockResult => ({ data, error: null });
const refuse = (message: string, code: string, hint?: string): MockResult => ({ data: null, error: { message, code, hint } });

const OFFER = { friend_days: 14, reward_days: 30, needed_days: 3, yearly_rewards: 12 };
const MY_CODE = "SARAGO22";
const COMMUNITY = { kind: "community", name: "Seef Run Club", city: "Manama", members: 48 };
const BUSINESS = { business: DEMO_BUSINESS, business_kind: "gym", logo_path: null, cover_path: null };

const tidy = (code: unknown) => String(code ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();

function stored(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}
const account = (): string => stored(DEMO_ACCOUNT_KEY) ?? "admin";
/** A new business link, or the one the demo starts with. */
const LINK_KEY = "mtdrb.demoInviteLink";
function link(): { code: string; on: boolean } {
  try {
    const saved = JSON.parse(stored(LINK_KEY) ?? "null") as { code: string; on: boolean } | null;
    if (saved) return saved;
  } catch {
    // Unreadable: the first one.
  }
  return { code: "GYMLNK22", on: true };
}
function saveLink(next: { code: string; on: boolean }): void {
  try {
    window.sessionStorage.setItem(LINK_KEY, JSON.stringify(next));
  } catch {
    // Storage blocked: the change is lost with the page.
  }
}

function open(code: string): Row | null {
  const customer = stored("mock_logged_in") !== "false" && isDemoCustomer();
  if (code === "MEMBER22") return { kind: "member", state: "open", ...BUSINESS };
  if (code === "MEMBERUS") return { kind: "member", state: "used", ...BUSINESS };
  if (code === "MEMBERXP") return { kind: "member", state: "expired", ...BUSINESS };
  if (code === link().code || code === "GYMLNK22") {
    const mine = customer ? demoCustomer((s) => (s.connected ? "yours" : s.askedGym ? "asked" : "open")) : "open";
    return { kind: "business", state: link().on && code === link().code ? mine : "closed", ...BUSINESS };
  }
  if (code === "CLUBRUN2") return { ...COMMUNITY, state: "open" };
  if (code === "FRNDDAYS" || code === MY_CODE) {
    const mine = customer ? demoCustomer((s) => (code === MY_CODE ? "own" : s.friends.used ? "used" : "open")) : "open";
    return { kind: "friend", state: mine, days: OFFER.friend_days };
  }
  return null;
}

const connected = (result: string): MockResult =>
  ok({ kind: "business", result, member_id: DEMO_MEMBER_ID, tenant_id: "demo-portal-gym", tenant_name: DEMO_BUSINESS, tenant_kind: "gym" });

function use(code: string): MockResult {
  const invite = open(code);
  if (!invite) return refuse("This code is not valid or has expired", "P0002");
  return demoCustomer((state) => {
    if (invite.kind === "member") {
      if (invite.state !== "open") return refuse("This code is not valid or has expired", "P0002");
      if (state.connected) return connected("already");
      state.connected = true;
      return connected("connected");
    }
    if (invite.kind === "business") {
      if (invite.state === "closed") return refuse("This link is not in use any more", "P0002", "link_closed");
      if (state.connected) return connected("already");
      // On the gym's list with this address, or not.
      if (account() !== "no_business") return connected(state.askedGym ? "asked" : "unmatched");
      state.connected = true;
      return connected("connected");
    }
    if (invite.kind === "community") return ok({ kind: "community", result: "joined", community_id: "demo-community", name: COMMUNITY.name });
    if (invite.state === "own") return refuse("This is your own invite", "22023", "friend_own");
    if (state.friends.used) return refuse("You have used a friend's invite already", "22023", "friend_used");
    state.friends.used = true;
    // Someone whose tracker is open already keeps the days for later.
    if (account() === "customer") {
      state.friends.saved.push(OFFER.friend_days);
      return ok({ kind: "friend", result: "saved", days: OFFER.friend_days, until: null });
    }
    state.friends.until = `${addDays(isoDay(new Date()), OFFER.friend_days)}T09:00:00Z`;
    return ok({ kind: "friend", result: "started", days: OFFER.friend_days, until: state.friends.until });
  });
}

const friends = (): Row =>
  demoCustomer((s) => {
    const seen = account() !== "new_customer";
    return {
      on: true, code: MY_CODE, ...OFFER, rewards_left: seen ? 11 : 12, joined: seen ? 2 : 0, under_way: seen ? 1 : 0, earned: seen ? 1 : 0,
      saved: s.friends.saved, running_until: s.friends.until, open_anyway: account() === "customer",
    };
  });

/** Members with the same address, number or name as whoever asked, the surest first. */
function matches(tables: MockTables, id: unknown): Row[] {
  const request = tables.rows("join_requests").find((r) => r.id === id);
  if (!request) return [];
  const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "").slice(-8);
  const low = (v: unknown) => String(v ?? "").trim().toLowerCase();
  return tables.rows("members")
    .filter((m) => !m.user_id)
    .map((m) => {
      const same = [
        low(m.email) && low(m.email) === low(request.email) ? "email" : null,
        digits(m.phone).length === 8 && digits(m.phone) === digits(request.phone) ? "phone" : null,
        low(m.first_name) === low(request.first_name) && low(m.last_name) === low(request.last_name) ? "name" : null,
      ].filter(Boolean);
      return { member_id: m.id, first_name: m.first_name, last_name: m.last_name, email: m.email, phone: m.phone, plan_name: "Monthly", expiry_date: m.expiry_date, same };
    })
    .filter((m) => m.same.length > 0)
    .slice(0, 5);
}

function businessInvite(tables: MockTables): Row {
  const running = tables.rows("members").filter((m) => m.status !== "inactive");
  return {
    ...link(), works: link().on, can_edit: true, people: running.length, connected: running.filter((m) => m.user_id).length,
    no_email: running.filter((m) => !m.user_id && !m.email).length,
    waiting: tables.rows("join_requests").filter((r) => r.status === "pending" && r.via === "link").length,
  };
}

export function mockInvitesRpc(name: string, args: Row = {}, tables: MockTables): MockResult | undefined {
  switch (name) {
    case "invite_open":
      return ok(open(tidy(args.p_code)));
    case "invite_use":
      return use(tidy(args.p_code));
    case "invite_ask": {
      if (!String(args.p_first_name ?? "").trim()) return refuse("Please enter your name", "22023");
      demoCustomer((s) => { s.askedGym = true; });
      return connected("asked");
    }
    case "my_friends":
      return ok(friends());
    case "friend_days_start": {
      if (account() === "customer") return refuse("Your tracker is open already. Your free days stay saved.", "22023", "days_not_needed");
      const started = demoCustomer((s) => {
        const days = s.friends.saved.shift();
        if (days) s.friends.until = `${addDays(isoDay(new Date()), days)}T09:00:00Z`;
        return Boolean(days);
      });
      return started ? ok(friends()) : refuse("You have no free days saved", "22023", "days_none");
    }
    case "business_invite":
      return ok(businessInvite(tables));
    case "business_invite_save":
      saveLink({ ...link(), on: args.p_on === true });
      return ok(businessInvite(tables));
    case "business_invite_renew":
      saveLink({ code: `GYM${String(Math.floor(Math.random() * 90_000) + 10_000).replace(/[01]/g, "7")}`, on: true });
      return ok(businessInvite(tables));
    case "join_request_matches":
      return ok(matches(tables, args.p_request_id));
    default:
      return undefined;
  }
}
