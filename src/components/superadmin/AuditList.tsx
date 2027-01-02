import React from "react";
import {
  FiActivity,
  FiAlertTriangle,
  FiDollarSign,
  FiEdit3,
  FiEye,
  FiEyeOff,
  FiFlag,
  FiGift,
  FiKey,
  FiLink,
  FiLock,
  FiMail,
  FiPause,
  FiPlay,
  FiRepeat,
  FiShield,
  FiSlash,
  FiSpeaker,
  FiToggleLeft,
  FiTrash2,
  FiUserCheck,
  FiUserPlus,
  FiUserX,
} from "react-icons/fi";
import type { PlatformAuditEntry } from "../../types/platformAdmin";
import { describeAuditEntry, formatDateTime } from "../../utils/platformAdmin";
import { formatMoney } from "../../utils/platformMetrics";
import { switchLabel } from "../../utils/platformControls";
import { problemApp } from "../../utils/platformLoops";

const ICON = {
  grant_access: FiKey,
  revoke_access: FiSlash,
  note: FiEdit3,
  suspend_gym: FiPause,
  unsuspend_gym: FiPlay,
  delete_gym: FiTrash2,
  ban_user: FiUserX,
  unban_user: FiUserCheck,
  reset_mfa: FiShield,
  change_role: FiRepeat,
  delete_user: FiLock,
  create_gym: FiUserPlus,
  create_trainer: FiUserPlus,
  grant_tracking: FiActivity,
  revoke_tracking: FiActivity,
  save_cost: FiDollarSign,
  delete_cost: FiTrash2,
  hide_item: FiEyeOff,
  unhide_item: FiEye,
  dismiss_report: FiFlag,
  remove_post: FiTrash2,
  delete_community: FiTrash2,
  hide_listing: FiEyeOff,
  show_listing: FiEye,
  set_switch: FiToggleLeft,
  set_friend_offer: FiGift,
  save_announcement: FiSpeaker,
  end_announcement: FiSpeaker,
  update_business: FiEdit3,
  confirm_email: FiMail,
  send_reset_email: FiMail,
  send_confirmation_email: FiMail,
  set_problem: FiAlertTriangle,
  page_rename: FiLink,
  page_name_take: FiSlash,
  page_name_free: FiLink,
  keep_recipe: FiFlag,
  hide_recipe: FiEyeOff,
  stop_recipes: FiSlash,
  allow_recipes: FiUserCheck,
  set_blocked_term: FiEdit3,
} as const;

/** "$29.00 a month", from a running cost's audit details. */
function costLine(details: PlatformAuditEntry["details"]): string | null {
  if (typeof details.amount !== "number" || !Number.isFinite(details.amount)) return null;
  const period = details.period === "year" ? "a year" : details.period === "month" ? "a month" : null;
  return period ? `${formatMoney(details.amount)} ${period}` : formatMoney(details.amount);
}

/** The owner console's own changes (running costs, Needs you items); everything else as describeAuditEntry words it. */
function describe(entry: PlatformAuditEntry): { title: string; detail: string | null } {
  const details = entry.details ?? {};
  switch (entry.action) {
    case "save_cost":
      return {
        title: details.name ? `Saved a running cost: ${details.name}` : "Saved a running cost",
        detail: costLine(details),
      };
    case "delete_cost":
      return {
        title: details.name ? `Deleted a running cost: ${details.name}` : "Deleted a running cost",
        detail: costLine(details),
      };
    case "hide_item":
      return { title: `Hid ${details.key ?? "an item"} for 7 days`, detail: null };
    case "unhide_item":
      return { title: `Showed ${details.key ?? "an item"} again`, detail: null };
    case "dismiss_report":
      return { title: `Dismissed a report about ${details.name ?? "a community"}`, detail: details.reason ?? null };
    case "remove_post": {
      const n = details.reports ?? 1;
      return {
        title: `Removed a reported post in ${details.name ?? "a community"} (${n} report${n === 1 ? "" : "s"} closed)`,
        detail: details.reason ?? null,
      };
    }
    case "delete_community":
      return { title: `Deleted the community ${details.name ?? ""}`.trim(), detail: details.reason ?? null };
    case "hide_listing":
      return { title: "Hid the marketplace listing", detail: details.reason ?? null };
    case "show_listing":
      return { title: "Showed the marketplace listing again", detail: details.reason ?? null };
    case "set_switch":
      return {
        title: `Turned ${details.enabled ? "on" : "off"} ${switchLabel(details.key).toLowerCase()}`,
        detail: details.reason ?? null,
      };
    case "set_friend_offer":
      return {
        title: `Changed the friend offer: ${details.friend_days} days for the friend, ${details.reward_days} back after ${details.needed_days} days logged, ${details.yearly_rewards} times a year`,
        detail: details.reason ?? null,
      };
    case "save_announcement":
      return { title: `Saved an announcement for ${details.audience ?? "everyone"}`, detail: details.message ?? null };
    case "end_announcement":
      return { title: "Ended an announcement", detail: details.message ?? null };
    case "update_business":
      return {
        title: `Changed the business’s ${Object.keys(details.changes ?? {}).map((k) => (k === "timezone" ? "time zone" : k)).join(", ") || "details"}`,
        detail: [
          ...Object.values(details.changes ?? {}).map(([from, to]) => `${from ?? "not set"} → ${to ?? "not set"}`),
          details.reason,
        ].filter(Boolean).join("\n"),
      };
    case "confirm_email":
      return { title: `Confirmed the email of ${details.email ?? "a user"} by hand`, detail: details.reason ?? null };
    case "send_reset_email":
      return { title: `Sent a password reset email to ${details.email ?? "a user"}`, detail: null };
    case "send_confirmation_email":
      return { title: `Sent the confirmation email again to ${details.email ?? "a user"}`, detail: null };
    case "set_problem": {
      const where = details.app === "web" ? "on the website" : `in ${problemApp(details.app)}`;
      const title =
        details.to === "fixed" ? `Marked a problem ${where} as fixed` : details.to === "ignored" ? `Ignored a problem ${where}` : `Opened a problem ${where} again`;
      return { title, detail: details.message ?? null };
    }
    case "page_rename":
      return { title: `Gave its page the name ${details.to}`, detail: [details.from ? `It was ${details.from}.` : null, details.reason].filter(Boolean).join("\n") || null };
    case "page_name_take":
      return {
        title: `Took the page name ${details.name ?? ""} away`.replace(/ {2,}/g, " "),
        detail: [details.reason, details.now ? `The page goes on as ${details.now}.` : null].filter(Boolean).join("\n") || null,
      };
    case "page_name_free":
      return { title: `Let the page name ${details.name ?? ""} go`.replace(/ {2,}/g, " "), detail: details.reason ?? null };
    case "keep_recipe":
      return { title: `Kept the recipe ${details.name ?? ""}`.trim(), detail: details.reason ?? null };
    case "hide_recipe":
      return { title: `Hid the recipe ${details.name ?? ""}`.trim(), detail: details.reason ?? null };
    case "stop_recipes":
      return { title: `Stopped somebody sharing recipes, and hid theirs (${details.name ?? "a recipe"})`, detail: details.reason ?? null };
    case "allow_recipes":
      return { title: "Let somebody share recipes again", detail: details.reason ?? null };
    case "set_blocked_term":
      return {
        title:
          details.state === "blocked" ? `Blocked the word “${details.term}” in recipes`
          : details.state === "allowed" ? `Allowed “${details.term}” in recipes`
          : `Took “${details.term}” off the recipe word list`,
        detail: details.reason ?? null,
      };
    default:
      return describeAuditEntry(entry);
  }
}

interface AuditListProps {
  entries: PlatformAuditEntry[];
  /** Show the gym name on each row (omit on a single gym's page). */
  showTenant?: boolean;
  emptyText?: string;
}

export default function AuditList({
  entries,
  showTenant = false,
  emptyText = "Nothing recorded yet.",
}: AuditListProps) {
  if (entries.length === 0) {
    return <p className="text-sm text-gray-500 dark:text-gray-400">{emptyText}</p>;
  }

  return (
    <ul className="divide-y divide-gray-100 dark:divide-gray-700">
      {entries.map((entry) => {
        const { title, detail } = describe(entry);
        const Icon = ICON[entry.action] ?? FiEdit3;
        return (
          <li key={entry.id} className="py-3 flex gap-3 text-start">
            <span className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">
              <Icon className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-gray-900 dark:text-gray-100">
                {title}
                {showTenant && entry.tenant_name ? (
                  <span className="font-normal text-gray-500 dark:text-gray-400"> · {entry.tenant_name}</span>
                ) : null}
              </p>
              {detail && (
                <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-300 break-words whitespace-pre-wrap">
                  {detail}
                </p>
              )}
              <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                {entry.actor_email ?? "unknown"} · {formatDateTime(entry.created_at)}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
