import React from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../contexts/auth-context";
import { useRemoteData } from "../../hooks/useRemoteData";
import { inviteStaff, listStaff } from "../../api/staff";
import { FieldError, hintClass, inputClass, labelClass, secondaryButton, STEP_FORM_ID, type StepProps } from "./shared";
import { problemText } from "../../utils/problem";

// The team is invited by email through invite-staff, which makes each person their own
// login; nothing is written for someone whose address isn't known.
export default function TeamStep({ onContinue, onSaved }: StepProps) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { data: staff, error: loadError, refresh } = useRemoteData(listStaff, []);
  const [email, setEmail] = React.useState("");
  const [role, setRole] = React.useState<"employee" | "trainer">("trainer");
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [sentTo, setSentTo] = React.useState<string | null>(null);

  const inFlight = React.useRef(false);

  const send = async (): Promise<boolean> => {
    // Enter or Continue while an invitation is on its way must not send it twice.
    if (inFlight.current) return false;
    const address = email.trim();
    setSentTo(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      setError(t("onboarding.team.emailInvalid"));
      return false;
    }
    setError(null);
    inFlight.current = true;
    setSending(true);
    try {
      const sent = await inviteStaff({ email: address, role, customRoleId: null });
      setSentTo(sent.email);
      setEmail("");
      onSaved?.();
      refresh();
      return true;
    } catch (err) {
      setError(problemText(err, t("team.inviteFailed")));
      return false;
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  const others = (staff ?? []).filter((person) => person.userId !== user?.id);

  return (
    <div className="space-y-6 text-start">
      <form
        id={STEP_FORM_ID}
        noValidate
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          // An address typed but not sent yet is sent, rather than lost, on the way out.
          onContinue(email.trim() ? send : undefined);
        }}
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="ob-staff-email" className={labelClass}>{t("onboarding.team.email")}</label>
            <input
              id="ob-staff-email" type="email" dir="ltr" autoComplete="off" value={email} className={inputClass}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={Boolean(error)} aria-describedby={error ? "ob-staff-error" : "ob-staff-hint"}
            />
          </div>
          <div>
            <label htmlFor="ob-staff-role" className={labelClass}>{t("onboarding.team.role")}</label>
            <select id="ob-staff-role" value={role} onChange={(e) => setRole(e.target.value === "trainer" ? "trainer" : "employee")} className={`${inputClass} pe-9`}>
              <option value="trainer">{t("onboarding.team.trainer")}</option>
              <option value="employee">{t("onboarding.team.employee")}</option>
            </select>
          </div>
        </div>
        <FieldError id="ob-staff-error">{error}</FieldError>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={secondaryButton} disabled={sending || !email.trim()} onClick={() => void send()}>
            {sending ? t("team.inviting") : t("onboarding.team.send")}
          </button>
          <p className={hintClass} role="status">{sentTo ? t("team.inviteSent", { email: sentTo }) : ""}</p>
        </div>
        <p id="ob-staff-hint" className={hintClass}>{t("onboarding.team.hint")}</p>
      </form>

      {loadError && !staff ? (
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">{t("team.loadFailed")}</p>
      ) : others.length > 0 ? (
        <section aria-labelledby="ob-team-list">
          <h3 id="ob-team-list" className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">{t("onboarding.team.list")}</h3>
          <ul className="divide-y divide-gray-200 rounded-xl border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
            {others.map((person) => (
              <li key={person.userId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                <span className="min-w-0 break-words text-gray-900 dark:text-white" dir="auto">{person.name || person.email}</span>
                <span className="text-gray-600 dark:text-gray-400">
                  {person.customRoleName ?? t(`team.builtIn.${person.role}`)}
                  {person.pendingInvite && ` · ${t("team.invitedPending")}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
