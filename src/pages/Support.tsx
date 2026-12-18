import React from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FiExternalLink, FiMail } from "react-icons/fi";
import LanguageSwitcher from "../components/LanguageSwitcher";
import { BrandMark } from "../components/BrandMark";
import { useRTL } from "../hooks/useRTL";
import { SUPPORT_EMAIL } from "../config/runtimeConfig";

// mtdrb.net/support: how to reach MTDRB, and answers to what people ask most. It is
// MTDRB Go's Support URL on the App Store, which must lead to a way to contact us.
// Light only, like the landing page.

type Topic = {
  id: string;
  title: string;
  body: string;
  link?: { to: string; label: string; external?: boolean };
};

const linkClass = "inline-flex items-center gap-1 font-medium text-blue-700 underline-offset-2 hover:underline";

export default function Support() {
  const { t } = useTranslation();
  const { direction } = useRTL();

  // Literal keys, so src/i18nKeys.test.ts checks each one exists in both languages.
  const topics: Topic[] = [
    {
      id: "subscriptions",
      title: t("supportPage.subscriptionsTitle"),
      body: t("supportPage.subscriptionsBody"),
      link: { to: "https://reportaproblem.apple.com", label: t("supportPage.subscriptionsLink"), external: true },
    },
    {
      id: "sign-in",
      title: t("supportPage.signInTitle"),
      body: t("supportPage.signInBody"),
      link: { to: "/forgot-password", label: t("supportPage.signInLink") },
    },
    {
      id: "account",
      title: t("supportPage.accountTitle"),
      body: t("supportPage.accountBody"),
      link: { to: "/privacy", label: t("supportPage.accountLink") },
    },
    {
      id: "business",
      title: t("supportPage.businessTitle"),
      body: t("supportPage.businessBody"),
      link: { to: "/login", label: t("supportPage.businessLink") },
    },
    {
      id: "communities",
      title: t("supportPage.communitiesTitle"),
      body: t("supportPage.communitiesBody"),
    },
  ];

  return (
    <div className="min-h-screen bg-white text-gray-900 antialiased" dir={direction}>
      <header className="border-b border-black/[0.06]">
        <div className="mx-auto flex h-12 max-w-3xl items-center justify-between gap-4 px-5 sm:px-8">
          <Link to="/" className="text-gray-900" aria-label={t("supportPage.home")}>
            <BrandMark className="text-[17px]" />
          </Link>
          <LanguageSwitcher forceLight />
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 py-10 sm:px-8 sm:py-14">
        <h1 className="text-3xl font-bold tracking-tight">{t("supportPage.title")}</h1>
        <p className="mt-3 text-[15px] leading-relaxed text-gray-600">{t("supportPage.intro")}</p>

        <section aria-labelledby="support-contact" className="mt-8 rounded-2xl border border-gray-200 bg-gray-50 p-6">
          <h2 id="support-contact" className="text-lg font-semibold">
            {t("supportPage.contactTitle")}
          </h2>
          <p className="mt-2 text-[15px] leading-relaxed text-gray-600">{t("supportPage.contactBody")}</p>
          <a
            href={`mailto:${SUPPORT_EMAIL}`}
            className="mt-4 inline-flex items-center gap-2 rounded-full bg-blue-600 px-4 py-2 text-[15px] font-medium text-white transition-colors hover:bg-blue-700"
          >
            <FiMail className="h-4 w-4" aria-hidden="true" />
            <span dir="ltr">{SUPPORT_EMAIL}</span>
          </a>
          <p className="mt-3 text-sm leading-relaxed text-gray-600">{t("supportPage.contactInclude")}</p>
        </section>

        <div className="mt-10 space-y-8">
          {topics.map((topic) => (
            <section key={topic.id} aria-labelledby={`support-${topic.id}`}>
              <h2 id={`support-${topic.id}`} className="text-lg font-semibold">
                {topic.title}
              </h2>
              <p className="mt-2 text-[15px] leading-relaxed text-gray-600">{topic.body}</p>
              {topic.link &&
                (topic.link.external ? (
                  <a href={topic.link.to} target="_blank" rel="noopener noreferrer" className={`mt-2 text-[15px] ${linkClass}`}>
                    {topic.link.label}
                    <FiExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                ) : (
                  <Link to={topic.link.to} className={`mt-2 text-[15px] ${linkClass}`}>
                    {topic.link.label}
                  </Link>
                ))}
            </section>
          ))}
        </div>
      </main>

      <footer className="border-t border-black/[0.06]">
        <nav
          aria-label={t("supportPage.policies")}
          className="mx-auto flex max-w-3xl flex-wrap gap-x-6 gap-y-2 px-5 py-8 text-[13px] text-gray-600 sm:px-8"
        >
          <Link to="/terms" className="hover:text-gray-900">
            {t("supportPage.terms")}
          </Link>
          <Link to="/privacy" className="hover:text-gray-900">
            {t("supportPage.privacy")}
          </Link>
          <Link to="/refund" className="hover:text-gray-900">
            {t("supportPage.refund")}
          </Link>
          <Link to="/" className="hover:text-gray-900">
            {t("supportPage.home")}
          </Link>
        </nav>
      </footer>
    </div>
  );
}
