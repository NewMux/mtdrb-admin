import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { FiAlertTriangle, FiCheckCircle } from "react-icons/fi";
import { fetchClassActivity } from "../api/classActivity";
import { AnalyticsCard, CARD, CountBars, HEADING } from "../components/analytics/AnalyticsParts";
import { AttendanceTrend } from "../components/analytics/AttendanceTrend";
import { formatNumber } from "../components/members/goalFormat";
import { StatStrip } from "../components/ui/StatStrip";
import { useAuth } from "../contexts/AuthContext";
import { useGymConfig } from "../contexts/gym-config-context";
import { useBusinessKind } from "../hooks/useBusinessKind";
import { supabase } from "../supabaseClient";
import { attendanceTrend, cameToClass, classPeriodStats, classStatsBy, takesPlace, wasHeld, zonedDayHour } from "../utils/classStats";
import { dayBoundary } from "../utils/periodBoundaries";

const DAYS = 30;
const WEEK = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
/** Every step carries its own text colour, so the number reads on each of them. */
const HEAT = ["bg-blue-100 text-blue-900", "bg-blue-200 text-blue-900", "bg-blue-300 text-blue-950", "bg-blue-600 text-white", "bg-blue-800 text-white"];

type Loaded = Awaited<ReturnType<typeof fetchClassActivity>> & { from: Date; now: Date; trainers: Map<string, string> };

/** The last 30 days of classes: who came, when, and what to do about it. Counted as everywhere else (utils/classStats.ts). */
export default function Insights() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { tenantId } = useAuth();
  const { config } = useGymConfig();
  const timeZone = config.timezone;
  // A trainer's business has nobody else to compare.
  const { isTrainer: ownBusiness } = useBusinessKind();
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!tenantId) return;
    let current = true;
    const load = async () => {
      setFailed(false);
      try {
        const now = new Date();
        const [activity, trainers] = await Promise.all([
          fetchClassActivity(tenantId, new Date(dayBoundary(now, 2 * DAYS - 1, timeZone).startISO), now),
          supabase.from("trainers").select("id, first_name, last_name, email").eq("tenant_id", tenantId),
        ]);
        if (trainers.error) throw trainers.error;
        if (!current) return;
        setData({
          ...activity,
          now,
          from: new Date(dayBoundary(now, DAYS - 1, timeZone).startISO),
          trainers: new Map(trainers.data.map((row) => [row.id, `${row.first_name ?? ""} ${row.last_name ?? ""}`.trim() || row.email])),
        });
      } catch (error) {
        console.error("Error loading insights:", error);
        if (current) setFailed(true);
      }
    };
    void load();
    return () => {
      current = false;
    };
  }, [tenantId, timeZone]);

  const report = useMemo(() => {
    if (!data) return null;
    const { now, from, bookings } = data;
    const classes = data.classes.filter((c) => new Date(c.start_time) >= from);
    const names = classStatsBy(classes, bookings, now, (c) => c.name?.trim() || "").filter((g) => g.held > 0);

    // By weekday and hour where the business is, over the hours it holds classes.
    const slot = new Map(
      classes
        .filter((c) => wasHeld(c, now))
        .map((c) => {
          const { day, hour } = zonedDayHour(c.start_time, timeZone);
          return [c.id, { weekday: new Date(`${day}T00:00:00Z`).getUTCDay(), hour }];
        }),
    );
    const heat = new Map<string, number>();
    for (const b of bookings) {
      const at = slot.get(b.class_id);
      if (at && cameToClass(b.status)) heat.set(`${at.weekday}-${at.hour}`, (heat.get(`${at.weekday}-${at.hour}`) ?? 0) + 1);
    }
    const used = [...slot.values()].map((s) => s.hour);
    const first = Math.min(...used);
    const hours = used.length > 0 ? Array.from({ length: Math.max(...used) - first + 1 }, (_, i) => first + i) : [];

    // A class is nearly full when its sessions are, on average.
    const taken = new Map<string, number>();
    for (const b of bookings) if (takesPlace(b.status)) taken.set(b.class_id, (taken.get(b.class_id) ?? 0) + 1);
    const full = names.find((g) => {
      const held = classes.filter((c) => slot.has(c.id) && (c.name?.trim() || "") === g.key);
      const places = held.reduce((sum, c) => sum + (c.capacity ?? 0), 0);
      return places > 0 && held.reduce((sum, c) => sum + (taken.get(c.id) ?? 0), 0) / places > 0.9;
    });
    return {
      now: classPeriodStats(classes, bookings, now),
      before: classPeriodStats(data.classes.filter((c) => new Date(c.start_time) < from), bookings, now),
      names,
      trainers: classStatsBy(classes, bookings, now, (c) => c.trainer_id ?? "").filter((g) => g.held > 0),
      trend: attendanceTrend(classes, bookings, { from, to: now, timeZone, by: "day" }),
      heat,
      most: Math.max(1, ...heat.values()),
      hours,
      full,
    };
  }, [data, timeZone]);

  const number = (value: number, digits = 0) => formatNumber(value, lang, digits);
  const heading = (
    <div className="text-start">
      <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">{t("insightsPage.title")}</h1>
      <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("insightsPage.subtitle")}</p>
    </div>
  );

  if (failed)
    return (
      <div className="space-y-6">
        {heading}
        <p role="alert" className={`${CARD} text-sm text-red-700 dark:text-red-400`}>
          {t("classActivity.failed")}
        </p>
      </div>
    );
  if (!report || !data)
    return (
      <div className="flex h-64 items-center justify-center" role="status" aria-label={t("common.loading")}>
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-blue-600" />
      </div>
    );
  if (report.now.held === 0)
    return (
      <div className="space-y-6">
        {heading}
        <p className={`${CARD} text-sm text-gray-600 dark:text-gray-400`}>{t("classActivity.none")}</p>
      </div>
    );

  const { now, before, names } = report;
  const className = (key: string) => key || t("classes.unnamedClass");
  const signed = (value: number) => `${value > 0 ? "+" : ""}${number(value)}`;
  const quietest = [...names].sort((a, b) => a.attendance / a.held - b.attendance / b.held)[0];
  const average = now.attendance / now.held;
  const hourName = new Intl.DateTimeFormat(lang, { hour: "numeric", timeZone: "UTC" });

  const advice: Array<{ good: boolean; text: string }> = [];
  if (report.full) advice.push({ good: true, text: t("insightsPage.suggestionNearCapacity", { name: className(report.full.key) }) });
  if (names.length > 1 && quietest.attendance / quietest.held < average / 2)
    advice.push({ good: false, text: t("insightsPage.suggestionLowAttendance", { name: className(quietest.key) }) });
  if (now.fillRate < 40) advice.push({ good: false, text: t("insightsPage.suggestionLowFillRate") });

  return (
    <div className="space-y-6">
      {heading}
      <StatStrip
        items={[
          { label: t("insightsPage.mostPopular"), value: className(names[0].key), detail: t("insightsPage.came", { count: names[0].attendance }) },
          ...(quietest.key !== names[0].key
            ? [{ label: t("insightsPage.leastPopular"), value: className(quietest.key), detail: t("classActivity.perClass", { value: number(quietest.attendance / quietest.held, 1) }) }]
            : []),
          {
            label: t("classActivity.fillRate"),
            value: `${number(now.fillRate)}%`,
            detail: before.held > 0 ? t("classActivity.changePoints", { value: signed(now.fillRate - before.fillRate), count: Math.round(now.fillRate - before.fillRate) }) : undefined,
          },
          {
            label: t("classActivity.attendance"),
            value: number(now.attendance),
            detail: before.attendance > 0 ? t("classActivity.change", { value: signed(((now.attendance - before.attendance) / before.attendance) * 100) }) : undefined,
          },
        ]}
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className={`${CARD} lg:col-span-2`}>
          <h2 className={HEADING}>{t("insightsPage.peakTimes")}</h2>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t("insightsPage.peakTimes")}>
            <table className="w-full border-separate border-spacing-1 text-center text-xs">
              <thead>
                <tr className="text-gray-600 dark:text-gray-400">
                  <th scope="col" className="w-14 text-start font-medium">{t("insightsPage.hour")}</th>
                  {WEEK.map((day) => (
                    <th key={day} scope="col" className="min-w-[2.5rem] font-medium">{t(`insightsPage.days.${day}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {report.hours.map((hour) => (
                  <tr key={hour}>
                    <th scope="row" className="whitespace-nowrap text-start font-medium text-gray-600 dark:text-gray-400">{hourName.format(new Date(Date.UTC(2026, 0, 1, hour)))}</th>
                    {WEEK.map((day, weekday) => {
                      const value = report.heat.get(`${weekday}-${hour}`) ?? 0;
                      const step = Math.min(HEAT.length - 1, Math.floor((value / report.most) * HEAT.length));
                      return (
                        <td key={day} className={`h-8 rounded tabular-nums ${value > 0 ? HEAT[step] : "bg-black/[0.04] dark:bg-white/[0.06]"}`}>
                          {value > 0 ? number(value) : ""}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <AnalyticsCard title={t("insightsPage.recommendations")}>
          {advice.length === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("insightsPage.nothingToSuggest")}</p>
          ) : (
            <ul className="space-y-3">
              {advice.map((a) => (
                <li key={a.text} className="flex items-start gap-3 text-sm text-gray-700 dark:text-gray-300">
                  {a.good ? (
                    <FiCheckCircle className="mt-0.5 flex-shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  ) : (
                    <FiAlertTriangle className="mt-0.5 flex-shrink-0 text-orange-600 dark:text-orange-400" aria-hidden="true" />
                  )}
                  <span>{a.text}</span>
                </li>
              ))}
            </ul>
          )}
        </AnalyticsCard>
      </div>

      <AttendanceTrend points={report.trend} by="day" />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <AnalyticsCard title={t("insightsPage.classPopularity")}>
          <CountBars rows={names.slice(0, 8).map((g) => ({ label: className(g.key), note: t("classActivity.sessions", { count: g.held }), count: g.attendance }))} />
        </AnalyticsCard>
        {!ownBusiness && (
          <AnalyticsCard title={t("classActivity.byTrainer")}>
            <CountBars
              rows={report.trainers.slice(0, 8).map((g) => ({
                label: data.trainers.get(g.key) ?? t("classActivity.noTrainer"),
                note: t("classActivity.sessions", { count: g.held }),
                count: g.attendance,
              }))}
            />
          </AnalyticsCard>
        )}
      </div>
    </div>
  );
}
