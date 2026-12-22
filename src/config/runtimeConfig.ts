const readEnv = (key: string): string | undefined => {
  const value = import.meta.env[key] as string | undefined;
  const trimmed = value?.trim();
  return trimmed || undefined;
};

const readNumber = (key: string, fallback: number): number => {
  const raw = readEnv(key);
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const DEFAULT_APP_NAME = readEnv("VITE_APP_NAME") || "MTDRB Fitness";
const configuredLanguage = (readEnv("VITE_DEFAULT_LANGUAGE") || "en").toLowerCase();
export const DEFAULT_LANGUAGE = configuredLanguage.startsWith("ar") ? "ar" : "en";
// The time zone of a business that has none saved. The database uses the same one
// (public.fitness_time_zone), and the two must match: the browser's own zone, or a
// deployment setting, would put a visit on one day here and another day there.
export const DEFAULT_TIMEZONE = "Asia/Riyadh";
export const DEFAULT_CURRENCY = readEnv("VITE_DEFAULT_CURRENCY") || "USD";
export const DEFAULT_COUNTRY_CODE = readEnv("VITE_DEFAULT_COUNTRY_CODE") || "";
export const DEFAULT_VAT_RATE = readNumber("VITE_DEFAULT_VAT_RATE", 0);
export const PLATFORM_CURRENCY =
  readEnv("VITE_PLATFORM_CURRENCY") || "USD";
export const STARTER_EXTRA_LOCATION_PRICE = readNumber("VITE_STARTER_EXTRA_LOCATION_PRICE", 25);
export const PRO_EXTRA_LOCATION_PRICE = readNumber("VITE_PRO_EXTRA_LOCATION_PRICE", 40);

// MTDRB Go (iPhone) on the App Store, where every plan is bought; empty until the
// app is public, and then the site links to it.
export const APP_STORE_URL = readEnv("VITE_APP_STORE_URL") || "";
// Where people write for help: the Support page (mtdrb.net/support, MTDRB Go's
// Support URL on the App Store). The legal pages already publish legal@mtdrb.net;
// set VITE_SUPPORT_EMAIL to use another mailbox.
export const SUPPORT_EMAIL = readEnv("VITE_SUPPORT_EMAIL") || "legal@mtdrb.net";
// Display prices of what MTDRB Go sells (the real ones are set in App Store Connect,
// and the store shows the local price): a gym's one plan (MTDRB Gym, every location
// and analytics included), a month; a personal trainer's MTDRB Go Pro, a month or a
// year; and a member's personal tracker, a year.
export const GYM_PLAN_PRICE = readNumber("VITE_GYM_PRICE", 24.99);
export const TRAINER_PRO_PRICE = readNumber("VITE_TRAINER_PRO_PRICE", 9.99);
export const TRAINER_PRO_YEARLY_PRICE = readNumber("VITE_TRAINER_PRO_YEARLY_PRICE", 99.99);
export const TRACKER_YEARLY_PRICE = readNumber("VITE_TRACKER_PRICE", readNumber("VITE_TRACKER_UNLOCK_PRICE", 19.99));

// The Paddle-era plans below are only for gyms Paddle still bills (Settings →
// Billing's Starter → Pro upgrade and extra locations); nothing new is sold on them.

export type SubscriptionPlan = {
  id: "starter" | "pro";
  name: string;
  price: number;
  period: "month" | "year";
  currency: string;
  description: string;
  features: string[];
  popular: boolean;
  color: "blue" | "purple";
};

export const SUBSCRIPTION_PLANS: SubscriptionPlan[] = [
  {
    id: "starter",
    name: readEnv("VITE_STARTER_PLAN_NAME") || "Starter",
    price: readNumber("VITE_STARTER_PRICE", 24.99),
    period: "month",
    currency: PLATFORM_CURRENCY,
    description: "Perfect for single-location gyms",
    features: [
      "All core features",
      "Single location",
      `+${readNumber("VITE_STARTER_EXTRA_LOCATION_PRICE", 25)} ${PLATFORM_CURRENCY}/month per extra location`,
      "Email support",
    ],
    popular: false,
    color: "blue",
  },
  {
    id: "pro",
    name: readEnv("VITE_PRO_PLAN_NAME") || "Pro",
    price: readNumber("VITE_PRO_PRICE", 89),
    period: "month",
    currency: PLATFORM_CURRENCY,
    description: "Everything in Starter & scale your gym",
    features: [
      "Everything in Starter",
      `+${readNumber("VITE_PRO_EXTRA_LOCATION_PRICE", 40)} ${PLATFORM_CURRENCY}/month per extra location`,
      "Unlimited members",
      "Analytics",
      "Priority support",
    ],
    popular: true,
    color: "purple",
  },
];

export const currencyLabel = (currency?: string): string => {
  const normalized = currency?.trim().toUpperCase();
  return normalized || "";
};
