/** This build's Supabase project, from its own URL; null for one that isn't on supabase.co. */
export function supabaseProjectRef(url: string | undefined = import.meta.env.VITE_SUPABASE_URL): string | null {
  return /^https:\/\/([a-z0-9]+)\.supabase\.co\/*$/i.exec((url ?? "").trim())?.[1].toLowerCase() ?? null;
}

/**
 * Where a server function's own logs are in the Supabase dashboard, or null when this
 * build does not talk to a project there (self-hosted, a custom domain, the demo).
 */
export function functionLogsUrl(name: string, url?: string): string | null {
  const ref = supabaseProjectRef(url);
  return ref ? `https://supabase.com/dashboard/project/${ref}/functions/${encodeURIComponent(name)}/logs` : null;
}
