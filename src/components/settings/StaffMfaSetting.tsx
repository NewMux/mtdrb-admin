import React, { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { fetchStaffMfaRequired, sessionHasMfa, setStaffMfaRequired } from "../../api/staffMfa";
import MfaGate from "../auth/MfaGate";
import { staffMfaCopy } from "../auth/mfaCopy";
import { SmartModal } from "../ui/SmartModal";

/**
 * Settings -> Security: ask everyone on the team for a code. It saves at once, not with
 * the section's Save button, because the admin has to prove their own authenticator works
 * first: otherwise turning it on would lock them out.
 */
export default function StaffMfaSetting({ tenantId }: { tenantId: string }) {
  const { t } = useTranslation();
  const [required, setRequired] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setRequired(await fetchStaffMfaRequired(tenantId));
    } catch {
      setFailed(true);
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (next: boolean) => {
    setSaving(true);
    try {
      await setStaffMfaRequired(next);
      setRequired(next);
      toast.success(t(next ? "toasts.staffMfaOn" : "toasts.staffMfaOff"));
    } catch {
      toast.error(t("toasts.staffMfaFailed"));
    } finally {
      setSaving(false);
    }
  };

  const toggle = async () => {
    if (required === null) return;
    setSaving(true);
    try {
      if (await sessionHasMfa()) await save(!required);
      else setVerifying(true);
    } catch {
      toast.error(t("toasts.staffMfaFailed"));
    } finally {
      setSaving(false);
    }
  };

  const copy = staffMfaCopy(t);
  return (
    <div className="flex items-center justify-between gap-4 p-4 rounded-xl bg-gray-50 dark:bg-gray-700/50">
      <div className="text-start">
        <h4 id="staff-mfa-title" className="text-sm font-medium text-gray-900 dark:text-white">
          {t("settings.staffMfa.title")}
        </h4>
        <p id="staff-mfa-desc" className="text-xs text-gray-600 dark:text-gray-300 mt-1">
          {t("settings.staffMfa.desc")}
        </p>
        <p className="text-xs text-gray-600 dark:text-gray-300 mt-1">{t("settings.staffMfa.lostPhone")}</p>
        {failed && (
          <p role="alert" className="text-xs text-red-700 dark:text-red-300 mt-1">
            {t("settings.staffMfa.loadFailed")}{" "}
            <button type="button" className="underline font-medium" onClick={() => void load()}>
              {t("settings.staffMfa.retry")}
            </button>
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={required === true}
        aria-labelledby="staff-mfa-title"
        aria-describedby="staff-mfa-desc"
        disabled={required === null || saving}
        onClick={() => void toggle()}
        className={`shrink-0 w-12 h-6 rounded-full transition-colors duration-200 flex items-center px-1 disabled:opacity-60 ${
          required ? "bg-accent justify-end" : "bg-gray-400 dark:bg-gray-500 justify-start"
        }`}
      >
        <span className={`w-4 h-4 rounded-full ${required ? "bg-on-accent" : "bg-white"}`} />
      </button>

      <SmartModal isOpen={verifying} onClose={() => setVerifying(false)} title={copy.title} size="sm">
        <p className="text-sm text-gray-600 dark:text-gray-300 text-start">{t("settings.staffMfa.verifyFirst")}</p>
        <MfaGate
          copy={copy}
          onCancel={() => setVerifying(false)}
          onVerified={async () => {
            setVerifying(false);
            await save(!required);
          }}
        />
      </SmartModal>
    </div>
  );
}
