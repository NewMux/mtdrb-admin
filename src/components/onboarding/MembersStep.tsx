import React from "react";
import { useTranslation } from "react-i18next";
import { FiUpload } from "react-icons/fi";
import { fetchOnboardingMembers } from "../../api/onboarding";
import { useRemoteData } from "../../hooks/useRemoteData";
import ImportMembersModal from "../members/modals/ImportMembersModal";
import { hintClass, PlainStepForm, secondaryButton, StepData, type StepProps } from "./shared";

// Bringing the gym's list in: the same import as the Members page.
export default function MembersStep({ tenantId, onContinue }: StepProps) {
  const { t } = useTranslation();
  const [importing, setImporting] = React.useState(false);
  const { data, error, loading, refresh } = useRemoteData(() => fetchOnboardingMembers(tenantId), [tenantId]);

  return (
    <div className="space-y-6 text-start">
      <PlainStepForm onContinue={onContinue} />
      <StepData
        loading={loading && !data}
        error={Boolean(error) && !data}
        errorText={t("onboarding.loadFailed")}
        retryText={t("onboarding.retry")}
        onRetry={refresh}
      >
        <p className="text-base font-medium text-gray-900 dark:text-white" role="status">
          {data && data.total > 0 ? t("onboarding.members.count", { count: data.total }) : t("onboarding.members.none")}
        </p>
        <p className={`${hintClass} mt-2`}>{t("onboarding.members.hint")}</p>
        <button type="button" className={`${secondaryButton} mt-4`} onClick={() => setImporting(true)}>
          <FiUpload className="h-4 w-4" aria-hidden="true" />
          {t("onboarding.members.import")}
        </button>
        <p className={`${hintClass} mt-4`}>{t("onboarding.members.byHand")}</p>
      </StepData>
      {importing && (
        <ImportMembersModal
          isOpen
          onClose={() => setImporting(false)}
          onSuccess={async () => {
            setImporting(false);
            refresh();
          }}
        />
      )}
    </div>
  );
}
