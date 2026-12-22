import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { fetchInbox, markInboxRead, setReminders } from "../../api/portal";
import { useRemoteData } from "../../hooks/useRemoteData";
import { Card } from "./cards";
import { usePortalError } from "./portalContext";
import { linkButton, mutedClass } from "./styles";

/** What the person's gym or coach sent them in the app, and whether it may send reminders at all. */
export default function MessagesCard({ time }: { time: (iso: string) => string }) {
  const { t } = useTranslation();
  const describe = usePortalError();
  const { data, error, refresh } = useRemoteData(fetchInbox, []);
  const [busy, setBusy] = useState(false);
  const told = useRef(new Set<string>());

  // Seen here is read; the "New" tag stays until the next visit.
  useEffect(() => {
    const ids = (data?.messages ?? []).filter((m) => !m.read && !told.current.has(m.id)).map((m) => m.id);
    if (ids.length === 0) return;
    ids.forEach((id) => told.current.add(id));
    markInboxRead(ids).catch(() => ids.forEach((id) => told.current.delete(id)));
  }, [data]);

  if (!data) {
    return error ? (
      <Card title={t("portal.messages.title")}>
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">{t("portal.messages.loadFailed")}</p>
        <button type="button" className={`mt-2 ${linkButton}`} onClick={refresh}>{t("common.retry")}</button>
      </Card>
    ) : null;
  }
  if (data.messages.length === 0 && data.reminders.length === 0) return null;

  const toggle = async (memberId: string, on: boolean) => {
    setBusy(true);
    try {
      await setReminders(memberId, on);
      toast.success(t(on ? "toasts.remindersOn" : "toasts.remindersOff"));
      refresh();
    } catch (err) {
      toast.error(describe(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={t("portal.messages.title")}>
      {data.messages.length === 0 ? (
        <p className={mutedClass}>{t("portal.messages.empty")}</p>
      ) : (
        <ul className="divide-y divide-gray-200 dark:divide-gray-700">
          {data.messages.map((m) => (
            <li key={m.id} className="py-3 text-sm">
              <p className="font-medium text-gray-900 dark:text-white">
                <span lang={m.language}>{m.title}</span>
                {(!m.read || told.current.has(m.id)) && (
                  <span className="ms-2 rounded-full bg-blue-700 px-2 py-0.5 text-xs font-medium text-white">{t("portal.messages.new")}</span>
                )}
              </p>
              <p dir={m.language === "ar" ? "rtl" : "ltr"} lang={m.language} className="mt-1 whitespace-pre-line text-gray-800 dark:text-gray-200">{m.body}</p>
              <p className={`mt-1 ${mutedClass}`}>{[m.business, time(m.at)].filter(Boolean).join(" · ")}</p>
            </li>
          ))}
        </ul>
      )}
      <fieldset className="mt-4 space-y-2 border-t border-gray-200 pt-4 dark:border-gray-700">
        <legend className="sr-only">{t("portal.messages.reminders")}</legend>
        {data.reminders.map((r) => (
          <label key={r.memberId} className="flex items-center gap-3 text-sm text-gray-900 dark:text-white">
            <input
              type="checkbox" checked={r.on} disabled={busy} onChange={(e) => void toggle(r.memberId, e.target.checked)}
              className="h-5 w-5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
            />
            {t("portal.messages.allow", { business: r.business })}
          </label>
        ))}
        <p className={mutedClass}>{t("portal.messages.allowHint")}</p>
      </fieldset>
    </Card>
  );
}
