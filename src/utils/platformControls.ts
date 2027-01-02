// Wording and small rules for the owner console's Moderation and Controls pages.

import type { AnnouncementAudience, ListingState, PlatformFriendOffer, SwitchKey } from "../types/platformAdmin";

export interface SwitchInfo {
  key: SwitchKey;
  label: string;
  /** What people see while it is off. */
  whenOff: string;
}

export const SWITCHES: SwitchInfo[] = [
  {
    key: "gym_signups",
    label: "New gyms",
    whenOff: "Nobody can open a new gym account. Gyms already here are not affected, and you can still invite one.",
  },
  {
    key: "trainer_signups",
    label: "New personal trainers",
    whenOff: "Nobody can open a new trainer account. Trainers already here are not affected, and you can still invite one.",
  },
  {
    key: "marketplace",
    label: "Marketplace",
    whenOff: "Search shows no gyms or trainers, and nobody can ask to join one. Listings are kept.",
  },
  {
    key: "communities",
    label: "Communities",
    whenOff: "Nobody can open, join or post in a community. Communities and posts are kept.",
  },
  {
    key: "ai_connector",
    label: "AI apps",
    whenOff: "Connected AI apps get no data and can log nothing. People’s connections are kept.",
  },
  {
    key: "reminders",
    label: "Automatic reminders",
    whenOff: "No new reminders go out for any business, by email, in the app or onto a Follow-ups list. Their settings are kept.",
  },
  {
    key: "notifications",
    label: "Phone notifications",
    whenOff: "No phone gets a notification from MTDRB. The bell in the app and on the dashboard still fills, and what is less than a day old goes out when this is on again.",
  },
  {
    key: "public_pages",
    label: "Public pages",
    whenOff: "Nobody can open a gym’s or trainer’s page on the web, or ask to join from one. Their addresses are kept.",
  },
  {
    key: "friend_invites",
    label: "Friend invites",
    whenOff: "Nobody can join with a friend’s link, and nobody earns free days. Links and days already given are kept.",
  },
  {
    key: "recipes",
    label: "Shared recipes",
    whenOff: "Nobody can look at, save or share a recipe in Discover. Recipes are kept, saved copies still work, and anybody can still take theirs back.",
  },
];

/** The numbers of the friend offer, with the limits platform_friend_offer_save() keeps. */
export type FriendOfferNumbers = Pick<PlatformFriendOffer, "friend_days" | "reward_days" | "needed_days" | "yearly_rewards">;
export interface FriendOfferField {
  key: keyof FriendOfferNumbers;
  label: string;
  hint: string;
  min: number;
  max: number;
}
export const FRIEND_OFFER_FIELDS: FriendOfferField[] = [
  { key: "friend_days", label: "Free days for the friend", hint: "From the day they join.", min: 1, max: 60 },
  { key: "reward_days", label: "Days back for the sender", hint: "0 gives them none.", min: 0, max: 60 },
  { key: "needed_days", label: "Days the friend must log", hint: "Before the sender gets theirs.", min: 1, max: 14 },
  { key: "yearly_rewards", label: "Rewards a year, at most", hint: "For one person.", min: 1, max: 50 },
];

export const friendOfferProblem = (field: FriendOfferField, value: number): string | null =>
  Number.isInteger(value) && value >= field.min && value <= field.max ? null : `A number from ${field.min} to ${field.max}.`;

/** What would change, a line each: "Free days for the friend: 14 → 7". */
export const friendOfferChanges = (from: FriendOfferNumbers, to: FriendOfferNumbers): string[] =>
  FRIEND_OFFER_FIELDS.filter((f) => from[f.key] !== to[f.key]).map((f) => `${f.label}: ${from[f.key]} → ${Number.isNaN(to[f.key]) ? "?" : to[f.key]}`);

export function switchLabel(key: string | undefined): string {
  return SWITCHES.find((s) => s.key === key)?.label ?? key ?? "a switch";
}

export const AUDIENCES: { value: AnnouncementAudience; label: string }[] = [
  { value: "everyone", label: "Everyone" },
  { value: "gyms", label: "Gyms" },
  { value: "trainers", label: "Personal trainers" },
  { value: "customers", label: "Customers" },
];

export const audienceLabel = (value: string): string => AUDIENCES.find((a) => a.value === value)?.label ?? value;

const REPORT_REASONS: Record<string, string> = {
  spam: "Spam",
  harassment: "Harassment",
  inappropriate: "Inappropriate",
  figures: "Figures look wrong",
  copied: "Copied",
  other: "Something else",
};

export const reportReason = (value: string): string => REPORT_REASONS[value] ?? value;

export const LISTING_FILTERS: { value: "all" | ListingState; label: string }[] = [
  { value: "all", label: "All" },
  { value: "live", label: "Showing" },
  { value: "hidden", label: "Hidden by you" },
  { value: "waiting", label: "No plan or suspended" },
  { value: "off", label: "Not published" },
];

export const listingStateLabel = (state: string): string =>
  LISTING_FILTERS.find((f) => f.value === state && f.value !== "all")?.label ?? state;

/** How long a report has been open, and whether Apple's day is nearly up (20 hours). */
export function reportAge(createdAt: string, now: number = Date.now()): { label: string; late: boolean } {
  const hours = Math.max(0, Math.floor((now - Date.parse(createdAt)) / 3_600_000));
  const days = Math.floor(hours / 24);
  const label =
    hours < 1 ? "under an hour ago" : hours < 48 ? `${hours} hour${hours === 1 ? "" : "s"} ago` : `${days} days ago`;
  return { label, late: hours >= 20 };
}

/** A datetime-local value ("2026-12-22T18:30") as ISO, or null when empty or not a date. */
export function localToIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** ISO as a datetime-local value in this computer's time. */
export function isoToLocal(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
