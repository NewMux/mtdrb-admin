import React, { useEffect, useId, useState } from "react";
import { toast } from "react-hot-toast";
import { SmartButton, UnifiedModal } from "../ui";
import { inviteBusiness } from "../../api/platformAdmin";
import type { BusinessKind, InviteBusinessResult } from "../../types/platformAdmin";
import { countryName } from "../../config/regions";
import { TRAINER_COUNTRIES } from "../../utils/ensureGym";
import {
  GRANT_DURATIONS,
  GRANT_PLAN_TIER,
  computeGrantUntil,
  formatDate,
  type GrantDurationKey,
} from "../../utils/platformAdmin";

// A new business's free access is always time-limited here; "no end date" and
// custom dates stay on the business's own Give free access dialog.
const DURATIONS = GRANT_DURATIONS.filter((d) => d.key !== "custom" && d.key !== "none");

interface InviteBusinessModalProps {
  /** Which business to create: a gym and its admin, or a personal trainer's. */
  kind: BusinessKind;
  isOpen: boolean;
  onClose: () => void;
  onDone: (result: InviteBusinessResult) => void;
}

const WORDS: Record<
  BusinessKind,
  { title: string; subtitle: string; name: string; nameMax: number; email: string; freeFor: string; after: string }
> = {
  gym: {
    title: "Invite a gym",
    subtitle: "Creates the gym with MTDRB Gym free for a while, and emails its admin",
    name: "Gym name",
    nameMax: 160,
    email: "Admin email",
    freeFor: "MTDRB Gym free for",
    after: "After that, the gym’s admin subscribes in MTDRB Go.",
  },
  trainer: {
    title: "Invite a personal trainer",
    subtitle: "Creates their business with MTDRB Go Pro free for a while, and emails them",
    name: "Trainer’s name or business name",
    nameMax: 120,
    email: "Trainer’s email",
    freeFor: "MTDRB Go Pro free for",
    after: "After that, the trainer subscribes to MTDRB Go Pro in MTDRB Go.",
  },
};

const inputClass =
  "mt-1 w-full rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 px-3 py-2 text-sm text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-sky-500";

/**
 * Creates a business and emails its admin an invitation, for businesses the
 * owner signs up in person: a gym, which starts with MTDRB Gym free for the
 * chosen length, or a personal trainer, whose business (in one of the six Gulf
 * countries, like the sign-up) starts with MTDRB Go Pro free. Both are stored as
 * "pro", like an App Store plan; after that they subscribe in MTDRB Go. The
 * invited person sets their own password from the email link.
 */
export default function InviteBusinessModal({ kind, isOpen, onClose, onDone }: InviteBusinessModalProps) {
  const id = useId();
  const words = WORDS[kind];
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [country, setCountry] = useState("");
  const [durationKey, setDurationKey] = useState<GrantDurationKey>("30d");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setName("");
    setEmail("");
    setCountry("");
    setDurationKey("30d");
    setReason("");
    setError(null);
  }, [isOpen, kind]);

  const until = computeGrantUntil(durationKey, "").until;
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const countryOk = kind === "gym" || country !== "";
  const canSubmit = name.trim().length > 0 && emailOk && countryOk && reason.trim().length >= 3 && !saving;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      const result = await inviteBusiness({
        kind,
        name,
        adminEmail: email,
        ...(kind === "trainer" ? { country } : {}),
        planTier: GRANT_PLAN_TIER,
        until,
        reason,
      });
      toast.success(`Invitation sent to ${result.email}`);
      onDone(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the invitation.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={onClose}
      title={words.title}
      subtitle={words.subtitle}
      slideFrom="center"
      maxWidth="md"
      footer={
        <div className="flex justify-end gap-3">
          <SmartButton type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </SmartButton>
          <SmartButton type="submit" form={`${id}-form`} loading={saving} disabled={!canSubmit}>
            Send invitation
          </SmartButton>
        </div>
      }
    >
      <form id={`${id}-form`} onSubmit={submit} className="space-y-4 text-start">
        <div>
          <label htmlFor={`${id}-name`} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            {words.name}
          </label>
          <input
            id={`${id}-name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={words.nameMax}
            autoComplete="off"
            className={inputClass}
          />
        </div>

        <div>
          <label htmlFor={`${id}-email`} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            {words.email}
          </label>
          <input
            id={`${id}-email`}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            maxLength={254}
            autoComplete="off"
            className={inputClass}
          />
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            Must be a new email. If that person already has an account, ask them to sign in instead.
          </p>
        </div>

        {kind === "trainer" && (
          <div>
            <label htmlFor={`${id}-country`} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
              Where they coach
            </label>
            <select
              id={`${id}-country`}
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              className={inputClass}
            >
              <option value="">Choose a country</option>
              {TRAINER_COUNTRIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {countryName(c.code, "en")}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              Their prices use its currency, and their dates its time zone.
            </p>
          </div>
        )}

        <div>
          <label htmlFor={`${id}-duration`} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            {words.freeFor}
          </label>
          <select
            id={`${id}-duration`}
            value={durationKey}
            onChange={(e) => setDurationKey(e.target.value as GrantDurationKey)}
            className={inputClass}
          >
            {DURATIONS.map((d) => (
              <option key={d.key} value={d.key}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
        {until && (
          <p className="-mt-2 text-xs text-gray-500 dark:text-gray-400">
            Free access ends {formatDate(until)}. {words.after}
          </p>
        )}

        <div>
          <label htmlFor={`${id}-reason`} className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            Reason (saved in the activity log)
          </label>
          <textarea
            id={`${id}-reason`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={2}
            maxLength={500}
            className={inputClass}
          />
        </div>

        {error && (
          <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300" role="alert">
            {error}
          </p>
        )}
      </form>
    </UnifiedModal>
  );
}
