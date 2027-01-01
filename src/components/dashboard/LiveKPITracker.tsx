import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { fetchTodaysVisits } from "../../api/attendance";
import { supabase } from "../../supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import { useGymConfig } from "../../contexts/gym-config-context";
import { useRTL } from "../../hooks/useRTL";
import { fetchAllRows } from "../../utils/fetchAllRows";
import { classesNow, classStatusNow, visitsToday, type ScheduledClass } from "../../utils/liveActivity";
import { showTime } from "../../utils/showDay";
import { dayBoundary } from "../../utils/periodBoundaries";
import { StatStrip } from "../ui/StatStrip";

// What is happening right now: who checked in today and is still here, and which classes
// there are. Both come from today's rows in the gym's own calendar, read again every 30 seconds.

interface LiveKPITrackerProps {
  refreshKey?: number;
}

interface TodaysClass extends ScheduledClass {
  id: string;
  name: string;
  current_bookings: number | null;
  capacity: number;
  trainers: { first_name: string | null; last_name: string | null } | null;
}

interface Live {
  inside: number;
  members: number;
  running: number;
  later: number;
  classes: TodaysClass[];
  at: Date;
}

const REFRESH_MS = 30_000;
/** The next few: the Classes page has them all. */
const CLASSES_SHOWN = 5;

export const LiveKPITracker: React.FC<LiveKPITrackerProps> = ({ refreshKey }) => {
  const { tenantId } = useAuth();
  const { config } = useGymConfig();
  const { t, i18n } = useTranslation();
  const { isRTL } = useRTL();
  const [live, setLive] = useState<Live | null>(null);
  const [failed, setFailed] = useState(false);
  // Only the latest request may answer (another gym, or a slow one overtaken by the next).
  const request = useRef(0);

  const load = useCallback(async () => {
    if (!tenantId) return;
    const mine = ++request.current;
    const now = new Date();
    const day = dayBoundary(now, 0, config.timezone);
    try {
      const [events, classes] = await Promise.all([
        fetchTodaysVisits(tenantId, config.timezone),
        fetchAllRows<TodaysClass>((from, to) =>
          supabase
            .from("classes")
            .select("id, name, status, start_time, end_time, current_bookings, capacity, trainers(first_name, last_name)")
            .eq("tenant_id", tenantId)
            // A class that began before midnight can still be on.
            .gt("end_time", day.startISO)
            .lt("start_time", day.endExclusiveISO)
            .order("start_time", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ]);
      if (mine !== request.current) return;
      setLive({ ...visitsToday(events), ...classesNow(classes, now), classes, at: now });
      setFailed(false);
    } catch (error) {
      if (mine !== request.current) return;
      console.error("Error fetching live activity data:", error);
      setFailed(true);
    }
  }, [tenantId, config.timezone]);

  useEffect(() => {
    void load();
    const interval = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(interval);
  }, [load, refreshKey]);
  useEffect(() => () => void (request.current += 1), []);

  const next = live?.classes.filter((c) => Date.parse(c.end_time) > live.at.getTime()).slice(0, CLASSES_SHOWN) ?? [];

  return (
    <section className="space-y-3" dir={isRTL ? "rtl" : "ltr"} aria-labelledby="live-activity" data-testid="live-activity">
      <div className="text-start">
        <h2 id="live-activity" className="text-base font-semibold text-gray-900 dark:text-white">
          {t("dashboard.liveActivity")}
        </h2>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t("dashboard.realtimeGymStatus")}</p>
      </div>

      {failed && <p className="text-sm text-red-700 dark:text-red-300">{t("dashboard.failedToLoadData")}</p>}

      <StatStrip
        items={[
          {
            label: t("dashboard.membersInGym"),
            value: live ? live.inside.toLocaleString() : "—",
            detail: live ? t("dashboard.checkedInToday", { count: live.members }) : t("common.loading"),
          },
          {
            label: t("dashboard.classesRunning"),
            value: live ? live.running.toLocaleString() : "—",
            detail: live ? t("dashboard.classesLater", { count: live.later }) : t("common.loading"),
          },
        ]}
      />

      {live && (
        <div className="rounded-xl bg-gray-50 px-4 py-3 dark:bg-gray-800" data-testid="todays-classes">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t("dashboard.today.title")}</h3>
            <Link to="/dashboard/classes" className="text-sm font-medium text-accent underline hover:no-underline">{t("dashboard.today.all")}</Link>
          </div>
          {next.length === 0 ? (
            <p className="mt-1 text-start text-sm text-gray-600 dark:text-gray-300">{t(live.classes.length === 0 ? "dashboard.today.none" : "dashboard.today.over")}</p>
          ) : (
            <ul className="mt-1 divide-y divide-gray-200 dark:divide-gray-700">
              {next.map((c) => {
                const status = classStatusNow(c, live.at);
                const off = status === "cancelled";
                const trainer = `${c.trainers?.first_name ?? ""} ${c.trainers?.last_name ?? ""}`.trim();
                return (
                  <li key={c.id} className="flex items-center gap-3 py-2 text-start text-sm">
                    <span className={`w-20 shrink-0 tabular-nums ${off ? "text-gray-500 dark:text-gray-400" : "font-medium text-gray-900 dark:text-white"}`}>
                      {showTime(c.start_time, i18n.language, config.timezone)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate ${off ? "text-gray-500 dark:text-gray-400" : "font-medium text-gray-900 dark:text-white"}`}>{c.name}</span>
                      {trainer && <span className="block truncate text-xs text-gray-600 dark:text-gray-400">{trainer}</span>}
                    </span>
                    {status === "in_progress" && <span className="badge badge-success">{t("dashboard.today.now")}</span>}
                    {status === "cancelled" && <span className="badge badge-danger">{t("dashboard.today.cancelled")}</span>}
                    <span className="shrink-0 tabular-nums text-gray-600 dark:text-gray-300">
                      {t("dashboard.today.booked", { booked: c.current_bookings ?? 0, places: c.capacity })}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
};
