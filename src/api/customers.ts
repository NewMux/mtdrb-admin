// Client side of the customer app and the marketplace
// (supabase/migrations/20261211090000_trainers_portal_marketplace.sql).
//
// Gyms publish a marketplace profile, answer join requests from people who found
// them in the MTDRB Go app, answer membership requests (renew / freeze / cancel)
// from members who use the app, and hand members a one-time code to connect it.
// Who may do what is enforced by the database; these functions only call it and
// check what comes back.

import { supabase } from "../supabaseClient";

export class CustomerAppError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "CustomerAppError";
    this.code = code;
  }
}

type DbError = { message: string; code?: string } | null;
type RpcResult = PromiseLike<{ data: unknown; error: DbError }>;
type Query = PromiseLike<{ data: unknown; error: DbError }> & {
  eq: (column: string, value: unknown) => Query;
  in: (column: string, values: unknown[]) => Query;
  order: (column: string, options?: { ascending?: boolean }) => Query;
  limit: (n: number) => Query;
  maybeSingle: () => Query;
};
type StorageResult = PromiseLike<{ data: unknown; error: { message: string } | null }>;
const client = supabase as unknown as {
  rpc: (fn: string, args?: Record<string, unknown>) => RpcResult;
  storage: {
    from: (bucket: string) => {
      upload: (path: string, file: Blob, options?: { contentType?: string; upsert?: boolean }) => StorageResult;
      remove: (paths: string[]) => StorageResult;
      getPublicUrl: (path: string) => { data: { publicUrl: string } };
    };
  };
  from: (table: string) => {
    select: (columns: string) => Query;
    upsert: (row: Record<string, unknown>, options?: { onConflict?: string }) => Query;
    update: (row: Record<string, unknown>) => Query;
  };
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return null;
};
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);

function fail(error: { message: string; code?: string }): never {
  throw new CustomerAppError(error.code === "42501" ? "You do not have access to this." : error.message, error.code);
}

async function call(fn: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await client.rpc(fn, args);
  if (error) fail(error);
  return data;
}

// --- Marketplace profile ------------------------------------------------------

export interface MarketplaceProfile {
  published: boolean;
  headline: string;
  bio: string;
  city: string;
  countryCode: string;
  specialties: string[];
  languages: string[];
  priceFrom: number | null;
  currency: string;
  offersInPerson: boolean;
  offersOnline: boolean;
  showPlans: boolean;
  acceptingClients: boolean;
  /** Files in the public marketplace-media bucket, under listings/<tenant id>/ */
  coverPath: string | null;
  logoPath: string | null;
  /** A short line such as "First week free", shown as a tag in the app */
  offer: string;
}

export const EMPTY_MARKETPLACE_PROFILE: MarketplaceProfile = {
  published: false,
  headline: "",
  bio: "",
  city: "",
  countryCode: "",
  specialties: [],
  languages: [],
  priceFrom: null,
  currency: "",
  offersInPerson: true,
  offersOnline: false,
  showPlans: true,
  acceptingClients: true,
  coverPath: null,
  logoPath: null,
  offer: "",
};

export function parseMarketplaceProfile(row: unknown): MarketplaceProfile | null {
  if (!isRecord(row)) return null;
  return {
    published: row.published === true,
    headline: str(row.headline) ?? "",
    bio: str(row.bio) ?? "",
    city: str(row.city) ?? "",
    countryCode: str(row.country_code) ?? "",
    specialties: strings(row.specialties),
    languages: strings(row.languages),
    priceFrom: num(row.price_from),
    currency: str(row.currency) ?? "",
    offersInPerson: row.offers_in_person !== false,
    offersOnline: row.offers_online === true,
    showPlans: row.show_plans !== false,
    acceptingClients: row.accepting_clients !== false,
    coverPath: str(row.cover_path),
    logoPath: str(row.logo_path),
    offer: str(row.offer) ?? "",
  };
}

/** "Strength, HIIT ,, yoga" -> ["Strength", "HIIT", "yoga"]: trimmed, no blanks or repeats, at most `max`. */
export function splitList(text: string, max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[,\n،]/)) {
    const item = raw.trim().slice(0, 40);
    const key = item.toLowerCase();
    if (!item || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length === max) break;
  }
  return out;
}

/** Problems that would make the database refuse the row, as i18n keys under customers.marketplace.errors. */
export function validateMarketplaceProfile(p: MarketplaceProfile): string[] {
  const errors: string[] = [];
  if (p.published && !p.headline.trim()) errors.push("headlineRequired");
  if (p.headline.length > 120) errors.push("headlineTooLong");
  if (p.bio.length > 2000) errors.push("bioTooLong");
  if (p.city.length > 80) errors.push("cityTooLong");
  if (p.countryCode && !/^[A-Z]{2}$/.test(p.countryCode)) errors.push("countryInvalid");
  if (p.currency && !/^[A-Z]{3}$/.test(p.currency)) errors.push("currencyInvalid");
  if (p.priceFrom !== null && (!Number.isFinite(p.priceFrom) || p.priceFrom < 0)) errors.push("priceInvalid");
  if (!p.offersInPerson && !p.offersOnline) errors.push("noFormat");
  if (p.offer.trim().length > 60) errors.push("offerTooLong");
  return errors;
}

export function toMarketplaceRow(tenantId: string, p: MarketplaceProfile): Record<string, unknown> {
  const blank = (s: string) => (s.trim() ? s.trim() : null);
  return {
    tenant_id: tenantId,
    published: p.published,
    headline: blank(p.headline),
    bio: blank(p.bio),
    city: blank(p.city),
    country_code: blank(p.countryCode.toUpperCase()),
    specialties: p.specialties.slice(0, 12),
    languages: p.languages.slice(0, 8),
    price_from: p.priceFrom,
    currency: blank(p.currency.toUpperCase()),
    offers_in_person: p.offersInPerson,
    offers_online: p.offersOnline,
    show_plans: p.showPlans,
    accepting_clients: p.acceptingClients,
    cover_path: p.coverPath,
    logo_path: p.logoPath,
    offer: blank(p.offer),
  };
}

export async function fetchMarketplaceProfile(tenantId: string): Promise<MarketplaceProfile | null> {
  const { data, error } = await client.from("marketplace_profiles").select("*").eq("tenant_id", tenantId).maybeSingle();
  if (error) fail(error);
  return parseMarketplaceProfile(data);
}

export async function saveMarketplaceProfile(tenantId: string, profile: MarketplaceProfile): Promise<void> {
  const { error } = await client.from("marketplace_profiles").upsert(toMarketplaceRow(tenantId, profile), { onConflict: "tenant_id" });
  if (error) fail(error);
}

// --- Listing photos --------------------------------------------------------------

export const MARKETPLACE_MEDIA_BUCKET = "marketplace-media";
export const MARKETPLACE_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const MARKETPLACE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export type MarketplacePhotoKind = "cover" | "logo";

/** Why a file can't be used, as an i18n key under customers.marketplace, or null. */
export function marketplacePhotoProblem(file: { type: string; size: number }): "photoWrongType" | "photoTooBig" | null {
  if (!(MARKETPLACE_PHOTO_TYPES as readonly string[]).includes(file.type)) return "photoWrongType";
  if (file.size > MARKETPLACE_PHOTO_MAX_BYTES) return "photoTooBig";
  return null;
}

/** listings/<tenant id>/<kind>-<random>.<ext>: the only paths the database accepts for a listing. */
export function marketplacePhotoPath(tenantId: string, kind: MarketplacePhotoKind, type: string, random: string): string {
  const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
  return `listings/${tenantId}/${kind}-${random.replace(/[^A-Za-z0-9]/g, "").slice(0, 24)}.${ext}`;
}

export async function uploadMarketplacePhoto(tenantId: string, kind: MarketplacePhotoKind, file: File): Promise<string> {
  const path = marketplacePhotoPath(tenantId, kind, file.type, crypto.randomUUID());
  const { error } = await client.storage.from(MARKETPLACE_MEDIA_BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (error) fail(error);
  return path;
}

/** Best effort: a replaced or removed photo. */
export async function removeMarketplacePhoto(path: string | null): Promise<void> {
  if (!path) return;
  try {
    await client.storage.from(MARKETPLACE_MEDIA_BUCKET).remove([path]);
  } catch {
    // an orphaned photo is harmless
  }
}

export function marketplacePhotoUrl(path: string | null): string | null {
  return path ? client.storage.from(MARKETPLACE_MEDIA_BUCKET).getPublicUrl(path).data.publicUrl : null;
}

// --- Ratings from the gym's own clients ------------------------------------------

export interface MarketplaceRatings {
  /** Published only from three ratings up */
  average: number | null;
  count: number;
  /** Count of 5, 4, 3, 2 and 1 star ratings (null under three ratings) */
  byStars: number[] | null;
}

export function parseMarketplaceRatings(raw: unknown): MarketplaceRatings {
  const row = isRecord(raw) ? raw : {};
  const stars = Array.isArray(row.by_stars) ? row.by_stars.map((n) => num(n) ?? 0) : null;
  return { average: num(row.rating_avg), count: num(row.rating_count) ?? 0, byStars: stars && stars.length === 5 ? stars : null };
}

export async function fetchMarketplaceRatings(): Promise<MarketplaceRatings> {
  const { data, error } = await client.rpc("marketplace_my_ratings");
  if (error) fail(error);
  return parseMarketplaceRatings(data);
}

// --- Requests from customers ---------------------------------------------------

export type JoinRequestStatus = "pending" | "accepted" | "declined" | "withdrawn";
export type MembershipRequestKind = "renew" | "freeze" | "cancel";
export type MembershipRequestStatus = "pending" | "approved" | "declined" | "withdrawn";

export interface JoinRequest {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  planId: string | null;
  promoCode: string | null;
  message: string | null;
  status: JoinRequestStatus;
  memberId: string | null;
  responseNote: string | null;
  createdAt: string;
  /** Sent from the business's own link, by somebody who says they are a member already. */
  fromLink: boolean;
}

export interface MembershipRequest {
  id: string;
  memberId: string;
  memberName: string;
  kind: MembershipRequestKind;
  planId: string | null;
  promoCode: string | null;
  note: string | null;
  /** The days a freeze was asked for; older apps send only a note. */
  freezeFrom: string | null;
  freezeUntil: string | null;
  status: MembershipRequestStatus;
  responseNote: string | null;
  createdAt: string;
}

const JOIN_STATUSES: JoinRequestStatus[] = ["pending", "accepted", "declined", "withdrawn"];
const CHANGE_KINDS: MembershipRequestKind[] = ["renew", "freeze", "cancel"];
const CHANGE_STATUSES: MembershipRequestStatus[] = ["pending", "approved", "declined", "withdrawn"];

export function parseJoinRequest(row: unknown): JoinRequest | null {
  if (!isRecord(row) || typeof row.id !== "string") return null;
  const status = JOIN_STATUSES.find((s) => s === row.status);
  if (!status) return null;
  return {
    id: row.id,
    name: [str(row.first_name), str(row.last_name)].filter(Boolean).join(" ") || (str(row.email) ?? ""),
    email: str(row.email) ?? "",
    phone: str(row.phone),
    planId: str(row.plan_id),
    promoCode: str(row.promo_code),
    message: str(row.message),
    status,
    memberId: str(row.member_id),
    responseNote: str(row.response_note),
    createdAt: str(row.created_at) ?? "",
    fromLink: row.via === "link",
  };
}

export function parseMembershipRequest(row: unknown, names: Map<string, string>): MembershipRequest | null {
  if (!isRecord(row) || typeof row.id !== "string" || typeof row.member_id !== "string") return null;
  const kind = CHANGE_KINDS.find((k) => k === row.kind);
  const status = CHANGE_STATUSES.find((s) => s === row.status);
  if (!kind || !status) return null;
  return {
    id: row.id,
    memberId: row.member_id,
    memberName: names.get(row.member_id) ?? "",
    kind,
    planId: str(row.plan_id),
    promoCode: str(row.promo_code),
    note: str(row.note),
    freezeFrom: str(row.freeze_from),
    freezeUntil: str(row.freeze_until),
    status,
    responseNote: str(row.response_note),
    createdAt: str(row.created_at) ?? "",
  };
}

const byNewest = <T extends { status: string; createdAt: string }>(a: T, b: T) =>
  Number(b.status === "pending") - Number(a.status === "pending") || b.createdAt.localeCompare(a.createdAt);

/** Pending requests first, then the latest answered ones. */
export async function listJoinRequests(): Promise<JoinRequest[]> {
  const { data, error } = await client.from("join_requests").select("*").order("created_at", { ascending: false }).limit(100);
  if (error) fail(error);
  return (Array.isArray(data) ? data : []).map(parseJoinRequest).filter((r): r is JoinRequest => r !== null).sort(byNewest);
}

export async function listMembershipRequests(): Promise<MembershipRequest[]> {
  const { data, error } = await client.from("membership_requests").select("*").order("created_at", { ascending: false }).limit(100);
  if (error) fail(error);
  const rows = Array.isArray(data) ? data : [];
  const ids = [...new Set(rows.map((r) => (isRecord(r) && typeof r.member_id === "string" ? r.member_id : null)).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (ids.length > 0) {
    const { data: members, error: membersError } = await client.from("members").select("id, first_name, last_name").in("id", ids);
    if (membersError) fail(membersError);
    for (const m of Array.isArray(members) ? members : []) {
      if (isRecord(m) && typeof m.id === "string") {
        names.set(m.id, [str(m.first_name), str(m.last_name)].filter(Boolean).join(" "));
      }
    }
  }
  return rows
    .map((r) => parseMembershipRequest(r, names))
    .filter((r): r is MembershipRequest => r !== null)
    .sort(byNewest);
}

export interface RequestCounts {
  join: number;
  change: number;
}

/** Fired on window after a request was answered, so the bell and the badges catch up (usePendingRequests). */
export const REQUESTS_CHANGED_EVENT = "mtdrb:requests-changed";

export async function fetchRequestCounts(): Promise<RequestCounts> {
  const data = await call("customer_request_counts");
  if (!isRecord(data)) return { join: 0, change: 0 };
  return { join: num(data.join) ?? 0, change: num(data.change) ?? 0 };
}

/** Accepts a join request; links it to `memberId` or creates a new member. Returns the member id. */
export async function acceptJoinRequest(requestId: string, memberId?: string | null, note?: string): Promise<string> {
  const data = await call("join_request_accept", {
    p_request_id: requestId,
    p_member_id: memberId ?? null,
    p_note: note?.trim() || null,
  });
  if (typeof data !== "string") throw new CustomerAppError("Unexpected reply from the server");
  return data;
}

export async function declineJoinRequest(requestId: string, note?: string): Promise<void> {
  await call("join_request_decline", { p_request_id: requestId, p_note: note?.trim() || null });
}

export async function resolveMembershipRequest(requestId: string, approve: boolean, note?: string): Promise<void> {
  await call("membership_request_resolve", { p_request_id: requestId, p_approve: approve, p_note: note?.trim() || null });
}

// --- Connecting a member to the app ---------------------------------------------

export interface AppInvite {
  code: string;
  expiresAt: string;
}

export function parseAppInvite(data: unknown): AppInvite {
  if (!isRecord(data) || typeof data.code !== "string" || typeof data.expires_at !== "string") {
    throw new CustomerAppError("Unexpected reply from the server");
  }
  return { code: data.code, expiresAt: data.expires_at };
}

export async function createAppInvite(memberId: string): Promise<AppInvite> {
  return parseAppInvite(await call("member_app_invite_create", { p_member_id: memberId }));
}

/** Whether the member has connected the app, read fresh (the member lists do not carry it). */
export async function fetchAppConnected(memberId: string): Promise<boolean> {
  const { data, error } = await client.from("members").select("id, user_id").eq("id", memberId).maybeSingle();
  if (error) fail(error);
  return isRecord(data) && typeof data.user_id === "string" && data.user_id.length > 0;
}

/** Disconnects the member's app account (the database only lets staff clear the link). */
export async function disconnectApp(memberId: string): Promise<void> {
  const { error } = await client.from("members").update({ user_id: null }).eq("id", memberId);
  if (error) fail(error);
}
