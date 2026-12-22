import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { supabase } from "../../supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import { useGymConfig } from "../../contexts/gym-config-context";
import { useRTL } from "../../hooks/useRTL";
import { fetchAllRows } from "../../utils/fetchAllRows";
import { classesNow, visitsToday, type ScheduledClass, type VisitEvent } from "../../utils/liveActivity";
import { dayBoundary } from "../../utils/periodBoundaries";
import { StatStrip } from "../ui/StatStrip";

// What is happening right now: who checked in today and is still here, and which classes
// are on. Both come from today's rows in the gym's own calendar, read again every 30 seconds.

interface LiveKPITrackerProps {
  refreshKey?: number;
}

interface Live {
  inside: number;
  members: number;
  running: number;
  later: number;
}

const REFRESH_MS = 30_000;

export const LiveKPITracker: React.FC<LiveKPITrackerProps> = ({ refreshKey }) => {
  const { tenantId } = useAuth();
  const { config } = useGymConfig();
  const { t } = useTranslation();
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
        fetchAllRows<VisitEvent>((from, to) =>
          supabase
            .from("attendance_events")
            .select("member_id, direction, occurred_at")
            .eq("tenant_id", tenantId)
            .eq("status", "accepted")
            .gte("occurred_at", day.startISO)
            .lt("occurred_at", day.endExclusiveISO)
            .order("id", { ascending: true })
            .range(from, to),
        ),
        fetchAllRows<ScheduledClass>((from, to) =>
          supabase
            .from("classes")
            .select("status, start_time, end_time")
            .eq("tenant_id", tenantId)
            // A class that began before midnight can still be on.
            .gt("end_time", day.startISO)
            .lt("start_time", day.endExclusiveISO)
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ]);
      if (mine !== request.current) return;
      setLive({ ...visitsToday(events), ...classesNow(classes, now) });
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
    </section>
  );
};
