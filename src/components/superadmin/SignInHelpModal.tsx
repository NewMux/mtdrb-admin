import React, { useId, useState } from "react";
import { toast } from "react-hot-toast";
import { SmartButton, UnifiedModal } from "../ui";
import Captcha from "../auth/Captcha";
import { panelInput, panelLabel } from "./panelStyles";
import { confirmEmail, sendSignInEmail } from "../../api/platformAdmin";
import { useCaptcha } from "../../hooks/useCaptcha";

interface SignInHelpModalProps {
  user: { id: string; email: string; emailConfirmed: boolean };
  onClose: () => void;
  onDone: () => void;
}

/**
 * Helps someone who can't get in: a new password-reset or confirmation email, or
 * confirming the address by hand. The owner never sees or sets anybody's password.
 * Mount it only while it is open.
 */
export default function SignInHelpModal({ user, onClose, onDone }: SignInHelpModalProps) {
  const id = useId();
  const captcha = useCaptcha();
  const [busy, setBusy] = useState<"reset" | "confirmation" | "confirm" | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const run = async (what: "reset" | "confirmation" | "confirm", work: () => Promise<unknown>, success: string) => {
    setBusy(what);
    setError(null);
    try {
      await work();
      toast.success(success);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn’t work. Try again.");
    } finally {
      if (what !== "confirm") captcha.reset();
      setBusy(null);
    }
  };

  const kind = user.emailConfirmed ? "reset" : "confirmation";
  return (
    <UnifiedModal
      isOpen
      onClose={onClose}
      title="Help with signing in"
      subtitle={user.email}
      slideFrom="center"
      maxWidth="md"
      footer={
        <div className="flex justify-end">
          <SmartButton type="button" variant="ghost" onClick={onClose} disabled={busy !== null}>
            Close
          </SmartButton>
        </div>
      }
    >
      <div className="space-y-5 text-start text-sm text-gray-700 dark:text-gray-300">
        <section className="space-y-2">
          <h3 className="font-semibold text-gray-900 dark:text-white">
            {user.emailConfirmed ? "Forgot their password" : "Never confirmed their email"}
          </h3>
          <p>
            {user.emailConfirmed
              ? "Emails them a link to choose a new password. You never see it."
              : "They can’t sign in until they open the link in the confirmation email. This sends it again."}
          </p>
          <Captcha captcha={captcha} />
          <SmartButton
            type="button"
            size="sm"
            loading={busy === kind}
            disabled={busy !== null || captcha.pending}
            onClick={() =>
              void run(
                kind,
                () => sendSignInEmail(user.id, kind, captcha.token),
                kind === "reset" ? `Password reset email sent to ${user.email}` : `Confirmation email sent to ${user.email}`,
              )
            }
          >
            {kind === "reset" ? "Send password reset email" : "Send confirmation email again"}
          </SmartButton>
        </section>

        {!user.emailConfirmed && (
          <form
            className="space-y-2 border-t border-gray-200 pt-4 dark:border-gray-700"
            onSubmit={(e) => {
              e.preventDefault();
              void run("confirm", () => confirmEmail(user.id, reason), `${user.email} can sign in now`);
            }}
          >
            <h3 className="font-semibold text-gray-900 dark:text-white">The email never arrives</h3>
            <p>
              Confirm the address by hand, and they can sign in with their password. Do it only when you know it’s theirs,
              for example because they wrote to you from it.
            </p>
            <label htmlFor={`${id}-reason`} className={panelLabel}>
              Reason (saved in the activity log)
            </label>
            <textarea
              id={`${id}-reason`}
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className={panelInput}
            />
            <SmartButton
              type="submit"
              size="sm"
              variant="warning"
              loading={busy === "confirm"}
              disabled={busy !== null || reason.trim().length < 3}
            >
              Confirm the email by hand
            </SmartButton>
          </form>
        )}

        {error && (
          <p className="rounded-lg bg-red-50 p-3 text-red-700 dark:bg-red-900/20 dark:text-red-300" role="alert">
            {error}
          </p>
        )}
      </div>
    </UnifiedModal>
  );
}
