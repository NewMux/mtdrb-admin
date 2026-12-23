import * as React from "react";
import { AnimatePresence, m as motion } from "framer-motion";
import { FiBell } from "react-icons/fi";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { fetchMyNotices, markNoticesRead, NOTICES_CHANGED_EVENT, type Notice, type NoticeSide } from "../api/myNotices";
import { useAuth } from "../contexts/AuthContext";
import { usePoll } from "../hooks/usePoll";
import type { NoticeTarget } from "../utils/noticeLinks";
import { showInstant } from "../utils/showDay";

interface Line {
  id: string;
  title: string;
  hint: string;
  to: string;
}

interface NoticeBellProps {
  side: NoticeSide;
  linkFor: (notice: NoticeTarget) => string | null;
  timeZone: string;
  buttonClassName: string;
  /** What waits for an answer, above the notices, and how much of it. */
  waiting?: { count: number; label: string; lines: Line[]; kinds: readonly string[] };
}

const NONE: Notice[] = [];

/** The bell, on the dashboard and in the customer's area: what the person was told, newest first. */
export default function NoticeBell({ side, linkFor, timeZone, buttonClassName, waiting }: NoticeBellProps) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const language = i18n.language;
  const all = usePoll(() => fetchMyNotices(language, side), NONE, {
    allowed: Boolean(user),
    event: NOTICES_CHANGED_EVENT,
    subject: `${user?.id ?? ""} ${language}`,
  });
  const [open, setOpen] = React.useState(false);
  const box = React.useRef<HTMLDivElement>(null);
  // The lines above say those already.
  const notices = waiting ? all.filter((n) => !waiting.kinds.includes(n.kind)) : all;
  const unread = notices.filter((n) => !n.read).length;
  const count = unread + (waiting?.count ?? 0);

  React.useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  // A failed one stays marked as new, which is all there is to say about it.
  const read = (ids?: string[]) => void markNoticesRead(side, ids).catch(() => undefined);

  return (
    <div className="relative" ref={box}>
      <button type="button" onClick={() => setOpen(!open)} className={`relative ${buttonClassName}`} aria-expanded={open} title={t("bell.title")}>
        <FiBell className="h-4 w-4" aria-hidden="true" />
        <span className="sr-only">{t("bell.title")}</span>
        {waiting && waiting.count > 0 && <span className="sr-only">{waiting.label}</span>}
        {unread > 0 && <span className="sr-only">{t("bell.unread", { count: unread })}</span>}
        {count > 0 && (
          <span aria-hidden="true" className="absolute end-0.5 top-0.5 flex h-[14px] min-w-[14px] items-center justify-center rounded-full bg-red-600 px-1 text-[9px] font-semibold text-white">
            {count > 9 ? "9+" : count}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
            className="fixed inset-x-3 top-14 z-50 flex max-h-[min(32rem,75vh)] flex-col overflow-hidden rounded-xl bg-white shadow-xl ring-1 ring-black/5 dark:bg-gray-800 dark:ring-white/10 sm:absolute sm:inset-x-auto sm:end-0 sm:top-full sm:mt-1.5 sm:w-96 sm:origin-top-right sm:rtl:origin-top-left"
          >
            <div className="flex items-center justify-between gap-3 border-b border-black/5 px-3 py-2 dark:border-white/10">
              <h2 className="text-start text-sm font-semibold text-gray-900 dark:text-gray-100">{t("bell.title")}</h2>
              {unread > 0 && (
                <button type="button" onClick={() => read()} className="min-h-[24px] rounded text-xs font-medium text-blue-700 hover:underline dark:text-blue-300">
                  {t("bell.readAll")}
                </button>
              )}
            </div>
            {notices.length === 0 && (waiting?.lines.length ?? 0) === 0 ? (
              <p className="px-3 py-8 text-center text-sm text-gray-600 dark:text-gray-300">{t("bell.empty")}</p>
            ) : (
              <ul className="overflow-y-auto p-1" tabIndex={0} aria-label={t("bell.title")}>
                {waiting?.lines.map((line) => (
                  <li key={line.id}>
                    <Link to={line.to} onClick={() => setOpen(false)} className="block rounded-md px-2.5 py-2 text-start hover:bg-black/5 dark:hover:bg-white/10">
                      <span className="block text-sm font-medium text-gray-900 dark:text-gray-100">{line.title}</span>
                      <span className="block text-xs text-gray-600 dark:text-gray-300">{line.hint}</span>
                    </Link>
                  </li>
                ))}
                {notices.map((notice) => {
                  const to = linkFor(notice);
                  const content = (
                    <>
                      <span className="flex items-start gap-2">
                        <span className={`min-w-0 flex-1 break-words text-sm text-gray-900 dark:text-gray-100 ${notice.read ? "" : "font-semibold"}`}>{notice.title}</span>
                        {!notice.read && (
                          <>
                            <span aria-hidden="true" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-blue-600 dark:bg-blue-400" />
                            <span className="sr-only">{t("bell.new")}</span>
                          </>
                        )}
                      </span>
                      <span className="block break-words text-sm text-gray-700 dark:text-gray-300">{notice.body}</span>
                      <span className="mt-0.5 block text-xs text-gray-600 dark:text-gray-400">{showInstant(notice.at, language, timeZone, "short")}</span>
                    </>
                  );
                  const row = "block w-full rounded-md px-2.5 py-2 text-start";
                  return (
                    <li key={notice.id}>
                      {to ? (
                        <Link
                          to={to}
                          onClick={() => {
                            setOpen(false);
                            if (!notice.read) read([notice.id]);
                          }}
                          className={`${row} hover:bg-black/5 dark:hover:bg-white/10`}
                        >
                          {content}
                        </Link>
                      ) : (
                        <div className={row}>{content}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
