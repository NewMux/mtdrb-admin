import { useId, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FiEye, FiEyeOff, FiMail } from "react-icons/fi";
import Captcha from "../auth/Captcha";
import { useAuthAttemptLimiter } from "../../hooks/useAuthAttemptLimiter";
import { useCaptcha } from "../../hooks/useCaptcha";
import { useResendConfirmation } from "../../hooks/useResendConfirmation";
import { supabase } from "../../supabaseClient";
import { keepInvite, tidyCode } from "../../utils/inviteLink";
import { DEFAULT_PASSWORD_POLICY, validatePassword } from "../../utils/passwordPolicy";
import { problemText } from "../../utils/problem";
import { field, label, link, primary, problem } from "./styles";

/**
 * A customer's account made for an invite. The account carries the code
 * (user_metadata.invite_code), so confirming the email address on another device still ends
 * at this invite: /welcome sends them back to it. `emailHint` says which address to use.
 */
export default function SignUpForm({ code, emailHint }: { code: string; emailHint?: string }) {
  const { t } = useTranslation();
  const id = useId();
  const location = useLocation();
  const navigate = useNavigate();
  const [form, setForm] = useState({ firstName: "", lastName: "", email: "", password: "" });
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const captcha = useCaptcha();
  const email = form.email.trim();
  const { isLocked, remainingSeconds, registerFailure } = useAuthAttemptLimiter("signup", email);
  const redirectTo = `${import.meta.env.VITE_APP_URL || window.location.origin}/welcome`;
  const confirmation = useResendConfirmation(email, redirectTo, captcha);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const refusal = isLocked
      ? t("auth.tooManyAttempts", { seconds: remainingSeconds })
      : !form.firstName.trim()
        ? t("invite.errors.name")
        : validatePassword(form.password, DEFAULT_PASSWORD_POLICY);
    setError(refusal ?? "");
    if (refusal) return;
    setBusy(true);
    // Somebody else may have used the same link in this tab before.
    keepInvite(code);
    const { data, error: failure } = await supabase.auth.signUp({
      email,
      password: form.password,
      options: {
        // The same as MTDRB Go records for a customer, and the invite.
        data: { intent: "client", first_name: form.firstName.trim(), last_name: form.lastName.trim(), invite_code: tidyCode(code) },
        emailRedirectTo: redirectTo,
        captchaToken: captcha.token,
      },
    });
    captcha.reset();
    setBusy(false);
    if (failure) {
      registerFailure();
      setError(problemText(failure, t("invite.errors.failed")));
    } else if (data.session) {
      // Nothing to confirm: the same way back as from the email.
      navigate("/welcome", { replace: true });
    } else {
      setSentTo(email);
      confirmation.wait();
    }
  };

  const signIn = (
    <Link to="/login" state={{ from: location }} onClick={() => keepInvite(code)} className={link}>{t("invite.signUp.signIn")}</Link>
  );

  if (sentTo) {
    return (
      <div className="text-center" data-testid="invite-confirm">
        <div role="status">
          <FiMail className="mx-auto h-10 w-10 text-blue-600" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-semibold">{t("auth.confirmEmailTitle")}</h2>
          <p className="mt-1 text-[15px] leading-relaxed text-gray-600">{t("invite.signUp.confirm", { email: sentTo })}</p>
        </div>
        {confirmation.state === "sent" && <p role="status" className="mt-3 text-sm text-green-800">{t("auth.confirmEmailResent")}</p>}
        {confirmation.state === "error" && <p role="alert" className={`mt-3 ${problem}`}>{t("auth.confirmEmailResendFailed")}</p>}
        <Captcha captcha={captcha} />
        <button
          type="button" onClick={() => void confirmation.resend()} disabled={confirmation.seconds > 0 || captcha.pending}
          className={`mt-3 ${link} disabled:cursor-not-allowed disabled:text-gray-600 disabled:no-underline`}
        >
          {confirmation.seconds > 0 ? t("auth.confirmEmailResendIn", { seconds: confirmation.seconds }) : t("auth.confirmEmailResend")}
        </button>
        <p className="mt-4 text-sm text-gray-600">{t("invite.signUp.already")} {signIn}</p>
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void submit(e)}>
      <h2 className="text-lg font-semibold">{t("invite.signUp.title")}</h2>
      <p className="mt-1 text-sm text-gray-600">{t("invite.signUp.already")} {signIn}</p>
      <div className="mt-4 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={`${id}-first`} className={label}>{t("invite.form.firstName")}</label>
            <input id={`${id}-first`} className={field} autoComplete="given-name" maxLength={80} required value={form.firstName} onChange={set("firstName")} />
          </div>
          <div>
            <label htmlFor={`${id}-last`} className={label}>{t("invite.form.lastName")}</label>
            <input id={`${id}-last`} className={field} autoComplete="family-name" maxLength={80} value={form.lastName} onChange={set("lastName")} />
          </div>
        </div>
        <div>
          <label htmlFor={`${id}-email`} className={label}>{t("invite.form.email")}</label>
          <input
            id={`${id}-email`} type="email" inputMode="email" dir="ltr" autoComplete="email" maxLength={200} required className={`${field} rtl:text-right`}
            value={form.email} onChange={set("email")} aria-describedby={emailHint ? `${id}-email-hint` : undefined}
          />
          {emailHint && <p id={`${id}-email-hint`} className="mt-1 text-xs text-gray-600">{emailHint}</p>}
        </div>
        <div>
          <label htmlFor={`${id}-password`} className={label}>{t("invite.form.password")}</label>
          <div className="relative">
            <input
              id={`${id}-password`} type={shown ? "text" : "password"} dir="ltr" autoComplete="new-password" required className={`${field} pe-12 rtl:text-right`}
              value={form.password} onChange={set("password")} aria-describedby={`${id}-password-hint`}
            />
            <button
              type="button" onClick={() => setShown((s) => !s)} aria-label={t(shown ? "auth.hidePassword" : "auth.showPassword")}
              className="absolute inset-y-0 end-0 mt-1 flex w-11 items-center justify-center rounded-xl text-gray-600 hover:text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              {shown ? <FiEyeOff className="h-5 w-5" aria-hidden="true" /> : <FiEye className="h-5 w-5" aria-hidden="true" />}
            </button>
          </div>
          <p id={`${id}-password-hint`} className="mt-1 text-xs text-gray-600">{t("invite.form.passwordHint", { count: DEFAULT_PASSWORD_POLICY.minLength })}</p>
        </div>
      </div>
      <Captcha captcha={captcha} />
      {error && <p role="alert" className={`mt-4 ${problem}`}>{error}</p>}
      <button type="submit" disabled={busy || captcha.pending} className={`mt-5 ${primary}`}>{t(busy ? "invite.signUp.working" : "invite.signUp.button")}</button>
      <p className="mt-3 text-xs leading-relaxed text-gray-600">
        {t("invite.signUp.agree")}{" "}
        <Link to="/terms" className="font-medium text-blue-700 underline underline-offset-2">{t("auth.termsOfService")}</Link>{" · "}
        <Link to="/privacy" className="font-medium text-blue-700 underline underline-offset-2">{t("auth.privacyPolicy")}</Link>
      </p>
    </form>
  );
}
