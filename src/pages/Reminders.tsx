import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import LanguageSwitcher from "../components/LanguageSwitcher";
import { reminderChoice, type ReminderChoice } from "../api/automations";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * /reminders?m=<message id>: where "Stop these reminders" in a business's email leads. It
 * works signed out, asks before it changes anything (mail scanners open links), and says
 * the business's name only.
 */
export default function Reminders() {
  const { t, i18n } = useTranslation();
  const [params] = useSearchParams();
  const message = params.get("m") ?? "";
  const lang = params.get("lang");
  const [state, setState] = useState<ReminderChoice | "loading" | "unknown" | "failed">("loading");
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);

  // The email's language, once: the switcher still works after that.
  useEffect(() => {
    if (lang === "ar" || lang === "en") void i18n.changeLanguage(lang);
  }, [lang, i18n]);

  useEffect(() => {
    if (!UUID.test(message)) {
      setState("unknown");
      return;
    }
    let live = true;
    reminderChoice(message)
      .then((choice) => { if (live) setState(choice ?? "unknown"); })
      .catch(() => { if (live) setState("failed"); });
    return () => { live = false; };
  }, [message]);

  const set = async (on: boolean) => {
    setBusy(true);
    try {
      setState((await reminderChoice(message, on)) ?? "unknown");
      setChanged(true);
    } catch {
      setState("failed");
    } finally {
      setBusy(false);
    }
  };

  const choice = typeof state === "object" ? state : null;
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gray-50 p-4 dark:bg-gray-900">
      <div className="mb-4 flex w-full max-w-md justify-end"><LanguageSwitcher /></div>
      <div className="w-full max-w-md rounded-3xl bg-white p-8 text-start shadow-sm dark:bg-gray-800">
        <h1 className="text-xl font-semibold text-gray-900 dark:text-white">{t("remindersPage.title")}</h1>
        <p role="status" className="mt-3 text-gray-700 dark:text-gray-300">
          {choice
            ? t(choice.on ? (changed ? "remindersPage.nowOn" : "remindersPage.on") : "remindersPage.off", { business: choice.business })
            : t(state === "loading" ? "common.loading" : state === "failed" ? "remindersPage.failed" : "remindersPage.unknown")}
        </p>
        {choice && (
          <button
            type="button" disabled={busy} onClick={() => void set(!choice.on)}
            className={choice.on
              ? "mt-6 w-full rounded-xl bg-blue-600 px-6 py-3 font-medium text-white hover:bg-blue-700 disabled:opacity-60"
              : "mt-6 w-full rounded-xl border border-gray-300 bg-white px-6 py-3 font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:hover:bg-gray-700"}
          >
            {t(choice.on ? "remindersPage.stop" : "remindersPage.start")}
          </button>
        )}
        <Link to="/privacy" className="mt-6 inline-block text-sm text-blue-700 hover:underline dark:text-blue-400">{t("auth.privacyPolicy")}</Link>
      </div>
    </main>
  );
}
