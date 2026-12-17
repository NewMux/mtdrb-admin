// A personal trainer's own business (tenants.kind = 'trainer'): what the web does
// differently for one, so it matches MTDRB Go. The database rules are the same for both
// kinds of business; this only fills in what the app fills in.

import { supabase } from "../supabaseClient";

function isOwnerRow(metadata: unknown): boolean {
  return (
    typeof metadata === "object" &&
    metadata !== null &&
    [true, "true"].includes((metadata as Record<string, unknown>).is_owner as boolean | string)
  );
}

/**
 * The business's own coach: the trainer row create_trainer_workspace() made for its
 * owner, else its oldest active trainer. A client added on the web gets this coach, as
 * one added in MTDRB Go (createClient in the app) or accepted from the marketplace
 * (join_request_accept) does, so the client's app shows who their coach is. Null when
 * there is none or it can't be read; the client is then added without one.
 */
export async function ownerTrainerId(tenantId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("trainers")
    .select("id, metadata, created_at")
    .eq("tenant_id", tenantId)
    .eq("status", "active")
    .order("created_at", { ascending: true })
    .limit(20);
  if (error || !data || data.length === 0) return null;
  const rows = data as Array<{ id: string; metadata?: unknown }>;
  return (rows.find((row) => isOwnerRow(row.metadata)) ?? rows[0]).id;
}
