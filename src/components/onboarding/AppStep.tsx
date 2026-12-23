import React from "react";
import { useTranslation } from "react-i18next";
import { fetchOnboardingMembers } from "../../api/onboarding";
import { useRemoteData } from "../../hooks/useRemoteData";
import InviteEveryone from "../members/InviteEveryone";
import MemberAppAccess from "../members/MemberAppAccess";
import { hintClass, inputClass, labelClass, PlainStepForm, StepData, type StepProps } from "./shared";

// Connecting members to MTDRB Go: one link for all of them, or an invite for one, the same
// as on the members' page and on a member's.
export default function AppStep({ tenantId, onContinue }: StepProps) {
  const { t } = useTranslation();
  const { data, error, loading, refresh } = useRemoteData(() => fetchOnboardingMembers(tenantId), [tenantId]);
  const [memberId, setMemberId] = React.useState("");
  const waiting = (data?.members ?? []).filter((member) => !member.connected);
  const chosen = waiting.find((member) => member.id === memberId);

  return (
    <div className="space-y-6 text-start">
      <PlainStepForm onContinue={onContinue} />
      <InviteEveryone alwaysOpen />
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
              <h2 className="mb-2 text-base font-semibold text-gray-900 dark:text-white">{t("onboarding.app.oneTitle")}</h2>
              <label htmlFor="ob-app-member" className={labelClass}>{t("onboarding.app.pick")}</label>
              <select id="ob-app-member" className={`${inputClass} pe-9`} value={memberId} onChange={(e) => setMemberId(e.target.value)}>
                <option value="">{t("onboarding.app.pickPlaceholder")}</option>
                {waiting.map((member) => (
                  <option key={member.id} value={member.id}>{member.name}</option>
                ))}
              </select>
            </div>
            {chosen && <MemberAppAccess key={chosen.id} memberId={chosen.id} memberName={chosen.name} phone={chosen.phone} />}
          </div>
        ) : (
          <p className={hintClass}>{data && data.total > 0 ? t("onboarding.app.allConnected") : t("onboarding.app.noMembers")}</p>
        )}
        <p className={`${hintClass} mt-4`}>{t("onboarding.app.later")}</p>
      </StepData>
    </div>
  );
}
