import React from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { fetchMemberAttention, segmentPath, type MemberAttention } from "../../api/memberActivity";
import { useAuth } from "../../contexts/AuthContext";
import { ReasonTags } from "../members/RiskTags";

// Who to call today (member_attention): the members whose visits, membership or invoices
// say they may leave, and the lists behind each count. A day-to-day list rather than
// analytics, so it is on every plan; it needs members.manage, as the database does.

export default function NeedsAttention({ refreshKey }: { refreshKey?: number }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const allowed = can("members.manage");
  const [attention, setAttention] = React.useState<MemberAttention | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (!allowed) return;
    let live = true;
    fetchMemberAttention()
      .then((a) => {
        if (!live) return;
        setAttention(a);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [allowed, refreshKey]);

  if (!allowed) return null;

  const lists = attention && [
    // Without recorded visits this figure would be about nobody.
    ...(attention.tracking ? [{ id: "noVisit", count: attention.noVisit14, to: segmentPath("no_visit", 14) }] : []),
    { id: "expiring", count: attention.expiring7, to: segmentPath("expiring", 7) },
    { id: "lapsed", count: attention.lapsed, to: segmentPath("lapsed") },
    ...(attention.overdue !== null ? [{ id: "overdue", count: attention.overdue, to: segmentPath("overdue") }] : []),
  ];

  return (
    <section className="rounded-xl bg-white p-6 shadow-sm dark:bg-gray-800" aria-labelledby="needs-attention" data-testid="needs-attention">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="needs-attention" className="text-base font-semibold text-gray-900 dark:text-white">{t("dashboard.attention.title")}</h2>
        {attention && attention.atRisk > 0 && (
          <Link to={segmentPath("at_risk")} className="text-sm font-medium text-blue-700 hover:underline dark:text-blue-300">
            {t("dashboard.attention.seeAll", { count: attention.atRisk })}
          </Link>
        )}
      </div>
      {failed ? (
        <p className="text-sm text-red-700 dark:text-red-300">{t("dashboard.attention.failed")}</p>
      ) : !attention || !lists ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">{t("common.loading")}</p>
      ) : (
        <div className="space-y-4">
          <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {lists.map((l) => (
              <li key={l.id}>
                <Link
                  to={l.to}
                  className="block h-full rounded-lg border border-gray-200 p-3 hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-700/50"
                >
                  <span className="block text-xl font-semibold tabular-nums text-gray-900 dark:text-white">{l.count.toLocaleString()}</span>
                  <span className="block text-xs text-gray-600 dark:text-gray-300">{t(`dashboard.attention.lists.${l.id}`)}</span>
                </Link>
              </li>
            ))}
          </ul>
          {!attention.tracking && <p className="text-sm text-gray-600 dark:text-gray-300">{t("dashboard.attention.noVisits")}</p>}
          {attention.people.length === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-300">{t("dashboard.attention.nobody")}</p>
          ) : (
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {attention.people.map((p) => (
                <li key={p.memberId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <Link
                    to={`/dashboard/members?search=${encodeURIComponent(p.name)}`}
                    className="text-sm font-medium text-gray-900 hover:underline dark:text-white"
                  >
                    {p.name}
                  </Link>
                  <ul className="flex flex-wrap gap-1">
                    <ReasonTags figures={p} />
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
