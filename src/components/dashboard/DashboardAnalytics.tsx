import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { fetchPeriodInvoices } from "../../api/periodInvoices";
import { useAuth } from "../../contexts/AuthContext";
import { useGymConfig } from "../../contexts/gym-config-context";
import { usePermissions } from "../../hooks/usePermissions";
import { monthsShown, revenueByMonth } from "../../utils/businessAnalytics";
import type { DashboardTimeRange } from "../../utils/dashboardRange";
import { toZonedDateString } from "../../utils/periodBoundaries";
import { RevenueMonths } from "../analytics/BusinessReports";
import { SegmentedControl } from "../ui/SegmentedControl";
import BusinessFiguresStrip from "./BusinessFiguresStrip";

const RANGES: DashboardTimeRange[] = ["week", "month", "quarter", "year"];
const LABELS = { week: "thisWeek", month: "thisMonth", quarter: "thisQuarter", year: "thisYear" } as const;

/** The same figures for another period, and the money month by month. */
export const DashboardAnalytics = ({ refreshKey }: { refreshKey: number }) => {
  const { t } = useTranslation();
  const { tenantId } = useAuth();
  const { timezone } = useGymConfig().config;
  const { canSeeMoney } = usePermissions();
  const [range, setRange] = useState<DashboardTimeRange>("month");
  const [months, setMonths] = useState<ReturnType<typeof revenueByMonth> | null>(null);

  useEffect(() => {
    if (!tenantId || !canSeeMoney) return;
    let current = true;
    const now = new Date();
    const shown = monthsShown(now, timezone);
    fetchPeriodInvoices(tenantId, { from: `${shown[0]}-01`, to: toZonedDateString(now, timezone) })
      .then((invoices) => current && setMonths(revenueByMonth(invoices, shown)))
      .catch((error) => console.error("Error loading revenue by month:", error)); // the figures above say the same went wrong
    return () => {
      current = false;
    };
  }, [tenantId, canSeeMoney, timezone, refreshKey]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl label={t("classActivity.period")} segments={RANGES.map((id) => ({ id, label: t(`dashboard.${LABELS[id]}`) }))} value={range} onChange={setRange} />
        <Link to="/dashboard/analytics" className="text-sm font-medium text-blue-700 hover:underline dark:text-blue-300">
          {t("dashboard.moreAnalytics")}
        </Link>
      </div>
      <BusinessFiguresStrip range={range} refreshKey={refreshKey} />
      {canSeeMoney && months && <RevenueMonths months={months} />}
    </div>
  );
};
