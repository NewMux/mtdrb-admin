import React from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { useAuth } from "../../contexts/AuthContext";
import { useGymConfig } from "../../contexts/gym-config-context";
import { useRemoteData } from "../../hooks/useRemoteData";
import {
  EMPTY_MARKETPLACE_PROFILE,
  fetchMarketplaceProfile,
  saveMarketplaceProfile,
  splitList,
  validateMarketplaceProfile,
  type MarketplaceProfile,
} from "../../api/customers";

// Settings > Marketplace: how the gym appears in the MTDRB Go app's directory,
// where people search for gyms and personal trainers and ask to join. Only the
// admin may change it (the database refuses everyone else); the listing is shown
// only while the gym's subscription is active.

const inputClass =
  "w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 disabled:opacity-60 dark:border-gray-600 dark:bg-gray-900 dark:text-white";
const labelClass = "block text-sm font-medium text-gray-700 dark:text-gray-300";
const hintClass = "mt-1 text-xs text-gray-500 dark:text-gray-400";

export default function MarketplaceTab() {
  const { t } = useTranslation();
  const { tenantId, userMetadata } = useAuth();
  const { config } = useGymConfig();
  const isAdmin = userMetadata?.role === "admin";

  const { data, error, loading, refresh } = useRemoteData(
    async () => (tenantId ? fetchMarketplaceProfile(tenantId) : null),
    [tenantId],
  );

  const [form, setForm] = React.useState<MarketplaceProfile | null>(null);
  const [specialtiesText, setSpecialtiesText] = React.useState("");
  const [languagesText, setLanguagesText] = React.useState("");
  const [priceText, setPriceText] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [errors, setErrors] = React.useState<string[]>([]);

  // Start from the stored listing, or an empty one in the gym's own country and currency.
  React.useEffect(() => {
    if (loading) return;
    const base: MarketplaceProfile = data ?? {
      ...EMPTY_MARKETPLACE_PROFILE,
      countryCode: (config.country || "").toUpperCase(),
      currency: (config.currency || "").toUpperCase(),
    };
    setForm(base);
    setSpecialtiesText(base.specialties.join(", "));
    setLanguagesText(base.languages.join(", "));
    setPriceText(base.priceFrom === null ? "" : String(base.priceFrom));
  }, [data, loading, config.country, config.currency]);

  if (error && !form) {
    return (
      <div className="card rounded-3xl p-6 text-start dark:bg-gray-800">
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">
          {t("customers.marketplace.loadFailed")}
        </p>
        <button type="button" className="mt-3 text-sm text-sky-600 dark:text-sky-400 hover:underline" onClick={refresh}>
          {t("customers.marketplace.retry")}
        </button>
      </div>
    );
  }
  if (!form) return <p className="p-6 text-sm text-gray-500 dark:text-gray-400">…</p>;

  const set = <K extends keyof MarketplaceProfile>(key: K, value: MarketplaceProfile[K]) =>
    setForm((f) => (f ? { ...f, [key]: value } : f));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!tenantId || !form) return;
    const price = priceText.trim() === "" ? null : Number(priceText);
    const next: MarketplaceProfile = {
      ...form,
      countryCode: form.countryCode.trim().toUpperCase(),
      currency: form.currency.trim().toUpperCase(),
      specialties: splitList(specialtiesText, 12),
      languages: splitList(languagesText, 8),
      priceFrom: price,
    };
    const problems = validateMarketplaceProfile(next);
    setErrors(problems);
    if (problems.length > 0) return;
    setSaving(true);
    try {
      await saveMarketplaceProfile(tenantId, next);
      toast.success(t("toasts.marketplaceSaved"));
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("toasts.unknownError"));
    } finally {
      setSaving(false);
    }
  };

  const disabled = !isAdmin || saving;

  const checkbox = (key: "published" | "offersInPerson" | "offersOnline" | "showPlans" | "acceptingClients", label: string, hint?: string) => (
    <label className="flex items-start gap-3">
      <input
        type="checkbox"
        className="mt-0.5 h-4 w-4 rounded border-gray-300 text-sky-600 dark:border-gray-600"
        checked={form[key]}
        disabled={disabled}
        onChange={(e) => set(key, e.target.checked)}
      />
      <span>
        <span className="text-sm text-gray-900 dark:text-white">{label}</span>
        {hint && <span className={`block ${hintClass}`}>{hint}</span>}
      </span>
    </label>
  );

  return (
    <form onSubmit={submit} className="card space-y-6 rounded-3xl p-6 text-start shadow-sm dark:border-gray-700 dark:bg-gray-800" noValidate>
      <div>
        <h3 className="text-base font-semibold text-gray-900 dark:text-white">{t("customers.marketplace.title")}</h3>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t("customers.marketplace.subtitle")}</p>
        {!isAdmin && <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">{t("customers.marketplace.adminOnly")}</p>}
      </div>

      {checkbox("published", t("customers.marketplace.published"), t("customers.marketplace.publishedHint"))}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="md:col-span-2">
          <label htmlFor="mp-headline" className={labelClass}>{t("customers.marketplace.headline")}</label>
          <input id="mp-headline" className={`mt-1 ${inputClass}`} maxLength={120} disabled={disabled}
            placeholder={t("customers.marketplace.headlinePlaceholder")}
            value={form.headline} onChange={(e) => set("headline", e.target.value)} />
        </div>
        <div className="md:col-span-2">
          <label htmlFor="mp-bio" className={labelClass}>{t("customers.marketplace.bio")}</label>
          <textarea id="mp-bio" rows={4} className={`mt-1 ${inputClass}`} maxLength={2000} disabled={disabled}
            value={form.bio} onChange={(e) => set("bio", e.target.value)} />
        </div>
        <div>
          <label htmlFor="mp-city" className={labelClass}>{t("customers.marketplace.city")}</label>
          <input id="mp-city" className={`mt-1 ${inputClass}`} maxLength={80} disabled={disabled}
            value={form.city} onChange={(e) => set("city", e.target.value)} />
        </div>
        <div>
          <label htmlFor="mp-country" className={labelClass}>{t("customers.marketplace.country")}</label>
          <input id="mp-country" className={`mt-1 ${inputClass}`} maxLength={2} disabled={disabled} autoComplete="country"
            aria-describedby="mp-country-hint"
            value={form.countryCode} onChange={(e) => set("countryCode", e.target.value.toUpperCase())} />
          <p id="mp-country-hint" className={hintClass}>{t("customers.marketplace.countryHint")}</p>
        </div>
        <div>
          <label htmlFor="mp-specialties" className={labelClass}>{t("customers.marketplace.specialties")}</label>
          <input id="mp-specialties" className={`mt-1 ${inputClass}`} disabled={disabled} aria-describedby="mp-specialties-hint"
            value={specialtiesText} onChange={(e) => setSpecialtiesText(e.target.value)} />
          <p id="mp-specialties-hint" className={hintClass}>{t("customers.marketplace.specialtiesHint")}</p>
        </div>
        <div>
          <label htmlFor="mp-languages" className={labelClass}>{t("customers.marketplace.languages")}</label>
          <input id="mp-languages" className={`mt-1 ${inputClass}`} disabled={disabled} aria-describedby="mp-languages-hint"
            value={languagesText} onChange={(e) => setLanguagesText(e.target.value)} />
          <p id="mp-languages-hint" className={hintClass}>{t("customers.marketplace.languagesHint")}</p>
        </div>
        <div>
          <label htmlFor="mp-price" className={labelClass}>{t("customers.marketplace.priceFrom")}</label>
          <input id="mp-price" type="number" min={0} step="any" inputMode="decimal" className={`mt-1 ${inputClass}`} disabled={disabled}
            value={priceText} onChange={(e) => setPriceText(e.target.value)} />
        </div>
        <div>
          <label htmlFor="mp-currency" className={labelClass}>{t("customers.marketplace.currency")}</label>
          <input id="mp-currency" className={`mt-1 ${inputClass}`} maxLength={3} disabled={disabled}
            value={form.currency} onChange={(e) => set("currency", e.target.value.toUpperCase())} />
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {checkbox("offersInPerson", t("customers.marketplace.offersInPerson"))}
        {checkbox("offersOnline", t("customers.marketplace.offersOnline"))}
        {checkbox("showPlans", t("customers.marketplace.showPlans"))}
        {checkbox("acceptingClients", t("customers.marketplace.acceptingClients"))}
      </div>

      {errors.length > 0 && (
        <ul className="space-y-1 text-sm text-red-600 dark:text-red-400" role="alert">
          {errors.map((key) => (
            <li key={key}>{t(`customers.marketplace.errors.${key}`)}</li>
          ))}
        </ul>
      )}

      {isAdmin && (
        <button type="submit" disabled={saving}
          className="rounded-xl bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50">
          {saving ? t("customers.marketplace.saving") : t("customers.marketplace.save")}
        </button>
      )}
    </form>
  );
}
