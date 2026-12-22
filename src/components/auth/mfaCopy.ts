import type { TFunction } from "i18next";

export type MfaErrorKind = "unavailable" | "load" | "enrol" | "rateLimited" | "wrongCode" | "format" | "disabled" | "other";

/** The words on the second-step screen, which the owner's console and a business's staff share. */
export interface MfaCopy {
  title: string;
  intro: string;
  signedInAs: (email: string) => string;
  /** Name of a new authenticator entry, as Supabase lists it. */
  factorName: string;
  loading: string;
  scan: string;
  qrAlt: string;
  secretHint: string;
  enterCode: string;
  codeLabel: string;
  cooldown: (seconds: number) => string;
  submitting: string;
  turnOn: string;
  verify: string;
  reload: string;
  signOut: string;
  cancel: string;
  /** What went wrong. `detail` is the service's own message, shown to the owner only. */
  error: (kind: MfaErrorKind, detail?: string) => string;
}

const factorStamp = () => new Date().toISOString().slice(0, 16);

/** The platform console is in English only. */
export const ownerMfaCopy = (): MfaCopy => ({
  title: "Platform console — verify it’s you",
  intro: "This area needs a second factor.",
  signedInAs: (email) => `Signed in as ${email}.`,
  factorName: `MTDRB owner ${factorStamp()}`,
  loading: "Loading",
  scan:
    "Scan this with an authenticator app (1Password, Google Authenticator, Authy…), then enter the 6-digit code it shows. Enrol a second device or keep the secret below somewhere safe so losing one phone doesn’t lock you out.",
  qrAlt: "Authenticator QR code",
  secretHint: "Can’t scan? Enter this secret:",
  enterCode: "Enter the current 6-digit code from your authenticator app.",
  codeLabel: "6-digit code",
  cooldown: (seconds) => `Try again in ${seconds}s.`,
  submitting: "Verifying…",
  turnOn: "Turn on and continue",
  verify: "Verify",
  reload: "Reload",
  signOut: "Sign out",
  cancel: "Cancel",
  error: (kind, detail) => {
    switch (kind) {
      case "unavailable":
        return "Two-factor authentication is not available in this environment.";
      case "load":
        return detail ?? "Could not load your authenticators.";
      case "enrol":
        return detail ?? "Could not set up two-factor authentication.";
      case "rateLimited":
        return "Too many attempts. Wait a moment before trying again.";
      case "wrongCode":
        return "That code did not match. Wait for the next code in your app and try again.";
      case "format":
        return "Enter the 6-digit code from your authenticator app.";
      case "disabled":
        return "Authenticator-app MFA is switched off for this project. Enable TOTP in Supabase → Authentication → Multi-Factor, then reload.";
      case "other":
        return detail ?? "Something went wrong.";
    }
  },
});

export const staffMfaCopy = (t: TFunction): MfaCopy => ({
  title: t("staffMfa.title"),
  intro: t("staffMfa.intro"),
  signedInAs: (email) => t("staffMfa.signedInAs", { email }),
  factorName: `MTDRB ${factorStamp()}`,
  loading: t("staffMfa.loading"),
  scan: t("staffMfa.scan"),
  qrAlt: t("staffMfa.qrAlt"),
  secretHint: t("staffMfa.secretHint"),
  enterCode: t("staffMfa.enterCode"),
  codeLabel: t("staffMfa.codeLabel"),
  cooldown: (seconds) => t("staffMfa.cooldown", { count: seconds }),
  submitting: t("staffMfa.submitting"),
  turnOn: t("staffMfa.turnOn"),
  verify: t("staffMfa.verify"),
  reload: t("staffMfa.reload"),
  signOut: t("staffMfa.signOut"),
  cancel: t("staffMfa.cancel"),
  error: (kind) => {
    switch (kind) {
      case "rateLimited":
        return t("staffMfa.errors.rateLimited");
      case "wrongCode":
        return t("staffMfa.errors.wrongCode");
      case "format":
        return t("staffMfa.enterCode");
      case "disabled":
      case "unavailable":
        return t("staffMfa.errors.unavailable");
      default:
        return t("staffMfa.errors.other");
    }
  },
});
