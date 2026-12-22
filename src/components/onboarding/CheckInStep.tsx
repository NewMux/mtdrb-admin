import { useTranslation } from "react-i18next";
import { FiCreditCard, FiExternalLink, FiMonitor, FiSmartphone } from "react-icons/fi";
import { fetchOnboardingMembers } from "../../api/onboarding";
import { useRemoteData } from "../../hooks/useRemoteData";
import CredentialsPanel from "../attendance/CredentialsPanel";
import { hintClass, PlainStepForm, secondaryButton, StepData, type StepProps } from "./shared";

// How members get in: a QR code each, read on the front-desk screen, or cards and
// terminals. The first code can be made here; the screen opens in its own tab.
export default function CheckInStep({ tenantId, onContinue }: StepProps) {
  const { t } = useTranslation();
  const { data, error, loading, refresh } = useRemoteData(() => fetchOnboardingMembers(tenantId), [tenantId]);
  const ways = [
    { id: "qr", icon: FiSmartphone },
    { id: "kiosk", icon: FiMonitor },
    { id: "cards", icon: FiCreditCard },
  ] as const;

  return (
    <div className="space-y-6 text-start">
      <PlainStepForm onContinue={onContinue} />
      <ul className="grid gap-3 md:grid-cols-3">
        {ways.map(({ id, icon: Icon }) => (
          <li key={id} className="rounded-xl border border-gray-200 p-4 dark:border-gray-700">
            <Icon className="mb-2 h-5 w-5 text-blue-600 dark:text-blue-400" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{t(`onboarding.checkIn.${id}.title`)}</h3>
            <p className={`${hintClass} mt-1`}>{t(`onboarding.checkIn.${id}.body`)}</p>
          </li>
        ))}
      </ul>
      <a href="/dashboard/attendance/kiosk" target="_blank" rel="noreferrer" className={secondaryButton}>
        <FiExternalLink className="h-4 w-4" aria-hidden="true" />
        {t("onboarding.checkIn.openScreen")}
        <span className="sr-only">{t("billingTab.opensInNewTab")}</span>
      </a>
      <StepData
        loading={loading && !data}
        error={Boolean(error) && !data}
        errorText={t("onboarding.loadFailed")}
        retryText={t("onboarding.retry")}
        onRetry={refresh}
      >
        {data && data.members.length > 0 ? (
          <CredentialsPanel members={data.members} />
        ) : (
          <p className={hintClass}>{t("onboarding.checkIn.noMembers")}</p>
        )}
      </StepData>
    </div>
  );
}
