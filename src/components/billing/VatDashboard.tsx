import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { FiDownload, FiFileText } from "react-icons/fi";
import { deleteVatDraft, fetchVatRecords, fetchVatReturns, markVatReturnFiled, saveVatReturn, type StoredVatReturn } from "../../api/vat";
import { useAuth } from "../../contexts/AuthContext";
import { useGymConfig } from "../../contexts/gym-config-context";
import { lastMonths } from "../../utils/businessAnalytics";
import { CALENDAR_PERIODS, calendarPeriod, type CalendarPeriod } from "../../utils/calendarPeriods";
import { exportExcel } from "../../utils/exportData";
import { formatMoney } from "../../utils/formatMoney";
import { shiftDay } from "../../utils/memberActivity";
import { toZonedDateString } from "../../utils/periodBoundaries";
import { collectedByTax, sameFigures, vatFigures, type VatRecords } from "../../utils/vatFigures";
import { AnalyticsCard, CARD, HEADING } from "../analytics/AnalyticsParts";
import Can from "../auth/Can";
import { formatDay } from "../members/goalFormat";
import { SmartButton, UnifiedModal } from "../ui";
import { StatStrip } from "../ui/StatStrip";

const MONTHS = 6;
const TH = "px-3 py-2 text-start text-xs font-medium text-gray-600 dark:text-gray-400";
const TD = "px-3 py-2 text-start text-sm tabular-nums text-gray-900 dark:text-white whitespace-nowrap";
const BADGE = {
  draft: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300",
  submitted: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300",
  approved: "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300",
  rejected: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300",
} as const;
type ReturnStatus = keyof typeof BADGE;
const statusOf = (row: StoredVatReturn): ReturnStatus => (row.status && row.status in BADGE ? (row.status as ReturnStatus) : "draft");
const dueOf = (row: StoredVatReturn) => row.due_date ?? row.filing_deadline;

interface Loaded {
  records: VatRecords;
  returns: StoredVatReturn[];
  /** The day it was read, in the business's calendar. */
  today: string;
}

/** The tax taken and paid, and the figures kept for each tax return. Nothing here is sent to a tax authority. */
export default function VatDashboard({ refreshKey }: { refreshKey: number }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { tenantId, can } = useAuth();
  const { timezone, currency, tax } = useGymConfig().config;
  // The database leaves shop sales out for a role that may not see the shop.
  const seesShop = can(["pos.use", "pos.manage"]);
  const [period, setPeriod] = useState<CalendarPeriod>("thisQuarter");
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<StoredVatReturn | null>(null);

  const load = useCallback(
    async (isCurrent: () => boolean) => {
      if (!tenantId) return;
      setFailed(false);
      try {
        const today = toZonedDateString(new Date(), timezone);
        // Every period on offer and the months in the table, in one go.
        const from = [`${lastMonths(today, MONTHS)[0]}-01`, ...CALENDAR_PERIODS.map((p) => calendarPeriod(p, today).from)].sort()[0];
        const to = calendarPeriod("thisYear", today).to;
        const [records, returns] = await Promise.all([fetchVatRecords(tenantId, { from, to }, timezone, currency), fetchVatReturns(tenantId)]);
        if (isCurrent()) setData({ records, returns, today });
      } catch (error) {
        console.error("Error loading VAT:", error);
        if (isCurrent()) setFailed(true);
      }
    },
    [tenantId, timezone, currency],
  );
  useEffect(() => {
    let current = true;
    void load(() => current);
    return () => {
      current = false;
    };
  }, [load, refreshKey]);

  const shown = useMemo(() => {
    if (!data) return null;
    const { records, returns, today } = data;
    const days = calendarPeriod(period, today);
    return {
      days,
      figures: vatFigures(records, days, timezone),
      taxes: collectedByTax(records, days, timezone, tax.name, currency),
      months: lastMonths(today, MONTHS).map((month) => {
        const next = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1)).toISOString().slice(0, 10);
        return { month, ...vatFigures(records, { from: `${month}-01`, to: shiftDay(next, -1) }, timezone) };
      }),
      kept: returns.find((r) => r.period_start === days.from && r.period_end === days.to && r.status !== "rejected"),
    };
  }, [data, period, timezone, tax.name, currency]);

  if (failed)
    return (
      <div role="alert" className={`${CARD} flex flex-wrap items-center gap-4 text-sm text-red-700 dark:text-red-400`}>
        <span>{t("billing.vatPage.failed")}</span>
        <SmartButton size="sm" variant="secondary" onClick={() => void load(() => true)}>
          {t("members.retry")}
        </SmartButton>
      </div>
    );
  if (!data || !shown)
    return (
      <div className="flex h-64 items-center justify-center" role="status" aria-label={t("common.loading")}>
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-blue-600" />
      </div>
    );

  const { days, figures, taxes, months, kept } = shown;
  const money = (value: number) => formatMoney(value, currency, lang);
  const span = (from: string, to: string) => t("billing.vatPage.span", { from: formatDay(from, lang), to: formatDay(to, lang) });
  const monthName = (month: string) => new Intl.DateTimeFormat(lang, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
  const draft = kept?.status === "draft" ? kept : undefined;
  const keptFigures = kept && { collected: Number(kept.vat_collected ?? 0), paid: Number(kept.vat_paid ?? 0), net: Number(kept.net_vat_payable ?? 0) };
  const changed = keptFigures ? !sameFigures(keptFigures, figures) : false;

  const act = async (work: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await work();
      toast.success(t(done));
      setDeleting(null);
      await load(() => true);
    } catch (error) {
      console.error("Error saving a VAT return:", error);
      toast.error(t("billing.vatPage.saveFailed"));
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    try {
      await exportExcel(
        data.returns.map((r) => ({
          [t("billing.vatPage.from")]: r.period_start,
          [t("billing.vatPage.to")]: r.period_end,
          [t("billing.vatPage.collected")]: Number(r.vat_collected ?? 0),
          [t("billing.vatPage.paid")]: Number(r.vat_paid ?? 0),
          [t("billing.vatPage.net")]: Number(r.net_vat_payable ?? 0),
          [t("billing.currency")]: currency,
          [t("billing.vatPage.due")]: dueOf(r) ?? "",
          [t("billing.vatPage.filed")]: r.filed_date ?? "",
          [t("billing.status")]: t(`billing.vatPage.statuses.${statusOf(r)}`),
        })),
        `vat-returns-${data.today}`,
        "VAT",
      );
    } catch (error) {
      console.error("Error exporting VAT returns:", error);
      toast.error(t("billing.reportExportFailed"));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 text-start">
        <div className="max-w-2xl">
          <h2 className="text-base font-semibold text-gray-900 dark:text-white">{t("billing.vatPage.title")}</h2>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t("billing.vatPage.subtitle")}</p>
        </div>
        <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
          <span className="mb-1 block">{t("billing.period")}</span>
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value as CalendarPeriod)}
            className="rounded-lg border border-gray-300 py-2 pe-9 ps-3 text-sm text-gray-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
          >
            {CALENDAR_PERIODS.map((p) => (
              <option key={p} value={p}>
                {t(`billing.vatPage.periods.${p}`)}
              </option>
            ))}
          </select>
        </label>
      </div>

      {!seesShop && <p className="text-sm text-gray-700 dark:text-gray-300">{t("billing.vatPage.noShop")}</p>}

      <StatStrip
        items={[
          { label: t("billing.vatPage.collected"), value: money(figures.collected), detail: span(days.from, days.to) },
          { label: t("billing.vatPage.paid"), value: money(figures.paid), detail: t("billing.vatPage.paidHint") },
          { label: t(figures.net < 0 ? "billing.vatPage.refund" : "billing.vatPage.net"), value: money(Math.abs(figures.net)), detail: t("billing.vatPage.netHint") },
        ]}
      />

      {/* Only when the business charges more than one tax. */}
      {taxes.length > 1 && (
        <AnalyticsCard title={t("billing.collectedByTax")}>
          <dl className="divide-y divide-gray-200 dark:divide-gray-700">
            {taxes.map((line) => (
              <div key={line.name} className="flex justify-between py-2 text-sm">
                <dt className="text-gray-700 dark:text-gray-300">{line.name}</dt>
                <dd className="font-medium tabular-nums text-gray-900 dark:text-white">{money(line.amount)}</dd>
              </div>
            ))}
          </dl>
        </AnalyticsCard>
      )}

      <section className={CARD}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-semibold text-gray-900 dark:text-white">{t("billing.vatPage.returns")}</h3>
          <div className="flex flex-wrap gap-2">
            {data.returns.length > 0 && (
              <SmartButton size="sm" variant="secondary" icon={<FiDownload size={16} />} onClick={() => void download()}>
                {t("billing.vatPage.download")}
              </SmartButton>
            )}
            {/* A role that cannot see shop sales would keep figures with those missing. */}
            {seesShop && period !== "thisYear" && (!kept || (draft && changed)) && (
              <Can permission="billing.manage">
                <SmartButton
                  size="sm"
                  variant="primary"
                  icon={<FiFileText size={16} />}
                  disabled={busy}
                  onClick={() => void act(() => saveVatReturn(tenantId ?? "", days, figures, draft?.id), draft ? "billing.vatPage.updated" : "billing.vatPage.kept")}
                >
                  {t(draft ? "billing.vatPage.update" : "billing.vatPage.keep", { period: span(days.from, days.to) })}
                </SmartButton>
              </Can>
            )}
          </div>
        </div>
        <p className="mb-4 text-sm text-gray-600 dark:text-gray-400">
          {t(kept && !draft && changed ? "billing.vatPage.changedSince" : "billing.vatPage.returnsHint")}
        </p>
        {data.returns.length === 0 ? (
          <p className="text-sm text-gray-600 dark:text-gray-400">{t("billing.noVatReturns")}</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-200 dark:border-gray-700">
                  <th className={TH}>{t("billing.period")}</th>
                  <th className={TH}>{t("billing.vatPage.collected")}</th>
                  <th className={TH}>{t("billing.vatPage.paid")}</th>
                  <th className={TH}>{t("billing.vatPage.net")}</th>
                  <th className={TH}>{t("billing.vatPage.due")}</th>
                  <th className={TH}>{t("billing.vatPage.filed")}</th>
                  <th className={TH}>{t("billing.status")}</th>
                  <th className={TH}>
                    <span className="sr-only">{t("billing.actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                {data.returns.map((row) => {
                  const status = statusOf(row);
                  const due = dueOf(row);
                  const name = span(row.period_start, row.period_end);
                  return (
                    <tr key={row.id}>
                      <td className={TD}>{name}</td>
                      <td className={TD}>{money(Number(row.vat_collected ?? 0))}</td>
                      <td className={TD}>{money(Number(row.vat_paid ?? 0))}</td>
                      <td className={TD}>{money(Number(row.net_vat_payable ?? 0))}</td>
                      <td className={TD}>
                        {formatDay(due, lang) || "–"}
                        {status === "draft" && due && due < data.today && <span className="block text-xs text-red-700 dark:text-red-400">{t("billing.vatPage.late")}</span>}
                      </td>
                      <td className={TD}>{formatDay(row.filed_date, lang) || "–"}</td>
                      <td className={TD}>
                        <span className={`rounded-full px-2 py-1 text-xs font-medium ${BADGE[status]}`}>{t(`billing.vatPage.statuses.${status}`)}</span>
                      </td>
                      <td className={TD}>
                        {status === "draft" && (
                          <Can permission="billing.manage">
                            <div className="flex gap-2">
                              <SmartButton
                                size="sm"
                                variant="secondary"
                                disabled={busy}
                                aria-label={t("billing.vatPage.markFiledNamed", { period: name })}
                                onClick={() => void act(() => markVatReturnFiled(tenantId ?? "", row.id, data.today), "billing.vatPage.markedFiled")}
                              >
                                {t("billing.vatPage.markFiled")}
                              </SmartButton>
                              <SmartButton size="sm" variant="ghost" disabled={busy} aria-label={t("billing.vatPage.deleteNamed", { period: name })} onClick={() => setDeleting(row)}>
                                {t("common.delete")}
                              </SmartButton>
                            </div>
                          </Can>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={CARD}>
        <h3 className={HEADING}>{t("billing.vatPage.months")}</h3>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-gray-200 dark:border-gray-700">
                <th className={TH}>{t("billing.vatPage.month")}</th>
                <th className={TH}>{t("billing.vatPage.collected")}</th>
                <th className={TH}>{t("billing.vatPage.paid")}</th>
                <th className={TH}>{t("billing.vatPage.net")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
              {[...months].reverse().map((m) => (
                <tr key={m.month}>
                  <td className={TD}>{monthName(m.month)}</td>
                  <td className={TD}>{money(m.collected)}</td>
                  <td className={TD}>{money(m.paid)}</td>
                  <td className={TD}>{money(m.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <UnifiedModal
        isOpen={deleting !== null}
        onClose={() => setDeleting(null)}
        title={t("billing.vatPage.deleteTitle")}
        subtitle={deleting ? span(deleting.period_start, deleting.period_end) : undefined}
        footer={
          <>
            <SmartButton variant="secondary" onClick={() => setDeleting(null)}>
              {t("common.cancel")}
            </SmartButton>
            <SmartButton variant="danger" loading={busy} onClick={() => deleting && void act(() => deleteVatDraft(tenantId ?? "", deleting.id), "billing.vatPage.deleted")}>
              {t("common.delete")}
            </SmartButton>
          </>
        }
      >
        <p className="text-sm text-gray-700 dark:text-gray-300">{t("billing.vatPage.deleteBody")}</p>
      </UnifiedModal>
    </div>
  );
}
