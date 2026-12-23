// A business's page on the web (/go/<name>): what public_page() returns, read safely, and
// the small rules the page, the settings card and the directory share. The database decides
// what is in it (supabase/migrations/20270121090000_public_pages.sql).

import { isRecord, numberOf, records, textOf, textOrNull } from "../api/rpc";

export const WEEK_DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];
export type Hours = Record<WeekDay, { open: string; close: string } | null>;

export interface BusinessPage {
  handle: string;
  tenantId: string;
  /** Also in the marketplace. Otherwise only people with the link should find it. */
  listed: boolean;
  kind: "gym" | "trainer";
  name: string;
  headline: string | null;
  bio: string | null;
  city: string | null;
  countryCode: string | null;
  specialties: string[];
  languages: string[];
  priceFrom: number | null;
  currency: string | null;
  offersInPerson: boolean;
  offersOnline: boolean;
  accepting: boolean;
  coverPath: string | null;
  logoPath: string | null;
  offer: string | null;
  /** Null until three people have rated. */
  ratingAvg: number | null;
  ratingCount: number;
  /** Digits with the country code. */
  whatsapp: string | null;
  instagram: string | null;
  plans: Array<{ id: string; name: string; description: string | null; price: number; durationDays: number }>;
  team: Array<{ firstName: string; specialties: string[] }>;
  classes: Array<{ id: string; name: string; startsAt: string; endsAt: string; coach: string | null; full: boolean }>;
  locations: Array<{ name: string; address: string | null; hours: Hours | null }>;
  timeZone: string;
}

const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);
const numberOrNull = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

function parseHours(v: unknown): Hours | null {
  if (!isRecord(v)) return null;
  const days = WEEK_DAYS.map((day) => {
    const h = v[day];
    return [day, isRecord(h) && textOf(h.open) && textOf(h.close) ? { open: textOf(h.open), close: textOf(h.close) } : null] as const;
  });
  // Every day closed is hours nobody filled in, not a gym that never opens.
  return days.some(([, h]) => h) ? (Object.fromEntries(days) as Hours) : null;
}

/** Null when there is no such page (or none that can be seen). */
export function parseBusinessPage(data: unknown): BusinessPage | null {
  if (!isRecord(data) || !textOf(data.handle) || !textOf(data.name)) return null;
  return {
    handle: textOf(data.handle), tenantId: textOf(data.tenant_id), listed: data.listed === true,
    kind: data.kind === "trainer" ? "trainer" : "gym", name: textOf(data.name),
    headline: textOrNull(data.headline), bio: textOrNull(data.bio), city: textOrNull(data.city), countryCode: textOrNull(data.country_code),
    specialties: texts(data.specialties), languages: texts(data.languages),
    priceFrom: numberOrNull(data.price_from), currency: textOrNull(data.currency),
    offersInPerson: data.offers_in_person !== false, offersOnline: data.offers_online === true, accepting: data.accepting !== false,
    coverPath: textOrNull(data.cover_path), logoPath: textOrNull(data.logo_path), offer: textOrNull(data.offer),
    ratingAvg: numberOrNull(data.rating_avg), ratingCount: numberOf(data.rating_count),
    whatsapp: textOrNull(data.whatsapp), instagram: textOrNull(data.instagram),
    plans: records(data.plans).flatMap((p) =>
      textOf(p.id) ? [{ id: textOf(p.id), name: textOf(p.name), description: textOrNull(p.description), price: numberOf(p.price), durationDays: numberOf(p.duration_days) }] : []),
    team: records(data.team).flatMap((p) => (textOf(p.first_name) ? [{ firstName: textOf(p.first_name), specialties: texts(p.specialties) }] : [])),
    classes: records(data.classes).flatMap((c) =>
      textOf(c.id) && !Number.isNaN(Date.parse(textOf(c.starts_at)))
        ? [{ id: textOf(c.id), name: textOf(c.name), startsAt: textOf(c.starts_at), endsAt: textOf(c.ends_at), coach: textOrNull(c.coach), full: c.full === true }]
        : []),
    locations: records(data.locations).map((l) => ({ name: textOf(l.name), address: textOrNull(l.address), hours: parseHours(l.hours) })),
    timeZone: textOf(data.time_zone) || "Asia/Riyadh",
  };
}

// --- Where somebody came from ---------------------------------------------------------

export const PAGE_SOURCES = ["direct", "qr", "instagram", "whatsapp", "google", "tiktok", "snapchat", "facebook", "x", "discover", "app", "other"] as const;
export type PageSource = (typeof PAGE_SOURCES)[number];

const HOSTS: ReadonlyArray<readonly [RegExp, PageSource]> = [
  [/(^|\.)instagram\.com$/, "instagram"],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, "whatsapp"],
  [/(^|\.)google\.[a-z.]+$/, "google"],
  [/(^|\.)tiktok\.com$/, "tiktok"],
  [/(^|\.)snapchat\.com$/, "snapchat"],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/, "facebook"],
  [/(^|\.)(t\.co|x\.com|twitter\.com)$/, "x"],
];
// Apps that open links in a window of their own and do not always say where the link was.
const IN_APP: ReadonlyArray<readonly [RegExp, PageSource]> = [
  [/Instagram/i, "instagram"],
  [/Snapchat/i, "snapchat"],
  [/musical_ly|BytedanceWebview|TikTok/i, "tiktok"],
  [/FBAN|FBAV/, "facebook"],
];

/** Where the visit came from: the link's own mark (?s=qr), then the page before, then the app it opened in. */
export function pageSource(search: string, referrer: string, ownHost: string, userAgent = ""): PageSource {
  const params = new URLSearchParams(search);
  const mark = (params.get("s") ?? params.get("utm_source") ?? "").trim().toLowerCase();
  if (mark) return PAGE_SOURCES.find((s) => s === mark) ?? "other";
  let host = "";
  try {
    host = referrer ? new URL(referrer).hostname.toLowerCase() : "";
  } catch {
    // Not an address: as if there were none.
  }
  const inApp = IN_APP.find(([app]) => app.test(userAgent))?.[1];
  if (!host || host === ownHost.toLowerCase()) return inApp ?? "direct";
  return HOSTS.find(([h]) => h.test(host))?.[1] ?? inApp ?? "other";
}

/** Whether to count this visit: once a day in each browser, kept on the visitor's own device. */
export function firstVisitToday(handle: string, today: string): boolean {
  const key = `mtdrb.page.${handle}`;
  try {
    if (localStorage.getItem(key) === today) return false;
    localStorage.setItem(key, today);
  } catch {
    // Private browsing without storage: counted each time, which the database limits.
  }
  return true;
}

// --- Links ----------------------------------------------------------------------------

/** The page's address, on this website, optionally marked with where it is going to be put. */
export const pageLink = (handle: string, source?: PageSource): string =>
  `${window.location.origin}/go/${handle}${source ? `?s=${source}` : ""}`;

/** The same for reading and typing: mtdrb.net/go/alpha */
export const shortLink = (handle: string): string => pageLink(handle).replace(/^https?:\/\/(www\.)?/, "");

/** What an address can have, as somebody types it. The database checks it again. */
export const tidyHandle = (typed: string): string =>
  typed.toLowerCase().replace(/^.*\/go\//, "").replace(/[\s_.]+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/-{2,}/g, "-").slice(0, 30);

export const mapLink = (address: string): string => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

// --- Opening hours --------------------------------------------------------------------

/** The day and time now where the business is. */
export function clockIn(timeZone: string, now: Date = new Date()): { day: WeekDay; time: string } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const day = part("weekday").toLowerCase();
  return { day: WEEK_DAYS.find((d) => d === day) ?? "sunday", time: `${part("hour")}:${part("minute")}` };
}

/** Whether a place is open now. Hours past midnight ("06:00" to "01:00") run into the next day. */
export function openNow(hours: Hours, timeZone: string, now: Date = new Date()): boolean {
  const { day, time } = clockIn(timeZone, now);
  const today = hours[day];
  const before = hours[WEEK_DAYS[(WEEK_DAYS.indexOf(day) + 6) % 7]];
  if (today) {
    if (today.open === today.close) return true;
    if (today.open < today.close ? time >= today.open && time < today.close : time >= today.open) return true;
  }
  return before !== null && before.close < before.open && time < before.close;
}
