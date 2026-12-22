import React, { useId, useState } from "react";
import { FiPauseCircle, FiPlayCircle } from "react-icons/fi";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { SmartModal } from "../../ui/SmartModal";
import { SmartButton } from "../../ui/DesignSystem";
import {
  addDays, freezeLength, freezeMember, unfreezeMember, FREEZE_REASONS, LifecycleError, paidUntil,
  type FreezeReason, type LifecycleMember,
} from "../../../api/memberLifecycle";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { useRTL } from "../../../hooks/useRTL";
import { toZonedDateString } from "../../../utils/periodBoundaries";
import { formatDay } from "../goalFormat";

/** The customer's own request, when the freeze answers one: its days and words fill the form in. */
export interface FreezeRequest {
  id: string;
  from: string | null;
  until: string | null;
  note: string | null;
  /** What staff wrote back, sent with the approval. */
  response: string;
}

interface FreezeMemberModalProps {
  member: LifecycleMember;
  request?: FreezeRequest;
  onClose: () => void;
  onDone: () => void;
}

const LENGTHS = [
  { key: "week", days: 7 },
  { key: "twoWeeks", days: 14 },
  { key: "month", days: 30 },
] as const;

/**
 * Pauses a membership between two days, or ends (or calls off) the freeze a member already
 * has. What it does to the paid period is spelled out before anything is saved.
 */
const FreezeMemberModal: React.FC<FreezeMemberModalProps> = ({ member, request, onClose, onDone }) => {
  const { t, i18n } = useTranslation();
  const { isRTL } = useRTL();
  const { config } = useGymConfig();
  const id = useId();
  const today = toZonedDateString(new Date(), config.timezone);

  // A request that waited past its first day starts today, for the days that are left.
  const asked = request?.from && request.until && request.until >= today ? { from: request.from < today ? today : request.from, until: request.until } : null;
  const [from, setFrom] = useState(asked?.from ?? today);
  const [until, setUntil] = useState(asked?.until ?? addDays(today, 13));
  const [reason, setReason] = useState<FreezeReason | "">("");
  const [note, setNote] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const name = member.name ?? t("members.member");
  const show = (day: string) => formatDay(day, i18n.language);
  const days = freezeLength(from, until);
  const paid = paidUntil(member.planEnd, config.timezone, new Date());
  const current = member.freeze && member.freeze.until >= today ? member.freeze : null;
  const running = current !== null && current.from <= today;

  const run = async (change: () => Promise<string[]>) => {
    setWorking(true);
    setError(null);
    try {
      toast.success((await change()).filter(Boolean).join(" "));
      onDone();
    } catch (e) {
      setError(t(`members.lifecycle.errors.${e instanceof LifecycleError ? e.key : "failed"}`));
      setWorking(false);
    }
  };
  const freeze = () =>
    run(async () => {
      if (!member.id || !reason) return [];
      const after = await freezeMember({
        memberId: member.id, from, until, reason, note, request: request ? { id: request.id, response: request.response } : undefined,
      });
      return [
        t(after.freeze?.active ? "toasts.memberFrozen" : "toasts.memberFreezePlanned", { name, from: show(from), until: show(until) }),
        after.cancelledBookings > 0 ? t("toasts.bookingsCancelled", { count: after.cancelledBookings }) : "",
      ];
    });
  const end = () =>
    run(async () => {
      if (!member.id) return [];
      const after = await unfreezeMember(member.id);
      return [
        t(running ? "toasts.memberUnfrozen" : "toasts.memberFreezeCalledOff", { name }),
        running && after.expiryDate ? t("toasts.membershipPaidUntil", { date: show(after.expiryDate) }) : "",
      ];
    });

  const labelClass = "mb-2 block text-sm font-semibold text-gray-900 dark:text-white";
  const fieldClass =
    "w-full rounded-xl border border-gray-300 bg-white py-3 text-gray-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white";

  return (
    <SmartModal
      isOpen
      onClose={onClose}
      title={t(current ? "members.lifecycle.freeze.manage" : "members.lifecycle.freeze.title")}
      subtitle={name}
      size="lg"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-3">
          <SmartButton variant="secondary" onClick={onClose}>{t("common.close")}</SmartButton>
          {current ? (
            <SmartButton variant="primary" icon={<FiPlayCircle className="h-4 w-4" />} onClick={() => void end()} loading={working} disabled={working}>
              {t(running ? "members.lifecycle.freeze.endNow" : "members.lifecycle.freeze.callOff")}
            </SmartButton>
          ) : (
            <SmartButton
              variant="primary"
              icon={<FiPauseCircle className="h-4 w-4" />}
              onClick={() => void freeze()}
              loading={working}
              disabled={working || !reason || days === 0 || from < today}
            >
              {t("members.lifecycle.freeze.submit")}
            </SmartButton>
          )}
        </div>
      }
    >
      <div className="space-y-6 text-start" dir={isRTL ? "rtl" : "ltr"}>
        {error && (
          <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300">
            {error}
          </p>
        )}

        {current ? (
          <div className="space-y-3 text-sm text-gray-700 dark:text-gray-300">
            <p className="text-base font-semibold text-gray-900 dark:text-white">
              {t(running ? "members.lifecycle.frozenUntil" : "members.lifecycle.freezePlanned", { from: show(current.from), until: show(current.until) })}
            </p>
            <p>{t(running ? "members.lifecycle.freeze.endNowHint" : "members.lifecycle.freeze.callOffHint")}</p>
          </div>
        ) : (
          <>
            {request?.note && (
              <blockquote className="whitespace-pre-wrap rounded-lg bg-gray-50 p-4 text-sm text-gray-700 dark:bg-white/[0.04] dark:text-gray-300">{request.note}</blockquote>
            )}
            <fieldset>
              <legend className={labelClass}>{t("members.lifecycle.freeze.howLong")}</legend>
              <div className="mb-3 flex flex-wrap gap-2">
                {LENGTHS.map((l) => (
                  <button
                    key={l.key}
                    type="button"
                    aria-pressed={days === l.days}
                    onClick={() => setUntil(addDays(from || today, l.days - 1))}
                    className={`rounded-full border px-4 py-1.5 text-sm font-medium ${
                      days === l.days
                        ? "border-blue-600 bg-blue-50 text-blue-800 dark:border-blue-400 dark:bg-blue-900/20 dark:text-blue-200"
                        : "border-gray-300 text-gray-700 hover:border-gray-400 dark:border-gray-600 dark:text-gray-200"
                    }`}
                  >
                    {t(`members.lifecycle.freeze.lengths.${l.key}`)}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor={`${id}-from`} className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">{t("members.lifecycle.freeze.from")}</label>
                  <input id={`${id}-from`} type="date" required min={today} max={addDays(today, 365)} value={from}
                    onChange={(e) => {
                      // Moving the start keeps the length chosen.
                      if (e.target.value && days > 0) setUntil(addDays(e.target.value, days - 1));
                      setFrom(e.target.value);
                    }}
                    className={`${fieldClass} px-4`} />
                </div>
                <div>
                  <label htmlFor={`${id}-until`} className="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">{t("members.lifecycle.freeze.until")}</label>
                  <input id={`${id}-until`} type="date" required min={from || today} value={until} onChange={(e) => setUntil(e.target.value)} className={`${fieldClass} px-4`} />
                </div>
              </div>
            </fieldset>

            <div>
              <label htmlFor={`${id}-reason`} className={labelClass}>{t("members.lifecycle.freeze.reason")} *</label>
              <select id={`${id}-reason`} required value={reason}
                onChange={(e) => setReason(FREEZE_REASONS.find((r) => r === e.target.value) ?? "")}
                className={`${fieldClass} pe-9 ps-4`}>
                <option value="">{t("members.selectReason")}</option>
                {FREEZE_REASONS.map((r) => <option key={r} value={r}>{t(`members.lifecycle.reasons.${r}`)}</option>)}
              </select>
            </div>

            <div>
              <label htmlFor={`${id}-note`} className={labelClass}>{t("members.lifecycle.freeze.note")}</label>
              <textarea id={`${id}-note`} rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className={`${fieldClass} resize-none px-4`} />
            </div>

            {days > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200" data-testid="freeze-effects">
                <p className="mb-2 font-medium">{t("members.lifecycle.freeze.days", { count: days })}</p>
                <ul className="list-inside list-disc space-y-1 text-xs">
                  <li>{t("members.lifecycle.freeze.effects.door")}</li>
                  <li>{t("members.lifecycle.freeze.effects.classes")}</li>
                  {paid && <li>{t("members.lifecycle.freeze.effects.period", { before: show(paid), after: show(addDays(paid, days)) })}</li>}
                  <li>{t("members.lifecycle.freeze.effects.early")}</li>
                </ul>
              </div>
            )}
          </>
        )}
      </div>
    </SmartModal>
  );
};

export default FreezeMemberModal;
