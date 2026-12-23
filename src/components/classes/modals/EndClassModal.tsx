import { useState } from "react";
import { toast } from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { useSmartClassModal } from "../../../hooks/useSmartClassModal";
import { supabase } from "../../../supabaseClient";
import { CANCEL_REASONS } from "../../../utils/classNotes";
import { SmartButton } from "../../ui/DesignSystem";
import { UnifiedModal } from "../../ui/UnifiedModal";
import ClassSummary from "./ClassSummary";

interface EndClassModalProps {
  mode: "cancel" | "delete";
  isOpen: boolean;
  onClose: () => void;
  classId: string;
  onSuccess: () => void;
}
const FIELD = "w-full rounded-lg border border-gray-300 bg-white py-2 pe-9 ps-3 text-sm text-gray-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100";

/**
 * Cancels a class, or deletes it with everything recorded on it. The database takes the
 * bookings off a cancelled class and shows its members that it was cancelled; nothing here
 * writes to them or pays anybody back, so it says so.
 */
export default function EndClassModal({ mode, isOpen, onClose, classId, onSuccess }: EndClassModalProps) {
  const { t } = useTranslation();
  const { classData, deleteClass } = useSmartClassModal({ classId });
  const [reason, setReason] = useState("");
  const [ownReason, setOwnReason] = useState("");
  const [busy, setBusy] = useState(false);
  const booked = classData?.enrolled_count ?? 0;

  const cancel = async (): Promise<boolean> => {
    const words = (reason === "other" ? ownReason : reason).trim();
    const { error } = await supabase
      .from("classes")
      .update({ status: "cancelled", metadata: { ...classData?.metadata, ...(words ? { cancellation_reason: words } : {}) } })
      .eq("id", classId)
      .select("id")
      .single();
    if (error) {
      console.error("Error cancelling class:", error);
      toast.error(t("toasts.classCancelFailed"));
      return false;
    }
    toast.success(t("toasts.classCancelled"));
    return true;
  };

  const run = async () => {
    setBusy(true);
    const done = await (mode === "cancel" ? cancel() : deleteClass());
    setBusy(false);
    if (done) {
      onSuccess();
      onClose();
    }
  };

  const copyEmails = async () => {
    try {
      const { data, error } = await supabase.from("class_bookings").select("members(email)").eq("class_id", classId).eq("status", "booked");
      if (error) throw error;
      const emails = data.map((b) => b.members?.email).filter(Boolean);
      await navigator.clipboard.writeText(emails.join(", "));
      toast.success(t("toasts.emailsCopied", { count: emails.length }));
    } catch (error) {
      console.error("Error copying emails:", error);
      toast.error(t("toasts.emailsCopyFailed"));
    }
  };

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={() => !busy && onClose()}
      title={t(mode === "cancel" ? "classes.cancelClass" : "classes.deleteClass")}
      maxWidth="lg"
      footer={
        <>
          <SmartButton variant="secondary" onClick={onClose} disabled={busy}>
            {t("classes.end.keep")}
          </SmartButton>
          <SmartButton variant="danger" onClick={() => void run()} loading={busy} disabled={!classData || busy}>
            {t(mode === "cancel" ? "classes.cancelClass" : "classes.deleteClass")}
          </SmartButton>
        </>
      }
    >
      {!classData ? (
        <p role="status" className="py-8 text-center text-sm text-gray-600 dark:text-gray-300">
          {t("classes.settingsForm.loading")}
        </p>
      ) : (
        <div className="space-y-5 text-start text-sm text-gray-700 dark:text-gray-300">
          <ClassSummary classData={classData} />
          <p>{t(mode === "cancel" ? "classes.end.cancelBody" : "classes.end.deleteBody")}</p>
          {booked > 0 && (
            <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-100">
              <p className="font-medium">{t("classes.end.booked", { count: booked })}</p>
              <p>{t(mode === "cancel" ? "classes.end.cancelTold" : "classes.end.deleteTold")}</p>
              <SmartButton variant="secondary" size="sm" onClick={() => void copyEmails()}>
                {t("classes.end.copyEmails")}
              </SmartButton>
            </div>
          )}
          {mode === "cancel" && (
            <div className="space-y-3">
              <label className="block font-medium">
                <span className="mb-1 block">{t("classes.end.reason")}</span>
                <select value={reason} onChange={(e) => setReason(e.target.value)} className={FIELD}>
                  <option value="">{t("classes.end.noReason")}</option>
                  {[...CANCEL_REASONS, "other"].map((id) => (
                    <option key={id} value={id}>
                      {t(`classes.end.reasons.${id}`)}
                    </option>
                  ))}
                </select>
              </label>
              {reason === "other" && (
                <label className="block font-medium">
                  <span className="mb-1 block">{t("classes.end.ownReason")}</span>
                  <input type="text" maxLength={200} value={ownReason} onChange={(e) => setOwnReason(e.target.value)} className={FIELD} />
                </label>
              )}
            </div>
          )}
        </div>
      )}
    </UnifiedModal>
  );
}
