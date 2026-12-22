import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { fetchBookingRules, saveBookingRules } from "../../api/bookingRules";
import { useRemoteData } from "../../hooks/useRemoteData";
import { parseBookingRules, parseRuleNumber, RULE_FIELDS, type BookingRules } from "../../utils/bookingRules";

// Settings > Business & tax: when customers can book, how late they can cancel, the
// waitlist, and what happens after missed classes. Admins only, as in the database.

type Draft = Record<keyof typeof RULE_FIELDS, string> & { waitlist: boolean };
type NumberField = keyof typeof RULE_FIELDS;

const toDraft = (rules: BookingRules): Draft => {
  const { waitlist, ...numbers } = rules;
  return { waitlist, ...(Object.fromEntries(Object.entries(numbers).map(([k, v]) => [k, String(v)])) as Record<NumberField, string>) };
};

export default function BookingRulesCard({ tenantId }: { tenantId: string }) {
  const { t } = useTranslation();
  const id = useId();
  const { data, error, refresh } = useRemoteData(() => fetchBookingRules(tenantId), [tenantId]);
  const [saved, setSaved] = useState<Draft>(() => toDraft(parseBookingRules(null)));
  const [draft, setDraft] = useState<Draft>(saved);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    setSaved(toDraft(data));
    setDraft(toDraft(data));
  }, [data]);

  const invalid = (Object.keys(RULE_FIELDS) as NumberField[]).filter((f) => parseRuleNumber(f, draft[f]) === null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const strikes = Number(draft.strikeLimit) > 0;

  const save = async () => {
    setSaving(true);
    try {
      const numbers = Object.fromEntries((Object.keys(RULE_FIELDS) as NumberField[]).map((f) => [f, Number(draft[f])])) as Record<NumberField, number>;
      const after = toDraft(await saveBookingRules({ waitlist: draft.waitlist, ...numbers }));
      setSaved(after);
      setDraft(after);
      toast.success(t("toasts.bookingRulesSaved"));
    } catch {
      toast.error(t("toasts.settingsUpdateFailed"));
    } finally {
      setSaving(false);
    }
  };

  const field = (name: NumberField) => {
    const { min, max } = RULE_FIELDS[name];
    const wrong = invalid.includes(name);
    return (
      <div>
        <label htmlFor={`${id}-${name}`} className="mb-1 block text-sm font-medium text-gray-900 dark:text-white">{t(`bookingRules.${name}.label`)}</label>
        <input
          id={`${id}-${name}`}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={draft[name]}
          disabled={saving || !data}
          aria-invalid={wrong}
          aria-describedby={`${id}-${name}-hint`}
          onChange={(e) => setDraft((d) => ({ ...d, [name]: e.target.value }))}
          className={`w-full rounded-xl border bg-white px-3 py-2 text-sm text-gray-900 focus:ring-2 focus:ring-sky-500 dark:bg-gray-700 dark:text-white ${
            wrong ? "border-red-500" : "border-gray-300 dark:border-gray-600"
          }`}
        />
        <p id={`${id}-${name}-hint`} className={`mt-1 text-xs ${wrong ? "text-red-700 dark:text-red-300" : "text-gray-600 dark:text-gray-400"}`}>
          {wrong ? t("bookingRules.range", { min, max }) : t(`bookingRules.${name}.hint`)}
        </p>
      </div>
    );
  };
  const heading = "text-sm font-semibold text-gray-900 dark:text-white";
  const grid = "mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3";

  return (
    <section className="card space-y-6 rounded-3xl p-6 text-start shadow-sm dark:border-gray-700 dark:bg-gray-800" aria-labelledby={`${id}-title`} data-testid="booking-rules">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h3 id={`${id}-title`} className="text-base font-semibold text-gray-900 dark:text-white">{t("bookingRules.title")}</h3>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t("bookingRules.subtitle")}</p>
        </div>
        <button
          type="button"
          className="shrink-0 rounded-xl bg-sky-700 px-4 py-2 text-sm font-medium text-white hover:bg-sky-800 disabled:opacity-50"
          onClick={() => void save()}
          disabled={saving || !data || !dirty || invalid.length > 0}
        >
          {saving ? t("gymConfig.saving") : t("bookingRules.save")}
        </button>
      </div>

      {error && !data ? (
        <div role="alert">
          <p className="text-sm text-red-700 dark:text-red-300">{t("bookingRules.loadFailed")}</p>
          <button type="button" className="mt-2 text-sm text-sky-700 hover:underline dark:text-sky-400" onClick={refresh}>{t("common.retry")}</button>
        </div>
      ) : (
        <>
          <div>
            <h4 className={heading}>{t("bookingRules.sections.booking")}</h4>
            <div className={grid}>{field("openDays")}{field("closeHours")}{field("perDay")}</div>
          </div>
          <div>
            <h4 className={heading}>{t("bookingRules.sections.waitlist")}</h4>
            <label className="mt-3 flex items-center gap-3 text-sm text-gray-900 dark:text-white">
              <input
                type="checkbox"
                checked={draft.waitlist}
                disabled={saving || !data}
                onChange={(e) => setDraft((d) => ({ ...d, waitlist: e.target.checked }))}
                className="h-5 w-5 rounded border-gray-300 text-sky-700 focus:ring-sky-500"
              />
              {t("bookingRules.waitlist")}
            </label>
            <div className={grid}>{draft.waitlist && field("waitlistMax")}{field("promoteHours")}</div>
          </div>
          <div>
            <h4 className={heading}>{t("bookingRules.sections.cancelling")}</h4>
            <div className={grid}>{field("cancelHours")}{field("strikeLimit")}</div>
            {strikes && <div className={grid}>{field("strikeDays")}{field("blockDays")}</div>}
          </div>
        </>
      )}
    </section>
  );
}
