import React, { useId, useState } from "react";
import { AnimatePresence } from "framer-motion";
import { FiAlertTriangle, FiCalendar, FiClock, FiUserX } from "react-icons/fi";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { SmartModal } from "../../ui/SmartModal";
import { SmartButton } from "../../ui/DesignSystem";
import {
  CANCELLATION_REASONS,
  LifecycleError,
  cancelMembership,
  paidUntil,
  undoCancellation,
  type CancellationReason,
  type CancellationType,
  type LifecycleMember,
} from "../../../api/memberLifecycle";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { useRTL } from "../../../hooks/useRTL";
import { ltr } from "../../../utils/showDay";
import { formatDay } from "../goalFormat";

interface CancelMembershipModalProps {
  isOpen: boolean;
  onClose: () => void;
  member: LifecycleMember | null;
  /** The customer's request this answers: it is approved with the cancellation. */
  request?: { id: string; note: string | null; response: string };
  onSuccess: () => void;
}

/**
 * Ends a member's membership now, or at the end of the period already paid
 * (api/memberLifecycle.ts), with the reason on record. What will happen is spelled out
 * for the choice made, because the two are quite different for the member.
 */
const CancelMembershipModal: React.FC<CancelMembershipModalProps> = ({ isOpen, onClose, member, request, onSuccess }) => {
  const { config } = useGymConfig();
  const { t, i18n } = useTranslation();
  const { isRTL } = useRTL();
  const id = useId();

  const [type, setType] = useState<CancellationType>("immediate");
  const [reason, setReason] = useState<CancellationReason | "">("");
  const [notes, setNotes] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!member) return null;

  const memberName = member.name || t("members.member");
  const membershipType = member.membership_type || t("membershipPlans.noPlan");
  const expiry = member.planEnd || null;
  const periodEnd = paidUntil(expiry, config.timezone, new Date());

  const handleClose = () => {
    setType("immediate");
    setReason("");
    setNotes("");
    setConfirmed(false);
    setError(null);
    onClose();
  };

  const submit = async () => {
    if (!member.id || !reason || !confirmed) return;
    setWorking(true);
    setError(null);
    try {
      const { lastDay, cancelledBookings } = await cancelMembership({
        memberId: member.id, type, reason, note: notes, request: request ? { id: request.id, response: request.response } : undefined,
      });
      toast.success(
        [
          t(type === "immediate" ? "toasts.membershipEnded" : "toasts.membershipEnds", { name: memberName, date: formatDay(lastDay, i18n.language) }),
          cancelledBookings > 0 ? t("toasts.bookingsCancelled", { count: cancelledBookings }) : "",
        ].filter(Boolean).join(" "),
      );
      onSuccess();
      handleClose();
    } catch (err) {
      setError(t(`members.lifecycle.errors.${err instanceof LifecycleError ? err.key : "failed"}`));
    } finally {
      setWorking(false);
    }
  };

  const stay = async () => {
    if (!member.id) return;
    setWorking(true);
    setError(null);
    try {
      await undoCancellation(member.id);
      toast.success(t("toasts.cancellationUndone", { name: memberName }));
      onSuccess();
      handleClose();
    } catch (err) {
      setError(t(`members.lifecycle.errors.${err instanceof LifecycleError ? err.key : "failed"}`));
    } finally {
      setWorking(false);
    }
  };

  const choice = (value: CancellationType, Icon: typeof FiClock, title: string, hint: string, disabled = false) => (
    <button
      type="button"
      aria-pressed={type === value}
      disabled={disabled}
      onClick={() => setType(value)}
      className={`flex items-start gap-3 rounded-xl border-2 p-4 text-start transition-colors disabled:cursor-not-allowed ${
        type === value
          ? "border-blue-600 bg-blue-50 dark:border-blue-400 dark:bg-blue-900/20"
          : "border-gray-200 enabled:hover:border-gray-300 dark:border-gray-600 dark:enabled:hover:border-gray-500"
      }`}
    >
      <Icon className="mt-0.5 h-5 w-5 shrink-0 text-gray-600 dark:text-gray-300" aria-hidden="true" />
      <span>
        <span className={`block font-medium ${disabled ? "text-gray-600 dark:text-gray-400" : "text-gray-900 dark:text-white"}`}>{title}</span>
        <span className="mt-1 block text-xs text-gray-600 dark:text-gray-400">{hint}</span>
      </span>
    </button>
  );
  const labelClass = "mb-2 block text-sm font-semibold text-gray-900 dark:text-white";
  const fieldClass =
    "w-full rounded-xl border border-gray-300 bg-white py-3 text-gray-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white";
  const endDay = periodEnd ? formatDay(periodEnd, i18n.language) : "";

  return (
    <AnimatePresence>
      {isOpen && (
        <SmartModal
          isOpen={isOpen}
          onClose={handleClose}
          title={t("members.cancelMembership")}
          subtitle={t("members.cancelMembershipSubtitle")}
          size="lg"
          footer={
            <div className="flex w-full flex-wrap items-center justify-end gap-3">
              <SmartButton variant="secondary" onClick={handleClose}>
                {t("members.cancelForm.keep")}
              </SmartButton>
              <SmartButton
                variant="danger"
                icon={<FiUserX className="h-4 w-4" />}
                onClick={() => void submit()}
                loading={working}
                disabled={!confirmed || !reason || working}
              >
                {working ? t("members.cancelling") : t("members.confirmCancellation")}
              </SmartButton>
            </div>
          }
        >
          <div className="space-y-6 text-start" dir={isRTL ? "rtl" : "ltr"}>
            {error && (
              <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300">
                {error}
              </p>
            )}

            <div className="rounded-lg bg-gray-50 p-4 dark:bg-white/[0.04]">
              <h3 className="font-semibold text-gray-900 dark:text-white">{memberName}</h3>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                {[member.email && ltr(member.email), membershipType, expiry ? t("members.cancelForm.expires", { date: formatDay(expiry.slice(0, 10), i18n.language) }) : ""].filter(Boolean).join(" · ")}
              </p>
            </div>

            {member.endsOn && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 p-4 dark:border-gray-600">
                <p className="text-sm font-medium text-gray-900 dark:text-white">{t("members.profileView.ending", { date: formatDay(member.endsOn, i18n.language) })}</p>
                <SmartButton variant="secondary" onClick={() => void stay()} disabled={working}>{t("members.lifecycle.undoCancel")}</SmartButton>
              </div>
            )}
            {request?.note && (
              <blockquote className="whitespace-pre-wrap rounded-lg bg-gray-50 p-4 text-sm text-gray-700 dark:bg-white/[0.04] dark:text-gray-300">{request.note}</blockquote>
            )}

            <fieldset>
              <legend className={labelClass}>{t("members.cancelForm.when")}</legend>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {choice("immediate", FiClock, t("members.immediateCancel"), t("members.immediateCancelDesc"))}
                {choice(
                  "end_of_period", FiCalendar, t("members.endOfPeriodCancel"),
                  periodEnd ? t("members.endOfPeriodCancelDesc", { date: endDay }) : t("members.cancelForm.noPeriod"),
                  !periodEnd,
                )}
              </div>
            </fieldset>

            <div>
              <label htmlFor={`${id}-reason`} className={labelClass}>{t("members.cancellationReason")} *</label>
              <select
                id={`${id}-reason`}
                required
                value={reason}
                onChange={(e) => setReason(CANCELLATION_REASONS.find((r) => r === e.target.value) ?? "")}
                className={`${fieldClass} pe-9 ps-4`}
              >
                <option value="">{t("members.selectReason")}</option>
                {CANCELLATION_REASONS.map((r) => (
                  <option key={r} value={r}>{t(`members.cancelForm.reasons.${r}`)}</option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor={`${id}-notes`} className={labelClass}>{t("members.cancelForm.notes")}</label>
              <textarea
                id={`${id}-notes`}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t("members.additionalNotesPlaceholder")}
                rows={3}
                maxLength={1000}
                className={`${fieldClass} resize-none px-4 placeholder:text-gray-500 dark:placeholder:text-gray-400`}
              />
            </div>

            <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
              <FiAlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div>
                <p className="mb-2 font-medium">{t("members.whatWillHappen")}</p>
                <ul className="list-inside list-disc space-y-1 text-xs">
                  {(type === "immediate" ? ["now1", "now2"] : ["later1", "later2"]).map((line) => (
                    <li key={line}>{t(`members.cancelForm.effects.${line}`, { date: endDay })}</li>
                  ))}
                  <li>{t("members.cancelForm.effects.invoices")}</li>
                </ul>
              </div>
            </div>

            <label className="flex items-start gap-3 text-sm text-gray-700 dark:text-gray-300">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-0.5 h-5 w-5 rounded border-gray-300 text-red-600 focus:ring-red-500"
              />
              <span>{t("members.cancelForm.confirm", { name: memberName })}</span>
            </label>
          </div>
        </SmartModal>
      )}
    </AnimatePresence>
  );
};

export default CancelMembershipModal;
