import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { fetchLeadSummary, LEADS_CHANGED_EVENT } from "../../api/leads";
import { useRemoteData } from "../../hooks/useRemoteData";

const RANGES = [30, 90, 365] as const;
const muted = "text-sm text-gray-600 dark:text-gray-400";
const TH = "px-2 py-2 text-xs font-semibold text-gray-600 dark:text-gray-300";
const TD = "px-2 py-2 text-end tabular-nums text-gray-900 dark:text-white";

/** Where people hear of the business and how many of them join: what to spend more or less on. */
export default function LeadSources() {
  const { t, i18n } = useTranslation();
  const [days, setDays] = useState<number>(90);
  const { data, error, refresh } = useRemoteData(() => fetchLeadSummary(days), [days]);
  useEffect(() => {
    window.addEventListener(LEADS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(LEADS_CHANGED_EVENT, refresh);
  }, [refresh]);
  const percent = (part: number, whole: number) => new Intl.NumberFormat(i18n.language, { style: "percent" }).format(whole ? part / whole : 0);

  return (
    <section aria-labelledby="lead-sources" className="card rounded-3xl p-5 text-start dark:border-gray-700 dark:bg-gray-800">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="lead-sources" className="text-base font-semibold text-gray-900 dark:text-white">{t("leads.summary.title")}</h2>
        <div role="group" aria-label={t("leads.summary.range")} className="mac-segmented">
          {RANGES.map((d) => (
            <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)} className={`mac-segment ${days === d ? "mac-segment-active" : ""}`}>
              {t("leads.summary.days", { count: d })}
            </button>
          ))}
        </div>
      </div>
      {error && !data ? (
        <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{t("leads.loadFailed")}</p>
      ) : !data ? null : data.asked === 0 ? (
        <p className={`mt-3 ${muted}`}>{t("leads.summary.empty")}</p>
      ) : (
        <>
          <p className={`mt-1 ${muted}`}>
            {t("leads.summary.line", { asked: data.asked, joined: data.joined, share: percent(data.joined, data.asked) })}
            {data.daysToJoin !== null && ` ${t("leads.summary.daysToJoin", { count: data.daysToJoin })}`}
          </p>
          <div className="relative mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 dark:border-gray-700">
                  <th scope="col" className={`${TH} text-start`}>{t("leads.fields.source")}</th>
                  <th scope="col" className={`${TH} text-end`}>{t("leads.summary.asked")}</th>
                  <th scope="col" className={`${TH} text-end`}>{t("leads.summary.joined")}</th>
                  <th scope="col" className={`${TH} text-end`}>{t("leads.summary.share")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
                {data.sources.map((s) => (
                  <tr key={s.source}>
                    <th scope="row" className="px-2 py-2 text-start font-normal text-gray-900 dark:text-white">{t(`leads.sources.${s.source}`)}</th>
                    <td className={TD}>{s.asked}</td>
                    <td className={TD}>{s.joined}</td>
                    <td className={TD}>{percent(s.joined, s.asked)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.reasons.length > 0 && (
            <p className={`mt-3 ${muted}`}>
              {t("leads.summary.reasons")}{" "}
              {data.reasons.map((r) => `${t(`leads.reasons.${r.reason}`)} (${r.people})`).join(i18n.language.startsWith("ar") ? "، " : ", ")}
            </p>
          )}
        </>
      )}
    </section>
  );
}
