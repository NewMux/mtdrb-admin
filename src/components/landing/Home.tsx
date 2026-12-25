import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FiMenu, FiX } from "react-icons/fi";
import { useTranslation } from "react-i18next";
import LanguageSwitcher from "../LanguageSwitcher";
import {
  APP_STORE_URL,
  FREE_TRIAL_DAYS,
  GYM_PLAN_PRICE,
  GYM_PLAN_YEARLY_PRICE,
  PLATFORM_CURRENCY,
  TRACKER_PRICE,
  TRACKER_YEARLY_PRICE,
  TRAINER_PRO_PRICE,
  TRAINER_PRO_YEARLY_PRICE,
  yearlySaving,
} from "../../config/runtimeConfig";
import { trackMarketingEvent } from "../../utils/marketingTracking";
import {
  ChatScreen,
  ClassScreen,
  CoachScreen,
  FoodScreen,
  GymScreen,
  HomeScreen,
  ProgressScreen,
  Ticks,
} from "./AppScreens";
import DashboardTour from "./DashboardTour";
import SetLogger from "./SetLogger";
import barbell from "./assets/barbell.webp";
import mark132 from "./assets/go-mark-sand-132.webp";
import mark264 from "./assets/go-mark-sand-264.webp";
import mark396 from "./assets/go-mark-sand-396.webp";
import mark790 from "./assets/go-mark-sand-790.webp";
import weights from "./assets/weights.webp";
import "./landing.css";

// Short Arabic currency names for the codes this app actually bills in.
// Falls back to the raw ISO code for anything not listed, so a misconfigured
// or unmapped currency never silently mislabels itself as a different one.
const CURRENCY_SHORT_LABELS_AR: Record<string, string> = {
  USD: "دولار",
  AED: "درهم",
  SAR: "ريال سعودي",
  OMR: "ريال عماني",
  QAR: "ريال قطري",
  KWD: "دينار كويتي",
  BHD: "دينار بحريني",
  EGP: "جنيه مصري",
  EUR: "يورو",
  GBP: "جنيه إسترليني",
};

const NEWMUX_URL = "https://www.newmux.com";
const CARBON = "#1a1918";

// What the app calls the same thing in each language, shown side by side whichever one
// the page is in.
const IN_BOTH = [
  { en: "Chicken machboos", ar: "مجبوس دجاج" },
  { en: "Leg press", ar: "ضغط الأرجل" },
  { en: "Boxing basics today", ar: "أساسيات الملاكمة اليوم" },
];

/** While the page is open: Carbon behind it and in the browser's bar, and its own title. */
const usePageShell = (title: string) => {
  useEffect(() => {
    const root = document.documentElement;
    const bar = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const previous = bar?.content;
    root.classList.add("go-page");
    if (bar) bar.content = CARBON;
    // A link to a section arrives before the section does; this page loads on its own.
    if (window.location.hash) {
      document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    }
    return () => {
      root.classList.remove("go-page");
      if (bar && previous) bar.content = previous;
    };
  }, []);

  useEffect(() => {
    const previous = document.title;
    document.title = title;
    return () => {
      document.title = previous;
    };
  }, [title]);
};

const Home: React.FC = () => {
  const { t, i18n } = useTranslation();
  const isRTL = i18n.language === "ar";
  const [menuOpen, setMenuOpen] = useState(false);
  usePageShell(t("home.page_title"));

  const currencyCode = PLATFORM_CURRENCY.toUpperCase();
  const currency = isRTL ? CURRENCY_SHORT_LABELS_AR[currencyCode] || currencyCode : currencyCode;

  const sections = (
    <>
      {["food", "workouts", "classes", "coaches", "gyms", "pricing"].map((id) => (
        <a key={id} href={`#${id}`} onClick={() => setMenuOpen(false)}>
          {t(`home.nav_${id}`)}
        </a>
      ))}
    </>
  );

  // Starting an account. Nothing is sold here: plans are bought in the app.
  const signUp = (placement: string, look: string, label: string, to = "/signup") => (
    <Link
      to={to}
      onClick={() => trackMarketingEvent("trial_cta_click", { placement })}
      className={`go-button ${look}`}
    >
      {label}
    </Link>
  );

  // The App Store once the app is public; until then, say it is coming and give no date.
  const store = (placement: string, look = "go-button-sand") =>
    APP_STORE_URL ? (
      <a
        href={APP_STORE_URL}
        target="_blank"
        rel="noopener noreferrer"
        onClick={() => trackMarketingEvent("app_store_click", { placement })}
        className={`go-button ${look}`}
      >
        {t("home.store_cta")}
        <span className="sr-only">{t("billingTab.opensInNewTab")}</span>
      </a>
    ) : (
      <p className="go-soon">{t("home.store_soon")}</p>
    );

  const price = (monthly: number, yearly: number) => (
    <>
      <strong>{monthly}</strong>
      <span>{t("home.price_month", { currency })}</span>
      <span className="go-note">
        {t("home.price_year", { price: yearly, currency, percent: yearlySaving(monthly, yearly) })}
      </span>
    </>
  );
  const plans = [
    { name: "MTDRB GO", who: t("home.price_go_for"), what: t("home.price_go_desc"), cost: <strong>{t("home.price_free")}</strong> },
    {
      name: t("home.price_tracker"),
      who: t("home.price_go_for"),
      what: t("home.price_tracker_desc"),
      cost: price(TRACKER_PRICE, TRACKER_YEARLY_PRICE),
    },
    {
      name: "MTDRB Go Pro",
      who: t("home.price_pro_for"),
      what: t("home.price_pro_desc"),
      cost: price(TRAINER_PRO_PRICE, TRAINER_PRO_YEARLY_PRICE),
    },
    {
      name: "MTDRB Gym",
      who: t("home.price_gym_for"),
      what: t("home.price_gym_desc"),
      cost: price(GYM_PLAN_PRICE, GYM_PLAN_YEARLY_PRICE),
    },
  ];

  const languages = isRTL ? (["ar", "en"] as const) : (["en", "ar"] as const);

  return (
    <div className="go" dir={isRTL ? "rtl" : "ltr"}>
      <a href="#content" className="go-skip">
        {t("topbar.skipToContent")}
      </a>

      <header className="go-nav">
        <div className="go-wrap go-nav-row">
          <Link
            to="/"
            className="go-mark"
            onClick={() => {
              setMenuOpen(false);
              window.scrollTo({ top: 0 });
            }}
          >
            <img src={mark132} srcSet={`${mark132} 1x, ${mark264} 2x, ${mark396} 3x`} width={132} height={42} alt="MTDRB GO" />
          </Link>
          <nav className="go-nav-links" aria-label={t("home.nav_label")}>
            {sections}
          </nav>
          <div className="go-nav-end">
            <div className="go-language">
              <LanguageSwitcher />
            </div>
            <Link to="/login" className="go-nav-wide">
              {t("home.sign_in")}
            </Link>
            <button
              type="button"
              className="go-menu-button"
              onClick={() => setMenuOpen((open) => !open)}
              aria-label={menuOpen ? t("landing.close_menu") : t("landing.open_menu")}
              aria-expanded={menuOpen}
            >
              {menuOpen ? <FiX size={24} strokeWidth={1.6} /> : <FiMenu size={24} strokeWidth={1.6} />}
            </button>
          </div>
        </div>
        {menuOpen && (
          <nav className="go-wrap go-menu" aria-label={t("home.nav_label")}>
            {sections}
            <Link to="/login">{t("home.sign_in")}</Link>
          </nav>
        )}
      </header>

      <main id="content">
        <section className="go-hero">
          <div className="go-plane" aria-hidden="true">
            <div className="go-wrap go-hero-head">
              <p className="go-campaign">{t("home.hero_title")}</p>
            </div>
          </div>
          <div className="go-wrap">
            <div className="go-hero-head">
              <h1 className="go-campaign">{t("home.hero_title")}</h1>
            </div>
            <div className="go-hero-grid">
              <div className="go-hero-text">
                <p className="go-hero-lead">{t("home.hero_lead")}</p>
                <p className="go-body">{t("home.hero_body")}</p>
                <div className="go-actions">
                  {store("hero")}
                  <a href="#food" className="go-button go-button-line">
                    {t("home.hero_more")}
                  </a>
                </div>
                <p className="go-note">{t("home.tracker_note")}</p>
              </div>
              <div className="go-hero-phone">
                <HomeScreen />
              </div>
            </div>
          </div>
        </section>

        <section id="food" className="go-section go-section-grounded">
          <div className="go-wrap go-food">
            <div className="go-stack">
              <h2 className="go-title">{t("home.food_title")}</h2>
              <p className="go-body">{t("home.food_body")}</p>
              <p className="go-note">{t("home.food_note")}</p>
            </div>
            <FoodScreen />
            <div className="go-stack go-food-chat">
              <h2 className="go-title">{t("home.chat_title")}</h2>
              <p className="go-body">{t("home.chat_body")}</p>
            </div>
            <ChatScreen />
          </div>
        </section>

        <section id="workouts" className="go-section go-sets">
          <img className="go-sets-art" src={weights} alt="" loading="lazy" />
          <div className="go-wrap">
            <div className="go-sets-head">
              <h2 className="go-title">{t("home.workouts_title")}</h2>
              <p className="go-body">{t("home.workouts_body")}</p>
            </div>
            <SetLogger />
          </div>
        </section>

        <section id="classes" className="go-section">
          <div className="go-wrap go-posters">
            <div className="go-poster">
              <div className="go-poster-text">
                <h2 className="go-subtitle">{t("home.classes_title")}</h2>
                <p className="go-body">{t("home.classes_body")}</p>
              </div>
              <ClassScreen />
            </div>
            <div className="go-poster go-poster-sand">
              <div className="go-poster-text">
                <h2 className="go-subtitle">{t("home.progress_title")}</h2>
                <p className="go-body">{t("home.progress_body")}</p>
              </div>
              <ProgressScreen />
            </div>
          </div>
        </section>

        <section className="go-wrap go-around">
          <div className="go-around-item">
            <h2 className="go-subtitle">{t("home.discover_title")}</h2>
            <p className="go-body">{t("home.discover_body")}</p>
            <div className="go-listing">
              <img src={barbell} alt="" loading="lazy" />
              <p>{t("home.app.listing_gym")}</p>
              <strong>{t("home.app.listing_offer")}</strong>
            </div>
          </div>
          <div className="go-around-item">
            <h2 className="go-subtitle">{t("home.community_title")}</h2>
            <p className="go-body">{t("home.community_body")}</p>
            <div className="go-event">
              <div>
                <strong>{t("home.app.community")}</strong>
                <p>{t("home.app.community_size")}</p>
              </div>
              <div className="go-event-next">
                <h3>{t("home.app.event")}</h3>
                <Ticks fill={(22 / 30) * 100} />
                <p className="go-app-row">
                  <span>{t("home.app.event_time")}</span>
                  <span>{t("home.app.event_going")}</span>
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="go-section">
          <div className="go-wrap">
            <div className="go-stack">
              <h2 className="go-title">{t("home.language_title")}</h2>
              <p className="go-body">{t("home.language_body")}</p>
            </div>
            <ul className="go-both">
              {IN_BOTH.map((thing) => (
                <li key={thing.en}>
                  {languages.map((language) => (
                    <span key={language} lang={language} dir={language === "ar" ? "rtl" : "ltr"}>
                      {thing[language]}
                    </span>
                  ))}
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="go-button go-button-line"
              style={{ marginTop: 32 }}
              onClick={() => void i18n.changeLanguage(isRTL ? "en" : "ar")}
            >
              {t("home.language_switch")}
            </button>
          </div>
        </section>

        <section id="coaches">
          <div className="go-coach-field">
            <div className="go-wrap go-coach-grid">
              <div className="go-coach-head">
                <h2 className="go-title">{t("home.coach_title")}</h2>
                <p className="go-body">{t("home.coach_body")}</p>
              </div>
              <div className="go-coach-work go-stack">
                <dl className="go-facts">
                  {["programmes", "clients", "invoices", "listing"].map((fact) => (
                    <div key={fact}>
                      <dt>{t(`home.coach_${fact}`)}</dt>
                      <dd>{t(`home.coach_${fact}_desc`)}</dd>
                    </div>
                  ))}
                </dl>
                <h3 className="go-price-name">{t("home.coach_start")}</h3>
                <ol className="go-steps">
                  <li>{t("home.coach_step1")}</li>
                  <li>{t("home.coach_step2", { days: FREE_TRIAL_DAYS })}</li>
                  <li>{t("home.coach_step3")}</li>
                </ol>
                {signUp("coaches", "go-button-carbon", t("home.coach_cta"), "/signup?type=trainer")}
              </div>
              <CoachScreen />
            </div>
          </div>
        </section>

        <section id="gyms" className="go-section go-section-grounded">
          <div className="go-wrap">
            <div className="go-sets-head">
              <h2 className="go-title">{t("home.gym_title")}</h2>
              <p className="go-body">{t("home.gym_body")}</p>
            </div>
            <DashboardTour />
            <div className="go-gym-grid">
              <GymScreen />
              <div>
                <div className="go-lists">
                  {["phone", "web"].map((place) => (
                    <div key={place}>
                      <h3>{t(`home.gym_${place}`)}</h3>
                      <ul>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <li key={n}>{t(`home.gym_${place}_${n}`)}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
                <div className="go-gym-start">
                  <p className="go-body">{t("home.gym_setup")}</p>
                  <div className="go-actions">
                    {signUp("gyms", "go-button-sand", t("home.gym_cta"))}
                    <Link to="/support" className="go-link">
                      {t("home.gym_support")}
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="pricing" className="go-section">
          <div className="go-wrap">
            <div className="go-stack">
              <h2 className="go-title">{t("home.pricing_title")}</h2>
              <p className="go-body">{t("home.pricing_body")}</p>
            </div>
            <div className="go-prices">
              {plans.map((plan) => (
                <div key={plan.name} className="go-price">
                  <div>
                    <h3 className="go-price-name">{plan.name}</h3>
                    <p className="go-note">{plan.who}</p>
                  </div>
                  <p>{plan.what}</p>
                  <div className="go-price-amount">{plan.cost}</div>
                </div>
              ))}
            </div>
            <div className="go-stack" style={{ marginTop: 28 }}>
              <p className="go-body">{t("home.pricing_note", { days: FREE_TRIAL_DAYS })}</p>
              {APP_STORE_URL && store("pricing")}
            </div>
          </div>
        </section>

        <section className="go-close">
          <img src={mark396} srcSet={`${mark396} 1x, ${mark790} 2x`} width={396} height={126} alt="" loading="lazy" />
          <h2 className="go-title">{t("home.closing_title")}</h2>
          {store("closing")}
        </section>
      </main>

      <footer className="go-wrap go-footer">
        <ul>
          {[
            ["/discover", t("home.footer_discover")],
            ["/terms", t("home.terms")],
            ["/privacy", t("home.privacy")],
            ["/support", t("home.support")],
            ["/login", t("home.sign_in")],
          ].map(([to, label]) => (
            <li key={to}>
              <Link to={to}>{label}</Link>
            </li>
          ))}
        </ul>
        <p className="go-note">{t("home.footer_screens")}</p>
        <p className="go-note">
          {t("home.footer_rights", { year: new Date().getFullYear() })}{" "}
          <a href={NEWMUX_URL} target="_blank" rel="noopener noreferrer">
            {t("home.footer_product")}
          </a>
        </p>
      </footer>
    </div>
  );
};

export default Home;
