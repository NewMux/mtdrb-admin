import { useTranslation } from "react-i18next";
import { countryName, currencyName, type RegionPreset } from "../../config/regions";
import { TRAINER_COUNTRIES, trainerCountry } from "../../utils/ensureGym";

const selectClass =
  "block w-full px-3 py-3 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent";

/** Where a personal trainer coaches: the six Gulf states MTDRB Go is offered in, and what choosing one sets (currency and time zone). On the sign-up form and /welcome. */
export default function TrainerCountryField({
  id,
  country,
  onChange,
  disabled,
  required,
}: {
  id: string;
  country: RegionPreset | null;
  onChange: (country: RegionPreset | null) => void;
  disabled?: boolean;
  /** Marks the label the way the sign-up form marks its required fields. */
  required?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
        {t("welcome.country")}
        {required ? " *" : ""}
      </label>
      <select
        id={id}
        className={selectClass}
        value={country?.code ?? ""}
        onChange={(e) => onChange(trainerCountry(e.target.value))}
        disabled={disabled}
      >
        <option value="">{t("welcome.countryChoose")}</option>
        {TRAINER_COUNTRIES.map((c) => (
          <option key={c.code} value={c.code}>
            {countryName(c.code, language)}
          </option>
        ))}
      </select>
      {country && (
        <p className="text-xs text-gray-600 dark:text-gray-400">
          {t("welcome.countryHint", {
            currencyName: currencyName(country.currency, language),
            currency: country.currency,
            timezone: country.timezone,
          })}
        </p>
      )}
    </div>
  );
}
