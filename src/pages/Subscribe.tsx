import React, { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FiCheck, FiRefreshCw, FiSmartphone } from "react-icons/fi";
import { supabase } from "../supabaseClient";
import { useAuth } from "../contexts/auth-context";
import { useSubscription } from "../contexts/SubscriptionContext";
import { needsGymOnboarding } from "../api/onboarding";
import { ONBOARDING_PATH } from "../utils/gymOnboarding";
import { withTimeout } from "../utils/withTimeout";
import {
  APP_STORE_URL,
  FREE_TRIAL_DAYS,
  GYM_PLAN_PRICE,
  GYM_PLAN_YEARLY_PRICE,
  PLATFORM_CURRENCY,
  TRAINER_PRO_PRICE,
  TRAINER_PRO_YEARLY_PRICE,
  yearlySaving,
} from "../config/runtimeConfig";
import { useBusinessKind } from "../hooks/useBusinessKind";
import {
  contextSubscriptionToEntitlement,
  isSubscriptionEntitled,
} from "../utils/subscriptionEntitlement";

// ===== SUBSCRIBE PAGE =====
// A gym subscribes in the MTDRB Go app (an App Store subscription its admin buys
// there: MTDRB Gym, by the month or the year, for every location), and that plan opens
// this dashboard too: apple-subscription-sync records it on the gym. A personal trainer's
// business does the same with MTDRB Go Pro. There is no checkout on the web, so this
// page says how, shows the plans for reference, and moves on to the dashboard as soon
// as the plan is active.

function getRedirectPath(state: unknown): string {
  if (state && typeof state === "object" && "from" in state) {
    const from = (state as { from?: { pathname?: unknown } }).from;
    if (from && typeof from.pathname === "string") return from.pathname;
  }
  return "/dashboard";
}

export default function Subscribe() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { isLoading, subscription, refresh } = useSubscription();
  const { isTrainer } = useBusinessKind();
  const { isLoading: authLoading, tenantId, userMetadata } = useAuth();
  const role = userMetadata?.role;
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState("");
  const active = isSubscriptionEntitled(
    contextSubscriptionToEntitlement(subscription),
  );

  // Signed out: sign in. Already subscribed (for example, just bought in the app): carry
  // on, through the set-up wizard first when the gym has not been set up yet.
  useEffect(() => {
    let cancelled = false;
    void withTimeout(supabase.auth.getUser(), 8000, t("subscribe.authTimeout"))
      .then(async ({ data }) => {
        if (cancelled) return;
        if (!data.user) {
          navigate("/login");
          return;
        }
        if (isLoading || authLoading || !active) return;
        const unfinished =
          !isTrainer &&
          tenantId &&
          role &&
          (await needsGymOnboarding({ tenantId, role, user: data.user }));
        if (!cancelled) navigate(unfinished ? ONBOARDING_PATH : getRedirectPath(location.state));
      })
      .catch(() => {
        if (!cancelled) setMessage(t("subscribe.authTimeout"));
      });
    return () => {
      cancelled = true;
    };
  }, [active, authLoading, isLoading, isTrainer, location.state, navigate, role, t, tenantId]);

  const checkAgain = async () => {
    setChecking(true);
    setMessage("");
    await refresh();
    setChecking(false);
    setMessage(isTrainer ? t("subscribe.trainerNotYet") : t("subscribe.notYet"));
  };

  const steps = [
    t("subscribe.step1"),
    t("subscribe.step2"),
    isTrainer ? t("subscribe.trainerStep3") : t("subscribe.step3"),
  ];
  return (
    <main className="min-h-screen bg-gray-50 px-4 py-12">
      <div className="mx-auto max-w-3xl">
        <div className="mb-8 text-center">
          <img
            src="/mtdrb-logo.svg"
            alt="MTDRB"
            className="mx-auto mb-6 h-10 w-auto"
          />
          <h1 className="text-3xl font-bold text-gray-900">
            {t("subscribe.inAppTitle")}
          </h1>
          <p className="mt-3 text-gray-600">
            {isTrainer ? t("subscribe.trainerIntro") : t("subscribe.inAppIntro")}
          </p>
        </div>

        <section
          className="mb-8 rounded-2xl bg-white p-6 shadow-sm"
          aria-labelledby="subscribe-steps"
        >
          <h2
            id="subscribe-steps"
            className="mb-4 flex items-center gap-2 text-lg font-semibold text-gray-900"
          >
            <FiSmartphone
              className="h-5 w-5 text-blue-600"
              aria-hidden="true"
            />
            {t("subscribe.howTitle")}
          </h2>
          <ol className="space-y-3">
            {steps.map((step, i) => (
              <li key={step} className="flex gap-3 text-gray-800">
                <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-blue-600 text-sm font-semibold text-white">
                  {i + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
          <div className="mt-6 flex flex-wrap gap-3">
            {APP_STORE_URL ? (
              <a
                href={APP_STORE_URL}
                className="inline-flex items-center rounded-xl bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
                target="_blank"
                rel="noreferrer"
              >
                {t("subscribe.getApp")}
                <span className="sr-only">{t("billingTab.opensInNewTab")}</span>
              </a>
            ) : null}
            <button
              type="button"
              className="inline-flex items-center gap-2 rounded-xl border border-gray-300 bg-white px-4 py-2 font-medium text-gray-800 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-60"
              onClick={() => void checkAgain()}
              disabled={checking}
            >
              <FiRefreshCw
                className={`h-4 w-4 ${checking ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              {t("subscribe.checkAgain")}
            </button>
          </div>
          {message ? (
            <p className="mt-4 text-sm text-gray-600" role="status">
              {message}
            </p>
          ) : null}
        </section>

        <section aria-labelledby="subscribe-plans">
          <h2
            id="subscribe-plans"
            className="mb-4 text-lg font-semibold text-gray-900"
          >
            {t("subscribe.plansTitle")}
          </h2>
          {isTrainer ? (
            <div className="rounded-2xl bg-white p-6 shadow-sm">
              <h3 className="text-xl font-semibold text-gray-900">
                {t("subscribe.trainerPlanName")}
              </h3>
              <p className="mt-1 text-gray-600">
                {t("subscribe.planPrice", {
                  price: TRAINER_PRO_PRICE,
                  yearly: TRAINER_PRO_YEARLY_PRICE,
                  percent: yearlySaving(TRAINER_PRO_PRICE, TRAINER_PRO_YEARLY_PRICE),
                  currency: PLATFORM_CURRENCY,
                })}
              </p>
              <p className="mt-1 text-gray-600">{t("subscribe.planTrial", { days: FREE_TRIAL_DAYS })}</p>
              <ul className="mt-4 space-y-2">
                {(t("subscribe.trainerFeatures", { returnObjects: true }) as string[]).map((feature) => (
                  <li
                    key={feature}
                    className="flex items-start gap-2 text-sm text-gray-700"
                  >
                    <FiCheck
                      className="mt-0.5 h-4 w-4 flex-none text-green-700"
                      aria-hidden="true"
                    />
                    {feature}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="rounded-2xl bg-white p-6 shadow-sm">
              <h3 className="text-xl font-semibold text-gray-900">
                {t("subscribe.gymPlanName")}
              </h3>
              <p className="mt-1 text-gray-600">
                {t("subscribe.planPrice", {
                  price: GYM_PLAN_PRICE,
                  yearly: GYM_PLAN_YEARLY_PRICE,
                  percent: yearlySaving(GYM_PLAN_PRICE, GYM_PLAN_YEARLY_PRICE),
                  currency: PLATFORM_CURRENCY,
                })}
              </p>
              <p className="mt-1 text-gray-600">{t("subscribe.planTrial", { days: FREE_TRIAL_DAYS })}</p>
              <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                {(t("subscribe.gymFeatures", { returnObjects: true }) as string[]).map((feature) => (
                  <li
                    key={feature}
                    className="flex items-start gap-2 text-sm text-gray-700"
                  >
                    <FiCheck
                      className="mt-0.5 h-4 w-4 flex-none text-green-700"
                      aria-hidden="true"
                    />
                    {feature}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="mt-4 text-sm text-gray-600">
            {t("subscribe.pricesNote")}
          </p>
        </section>

        <p className="mt-10 text-center text-sm text-gray-600">
          <Link to="/" className="font-medium text-blue-700 hover:underline">
            {t("subscribe.backHome")}
          </Link>
        </p>
      </div>
    </main>
  );
}
