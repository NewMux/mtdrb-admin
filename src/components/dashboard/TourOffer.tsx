import React from "react";
import { useOutletContext } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FiCompass } from "react-icons/fi";
import { supabase } from "../../supabaseClient";
import { useAuth } from "../../contexts/auth-context";
import { hasSeenTour, rememberTour } from "../../utils/productTour";
import type { TourOutletContext } from "../ProductTour";

// Offers the tour to someone who has not been asked yet, whatever their role. Either
// answer is remembered for that person; Profile can start it again.
export default function TourOffer() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const outlet = useOutletContext<TourOutletContext | null>();
  const [answeredBy, setAnsweredBy] = React.useState<string | null>(null);

  if (!user || !outlet || answeredBy === user.id || hasSeenTour(user)) return null;

  const answer = (start: boolean) => {
    setAnsweredBy(user.id);
    void rememberTour(user, (attributes) => supabase.auth.updateUser(attributes));
    if (start) outlet.startTour();
  };

  return (
    <section
      aria-labelledby="tour-offer-title"
      className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800"
    >
      <div className="flex min-w-0 items-start gap-3 text-start">
        <FiCompass className="mt-0.5 h-5 w-5 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
        <div>
          <h2 id="tour-offer-title" className="text-base font-semibold text-gray-900 dark:text-white">{t("tour.offerTitle")}</h2>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t("tour.offerBody")}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-secondary" onClick={() => answer(false)}>{t("tour.decline")}</button>
        <button type="button" className="btn btn-primary" onClick={() => answer(true)}>{t("tour.start")}</button>
      </div>
    </section>
  );
}
