import React, { useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import { SmartButton, UnifiedModal } from "../ui";
import { grantTracking } from "../../api/platformAdmin";
import { GRANT_DURATIONS, computeGrantUntil, formatDate, type GrantDurationKey } from "../../utils/platformAdmin";

interface GrantTrackingModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called after the grant succeeds so the caller can refetch. */
  onDone: () => void;
  customer: { userId: string; email: string };
  /** The customer already has free access: this changes how long it lasts. */
  isChange: boolean;
}

type Errors = Partial<Record<"duration" | "reason" | "confirm", string>>;

const inputClass =
  "mt-1 w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500";

/**
 * Gives a customer the personal tracker free, for exceptions (a partner, an App
 * Review demo account, a support case): until a date, or with no end date (the
 * email typed to confirm). It is the owner's own grant, never an App Store
 * purchase; the database refuses it while the customer pays through the App
 * Store, and a purchase later simply comes first.
 */
export default function GrantTrackingModal({ isOpen, onClose, onDone, customer, isChange }: GrantTrackingModalProps) {
  const [durationKey, setDurationKey] = useState<GrantDurationKey>("30d");
  const [customDate, setCustomDate] = useState("");
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setDurationKey("30d");
    setCustomDate("");
    setReason("");
    setConfirm("");
    setErrors({});
    setServerError(null);
  }, [isOpen, customer.userId]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const found: Errors = {};
    const { until, error } = computeGrantUntil(durationKey, customDate);
    if (error) found.duration = error;
    const why = reason.trim();
    if (why.length < 3) found.reason = "Give a short reason (at least 3 characters).";
    else if (why.length > 500) found.reason = "Keep the reason under 500 characters.";
    if (durationKey === "none" && confirm.trim().toLowerCase() !== customer.email.trim().toLowerCase()) {
      found.confirm = "Type the customer's email to confirm free access with no end date.";
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setSaving(true);
    setServerError(null);
    try {
      await grantTracking({ userId: customer.userId, until, reason: why });
      toast.success(
        until
          ? `${customer.email} has the personal tracker free until ${formatDate(until)}`
          : `${customer.email} has the personal tracker free with no end date`,
      );
      onDone();
    } catch (err) {
      setServerError(err instanceof Error ? err.message : "Could not give free access.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={onClose}
      title={isChange ? "Change free personal tracker" : "Give the personal tracker free"}
      subtitle={customer.email}
      slideFrom="center"
      maxWidth="lg"
      footer={
        <div className="flex justify-end gap-3">
          <SmartButton type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </SmartButton>
          <SmartButton type="submit" form="grant-tracking-form" loading={saving}>
            {isChange ? "Save" : "Give free access"}
          </SmartButton>
        </div>
      }
    >
      <form id="grant-tracking-form" onSubmit={submit} noValidate className="space-y-5 text-start">
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700 dark:border-gray-700 dark:bg-gray-900/40 dark:text-gray-300">
          <p className="font-medium text-gray-900 dark:text-gray-100">Personal tracker, free</p>
          <p className="mt-1">
            Their own food and workout log, Log by chat and AI apps, exactly as with the yearly subscription. Nothing is
            charged, and it is not an App Store subscription. Customers normally subscribe in MTDRB Go; use this for
            exceptions, such as a partner or a demo account for App Review. If they subscribe later, their subscription
            comes first.
          </p>
        </div>

        <fieldset>
          <legend className="text-sm font-medium text-gray-700 dark:text-gray-300">Free access lasts</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {GRANT_DURATIONS.map((d) => (
              <button
                key={d.key}
                type="button"
                aria-pressed={durationKey === d.key}
                onClick={() => setDurationKey(d.key)}
                className={`rounded-full border px-3 py-1.5 text-sm ${
                  durationKey === d.key
                    ? "border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-900/20 dark:text-sky-300"
                    : "border-gray-300 text-gray-700 dark:border-gray-600 dark:text-gray-300"
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>
          {durationKey === "custom" && (
            <div className="mt-3">
              <label htmlFor="tracking-custom-date" className="block text-sm text-gray-700 dark:text-gray-300">
                End date
              </label>
              <input
                id="tracking-custom-date"
                type="date"
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                className={inputClass}
              />
            </div>
          )}
          {durationKey === "none" && (
            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-800 dark:bg-red-900/20">
              <p className="text-sm text-red-800 dark:text-red-200">
                They keep the personal tracker free until you end it. Type their email to confirm.
              </p>
              <label htmlFor="tracking-confirm" className="sr-only">
                Customer&apos;s email
              </label>
              <input
                id="tracking-confirm"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                placeholder={customer.email}
                autoComplete="off"
                className={inputClass}
              />
              {errors.confirm && (
                <p className="mt-1 text-sm text-red-600 dark:text-red-400" role="alert">
                  {errors.confirm}
                </p>
              )}
            </div>
          )}
          {errors.duration && (
            <p className="mt-2 text-sm text-red-600 dark:text-red-400" role="alert">
              {errors.duration}
            </p>
          )}
        </fieldset>

        <div>
          <label htmlFor="tracking-reason" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            Reason (saved in the activity log)
          </label>
          <textarea
            id="tracking-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            maxLength={500}
            placeholder="e.g. App Review demo account"
            className={inputClass}
          />
          {errors.reason && (
            <p className="mt-1 text-sm text-red-600 dark:text-red-400" role="alert">
              {errors.reason}
            </p>
          )}
        </div>

        {serverError && (
          <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300" role="alert">
            {serverError}
          </p>
        )}
      </form>
    </UnifiedModal>
  );
}
