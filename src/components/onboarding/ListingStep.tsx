import React from "react";
import { useTranslation } from "react-i18next";
import {
  EMPTY_MARKETPLACE_PROFILE,
  fetchMarketplaceProfile,
  saveMarketplaceProfile,
  validateMarketplaceProfile,
  type MarketplaceProfile,
} from "../../api/customers";
import { useGymConfig } from "../../contexts/gym-config-context";
import { useRemoteData } from "../../hooks/useRemoteData";
import { hintClass, inputClass, labelClass, STEP_FORM_ID, StepData, type StepProps } from "./shared";

// The essentials of the gym's listing in MTDRB Go; photos, prices and the rest are in
// Settings > Marketplace. Nothing is public until the box is ticked.
export default function ListingStep({ tenantId, onContinue }: StepProps) {
  const { t } = useTranslation();
  const { config } = useGymConfig();
  const { data, error, loading, refresh } = useRemoteData(
    async () => ({ profile: await fetchMarketplaceProfile(tenantId) }),
    [tenantId],
  );
  const [edits, setEdits] = React.useState<Partial<MarketplaceProfile>>({});
  const [problems, setProblems] = React.useState<string[]>([]);

  const profile: MarketplaceProfile = {
    ...(data?.profile ?? {
      ...EMPTY_MARKETPLACE_PROFILE,
      countryCode: config.country,
      currency: config.currency,
    }),
    ...edits,
  };
  const set = <K extends keyof MarketplaceProfile>(key: K, value: MarketplaceProfile[K]) =>
    setEdits((current) => ({ ...current, [key]: value }));

  const save = async () => {
    const found = validateMarketplaceProfile(profile);
    setProblems(found);
    if (found.length > 0) return false;
    // Opened and left alone: no empty listing is made.
    if (Object.keys(edits).length > 0) await saveMarketplaceProfile(tenantId, profile);
    return true;
  };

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
        <div>
          <label htmlFor="ob-listing-headline" className={labelClass}>{t("customers.marketplace.headline")}</label>
          <input
            id="ob-listing-headline" type="text" maxLength={120} className={inputClass}
            placeholder={t("customers.marketplace.headlinePlaceholder")}
            value={profile.headline} onChange={(e) => set("headline", e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="ob-listing-city" className={labelClass}>{t("customers.marketplace.city")}</label>
          <input id="ob-listing-city" type="text" maxLength={80} className={inputClass} value={profile.city} onChange={(e) => set("city", e.target.value)} />
        </div>
        <div>
          <label htmlFor="ob-listing-bio" className={labelClass}>{t("customers.marketplace.bio")}</label>
          <textarea id="ob-listing-bio" rows={4} maxLength={2000} className={inputClass} value={profile.bio} onChange={(e) => set("bio", e.target.value)} />
        </div>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={profile.published}
            onChange={(e) => set("published", e.target.checked)}
            className="mt-0.5 h-5 w-5 rounded border-gray-300 text-blue-600 focus:ring-blue-500 dark:border-gray-600"
          />
          <span>
            <span className="block text-sm font-medium text-gray-900 dark:text-white">{t("customers.marketplace.published")}</span>
            <span className={hintClass}>{t("onboarding.listing.publishHint")}</span>
          </span>
        </label>
        {problems.length > 0 && (
          <ul role="alert" className="space-y-1 text-sm text-red-600 dark:text-red-400">
            {problems.map((key) => (
              <li key={key}>{t(`customers.marketplace.errors.${key}`)}</li>
            ))}
          </ul>
        )}
        <p className={hintClass}>{t("onboarding.listing.more")}</p>
      </form>
    </StepData>
  );
}
