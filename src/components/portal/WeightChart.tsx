import React from "react";
import { ComposedChart, CartesianGrid, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { TooltipProps } from "recharts";
import { useTranslation } from "react-i18next";
import type { WeightTrend } from "../../api/portal";
import { weightInUnits, type Units } from "../../utils/bodyUnits";
import { formatDay, formatNumber } from "../members/goalFormat";
import { chartPoints, weightAxis, type Point } from "./chartPoints";
import { useBodyFormat } from "./portalContext";

/**
 * Weigh-ins as dots and the smoothed trend as a line: a day's weight moves with
 * water and food, the trend is what counts. The figures are in the table under it
 * too (the log page), so nothing here is told by colour alone.
 */
export default function WeightChart({ data, units, targetKg }: { data: WeightTrend; units: Units; targetKg: number | null }) {
  const { t, i18n } = useTranslation();
  const format = useBodyFormat(units);
  const points = chartPoints(data, units);
  const first = data.trend[0];
  const last = data.trend[data.trend.length - 1];
  const summary = first && last
    ? t("portal.weight.chartLabel", {
        from: format.day(first.day), to: format.day(last.day), start: format.weight(first.trendKg), end: format.weight(last.trendKg),
      })
    : t("portal.weight.trend");
  const values = points.flatMap((p) => [p.weighIn, p.trend]).filter((v): v is number => v !== null);
  const { low, high, ticks } = weightAxis(values);
  const target = targetKg === null ? null : weightInUnits(targetKg, units);
  const shortDay = new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "short" });

  const tip = ({ active, payload }: TooltipProps<number, string>) => {
    const p = payload?.[0]?.payload as Point | undefined;
    if (!active || !p) return null;
    const unit = (v: number) => (units === "imperial" ? t("portal.units.lbValue", { value: formatNumber(v, i18n.language) }) : t("portal.units.kgValue", { value: formatNumber(v, i18n.language) }));
    return (
      <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-start text-xs shadow-lg dark:border-gray-600 dark:bg-gray-900">
        <p className="mb-1 font-medium text-gray-900 dark:text-white">{formatDay(p.day, i18n.language)}</p>
        {p.weighIn !== null && <p className="text-gray-700 dark:text-gray-300">{t("portal.weight.weighIn")}: {unit(p.weighIn)}</p>}
        {p.trend !== null && <p className="text-gray-700 dark:text-gray-300">{t("portal.weight.trend")}: {unit(p.trend)}</p>}
      </div>
    );
  };

  return (
    <div>
      {/* Charts read left to right in Arabic too, as the owner console's do. */}
      <div role="img" aria-label={summary} dir="ltr" className="h-56 text-gray-600 dark:text-gray-300">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.15} />
            <XAxis
              dataKey="time" type="number" scale="time" domain={["dataMin", "dataMax"]} axisLine={false} tickLine={false} minTickGap={32}
              tick={{ fill: "currentColor", fontSize: 12 }} tickFormatter={(v: number) => shortDay.format(new Date(v))}
            />
            <YAxis
              domain={[low, high]} ticks={ticks} interval={0} axisLine={false} tickLine={false} width={40}
              tick={{ fill: "currentColor", fontSize: 12 }} tickFormatter={(v: number) => formatNumber(v, i18n.language, 0)}
            />
            <Tooltip content={tip} cursor={{ stroke: "currentColor", strokeOpacity: 0.4 }} />
            {/* Drawn only when it is inside the picture: a far-off target would flatten the line. */}
            {target !== null && target >= low && target <= high && <ReferenceLine y={target} stroke="currentColor" strokeDasharray="4 4" />}
            <Line dataKey="weighIn" stroke="none" connectNulls={false} isAnimationActive={false} activeDot={false} dot={{ r: 4, fill: "#257de0", fillOpacity: 0.5, stroke: "none" }} />
            <Line dataKey="trend" type="monotone" stroke="#257de0" strokeWidth={2} connectNulls dot={false} activeDot={{ r: 5 }} isAnimationActive={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <ul className="mt-2 flex flex-wrap gap-4 text-xs text-gray-600 dark:text-gray-300">
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#257de0] opacity-50" />
          {t("portal.weight.weighIn")}
        </li>
        <li className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="h-0.5 w-4 bg-[#257de0]" />
          {t("portal.weight.trend")}
        </li>
      </ul>
    </div>
  );
}
