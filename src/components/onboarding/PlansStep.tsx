import React from "react";
import { useTranslation } from "react-i18next";
import { FiCheck } from "react-icons/fi";
import { useGymConfig } from "../../contexts/gym-config-context";
import { createPlansFromTemplates, fetchPlanSummaries } from "../../api/onboarding";
import { useRemoteData } from "../../hooks/useRemoteData";
import { formatMoney } from "../../utils/formatMoney";
import { getCurrencyDecimals } from "../../utils/invoiceMath";
import { openPlanTemplates, readPrice, type PlanTemplateId } from "../../utils/gymOnboarding";
import { FieldError, hintClass, inputClass, labelClass, STEP_FORM_ID, StepData, type StepProps } from "./shared";

// The first membership plans, from the three lengths gyms sell most. The price is the
// gym's own: a template left without one is not created.
export default function PlansStep({ tenantId, onContinue }: StepProps) {
  const { t, i18n } = useTranslation();
  const { config } = useGymConfig();
  const { data: plans, error, loading, refresh } = useRemoteData(() => fetchPlanSummaries(tenantId), [tenantId]);
  const [names, setNames] = React.useState<Partial<Record<PlanTemplateId, string>>>({});
  const [prices, setPrices] = React.useState<Partial<Record<PlanTemplateId, string>>>({});
  const [errors, setErrors] = React.useState<Partial<Record<PlanTemplateId, string>>>({});

  const decimals = getCurrencyDecimals(config.currency);
  const templates = openPlanTemplates(plans ?? []);
  const nameOf = (id: PlanTemplateId) => names[id] ?? t(`onboarding.plans.templates.${id}`);

  const save = async () => {
    const problems: typeof errors = {};
    const chosen: { id: PlanTemplateId; name: string; price: number }[] = [];
    for (const { id } of templates) {
      const price = readPrice(prices[id] ?? "", decimals);
      if (price === null) continue;
      if (Number.isNaN(price)) problems[id] = t("onboarding.plans.priceInvalid", { decimals });
      else if (!nameOf(id).trim()) problems[id] = t("onboarding.plans.nameRequired");
      else chosen.push({ id, name: nameOf(id), price });
    }
    setErrors(problems);
    if (Object.keys(problems).length > 0) return false;
    await createPlansFromTemplates(tenantId, chosen);
    return true;
  };

  return (
    <StepData
      loading={loading && !plans}
      error={Boolean(error) && !plans}
      errorText={t("onboarding.loadFailed")}
      retryText={t("onboarding.retry")}
      onRetry={refresh}
    >
      <form
        id={STEP_FORM_ID}
        noValidate
        className="space-y-6 text-start"
        onSubmit={(event) => {
          event.preventDefault();
          onContinue(save);
        }}
      >
        {plans && plans.length > 0 && (
          <section aria-labelledby="ob-plans-existing">
            <h3 id="ob-plans-existing" className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">{t("onboarding.plans.existing")}</h3>
            <ul className="space-y-1">
              {plans.map((plan) => (
                <li key={plan.id} className="flex items-center gap-2 text-sm text-gray-800 dark:text-gray-200">
                  <FiCheck className="h-4 w-4 shrink-0 text-green-600 dark:text-green-400" aria-hidden="true" />
                  <span dir="auto">{plan.name}</span>
                  <span className="text-gray-600 dark:text-gray-400">
                    {formatMoney(plan.price, config.currency, i18n.language)} · {t("onboarding.plans.days", { count: plan.duration })}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {templates.map(({ id, days }) => (
          <fieldset key={id} className="rounded-xl border border-gray-200 p-4 dark:border-gray-700">
            <legend className="px-2 text-sm font-semibold text-gray-900 dark:text-white">{t("onboarding.plans.days", { count: days })}</legend>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor={`ob-plan-name-${id}`} className={labelClass}>{t("onboarding.plans.name")}</label>
                <input
                  id={`ob-plan-name-${id}`} type="text" maxLength={80} className={inputClass} value={nameOf(id)}
                  onChange={(e) => { const value = e.target.value; setNames((current) => ({ ...current, [id]: value })); }}
                />
              </div>
              <div>
                <label htmlFor={`ob-plan-price-${id}`} className={labelClass}>{t("onboarding.plans.price", { currency: config.currency })}</label>
                <input
                  id={`ob-plan-price-${id}`} type="text" inputMode="decimal" dir="ltr" className={inputClass} value={prices[id] ?? ""}
                  onChange={(e) => { const value = e.target.value; setPrices((current) => ({ ...current, [id]: value })); }}
                  aria-invalid={Boolean(errors[id])} aria-describedby={errors[id] ? `ob-plan-error-${id}` : undefined}
                />
              </div>
            </div>
            <FieldError id={`ob-plan-error-${id}`}>{errors[id]}</FieldError>
          </fieldset>
        ))}
        <p className={hintClass}>{templates.length > 0 ? t("onboarding.plans.hint") : t("onboarding.plans.allSet")}</p>
      </form>
    </StepData>
  );
}
