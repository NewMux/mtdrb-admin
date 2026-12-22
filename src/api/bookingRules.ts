// Reads and saves the business's booking rules. booking_rules_save() is their only writer:
// it takes them from an admin only, whole, and checks every number again.

import { supabase } from "../supabaseClient";
import { parseBookingRules, RULE_FIELDS, type BookingRules, type NumberRule } from "../utils/bookingRules";

export async function fetchBookingRules(tenantId: string): Promise<BookingRules> {
  const { data, error } = await supabase.from("gym_settings").select("metadata").eq("tenant_id", tenantId).maybeSingle();
  if (error) throw new Error(error.message);
  return parseBookingRules((data?.metadata as { booking?: unknown } | null | undefined)?.booking);
}

export async function saveBookingRules(rules: BookingRules): Promise<BookingRules> {
  const row: Record<string, unknown> = { waitlist: rules.waitlist };
  for (const [rule, { key }] of Object.entries(RULE_FIELDS)) row[key] = rules[rule as NumberRule];
  const { data, error } = await supabase.rpc("booking_rules_save" as never, { p_rules: row } as never);
  if (error) throw new Error((error as { message: string }).message);
  return parseBookingRules(data);
}
