import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { TableMember } from "../../../utils/memberTableRow";
import { SmartButton } from "../../ui/DesignSystem";
import { UnifiedModal } from "../../ui/UnifiedModal";

interface DeleteMemberModalProps {
  member: TableMember;
  onClose: () => void;
  onConfirm: (member: TableMember) => Promise<void>;
}

/** Deletes a member and everything kept about them, invoices included. */
export default function DeleteMemberModal({ member, onClose, onConfirm }: DeleteMemberModalProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    await onConfirm(member);
    setBusy(false);
  };
  return (
    <UnifiedModal
      isOpen
      onClose={() => !busy && onClose()}
      title={t("members.deleteMemberTitle")}
      subtitle={member.name}
      maxWidth="lg"
      footer={
        <>
          <SmartButton variant="secondary" onClick={onClose} disabled={busy}>
            {t("members.cancel")}
          </SmartButton>
          <SmartButton variant="danger" onClick={() => void run()} loading={busy}>
            {t("members.deleteMember")}
          </SmartButton>
        </>
      }
    >
      <div className="space-y-4 text-start text-sm text-gray-700 dark:text-gray-300">
        <p className="font-medium text-gray-900 dark:text-white">{t("members.permanentDeleteWarning")}</p>
        <ul className="list-inside list-disc space-y-1">
          {[1, 2, 3, 4].map((n) => (
            <li key={n}>{t(`members.deleteItem${n}`)}</li>
          ))}
        </ul>
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-100">{t("members.deleteInstead")}</p>
      </div>
    </UnifiedModal>
  );
}
