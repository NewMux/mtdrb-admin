// The business's staff by name (public.team_directory()): who a task can be given to.

import { supabase } from "../supabaseClient";

export interface TeamPerson {
  userId: string;
  name: string;
  role: string;
}

/**
 * A person's name for a screen. Someone who has left is no longer on the team; an empty team
 * means the names could not be loaded (it always has the caller), which says nothing of the kind.
 */
export function personName(team: TeamPerson[], userId: string, t: (key: string) => string): string {
  return team.find((p) => p.userId === userId)?.name ?? t(team.length === 0 ? "tasks.nameUnknown" : "tasks.formerStaff");
}

export function parseTeam(data: unknown): TeamPerson[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((p: { user_id?: unknown; name?: unknown; role?: unknown } | null) =>
    typeof p?.user_id === "string" ? [{ userId: p.user_id, name: typeof p.name === "string" ? p.name : "", role: String(p.role ?? "") }] : [],
  );
}

export async function fetchTeam(): Promise<TeamPerson[]> {
  const { data, error } = await (supabase as unknown as {
    rpc: (fn: string) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  }).rpc("team_directory");
  if (error) throw new Error(error.message);
  return parseTeam(data);
}
