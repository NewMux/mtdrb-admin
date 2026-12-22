import React from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  FiArrowLeft,
  FiArrowRight,
  FiCheck,
  FiCreditCard,
  FiGlobe,
  FiHome,
  FiMapPin,
  FiSmartphone,
  FiTag,
  FiUserPlus,
  FiUsers,
} from "react-icons/fi";
import { supabase } from "../supabaseClient";
import { useAuth } from "../contexts/auth-context";
import { useSubscription } from "../contexts/SubscriptionContext";
import { PLATFORM_CONFIG_DEFAULTS, useGymConfig } from "../contexts/gym-config-context";
import { useBusinessKind } from "../hooks/useBusinessKind";
import { useRemoteData } from "../hooks/useRemoteData";
import { useRTL } from "../hooks/useRTL";
import { fetchGymSettings, type GymSettings } from "../api/settings";
import { completeOnboarding, saveOnboardingStep } from "../api/onboarding";
import { guessRegionFromTimezone } from "../config/regions";
import { applyRegionPreset, configToInput, resolveGymConfig, type GymConfigInput } from "../config/gymConfig";
import { contextSubscriptionToEntitlement, isSubscriptionEntitled } from "../utils/subscriptionEntitlement";
import { DEFAULT_GYM_NAME } from "../utils/ensureGym";
import {
  isGymOnboarded,
  isOnboardingStep,
  ONBOARDING_STEPS,
  savedOnboardingStep,
  type OnboardingStepId,
} from "../utils/gymOnboarding";
import { secondaryButton, STEP_FORM_ID, StepData } from "../components/onboarding/shared";
import GymStep, { type GymStepInitial } from "../components/onboarding/GymStep";
import LocationStep from "../components/onboarding/LocationStep";
import TeamStep from "../components/onboarding/TeamStep";
import PlansStep from "../components/onboarding/PlansStep";
import MembersStep from "../components/onboarding/MembersStep";
import CheckInStep from "../components/onboarding/CheckInStep";
import ListingStep from "../components/onboarding/ListingStep";
import AppStep from "../components/onboarding/AppStep";

const ICONS: Record<OnboardingStepId, React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>> = {
  gym: FiHome,
  location: FiMapPin,
  team: FiUserPlus,
  plans: FiTag,
  members: FiUsers,
  checkIn: FiCreditCard,
  listing: FiGlobe,
  app: FiSmartphone,
};

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

// A new gym starts from the platform defaults, or - when the platform sets no
// country - from the country the browser's timezone points to, so most owners
// only confirm the suggestion instead of filling the form in.
function startingConfig(row: GymSettings | null): GymConfigInput {
  const stored = resolveGymConfig(row, PLATFORM_CONFIG_DEFAULTS);
  const base = configToInput(stored);
  if (stored.configured || base.country) return base;
  const guess = guessRegionFromTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  return guess ? applyRegionPreset(base, guess) : base;
}

function Spinner() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 dark:bg-gray-900" aria-busy="true">
      <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-blue-600" />
    </div>
  );
}

// ===== GYM SET-UP WIZARD =====
// For the admin of a gym with an active plan. Every step saves as it is left and the gym
// remembers the next one, so it can be closed at any point and picked up by any admin.
// Whether it has been done is the gym's own record (utils/gymOnboarding.ts). A personal
// trainer's business needs none of it: create_trainer_workspace() set it up.
export default function Onboarding() {
  const { user, isLoading: authLoading, tenantId, userMetadata } = useAuth();
  const { isLoading: planLoading, subscription } = useSubscription();
  const { isTrainer } = useBusinessKind();

  if (authLoading || planLoading) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  // No business yet: the dashboard's own set-up decides what this account gets.
  if (!tenantId || isTrainer || userMetadata?.role !== "admin") return <Navigate to="/dashboard" replace />;
  if (!isSubscriptionEntitled(contextSubscriptionToEntitlement(subscription))) return <Navigate to="/subscribe" replace />;
  return <Wizard key={tenantId} tenantId={tenantId} signupGymName={text(user.user_metadata?.gym_name)} />;
}

function Wizard({ tenantId, signupGymName }: { tenantId: string; signupGymName: string }) {
  const { t, i18n } = useTranslation();
  const { isRTL } = useRTL();
  const { refresh: refreshGymConfig } = useGymConfig();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { data, error: loadError, loading, refresh } = useRemoteData(async () => {
    const [settings, tenant] = await Promise.all([
      fetchGymSettings(tenantId),
      supabase.from("tenants").select("name").eq("id", tenantId).maybeSingle(),
    ]);
    if (settings.error) throw settings.error;
    if (tenant.error) throw new Error(tenant.error.message);
    return { settings: settings.data, tenantName: text(tenant.data?.name) };
  }, [tenantId]);

  const [chosenStep, setChosenStep] = React.useState<OnboardingStepId | null>(null);
  const [furthest, setFurthest] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  // Something was typed on this step and not saved yet.
  const unsaved = React.useRef(false);
  const headingRef = React.useRef<HTMLHeadingElement>(null);

  const metadata = data?.settings?.metadata;
  const done = isGymOnboarded(metadata);
  // The checklist links to one step; an unfinished set-up can't be entered past where it is.
  const saved = savedOnboardingStep(metadata);
  const asked = params.get("step");
  const allowed =
    isOnboardingStep(asked) && (done || ONBOARDING_STEPS.indexOf(asked) <= ONBOARDING_STEPS.indexOf(saved));
  const step = chosenStep ?? (allowed ? asked : saved);
  const index = ONBOARDING_STEPS.indexOf(step);
  const reached = done ? ONBOARDING_STEPS.length - 1 : Math.max(furthest, index);
  const isLast = index === ONBOARDING_STEPS.length - 1;

  const goTo = (next: OnboardingStepId) => {
    setError("");
    unsaved.current = false;
    // Leaving the first step may have changed what the wizard was opened with.
    if (step === "gym") refresh();
    setFurthest(reached);
    setChosenStep(next);
  };

  /** Going anywhere but on (which saves) asks first when it would lose what was typed. */
  const mayLeave = () => !unsaved.current || window.confirm(t("onboarding.unsavedConfirm"));

  // A new step is announced and read from its top.
  React.useEffect(() => {
    if (chosenStep === null) return;
    window.scrollTo({ top: 0 });
    headingRef.current?.focus({ preventScroll: true });
  }, [chosenStep]);

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      console.error("Gym set-up:", err);
      const reason = err instanceof Error ? err.message : "";
      setError(reason ? t("onboarding.saveFailedBecause", { reason }) : t("onboarding.saveFailed"));
    } finally {
      setBusy(false);
    }
  };

  const finish = async (skipped: boolean) => {
    if (skipped && done) return navigate("/dashboard", { replace: true });
    await completeOnboarding(tenantId, skipped);
    await refreshGymConfig();
    navigate("/dashboard", {
      replace: true,
      state: { message: skipped ? t("onboarding.skipped") : t("onboarding.finished") },
    });
  };

  const onContinue = (save?: () => Promise<boolean | void>) =>
    void run(async () => {
      if (save && (await save()) === false) return;
      if (isLast) return finish(false);
      const next = ONBOARDING_STEPS[index + 1];
      if (step === "gym") await refreshGymConfig();
      else if (!done) await saveOnboardingStep(tenantId, next).catch((err) => console.error("Could not record the step:", err));
      goTo(next);
    });

  const initial = React.useMemo<GymStepInitial>(() => {
    const general = record(metadata?.general);
    const named = data?.tenantName === DEFAULT_GYM_NAME ? "" : (data?.tenantName ?? "");
    return {
      name: text(general.gym_name) || named || signupGymName,
      language: i18n.language.startsWith("ar") ? "ar" : "en",
      config: startingConfig(data?.settings ?? null),
      hasLogo: text(general.logo_url) !== "",
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only what was loaded: a language change must not reset the form
  }, [data, signupGymName]);

  const props = { tenantId, onContinue, onSaved: () => { unsaved.current = false; } };
  const content: Record<OnboardingStepId, () => React.ReactNode> = {
    gym: () => <GymStep {...props} initial={initial} />,
    location: () => <LocationStep {...props} />,
    team: () => <TeamStep {...props} />,
    plans: () => <PlansStep {...props} />,
    members: () => <MembersStep {...props} />,
    checkIn: () => <CheckInStep {...props} />,
    listing: () => <ListingStep {...props} />,
    app: () => <AppStep {...props} />,
  };

  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-900" dir={isRTL ? "rtl" : "ltr"}>
      <header className="border-b border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="min-w-0 text-start">
            <h1 className="text-xl font-semibold text-gray-900 dark:text-white">{t("onboarding.title")}</h1>
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("onboarding.subtitle")}</p>
          </div>
          <button type="button" className={secondaryButton} disabled={busy || !data} onClick={() => mayLeave() && void run(() => finish(true))}>
            {done ? t("onboarding.backToDashboard") : t("onboarding.skip")}
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
        <StepData
          loading={loading && !data}
          error={Boolean(loadError) && !data}
          errorText={t("onboarding.loadFailed")}
          retryText={t("onboarding.retry")}
          onRetry={refresh}
        >
          <nav aria-label={t("onboarding.stepsLabel")} className="mb-6">
            <p className="mb-2 text-start text-sm text-gray-600 dark:text-gray-400">
              {t("onboarding.stepOf", { current: index + 1, total: ONBOARDING_STEPS.length })}
            </p>
            {/* Eight steps in one row on a phone (icons only there), pills with their names from md up. */}
            <ol className="grid grid-cols-8 gap-1 sm:gap-2 md:flex md:flex-wrap">
              {ONBOARDING_STEPS.map((id, i) => {
                const Icon = ICONS[id];
                const current = i === index;
                return (
                  <li key={id}>
                    <button
                      type="button"
                      onClick={() => mayLeave() && goTo(id)}
                      disabled={busy || i > reached || current}
                      aria-current={current ? "step" : undefined}
                      title={t(`onboarding.steps.${id}.title`)}
                      className={`relative inline-flex h-9 w-full items-center justify-center gap-2 rounded-full border text-xs font-medium md:w-auto md:px-3 ${
                        current
                          ? "border-blue-600 bg-blue-600 text-white"
                          : i <= reached
                            ? "border-gray-300 bg-white text-gray-800 hover:bg-gray-100 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100"
                            : "border-gray-200 bg-white text-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400"
                      }`}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      <span className="sr-only md:not-sr-only">{t(`onboarding.steps.${id}.short`)}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          <section
            aria-labelledby="onboarding-step-title"
            className="rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 sm:p-8"
          >
            <h2
              id="onboarding-step-title"
              ref={headingRef}
              tabIndex={-1}
              className="text-start text-2xl font-bold text-gray-900 focus:outline-none dark:text-white"
            >
              {t(`onboarding.steps.${step}.title`)}
            </h2>
            <p className="mb-6 mt-1 text-start text-gray-600 dark:text-gray-400">{t(`onboarding.steps.${step}.body`)}</p>

            <div
              key={step}
              onChange={(event) => {
                // Only the step's own form is saved by Continue; the import and the codes save themselves.
                if ((event.target as HTMLInputElement).form?.id === STEP_FORM_ID) unsaved.current = true;
              }}
            >
              {content[step]()}
            </div>

            {error && (
              <p role="alert" className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-start text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300">
                {error}
              </p>
            )}

            <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-6 dark:border-gray-700">
              {index > 0 ? (
                <button type="button" className={secondaryButton} disabled={busy} onClick={() => mayLeave() && goTo(ONBOARDING_STEPS[index - 1])}>
                  <FiArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
                  {t("onboarding.previous")}
                </button>
              ) : (
                <span />
              )}
              <div className="flex flex-wrap items-center gap-3">
                {index > 0 && !isLast && (
                  <button type="button" className={secondaryButton} disabled={busy} onClick={() => onContinue()}>
                    {t("onboarding.skipStep")}
                  </button>
                )}
                <button
                  type="submit"
                  form={STEP_FORM_ID}
                  disabled={busy}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-blue-600 px-6 py-2 text-sm font-semibold text-white hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:opacity-60"
                >
                  {busy ? t("onboarding.saving") : isLast ? t("onboarding.finish") : t("onboarding.next")}
                  {!busy &&
                    (isLast ? (
                      <FiCheck className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <FiArrowRight className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
                    ))}
                </button>
              </div>
            </div>
          </section>
        </StepData>
      </div>
    </main>
  );
}
