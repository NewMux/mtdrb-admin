import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { FiTarget } from "react-icons/fi";
import { fetchBusinessFigures, type BusinessFigures } from "../../api/businessFigures";
import { useAuth } from "../../contexts/AuthContext";
import { useGymConfig } from "../../contexts/gym-config-context";
import { usePermissions } from "../../hooks/usePermissions";
import { getDateRange, type DashboardTimeRange } from "../../utils/dashboardRange";
import { formatMoney } from "../../utils/formatMoney";
import { formatNumber } from "../members/goalFormat";
import { StatStrip, type StatItem } from "../ui/StatStrip";
import { SetTargetsModal } from "./SetTargetsModal";

/** How the business is doing in a period, next to the one before and to the targets it set. */
export default function BusinessFiguresStrip({ range, refreshKey }: { range: DashboardTimeRange; refreshKey: number }) {
  const { t, i18n } = useTranslation();
  const { tenantId } = useAuth();
  const { config } = useGymConfig();
  const { timezone, currency } = config;
  // gym_settings, where the targets are kept, is the admin's to change.
  const { canSeeMoney, isAdmin } = usePermissions();
  const [figures, setFigures] = useState<BusinessFigures | null>(null);
  const [failed, setFailed] = useState(false);
  const [showTargets, setShowTargets] = useState(false);

  const load = useCallback(
    async (isCurrent: () => boolean) => {
      if (!tenantId) return;
      setFailed(false);
      try {
        const next = await fetchBusinessFigures(tenantId, getDateRange(range, timezone), timezone, canSeeMoney);
        if (isCurrent()) setFigures(next);
      } catch (error) {
        console.error("Error loading the dashboard's figures:", error);
        if (isCurrent()) setFailed(true);
      }
    },
    [tenantId, range, timezone, canSeeMoney],
  );
  useEffect(() => {
    let current = true;
    setFigures(null);
    void load(() => current);
    return () => {
      current = false;
    };
  }, [load, refreshKey]);

  if (failed)
    return (
      <p role="alert" className="text-sm text-red-700 dark:text-red-400">
        {t("dashboard.failedToLoadData")}
      </p>
    );
  if (!figures)
    return (
      <div className="flex h-24 items-center justify-center" role="status" aria-label={t("common.loading")}>
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-gray-300 border-t-gray-600 dark:border-gray-600 dark:border-t-gray-300" />
      </div>
    );

  const { revenue, active, joined, showUp, retention, trainerRating, targets } = figures;
  const number = (value: number, digits = 0) => formatNumber(value, i18n.language, digits);
  const money = (value: number) => formatMoney(value, currency, i18n.language);
  const signed = (value: number) => `${value > 0 ? "+" : ""}${number(value)}`;
  const stat = (label: string, value: number | null, show: (value: number) => string, detail: string | undefined, target?: number): StatItem => ({
    label,
    value: value === null ? "–" : show(value),
    detail: (
      <>
        {target ? <span className="block">{`${t("dashboard.target")} ${show(target)}`}</span> : null}
        <span className="block">{value === null ? t("dashboard.nothingYet") : detail}</span>
      </>
    ),
    // Without a target there is nothing to fill a bar towards.
    meter: target && value !== null ? Math.min(100, (value / target) * 100) : undefined,
  });

  return (
    <div className="space-y-2">
      <StatStrip
        items={[
          ...(revenue
            ? [
                stat(
                  t("dashboard.totalRevenue"),
                  revenue.now,
                  money,
                  revenue.before ? t("classActivity.change", { value: signed((((revenue.now ?? 0) - revenue.before) / revenue.before) * 100) }) : t("dashboard.noComparison"),
                  // The target is for a month.
                  range === "month" ? targets.revenue : undefined,
                ),
              ]
            : []),
          stat(t("dashboard.activeMembers"), active.now, number, t("dashboard.sinceBefore", { value: signed((active.now ?? 0) - (active.before ?? 0)) }), targets.activeMembers),
          stat(
            t("dashboard.classAttendance"),
            showUp.now,
            (value) => `${number(value)}%`,
            showUp.now !== null && showUp.before !== null ? t("classActivity.changePoints", { value: signed(showUp.now - showUp.before), count: Math.round(showUp.now - showUp.before) }) : t("analytics.kpi.attendanceHint"),
            targets.classAttendance,
          ),
          stat(t("dashboard.newSignups"), joined.now, number, t("dashboard.before", { value: number(joined.before ?? 0) })),
          stat(t("dashboard.memberRetention"), retention, (value) => `${number(value)}%`, t("dashboard.retentionHint")),
          // Left out until a trainer has been rated.
          ...(trainerRating === null
            ? []
            : [stat(t("dashboard.trainerRating"), trainerRating, (value) => `${number(value, 1)}/5`, t("dashboard.basedOnTrainerRatings"), targets.memberSatisfaction)]),
        ]}
      />
      {isAdmin && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setShowTargets(true)}
            className="inline-flex min-h-6 items-center gap-1.5 rounded px-1 text-sm font-medium text-blue-700 hover:underline dark:text-blue-300"
          >
            <FiTarget className="h-4 w-4" aria-hidden="true" />
            {t("dashboard.targets.setTargets")}
          </button>
        </div>
      )}
      <SetTargetsModal isOpen={showTargets} onClose={() => setShowTargets(false)} onSave={() => void load(() => true)} currentTargets={targets} currency={currency} />
    </div>
  );
}
