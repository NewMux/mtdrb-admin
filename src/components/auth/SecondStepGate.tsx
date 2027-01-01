import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { supabase } from "../../supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import { isPlatformAdminPath } from "../../utils/platformAdmin";
import { isInvitePath, isOpenPath } from "../../utils/publicPaths";
import { needsCode } from "../../utils/secondStep";

// Pages anyone can read, and the owner console, which has its own check (MfaGate).
// An invite connects whoever is signed in, so it is not one of them.
const isOpen = (pathname: string) => pathname === "/" || (isOpenPath(pathname) && !isInvitePath(pathname)) || isPlatformAdminPath(pathname);

/**
 * Two-step sign-in, which people turn on in MTDRB Go (Account, Security): after the
 * password, the code from their authenticator app replaces every signed-in page.
 */
export default function SecondStepGate({
  children,
}: {
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { refreshSession } = useAuth();
  const [asked, setAsked] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    // Read from the session itself: a Supabase call in here would wait for its own lock.
    const { data } = supabase.auth.onAuthStateChange((_event, session) =>
      setAsked(needsCode(session)),
    );
    return () => data.subscription.unsubscribe();
  }, []);

  if ((!asked && !busy) || isOpen(pathname)) return <>{children}</>;

  const digits = code.replace(/\D/g, "");
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (digits.length !== 6) {
      setError(t("secondStep.sixDigits"));
      return;
    }
    setBusy(true);
    setError("");
    const { data, error: listError } = await supabase.auth.mfa.listFactors();
    const factorId = data?.totp[0]?.id;
    const failed = factorId
      ? (await supabase.auth.mfa.challengeAndVerify({ factorId, code: digits }))
          .error
      : listError;
    // Read the account again before the page opens: what was loaded with the password
    // alone still says the business wants a code, and StaffMfaGuard would ask twice.
    if (factorId && !failed) await refreshSession();
    setBusy(false);
    setCode("");
    // Right: the session now says so, and the listener above has let the page through.
    if (failed || !factorId)
      setError(
        t(
          /invalid|expired/i.test(failed?.message ?? "")
            ? "secondStep.wrong"
            : "secondStep.failed",
        ),
      );
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 px-4 dark:bg-gray-900">
      <form
        onSubmit={submit}
        noValidate
        className="w-full max-w-md space-y-4 rounded-xl bg-white p-8 text-start shadow-lg dark:bg-gray-800"
      >
        <h1 className="text-xl font-bold text-gray-900 dark:text-white">
          {t("secondStep.title")}
        </h1>
        <p className="text-sm text-gray-600 dark:text-gray-300">
          {t("secondStep.intro")}
        </p>
        <div>
          <label
            htmlFor="second-step-code"
            className="block text-sm font-medium text-gray-700 dark:text-gray-300"
          >
            {t("secondStep.code")}
          </label>
          <input
            id="second-step-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            autoFocus
            dir="ltr"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-lg tracking-widest text-gray-900 focus:outline-none focus:ring-2 focus:ring-accent dark:border-gray-600 dark:bg-gray-900 dark:text-white"
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-lg bg-accent px-4 py-2.5 font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50"
        >
          {t("secondStep.continue")}
        </button>
        <button
          type="button"
          onClick={() => void supabase.auth.signOut({ scope: "local" })}
          className="min-h-[24px] text-sm text-gray-600 underline dark:text-gray-300"
        >
          {t("secondStep.signOut")}
        </button>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {t("secondStep.lost")}
        </p>
      </form>
    </main>
  );
}
