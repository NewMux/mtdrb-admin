import { useTranslation } from "react-i18next";
import { fetchCancellationSummary } from "../../api/memberLifecycle";
import { useRemoteData } from "../../hooks/useRemoteData";

/** Why people cancelled in the last three months, and who is still to go or frozen now. */
export default function CancellationReasons({ refreshKey }: { refreshKey: number }) {
  const { t } = useTranslation();
  const { data, error, refresh } = useRemoteData(() => fetchCancellationSummary(90), [refreshKey]);
  const most = data?.reasons[0]?.count ?? 0;

  return (
    <section className="rounded-xl bg-gray-50 p-6 text-start dark:bg-gray-800" aria-labelledby="cancellation-reasons" data-testid="cancellation-reasons">
      <h2 id="cancellation-reasons" className="text-base font-semibold text-gray-900 dark:text-white">{t("members.lifecycle.summary.title")}</h2>
      {!data ? (
        error ? (
          <div className="mt-3" role="alert">
            <p className="text-sm text-red-700 dark:text-red-300">{t("members.lifecycle.historyFailed")}</p>
            <button type="button" className="mt-2 text-sm text-sky-700 hover:underline dark:text-sky-400" onClick={refresh}>{t("common.retry")}</button>
          </div>
        ) : (
          <p className="mt-3 text-sm text-gray-600 dark:text-gray-400" role="status">{t("common.loading")}</p>
        )
      ) : (
        <>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
            {[
              t("members.lifecycle.summary.total", { count: data.total }),
              t("members.lifecycle.summary.leaving", { count: data.leaving }),
              t("members.lifecycle.summary.frozen", { count: data.frozen }),
            ].join(" · ")}
          </p>
          {data.reasons.length > 0 && (
            <ul className="mt-4 space-y-3">
              {data.reasons.map((r) => (
                <li key={r.reason}>
                  <div className="flex justify-between gap-3 text-sm text-gray-800 dark:text-gray-200">
                    <span>{t(`members.cancelForm.reasons.${r.reason}`)}</span>
                    <span className="tabular-nums">{r.count}</span>
                  </div>
                  <div className="mt-1 h-2 rounded-full bg-gray-200 dark:bg-gray-700" aria-hidden="true">
                    <div className="h-2 rounded-full bg-sky-600 dark:bg-sky-400" style={{ width: `${Math.round((r.count / most) * 100)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
