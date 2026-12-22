import { useTranslation } from "react-i18next";
import { CLASS_RULES, invalidClassRules, RULE_FIELDS, type ClassBookingRules } from "../../utils/bookingRules";
import { AppleInput, AppleSelect } from "../AppleStyleModal";

/** A class's own booking rules. An empty field follows the business's rule (Settings). */
export default function ClassBookingRulesFields({ value, onChange }: { value: ClassBookingRules; onChange: (value: ClassBookingRules) => void }) {
  const { t } = useTranslation();
  const wrong = invalidClassRules(value);
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2" data-testid="class-booking-rules">
      {CLASS_RULES.map((rule) => (
        <AppleInput
          key={rule}
          label={t(`bookingRules.${rule}.label`)}
          type="number"
          min={RULE_FIELDS[rule].min}
          max={RULE_FIELDS[rule].max}
          step={1}
          value={value[rule]}
          placeholder={t("bookingRules.asBusiness")}
          error={wrong.includes(rule) ? t("bookingRules.range", { min: RULE_FIELDS[rule].min, max: RULE_FIELDS[rule].max }) : undefined}
          onChange={(e) => onChange({ ...value, [rule]: e.target.value })}
        />
      ))}
      <AppleSelect label={t("bookingRules.waitlist")} value={value.waitlist} onChange={(e) => onChange({ ...value, waitlist: e.target.value as ClassBookingRules["waitlist"] })}>
        <option value="">{t("bookingRules.asBusiness")}</option>
        <option value="on">{t("common.yes")}</option>
        <option value="off">{t("common.no")}</option>
      </AppleSelect>
    </div>
  );
}
