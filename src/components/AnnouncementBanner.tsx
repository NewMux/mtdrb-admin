import React from "react";
import { FiAlertTriangle, FiInfo, FiX } from "react-icons/fi";
import { useTranslation } from "react-i18next";
import { fetchMyAnnouncements } from "../api/notices";
import { useRemoteData } from "../hooks/useRemoteData";

const CLOSED_KEY = "mtdrb.closedAnnouncements";

function readClosed(): string[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(CLOSED_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

const TONE = {
  info: "border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900/40 dark:bg-blue-950 dark:text-blue-100",
  warning: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-200",
};

/**
 * What the platform owner is telling this person, in their language, until they close it
 * (remembered on this device). Shows nothing when there is nothing to say.
 */
export default function AnnouncementBanner() {
  const { t, i18n } = useTranslation();
  const { data } = useRemoteData(fetchMyAnnouncements, []);
  const [closed, setClosed] = React.useState<string[]>(readClosed);
  const open = (data ?? []).filter((a) => !closed.includes(a.id));
  if (open.length === 0) return null;

  const close = (id: string) => {
    const next = [...closed, id].slice(-50);
    setClosed(next);
    try {
      window.localStorage.setItem(CLOSED_KEY, JSON.stringify(next));
    } catch {
      // storage unavailable: it stays closed until the page is reloaded
    }
  };

  return (
    <section aria-label={t("announcements.label")}>
      {open.map((a) => {
        const Icon = a.tone === "warning" ? FiAlertTriangle : FiInfo;
        return (
          <div key={a.id} className={`flex items-start gap-3 border-b px-4 py-2.5 text-start text-sm sm:px-6 lg:px-8 ${TONE[a.tone] ?? TONE.info}`}>
            <Icon className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
            <p className="min-w-0 flex-1 break-words">{i18n.language.startsWith("ar") ? a.message_ar : a.message_en}</p>
            <button
              type="button"
              onClick={() => close(a.id)}
              aria-label={t("announcements.close")}
              className="-my-1 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
            >
              <FiX className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </section>
  );
}
