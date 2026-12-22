import React from "react";
import { useTranslation } from "react-i18next";
import { FiUpload } from "react-icons/fi";
import { validateGymConfig, type ConfigErrors, type GymConfigInput } from "../../config/gymConfig";
import { saveGymDetails } from "../../api/onboarding";
import { LOGO_TYPES, logoProblem } from "../../utils/gymOnboarding";
import GymConfigForm from "../settings/GymConfigForm";
import { FieldError, hintClass, inputClass, labelClass, STEP_FORM_ID, type StepProps } from "./shared";

export interface GymStepInitial {
  name: string;
  language: string;
  config: GymConfigInput;
  hasLogo: boolean;
}

// The gym itself: its name, language, logo, region, tax and the details on invoices.
export default function GymStep({ tenantId, onContinue, initial }: StepProps & { initial: GymStepInitial }) {
  const { t, i18n } = useTranslation();
  const [name, setName] = React.useState(initial.name);
  const [language, setLanguage] = React.useState(initial.language);
  const [config, setConfig] = React.useState(initial.config);
  const [logo, setLogo] = React.useState<File | null>(null);
  const [logoError, setLogoError] = React.useState<ReturnType<typeof logoProblem>>(null);
  const [nameError, setNameError] = React.useState(false);
  const [configErrors, setConfigErrors] = React.useState<ConfigErrors>({});

  const save = async () => {
    const errors = validateGymConfig(config);
    setConfigErrors(errors);
    setNameError(!name.trim());
    if (!name.trim() || Object.keys(errors).length > 0) return false;
    await saveGymDetails(tenantId, { name: name.trim(), language, config, logo }, "location");
    return true;
  };

  const chooseLogo = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const problem = logoProblem(file);
    setLogoError(problem);
    if (!problem) setLogo(file);
  };

  return (
    <form
      id={STEP_FORM_ID}
      noValidate
      className="space-y-8 text-start"
      onSubmit={(event) => {
        event.preventDefault();
        onContinue(save);
      }}
    >
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <div>
          <label htmlFor="ob-gym-name" className={labelClass}>
            {t("onboarding.gym.name")}
          </label>
          <input
            id="ob-gym-name"
            type="text"
            required
            maxLength={120}
            autoComplete="organization"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={nameError}
            aria-describedby={nameError ? "ob-gym-name-error" : undefined}
            className={inputClass}
          />
          <FieldError id="ob-gym-name-error">{nameError && t("onboarding.gym.nameRequired")}</FieldError>
        </div>
        <div>
          <label htmlFor="ob-language" className={labelClass}>
            {t("onboarding.gym.language")}
          </label>
          <select
            id="ob-language"
            value={language}
            onChange={(e) => {
              setLanguage(e.target.value);
              void i18n.changeLanguage(e.target.value);
            }}
            className={`${inputClass} pe-9`}
          >
            <option value="en">{t("onboarding.gym.english")}</option>
            <option value="ar">{t("onboarding.gym.arabic")}</option>
          </select>
        </div>
      </div>

      <div>
        <p className={labelClass}>{t("onboarding.gym.logo")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <div className="rounded-xl focus-within:ring-2 focus-within:ring-blue-500">
            <label
              htmlFor="ob-logo"
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:hover:bg-gray-700"
            >
              <FiUpload className="h-4 w-4" aria-hidden="true" />
              {initial.hasLogo || logo ? t("onboarding.gym.replaceLogo") : t("onboarding.gym.chooseLogo")}
            </label>
            <input id="ob-logo" type="file" accept={LOGO_TYPES.join(",")} className="sr-only" onChange={chooseLogo} />
          </div>
          <p className={`${hintClass} min-w-0 break-words`} role="status">
            {logo ? t("onboarding.gym.logoChosen", { name: logo.name }) : initial.hasLogo ? t("onboarding.gym.hasLogo") : t("onboarding.gym.logoHint")}
          </p>
        </div>
        <FieldError>{logoError && t(`onboarding.gym.${logoError}`)}</FieldError>
      </div>

      <GymConfigForm value={config} onChange={setConfig} errors={configErrors} />
    </form>
  );
}
