import React from "react";
import { useTranslation } from "react-i18next";
import type { MemberActivity, RiskReason } from "../../api/memberActivity";
import { daysUntil } from "../../utils/memberTableRow";

// Why a member needs attention, in words, with the figure behind it. The reasons are
// worked out by member_activity() in the database; this only names them.

const RISK = "bg-red-100 dark:bg-red-900/30 text-red-800 dark:text-red-300";
const SOON = "bg-amber-100 dark:bg-amber-900/30 text-amber-900 dark:text-amber-200";
const NEW = "bg-sky-100 dark:bg-sky-900/30 text-sky-900 dark:text-sky-200";
const GOOD = "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-900 dark:text-emerald-200";

const REASON_STYLE: Record<RiskReason, string> = {
  no_visit: RISK,
  visits_down: SOON,
  new_quiet: SOON,
  expiring: SOON,
  overdue_invoice: RISK,
};

/** What counts as coming regularly; the same as the "regulars" list. */
const REGULAR_VISITS = 8;

type Figures = Pick<MemberActivity, "quietDays" | "daysToExpiry" | "reasons">;

function useReasonText(): (reason: RiskReason, a: Figures) => string {
  const { t } = useTranslation();
  return (reason, a) => {
    if (reason === "no_visit") return t("members.activity.reasons.no_visit", { count: a.quietDays ?? 14 });
    if (reason === "expiring") {
      return a.daysToExpiry ? t("members.activity.reasons.expiring", { count: a.daysToExpiry }) : t("members.activity.reasons.expiringToday");
    }
    return t(`members.activity.reasons.${reason}`);
  };
}

const Tag = ({ style, children }: { style: string; children: React.ReactNode }) => (
  <li className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-medium whitespace-nowrap ${style}`}>{children}</li>
);

export function ReasonTags({ figures }: { figures: Figures }) {
  const text = useReasonText();
  return (
    <>
      {figures.reasons.map((reason) => (
        <Tag key={reason} style={REASON_STYLE[reason]}>{text(reason, figures)}</Tag>
      ))}
    </>
  );
}

interface RiskTagsProps {
  member: { joinDate: string };
  activity?: MemberActivity;
  today: string;
}

export default function RiskTags({ member, activity, today }: RiskTagsProps) {
  const { t } = useTranslation();
  const joined = daysUntil(member.joinDate, today);
  const isNew = joined !== null && joined <= 0 && joined >= -30;
  const regular = activity !== undefined && !activity.lapsed && activity.reasons.length === 0 && activity.visits30 >= REGULAR_VISITS;
  if (!isNew && !regular && !activity?.reasons.length) return null;
  return (
    <ul className="flex flex-wrap gap-1">
      {activity && <ReasonTags figures={activity} />}
      {isNew && <Tag style={NEW}>{t("members.new")}</Tag>}
      {regular && <Tag style={GOOD}>{t("members.activity.regular")}</Tag>}
    </ul>
  );
}
