import React from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FiX, FiArrowRight } from "react-icons/fi";
import { useAuth } from "../../contexts/auth-context";
import { useBusinessKind } from "../../hooks/useBusinessKind";
import { useSetupProgress } from "../../hooks/useSetupProgress";
import { ONBOARDING_PATH } from "../../utils/gymOnboarding";
import { checklistDismissKey, checklistProgress } from "../../utils/setupChecklist";

function readDismissed(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

// The steps still to do, for the admin of a business that has not finished the basics:
// what is done is only counted, so today stays on the first screen. It disappears by itself once everything is done, or when dismissed
// (remembered per business in this browser only).
export default function SetupChecklist({ refreshKey }: { refreshKey?: number }) {
  const { t } = useTranslation();
  const { tenantId, userMetadata } = useAuth();
  const { isTrainer } = useBusinessKind();
  const { items } = useSetupProgress(refreshKey);
  const key = tenantId ? checklistDismissKey(tenantId) : "";
  const [dismissed, setDismissed] = React.useState(() => (key ? readDismissed(key) : false));

  React.useEffect(() => {
    setDismissed(key ? readDismissed(key) : false);
  }, [key]);

  if (!items || !tenantId || dismissed || userMetadata?.role !== "admin") return null;
  const progress = checklistProgress(items);
  if (progress.complete) return null;
  const left = items.filter((item) => !item.done);

  const dismiss = () => {
    try {
      window.localStorage.setItem(key, "1");
    } catch {
      /* private mode: just hide it for this visit */
    }
    setDismissed(true);
  };

  return (
    <section
      aria-labelledby="setup-checklist-title"
      className="rounded-xl bg-gray-50 dark:bg-gray-800 p-4"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="text-start">
          <h2 id="setup-checklist-title" className="text-base font-semibold text-gray-900 dark:text-white">
            {t("setupChecklist.title")}
          </h2>
          <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">
            {t("setupChecklist.progress", { done: progress.done, total: progress.total })}
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label={t("setupChecklist.dismiss")}
          className="p-1 rounded-lg text-gray-500 dark:text-gray-400 hover:text-gray-600 hover:bg-white/60 dark:hover:bg-white/10"
        >
          <FiX className="h-4 w-4" />
        </button>
      </div>

      <div
        className="mt-3 h-1 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden"
        role="progressbar"
        aria-label={t("setupChecklist.title")}
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={progress.done}
      >
        <div className="h-full bg-accent" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
      </div>

      <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {left.map((item) => (
          <li key={item.id}>
            <Link to={item.to} className="flex h-full items-center gap-3 rounded-lg bg-white px-3 py-2 text-sm hover:bg-gray-100 dark:bg-white/5 dark:hover:bg-white/10">
              <span className="flex-1 text-start">
                <span className="block font-medium text-gray-900 dark:text-white">{t(`setupChecklist.items.${item.id}.title`)}</span>
                <span className="hidden text-xs text-gray-500 dark:text-gray-400 sm:block">{t(`setupChecklist.items.${item.id}.hint`)}</span>
              </span>
              <FiArrowRight className="h-4 w-4 shrink-0 text-gray-500 dark:text-gray-400 rtl:rotate-180" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>

      {/* The wizard is a gym's: a trainer's business was set up when it was made. */}
      {!isTrainer && (
        <p className="mt-3 text-start text-sm">
          <Link to={ONBOARDING_PATH} className="font-medium text-accent underline hover:no-underline">
            {t("setupChecklist.openGuide")}
          </Link>
        </p>
      )}
    </section>
  );
}
