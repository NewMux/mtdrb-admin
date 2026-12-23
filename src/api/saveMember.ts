import { supabase } from "../supabaseClient";
import type { Database } from "../types/supabase";
import { splitName, writeMemberDetails, type MemberDetails } from "../utils/memberDetails";
import { WEIGHT_GOALS, type MemberGoalType } from "../utils/memberGoalTypes";
import { saveMeasurement, saveMemberGoal } from "./memberGoals";
import { assignMemberPlan, type PaymentMethod } from "./membershipPlans";
import { ownerTrainerId } from "./trainerBusiness";

export interface MemberContact {
  name: string;
  email: string;
  phone: string;
  /** Left out when it didn't change: the database refuses to undo a member's own "no". */
  remindersOk?: boolean;
}
/** What a new member can start with. Each is its own record, made once the member exists. */
export interface MemberStart {
  plan: { id: string; price: number | null; invoice: boolean; paymentMethod: PaymentMethod } | null;
  weightKg: number | null;
  goal: { type: MemberGoalType; targetWeightKg: number | null; weeklySessions: number | null; targetDate: string } | null;
}

const contactRow = (c: MemberContact) => ({
  ...splitName(c.name),
  email: c.email.trim().toLowerCase(),
  phone: c.phone.trim() || null,
  ...(c.remindersOk === undefined ? {} : { reminders_ok: c.remindersOk }),
});

/** Adds a member. Their plan and goal can fail on their own: the member stays, and the caller says which. */
export async function addMember(
  who: { tenantId: string; isTrainer: boolean; today: string },
  contact: MemberContact,
  details: MemberDetails,
  start: MemberStart,
): Promise<{ planError?: unknown; goalError?: unknown }> {
  const { data, error } = await supabase
    .from("members")
    .insert({
      ...contactRow(contact),
      tenant_id: who.tenantId,
      status: "active",
      membership_type: "Standard",
      membership_status: "active",
      join_date: who.today,
      // A trainer's client is coached by the trainer, as in MTDRB Go.
      trainer_id: who.isTrainer ? await ownerTrainerId(who.tenantId) : null,
      metadata: writeMemberDetails(null, details),
    })
    .select("id")
    .single();
  if (error) throw error;
  const failed: { planError?: unknown; goalError?: unknown } = {};
  // The database sets the expiry date from the plan's length, in the business's calendar.
  if (start.plan) {
    const { id, ...sale } = start.plan;
    await assignMemberPlan(data.id, id, sale).catch((e: unknown) => (failed.planError = e));
  }
  try {
    // Also the first weigh-in, so the progress chart has a start.
    if (start.weightKg) await saveMeasurement(data.id, { day: who.today, weightKg: start.weightKg });
    if (start.goal)
      await saveMemberGoal(data.id, {
        goalType: start.goal.type,
        startWeightKg: start.weightKg,
        targetWeightKg: WEIGHT_GOALS.includes(start.goal.type) ? start.goal.targetWeightKg : null,
        targetDate: start.goal.targetDate || null,
        weeklySessionsTarget: start.goal.weeklySessions,
      });
  } catch (e) {
    failed.goalError = e;
  }
  return failed;
}

/** Changes a member's contact and details; everything else on the record stays as it is. */
export async function updateMember(memberId: string, contact: MemberContact, details: MemberDetails): Promise<void> {
  const { data, error } = await supabase.from("members").select("metadata").eq("id", memberId).single();
  if (error) throw error;
  const row: Database["public"]["Tables"]["members"]["Update"] = { ...contactRow(contact), metadata: writeMemberDetails(data.metadata, details) };
  const saved = await supabase.from("members").update(row).eq("id", memberId).select("id").single();
  if (saved.error) throw saved.error;
}
