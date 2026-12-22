// Two-step sign-in for a business's staff (supabase/migrations/20270108090000_staff_mfa.sql).

import { supabase } from "../supabaseClient";

type Result = PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
const client = supabase as unknown as {
  from: (table: string) => { select: (columns: string) => { eq: (column: string, value: string) => { maybeSingle: () => Result } } };
  rpc: (fn: string, args: Record<string, unknown>) => Result;
};

/** Whether the business asks its staff for a code. Throws when it cannot be read. */
export async function fetchStaffMfaRequired(tenantId: string): Promise<boolean> {
  const { data, error } = await client.from("gym_settings").select("require_staff_mfa").eq("tenant_id", tenantId).maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { require_staff_mfa?: unknown } | null)?.require_staff_mfa === true;
}

/** Turns it on or off. The database wants an admin whose session has passed the second step. */
export async function setStaffMfaRequired(required: boolean): Promise<void> {
  const { error } = await client.rpc("staff_mfa_set", { p_required: required });
  if (error) throw new Error(error.message);
}

/** Whether this session has passed the second step. */
export async function sessionHasMfa(): Promise<boolean> {
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) throw error;
  return data?.currentLevel === "aal2";
}
