import { useTranslation } from "react-i18next";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TrendPoint } from "../../utils/classStats";
import { dayToDate, formatDay, formatNumber } from "../members/goalFormat";
import { CARD, HEADING } from "./AnalyticsParts";

/** Who came, and who booked and did not, by day, week or month (utils/classStats.ts, attendanceTrend). */
export function AttendanceTrend({ points, by }: { points: TrendPoint[]; by: "day" | "week" | "month" }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const total = (key: "attendance" | "noShows") => formatNumber(points.reduce((sum, p) => sum + p[key], 0), lang, 0);
  const summary = t("classActivity.trendSummary", { came: total("attendance"), missed: total("noShows") });
  const axis = new Intl.DateTimeFormat(lang, by === "month" ? { month: "short" } : { day: "numeric", month: "short" });

  return (
    <figure className={CARD}>
      <h3 className={HEADING}>{t("classActivity.trend")}</h3>
      {/* Charts read left to right in Arabic too. */}
      <div role="img" dir="ltr" className="h-64 text-gray-600 dark:text-gray-300" aria-label={summary}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.15} />
            <XAxis dataKey="day" axisLine={false} tickLine={false} minTickGap={24} tick={{ fill: "currentColor", fontSize: 12 }} tickFormatter={(d: string) => axis.format(dayToDate(d))} />
            <YAxis allowDecimals={false} axisLine={false} tickLine={false} width={32} tick={{ fill: "currentColor", fontSize: 12 }} />
            <Tooltip
              labelFormatter={(d) => (by === "month" ? axis.format(dayToDate(String(d))) : formatDay(String(d), lang))}
              contentStyle={{ borderRadius: 8, fontSize: 12, color: "#111827" }}
              itemStyle={{ color: "#111827" }}
              cursor={{ fill: "currentColor", fillOpacity: 0.08 }}
            />
            <Legend formatter={(label: string) => <span className="text-xs text-gray-700 dark:text-gray-300">{label}</span>} />
            <Bar dataKey="attendance" name={t("classActivity.came")} fill="#257de0" radius={[3, 3, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="noShows" name={t("classActivity.missed")} fill="#c2570c" radius={[3, 3, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-2 text-xs text-gray-600 dark:text-gray-400">{summary}</figcaption>
    </figure>
  );
}
