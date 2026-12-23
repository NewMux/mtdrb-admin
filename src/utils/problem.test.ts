import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "../i18n";
import { problemKey, problemText } from "./problem";

afterEach(async () => {
  await i18n.changeLanguage("en");
  vi.restoreAllMocks();
});

describe("problemKey", () => {
  it.each([
    // Supabase Auth, by its code or the name of the error
    [{ code: "email_not_confirmed", message: "Email not confirmed" }, "problems.emailNotConfirmed"],
    [{ code: "user_already_exists", message: "User already registered" }, "problems.emailTaken"],
    [{ name: "AuthRetryableFetchError", message: "{}" }, "problems.offline"],
    [new TypeError("Failed to fetch"), "problems.offline"],
    [{ code: "PGRST301", message: "JWT expired" }, "problems.signInAgain"],
    // The database's and the Edge Functions' own sentences
    [new Error("Managing roles requires admin access"), "problems.notAllowed"],
    [new Error("Only the gym's admin can delete the gym."), "problems.notAllowed"],
    [new Error("Only a workspace admin can change billing."), "problems.notAllowed"],
    [new Error("Too many invitations. Try again later."), "problems.tooMany"],
    [new Error("That email already has an account. A person can belong to one gym; ask them to use a different email."), "problems.emailInUse"],
    [new Error("Member not found or already connected"), "problems.alreadyConnected"],
    [new Error("Member not found"), "problems.gone"],
    [new Error("You have 3 locations in use. Delete a branch before reducing below 2 extra."), "problems.locationsInUse"],
    [new Error("New sign-ups are paused for now. Please try again later."), "auth.signupsPaused"],
    ["The name you typed does not match your gym.", "problems.confirmMismatch"],
  ])("knows %o", (error, key) => expect(problemKey(error)).toBe(key));

  it("knows nothing about a wrong password or a stranger's error", () => {
    expect(problemKey({ code: "invalid_credentials", message: "Invalid login credentials" })).toBeNull();
    expect(problemKey(new Error('duplicate key value violates unique constraint "x"'))).toBeNull();
    expect(problemKey(null)).toBeNull();
  });
});

describe("problemText", () => {
  it("speaks the reader's language", async () => {
    await i18n.changeLanguage("ar");
    expect(problemText(new Error("You cannot remove yourself"), "x")).toBe(i18n.t("problems.ownSelf"));
    expect(problemText(new Error("You cannot remove yourself"), "x")).toMatch(/[؀-ۿ]/);
  });

  it("says the screen's own words for the rest, and keeps the original in the console", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const error = new Error("relation \"x\" does not exist");
    expect(problemText(error, "Could not save the role")).toBe("Could not save the role");
    expect(log).toHaveBeenCalledWith(error);
  });

  it("says what billing's refusal left as it was, not always a failed payment", () => {
    expect(problemKey(new Error("Billing could not make that change, so nothing was charged and your plan is unchanged."))).toBe("problems.notCharged");
    expect(problemKey(new Error("Billing could not cancel your subscription, so nothing was changed. Try again, or contact support."))).toBe("problems.notChanged");
    expect(problemKey(new Error("Billing could not cancel your subscription, so nothing was deleted and you have not been charged more."))).toBe("problems.notDeleted");
    expect(problemKey(new Error("Could not reach billing. Try again."))).toBe("problems.notChanged");
  });
});
