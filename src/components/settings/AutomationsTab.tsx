import { useEffect, useId, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import {
  automationErrorKey, AUTOMATION_WAYS, fetchAutomations, fetchDueCount, fillTemplate, MESSAGE_LIMIT, saveAutomation, unknownFields,
  type AutomationField, type AutomationRule, type AutomationSettings,
} from "../../api/automations";
import { useGymConfig } from "../../contexts/gym-config-context";
import { useRemoteData } from "../../hooks/useRemoteData";
import { getCurrencyDecimals } from "../../utils/invoiceMath";
import { daysPhrase, longDay } from "../../utils/reminderText";

// Settings > Automations: what the business sends at the same moment for everyone, how,
// and in which words. Admins only, as in the database, which also decides who is due.

const inputClass =
  "rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:ring-2 focus:ring-sky-500 disabled:opacity-60 dark:border-gray-600 dark:bg-gray-700 dark:text-white";
const mutedClass = "text-sm text-gray-600 dark:text-gray-400";
const errorClass = "text-xs text-red-700 dark:text-red-300";

export default function AutomationsTab() {
  const { t } = useTranslation();
  const { data, error, loading, refresh } = useRemoteData(fetchAutomations, []);
  const [settings, setSettings] = useState<AutomationSettings | null>(null);
  useEffect(() => { if (data) setSettings(data); }, [data]);

  if (!settings) {
    return error ? (
      <div role="alert" className="card rounded-3xl p-6 text-start dark:border-gray-700 dark:bg-gray-800">
        <p className="text-sm text-red-700 dark:text-red-300">{t("automations.loadFailed")}</p>
        <button type="button" className="mt-2 text-sm text-sky-700 hover:underline dark:text-sky-400" onClick={refresh}>{t("common.retry")}</button>
      </div>
    ) : (
      <p className={mutedClass} role="status">{loading ? t("common.loading") : ""}</p>
    );
  }

  return (
    <div className="space-y-5 text-start" data-testid="automations">
      <div className="card rounded-3xl p-6 dark:border-gray-700 dark:bg-gray-800">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white">{t("automations.title")}</h2>
        <p className={`mt-1 ${mutedClass}`}>{t("automations.subtitle")}</p>
        <p className={`mt-3 ${mutedClass}`}>{t("automations.consent")}{settings.optedOut > 0 && ` ${t("automations.optedOut", { count: settings.optedOut })}`}</p>
        {settings.paused && (
          <p role="status" className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-200">{t("automations.paused")}</p>
        )}
        <p className={`mt-3 ${mutedClass}`}>{t(settings.emailReady ? "automations.emailReady" : "automations.emailNotReady")}</p>
        <Link to="/dashboard/follow-ups" className="mt-3 inline-block text-sm font-medium text-sky-700 hover:underline dark:text-sky-400">{t("automations.openFollowUps")}</Link>
      </div>
      {settings.rules.map((rule) => <RuleCard key={rule.kind} rule={rule} onSaved={setSettings} />)}
    </div>
  );
}

type Draft = Pick<AutomationRule, "enabled" | "via" | "templateEn" | "templateAr"> & { days: string };
const toDraft = (r: AutomationRule): Draft => ({ enabled: r.enabled, via: r.via, templateEn: r.templateEn, templateAr: r.templateAr, days: String(r.offsetDays) });

function RuleCard({ rule, onSaved }: { rule: AutomationRule; onSaved: (settings: AutomationSettings) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const saved = useMemo(() => toDraft(rule), [rule]);
  const [draft, setDraft] = useState<Draft>(saved);
  const [saving, setSaving] = useState(false);
  const [due, setDue] = useState<number | null>(null);
  useEffect(() => setDraft(saved), [saved]);
  const patch = (next: Partial<Draft>) => setDraft((d) => ({ ...d, ...next }));

  const days = /^\d{1,3}$/.test(draft.days.trim()) ? Number(draft.days) : null;
  const daysWrong = days === null || days < rule.minDays || days > rule.maxDays;
  const unknown = { en: unknownFields(draft.templateEn, rule.fields), ar: unknownFields(draft.templateAr, rule.fields) };
  const tooLong = draft.templateEn.length > MESSAGE_LIMIT || draft.templateAr.length > MESSAGE_LIMIT;
  const invalid = daysWrong || draft.via.length === 0 || unknown.en.length > 0 || unknown.ar.length > 0 || tooLong;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  // Before turning one on: how many people would hear from it straight away.
  const ask = draft.enabled && !daysWrong && (!rule.enabled || days !== rule.offsetDays);
  useEffect(() => {
    setDue(null);
    if (!ask || days === null) return;
    let live = true;
    const timer = window.setTimeout(() => {
      fetchDueCount(rule.kind, days).then((n) => { if (live) setDue(n); }).catch(() => undefined);
    }, 300);
    return () => { live = false; window.clearTimeout(timer); };
  }, [ask, days, rule.kind]);

  const save = async () => {
    if (days === null) return;
    setSaving(true);
    try {
      onSaved(await saveAutomation({
        kind: rule.kind, enabled: draft.enabled, offsetDays: days, via: draft.via, templateEn: draft.templateEn, templateAr: draft.templateAr,
      }));
      toast.success(t("toasts.automationSaved"));
    } catch (err) {
      toast.error(t(`automations.errors.${automationErrorKey(err)}`));
    } finally {
      setSaving(false);
    }
  };

  const title = t(`automations.kinds.${rule.kind}.title`);
  return (
    <section aria-labelledby={`${id}-title`} className="card space-y-4 rounded-3xl p-6 dark:border-gray-700 dark:bg-gray-800" data-testid={`automation-${rule.kind}`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <h3 id={`${id}-title`} className="text-base font-semibold text-gray-900 dark:text-white">{title}</h3>
          <p className={`mt-1 ${mutedClass}`}>{t(`automations.kinds.${rule.kind}.hint`)}</p>
          {rule.sent > 0 && <p className={`mt-1 ${mutedClass}`}>{t("automations.sent", { count: rule.sent })}</p>}
        </div>
        <label className="flex shrink-0 items-center gap-2 text-sm font-medium text-gray-900 dark:text-white">
          <input
            type="checkbox" role="switch" checked={draft.enabled} disabled={saving} aria-label={t("automations.turnOn", { name: title })}
            onChange={(e) => patch({ enabled: e.target.checked })}
            className="h-6 w-6 rounded border-gray-300 text-sky-700 focus:ring-sky-500"
          />
          <span aria-hidden="true">{t(draft.enabled ? "automations.on" : "automations.off")}</span>
        </label>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-days`} className="mb-1 block text-sm font-medium text-gray-900 dark:text-white">{t(`automations.kinds.${rule.kind}.days`)}</label>
          <input
            id={`${id}-days`} type="number" inputMode="numeric" min={rule.minDays} max={rule.maxDays} step={1} value={draft.days} disabled={saving}
            aria-invalid={daysWrong} aria-describedby={daysWrong ? `${id}-days-error` : undefined}
            onChange={(e) => patch({ days: e.target.value })} className={`w-28 ${inputClass}`}
          />
          {daysWrong && <p id={`${id}-days-error`} className={`mt-1 ${errorClass}`}>{t("bookingRules.range", { min: rule.minDays, max: rule.maxDays })}</p>}
        </div>
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-gray-900 dark:text-white">{t("automations.via")}</legend>
          <div className="space-y-2">
            {AUTOMATION_WAYS.map((way) => (
              <label key={way} className="flex items-start gap-2 text-sm text-gray-900 dark:text-white">
                <input
                  type="checkbox" checked={draft.via.includes(way)} disabled={saving}
                  onChange={(e) => patch({ via: AUTOMATION_WAYS.filter((w) => (w === way ? e.target.checked : draft.via.includes(w))) })}
                  className="mt-0.5 h-5 w-5 rounded border-gray-300 text-sky-700 focus:ring-sky-500"
                />
                <span>{t(`automations.ways.${way}`)}</span>
              </label>
            ))}
          </div>
          {draft.via.length === 0 && <p className={`mt-1 ${errorClass}`}>{t("automations.errors.via")}</p>}
        </fieldset>
      </div>

      <details>
        <summary className="cursor-pointer rounded text-sm font-medium text-sky-700 dark:text-sky-400">{t("automations.message")}</summary>
        <div className="mt-3 space-y-3">
          <p className={mutedClass}>
            {t("automations.fieldsHint")}{" "}
            {rule.fields.map((f, i) => (
              <span key={f}>{i > 0 && " · "}<code dir="ltr" className="text-gray-900 dark:text-white">{`{${f}}`}</code> {t(`automations.fields.${f}`)}</span>
            ))}
          </p>
          <div className="grid gap-4 lg:grid-cols-2">
            <Template lang="en" value={draft.templateEn} fallback={rule.defaultEn} unknown={unknown.en} rule={rule} days={days ?? rule.offsetDays} disabled={saving} onChange={(templateEn) => patch({ templateEn })} />
            <Template lang="ar" value={draft.templateAr} fallback={rule.defaultAr} unknown={unknown.ar} rule={rule} days={days ?? rule.offsetDays} disabled={saving} onChange={(templateAr) => patch({ templateAr })} />
          </div>
        </div>
      </details>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button" onClick={() => void save()} disabled={saving || !dirty || invalid} aria-label={t("automations.saveNamed", { name: title })}
          className="rounded-xl bg-sky-700 px-4 py-2 text-sm font-medium text-white hover:bg-sky-800 disabled:opacity-50"
        >
          {saving ? t("gymConfig.saving") : t("automations.save")}
        </button>
        <p role="status" className={mutedClass}>{due !== null ? t("automations.due", { count: due }) : ""}</p>
      </div>
    </section>
  );
}

function Template({ lang, value, fallback, unknown, rule, days, disabled, onChange }: {
  lang: "en" | "ar"; value: string; fallback: string; unknown: string[]; rule: AutomationRule; days: number; disabled: boolean; onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { config } = useGymConfig();
  const dir = lang === "ar" ? "rtl" : "ltr";
  // The message as somebody would get it, with made-up but plausible values.
  const sample = useMemo((): Record<AutomationField, string> => {
    const away = rule.kind === "renewal" || rule.kind === "class_reminder" ? days : -days;
    return {
      first_name: lang === "ar" ? "سارة" : "Sara",
      gym: config.name || t("automations.sampleGym"),
      days: daysPhrase(days, lang),
      amount: `${(25).toFixed(getCurrencyDecimals(config.currency))} ${config.currency}`,
      date: longDay(new Date(Date.now() + away * 86_400_000), lang),
      class: lang === "ar" ? "يوغا" : "Yoga",
      time: "18:00",
    };
  }, [rule.kind, days, lang, config.name, config.currency, t]);
  const label = t(lang === "ar" ? "automations.arabic" : "automations.english");
  return (
    <div>
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <label htmlFor={`${id}-text`} className="text-sm font-medium text-gray-900 dark:text-white">{label}</label>
        {value !== fallback && (
          <button type="button" className="text-xs text-sky-700 hover:underline dark:text-sky-400" disabled={disabled} onClick={() => onChange(fallback)}>{t("automations.reset")}</button>
        )}
      </div>
      <textarea
        id={`${id}-text`} rows={4} dir={dir} lang={lang} value={value} maxLength={MESSAGE_LIMIT} disabled={disabled} aria-invalid={unknown.length > 0}
        aria-describedby={`${id}-help`} onChange={(e) => onChange(e.target.value)} className={`w-full ${inputClass}`}
      />
      <div id={`${id}-help`}>
        {unknown.length > 0 && <p className={errorClass}>{t("automations.unknownFields", { fields: unknown.map((f) => `{${f}}`).join(" ") })}</p>}
        <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">{t("automations.preview")}</p>
        <p dir={dir} lang={lang} className="mt-1 whitespace-pre-line rounded-xl bg-gray-100 p-3 text-sm text-gray-900 dark:bg-gray-900 dark:text-gray-100">{fillTemplate(value.trim() || fallback, sample)}</p>
      </div>
    </div>
  );
}
