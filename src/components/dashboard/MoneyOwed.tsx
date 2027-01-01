import React from "react";
import { useTranslation } from "react-i18next";
import { FiArrowRight } from "react-icons/fi";
import { Link } from "react-router-dom";
import { fetchMoneyOwed, type MoneyOwed as Owed } from "../../api/moneyOwed";
import { useAuth } from "../../contexts/AuthContext";
import { useGymConfig } from "../../contexts/gym-config-context";
import { usePermissions } from "../../hooks/usePermissions";
import { formatMoney } from "../../utils/formatMoney";

/** What members still have to pay, for staff who may see the business's invoices. */
export default function MoneyOwed({ refreshKey }: { refreshKey?: number }) {
  const { t, i18n } = useTranslation();
  const { tenantId } = useAuth();
  const { canSeeMoney: allowed } = usePermissions();
  const { timezone, currency } = useGymConfig().config;
  const [owed, setOwed] = React.useState<Owed | null>(null);
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    if (!allowed || !tenantId) return;
    let live = true;
    fetchMoneyOwed(tenantId, timezone)
      .then((found) => {
        if (!live) return;
        setOwed(found);
        setFailed(false);
      })
      .catch((error) => {
        console.error("Error fetching what is owed:", error);
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [allowed, tenantId, timezone, refreshKey]);

  if (!allowed) return null;
  const money = (value: number) => formatMoney(value, currency, i18n.language);

  return (
    <section aria-labelledby="money-owed" data-testid="money-owed">
      <Link to="/dashboard/billing" className="flex items-center gap-4 rounded-xl bg-gray-50 px-4 py-3 text-start hover:bg-gray-100 dark:bg-gray-800 dark:hover:bg-gray-700">
        <span className="min-w-0 flex-1">
          <h2 id="money-owed" className="text-sm text-gray-600 dark:text-gray-300">{t("dashboard.owed.title")}</h2>
          <span className="block text-2xl font-semibold tabular-nums text-gray-900 dark:text-white">{owed && !failed ? money(owed.total) : "–"}</span>
          <span className={`block text-xs ${failed || owed?.overdue ? "text-red-700 dark:text-red-300" : "text-gray-600 dark:text-gray-300"}`}>
            {failed
              ? t("dashboard.failedToLoadData")
              : !owed
                ? t("common.loading")
                : owed.overdue > 0
                  ? t("dashboard.owed.overdue", { value: money(owed.overdue) })
                  : t("dashboard.owed.noneOverdue")}
          </span>
        </span>
        <FiArrowRight className="h-4 w-4 shrink-0 text-gray-500 rtl:rotate-180 dark:text-gray-400" aria-hidden="true" />
      </Link>
    </section>
  );
}
