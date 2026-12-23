import React from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { FiCheck, FiLock, FiMail, FiShield, FiSlash } from "react-icons/fi";
import LanguageSwitcher from "../components/LanguageSwitcher";
import { supabase } from "../supabaseClient";
import { useRTL } from "../hooks/useRTL";
import {
  consentFailure,
  parseAiAccount,
  returnHost,
  safeRedirect,
} from "../utils/oauthConsent";
import { fetchAppSwitches } from "../api/notices";
import { oauthConsentApi, type OAuthError } from "../api/oauthConsent";
import Captcha from "../components/auth/Captcha";
import { useCaptcha } from "../hooks/useCaptcha";
import { problemText } from "../utils/problem";
import { needsCode } from "../utils/secondStep";

// ===== AI APP APPROVAL (/oauth/consent) =====
// Supabase Auth's OAuth 2.1 server sends people here when they add MTDRB Go as a
// connector in ChatGPT, Claude or another AI app. They sign in (if needed), see
// which app is asking and what it can do, and allow or cancel. A customer allows
// their own log; a personal trainer allows help with their clients, which is
// recorded (trainer_ai_allow) before the app gets anything. The connector
// (supabase/functions/mtdrb-mcp) gives each only those tools, and a gym's staff
// logins are refused both here and there.

type Client = { name: string; uri: string; logo_uri: string };
type State =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "signin" }
  | { kind: "linkSent"; email: string }
  | { kind: "staff"; email: string; client: Client | null }
  | { kind: "locked"; email: string; client: Client | null }
  | { kind: "paused"; email: string; client: Client | null }
  | { kind: "noPlan"; email: string; client: Client | null }
  | {
      kind: "consent";
      email: string;
      client: Client & { id: string };
      redirectUri: string;
      /** The trainer's business, or null for a customer's own log. */
      business: string | null;
    }
  | { kind: "invalid" }
  | { kind: "leaving" }
  | { kind: "error" };

const inputClass =
  "block w-full rounded-xl border border-gray-300 bg-white px-3 py-3 text-gray-900 placeholder-gray-500 focus:border-transparent focus:outline-none focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:placeholder-gray-400";
const primaryButton =
  "flex w-full items-center justify-center rounded-xl bg-blue-600 px-6 py-3 text-base font-medium text-white shadow-sm transition hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60";
const secondaryButton =
  "flex w-full items-center justify-center rounded-xl border border-gray-300 bg-white px-6 py-3 text-base font-medium text-gray-800 transition hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:hover:bg-gray-700";

export default function OAuthConsent() {
  const { t } = useTranslation();
  const { isRTL } = useRTL();
  const [params] = useSearchParams();
  const authorizationId = params.get("authorization_id");
  const [state, setState] = React.useState<State>({ kind: "loading" });
  const [busy, setBusy] = React.useState(false);
  const captcha = useCaptcha();
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [formError, setFormError] = React.useState("");

  // A failed request: a stale saved login (its user deleted, its session ended)
  // is signed out on this browser only and the sign-in form shown, keeping the
  // authorization_id in the address so signing in comes back to the approval.
  // Only a gone or expired request (404 or 410) says the link has expired.
  const failed = React.useCallback(async (error: OAuthError | null) => {
    const failure = consentFailure(error);
    if (failure === "signin") {
      await supabase.auth.signOut({ scope: "local" });
      setState({ kind: "signin" });
    } else setState({ kind: failure === "expired" ? "invalid" : "error" });
  }, []);

  const load = React.useCallback(async () => {
    if (!authorizationId) {
      setState({ kind: "missing" });
      return;
    }
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) {
      setState({ kind: "signin" });
      return;
    }
    // Two-step sign-in: nothing goes on, not even a request already allowed, until
    // the code is given. SecondStepGate is asking for it and opens this page again.
    if (needsCode(session.session)) return;
    const { data, error } =
      await oauthConsentApi().getAuthorizationDetails(authorizationId);
    if (error || !data) {
      await failed(error);
      return;
    }
    // Already allowed before: Supabase hands back where to continue.
    if (!("authorization_id" in data)) {
      const next = safeRedirect(data.redirect_url);
      if (next) {
        setState({ kind: "leaving" });
        window.location.assign(next);
      } else setState({ kind: "error" });
      return;
    }
    const answer = await supabase.rpc("my_ai_account");
    const account = answer.error ? null : parseAiAccount(answer.data);
    if (!account) {
      setState({ kind: "error" });
      return;
    }
    const who = data.user?.email ?? session.session.user.email ?? "";
    if (account.kind === "refused") {
      setState({ kind: "staff", email: who, client: data.client });
      return;
    }
    // The platform owner can pause AI apps; the connector refuses them then too.
    if ((await fetchAppSwitches())?.ai_connector === false) {
      setState({ kind: "paused", email: who, client: data.client });
      return;
    }
    if (account.kind === "trainer") {
      setState(
        account.active
          ? { kind: "consent", email: who, client: data.client, redirectUri: data.redirect_uri, business: account.business }
          : { kind: "noPlan", email: who, client: data.client },
      );
      return;
    }
    // AI apps log into the personal tracker, which is MTDRB Go's yearly tracker subscription.
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const tracking = await supabase.rpc("portal_tracking_status", {
      p_today: today,
    });
    if (tracking.error) {
      setState({ kind: "error" });
      return;
    }
    if ((tracking.data as { unlocked?: boolean } | null)?.unlocked !== true) {
      setState({ kind: "locked", email: who, client: data.client });
      return;
    }
    setState({
      kind: "consent",
      email: who,
      client: data.client,
      redirectUri: data.redirect_uri,
      business: null,
    });
  }, [authorizationId, failed]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const clientName = (client: Client | null | undefined) =>
    client?.name?.trim() || t("oauthConsent.clientFallback");

  const signIn = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setFormError("");
    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
      options: { captchaToken: captcha.token },
    });
    captcha.reset();
    setBusy(false);
    if (error) {
      setFormError(problemText(error, t("oauthConsent.signInFailed")));
      return;
    }
    setPassword("");
    setState({ kind: "loading" });
    void load();
  };

  // For people who sign in to MTDRB Go with Apple and have no password: an email
  // link back to this page. shouldCreateUser stays false - no accounts are made here.
  const emailLink = async () => {
    const address = email.trim();
    if (!address) {
      setFormError(t("oauthConsent.emailFirst"));
      return;
    }
    setBusy(true);
    setFormError("");
    const { error } = await supabase.auth.signInWithOtp({
      email: address,
      options: {
        shouldCreateUser: false,
        emailRedirectTo: window.location.href,
        captchaToken: captcha.token,
      },
    });
    captcha.reset();
    setBusy(false);
    if (error) {
      setFormError(t("oauthConsent.linkFailed"));
      return;
    }
    setState({ kind: "linkSent", email: address });
  };

  const signOut = async () => {
    setBusy(true);
    await supabase.auth.signOut();
    setBusy(false);
    setState({ kind: "signin" });
  };

  const decide = async (allow: boolean) => {
    if (!authorizationId) return;
    setBusy(true);
    // First, so the app never holds a sign-in the trainer's approval isn't recorded for.
    if (allow && state.kind === "consent" && state.business !== null) {
      const recorded = await supabase.rpc("trainer_ai_allow", {
        p_client_id: state.client.id,
      });
      if (recorded.error) {
        setBusy(false);
        setState({ kind: "error" });
        return;
      }
    }
    const { data, error } = allow
      ? await oauthConsentApi().approveAuthorization(authorizationId, {
          skipBrowserRedirect: true,
        })
      : await oauthConsentApi().denyAuthorization(authorizationId, {
          skipBrowserRedirect: true,
        });
    if (error) {
      setBusy(false);
      await failed(error);
      return;
    }
    const next = safeRedirect(data?.redirect_url);
    if (!next) {
      setBusy(false);
      setState({ kind: "error" });
      return;
    }
    setState({ kind: "leaving" });
    window.location.assign(next);
  };

  const signedInLine = (who: string) => (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-gray-50 px-4 py-3 text-sm dark:bg-gray-800">
      <span className="text-gray-700 dark:text-gray-300">
        {t("oauthConsent.signedInAs", { email: who })}
      </span>
      <button
        type="button"
        onClick={signOut}
        disabled={busy}
        className="min-h-[24px] font-medium text-blue-700 hover:underline dark:text-blue-400"
      >
        {t("oauthConsent.notYou")}
      </button>
    </div>
  );

  return (
    <main
      className="flex min-h-screen items-center justify-center bg-gray-100 px-4 py-12 dark:bg-gray-950"
      dir={isRTL ? "rtl" : "ltr"}
    >
      <div className="w-full max-w-md">
        <div className="mb-3 flex justify-end">
          <LanguageSwitcher />
        </div>
        <div className="rounded-2xl bg-white p-8 shadow-lg dark:bg-gray-900">
          <div className="mb-6 flex justify-center">
            <img
              src="/mtdrb-logo.svg"
              alt="MTDRB"
              className="h-10 w-auto dark:invert"
            />
          </div>

          {(state.kind === "loading" || state.kind === "leaving") && (
            <div className="py-10 text-center" role="status">
              <div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-b-2 border-blue-600" />
              <p className="text-gray-600 dark:text-gray-400">
                {state.kind === "leaving"
                  ? t("oauthConsent.leaving")
                  : t("common.loading")}
              </p>
            </div>
          )}

          {(state.kind === "missing" ||
            state.kind === "invalid" ||
            state.kind === "error") && (
            <div className="text-center">
              <h1 className="mb-2 text-2xl font-bold text-gray-900 dark:text-white">
                {state.kind === "error"
                  ? t("oauthConsent.errorTitle")
                  : t("oauthConsent.invalidTitle")}
              </h1>
              <p className="text-gray-600 dark:text-gray-400">
                {state.kind === "error"
                  ? t("oauthConsent.errorBody")
                  : t("oauthConsent.invalidBody")}
              </p>
            </div>
          )}

          {state.kind === "signin" && (
            <>
              <h1 className="mb-2 text-center text-2xl font-bold text-gray-900 dark:text-white">
                {t("oauthConsent.signInTitle")}
              </h1>
              <p className="mb-6 text-center text-gray-600 dark:text-gray-400">
                {t("oauthConsent.signInSubtitle")}
              </p>
              <form className="space-y-4" onSubmit={signIn}>
                <div className="space-y-1">
                  <label
                    htmlFor="consent-email"
                    className="block text-sm font-medium text-gray-700 dark:text-gray-300"
                  >
                    {t("auth.email")}
                  </label>
                  <input
                    id="consent-email"
                    type="email"
                    autoComplete="email"
                    required
                    className={inputClass}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={busy}
                    dir="ltr"
                  />
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="consent-password"
                    className="block text-sm font-medium text-gray-700 dark:text-gray-300"
                  >
                    {t("auth.password")}
                  </label>
                  <input
                    id="consent-password"
                    type="password"
                    autoComplete="current-password"
                    className={inputClass}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={busy}
                    dir="ltr"
                  />
                </div>
                {formError && (
                  <p
                    className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
                    role="alert"
                  >
                    {formError}
                  </p>
                )}
                <Captcha captcha={captcha} />
                <button
                  type="submit"
                  className={primaryButton}
                  disabled={busy || !password || captcha.pending}
                >
                  <FiLock
                    className="h-4 w-4 me-2"
                    aria-hidden
                  />
                  {t("oauthConsent.signIn")}
                </button>
                <button
                  type="button"
                  className={secondaryButton}
                  onClick={emailLink}
                  disabled={busy || captcha.pending}
                >
                  <FiMail
                    className="h-4 w-4 me-2"
                    aria-hidden
                  />
                  {t("oauthConsent.emailLink")}
                </button>
                <p className="text-center text-sm text-gray-600 dark:text-gray-400">
                  {t("oauthConsent.emailLinkHint")}
                </p>
                <p className="text-center text-sm">
                  <Link
                    to="/forgot-password"
                    className="font-medium text-blue-700 hover:underline dark:text-blue-400"
                  >
                    {t("auth.forgotPassword")}
                  </Link>
                </p>
              </form>
            </>
          )}

          {state.kind === "linkSent" && (
            <div className="text-center">
              <h1 className="mb-2 text-2xl font-bold text-gray-900 dark:text-white">
                {t("oauthConsent.linkSentTitle")}
              </h1>
              <p className="text-gray-600 dark:text-gray-400">
                {t("oauthConsent.linkSentBody", { email: state.email })}
              </p>
            </div>
          )}

          {(state.kind === "staff" ||
            state.kind === "locked" ||
            state.kind === "noPlan" ||
            state.kind === "paused") && (
            <>
              <h1 className="mb-2 text-center text-2xl font-bold text-gray-900 dark:text-white">
                {t(`oauthConsent.${state.kind}Title`)}
              </h1>
              <p className="mb-6 text-center text-gray-600 dark:text-gray-400">
                {t(`oauthConsent.${state.kind}Body`, {
                  client: clientName(state.client),
                })}
              </p>
              {signedInLine(state.email)}
              <button
                type="button"
                className={secondaryButton}
                onClick={() => decide(false)}
                disabled={busy}
              >
                {t("oauthConsent.cancel")}
              </button>
            </>
          )}

          {state.kind === "consent" && (
            <>
              <h1 className="mb-2 text-center text-2xl font-bold text-gray-900 dark:text-white">
                {t("oauthConsent.title", { client: clientName(state.client) })}
              </h1>
              <p className="mb-6 text-center text-gray-600 dark:text-gray-400">
                {state.business === null
                  ? t("oauthConsent.asking", {
                      client: clientName(state.client),
                    })
                  : t("oauthConsent.askingTrainer", {
                      client: clientName(state.client),
                      business: state.business,
                    })}
              </p>
              {signedInLine(state.email)}
              <ul className="mb-4 space-y-3">
                {(state.business === null
                  ? (["canLog", "canRead", "canDelete"] as const)
                  : (["canReadClients", "canDraft", "canLogClient"] as const)
                ).map((key) => (
                  <li
                    key={key}
                    className="flex items-start gap-3 text-gray-800 dark:text-gray-200"
                  >
                    <FiCheck
                      className="mt-1 h-4 w-4 flex-none text-emerald-600 dark:text-emerald-400"
                      aria-hidden
                    />
                    <span>{t(`oauthConsent.${key}`)}</span>
                  </li>
                ))}
                <li className="flex items-start gap-3 text-gray-800 dark:text-gray-200">
                  <FiSlash
                    className="mt-1 h-4 w-4 flex-none text-gray-500 dark:text-gray-400"
                    aria-hidden
                  />
                  <span>
                    {t(
                      state.business === null
                        ? "oauthConsent.cannot"
                        : "oauthConsent.cannotTrainer",
                    )}
                  </span>
                </li>
              </ul>
              <div className="mb-6 flex items-start gap-3 rounded-xl bg-blue-50 p-4 text-sm text-gray-700 dark:bg-gray-800 dark:text-gray-300">
                <FiShield
                  className="mt-0.5 h-4 w-4 flex-none text-blue-700 dark:text-blue-400"
                  aria-hidden
                />
                <div className="space-y-2">
                  {state.business !== null && (
                    <p>
                      {t("oauthConsent.clientsPrivacy", {
                        client: clientName(state.client),
                      })}
                    </p>
                  )}
                  <p>
                    {t(
                      state.business === null
                        ? "oauthConsent.privacy"
                        : "oauthConsent.privacyTrainer",
                      { client: clientName(state.client) },
                    )}
                  </p>
                  {returnHost(state.redirectUri) && (
                    <p>
                      {t("oauthConsent.returnsTo", {
                        host: returnHost(state.redirectUri),
                      })}
                    </p>
                  )}
                </div>
              </div>
              <div className="space-y-3">
                <button
                  type="button"
                  className={primaryButton}
                  onClick={() => decide(true)}
                  disabled={busy}
                >
                  {t("oauthConsent.allow")}
                </button>
                <button
                  type="button"
                  className={secondaryButton}
                  onClick={() => decide(false)}
                  disabled={busy}
                >
                  {t("oauthConsent.cancel")}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
