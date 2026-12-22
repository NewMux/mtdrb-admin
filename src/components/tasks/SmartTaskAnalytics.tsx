import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TeamPerson } from "../../api/team";
import { useGymConfig } from "../../contexts/gym-config-context";
import { useBusinessKind } from "../../hooks/useBusinessKind";
import { taskAnalytics, type TaskRow } from "../../utils/tasks";
import { dayToDate, formatDay, formatNumber } from "../members/goalFormat";
import { StatStrip } from "../ui/StatStrip";

const CARD = "rounded-xl bg-gray-50 p-6 text-start dark:bg-gray-800";
const HEADING = "mb-4 text-base font-semibold text-gray-900 dark:text-white";

/** One labelled bar per row, with its count written out. */
const CountBars = ({ rows }: { rows: Array<{ label: string; count: number }> }) => {
  const most = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="mb-1 flex justify-between text-sm">
            <span className="text-gray-700 dark:text-gray-300">{r.label}</span>
            <span className="font-medium tabular-nums text-gray-900 dark:text-white">{r.count}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/10" aria-hidden="true">
            <div className="h-2 rounded-full bg-blue-600 dark:bg-blue-500" style={{ width: `${(r.count / most) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
};

/** The Tasks screen's analytics tab: everything here is counted from the tasks themselves (utils/tasks.ts). */
export default function SmartTaskAnalytics({ tasks, team }: { tasks: TaskRow[]; team: TeamPerson[] }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { config } = useGymConfig();
  // A trainer's business has no staff to compare.
  const { isTrainer } = useBusinessKind();
  const a = useMemo(() => taskAnalytics(tasks, config.timezone), [tasks, config.timezone]);

  if (a.total === 0) return <p className={`${CARD} text-sm text-gray-600 dark:text-gray-400`}>{t("tasks.stats.empty")}</p>;

  const shortDay = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short" });
  const sum = (key: "created" | "completed") => a.days.reduce((n, d) => n + d[key], 0);
  const name = (id: string) => team.find((p) => p.userId === id)?.name ?? t("tasks.formerStaff");

  return (
    <div className="space-y-6">
      <StatStrip
        items={[
          { label: t("tasks.stats.openTasks"), value: a.open },
          { label: t("tasks.stats.overdue"), value: a.overdue, detail: t("tasks.stats.importantOverdue", { count: a.importantOverdue }) },
          { label: t("tasks.stats.completionRate"), value: a.completionRate === null ? "-" : `${formatNumber(a.completionRate, lang, 0)}%`, detail: t("tasks.stats.completionRateHint") },
          { label: t("tasks.stats.daysToComplete"), value: a.daysToComplete === null ? "-" : t("tasks.stats.days", { value: formatNumber(a.daysToComplete, lang, 1) }) },
        ]}
      />
      <StatStrip
        items={[
          { label: t("tasks.stats.untouched"), value: a.untouched },
          { label: t("tasks.stats.unassigned"), value: a.unassigned },
        ]}
      />

      <figure className={CARD}>
        <h3 className={HEADING}>{t("tasks.tasksOverTime")}</h3>
        {/* Charts read left to right in Arabic too. */}
        <div role="img" dir="ltr" className="h-64 text-gray-600 dark:text-gray-300" aria-label={t("tasks.stats.last30", { created: sum("created"), completed: sum("completed") })}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={a.days} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.15} />
              <XAxis dataKey="day" axisLine={false} tickLine={false} minTickGap={24} tick={{ fill: "currentColor", fontSize: 12 }} tickFormatter={(d: string) => shortDay.format(dayToDate(d))} />
              <YAxis allowDecimals={false} axisLine={false} tickLine={false} width={32} tick={{ fill: "currentColor", fontSize: 12 }} />
              <Tooltip labelFormatter={(d) => formatDay(String(d), lang)} contentStyle={{ borderRadius: 8, fontSize: 12, color: "#111827" }} itemStyle={{ color: "#111827" }} cursor={{ fill: "currentColor", fillOpacity: 0.08 }} />
              <Legend formatter={(label: string) => <span className="text-xs text-gray-700 dark:text-gray-300">{label}</span>} />
              <Bar dataKey="created" name={t("tasks.stats.created")} fill="#257de0" radius={[3, 3, 0, 0]} isAnimationActive={false} />
              <Bar dataKey="completed" name={t("tasks.stats.completed")} fill="#0f9d6b" radius={[3, 3, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <figcaption className="mt-2 text-xs text-gray-600 dark:text-gray-400">{t("tasks.stats.last30", { created: sum("created"), completed: sum("completed") })}</figcaption>
      </figure>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className={CARD}>
          <h3 className={HEADING}>{t("tasks.statusBreakdown")}</h3>
          <CountBars rows={a.byStatus.map((s) => ({ label: t(`tasks.statuses.${s.key}`), count: s.count }))} />
        </section>
        <section className={CARD}>
          <h3 className={HEADING}>{t("tasks.stats.openByPriority")}</h3>
          <CountBars rows={a.byPriority.map((p) => ({ label: t(`tasks.${p.key}`), count: p.count }))} />
        </section>
      </div>

      {!isTrainer && (
        <section className={CARD}>
          <h3 className={HEADING}>{t("tasks.staffProductivity")}</h3>
          {a.people.length === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("tasks.stats.noPeople")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-gray-600 dark:text-gray-400">
                    <th scope="col" className="py-2 pe-4 text-start font-medium">{t("tasks.stats.person")}</th>
                    {(["completed", "open", "overdue"] as const).map((key) => (
                      <th key={key} scope="col" className="px-4 py-2 text-end font-medium">{t(`tasks.stats.${key}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                  {a.people.map((p) => (
                    <tr key={p.userId} className="text-gray-900 dark:text-white">
                      <th scope="row" className="py-2 pe-4 text-start font-medium">{name(p.userId)}</th>
                      <td className="px-4 py-2 text-end tabular-nums">{p.completed}</td>
                      <td className="px-4 py-2 text-end tabular-nums">{p.open}</td>
                      <td className="px-4 py-2 text-end tabular-nums">{p.overdue}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
