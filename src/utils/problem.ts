// What to say when the server refuses something. Its sentences are English and written
// for the log, so they are never put on a screen as they are: the ones a person can meet
// are told apart by their code or by how they start, and said in the reader's language.
// Anything else gets the screen's own words, and the original goes to the console.
// Refusals that carry a hint (booking, leads, promo codes, follow-ups) have their words
// where they are shown; a customer's own area has portalErrorKey().

import i18n from "../i18n";
import { captureError } from "../services/monitoring";
import { isCodeFault } from "./problemReport";

/** Supabase Auth's error codes, and the names of the errors it makes itself. */
const AUTH_CODES: Record<string, string | undefined> = {
  email_not_confirmed: "emailNotConfirmed",
  user_already_exists: "emailTaken",
  email_exists: "emailTaken",
  weak_password: "weakPassword",
  same_password: "samePassword",
  over_email_send_rate_limit: "tooMany",
  over_request_rate_limit: "tooMany",
  email_address_invalid: "emailInvalid",
  validation_failed: "emailInvalid",
  signup_disabled: "signupsClosed",
  email_provider_disabled: "signupsClosed",
  user_banned: "banned",
  captcha_failed: "captcha",
  session_expired: "signInAgain",
  session_not_found: "signInAgain",
  refresh_token_not_found: "signInAgain",
  otp_expired: "linkExpired",
  AuthSessionMissingError: "signInAgain",
  AuthRetryableFetchError: "offline",
  FunctionsFetchError: "offline",
};

const SENTENCES: readonly (readonly [RegExp, string])[] = [
  [/dynamically imported module|importing a module|unable to preload|javascript mime type/i, "fileMissing"],
  [/failed to fetch|networkerror|network error|load failed|fetch failed/i, "offline"],
  [/taking longer than expected|timed out/i, "slow"],
  [/^(Sign in (first|again)|User must be authenticated|Authentication required)|jwt expired|session (missing|has expired)/i, "signInAgain"],
  [/^Too many/i, "tooMany"],
  [/row-level security|^permission denied/i, "notAllowed"],
  [
    /^(Only an? (gym |workspace )?admin|Only the gym's admin|Only staff|Managing (roles|the team|credentials)|Viewing the team|Changing a membership|Recording a payment|Plan statistics|Check-in requires|Answering requests|Accepting requests|Inviting a member|Seeing overdue|Cancellations need|A membership's history|You do not have access)/,
    "notAllowed",
  ],
  [/^(An active subscription is required|The subscription is not active)/, "noPlan"],

  [/^New sign-ups are paused/, "auth.signupsPaused"],

  // The team
  [/^That email already has an account/, "emailInUse"],
  [/^Enter a valid email/, "emailInvalid"],
  [/^A gym can have at most/, "teamFull"],
  [/^Could not send the invitation/, "inviteNotSent"],
  [/^A role with that name/, "roleNameTaken"],
  [/^(Role not found|That role no longer)/, "roleGone"],
  [/^Move the people on this role/, "roleInUse"],
  [/^You cannot change your own role/, "ownRole"],
  [/^You cannot remove yourself/, "ownSelf"],
  [/^That person is not on your team/, "notOnTeam"],

  // Check-in, cards and readers
  [/^That card or user id is already/, "cardTaken"],
  [/^A card number or user id/, "cardMissing"],
  [/^Enter a device name/, "deviceName"],
  [/^Device not found/, "gone"],

  // Requests from the app
  [/^Request not found/, "requestAnswered"],
  [/^This person has deleted/, "personGone"],
  [/^(This person is already connected|This member is already connected|Member not found or already)/, "alreadyConnected"],
  [/^(Member|Plan|Class|Booking|Branch|Product) (not found|does not belong)/, "gone"],
  [/^Note is too long/, "noteTooLong"],
  [/^This plan is not active/, "planInactive"],

  // The plan of a gym Paddle still bills
  [/^Your last payment failed/, "paymentFailed"],
  [/^Billing could not (complete|make)/, "notCharged"],
  [/so nothing was deleted/, "notDeleted"],
  [/^(Billing could not|Could not reach billing)/, "notChanged"],
  [/^Your subscription is set to end/, "planEnding"],
  [/^You have \d+ locations in use/, "locationsInUse"],

  // Deleting an account
  [/^(The name you typed|The email you typed|The confirmation)/, "confirmMismatch"],
  [/^(You are an admin of a gym|You are the only admin|This account has records in a gym)/, "onlyAdmin"],
  [/^Enter the code from your authenticator/, "secondStep"],
  [/^(Could not check your subscription|Something went wrong and your data was not deleted|Deletion is not available|Cancel this gym's subscription)/, "notDeleted"],
];

function nameAndMessage(error: unknown): { codes: string[]; message: string } {
  if (typeof error === "string") return { codes: [], message: error };
  if (typeof error !== "object" || error === null) return { codes: [], message: "" };
  const e = error as { code?: unknown; name?: unknown; message?: unknown };
  return {
    codes: [e.code, e.name].filter((c): c is string => typeof c === "string"),
    message: typeof e.message === "string" ? e.message.trim() : "",
  };
}

/** The translation key for a refusal, or null when it is not one we know. */
export function problemKey(error: unknown): string | null {
  const { codes, message } = nameAndMessage(error);
  const known = codes.map((c) => AUTH_CODES[c]).find(Boolean) ?? SENTENCES.find(([starts]) => starts.test(message))?.[1];
  if (!known) return null;
  return known.includes(".") ? known : `problems.${known}`;
}

/**
 * A refusal in the reader's language, or `otherwise` (already translated) for one we don't know.
 * When the code itself broke, MTDRB hears of it too: a screen that catches it hides it from us.
 */
export function problemText(error: unknown, otherwise: string): string {
  const key = problemKey(error);
  if (key) return i18n.t(key);
  if (error) console.error(error);
  if (isCodeFault(error)) captureError(error);
  return otherwise;
}
