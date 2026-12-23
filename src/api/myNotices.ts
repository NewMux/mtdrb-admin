// The bell: what the signed-in person was told (supabase/migrations/
// 20270120090000_phone_notifications.sql). The same list as in MTDRB Go, and read here is
// read there.

import { supabase } from "../supabaseClient";

export interface Notice {
  id: string;
  kind: string;
  title: string;
  body: string;
  /** Who it is about, for staff. */
  memberName: string | null;
  at: string;
  read: boolean;
}

/** Somebody can be a client somewhere and work somewhere else: each has its own list. */
export type NoticeSide = "business" | "customer";

/** Fired on window after notices were read, so the bell catches up. */
export const NOTICES_CHANGED_EVENT = "mtdrb:notices-changed";

const client = supabase as unknown as {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

export function parseNotices(raw: unknown): Notice[] {
  const items = raw && typeof raw === "object" ? (raw as { items?: unknown }).items : null;
  if (!Array.isArray(items)) return [];
  return items.flatMap((row: Record<string, unknown> | null) =>
    row && typeof row.id === "string" && typeof row.title === "string"
      ? [
          {
            id: row.id,
            kind: String(row.kind ?? ""),
            title: row.title,
            body: typeof row.body === "string" ? row.body : "",
            memberName: typeof row.member_name === "string" && row.member_name ? row.member_name : null,
            at: typeof row.at === "string" ? row.at : "",
            read: row.read === true,
          },
        ]
      : [],
  );
}

/** Newest first. */
export async function fetchMyNotices(language: string, side: NoticeSide, limit = 40): Promise<Notice[]> {
  const { data, error } = await client.rpc("my_notices", { p_language: language.startsWith("ar") ? "ar" : "en", p_side: side, p_limit: limit });
  if (error) throw new Error(error.message);
  return parseNotices(data);
}

/** Some, or all of them on one side. */
export async function markNoticesRead(side: NoticeSide, ids?: string[]): Promise<void> {
  const { error } = await client.rpc("my_notices_read", { p_ids: ids ?? null, p_side: side });
  if (error) throw new Error(error.message);
  window.dispatchEvent(new Event(NOTICES_CHANGED_EVENT));
}
