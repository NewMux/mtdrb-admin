/**
 * The kind of business a login runs: a gym, or a personal trainer's own business
 * (tenants.kind, which the browser can never change). Both use the same tables and
 * the same row level security; the dashboard only words and arranges itself for each,
 * the way MTDRB Go does (mtdrb-go/lib/access.ts).
 */
export type BusinessKind = "gym" | "trainer";

/** tenants.kind as the database has it; anything unexpected is a gym, as before. */
export function toBusinessKind(value: unknown): BusinessKind {
  return value === "trainer" ? "trainer" : "gym";
}
