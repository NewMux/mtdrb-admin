import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { FiDownload } from "react-icons/fi";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fetchClassActivity, type ActivityBookingRow } from "../../api/classActivity";
import { useAuth } from "../../contexts/AuthContext";
import { useGymConfig } from "../../contexts/gym-config-context";
import { useBusinessKind } from "../../hooks/useBusinessKind";
import { supabase } from "../../supabaseClient";
import {
  attendanceTrend,
  cameToClass,
  classPeriodStats,
  classStatsBy,
  partOfDay,
  startOfZonedDay,
  wasHeld,
  zonedDayHour,
  type ActivityClass,
  type ClassPeriodStats,
} from "../../utils/classStats";
import { exportCSV } from "../../utils/exportData";
import { dayToDate, formatDay, formatNumber } from "../members/goalFormat";
import { TrainerRating } from "../trainers/TrainerRating";
import { StatStrip } from "../ui/StatStrip";
import { AnalyticsCard, CARD, CountBars, HEADING } from "./AnalyticsParts";

const PERIODS = { "7d": { days: 7, by: "day" }, "30d": { days: 30, by: "day" }, "90d": { days: 90, by: "week" }, "1y": { days: 365, by: "month" } } as const;
type Period = keyof typeof PERIODS;

interface Trainer {
  id: string;
  name: string;
  rating: number | null;
}
interface Loaded {
  from: Date;
  now: Date;
  classes: ActivityClass[];
  bookings: ActivityBookingRow[];
  trainers: Trainer[];
}

const SELECT = "w-full rounded-lg border border-gray-300 bg-white py-2 ps-3 pe-9 text-sm text-gray-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100";
const typeOf = (c: ActivityClass) => (c.metadata as { type?: string } | null)?.type?.trim() || null;

/**
 * Classes held and who came to them, for the Classes view of Analytics and the Trainers
 * page's Analytics tab. Every figure is counted from the classes and their bookings by the
 * one rule in utils/classStats.ts; what nothing records (churn, upsells, a rating's history)
 * is not shown.
 */
export default function ClassActivityReport({ view, refreshKey = 0 }: { view: "classes" | "trainers"; refreshKey?: number }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { tenantId } = useAuth();
  const { config } = useGymConfig();
  const timeZone = config.timezone;
  // A trainer's business has nobody else to compare.
  const { isTrainer: ownBusiness } = useBusinessKind();
  const [period, setPeriod] = useState<Period>("30d");
  const [trainer, setTrainer] = useState("");
  const [type, setType] = useState("");
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const { days, by } = PERIODS[period];

  useEffect(() => {
    if (!tenantId) return;
    let current = true;
    const load = async () => {
      setFailed(false);
      try {
        const now = new Date();
        const from = startOfZonedDay(now, timeZone, 1 - days);
        const [activity, trainers] = await Promise.all([
          // Twice the period: the one before is what this one is compared with.
          fetchClassActivity(tenantId, startOfZonedDay(now, timeZone, 1 - 2 * days), now),
          supabase.from("trainers").select("id, first_name, last_name, email, rating").eq("tenant_id", tenantId),
        ]);
        if (trainers.error) throw trainers.error;
        if (!current) return;
        setData({
          from,
          now,
          ...activity,
          trainers: trainers.data.map((row) => ({
            id: row.id,
            name: `${row.first_name ?? ""} ${row.last_name ?? ""}`.trim() || row.email,
            rating: Number(row.rating) || null,
          })),
        });
      } catch (error) {
        console.error("Error loading class activity:", error);
        if (current) setFailed(true);
      }
    };
    void load();
    return () => {
      current = false;
    };
  }, [tenantId, timeZone, days, refreshKey]);

  const report = useMemo(() => {
    if (!data) return null;
    const { from, now } = data;
    const picked = data.classes.filter((c) => (!trainer || c.trainer_id === trainer) && (!type || typeOf(c)?.toLowerCase() === type));
    const inPeriod = picked.filter((c) => new Date(c.start_time) >= from);
    const before = picked.filter((c) => new Date(c.start_time) < from);
    const held = new Map(inPeriod.filter((c) => wasHeld(c, now)).map((c) => [c.id, c]));
    const visits = data.bookings.filter((b) => held.has(b.class_id) && cameToClass(b.status));
    const count = (keyOf: (b: ActivityBookingRow) => string) => {
      const counts = new Map<string, number>();
      for (const b of visits) counts.set(keyOf(b), (counts.get(keyOf(b)) ?? 0) + 1);
      return [...counts].map(([key, n]) => ({ key, count: n })).sort((a, b) => b.count - a.count);
    };
    const parts = count((b) => partOfDay(zonedDayHour(held.get(b.class_id)!.start_time, timeZone).hour));
    return {
      now: classPeriodStats(inPeriod, data.bookings, now),
      before: classPeriodStats(before, data.bookings, now),
      trend: attendanceTrend(inPeriod, data.bookings, { from, to: now, timeZone, by }),
      names: classStatsBy(inPeriod, data.bookings, now, (c) => c.name?.trim() || ""),
      types: classStatsBy(inPeriod, data.bookings, now, (c) => typeOf(c)?.toLowerCase() ?? "").filter((g) => g.held > 0),
      trainers: classStatsBy(inPeriod, data.bookings, now, (c) => c.trainer_id ?? ""),
      parts: (["morning", "afternoon", "evening"] as const).map((key) => ({ key, count: parts.find((p) => p.key === key)?.count ?? 0 })),
      plans: count((b) => b.members?.membership_type?.trim() || "").slice(0, 6),
      genders: count((b) => {
        const gender = String((b.members?.metadata as { gender?: string } | null)?.gender ?? "").toLowerCase();
        return gender === "male" || gender === "female" ? gender : "other";
      }),
    };
  }, [data, trainer, type, timeZone, by]);

  const types = useMemo(() => [...new Set((data?.classes ?? []).map((c) => typeOf(c)?.toLowerCase()).filter((v): v is string => Boolean(v)))].sort(), [data]);
  const typeName = (key: string) => (!key ? t("classActivity.noType") : i18n.exists(`classes.form.types.${key}`) ? t(`classes.form.types.${key}`) : key);
  const number = (value: number, digits = 0) => formatNumber(value, lang, digits);
  const orDash = (value: number | null, show: (value: number) => string) => (value === null ? "–" : show(value));

  const filters = (
    <div className="flex flex-wrap items-end gap-4">
      <label className="min-w-[10rem] flex-1 text-sm font-medium text-gray-700 dark:text-gray-300">
        <span className="mb-1 block">{t("classActivity.period")}</span>
        <select className={SELECT} value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
          {(Object.keys(PERIODS) as Period[]).map((key) => (
            <option key={key} value={key}>
              {t(`classActivity.periods.${key}`)}
            </option>
          ))}
        </select>
      </label>
      {!ownBusiness && (
        <label className="min-w-[10rem] flex-1 text-sm font-medium text-gray-700 dark:text-gray-300">
          <span className="mb-1 block">{t("classActivity.trainer")}</span>
          <select className={SELECT} value={trainer} onChange={(e) => setTrainer(e.target.value)}>
            <option value="">{t("trainers.allTrainers")}</option>
            {(data?.trainers ?? []).map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className="min-w-[10rem] flex-1 text-sm font-medium text-gray-700 dark:text-gray-300">
        <span className="mb-1 block">{t("classActivity.type")}</span>
        <select className={SELECT} value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">{t("classActivity.allTypes")}</option>
          {types.map((key) => (
            <option key={key} value={key}>
              {typeName(key)}
            </option>
          ))}
        </select>
      </label>
    </div>
  );

  if (failed)
    return (
      <div className="space-y-6">
        {filters}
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

  const now = report.now;
  /** How a figure moved since the period before; nothing when there is nothing to compare. */
  const change = (key: keyof ClassPeriodStats, points = false) => {
    const was = report.before[key];
    const is = now[key];
    if (typeof was !== "number" || typeof is !== "number" || was === 0) return undefined;
    const moved = points ? is - was : ((is - was) / was) * 100;
    return t(points ? "classActivity.changePoints" : "classActivity.change", { value: `${moved > 0 ? "+" : ""}${number(moved)}` });
  };
  const nothing = now.held === 0 && now.cancelled === 0;
  const total = (key: "attendance" | "noShows") => report.trend.reduce((sum, p) => sum + p[key], 0);
  const summary = t("classActivity.trendSummary", { came: number(total("attendance")), missed: number(total("noShows")) });
  const axis = new Intl.DateTimeFormat(lang, by === "month" ? { month: "short" } : { day: "numeric", month: "short" });
  const trainerRows = report.trainers.map((g) => {
    const row = data.trainers.find((x) => x.id === g.key);
    return { ...g, name: row?.name ?? t("classActivity.noTrainer"), rating: row?.rating ?? null };
  });
  const className = (key: string) => key || t("classes.unnamedClass");
  const sessions = (count: number) => t("classActivity.sessions", { count });

  const download = () => {
    const rows = view === "trainers" ? trainerRows.map((g) => ({ label: g.name, ...g })) : report.names.map((g) => ({ label: className(g.key), ...g }));
    exportCSV(
      rows.map((g) => ({
        [view === "trainers" ? t("classActivity.trainer") : t("classActivity.class")]: g.label,
        [t("classActivity.held")]: g.held,
        [t("classActivity.attendance")]: g.attendance,
        [t("classActivity.average")]: g.held > 0 ? Math.round((g.attendance / g.held) * 10) / 10 : 0,
        [t("classActivity.cancelledBookings")]: g.cancelledBookings,
      })),
      `${view}-${period}`,
    );
  };

  return (
    <div className="space-y-6">
      {filters}
      {nothing ? (
        <p className={`${CARD} text-sm text-gray-600 dark:text-gray-400`}>{t("classActivity.none")}</p>
      ) : (
        <>
          <StatStrip
            items={[
              { label: t("classActivity.held"), value: number(now.held), detail: change("held") ?? t("classActivity.heldHint") },
              { label: t("classActivity.attendance"), value: number(now.attendance), detail: change("attendance") ?? t("classActivity.attendanceHint") },
              { label: t("classActivity.average"), value: number(now.avgAttendance, 1), detail: change("avgAttendance") },
              { label: t("classActivity.fillRate"), value: `${number(now.fillRate)}%`, detail: change("fillRate", true) },
            ]}
          />
          <StatStrip
            items={[
              { label: t("classActivity.members"), value: number(now.members), detail: t("classActivity.repeat", { more: number(now.repeat), once: number(now.once) }) },
              { label: t("classActivity.showUp"), value: `${number(now.showUpRate)}%`, detail: t("classActivity.noShows", { count: now.noShows }) },
              { label: t("classActivity.gap"), value: orDash(now.daysBetweenVisits, (v) => number(v, 1)), detail: t("classActivity.gapHint") },
              { label: t("classActivity.length"), value: orDash(now.minutes, (v) => t("classActivity.minutes", { value: number(v) })), detail: t("classActivity.cancelled", { count: now.cancelled }) },
            ]}
          />

          <figure className={CARD}>
            <h3 className={HEADING}>{t("classActivity.trend")}</h3>
            {/* Charts read left to right in Arabic too. */}
            <div role="img" dir="ltr" className="h-64 text-gray-600 dark:text-gray-300" aria-label={summary}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={report.trend} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                  <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.15} />
                  <XAxis dataKey="day" axisLine={false} tickLine={false} minTickGap={24} tick={{ fill: "currentColor", fontSize: 12 }} tickFormatter={(d: string) => axis.format(dayToDate(d))} />
                  <YAxis allowDecimals={false} axisLine={false} tickLine={false} width={32} tick={{ fill: "currentColor", fontSize: 12 }} />
                  <Tooltip labelFormatter={(d) => (by === "month" ? axis.format(dayToDate(String(d))) : formatDay(String(d), lang))} contentStyle={{ borderRadius: 8, fontSize: 12, color: "#111827" }} itemStyle={{ color: "#111827" }} cursor={{ fill: "currentColor", fillOpacity: 0.08 }} />
                  <Legend formatter={(label: string) => <span className="text-xs text-gray-700 dark:text-gray-300">{label}</span>} />
                  <Bar dataKey="attendance" name={t("classActivity.came")} fill="#257de0" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="noShows" name={t("classActivity.missed")} fill="#c2570c" radius={[3, 3, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <figcaption className="mt-2 text-xs text-gray-600 dark:text-gray-400">{summary}</figcaption>
          </figure>

          {view === "trainers" && (
            <section className={CARD}>
              <h3 className={HEADING}>{t("classActivity.byTrainer")}</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-gray-600 dark:text-gray-400">
                      <th scope="col" className="py-2 pe-4 text-start font-medium">{t("classActivity.trainer")}</th>
                      <th scope="col" className="px-4 py-2 text-end font-medium">{t("classActivity.held")}</th>
                      <th scope="col" className="px-4 py-2 text-end font-medium">{t("classActivity.attendance")}</th>
                      <th scope="col" className="px-4 py-2 text-end font-medium">{t("classActivity.average")}</th>
                      <th scope="col" className="px-4 py-2 text-start font-medium">{t("trainers.rating")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                    {trainerRows.map((g) => (
                      <tr key={g.key} className="text-gray-900 dark:text-white">
                        <th scope="row" className="py-2 pe-4 text-start font-medium">{g.name}</th>
                        <td className="px-4 py-2 text-end tabular-nums">{number(g.held)}</td>
                        <td className="px-4 py-2 text-end tabular-nums">{number(g.attendance)}</td>
                        <td className="px-4 py-2 text-end tabular-nums">{number(g.held > 0 ? g.attendance / g.held : 0, 1)}</td>
                        <td className="px-4 py-2"><TrainerRating rating={g.rating} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {view === "classes" && (
              <>
                <AnalyticsCard title={t("classActivity.busiest")}>
                  <CountBars empty={t("classActivity.none")} rows={report.names.filter((g) => g.held > 0).slice(0, 5).map((g) => ({ label: className(g.key), note: sessions(g.held), count: g.attendance }))} />
                </AnalyticsCard>
                <AnalyticsCard title={t("classActivity.quietest")}>
                  <CountBars
                    empty={t("classActivity.none")}
                    rows={report.names
                      .filter((g) => g.held > 0)
                      .sort((a, b) => a.attendance / a.held - b.attendance / b.held)
                      .slice(0, 5)
                      .map((g) => ({ label: className(g.key), note: t("classActivity.perClass", { value: number(g.attendance / g.held, 1) }), count: g.attendance }))}
                  />
                </AnalyticsCard>
                <AnalyticsCard title={t("classActivity.mostCancelled")}>
                  <CountBars
                    empty={t("classActivity.noCancelled")}
                    rows={report.names
                      .filter((g) => g.cancelledBookings > 0)
                      .sort((a, b) => b.cancelledBookings - a.cancelledBookings)
                      .slice(0, 5)
                      .map((g) => ({ label: className(g.key), note: t("classActivity.ofBookings", { count: g.bookings }), count: g.cancelledBookings }))}
                  />
                </AnalyticsCard>
                <AnalyticsCard title={t("classActivity.overbooked")}>
                  <CountBars
                    empty={t("classActivity.noOverbooked")}
                    rows={report.names.filter((g) => g.over > 0).sort((a, b) => b.over - a.over).slice(0, 5).map((g) => ({ label: className(g.key), note: t("classActivity.places", { count: g.capacity }), count: g.over }))}
                  />
                </AnalyticsCard>
              </>
            )}
            <AnalyticsCard title={t("classActivity.types")}>
              <CountBars empty={t("classActivity.none")} rows={report.types.slice(0, 6).map((g) => ({ label: typeName(g.key), note: sessions(g.held), count: g.attendance }))} />
            </AnalyticsCard>
            <AnalyticsCard title={t("classActivity.timeOfDay")}>
              <CountBars rows={report.parts.map((p) => ({ label: t(`classActivity.parts.${p.key}`), count: p.count }))} />
            </AnalyticsCard>
            {view === "classes" && (
              <>
                <AnalyticsCard title={t("classActivity.plans")}>
                  <CountBars empty={t("classActivity.nobodyCame")} rows={report.plans.map((p) => ({ label: p.key || t("classes.noPlanSet"), count: p.count }))} />
                </AnalyticsCard>
                <AnalyticsCard title={t("classActivity.genders")}>
                  <CountBars empty={t("classActivity.nobodyCame")} rows={report.genders.map((g) => ({ label: t(`classes.genders.${g.key}`), count: g.count }))} />
                </AnalyticsCard>
              </>
            )}
          </div>

          <button type="button" onClick={download} className="btn btn-secondary">
            <FiDownload className="h-4 w-4" aria-hidden="true" />
            <span>{t("classActivity.download")}</span>
          </button>
        </>
      )}
    </div>
  );
}
