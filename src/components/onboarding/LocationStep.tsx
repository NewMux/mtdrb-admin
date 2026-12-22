import React from "react";
import { useTranslation } from "react-i18next";
import type { BusinessHours } from "../../types";
import { fetchMainBranch, saveMainBranch } from "../../api/onboarding";
import { isLocationLimitError } from "../../api/locations";
import { useRemoteData } from "../../hooks/useRemoteData";
import { badHours, completeBusinessHours, startingBusinessHours, toggleDay, WEEK_DAYS, type WeekDay } from "../../utils/gymOnboarding";
import { FieldError, hintClass, inputClass, labelClass, secondaryButton, STEP_FORM_ID, StepData, type StepProps } from "./shared";

const timeClass =
  "min-h-[44px] rounded-lg border border-gray-300 bg-white px-2 py-1 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100";

// The gym's main location and its opening hours, saved as Branches saves them. Running
// the wizard again edits the same location rather than adding a second one.
export default function LocationStep({ tenantId, onContinue }: StepProps) {
  const { t } = useTranslation();
  const { data, error, loading, refresh } = useRemoteData(async () => ({ branch: await fetchMainBranch(tenantId) }), [tenantId]);
  const [form, setForm] = React.useState({ name: "", address: "", phone: "", email: "" });
  const [hours, setHours] = React.useState<BusinessHours>(startingBusinessHours);
  const [nameError, setNameError] = React.useState(false);
  const [emailError, setEmailError] = React.useState(false);
  const [wrongDays, setWrongDays] = React.useState<WeekDay[]>([]);
  const branch = data?.branch ?? null;

  React.useEffect(() => {
    if (!branch) return;
    setForm({ name: branch.name, address: branch.address ?? "", phone: branch.phone ?? "", email: branch.email ?? "" });
    setHours(completeBusinessHours(branch.business_hours));
  }, [branch]);

  const set = (field: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));

  const save = async () => {
    const wrong = badHours(hours);
    const badEmail = form.email.trim() !== "" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim());
    setWrongDays(wrong);
    setNameError(!form.name.trim());
    setEmailError(badEmail);
    if (!form.name.trim() || badEmail || wrong.length > 0) return false;
    try {
      await saveMainBranch(tenantId, branch?.id ?? null, { ...form, hours });
    } catch (err) {
      if (isLocationLimitError(err)) throw new Error(t("onboarding.location.limit"));
      throw err;
    }
    return true;
  };

  const firstOpen = WEEK_DAYS.find((day) => hours[day].is_open);

  return (
    <StepData
      loading={loading && !data}
      error={Boolean(error) && !data}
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
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div>
            <label htmlFor="ob-branch-name" className={labelClass}>{t("onboarding.location.name")}</label>
            <input
              id="ob-branch-name" type="text" required value={form.name} onChange={set("name")} className={inputClass}
              placeholder={t("onboarding.location.namePlaceholder")}
              aria-invalid={nameError} aria-describedby={nameError ? "ob-branch-name-error" : undefined}
            />
            <FieldError id="ob-branch-name-error">{nameError && t("onboarding.location.nameRequired")}</FieldError>
          </div>
          <div>
            <label htmlFor="ob-branch-phone" className={labelClass}>{t("onboarding.location.phone")}</label>
            <input id="ob-branch-phone" type="tel" dir="ltr" autoComplete="tel" value={form.phone} onChange={set("phone")} className={inputClass} />
          </div>
          <div className="md:col-span-2">
            <label htmlFor="ob-branch-email" className={labelClass}>{t("onboarding.location.email")}</label>
            <input
              id="ob-branch-email" type="email" dir="ltr" autoComplete="email" value={form.email} onChange={set("email")} className={inputClass}
              aria-invalid={emailError} aria-describedby={emailError ? "ob-branch-email-error" : undefined}
            />
            <FieldError id="ob-branch-email-error">{emailError && t("onboarding.location.emailInvalid")}</FieldError>
          </div>
          <div className="md:col-span-2">
            <label htmlFor="ob-branch-address" className={labelClass}>{t("onboarding.location.address")}</label>
            <textarea id="ob-branch-address" rows={2} autoComplete="street-address" value={form.address} onChange={set("address")} className={inputClass} />
          </div>
        </div>

        <fieldset className="border-t border-gray-200 pt-6 dark:border-gray-700">
          <legend className="sr-only">{t("onboarding.location.hours")}</legend>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-medium text-gray-900 dark:text-white">{t("onboarding.location.hours")}</h3>
              <p className={hintClass}>{t("onboarding.location.hoursHint")}</p>
            </div>
            {firstOpen && (
              <button
                type="button"
                className={secondaryButton}
                onClick={() =>
                  setHours((current) => {
                    const { open_time, close_time } = current[firstOpen];
                    const next = { ...current };
                    for (const day of WEEK_DAYS) if (next[day].is_open) next[day] = { is_open: true, open_time, close_time };
                    return next;
                  })
                }
              >
                {t("onboarding.location.copyHours", { day: t(`onboarding.days.${firstOpen}`) })}
              </button>
            )}
          </div>
          <ul className="space-y-2">
            {WEEK_DAYS.map((day) => {
              const value = hours[day];
              const name = t(`onboarding.days.${day}`);
              return (
                <li key={day} className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <label className="flex min-h-[44px] w-36 items-center gap-3 text-sm font-medium text-gray-800 dark:text-gray-200">
                    <input
                      type="checkbox"
                      checked={value.is_open}
                      onChange={(e) => {
                        const open = e.target.checked;
                        setHours((current) => ({ ...current, [day]: toggleDay(current[day], open) }));
                      }}
                      className="h-5 w-5 rounded border-gray-300 text-blue-600 focus:ring-blue-500 dark:border-gray-600"
                    />
                    {name}
                  </label>
                  {value.is_open ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="time" className={timeClass} value={value.open_time ?? ""}
                        aria-label={t("onboarding.location.opensOn", { day: name })}
                        onChange={(e) => { const time = e.target.value; setHours((c) => ({ ...c, [day]: { ...c[day], open_time: time } })); }}
                      />
                      <span className={hintClass}>{t("onboarding.location.to")}</span>
                      <input
                        type="time" className={timeClass} value={value.close_time ?? ""}
                        aria-label={t("onboarding.location.closesOn", { day: name })}
                        onChange={(e) => { const time = e.target.value; setHours((c) => ({ ...c, [day]: { ...c[day], close_time: time } })); }}
                      />
                    </div>
                  ) : (
                    <span className={hintClass}>{t("onboarding.location.closed")}</span>
                  )}
                  {wrongDays.includes(day) && <FieldError>{t("onboarding.location.hoursInvalid", { day: name })}</FieldError>}
                </li>
              );
            })}
          </ul>
        </fieldset>
      </form>
    </StepData>
  );
}
