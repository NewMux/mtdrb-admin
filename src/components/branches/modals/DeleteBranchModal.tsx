import * as React from "react";
import { toast } from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { UnifiedModal } from "../../ui/UnifiedModal";
import { SmartButton } from "../../ui/DesignSystem";
import { api } from "../../../api/client";
import type { Branch } from "../../../types";

interface DeleteBranchModalProps {
  isOpen: boolean;
  onClose: () => void;
  branch: Branch;
  onSuccess?: () => void;
}

/** Says what stays when a branch goes: nothing else is deleted with it (the database unlinks it). */
export default function DeleteBranchModal({ isOpen, onClose, branch, onSuccess }: DeleteBranchModalProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = React.useState(false);

  const handleDelete = async () => {
    setLoading(true);
    try {
      const { error } = await api.branches.delete(branch.id);
      if (error) throw error;
      toast.success(t("branches.branchDeletedSuccessfully"));
      onSuccess?.();
      onClose();
    } catch (error) {
      console.error("Error deleting branch:", error);
      toast.error(t("branches.errors.failedToDeleteBranch"));
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    if (!loading) onClose();
  };

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={handleClose}
      title={t("branches.deleteBranch")}
      subtitle={branch.name}
      maxWidth="lg"
      footer={
        <>
          <SmartButton variant="secondary" onClick={handleClose} disabled={loading}>{t("common.cancel")}</SmartButton>
          <SmartButton variant="danger" onClick={() => void handleDelete()} loading={loading}>
            {loading ? t("branches.deleting") : t("branches.deleteBranch")}
          </SmartButton>
        </>
      }
    >
      <div className="space-y-3 text-start text-sm text-gray-700 dark:text-gray-300">
        <p>{t("branches.deleteWarning", { name: branch.name })}</p>
        <p>{t("branches.deleteStays")}</p>
        {branch.is_active && <p>{t("branches.deleteOrPause")}</p>}
      </div>
    </UnifiedModal>
  );
}
