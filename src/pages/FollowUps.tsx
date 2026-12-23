import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { FiCheck, FiMessageCircle, FiRotateCcw } from "react-icons/fi";
import { answerFollowUp, automationErrorKey, fetchFollowUps, undoFollowUp, type FollowUp, type FollowUpList } from "../api/automations";
import { PageHeader } from "../components/ui/PageHeader";
import { usePageThemeContext } from "../contexts/PageThemeContext";
import { useGymConfig } from "../contexts/gym-config-context";
import { usePermissions } from "../hooks/usePermissions";
import { useRemoteData } from "../hooks/useRemoteData";
import { whatsAppLink } from "../utils/whatsappLink";

type View = "open" | "history";
const secondary =
  "inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600";
const muted = "text-sm text-gray-600 dark:text-gray-400";

/**
 * The messages an automation could not send by itself, written and waiting for someone to
 * send them from WhatsApp; and what went out lately. The list is worked out when it opens,
 * so whoever paid or renewed a minute ago is not on it.
 */
export default function FollowUps() {
  usePageThemeContext();
  const { t, i18n } = useTranslation();
  const { isAdmin } = usePermissions();
  const { config } = useGymConfig();
  const [view, setView] = useState<View>("open");
  // Asked per tab, and never shown for the other one.
  const { data, error, loading, refresh } = useRemoteData(async () => ({ view, list: await fetchFollowUps(view) }), [view]);
  const list = data?.view === view ? data.list : null;
  const [busy, setBusy] = useState<string | null>(null);
  const [last, setLast] = useState<{ item: FollowUp; sent: boolean } | null>(null);

  const act = async (item: FollowUp, action: () => Promise<void>, then: () => void) => {
    setBusy(item.id);
    try {
      await action();
      then();
    } catch (err) {
      toast.error(t(`automations.errors.${automationErrorKey(err)}`));
    } finally {
      setBusy(null);
      refresh();
    }
  };
  const answer = (item: FollowUp, sent: boolean) => act(item, () => answerFollowUp(item.id, sent), () => setLast({ item, sent }));
  const undo = (item: FollowUp) => act(item, () => undoFollowUp(item.id), () => {
    setLast(null);
    toast.success(t("toasts.followUpBack"));
  });

  const time = (iso: string) =>
    new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: config.timezone }).format(new Date(iso));

  const row = (item: FollowUp) => {
    const link = whatsAppLink(item.phone, item.body, config.country || config.currency);
    return (
      <li key={item.id} className="p-4" data-testid="follow-up">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Link to={`/dashboard/members?search=${encodeURIComponent(item.name)}`} className="font-medium text-gray-900 hover:underline dark:text-white">{item.name}</Link>
          <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-800 dark:bg-gray-700 dark:text-gray-100">{t(`automations.kinds.${item.kind}.title`)}</span>
          {view === "history" && (
            <span className={muted}>
              {item.status === "sent" ? t(item.channel === "app" ? "followUps.statuses.sentApp" : "followUps.statuses.sentEmail") : t(`followUps.statuses.${item.status}`)}
              {" · "}{time(item.at)}
            </span>
          )}
        </div>
        <p dir={item.language === "ar" ? "rtl" : "ltr"} lang={item.language} className="mt-2 whitespace-pre-line text-sm text-gray-800 dark:text-gray-200">{item.body}</p>
        {view === "open" && item.emailFailed && <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">{t("followUps.emailFailed")}</p>}
        {view === "open" && !link && <p className="mt-1 text-xs text-amber-800 dark:text-amber-300">{t("followUps.noPhone")}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          {view === "open" && (
            <>
              {link && (
                <a
                  href={link} target="_blank" rel="noopener noreferrer" aria-label={t("followUps.sendNamed", { name: item.name })}
                  aria-disabled={busy !== null}
                  onClick={(e) => { if (busy) e.preventDefault(); else void answer(item, true); }}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-green-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-800"
                >
                  <FiMessageCircle className="h-4 w-4" aria-hidden="true" />{t("followUps.send")}
                </a>
              )}
              <button type="button" className={secondary} disabled={busy !== null} aria-label={t("followUps.doneNamed", { name: item.name })} onClick={() => void answer(item, true)}>
                <FiCheck className="h-4 w-4" aria-hidden="true" />{t("followUps.done")}
              </button>
              <button type="button" className={secondary} disabled={busy !== null} aria-label={t("followUps.skipNamed", { name: item.name })} onClick={() => void answer(item, false)}>{t("followUps.skip")}</button>
            </>
          )}
          {view === "history" && item.canUndo && (
            <button type="button" className={secondary} disabled={busy !== null} aria-label={t("followUps.undoNamed", { name: item.name })} onClick={() => void undo(item)}>
              <FiRotateCcw className="h-4 w-4" aria-hidden="true" />{t("followUps.undo")}
            </button>
          )}
        </div>
      </li>
    );
  };

  const empty = (l: FollowUpList) => (
    <div className="p-8 text-center">
      <p className="font-medium text-gray-900 dark:text-white">{t(view === "history" ? "followUps.noHistory" : "followUps.empty")}</p>
      {view === "open" && (
        <p className={`mt-1 ${muted}`}>{t(l.activeRules > 0 ? "followUps.emptyHint" : isAdmin ? "followUps.noRules" : "followUps.noRulesStaff")}</p>
      )}
      {view === "open" && isAdmin && (
        <Link to="/dashboard/settings?tab=automations" className="mt-3 inline-block text-sm font-medium text-sky-700 hover:underline dark:text-sky-400">{t("followUps.settings")}</Link>
      )}
    </div>
  );

  return (
    <div className="space-y-5 text-start">
      <PageHeader
        title={t("followUps.title")}
        subtitle={t("followUps.subtitle")}
        actions={
          <div role="group" aria-label={t("followUps.view")} className="mac-segmented">
            {(["open", "history"] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => { setView(v); setLast(null); }} className={`mac-segment ${view === v ? "mac-segment-active" : ""}`}>
                {t(`followUps.views.${v}`)}
              </button>
            ))}
          </div>
        }
      />
      <div role="status">
        {last && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-gray-100 px-4 py-2 text-sm text-gray-900 dark:bg-gray-800 dark:text-gray-100">
            <span>{t(last.sent ? "followUps.markedSent" : "followUps.markedSkipped", { name: last.item.name })}</span>
            <button type="button" className={secondary} disabled={busy !== null} onClick={() => void undo(last.item)}>{t("followUps.undo")}</button>
          </div>
        )}
      </div>
      <section aria-label={t(`followUps.views.${view}`)} aria-busy={loading} className="card overflow-hidden rounded-3xl dark:border-gray-700 dark:bg-gray-800">
        {list ? (
          list.items.length === 0 ? empty(list) : (
            <>
              <ul className="divide-y divide-gray-200 dark:divide-gray-700">{list.items.map(row)}</ul>
              {list.total > list.items.length && <p className={`border-t border-gray-200 p-4 dark:border-gray-700 ${muted}`}>{t("followUps.more", { shown: list.items.length, total: list.total })}</p>}
            </>
          )
        ) : error ? (
          <div role="alert" className="p-6">
            <p className="text-sm text-red-700 dark:text-red-300">{t("followUps.loadFailed")}</p>
            <button type="button" className="mt-2 text-sm text-sky-700 hover:underline dark:text-sky-400" onClick={refresh}>{t("common.retry")}</button>
          </div>
        ) : (
          <p className={`p-6 ${muted}`}>{t("common.loading")}</p>
        )}
      </section>
    </div>
  );
}
