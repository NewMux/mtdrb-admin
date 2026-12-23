import { useTranslation } from "react-i18next";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useGymConfig } from "../../contexts/gym-config-context";
import type { BusinessAnalytics, Person, Share } from "../../utils/businessAnalytics";
import { formatMoney } from "../../utils/formatMoney";
import { formatDay, formatNumber } from "../members/goalFormat";
import { StatStrip } from "../ui/StatStrip";
import { AnalyticsCard, CARD, CountBars, HEADING } from "./AnalyticsParts";

// The Members and Revenue views of Analytics. The figures are worked out in
// utils/businessAnalytics.ts; these only word and draw them.

function useMoney() {
  const { i18n } = useTranslation();
  const { config } = useGymConfig();
  return (amount: number) => formatMoney(amount, config.currency, i18n.language);
}

/** Money paid in each of the last months. */
export function RevenueMonths({ months }: { months: BusinessAnalytics["months"] }) {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  const name = (month: string, style: "short" | "long") => new Intl.DateTimeFormat(i18n.language, { month: style, year: style === "long" ? "numeric" : undefined, timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
  const compact = new Intl.NumberFormat(i18n.language, { notation: "compact" });

  return (
    <figure className={CARD}>
      <h2 className={HEADING}>{t("analytics.report.months")}</h2>
      {/* Charts read left to right in Arabic too. */}
      <div dir="ltr" className="h-64 text-gray-600 dark:text-gray-300" aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={months} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.15} />
            <XAxis dataKey="month" axisLine={false} tickLine={false} tick={{ fill: "currentColor", fontSize: 12 }} tickFormatter={(m: string) => name(m, "short")} />
            <YAxis axisLine={false} tickLine={false} width={44} tick={{ fill: "currentColor", fontSize: 12 }} tickFormatter={(v: number) => compact.format(v)} />
            <Tooltip
              labelFormatter={(m) => name(String(m), "long")}
              formatter={(value) => [money(Number(value)), t("analytics.revenue")]}
              contentStyle={{ borderRadius: 8, fontSize: 12, color: "#111827" }}
              itemStyle={{ color: "#111827" }}
              cursor={{ fill: "currentColor", fillOpacity: 0.08 }}
            />
            <Bar dataKey="revenue" fill="#257de0" radius={[3, 3, 0, 0]} maxBarSize={56} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption>
        {/* The same figures in words, for anyone who cannot use the chart. */}
        <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
          {months.map((m) => (
            <div key={m.month} className="flex justify-between gap-2">
              <dt className="text-gray-600 dark:text-gray-400">{name(m.month, "short")}</dt>
              <dd className="font-medium tabular-nums text-gray-900 dark:text-white">{money(m.revenue)}</dd>
            </div>
          ))}
        </dl>
      </figcaption>
    </figure>
  );
}

/** A few people, each with one figure. */
const People = <T extends Person>({ people, empty, value, note }: { people: T[]; empty: string; value: (p: T) => string; note?: (p: T) => string }) =>
  people.length === 0 ? (
    <p className="text-sm text-gray-600 dark:text-gray-400">{empty}</p>
  ) : (
    <ul className="divide-y divide-gray-200 dark:divide-gray-700">
      {people.map((p) => (
        <li key={p.id} className="flex items-center justify-between gap-4 py-2 text-sm">
          <span className="min-w-0">
            <span className="block truncate font-medium text-gray-900 dark:text-white">{p.name}</span>
            <span className="block truncate text-gray-600 dark:text-gray-400">{note ? note(p) : p.email}</span>
          </span>
          <span className="flex-shrink-0 font-medium tabular-nums text-gray-900 dark:text-white">{value(p)}</span>
        </li>
      ))}
    </ul>
  );

export function MemberReport({ report, money: showMoney }: { report: BusinessAnalytics; money: boolean }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const money = useMoney();
  const number = (value: number) => formatNumber(value, lang, 0);

  return (
    <div className="space-y-6">
      <StatStrip
        items={[
          { label: t("analytics.kpi.members"), value: number(report.active), detail: t("analytics.report.ofAll", { count: report.members }) },
          { label: t("analytics.report.joined"), value: number(report.joined), detail: t("analytics.report.inPeriod") },
          { label: t("analytics.report.staying"), value: number(report.staying), detail: t("analytics.report.stayingHint") },
        ]}
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <AnalyticsCard title={t("analytics.report.statuses")}>
          <CountBars empty={t("analytics.report.noMembers")} rows={report.statuses.map((s) => ({ label: t(`members.${s.key}`), count: s.count }))} />
        </AnalyticsCard>
        <AnalyticsCard title={t("analytics.report.noShows")}>
          <People people={report.noShows} empty={t("analytics.report.noNoShows")} value={(p) => number(p.count)} note={(p) => t("analytics.report.lastMissed", { day: formatDay(p.last, lang) })} />
        </AnalyticsCard>
        {showMoney && (
          <AnalyticsCard title={t("analytics.report.topSpenders")}>
            <People people={report.topSpenders} empty={t("analytics.report.noMoney")} value={(p) => money(p.amount)} />
          </AnalyticsCard>
        )}
        <AnalyticsCard title={t("analytics.report.longest")}>
          <People people={report.longest} empty={t("analytics.report.noMembers")} value={(p) => formatDay(p.since, lang)} />
        </AnalyticsCard>
      </div>
    </div>
  );
}

/** One labelled bar per part of the money, with its amount and share. */
export const MoneyShares = ({ rows, total, label }: { rows: Share[]; total: number; label: (key: string) => string }) => {
  const { t, i18n } = useTranslation();
  const money = useMoney();
  if (rows.length === 0) return <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.report.noMoney")}</p>;
  return (
    <ul className="space-y-3">
      {rows.map((row) => {
        const share = total > 0 ? (row.amount / total) * 100 : 0;
        return (
          <li key={row.key}>
            <div className="mb-1 flex justify-between gap-3 text-sm">
              <span className="min-w-0 text-gray-700 dark:text-gray-300">
                {label(row.key)}
                <span className="text-gray-500 dark:text-gray-400"> · {formatNumber(share, i18n.language, 0)}%</span>
              </span>
              <span className="font-medium tabular-nums text-gray-900 dark:text-white">{money(row.amount)}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/10" aria-hidden="true">
              <div className="h-2 rounded-full bg-blue-600 dark:bg-blue-500" style={{ width: `${share}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
};

export function RevenueReport({ report }: { report: BusinessAnalytics }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const money = useMoney();

  return (
    <div className="space-y-6">
      <StatStrip
        items={[
          { label: t("analytics.kpi.revenue"), value: money(report.revenue), detail: t("analytics.report.revenueHint") },
          { label: t("analytics.report.vat"), value: money(report.vat), detail: t("analytics.report.vatHint") },
          { label: t("analytics.report.perMember"), value: report.active > 0 ? money(report.revenue / report.active) : "–", detail: t("analytics.report.inPeriod") },
        ]}
      />
      <RevenueMonths months={report.months} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <AnalyticsCard title={t("analytics.report.byPlan")}>
          <MoneyShares rows={report.byPlan} total={report.revenue} label={(key) => key || t("classes.noPlanSet")} />
        </AnalyticsCard>
        <AnalyticsCard title={t("analytics.report.byMethod")}>
          <MoneyShares rows={report.byMethod} total={report.revenue} label={(key) => (key ? t(`billing.paymentMethods.${key}`) : t("analytics.report.noMethod"))} />
        </AnalyticsCard>
        <AnalyticsCard title={t("analytics.report.byType")}>
          <MoneyShares rows={report.byType} total={report.revenue} label={(key) => t(`billing.invoiceTypes.${key}`)} />
        </AnalyticsCard>
        <AnalyticsCard title={t("analytics.report.products")}>
          {report.products.length === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.report.noMoney")}</p>
          ) : (
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {report.products.map((p) => (
                <li key={p.name} className="flex items-center justify-between gap-4 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-gray-900 dark:text-white">{p.name}</span>
                    <span className="block text-gray-600 dark:text-gray-400">{t("analytics.report.sold", { count: p.units, value: formatNumber(p.units, lang, 0) })}</span>
                  </span>
                  <span className="flex-shrink-0 font-medium tabular-nums text-gray-900 dark:text-white">{money(p.amount)}</span>
                </li>
              ))}
            </ul>
          )}
        </AnalyticsCard>
      </div>
    </div>
  );
}
