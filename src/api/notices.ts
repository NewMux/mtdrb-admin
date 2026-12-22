import { supabase } from "../supabaseClient";

// What the platform owner has announced or paused (20270113090000_owner_console_controls.sql).
// None of it is needed for a page to work, so a failed read means "nothing to show": the
// database refuses whatever is paused by itself.

export interface AppSwitches {
  gym_signups: boolean;
  trainer_signups: boolean;
  marketplace: boolean;
  communities: boolean;
  ai_connector: boolean;
}

export interface Announcement {
  id: string;
  tone: "info" | "warning";
  message_en: string;
  message_ar: string;
}

/** Why the owner took this business's marketplace listing down. */
export interface ListingNotice {
  hidden: true;
  reason: string;
  hidden_at: string;
}

type RpcClient = {
  rpc: (name: string) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

async function read(name: string): Promise<unknown> {
  try {
    const { data, error } = await (supabase as unknown as RpcClient).rpc(name);
    return error ? null : data;
  } catch {
    return null;
  }
}

/** Which parts are on. Null when it could not be read: treat everything as on. */
export async function fetchAppSwitches(): Promise<AppSwitches | null> {
  const data = await read("app_switches");
  return data && typeof data === "object" && !Array.isArray(data) && "gym_signups" in data ? (data as AppSwitches) : null;
}

/** Announcements meant for the signed-in person, newest first (at most three). */
export async function fetchMyAnnouncements(): Promise<Announcement[]> {
  const data = await read("my_announcements");
  return Array.isArray(data) ? (data as Announcement[]) : [];
}

export async function fetchListingNotice(): Promise<ListingNotice | null> {
  const data = await read("marketplace_listing_notice");
  return data && typeof data === "object" && (data as { hidden?: unknown }).hidden === true ? (data as ListingNotice) : null;
}
