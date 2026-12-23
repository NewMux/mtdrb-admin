// Invites (mtdrb.net/j/<code>), the business's own link for the people it already has, and
// inviting friends. The rules are in supabase/migrations/20270122090000_invites_and_friends.sql.

import { callRpc, isRecord, numberOf, records, RefusedError, textOf, textOrNull } from "./rpc";

export const INVITE_KINDS = ["member", "business", "community", "friend"] as const;
export type InviteKind = (typeof INVITE_KINDS)[number];
/** Open, or why not: "yours" is connected already, "asked" waits for the business, "own" is one's own friend code. */
export const INVITE_STATES = ["open", "used", "expired", "closed", "yours", "asked", "own", "not_new"] as const;
export type InviteState = (typeof INVITE_STATES)[number];

export interface Invite {
  kind: InviteKind;
  state: InviteState;
  /** The business or the community; empty for a friend's, who is not named. */
  name: string;
  businessKind: "gym" | "trainer";
  logoPath: string | null;
  coverPath: string | null;
  city: string | null;
  members: number;
  /** Free days a friend's invite gives. */
  days: number;
}

/** Null for a code that is nobody's. */
export function parseInvite(data: unknown): Invite | null {
  if (!isRecord(data)) return null;
  const kind = INVITE_KINDS.find((k) => k === data.kind);
  if (!kind) return null;
  return {
    kind,
    // One this page does not know yet is closed to it.
    state: INVITE_STATES.find((s) => s === data.state) ?? "closed",
    name: textOf(kind === "community" ? data.name : data.business),
    businessKind: data.business_kind === "trainer" ? "trainer" : "gym",
    logoPath: textOrNull(data.logo_path), coverPath: textOrNull(data.cover_path),
    city: textOrNull(data.city), members: numberOf(data.members), days: numberOf(data.days),
  };
}

/** What a code is. `count` it only when a person sees the page. */
export const openInvite = async (code: string, count: boolean): Promise<Invite | null> =>
  parseInvite(await callRpc("invite_open", { p_code: code, p_count: count }));

export const INVITE_RESULTS = ["connected", "already", "asked", "unmatched", "joined", "started", "saved"] as const;
export interface InviteResult {
  result: (typeof INVITE_RESULTS)[number];
  name: string;
  days: number;
  /** When free days that have started end. */
  until: string | null;
}

export function parseInviteResult(data: unknown): InviteResult {
  const d = isRecord(data) ? data : {};
  const result = INVITE_RESULTS.find((r) => r === d.result);
  if (!result) throw new RefusedError("failed", "Unexpected reply from the server");
  return { result, name: textOf(d.tenant_name) || textOf(d.name), days: numberOf(d.days), until: textOrNull(d.until) };
}

/** Connects, joins or starts whatever the code is for, as the signed-in person. */
export const acceptInvite = async (code: string): Promise<InviteResult> => parseInviteResult(await callRpc("invite_use", { p_code: code }));

/** For a business that has no member with this address: says who is asking, and staff choose. */
export const askBusiness = async (code: string, who: { firstName: string; lastName: string; phone: string }): Promise<InviteResult> =>
  parseInviteResult(await callRpc("invite_ask", { p_code: code, p_first_name: who.firstName, p_last_name: who.lastName, p_phone: who.phone || null }));

/** Why an invite did not go through, as a key under invite.errors. */
export const INVITE_ERRORS = [
  "badCode", "codeUsed", "alreadyConnected", "link_closed", "friend_own", "friend_used", "friend_not_new", "paused",
  "banned", "days_not_needed", "days_none", "name", "phone", "tooMany", "tomorrow", "signIn", "failed",
] as const;
export type InviteErrorKey = (typeof INVITE_ERRORS)[number];

const SENTENCES: ReadonlyArray<readonly [RegExp, InviteErrorKey]> = [
  [/^This code is not valid/, "badCode"],
  [/^This membership is already connected/, "codeUsed"],
  [/^Your account is already connected/, "alreadyConnected"],
  [/^You can't join this community/, "banned"],
  [/^Please enter your name/, "name"],
  [/^Phone number is too long/, "phone"],
  [/^Too many requests today/, "tomorrow"],
  [/^Too many/, "tooMany"],
  [/^Sign in first/, "signIn"],
];
export function inviteErrorKey(err: unknown): InviteErrorKey {
  if (!(err instanceof RefusedError)) return "failed";
  return INVITE_ERRORS.find((k) => k === err.key && k !== "failed") ?? SENTENCES.find(([starts]) => starts.test(err.message))?.[1] ?? "failed";
}
/** Refused for good, so there is nothing to try again. */
export const isFinal = (key: InviteErrorKey): boolean => !["name", "phone", "tooMany", "tomorrow", "signIn", "failed"].includes(key);

// --- The business's own link ------------------------------------------------------------

export interface BusinessInvite {
  code: string;
  on: boolean;
  /** Off, paused by MTDRB or without a plan: nobody can connect with it. */
  works: boolean;
  canEdit: boolean;
  /** Everyone whose membership is running, and how many of them use the app. */
  people: number;
  connected: number;
  /** Not connected and without an email address: they have to ask. */
  noEmail: number;
  /** Requests from the link nobody has answered. */
  waiting: number;
}

export function parseBusinessInvite(data: unknown): BusinessInvite {
  if (!isRecord(data) || !textOf(data.code)) throw new RefusedError("failed", "Unexpected reply from the server");
  return {
    code: textOf(data.code), on: data.on === true, works: data.works === true, canEdit: data.can_edit === true,
    people: numberOf(data.people), connected: numberOf(data.connected), noEmail: numberOf(data.no_email), waiting: numberOf(data.waiting),
  };
}

export const fetchBusinessInvite = async (): Promise<BusinessInvite> => parseBusinessInvite(await callRpc("business_invite"));
export const saveBusinessInvite = async (on: boolean): Promise<BusinessInvite> => parseBusinessInvite(await callRpc("business_invite_save", { p_on: on }));
/** A new code. Every poster and message with the old one stops working. */
export const renewBusinessInvite = async (): Promise<BusinessInvite> => parseBusinessInvite(await callRpc("business_invite_renew"));

// --- Who a request probably is ----------------------------------------------------------

export interface RequestMatch {
  memberId: string;
  name: string;
  email: string | null;
  phone: string | null;
  plan: string | null;
  expiryDate: string | null;
  same: Array<"email" | "phone" | "name">;
}

export function parseRequestMatches(data: unknown): RequestMatch[] {
  return records(data).flatMap((m) =>
    textOf(m.member_id)
      ? [{
          memberId: textOf(m.member_id), name: [textOf(m.first_name), textOf(m.last_name)].filter(Boolean).join(" "),
          email: textOrNull(m.email), phone: textOrNull(m.phone), plan: textOrNull(m.plan_name), expiryDate: textOrNull(m.expiry_date),
          same: (["email", "phone", "name"] as const).filter((s) => Array.isArray(m.same) && m.same.includes(s)),
        }]
      : []);
}

/** Members who are not connected yet and look like whoever asked, the surest first. */
export const fetchRequestMatches = async (requestId: string): Promise<RequestMatch[]> =>
  parseRequestMatches(await callRpc("join_request_matches", { p_request_id: requestId }));

// --- Friends ----------------------------------------------------------------------------

export interface MyFriends {
  on: boolean;
  code: string;
  /** Days free for the friend, and for me when they have logged on `neededDays` days. */
  friendDays: number;
  rewardDays: number;
  neededDays: number;
  rewardsLeft: number;
  joined: number;
  underWay: number;
  earned: number;
  /** Free days waiting to be started, each as it was earned. */
  saved: number[];
  runningUntil: string | null;
  /** A subscription, a business or MTDRB opens the tracker now. */
  openAnyway: boolean;
}

export function parseMyFriends(data: unknown): MyFriends {
  if (!isRecord(data) || !textOf(data.code)) throw new RefusedError("failed", "Unexpected reply from the server");
  return {
    on: data.on === true, code: textOf(data.code), friendDays: numberOf(data.friend_days), rewardDays: numberOf(data.reward_days),
    neededDays: numberOf(data.needed_days), rewardsLeft: numberOf(data.rewards_left), joined: numberOf(data.joined), underWay: numberOf(data.under_way),
    earned: numberOf(data.earned), saved: Array.isArray(data.saved) ? data.saved.map(numberOf).filter((d) => d > 0) : [],
    runningUntil: textOrNull(data.running_until), openAnyway: data.open_anyway === true,
  };
}

export const fetchMyFriends = async (): Promise<MyFriends> => parseMyFriends(await callRpc("my_friends"));
/** Starts the free days that have waited longest. */
export const startFreeDays = async (): Promise<MyFriends> => parseMyFriends(await callRpc("friend_days_start"));
