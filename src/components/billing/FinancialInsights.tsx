import { planNameOf } from "../../utils/memberDetails";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { FiDownload } from "react-icons/fi";
import { fetchPeriodInvoices } from "../../api/periodInvoices";
import { expenseCategoryKey } from "../../config/expenseCategories";
import { useAuth } from "../../contexts/AuthContext";
import { useGymConfig } from "../../contexts/gym-config-context";
import { useBusinessKind } from "../../hooks/useBusinessKind";
import { supabase } from "../../supabaseClient";
import type { StoredExpense } from "../../utils/billingFilters";
import { lastMonths, revenueByMonth } from "../../utils/businessAnalytics";
import { CALENDAR_PERIODS, calendarPeriod, type CalendarPeriod } from "../../utils/calendarPeriods";
import { exportCSV } from "../../utils/exportData";
import { fetchAllRows } from "../../utils/fetchAllRows";
import { financialFigures, type PayingMember } from "../../utils/financialFigures";
import { formatMoney } from "../../utils/formatMoney";
import { MEMBER_ACTIVITY_COLUMNS } from "../../utils/memberActivity";
import { toZonedDateString } from "../../utils/periodBoundaries";
import { AnalyticsCard, CARD } from "../analytics/AnalyticsParts";
import { MoneyShares, RevenueMonths } from "../analytics/BusinessReports";
import { formatNumber } from "../members/goalFormat";
import { SmartButton } from "../ui";
import { StatStrip } from "../ui/StatStrip";

interface Loaded {
  invoices: Awaited<ReturnType<typeof fetchPeriodInvoices>>;
  expenses: StoredExpense[];
  members: PayingMember[];
  branches: Array<{ id: string; name: string }>;
  today: string;
}
const HEADING = "text-base font-semibold text-gray-900 dark:text-white text-start";

/** Where the money came from, what is owed, and what is left after expenses. */
export default function FinancialInsights({ refreshKey }: { refreshKey: number }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { tenantId } = useAuth();
  const { timezone, currency } = useGymConfig().config;
  const { isTrainer } = useBusinessKind();
  const [period, setPeriod] = useState<CalendarPeriod>("thisMonth");
  const [branch, setBranch] = useState("");
  const [plan, setPlan] = useState("");
  const [method, setMethod] = useState("");
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(
    async (isCurrent: () => boolean) => {
      if (!tenantId) return;
      setFailed(false);
      try {
        const today = toZonedDateString(new Date(), timezone);
        const days = calendarPeriod(period, today);
        const firstMonth = `${lastMonths(days.to < today ? days.to : today, 6)[0]}-01`;
        const [invoices, expenses, members, branches] = await Promise.all([
          fetchPeriodInvoices(tenantId, { from: firstMonth < days.from ? firstMonth : days.from, to: days.to }),
          fetchAllRows<StoredExpense>((a, b) =>
            supabase.from("expenses").select("id, amount, category, status, date, created_at").eq("tenant_id", tenantId).gte("date", days.from).lte("date", days.to).order("id").range(a, b),
          ),
          fetchAllRows<PayingMember>((a, b) =>
            supabase.from("members").select(`${MEMBER_ACTIVITY_COLUMNS}, id, membership_type, assigned_branch_id` as const).eq("tenant_id", tenantId).order("id").range(a, b),
          ),
          supabase.from("branches").select("id, name").eq("tenant_id", tenantId).order("name"),
        ]);
        if (branches.error) throw branches.error;
        if (isCurrent()) setData({ invoices, expenses, members, branches: branches.data, today });
      } catch (error) {
        console.error("Error loading financial insights:", error);
        if (isCurrent()) setFailed(true);
      }
    },
    [tenantId, timezone, period],
  );
  useEffect(() => {
    let current = true;
    setData(null);
    void load(() => current);
    return () => {
      current = false;
    };
  }, [load, refreshKey]);

  const shown = useMemo(() => {
    if (!data) return null;
    const days = calendarPeriod(period, data.today);
    const filters = { branch, plan, method };
    const figures = financialFigures({ ...data, days, filters });
    const theirs = new Set(data.members.filter((m) => (!branch || m.assigned_branch_id === branch) && (!plan || planNameOf(m) === plan)).map((m) => m.id));
    const chosen = data.invoices.filter((i) => (!(branch || plan) || theirs.has(i.member_id)) && (!method || i.payment_method === method));
    return { figures, months: revenueByMonth(chosen, lastMonths(days.to < data.today ? days.to : data.today, 6)) };
  }, [data, period, branch, plan, method]);

  const money = (value: number) => formatMoney(value, currency, lang);
  const orDash = (value: number | null, show: (value: number) => string) => (value === null ? "–" : show(value));
  const number = (value: number) => formatNumber(value, lang, 0);
  const percent = (value: number) => `${formatNumber(value, lang, 1)}%`;
  const methodName = (key: string) => (key ? t(`billing.paymentMethods.${key}`) : t("analytics.report.noMethod"));
  const plans = [...new Set((data?.members ?? []).flatMap((m) => planNameOf(m) || []))].sort((a, b) => a.localeCompare(b, lang));
  const branches = data?.branches ?? [];
  const branchName = (id: string) => branches.find((b) => b.id === id)?.name ?? t("billing.finance.noBranch");

  const select = (label: string, value: string, onChange: (value: string) => void, options: Array<{ id: string; name: string }>) => (
    <label className="text-start text-sm font-medium text-gray-700 dark:text-gray-300">
      <span className="mb-1 block">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-lg border border-gray-300 py-2 pe-9 ps-3 text-sm text-gray-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
      >
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.name}
          </option>
        ))}
      </select>
    </label>
  );

  const f = shown?.figures;
  const strips: Array<{ title: string; items: Array<{ label: string; value: string; detail?: string }> }> = f
    ? [
        {
          title: t("billing.revenueOverview"),
          items: [
            { label: t("billing.totalRevenue"), value: money(f.revenue), detail: t("billing.finance.revenueHint") },
            { label: t("billing.finance.perMonth"), value: money(f.perMonth), detail: t("billing.finance.perMonthHint") },
            { label: t("billing.avgRevenuePerMember"), value: orDash(f.perMember, money), detail: t("billing.finance.perMemberHint") },
            { label: t("billing.finance.fromPlans"), value: money(f.fromPlans), detail: t("billing.finance.fromPlansHint") },
            { label: t("billing.finance.fromOther"), value: money(f.revenue - f.fromPlans), detail: t("billing.finance.fromOtherHint") },
            { label: t("billing.finance.fromNew"), value: money(f.fromNew), detail: t("billing.finance.fromNewHint") },
          ],
        },
        {
          title: t("billing.invoices"),
          items: [
            { label: t("billing.finance.issued"), value: number(f.issued), detail: t("billing.finance.cancelled", { count: f.cancelled, value: number(f.cancelled) }) },
            { label: t("billing.finance.paid"), value: number(f.paid), detail: t("billing.finance.paidHint") },
            { label: t("billing.avgInvoiceValue"), value: orDash(f.average, money), detail: t("billing.finance.averageHint") },
            { label: t("billing.finance.overdue"), value: number(f.overdue), detail: t("billing.finance.overdueHint", { value: money(f.overdueAmount) }) },
          ],
        },
        ...(f.expenses === null
          ? []
          : [
              {
                title: t("billing.finance.profitTitle"),
                items: [
                  { label: t("billing.totalExpenses"), value: money(f.expenses), detail: t("billing.finance.expensesHint") },
                  { label: t("billing.netProfit"), value: orDash(f.profit, money), detail: t("billing.finance.profitHint") },
                  { label: t("billing.finance.margin"), value: orDash(f.margin, percent), detail: t("billing.finance.marginHint") },
                ],
              },
            ]),
        {
          title: t("billing.riskIndicators"),
          items: [
            { label: t("billing.finance.ending"), value: money(f.ending), detail: t("billing.finance.endingHint") },
            { label: t("billing.finance.left"), value: money(f.left), detail: t("billing.finance.leftHint") },
            { label: t("billing.latePaymentRate"), value: orDash(f.lateRate, percent), detail: t("billing.finance.lateHint") },
          ],
        },
      ]
    : [];

  const download = () => {
    exportCSV(
      strips.flatMap((strip) => strip.items.map((item) => ({ [t("billing.finance.section")]: strip.title, [t("billing.finance.figure")]: item.label, [t("billing.finance.value")]: item.value }))),
      `financial-summary-${period}`,
    );
    toast.success(t("billing.exportDone"));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-4">
        {select(t("billing.period"), period, (value) => setPeriod(value as CalendarPeriod), CALENDAR_PERIODS.map((id) => ({ id, name: t(`billing.vatPage.periods.${id}`) })))}
        {!isTrainer && branches.length > 1 && select(t("billing.branch"), branch, setBranch, [{ id: "", name: t("billing.allBranches") }, ...branches])}
        {plans.length > 1 && select(t("billing.membership"), plan, setPlan, [{ id: "", name: t("billing.allTypes") }, ...plans.map((name) => ({ id: name, name }))])}
        {select(t("billing.paymentMethod"), method, setMethod, [{ id: "", name: t("billing.allMethods") }, ...["cash", "card", "bank_transfer", "online", "other"].map((id) => ({ id, name: methodName(id) }))])}
        <SmartButton size="sm" variant="secondary" icon={<FiDownload size={16} />} onClick={download} disabled={!f} className="ms-auto">
          {t("billing.exportSummary")}
        </SmartButton>
      </div>

      {failed ? (
        <div role="alert" className={`${CARD} flex flex-wrap items-center gap-4 text-sm text-red-700 dark:text-red-400`}>
          <span>{t("billing.finance.failed")}</span>
          <SmartButton size="sm" variant="secondary" onClick={() => void load(() => true)}>
            {t("members.retry")}
          </SmartButton>
        </div>
      ) : !shown || !f ? (
        <div className="flex h-64 items-center justify-center" role="status" aria-label={t("common.loading")}>
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-blue-600" />
        </div>
      ) : (
        <>
          {strips.map((strip) => (
            <section key={strip.title} className="space-y-3">
              <h2 className={HEADING}>{strip.title}</h2>
              <StatStrip items={strip.items} />
            </section>
          ))}
          {f.expenses === null && <p className="text-start text-sm text-gray-600 dark:text-gray-400">{t("billing.finance.noExpenses")}</p>}
          <RevenueMonths months={shown.months} />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <AnalyticsCard title={t("analytics.report.byPlan")}>
              <MoneyShares rows={f.byPlan} total={f.revenue} label={(key) => key || t("classes.noPlanSet")} />
            </AnalyticsCard>
            <AnalyticsCard title={t("analytics.report.byMethod")}>
              <MoneyShares rows={f.byMethod} total={f.revenue} label={methodName} />
            </AnalyticsCard>
            {!isTrainer && branches.length > 1 && (
              <AnalyticsCard title={t("billing.revenueByBranch")}>
                <MoneyShares rows={f.byBranch} total={f.revenue} label={branchName} />
              </AnalyticsCard>
            )}
            {f.topExpenses.length > 0 && (
              <AnalyticsCard title={t("billing.topExpenseCategories")}>
                <MoneyShares
                  rows={f.topExpenses}
                  total={f.expenses ?? 0}
                  label={(name) => {
                    const key = expenseCategoryKey(name);
                    return key ? t(key) : name;
                  }}
                />
              </AnalyticsCard>
            )}
          </div>
        </>
      )}
    </div>
  );
}
