import type { MemberActivity } from "../../api/memberActivity";
import type { MemberStanding } from "../../utils/memberTableRow";

export type WhatsAppTemplate = "inactive" | "expiry" | "expired" | "hello";

/** What the front desk most likely wants to write to this member about. */
export function whatsAppTemplate(activity: MemberActivity | undefined, standing: MemberStanding): WhatsAppTemplate {
  if (standing === "expired") return "expired";
  if (activity?.reasons.includes("expiring")) return "expiry";
  if (activity?.reasons.includes("no_visit")) return "inactive";
  return "hello";
}
