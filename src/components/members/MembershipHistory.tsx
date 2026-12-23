import { useTranslation } from "react-i18next";
import { useState } from "react";
import toast from "react-hot-toast";
import { FiClock } from "react-icons/fi";
import { fetchMemberHistory, LifecycleError, undoCancellation, unfreezeMember, type MemberEvent } from "../../api/memberLifecycle";
import { usePermissions } from "../../hooks/usePermissions";
import { useRemoteData } from "../../hooks/useRemoteData";
import { formatDay, secondaryButton } from "./goalFormat";

// What happened to a membership: freezes and cancellations, with who asked for what and
// why. A freeze or a cancellation that is still ahead can be taken back from here.

interface Props {
  memberId: string;
  memberName: string;
  /** After something was taken back, so the list behind can catch up. */
  onChanged?: () => void;
}

export default function MembershipHistory({ memberId, memberName, onChanged }: Props) {
  const { t, i18n } = useTranslation();
  const { canManageMembers: canEdit } = usePermissions();
  const { data, error, refresh } = useRemoteData(() => fetchMemberHistory(memberId), [memberId]);
  const [busy, setBusy] = useState(false);
  const show = (day: string) => formatDay(day, i18n.language);

  const undo = async (change: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await change();
      toast.success(t(done, { name: memberName }));
      onChanged?.();
    } catch (e) {
      toast.error(t(`members.lifecycle.errors.${e instanceof LifecycleError ? e.key : "failed"}`));
    } finally {
      setBusy(false);
      refresh();
    }
  };

  const reason = (e: MemberEvent): string | null => {
    if (!e.reason) return null;
    const list = e.event === "frozen" || e.event === "freeze_scheduled" ? "members.lifecycle.reasons" : "members.cancelForm.reasons";
    return t(`${list}.${e.reason}`);
  };

  return (
    <section className="space-y-3" aria-labelledby={`history-${memberId}`} data-testid="membership-history">
      <h3 id={`history-${memberId}`} className="flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-white">
        <FiClock className="h-5 w-5" aria-hidden="true" />
        {t("members.lifecycle.history")}
      </h3>
      <div className="space-y-4 rounded-lg bg-gray-50 p-4 dark:bg-white/[0.04]">
        {!data ? (
          error ? (
            <div role="alert">
              <p className="text-sm text-red-700 dark:text-red-300">{t("members.lifecycle.historyFailed")}</p>
              <button type="button" className={`${secondaryButton} mt-2`} onClick={refresh}>{t("common.retry")}</button>
            </div>
          ) : (
            <p className="text-sm text-gray-600 dark:text-gray-400" role="status">{t("common.loading")}</p>
          )
        ) : (
          <>
            {data.freeze && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-medium text-gray-900 dark:text-white">
                  {t(data.freeze.active ? "members.lifecycle.frozenUntil" : "members.lifecycle.freezePlanned", { from: show(data.freeze.from), until: show(data.freeze.until) })}
                </p>
                {canEdit && (
                  <button type="button" className={secondaryButton} disabled={busy}
                    onClick={() => void undo(() => unfreezeMember(memberId), data.freeze?.active ? "toasts.memberUnfrozen" : "toasts.memberFreezeCalledOff")}>
                    {t(data.freeze.active ? "members.lifecycle.freeze.endNow" : "members.lifecycle.freeze.callOff")}
                  </button>
                )}
              </div>
            )}
            {data.cancelAt && (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-medium text-gray-900 dark:text-white">{t("members.profileView.ending", { date: show(data.cancelAt) })}</p>
                {canEdit && (
                  <button type="button" className={secondaryButton} disabled={busy} onClick={() => void undo(() => undoCancellation(memberId), "toasts.cancellationUndone")}>
                    {t("members.lifecycle.undoCancel")}
                  </button>
                )}
              </div>
            )}
            {data.events.length === 0 ? (
              <p className="text-sm text-gray-600 dark:text-gray-400">{t("members.lifecycle.noHistory")}</p>
            ) : (
              <ol className="space-y-3">
                {data.events.map((e) => (
                  <li key={e.id} className="text-sm">
                    <p className="font-medium text-gray-900 dark:text-white">
                      {t(`members.lifecycle.events.${e.event}`)}
                      <span className="font-normal text-gray-600 dark:text-gray-400">
                        {" · "}
                        {e.until && e.event !== "cancel_called_off" ? t("members.lifecycle.fromTo", { from: show(e.on), until: show(e.until) }) : show(e.on)}
                        {e.days !== null && ` · ${t("members.lifecycle.days", { count: e.days })}`}
                      </span>
                    </p>
                    {(e.reason || e.note) && (
                      <p className="whitespace-pre-wrap text-xs text-gray-600 dark:text-gray-400">{[reason(e), e.note].filter(Boolean).join(" · ")}</p>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </div>
    </section>
  );
}
