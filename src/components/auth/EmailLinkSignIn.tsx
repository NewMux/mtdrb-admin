import React from "react";
import { FiMail } from "react-icons/fi";
import { useTranslation } from "react-i18next";
import { supabase } from "../../supabaseClient";
import type { CaptchaState } from "../../hooks/useCaptcha";
import { CUSTOMER_AREA_PATH } from "../../utils/customerArea";

interface EmailLinkSignInProps {
  /** The address typed in the sign-in form. */
  email: string;
  captcha: CaptchaState;
  /** The form's attempt limiter: a refused request counts like a wrong password. */
  isLocked: boolean;
  registerFailure: () => void;
}

/** Supabase's answer when nobody has this address (shouldCreateUser is false). */
const isUnknownAddress = (error: { code?: string; message?: string }) =>
  error.code === "otp_disabled" || error.code === "user_not_found" || /signups not allowed/i.test(error.message ?? "");

/**
 * Supabase allows one email a minute to an address, and says so only when somebody has
 * it. The first link is on its way, so the answer is the same as for any other address.
 */
const alreadySent = (error: { message?: string }) => /only request this after/i.test(error.message ?? "");

/**
 * "Email me a sign-in link", for people without a password: most customers signed up
 * in MTDRB Go with Apple. It never makes an account, and says the same thing whether
 * or not the address has one. The link opens /me, which sends staff on to the
 * dashboard; add <production URL>/me to Supabase Auth's Redirect URLs.
 */
export default function EmailLinkSignIn({ email, captcha, isLocked, registerFailure }: EmailLinkSignInProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [sentTo, setSentTo] = React.useState<string | null>(null);

  const send = async () => {
    const address = email.trim();
    if (!address) {
      setError(t("auth.linkEmailFirst"));
      return;
    }
    setBusy(true);
    setError("");
    setSentTo(null);
    const appUrl = import.meta.env.VITE_APP_URL || window.location.origin;
    const { error: failure } = await supabase.auth.signInWithOtp({
      email: address,
      options: { shouldCreateUser: false, emailRedirectTo: `${appUrl}${CUSTOMER_AREA_PATH}`, captchaToken: captcha.token },
    });
    captcha.reset();
    setBusy(false);
    if (failure && !isUnknownAddress(failure) && !alreadySent(failure)) {
      registerFailure();
      setError(t("auth.linkFailed"));
      return;
    }
    setSentTo(address);
  };

  return (
    <div className="mt-4 space-y-2 text-center">
      <button
        type="button"
        onClick={() => void send()}
        disabled={busy || isLocked || captcha.pending}
        className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-gray-300 px-6 py-3 text-base font-medium text-gray-800 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-60 dark:border-gray-600 dark:text-gray-100 dark:hover:bg-gray-800"
      >
        <FiMail className="h-4 w-4" aria-hidden="true" />
        {busy ? t("common.loading") : t("auth.emailLink")}
      </button>
      <p className="text-sm text-gray-600 dark:text-gray-400">{t("auth.emailLinkHint")}</p>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      {sentTo && (
        <p role="status" className="rounded-xl bg-blue-50 p-3 text-sm text-gray-800 dark:bg-blue-950 dark:text-gray-200">
          {t("auth.linkSent", { email: sentTo })}
        </p>
      )}
    </div>
  );
}
