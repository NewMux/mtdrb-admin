// Public pages (/go/<name>): the page itself for anyone, the directory, and the business's
// own side of it. The rules are in supabase/migrations/20270121090000_public_pages.sql.

import { parseBusinessPage, PAGE_SOURCES, type BusinessPage, type PageSource } from "../utils/businessPage";
import { callRpc, isRecord, numberOf, records, RefusedError, textOf, textOrNull } from "./rpc";

// --- For anyone -----------------------------------------------------------------------

export const fetchBusinessPage = async (handle: string): Promise<BusinessPage | null> =>
  parseBusinessPage(await callRpc("public_page", { p_handle: handle }));

/** Best effort: a count that fails is no reason to bother a visitor. */
export async function countVisit(handle: string, source: PageSource, contact = false): Promise<void> {
  try {
    await callRpc("public_page_seen", { p_handle: handle, p_source: source, p_contact: contact });
  } catch {
    // not counted
  }
}

export interface EnquiryInput {
  name: string;
  phone: string;
  email: string;
  planId: string | null;
  classId: string | null;
  message: string;
}

/** Why an enquiry was refused, as a key under businessPage.errors. */
export const ENQUIRY_ERRORS = [
  "lead_name", "lead_contact", "lead_phone", "lead_email", "lead_note", "page_links", "page_choice", "page_closed", "page_gone", "page_busy", "failed",
] as const;
export type EnquiryErrorKey = (typeof ENQUIRY_ERRORS)[number];
export const enquiryErrorKey = (err: unknown): EnquiryErrorKey =>
  (err instanceof RefusedError ? ENQUIRY_ERRORS.find((k) => k === err.key) : undefined) ?? "failed";

export async function sendEnquiry(handle: string, input: EnquiryInput, source: PageSource): Promise<void> {
  await callRpc("public_enquiry", {
    p_handle: handle, p_name: input.name, p_phone: input.phone || null, p_email: input.email || null,
    p_plan_id: input.planId, p_class_id: input.classId, p_message: input.message || null, p_source: source,
  });
}

export interface DirectoryEntry {
  handle: string;
  kind: "gym" | "trainer";
  name: string;
  headline: string | null;
  city: string | null;
  countryCode: string | null;
  specialties: string[];
  priceFrom: number | null;
  currency: string | null;
  offersOnline: boolean;
  coverPath: string | null;
  logoPath: string | null;
  offer: string | null;
  ratingAvg: number | null;
  ratingCount: number;
}

export interface DirectorySearch {
  query: string;
  kind: "" | "gym" | "trainer";
  city: string;
}

export function parseDirectory(data: unknown): { items: DirectoryEntry[]; next: number | null } {
  const d = isRecord(data) ? data : {};
  return {
    items: records(d.items).flatMap((i) =>
      textOf(i.handle) && textOf(i.name)
        ? [{
            handle: textOf(i.handle), kind: i.kind === "trainer" ? ("trainer" as const) : ("gym" as const), name: textOf(i.name), headline: textOrNull(i.headline),
            city: textOrNull(i.city), countryCode: textOrNull(i.country_code), specialties: Array.isArray(i.specialties) ? i.specialties.map(textOf).filter(Boolean) : [],
            priceFrom: i.price_from === null || i.price_from === undefined ? null : numberOf(i.price_from), currency: textOrNull(i.currency), offersOnline: i.offers_online === true,
            coverPath: textOrNull(i.cover_path), logoPath: textOrNull(i.logo_path), offer: textOrNull(i.offer),
            ratingAvg: i.rating_avg === null || i.rating_avg === undefined ? null : numberOf(i.rating_avg), ratingCount: numberOf(i.rating_count),
          }]
        : []),
    next: d.next === null || d.next === undefined ? null : numberOf(d.next),
  };
}

export const fetchDirectory = async (search: DirectorySearch, offset = 0): Promise<{ items: DirectoryEntry[]; next: number | null }> =>
  parseDirectory(await callRpc("page_directory", { p_query: search.query.trim() || null, p_kind: search.kind || null, p_city: search.city || null, p_offset: offset }));

/** The cities somebody can be found in, the busiest first. */
export async function fetchDirectoryCities(): Promise<string[]> {
  const cities = records(await callRpc("marketplace_cities")).map((c) => textOf(c.city)).filter(Boolean);
  return [...new Set(cities)];
}

// --- For the business -----------------------------------------------------------------

export const PAGE_STATES = ["none", "live", "off", "hidden", "paused", "no_plan"] as const;
export type PageState = (typeof PAGE_STATES)[number];

export interface MyPage {
  state: PageState;
  handle: string | null;
  /** A free name to start with, while it has none. */
  suggested: string | null;
  oldLinks: string[];
  whatsapp: string;
  instagram: string;
  showClasses: boolean;
  showLocations: boolean;
  listed: boolean;
  /** A cover photo or a logo: what a link shows in a chat. */
  hasPhoto: boolean;
  canEdit: boolean;
  /** The last 30 days. */
  views: number;
  contacts: number;
  enquiries: number;
  joined: number;
  sources: Array<{ source: PageSource; views: number; contacts: number; enquiries: number }>;
}

export function parseMyPage(data: unknown): MyPage {
  const d = isRecord(data) ? data : {};
  return {
    state: PAGE_STATES.find((s) => s === d.state) ?? "none",
    handle: textOrNull(d.handle), suggested: textOrNull(d.suggested),
    oldLinks: Array.isArray(d.old_links) ? d.old_links.map(textOf).filter(Boolean) : [],
    whatsapp: textOf(d.whatsapp), instagram: textOf(d.instagram),
    showClasses: d.show_classes === true, showLocations: d.show_locations === true, listed: d.listed === true, hasPhoto: d.has_photo === true, canEdit: d.can_edit === true,
    views: numberOf(d.views), contacts: numberOf(d.contacts), enquiries: numberOf(d.enquiries), joined: numberOf(d.joined),
    sources: records(d.sources).flatMap((s) => {
      const source = PAGE_SOURCES.find((x) => x === s.source);
      return source ? [{ source, views: numberOf(s.views), contacts: numberOf(s.contacts), enquiries: numberOf(s.enquiries) }] : [];
    }),
  };
}

/** Why a change was refused, as a key under pageCard.errors. */
export const MY_PAGE_ERRORS = [
  "page_name_bad", "page_name_taken", "page_name_reserved", "page_name_limit", "page_whatsapp", "page_instagram", "page_busy", "not_allowed", "failed",
] as const;
export type MyPageErrorKey = (typeof MY_PAGE_ERRORS)[number];
export const myPageErrorKey = (err: unknown): MyPageErrorKey =>
  (err instanceof RefusedError ? MY_PAGE_ERRORS.find((k) => k === err.key) : undefined) ?? "failed";

export const fetchMyPage = async (): Promise<MyPage> => parseMyPage(await callRpc("my_page"));

export interface MyPageInput {
  on: boolean;
  whatsapp: string;
  instagram: string;
  showClasses: boolean;
  showLocations: boolean;
}

export const saveMyPage = async (input: MyPageInput): Promise<MyPage> =>
  parseMyPage(await callRpc("my_page_save", {
    p_page_on: input.on, p_whatsapp: input.whatsapp || null, p_instagram: input.instagram || null,
    p_show_classes: input.showClasses, p_show_locations: input.showLocations,
  }));

export const saveMyPageName = async (handle: string): Promise<MyPage> => parseMyPage(await callRpc("my_page_link", { p_handle: handle }));
