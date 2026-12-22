import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TooltipProps } from "recharts";
import { useTranslation } from "react-i18next";
import type { MemberMeasurement } from "../../api/memberGoals";
import { weightAxis } from "../portal/chartPoints";
import { dayToDate, formatDay, formatNumber } from "./goalFormat";

/**
 * The weigh-ins the business took, spaced by date, with the kilos on the left and the
 * goal's target as a dashed line. The same figures are in the table under it.
 */
export default function MemberWeightChart({ rows, targetKg }: { rows: MemberMeasurement[]; targetKg: number | null }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const points = rows
    .filter((r) => r.weightKg !== null)
    .map((r) => ({ day: r.day, time: dayToDate(r.day).getTime(), kg: r.weightKg as number }))
    .sort((a, b) => a.time - b.time);
  if (points.length < 2) return null;

  const first = points[0];
  const last = points[points.length - 1];
  const { low, high, ticks } = weightAxis(points.map((p) => p.kg));
  const targetShown = targetKg !== null && targetKg >= low && targetKg <= high;
  const kg = (value: number) => t("memberGoals.kg", { value: formatNumber(value, lang) });
  const shortDay = new Intl.DateTimeFormat(lang, { day: "numeric", month: "short" });

  const tip = ({ active, payload }: TooltipProps<number, string>) => {
    const p = payload?.[0]?.payload as (typeof points)[number] | undefined;
    if (!active || !p) return null;
    return (
      <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-start text-xs shadow-lg dark:border-gray-600 dark:bg-gray-900">
        <p className="font-medium text-gray-900 dark:text-white">{kg(p.kg)}</p>
        <p className="text-gray-700 dark:text-gray-300">{formatDay(p.day, lang)}</p>
      </div>
    );
  };

  return (
    <figure data-testid="weight-chart">
      {/* Charts read left to right in Arabic too. */}
      <div
        role="img"
        dir="ltr"
        className="h-48 text-gray-600 dark:text-gray-300"
        aria-label={t("memberGoals.measurements.chartLabel", {
          from: formatNumber(first.kg, lang), fromDate: formatDay(first.day, lang), to: formatNumber(last.kg, lang), toDate: formatDay(last.day, lang),
        })}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 20, right: 24, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.15} />
            <XAxis
              dataKey="time" type="number" scale="time" domain={["dataMin", "dataMax"]} axisLine={false} tickLine={false} minTickGap={32}
              tick={{ fill: "currentColor", fontSize: 12 }} tickFormatter={(v: number) => shortDay.format(new Date(v))}
            />
            <YAxis
              domain={[low, high]} ticks={ticks} interval={0} axisLine={false} tickLine={false} width={40}
              tick={{ fill: "currentColor", fontSize: 12 }} tickFormatter={(v: number) => formatNumber(v, lang, 0)}
            />
            <Tooltip content={tip} cursor={{ stroke: "currentColor", strokeOpacity: 0.4 }} />
            {targetShown && <ReferenceLine y={targetKg} stroke="currentColor" strokeDasharray="4 4" />}
            <Line
              dataKey="kg" stroke="#257de0" strokeWidth={2} dot={{ r: 4, fill: "#257de0", stroke: "none" }} activeDot={{ r: 5 }} isAnimationActive={false}
              // The first and latest weights are written on the line; every point's is in the table.
              label={({ x, y, index, value }: { x?: number | string; y?: number | string; index?: number; value?: number | string }) =>
                index === 0 || index === points.length - 1 ? (
                  <text key={index} x={Number(x)} y={Number(y) - 9} fill="currentColor" fontSize={12} fontWeight={600} textAnchor={index === 0 ? "start" : "end"}>
                    {formatNumber(Number(value), lang)}
                  </text>
                ) : (
                  <g key={index} />
                )
              }
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-1 text-xs text-gray-600 dark:text-gray-400">
        {t("memberGoals.measurements.chartAxis")}
        {targetShown && ` ${t("memberGoals.measurements.chartTarget", { value: formatNumber(targetKg, lang) })}`}
      </figcaption>
    </figure>
  );
}
