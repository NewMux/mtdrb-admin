import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { FiBarChart2, FiCalendar, FiDollarSign, FiDownload, FiUsers } from "react-icons/fi";
import { useNavigate, useSearchParams } from "react-router-dom";
import { fetchClassActivity } from "../api/classActivity";
import { fetchPeriodInvoices } from "../api/periodInvoices";
import ExportReportModal from "../components/analytics/modals/ExportReportModal";
import { CARD } from "../components/analytics/AnalyticsParts";
import { MemberReport, RevenueMonths, RevenueReport } from "../components/analytics/BusinessReports";
import { formatNumber } from "../components/members/goalFormat";
import { PageHeader } from "../components/ui/PageHeader";
import { StatStrip } from "../components/ui/StatStrip";
import { useAuth } from "../contexts/AuthContext";
import { useGymConfig } from "../contexts/gym-config-context";
import { useBusinessKind } from "../hooks/useBusinessKind";
import { usePermissions } from "../hooks/usePermissions";
import { supabase } from "../supabaseClient";
import { resolveAnalyticsRange } from "../utils/analyticsRange";
import { businessAnalytics, monthsShown, type AnalyticsMember } from "../utils/businessAnalytics";
import { fetchAllRows } from "../utils/fetchAllRows";
import { formatMoney } from "../utils/formatMoney";
import { daysOf } from "../utils/invoiceDays";
import { toZonedDateString } from "../utils/periodBoundaries";

const ClassActivityReport = lazy(() => import("../components/analytics/ClassActivityReport"));

const VIEWS = ["overview", "members", "revenue", "classes"] as const;
type View = (typeof VIEWS)[number];
const ICONS = { overview: FiBarChart2, members: FiUsers, revenue: FiDollarSign, classes: FiCalendar };
const RANGES = { "last-7-days": "last7Days", "last-30-days": "last30Days", "last-90-days": "last90Days", "this-year": "thisYear" } as const;
const FIELD = "rounded-lg border border-gray-300 bg-white py-2 ps-3 text-sm text-gray-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100";
const SELECT = `${FIELD} pe-9`;

type Loaded = Omit<Parameters<typeof businessAnalytics>[0], "branch" | "timeZone">;

const Spinner = ({ label }: { label: string }) => (
  <div className="flex h-64 items-center justify-center" role="status" aria-label={label}>
    <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-blue-600" />
  </div>
);

/** Money, members and classes over a period. The sums are in utils/businessAnalytics.ts. */
export default function Analytics() {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { tenantId } = useAuth();
  const { config } = useGymConfig();
  const timeZone = config.timezone;
  const { isTrainer } = useBusinessKind();
  const { canSeeMoney } = usePermissions();

  const [rangeKey, setRangeKey] = useState("last-30-days");
  const [custom, setCustom] = useState(() => {
    const now = new Date();
    return { from: toZonedDateString(new Date(now.getTime() - 29 * 86_400_000), timeZone), to: toZonedDateString(now, timeZone) };
  });
  const [branch, setBranch] = useState("");
  const [branches, setBranches] = useState<Array<{ id: string; name: string }>>([]);
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [showExport, setShowExport] = useState(false);

  const views = VIEWS.filter((v) => v !== "revenue" || canSeeMoney);
  const asked = params.get("tab");
  const view: View = views.find((v) => v === asked) ?? "overview";
  // Insights used to be a tab here; they are worked out on their own page.
  useEffect(() => {
    if (asked === "insights") navigate("/dashboard/insights", { replace: true });
  }, [asked, navigate]);

  useEffect(() => {
    if (!tenantId || isTrainer) return;
    let current = true;
    void supabase
      .from("branches")
      .select("id, name")
      .eq("tenant_id", tenantId)
      .eq("is_active", true)
      .order("name")
      .then(({ data: rows }) => {
        if (current) setBranches(rows ?? []);
      });
    return () => {
      current = false;
    };
  }, [tenantId, isTrainer]);

  const load = useCallback(
    async (isCurrent: () => boolean) => {
      if (!tenantId) return;
      setFailed(false);
      setData(null);
      try {
        const now = new Date();
        const range = resolveAnalyticsRange(rangeKey, custom.from, custom.to, timeZone, now);
        const { from, to } = daysOf(range.previousStart, range.end, timeZone);
        const firstMonth = `${monthsShown(range.end, timeZone)[0]}-01`;
        const [members, invoices, activity] = await Promise.all([
          fetchAllRows<AnalyticsMember>((a, b) =>
            supabase
              .from("members")
              .select(
                "id, plan_id, first_name, last_name, email, status, membership_status, membership_type, join_date, expiry_date, freeze_from, freeze_until, assigned_branch_id",
              )
              .eq("tenant_id", tenantId)
              .order("id", { ascending: true })
              .range(a, b),
          ),
          // The months chart reaches further back than a short period does.
          canSeeMoney ? fetchPeriodInvoices(tenantId, { from: from < firstMonth ? from : firstMonth, to }) : [],
          fetchClassActivity(tenantId, range.previousStart, range.end),
        ]);
        if (isCurrent()) setData({ members, invoices, ...activity, range, now });
      } catch (error) {
        console.error("Error loading analytics:", error);
        if (isCurrent()) setFailed(true);
      }
    },
    [tenantId, rangeKey, custom.from, custom.to, timeZone, canSeeMoney],
  );
  useEffect(() => {
    let current = true;
    void load(() => current);
    return () => {
      current = false;
    };
  }, [load]);

  const report = useMemo(() => (data ? businessAnalytics({ ...data, timeZone, branch: branch || undefined }) : null), [data, timeZone, branch]);

  const percent = (value: number | null) => (value === null ? "–" : `${formatNumber(value, lang, 0)}%`);
  const signed = (value: number) => `${value > 0 ? "+" : ""}${formatNumber(value, lang, 0)}`;
  const points = (now: number | null, before: number | null) => (now === null || before === null ? undefined : t("classActivity.changePoints", { value: signed(now - before), count: Math.round(now - before) }));

  const body = () => {
    // Classes have their own period, trainer and type.
    if (view === "classes")
      return (
        <Suspense fallback={<Spinner label={t("common.loading")} />}>
          <ClassActivityReport view="classes" />
        </Suspense>
      );
    if (failed)
      return (
        <div role="alert" className={`${CARD} flex flex-wrap items-center gap-4 text-sm text-red-700 dark:text-red-400`}>
          <span>{t("classActivity.failed")}</span>
          <button type="button" onClick={() => void load(() => true)} className="btn btn-secondary">
            {t("analytics.refreshData")}
          </button>
        </div>
      );
    if (!report) return <Spinner label={t("common.loading")} />;
    if (view === "members") return <MemberReport report={report} money={canSeeMoney} />;
    if (view === "revenue") return <RevenueReport report={report} />;
    return (
      <div className="space-y-6">
        <StatStrip
          items={[
            ...(canSeeMoney
              ? [
                  {
                    label: t("analytics.kpi.revenue"),
                    value: formatMoney(report.revenue, config.currency, lang),
                    detail: report.revenueBefore > 0 ? t("classActivity.change", { value: signed(((report.revenue - report.revenueBefore) / report.revenueBefore) * 100) }) : undefined,
                  },
                ]
              : []),
            { label: t("analytics.kpi.members"), value: formatNumber(report.active, lang, 0), detail: t("analytics.kpi.newThisPeriod", { count: report.joined }) },
            { label: t("analytics.kpi.attendance"), value: percent(report.showUp), detail: points(report.showUp, report.showUpBefore) ?? t("analytics.kpi.attendanceHint") },
            ...(canSeeMoney
              ? [{ label: t("analytics.kpi.collection"), value: percent(report.collected), detail: points(report.collected, report.collectedBefore) ?? t("analytics.kpi.collectionHint") }]
              : []),
          ]}
        />
        {canSeeMoney && <RevenueMonths months={report.months} />}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("analytics.title")}
        subtitle={t("analytics.pageSubtitle")}
        actions={
          <button type="button" onClick={() => setShowExport(true)} className="btn btn-secondary">
            <FiDownload className="h-4 w-4" aria-hidden="true" />
            <span>{t("analytics.export")}</span>
          </button>
        }
      />

      <div role="tablist" aria-label={t("analytics.title")} className="mac-segmented max-w-full overflow-x-auto">
        {views.map((id) => {
          const Icon = ICONS[id];
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={view === id}
              onClick={() => setParams(id === "overview" ? {} : { tab: id }, { replace: true })}
              className={`mac-segment whitespace-nowrap ${view === id ? "mac-segment-active" : "hover:text-gray-900 dark:hover:text-white"}`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t(`analytics.${id}`)}</span>
            </button>
          );
        })}
      </div>

      {view !== "classes" && (
        <div className="flex flex-wrap items-center gap-3">
          <select aria-label={t("classActivity.period")} value={rangeKey} onChange={(e) => setRangeKey(e.target.value)} className={SELECT}>
            {Object.entries(RANGES).map(([key, label]) => (
              <option key={key} value={key}>
                {t(`members.${label}`)}
              </option>
            ))}
            <option value="custom">{t("analytics.customRange")}</option>
          </select>
          {rangeKey === "custom" && (
            <>
              <input
                type="date"
                aria-label={t("analytics.startDate")}
                value={custom.from}
                max={custom.to}
                onChange={(e) => e.target.value && setCustom((was) => ({ from: e.target.value, to: was.to < e.target.value ? e.target.value : was.to }))}
                className={`${FIELD} pe-3`}
              />
              <input
                type="date"
                aria-label={t("analytics.endDate")}
                value={custom.to}
                min={custom.from}
                onChange={(e) => e.target.value && setCustom((was) => ({ from: was.from > e.target.value ? e.target.value : was.from, to: e.target.value }))}
                className={`${FIELD} pe-3`}
              />
            </>
          )}
          {/* A trainer's business has no branches. */}
          {!isTrainer && branches.length > 1 && (
            <select aria-label={t("analytics.branch")} value={branch} onChange={(e) => setBranch(e.target.value)} className={SELECT}>
              <option value="">{t("analytics.allBranches")}</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {body()}

      {showExport && <ExportReportModal open onClose={() => setShowExport(false)} />}
    </div>
  );
}
