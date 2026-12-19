import React from "react";
import {
  FiActivity,
  FiDollarSign,
  FiEdit3,
  FiEye,
  FiEyeOff,
  FiKey,
  FiLock,
  FiPause,
  FiPlay,
  FiRepeat,
  FiShield,
  FiSlash,
  FiTrash2,
  FiUserCheck,
  FiUserPlus,
  FiUserX,
} from "react-icons/fi";
import type { PlatformAuditEntry } from "../../types/platformAdmin";
import { describeAuditEntry, formatDateTime } from "../../utils/platformAdmin";
import { formatMoney } from "../../utils/platformMetrics";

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
