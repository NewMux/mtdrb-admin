import { planNameOf } from "../../../utils/memberDetails";
import { useTranslation } from "react-i18next";
import { fetchClassActivity } from "../../../api/classActivity";
import { fetchPeriodInvoices } from "../../../api/periodInvoices";
import { useAuth } from "../../../contexts/AuthContext";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { usePermissions } from "../../../hooks/usePermissions";
import { supabase } from "../../../supabaseClient";
import type { StoredExpense } from "../../../utils/billingFilters";
import { classPeriodStats, classStatsBy, type ActivityBooking } from "../../../utils/classStats";
import { fetchAllRows } from "../../../utils/fetchAllRows";
import { financialFigures, type PayingMember } from "../../../utils/financialFigures";
import { paidIn, revenueOf, type DayRange } from "../../../utils/invoiceDays";
import { getCurrencyDecimals, roundMoney } from "../../../utils/invoiceMath";
import { MEMBER_ACTIVITY_COLUMNS, standingOf } from "../../../utils/memberActivity";
import { dayBoundary } from "../../../utils/periodBoundaries";
import ExportModal, { type ExportReport } from "../../ui/ExportModal";

type ReportMember = PayingMember & { first_name: string | null; last_name: string | null; email: string };

/** The reports behind the Analytics page's Export button, by the same rules as its figures. */
export default function ExportReportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const tenantId = useAuth().tenantId ?? "";
  const { timezone, currency } = useGymConfig().config;
  const { canSeeMoney } = usePermissions();
  const money = (value: number) => roundMoney(value, getCurrencyDecimals(currency));

  const members = () =>
    fetchAllRows<ReportMember>((a, b) =>
      supabase
        .from("members")
        .select(`${MEMBER_ACTIVITY_COLUMNS}, id, first_name, last_name, email, membership_type, assigned_branch_id` as const)
        .eq("tenant_id", tenantId)
        .order("first_name")
        .order("id")
        .range(a, b),
    );
  const activity = ({ from, to }: DayRange) => {
    const noon = (day: string) => new Date(`${day}T12:00:00Z`);
    return fetchClassActivity(tenantId, new Date(dayBoundary(noon(from), 0, timezone).startISO), new Date(dayBoundary(noon(to), 0, timezone).endExclusiveISO));
  };

  const reports: ExportReport[] = [
    {
      id: "members",
      name: t("exports.reports.members.name"),
      description: t(canSeeMoney ? "exports.reports.members.description" : "exports.reports.members.noMoney"),
      dated: true,
      load: async (days, today) => {
        const [people, { classes, bookings }, invoices] = await Promise.all([members(), activity(days), canSeeMoney ? fetchPeriodInvoices(tenantId, days) : []]);
        const now = new Date();
        const booked = new Map<string, ActivityBooking[]>();
        for (const b of bookings) booked.set(b.member_id, [...(booked.get(b.member_id) ?? []), b]);
        const paid = new Map<string, typeof invoices>();
        for (const i of paidIn(invoices, days)) paid.set(i.member_id, [...(paid.get(i.member_id) ?? []), i]);
        return people.map((m) => {
          const stats = classPeriodStats(classes, booked.get(m.id) ?? [], now);
          return {
            [t("exports.columns.name")]: `${m.first_name ?? ""} ${m.last_name ?? ""}`.trim() || m.email,
            [t("exports.columns.email")]: m.email,
            [t("exports.columns.status")]: t(`members.${standingOf(m, today)}`),
            [t("exports.columns.plan")]: planNameOf(m),
            [t("exports.columns.joined")]: m.join_date,
            [t("exports.columns.ends")]: m.expiry_date,
            [t("exports.columns.booked")]: stats.places,
            [t("exports.columns.came")]: stats.attendance,
            [t("exports.columns.showUp")]: stats.places > 0 ? Math.round(stats.showUpRate) : "",
            ...(canSeeMoney ? { [t("exports.columns.paid")]: money(revenueOf(paid.get(m.id) ?? [])), [t("billing.currency")]: currency } : {}),
          };
        });
      },
    },
    {
      id: "classes",
      name: t("exports.reports.classes.name"),
      description: t("exports.reports.classes.description"),
      dated: true,
      load: async (days) => {
        const { classes, bookings } = await activity(days);
        const now = new Date();
        return classStatsBy(classes, bookings, now, (c) => c.name ?? "").map(({ key }) => {
          const stats = classPeriodStats(classes.filter((c) => (c.name ?? "") === key), bookings, now);
          return {
            [t("exports.columns.class")]: key || t("classes.unnamedClass"),
            [t("exports.columns.classesHeld")]: stats.held,
            [t("exports.columns.classesCancelled")]: stats.cancelled,
            [t("exports.columns.booked")]: stats.places,
            [t("exports.columns.came")]: stats.attendance,
            [t("exports.columns.missed")]: stats.noShows,
            [t("exports.columns.showUp")]: stats.places > 0 ? Math.round(stats.showUpRate) : "",
            [t("exports.columns.placesTaken")]: stats.held > 0 ? Math.round(stats.fillRate) : "",
          };
        });
      },
    },
    ...(canSeeMoney
      ? [
          {
            id: "money",
            name: t("exports.reports.money.name"),
            description: t("exports.reports.money.description"),
            dated: true,
            load: async (days: DayRange, today: string) => {
              const [people, invoices, expenses] = await Promise.all([
                members(),
                fetchPeriodInvoices(tenantId, days),
                fetchAllRows<StoredExpense>((a, b) =>
                  supabase.from("expenses").select("id, amount, category, status, date, created_at").eq("tenant_id", tenantId).gte("date", days.from).lte("date", days.to).order("id").range(a, b),
                ),
              ]);
              const f = financialFigures({ invoices, expenses, members: people, days, today });
              return [
                {
                  [t("exports.columns.from")]: days.from,
                  [t("exports.columns.to")]: days.to,
                  [t("exports.columns.revenue")]: money(f.revenue),
                  [t("exports.columns.vatIn")]: money(paidIn(invoices, days).reduce((sum, i) => sum + Number(i.vat_total ?? 0), 0)),
                  [t("exports.columns.expenses")]: money(f.expenses ?? 0),
                  [t("exports.columns.profit")]: money(f.profit ?? 0),
                  [t("exports.columns.margin")]: f.margin === null ? "" : Math.round(f.margin),
                  [t("exports.columns.invoicesSent")]: f.issued,
                  [t("exports.columns.invoicesPaid")]: f.paid,
                  [t("exports.columns.invoicesOverdue")]: f.overdue,
                  [t("exports.columns.owed")]: money(f.overdueAmount),
                  [t("billing.currency")]: currency,
                },
              ];
            },
          },
        ]
      : []),
  ];

  return <ExportModal isOpen={open} onClose={onClose} title={t("analytics.exportReport.title")} subtitle={t("analytics.exportReport.subtitle")} reports={reports} />;
}
