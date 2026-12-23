import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { changePassword } from "../../api/changePassword";
import { fetchGymSettings } from "../../api/settings";
import { useAuth } from "../../contexts/AuthContext";
import { useCaptcha } from "../../hooks/useCaptcha";
import { showSuccess } from "../../hooks/useToast";
import { DEFAULT_PASSWORD_POLICY, validatePassword } from "../../utils/passwordPolicy";
import { problemText } from "../../utils/problem";
import { AppleInput } from "../AppleStyleModal";
import { SmartButton } from "../ui/DesignSystem";
import { UnifiedModal } from "../ui/UnifiedModal";
import Captcha from "./Captcha";

/** Anyone on the team changes their own password, once they have typed the one they use now. */
export default function ChangePasswordModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { user, tenantId } = useAuth();
  const [policy, setPolicy] = useState(DEFAULT_PASSWORD_POLICY);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [errors, setErrors] = useState<{ current?: string; next?: string; again?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const captcha = useCaptcha();

  // The business may ask for more than the platform does.
  useEffect(() => {
    if (!tenantId) return;
    void fetchGymSettings(tenantId).then(({ data }) => {
      const security = (data?.metadata as { security?: { min_password_length?: number; require_special_chars?: boolean } } | null)?.security;
      setPolicy({
        minLength: security?.min_password_length ?? DEFAULT_PASSWORD_POLICY.minLength,
        requireSpecialChars: security?.require_special_chars ?? DEFAULT_PASSWORD_POLICY.requireSpecialChars,
      });
    });
  }, [tenantId]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user?.email || busy) return;
    const found = {
      current: current ? undefined : t("settings.currentPasswordPlaceholder"),
      next: validatePassword(next, policy) ?? (next === current ? t("settings.passwordSame") : undefined),
      again: next === again ? undefined : t("settings.passwordMismatch"),
    };
    setErrors(found);
    if (found.current || found.next || found.again) return;
    setBusy(true);
    try {
      if ((await changePassword(user.email, current, next, captcha.token)) === "wrong") setErrors({ current: t("settings.passwordWrong") });
      else {
        showSuccess(t("settings.passwordUpdated"));
        onClose();
        return;
      }
    } catch (error) {
      setErrors({ form: problemText(error, t("settings.passwordUpdateFailed")) });
    }
    captcha.reset();
    setBusy(false);
  };

  const field = (label: string, value: string, set: (v: string) => void, error: string | undefined, autoComplete: string) => (
    <AppleInput label={label} type="password" value={value} onChange={(e) => set(e.target.value)} error={error} autoComplete={autoComplete} required />
  );
  return (
    <UnifiedModal
      isOpen
      onClose={() => !busy && onClose()}
      title={t("settings.changePassword")}
      maxWidth="md"
      footer={
        <>
          <SmartButton variant="secondary" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </SmartButton>
          <SmartButton type="submit" form="change-password" loading={busy} disabled={busy || captcha.pending}>
            {t("settings.changePassword")}
          </SmartButton>
        </>
      }
    >
      <form id="change-password" onSubmit={(e) => void save(e)} noValidate className="space-y-4">
        {errors.form && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {errors.form}
          </p>
        )}
        {/* Tells a password manager whose password this is. */}
        <input type="text" autoComplete="username" value={user?.email ?? ""} readOnly hidden aria-hidden="true" />
        {field(t("settings.currentPassword"), current, setCurrent, errors.current, "current-password")}
        {field(t("settings.newPassword"), next, setNext, errors.next, "new-password")}
        {field(t("settings.confirmPassword"), again, setAgain, errors.again, "new-password")}
        <Captcha captcha={captcha} />
      </form>
    </UnifiedModal>
  );
}
