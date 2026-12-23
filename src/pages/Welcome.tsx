import React from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { User } from "@supabase/supabase-js";
import { FiArrowRight, FiBriefcase, FiSmartphone, FiUser } from "react-icons/fi";
import { supabase } from "../supabaseClient";
import { useAuth } from "../contexts/AuthContext";
import { fetchPlatformAdminStatus } from "../api/platformAdmin";
import { APP_STORE_URL } from "../config/runtimeConfig";
import type { RegionPreset } from "../config/regions";
import TrainerCountryField from "../components/auth/TrainerCountryField";
import {
  ensureGym,
  ensureTrainerWorkspace,
  existingTenantId,
  guessTrainerCountry,
  setupKindFor,
  trainerCountry,
  trainerNameFor,
  type GymSetupClient,
  type TrainerSetupClient,
} from "../utils/ensureGym";
import { CUSTOMER_AREA_PATH } from "../utils/customerArea";
import { invitePath, waitingInvite } from "../utils/inviteLink";
import { problemText } from "../utils/problem";

// Where a signed-in account without a business lands: after confirming its email,
// or from the dashboard (AuthSetup). It makes the business the sign-up asked for (a
// gym, or a personal trainer's business, the same create_trainer_workspace() call
// MTDRB Go makes), sends a customer's MTDRB Go account to its own area (/me), and
// asks an account that says neither, instead of giving it a gym it didn't ask for.

type Setup = "gym" | "trainer";

type View =
  | { step: "working"; setup: Setup | null }
  | { step: "error"; setup: Setup | null; message: string }
  | { step: "app_customer" }
  | { step: "choose" }
  | { step: "gym_form" }
  | { step: "trainer_form" };

const inputClass =
  "block w-full px-3 py-3 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 placeholder-gray-500 dark:placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent";
const primaryButton =
  "w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed";
const secondaryButton =
  "w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-100 font-medium hover:bg-gray-50 dark:hover:bg-gray-800";

export default function Welcome() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { signOut } = useAuth();
  const [view, setView] = React.useState<View>({ step: "working", setup: null });
  const [attempt, setAttempt] = React.useState(0);
  const started = React.useRef(-1);
  const userRef = React.useRef<User | null>(null);

  // The forms
  const [name, setName] = React.useState("");
  const [country, setCountry] = React.useState<RegionPreset | null>(null);
  const [gymName, setGymName] = React.useState("");
  const [formError, setFormError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [fromChoice, setFromChoice] = React.useState(false);

  const failed = React.useCallback(
    (setup: Setup | null, err: unknown) => {
      setView({ step: "error", setup, message: problemText(err, setup === "gym" ? t("welcome.failed") : t("welcome.businessFailed")) });
    },
    [t],
  );

  React.useEffect(() => {
    // StrictMode runs effects twice in development; run each attempt once so
    // two concurrent create calls can't race each other.
    if (started.current === attempt) return;
    started.current = attempt;

    const run = async () => {
      setView({ step: "working", setup: null });
      let setup: Setup | null = null;
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          navigate("/login", { replace: true });
          return;
        }
        userRef.current = user;
        const kind = setupKindFor(user);

        if (kind === "gym") {
          setup = "gym";
          setView({ step: "working", setup: "gym" });
          await ensureGym(supabase as unknown as GymSetupClient, user);
          navigate("/subscribe", { replace: true });
          return;
        }

        // Anyone who already has a business carries on to it.
        if (await existingTenantId(supabase as unknown as GymSetupClient, user)) {
          navigate("/subscribe", { replace: true });
          return;
        }

        if (kind === "trainer") {
          setup = "trainer";
          const signupName = trainerNameFor(user);
          const signupCountry = trainerCountry(user.user_metadata?.country);
          if (signupName && signupCountry) {
            setView({ step: "working", setup: "trainer" });
            await ensureTrainerWorkspace(supabase as unknown as TrainerSetupClient, user, {
              name: signupName,
              country: signupCountry,
            });
            navigate("/subscribe", { replace: true });
            return;
          }
          // Signed up in MTDRB Go and never finished: ask what the app asks.
          setName(signupName);
          setCountry(signupCountry ?? guessTrainerCountry());
          setFromChoice(false);
          setView({ step: "trainer_form" });
          return;
        }

        // In the middle of an invite (made an account for it, or left it to sign in).
        const invited = waitingInvite(user);
        if (invited) {
          navigate(invitePath(invited), { replace: true });
          return;
        }

        // The platform owner has no business on purpose; AuthSetup sends them on too.
        // Routing only: the database guards the console.
        try {
          if ((await fetchPlatformAdminStatus()) !== "not_admin") {
            navigate("/superadmin", { replace: true });
            return;
          }
        } catch {
          // The check failing just means the ordinary choices below.
        }
        setView(kind === "app_customer" ? { step: "app_customer" } : { step: "choose" });
      } catch (err) {
        failed(setup, err);
      }
    };
    void run();
  }, [attempt, navigate, failed]);

  const createTrainer = async (event: React.FormEvent) => {
    event.preventDefault();
    const user = userRef.current;
    if (!user || busy) return;
    if (!name.trim()) return setFormError(t("welcome.trainerNameRequired"));
    if (!country) return setFormError(t("welcome.countryRequired"));
    setBusy(true);
    setFormError("");
    try {
      await ensureTrainerWorkspace(supabase as unknown as TrainerSetupClient, user, { name, country });
      navigate("/subscribe", { replace: true });
    } catch (err) {
      setFormError(problemText(err, t("welcome.businessFailed")));
    } finally {
      setBusy(false);
    }
  };

  const createGym = async (event: React.FormEvent) => {
    event.preventDefault();
    const user = userRef.current;
    if (!user || busy) return;
    if (!gymName.trim()) return setFormError(t("auth.pleaseEnterGymName"));
    setBusy(true);
    setFormError("");
    try {
      await ensureGym(supabase as unknown as GymSetupClient, {
        id: user.id,
        user_metadata: { ...user.user_metadata, gym_name: gymName.trim() },
      });
      navigate("/subscribe", { replace: true });
    } catch (err) {
      setFormError(problemText(err, t("welcome.failed")));
    } finally {
      setBusy(false);
    }
  };

  const leave = async () => {
    try {
      await signOut();
    } catch {
      // signOut has already said so and gone to the home page
    }
  };

  const openForm = (step: "gym_form" | "trainer_form") => {
    const user = userRef.current;
    setFormError("");
    setFromChoice(true);
    if (step === "trainer_form") {
      if (user && !name) setName(trainerNameFor(user));
      if (!country) setCountry(guessTrainerCountry());
    }
    setView({ step });
  };

  const backButton = fromChoice ? (
    <button
      type="button"
      className="mt-3 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-500"
      onClick={() => {
        setFormError("");
        setView({ step: "choose" });
      }}
    >
      {t("welcome.back")}
    </button>
  ) : null;

  const errorBox = formError ? (
    <p role="alert" className="text-sm text-red-600 dark:text-red-400">
      {formError}
    </p>
  ) : null;

  let body: React.ReactNode;
  switch (view.step) {
    case "working":
      body = (
        <div className="text-center">
          <div className="mx-auto mb-6 h-10 w-10 rounded-full border-4 border-blue-200 border-t-blue-600 animate-spin" aria-hidden="true" />
          <h1 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
            {view.setup === "gym" ? t("welcome.title") : view.setup === "trainer" ? t("welcome.trainerTitle") : t("welcome.checking")}
          </h1>
          {view.setup && (
            <p className="text-gray-600 dark:text-gray-400">
              {view.setup === "gym" ? t("welcome.subtitle") : t("welcome.trainerSubtitle")}
            </p>
          )}
        </div>
      );
      break;

    case "error":
      body = (
        <div className="text-center">
          <h1 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
            {view.setup === "gym" ? t("welcome.errorTitle") : t("welcome.trainerErrorTitle")}
          </h1>
          <p role="alert" className="text-sm text-red-600 dark:text-red-400 mb-6">{view.message}</p>
          <button
            type="button"
            className="px-5 py-2.5 rounded-xl bg-blue-600 text-white font-medium hover:bg-blue-700"
            onClick={() => setAttempt((n) => n + 1)}
          >
            {t("welcome.retry")}
          </button>
        </div>
      );
      break;

    case "app_customer":
      body = (
        <div className="text-center">
          <FiSmartphone className="h-10 w-10 text-blue-600 dark:text-blue-400 mx-auto mb-4" aria-hidden="true" />
          <h1 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">{t("welcome.appTitle")}</h1>
          <p className="text-gray-600 dark:text-gray-400 mb-2">{t("welcome.appBody")}</p>
          <p className="text-gray-600 dark:text-gray-400 mb-6">{t("welcome.appOpenOnPhone")}</p>
          <div className="space-y-3">
            <Link to={CUSTOMER_AREA_PATH} className={primaryButton}>
              {t("welcome.appOpenHere")}
            </Link>
            {APP_STORE_URL && (
              <a href={APP_STORE_URL} target="_blank" rel="noopener noreferrer" className={secondaryButton}>
                {t("welcome.appGet")}
              </a>
            )}
            <button type="button" className={secondaryButton} onClick={() => void leave()}>
              {t("welcome.signOut")}
            </button>
          </div>
        </div>
      );
      break;

    case "choose":
      body = (
        <div>
          <h1 className="text-xl font-semibold text-gray-900 dark:text-white mb-2 text-center">{t("welcome.chooseTitle")}</h1>
          <p className="text-gray-600 dark:text-gray-400 mb-6 text-center">{t("welcome.chooseBody")}</p>
          <div className="space-y-3">
            {([
              { step: "gym_form", icon: FiBriefcase, title: t("welcome.chooseGym"), hint: t("welcome.chooseGymHint") },
              { step: "trainer_form", icon: FiUser, title: t("welcome.chooseTrainer"), hint: t("welcome.chooseTrainerHint") },
            ] as const).map((choice) => (
              <button
                key={choice.step}
                type="button"
                onClick={() => openForm(choice.step)}
                className="w-full flex items-center gap-4 p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-start hover:border-blue-400 dark:hover:border-blue-500"
              >
                <choice.icon className="h-6 w-6 text-blue-600 dark:text-blue-400 shrink-0" aria-hidden="true" />
                <span className="flex-1">
                  <span className="block font-medium text-gray-900 dark:text-white">{choice.title}</span>
                  <span className="block text-sm text-gray-600 dark:text-gray-400">{choice.hint}</span>
                </span>
                <FiArrowRight className="h-4 w-4 text-gray-500 dark:text-gray-400 rtl:rotate-180" aria-hidden="true" />
              </button>
            ))}
          </div>
          <p className="mt-6 text-center text-sm text-gray-600 dark:text-gray-400">
            {t("welcome.chooseCustomer")}{" "}
            <Link to={CUSTOMER_AREA_PATH} className="font-medium text-blue-700 underline dark:text-blue-400">
              {t("welcome.appOpenHere")}
            </Link>
          </p>
          <button
            type="button"
            className="mt-6 w-full text-sm font-medium text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
            onClick={() => void leave()}
          >
            {t("welcome.signOut")}
          </button>
        </div>
      );
      break;

    case "gym_form":
      body = (
        <form onSubmit={createGym} className="space-y-4" noValidate>
          <h1 className="text-xl font-semibold text-gray-900 dark:text-white text-center">{t("welcome.gymFormTitle")}</h1>
          <div className="space-y-2">
            <label htmlFor="welcome-gym-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
              {t("auth.gymName")}
            </label>
            <input
              id="welcome-gym-name"
              type="text"
              className={inputClass}
              placeholder={t("auth.gymNamePlaceholder")}
              value={gymName}
              maxLength={120}
              onChange={(e) => {
                setGymName(e.target.value);
                setFormError("");
              }}
              disabled={busy}
            />
          </div>
          {errorBox}
          <button type="submit" className={primaryButton} disabled={busy}>
            {busy ? t("welcome.creating") : t("welcome.createGym")}
          </button>
          <div className="text-center">{backButton}</div>
        </form>
      );
      break;

    case "trainer_form":
      body = (
        <form onSubmit={createTrainer} className="space-y-4" noValidate>
          <div className="text-center">
            <h1 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">{t("welcome.trainerFormTitle")}</h1>
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("welcome.trainerFormSubtitle")}</p>
          </div>
          <div className="space-y-2">
            <label htmlFor="welcome-trainer-name" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
              {t("welcome.trainerName")}
            </label>
            <input
              id="welcome-trainer-name"
              type="text"
              autoComplete="name"
              className={inputClass}
              placeholder={t("welcome.trainerNamePlaceholder")}
              value={name}
              maxLength={120}
              onChange={(e) => {
                setName(e.target.value);
                setFormError("");
              }}
              disabled={busy}
            />
          </div>
          <TrainerCountryField
            id="welcome-trainer-country"
            country={country}
            onChange={(next) => {
              setCountry(next);
              setFormError("");
            }}
            disabled={busy}
          />
          {errorBox}
          <button type="submit" className={primaryButton} disabled={busy}>
            {busy ? t("welcome.creating") : t("welcome.createTrainer")}
          </button>
          <div className="text-center">{backButton}</div>
          {!fromChoice && (
            <div className="text-center">
              <button
                type="button"
                className="text-sm font-medium text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200"
                onClick={() => void leave()}
              >
                {t("welcome.signOut")}
              </button>
            </div>
          )}
        </form>
      );
      break;
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-white dark:bg-gray-900 px-6 py-12">
      <div className="max-w-md w-full">
        <img src="/mtdrb-logo.svg" alt="MTDRB" className="h-10 w-auto mx-auto mb-8" />
        {body}
      </div>
    </main>
  );
}
