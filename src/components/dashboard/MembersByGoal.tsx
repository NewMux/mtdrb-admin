import React from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { fetchGoalSummary, type GoalSummary } from "../../api/memberGoals";
import { useAuth } from "../../contexts/AuthContext";

// The dashboard's members by goal (member_main_goal_summary): how many active members
// hold each goal and how their progress reads. Counts only. Shown with analytics
// (Pro and above; DashboardOverview checks the plan) and to members.manage, which
// the database requires.

export default function MembersByGoal({ refreshKey }: { refreshKey?: number }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const allowed = can("members.manage");
  const [summary, setSummary] = React.useState<GoalSummary | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (!allowed) return;
    let live = true;
    fetchGoalSummary()
      .then((s) => {
        if (!live) return;
        setSummary(s);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [allowed, refreshKey]);

  if (!allowed) return null;
  return (
    <section className="rounded-xl bg-white p-6 shadow-sm dark:bg-gray-800" aria-labelledby="members-by-goal" data-testid="members-by-goal">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="members-by-goal" className="text-base font-semibold text-gray-900 dark:text-white">{t("memberGoals.summary.title")}</h2>
        {summary && (
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t("memberGoals.summary.withGoal", { count: summary.withGoal, total: summary.activeMembers })}
          </p>
        )}
      </div>
      {failed ? (
        <p className="text-sm text-red-700 dark:text-red-300">{t("memberGoals.summary.failed")}</p>
      ) : !summary ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">{t("common.loading")}</p>
      ) : summary.byGoal.length === 0 ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">{t("memberGoals.summary.empty")}</p>
      ) : (
        <ul className="space-y-3">
          {summary.byGoal.map((row) => {
            const onTrackShare = row.members > 0 ? Math.round(((row.onTrack + row.reached) / row.members) * 100) : 0;
            return (
              <li key={row.goalType}>
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
                  <Link to={`/dashboard/members?goal=${row.goalType}`} className="font-medium text-gray-900 hover:underline dark:text-white">
                    {t(`memberGoals.types.${row.goalType}`)}
                  </Link>
                  <span className="text-gray-700 dark:text-gray-300">
                    {t("memberGoals.summary.members", { count: row.members })}
                  </span>
                </div>
                <div className="mt-1 h-2 w-full rounded-full bg-gray-200 dark:bg-gray-700" aria-hidden="true">
                  <div className="h-2 rounded-full bg-emerald-600 dark:bg-emerald-400" style={{ width: `${onTrackShare}%` }} />
                </div>
                <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
                  {[
                    t("memberGoals.summary.onTrack", { count: row.onTrack }),
                    t("memberGoals.summary.behind", { count: row.behind }),
                    row.reached > 0 ? t("memberGoals.summary.reached", { count: row.reached }) : null,
                    row.notEnoughData > 0 ? t("memberGoals.summary.noData", { count: row.notEnoughData }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
