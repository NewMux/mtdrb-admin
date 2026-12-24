import React from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { useAuth } from "../../contexts/AuthContext";
import { useGymConfig } from "../../contexts/gym-config-context";
import { Link } from "react-router-dom";
import { useAppSwitches } from "../../hooks/useAppSwitches";
import { useRemoteData } from "../../hooks/useRemoteData";
import { fetchListingNotice } from "../../api/notices";
import {
  EMPTY_MARKETPLACE_PROFILE,
  fetchMarketplaceProfile,
  fetchMarketplaceRatings,
  marketplacePhotoProblem,
  marketplacePhotoUrl,
  removeMarketplacePhoto,
  saveMarketplaceProfile,
  splitList,
  uploadMarketplacePhoto,
  validateMarketplaceProfile,
  type MarketplacePhotoKind,
  type MarketplaceProfile,
  type MarketplaceRatings,
} from "../../api/customers";
import { problemText } from "../../utils/problem";
import { COVER_LONGEST, LOGO_LONGEST, shrinkPhoto } from "../../utils/shrinkPhoto";
import { listed } from "../../utils/listText";

// Settings > Marketplace: how the gym appears in the MTDRB Go app's directory,
// where people search for gyms and personal trainers and ask to join. Only the
// admin may change it (the database refuses everyone else); the listing is shown
// only while the gym's subscription is active.

const inputClass =
  "w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 disabled:opacity-60 dark:border-gray-600 dark:bg-gray-900 dark:text-white";
const labelClass = "block text-sm font-medium text-gray-700 dark:text-gray-300";
const hintClass = "mt-1 text-xs text-gray-500 dark:text-gray-400";

export default function MarketplaceTab({ onSaved }: { onSaved?: () => void }) {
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
  const [uploading, setUploading] = React.useState<MarketplacePhotoKind | null>(null);
  const [photoError, setPhotoError] = React.useState<string | null>(null);
  // The photos as stored, so the ones replaced or removed can be deleted after a save.
  const stored = React.useRef<{ cover: string | null; logo: string | null }>({ cover: null, logo: null });
  const notice = useRemoteData(fetchListingNotice, [tenantId]);
  const marketplacePaused = useAppSwitches()?.marketplace === false;
  const ratings = useRemoteData(async () => (isAdmin ? fetchMarketplaceRatings() : null), [isAdmin, tenantId]);

  // Start from the stored listing, or an empty one in the gym's own country and currency.
  React.useEffect(() => {
    if (loading) return;
    const base: MarketplaceProfile = data ?? {
      ...EMPTY_MARKETPLACE_PROFILE,
      countryCode: (config.country || "").toUpperCase(),
      currency: (config.currency || "").toUpperCase(),
    };
    stored.current = { cover: base.coverPath, logo: base.logoPath };
    setForm(base);
    setSpecialtiesText(listed(base.specialties));
    setLanguagesText(listed(base.languages));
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
      if (stored.current.cover !== next.coverPath) void removeMarketplacePhoto(stored.current.cover);
      if (stored.current.logo !== next.logoPath) void removeMarketplacePhoto(stored.current.logo);
      toast.success(t("toasts.marketplaceSaved"));
      refresh();
      onSaved?.();
    } catch (e) {
      toast.error(problemText(e, t("accessControl.failed")));
    } finally {
      setSaving(false);
    }
  };

  const disabled = !isAdmin || saving;

  const onPhoto = (kind: MarketplacePhotoKind) => async (event: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0];
    event.target.value = "";
    if (!chosen || !tenantId) return;
    setUploading(kind);
    try {
      const file = await shrinkPhoto(chosen, kind === "cover" ? COVER_LONGEST : LOGO_LONGEST);
      const problem = marketplacePhotoProblem(file);
      setPhotoError(problem);
      if (problem) return;
      const path = await uploadMarketplacePhoto(tenantId, kind, file);
      set(kind === "cover" ? "coverPath" : "logoPath", path);
    } catch {
      toast.error(t("toasts.marketplacePhotoFailed"));
    } finally {
      setUploading(null);
    }
  };

  const coverUrl = marketplacePhotoUrl(form.coverPath);
  const logoUrl = marketplacePhotoUrl(form.logoPath);
  const previewName = config.business?.legalName?.trim() || t("customers.marketplace.previewName");
  const photoButton = (kind: MarketplacePhotoKind, hasPhoto: boolean) => (
    <div className="flex flex-wrap items-center gap-2">
      <div className="rounded-xl focus-within:ring-2 focus-within:ring-sky-500">
        <label
          htmlFor={`mp-${kind}`}
          className={`inline-block rounded-xl border border-gray-300 px-3 py-2 text-sm font-medium text-gray-800 dark:border-gray-600 dark:text-gray-100 ${disabled || uploading ? "opacity-60" : "cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700"}`}
        >
          {uploading === kind ? t("customers.marketplace.uploading") : t(kind === "cover" ? "customers.marketplace.uploadCover" : "customers.marketplace.uploadLogo")}
        </label>
        <input
          id={`mp-${kind}`}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          disabled={disabled || uploading !== null}
          onChange={onPhoto(kind)}
        />
      </div>
      {hasPhoto && (
        <button
          type="button"
          disabled={disabled}
          className="rounded-xl px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 disabled:opacity-60 dark:text-red-400 dark:hover:bg-red-950"
          onClick={() => set(kind === "cover" ? "coverPath" : "logoPath", null)}
        >
          {t(kind === "cover" ? "customers.marketplace.removeCover" : "customers.marketplace.removeLogo")}
        </button>
      )}
    </div>
  );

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

      {notice.data ? (
        <div role="status" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 dark:border-red-900/40 dark:bg-red-950 dark:text-red-100">
          <p className="font-semibold">{t("customers.marketplace.hiddenTitle")}</p>
          <p className="mt-1 whitespace-pre-wrap break-words">{notice.data.reason}</p>
          <p className="mt-2">
            {t("customers.marketplace.hiddenHelp")}{" "}
            <Link to="/support" className="font-medium underline">
              {t("customers.marketplace.hiddenSupport")}
            </Link>
          </p>
        </div>
      ) : marketplacePaused ? (
        <p role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-200">
          {t("customers.marketplace.paused")}
        </p>
      ) : null}

      {checkbox("published", t("customers.marketplace.published"), t("customers.marketplace.publishedHint"))}

      <section aria-labelledby="mp-looks" className="grid gap-6 md:grid-cols-2">
        <div>
          <h4 id="mp-looks" className="text-sm font-semibold text-gray-900 dark:text-white">{t("customers.marketplace.looks")}</h4>
          <p className={hintClass}>{t("customers.marketplace.looksHint")}</p>
          <div className="mt-3 max-w-sm overflow-hidden rounded-2xl bg-white shadow-md ring-1 ring-gray-200" data-testid="marketplace-preview">
            <div className="relative h-40 bg-slate-800">
              {coverUrl ? (
                <img src={coverUrl} alt={t("customers.marketplace.coverPhoto")} className="h-full w-full object-cover" />
              ) : (
                <p className="flex h-full items-center justify-center px-6 text-center text-xs text-slate-200">{t("customers.marketplace.noCover")}</p>
              )}
              {form.offer.trim() && (
                <span className="absolute start-3 top-3 max-w-[85%] truncate rounded-lg bg-orange-700 px-2 py-1 text-xs font-bold text-white">{form.offer.trim()}</span>
              )}
              <div className="absolute -bottom-6 start-4 flex h-12 w-12 items-center justify-center overflow-hidden rounded-xl bg-white p-0.5 shadow">
                {logoUrl ? (
                  <img src={logoUrl} alt={t("customers.marketplace.logo")} className="h-full w-full rounded-lg object-cover" />
                ) : (
                  <span className="text-sm font-bold text-sky-700">{previewName.slice(0, 2).toUpperCase()}</span>
                )}
              </div>
            </div>
            <div className="px-4 pb-4 pt-8">
              <p className="truncate font-semibold text-gray-900">{previewName}</p>
              {form.headline.trim() && <p className="truncate text-sm text-gray-600">{form.headline.trim()}</p>}
              <p className="mt-1 text-xs font-medium text-gray-600">{[t("customers.marketplace.previewKind"), form.city.trim()].filter(Boolean).join(" · ")}</p>
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <div>
            <p className={labelClass}>{t("customers.marketplace.coverPhoto")}</p>
            <p className={`${hintClass} mb-2`}>{t("customers.marketplace.coverHint")}</p>
            {photoButton("cover", Boolean(form.coverPath))}
          </div>
          <div>
            <p className={labelClass}>{t("customers.marketplace.logo")}</p>
            <p className={`${hintClass} mb-2`}>{t("customers.marketplace.logoHint")}</p>
            {photoButton("logo", Boolean(form.logoPath))}
          </div>
          {photoError && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{t(`customers.marketplace.${photoError}`)}</p>}
          <p className={hintClass}>{t("customers.marketplace.photosSaveNote")}</p>
          <div>
            <label htmlFor="mp-offer" className={labelClass}>{t("customers.marketplace.offer")}</label>
            <input id="mp-offer" className={`mt-1 ${inputClass}`} maxLength={60} disabled={disabled} aria-describedby="mp-offer-hint"
              placeholder={t("customers.marketplace.offerPlaceholder")}
              value={form.offer} onChange={(e) => set("offer", e.target.value)} />
            <p id="mp-offer-hint" className={hintClass}>{t("customers.marketplace.offerHint")}</p>
          </div>
        </div>
      </section>

      {isAdmin && <RatingsSummary ratings={ratings.data} failed={Boolean(ratings.error)} />}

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

function RatingsSummary({ ratings, failed }: { ratings: MarketplaceRatings | null | undefined; failed: boolean }) {
  const { t } = useTranslation();
  if (failed) return <p className="text-sm text-gray-600 dark:text-gray-400">{t("customers.marketplace.ratingsFailed")}</p>;
  if (!ratings) return null;
  const top = Math.max(1, ...(ratings.byStars ?? [0]));
  return (
    <section aria-labelledby="mp-ratings" className="rounded-2xl border border-gray-200 p-4 dark:border-gray-700">
      <h4 id="mp-ratings" className="text-sm font-semibold text-gray-900 dark:text-white">{t("customers.marketplace.ratingsTitle")}</h4>
      {ratings.average !== null ? (
        <div className="mt-3 grid gap-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
          <div>
            <p className="text-3xl font-bold text-gray-900 dark:text-white">
              <span aria-hidden="true" className="text-amber-500">★ </span>
              {t("customers.marketplace.ratingsAverage", { average: ratings.average.toFixed(1) })}
            </p>
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("customers.marketplace.ratingsFrom", { count: ratings.count })}</p>
          </div>
          {ratings.byStars && (
            <ul className="space-y-1">
              {ratings.byStars.map((n, i) => (
                <li key={i} className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-400">
                  <span className="w-16 shrink-0">{t("customers.marketplace.ratingsStars", { count: 5 - i })}</span>
                  <span className="h-2 flex-1 rounded-full bg-gray-200 dark:bg-gray-700">
                    <span className="block h-2 rounded-full bg-amber-500" style={{ width: `${Math.round((n / top) * 100)}%` }} />
                  </span>
                  <span className="w-8 shrink-0 text-end">{n}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
          {ratings.count > 0 ? t("customers.marketplace.ratingsNotEnough", { count: ratings.count }) : t("customers.marketplace.ratingsNone")}
        </p>
      )}
    </section>
  );
}
