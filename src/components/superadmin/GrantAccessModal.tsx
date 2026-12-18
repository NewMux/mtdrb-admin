import React, { useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import { SmartButton, UnifiedModal } from "../ui";
import { grantAccess } from "../../api/platformAdmin";
import type { AccessState, BusinessKind, SubscriptionSummary } from "../../types/platformAdmin";
import {
  GRANT_DURATIONS,
  GRANT_PLAN_TIER,
  businessKind,
  businessNoun,
  computeGrantUntil,
  formatDate,
  hasPaddleHistory,
  planName,
  validateGrantInput,
  type GrantDurationKey,
  type GrantErrors,
} from "../../utils/platformAdmin";

export interface GrantTarget {
  id: string;
  name: string;
  /** Gym or personal trainer; missing from an older database (a gym). */
  kind?: BusinessKind;
  subscription: SubscriptionSummary | null;
  accessState: AccessState;
}

interface GrantAccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Called after the grant succeeds so the caller can refetch. */
  onDone: () => void;
  tenant: GrantTarget;
}

const inputClass =
  "mt-1 w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500";

/**
 * Gives a business free access: its full plan (MTDRB Gym, or MTDRB Go Pro for a
 * trainer) as a manual subscription row, until a date or with no end date.
 * Businesses normally subscribe themselves in MTDRB Go; this is the exception
 * (a launch partner, a demo account for App Review). The database does the real
 * checking - it refuses a business that is paying through the App Store or
 * Paddle - and this dialog helps the owner choose deliberately: "no end date"
 * needs the name typed, and a business with Paddle history gets a warning.
 */
export default function GrantAccessModal({ isOpen, onClose, onDone, tenant }: GrantAccessModalProps) {
  const isChange = tenant.accessState === "complimentary";
  const kind = businessKind(tenant.kind);
  const noun = businessNoun(kind);
  const [durationKey, setDurationKey] = useState<GrantDurationKey>("30d");
  const [customDate, setCustomDate] = useState("");
  const [reason, setReason] = useState("");
  const [confirmName, setConfirmName] = useState("");
  const [errors, setErrors] = useState<GrantErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setDurationKey("30d");
    setCustomDate("");
    setReason("");
    setConfirmName("");
    setErrors({});
    setServerError(null);
  }, [isOpen, tenant.id]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const found = validateGrantInput({
      durationKey,
      customDate,
      reason,
      confirmName,
      tenantName: tenant.name,
    });
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    const { until } = computeGrantUntil(durationKey, customDate);
    setSaving(true);
    setServerError(null);
    try {
      await grantAccess({ tenantId: tenant.id, planTier: GRANT_PLAN_TIER, until, reason });
      toast.success(
        until
          ? `${tenant.name} has free access until ${formatDate(until)}`
          : `${tenant.name} has free access with no end date`,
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
      title={isChange ? "Change free access" : "Give free access"}
      subtitle={tenant.name}
      slideFrom="center"
      maxWidth="lg"
      footer={
        <div className="flex justify-end gap-3">
          <SmartButton type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </SmartButton>
          <SmartButton type="submit" form="grant-access-form" loading={saving}>
            {isChange ? "Save" : "Give free access"}
          </SmartButton>
        </div>
      }
    >
      <form id="grant-access-form" onSubmit={submit} noValidate className="space-y-5 text-start">
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700 dark:border-gray-700 dark:bg-gray-900/40 dark:text-gray-300">
          <p className="font-medium text-gray-900 dark:text-gray-100">{planName(kind)}, free</p>
          <p className="mt-1">
            {kind === "trainer"
              ? "Everything MTDRB Go Pro includes: clients, sessions, packages, payments and the marketplace listing."
              : "Everything MTDRB Gym includes: every location and analytics."}{" "}
            Nothing is charged, and it is not an App Store subscription. Businesses normally subscribe themselves in
            MTDRB Go; use this for exceptions, such as a launch partner or a demo account for App Review.
          </p>
        </div>

        {hasPaddleHistory(tenant.subscription) && (
          <p className="rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 p-3 text-sm text-amber-800 dark:text-amber-200">
            This gym has a Paddle subscription on record (from before the App Store). Make sure it is cancelled in
            Paddle first: a late or retried Paddle event can overwrite free access.
          </p>
        )}
        {tenant.subscription?.payment_provider === "apple" && (
          <p className="rounded-lg bg-sky-50 dark:bg-sky-900/20 border border-sky-200 dark:border-sky-800 p-3 text-sm text-sky-800 dark:text-sky-200">
            This {noun} had an App Store subscription. If they subscribe again in MTDRB Go, the App Store plan takes
            over from this free access.
          </p>
        )}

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
              <label htmlFor="grant-custom-date" className="block text-sm text-gray-700 dark:text-gray-300">
                End date
              </label>
              <input
                id="grant-custom-date"
                type="date"
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                className={inputClass}
              />
            </div>
          )}
          {durationKey === "none" && (
            <div className="mt-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 p-3">
              <p className="text-sm text-red-800 dark:text-red-200">
                This {noun} keeps free access until you end it. Type its name to confirm.
              </p>
              <label htmlFor="grant-confirm-name" className="sr-only">
                Business name
              </label>
              <input
                id="grant-confirm-name"
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
                placeholder={tenant.name}
                autoComplete="off"
                className={inputClass}
              />
              {errors.confirmName && (
                <p className="mt-1 text-sm text-red-600 dark:text-red-400" role="alert">
                  {errors.confirmName}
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
          <label htmlFor="grant-reason" className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            Reason (saved in the activity log)
          </label>
          <textarea
            id="grant-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            maxLength={500}
            placeholder="e.g. Launch partner: free for 90 days"
            className={inputClass}
          />
          {errors.reason && (
            <p className="mt-1 text-sm text-red-600 dark:text-red-400" role="alert">
              {errors.reason}
            </p>
          )}
        </div>

        {serverError && (
          <p className="rounded-lg bg-red-50 dark:bg-red-900/20 p-3 text-sm text-red-700 dark:text-red-300" role="alert">
            {serverError}
          </p>
        )}
      </form>
    </UnifiedModal>
  );
}
