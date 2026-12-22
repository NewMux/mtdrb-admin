import React from "react";
import { useTranslation } from "react-i18next";
import { fetchOnboardingMembers } from "../../api/onboarding";
import { useRemoteData } from "../../hooks/useRemoteData";
import MemberAppAccess from "../members/MemberAppAccess";
import { hintClass, inputClass, labelClass, PlainStepForm, StepData, type StepProps } from "./shared";

// Connecting members to MTDRB Go: a one-time code each, the same as on a member's page.
export default function AppStep({ tenantId, onContinue }: StepProps) {
  const { t } = useTranslation();
  const { data, error, loading, refresh } = useRemoteData(() => fetchOnboardingMembers(tenantId), [tenantId]);
  const [memberId, setMemberId] = React.useState("");
  const waiting = (data?.members ?? []).filter((member) => !member.connected);
  const chosen = waiting.find((member) => member.id === memberId);

  return (
    <div className="space-y-6 text-start">
      <PlainStepForm onContinue={onContinue} />
      <ol className="list-decimal space-y-2 ps-5 text-sm text-gray-800 dark:text-gray-200">
        <li>{t("onboarding.app.step1")}</li>
        <li>{t("onboarding.app.step2")}</li>
        <li>{t("onboarding.app.step3")}</li>
      </ol>
      <StepData
        loading={loading && !data}
        error={Boolean(error) && !data}
        errorText={t("onboarding.loadFailed")}
        retryText={t("onboarding.retry")}
        onRetry={refresh}
      >
        {waiting.length > 0 ? (
          <div className="space-y-4">
            <div>
              <label htmlFor="ob-app-member" className={labelClass}>{t("onboarding.app.pick")}</label>
              <select id="ob-app-member" className={`${inputClass} pe-9`} value={memberId} onChange={(e) => setMemberId(e.target.value)}>
                <option value="">{t("onboarding.app.pickPlaceholder")}</option>
                {waiting.map((member) => (
                  <option key={member.id} value={member.id}>{member.name}</option>
                ))}
              </select>
            </div>
            {chosen && <MemberAppAccess key={chosen.id} memberId={chosen.id} memberName={chosen.name} />}
          </div>
        ) : (
          <p className={hintClass}>{data && data.total > 0 ? t("onboarding.app.allConnected") : t("onboarding.app.noMembers")}</p>
        )}
        <p className={`${hintClass} mt-4`}>{t("onboarding.app.later")}</p>
      </StepData>
    </div>
  );
}
