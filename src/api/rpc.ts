import { supabase } from "../supabaseClient";

type DbError = { message: string; code?: string; hint?: string | null };
const client = supabase as unknown as {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: DbError | null }>;
};

/** A database function said no. `key` is its hint, for the words the screen has for it. */
export class RefusedError extends Error {
  constructor(readonly key: string, message: string) {
    super(message);
    this.name = "RefusedError";
  }
}

/** Calls a database function, and turns a refusal into a RefusedError. */
export async function callRpc(fn: string, args?: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await client.rpc(fn, args);
  if (error) throw new RefusedError(error.hint || (error.code === "42501" ? "not_allowed" : "failed"), error.message);
  return data;
}

type Rec = Record<string, unknown>;
export const isRecord = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
export const records = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter(isRecord) : []);
export const textOf = (v: unknown): string => (typeof v === "string" ? v : "");
export const textOrNull = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
export const numberOf = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
