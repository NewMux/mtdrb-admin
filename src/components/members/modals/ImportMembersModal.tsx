import * as React from "react";
import { AnimatePresence } from "framer-motion";
import {
  FiUpload,
  FiCheck,
  FiAlertCircle,
  FiDownload,
} from "react-icons/fi";
import { supabase } from "../../../supabaseClient";
import ColorfulModalUI from "../../ui/ColorfulModalUI";
import { SmartButton } from "../../ui/DesignSystem";
import { useTranslation } from "react-i18next";
import { useRTL } from "../../../hooks/useRTL";
import { useBusinessKind } from "../../../hooks/useBusinessKind";
import { ownerTrainerId } from "../../../api/trainerBusiness";
import { importMemberGoals } from "../../../api/memberGoals";
import { describeError } from "../goalFormat";
import { importedMemberRow, readMembersFile, type ImportedMember } from "../../../utils/importedMember";
import { toLocalDateString } from "../../../utils/analyticsRange";
import toast from "react-hot-toast";

interface ImportMembersModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (fileData: ImportedMember[]) => Promise<void>;
  loading?: boolean;
  modalRef?: React.RefObject<HTMLDivElement>;
}

const ImportMembersModal: React.FC<ImportMembersModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  modalRef,
}) => {
  const { t } = useTranslation();
  const { isRTL } = useRTL();
  const { isTrainer } = useBusinessKind();
  const [file, setFile] = React.useState<File | null>(null);
  const [importedData, setImportedData] = React.useState<ImportedMember[]>([]);
  const [isUploading, setIsUploading] = React.useState(false);
  const [errors, setErrors] = React.useState<string[]>([]);
  // Lines of the file that can't be imported; the others still can.
  const [skipped, setSkipped] = React.useState<string[]>([]);
  const [emptyFile, setEmptyFile] = React.useState(false);
  const [previewMode, setPreviewMode] = React.useState(false);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = event.target.files?.[0];
    if (selectedFile) {
      setFile(selectedFile);
      void readFile(selectedFile);
    }
    // So choosing the same file again, once it is corrected, is read again.
    event.target.value = "";
  };

  const readFile = async (chosen: File) => {
    const { members, problems } = readMembersFile(await chosen.text());
    setImportedData(members);
    setErrors([]);
    setSkipped(
      problems.map((p) => t(p.reason === "missing" ? "members.importForm.rowMissing" : "members.importForm.rowEmail", { line: p.line })),
    );
    setEmptyFile(members.length === 0 && problems.length === 0);
  };

  const handleImport = async () => {
    if (importedData.length === 0) return;

    setIsUploading(true);

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        throw new Error(t("toasts.noTenantSignIn"));
      }

      // Get tenant_id from memberships table
      const { data: membershipData, error: membershipError } = await supabase
        .from("memberships")
        .select("tenant_id")
        .eq("user_id", user.id)
        .single();

      if (membershipError || !membershipData?.tenant_id) {
        throw new Error(t("toasts.noTenantSignIn"));
      }

      const tenantId = membershipData.tenant_id;
      // A trainer's clients are coached by the trainer, as in MTDRB Go.
      const coachId = isTrainer ? await ownerTrainerId(tenantId) : null;

      // Prepare members for insertion
      const today = toLocalDateString(new Date());
      const membersToInsert = importedData.map((member) => importedMemberRow(member, { tenantId, coachId, today }));

      // Insert members in batches to avoid overwhelming the database
      const batchSize = 50;
      const batches = [];
      for (let i = 0; i < membersToInsert.length; i += batchSize) {
        batches.push(membersToInsert.slice(i, i + batchSize));
      }

      let successCount = 0;
      const importErrors: string[] = [];
      const notAdded: ImportedMember[] = [];
      let goalsFailed: unknown = null;

      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        const { data: added, error: insertError } = await supabase
          .from("members")
          .insert(batch)
          .select("id");

        if (insertError) {
          importErrors.push(insertError.message);
          notAdded.push(...importedData.slice(i * batchSize, i * batchSize + batch.length));
        } else {
          successCount += batch.length;
          // The file's goals become each member's first goal (member_main_goal_import).
          if (batch.some((_, j) => (importedData[i * batchSize + j]?.goals ?? []).length > 0)) {
            try {
              await importMemberGoals((added ?? []).map((m) => m.id));
            } catch (goalError) {
              goalsFailed = goalError;
            }
          }
        }
      }

      if (importErrors.length > 0 && successCount === 0) throw new Error([...new Set(importErrors)].join("; "));

      if (goalsFailed) toast.error(t("toasts.goalNotSaved", { message: describeError(goalsFailed, t) }));

      if (importErrors.length > 0) {
        // Stay open with the ones that are left, so trying again doesn't add the rest twice.
        setImportedData(notAdded);
        setErrors([t("members.importForm.partly", { added: successCount, left: notAdded.length, reason: [...new Set(importErrors)].join("; ") })]);
        return;
      }
      await onSuccess(importedData);
    } catch (error) {
      console.error("Import failed:", error);
      setErrors([
        t("members.importForm.failed", { reason: error instanceof Error ? error.message : "" }),
      ]);
    } finally {
      setIsUploading(false);
    }
  };

  const handleClose = () => {
    setFile(null);
    setImportedData([]);
    setErrors([]);
    setSkipped([]);
    setEmptyFile(false);
    setPreviewMode(false);
    onClose();
  };

  const downloadTemplate = () => {
    const csvContent =
      "data:text/csv;charset=utf-8," +
      "Name,Email,Phone,Status,Membership Type,Gender,Address,Emergency Contact,Fitness Level,Goals,Health Conditions,Notes\n" +
      "John Doe,john.doe@email.com,+1 (555) 123-4567,active,Standard,male,\"123 Main St, Floor 2\",+1 (555) 987-6543,beginner,weight_loss;strength,,Very motivated member\n" +
      "Jane Smith,jane.smith@email.com,+1 (555) 234-5678,active,Premium,female,456 Oak Ave,+1 (555) 876-5432,intermediate,muscle_gain,asthma,Prefers morning sessions";

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", "members_import_template.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <ColorfulModalUI
          open={isOpen}
          onClose={handleClose}
          title={t("members.importMembers")}
          subtitle={t("members.uploadCsvFile")}
          modalRef={modalRef}
        >
          <div className="space-y-6 text-start" dir={isRTL ? "rtl" : "ltr"}>
            {/* File Upload */}
            <div className="space-y-4">
              <div className="relative border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg p-6 text-center">
                <FiUpload className="w-12 h-12 text-gray-500 dark:text-gray-400 mx-auto mb-4" />
                <div className="space-y-2">
                  <p className="text-lg font-medium text-gray-900 dark:text-white">
                    {file ? file.name : t("members.dropCsvHere")}
                  </p>
                  <p className="text-sm text-gray-500 dark:text-gray-400">
                    {t("members.orClickToBrowse")}
                  </p>
                  <input
                    type="file"
                    accept=".csv"
                    onChange={handleFileChange}
                    className="peer sr-only"
                    id="file-upload"
                  />
                  <label
                    htmlFor="file-upload"
                    className="inline-flex items-center px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md shadow-sm text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 cursor-pointer peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500"
                  >
                    {t("common.chooseFile")}
                  </label>
                </div>
              </div>

              {/* Template Download */}
              <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="text-start">
                    <h4 className="text-sm font-medium text-blue-800 dark:text-blue-200">
                      {t("members.needTemplate")}
                    </h4>
                    <p className="text-xs text-blue-600 dark:text-blue-300 mt-1">
                      {t("members.downloadTemplateDesc")}
                    </p>
                  </div>
                  <SmartButton
                    variant="secondary"
                    size="sm"
                    icon={<FiDownload className="w-4 h-4" />}
                    onClick={downloadTemplate}
                  >
                    {t("members.downloadTemplate")}
                  </SmartButton>
                </div>
              </div>
            </div>

            {/* Errors */}
            {errors.length > 0 && (
              <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-4">
                <div className="flex items-start gap-3">
                  <FiAlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 mt-0.5 flex-shrink-0" />
                  <div className="text-start">
                    <h4 className="text-sm font-medium text-red-800 dark:text-red-200 mb-2">
                      {t("members.importErrors", { count: errors.length })}
                    </h4>
                    <ul className="space-y-1 text-xs text-red-700 dark:text-red-300">
                      {errors.map((error, index) => (
                        <li key={index} className="flex items-start gap-2">
                          <span className="w-1.5 h-1.5 bg-red-500 rounded-full mt-1.5 flex-shrink-0"></span>
                          <span>{error}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}

            {emptyFile && (
              <p role="alert" className="text-sm text-red-700 dark:text-red-300">{t("members.importForm.empty")}</p>
            )}
            {skipped.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-start text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
                <h4 className="font-medium">{t("members.importForm.skipped", { count: skipped.length })}</h4>
                <ul className="mt-1 max-h-32 list-inside list-disc overflow-y-auto text-xs">
                  {skipped.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Preview */}
            {importedData.length > 0 && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                    {t("members.previewMembers", { count: importedData.length })}
                  </h3>
                  <SmartButton
                    variant="ghost"
                    size="sm"
                    onClick={() => setPreviewMode(!previewMode)}
                  >
                    {previewMode ? t("members.hideDetails") : t("members.showDetails")}
                  </SmartButton>
                </div>

                {previewMode && (
                  <div className="max-h-64 overflow-auto border border-gray-200 dark:border-gray-700 rounded-lg">
                    <table className="w-full text-sm">
                      <thead className="bg-gray-50 dark:bg-gray-800">
                        <tr>
                          <th className="px-4 py-2 text-start text-xs font-medium text-gray-500 dark:text-gray-400">
                            {t("members.importForm.name")}
                          </th>
                          <th className="px-4 py-2 text-start text-xs font-medium text-gray-500 dark:text-gray-400">
                            {t("common.email")}
                          </th>
                          <th className="px-4 py-2 text-start text-xs font-medium text-gray-500 dark:text-gray-400">
                            {t("common.status")}
                          </th>
                          <th className="px-4 py-2 text-start text-xs font-medium text-gray-500 dark:text-gray-400">
                            {t("members.importForm.type")}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                        {importedData.slice(0, 10).map((member, index) => (
                          <tr key={index} className="bg-white dark:bg-gray-900">
                            <td className="px-4 py-2 text-gray-900 dark:text-white">
                              {member.name}
                            </td>
                            <td className="px-4 py-2 text-gray-600 dark:text-gray-400">
                              {member.email}
                            </td>
                            <td className="px-4 py-2">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                                  member.status === "active"
                                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-200"
                                    : "bg-gray-100 text-gray-800 dark:bg-gray-900 dark:text-gray-200"
                                }`}
                              >
                                {member.status}
                              </span>
                            </td>
                            <td className="px-4 py-2 text-gray-600 dark:text-gray-400">
                              {member.membershipType}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {importedData.length > 10 && (
                      <div className="px-4 py-2 text-xs text-gray-500 dark:text-gray-400 text-center">
                        {t("members.importForm.firstTen", { count: importedData.length })}
                      </div>
                    )}
                  </div>
                )}

                <div className="bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-lg p-4">
                  <div className="flex items-center gap-2">
                    <FiCheck className="w-5 h-5 text-green-600 dark:text-green-400" />
                    <span className="text-sm font-medium text-green-800 dark:text-green-200">
                      {t("members.importForm.ready", { count: importedData.length })}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center justify-end gap-3 pt-6 border-t border-gray-200 dark:border-gray-700">
              <SmartButton
                variant="secondary"
                onClick={handleClose}
                disabled={isUploading}
              >
                {t("common.cancel")}
              </SmartButton>

              <SmartButton
                onClick={handleImport}
                loading={isUploading}
                disabled={
                  importedData.length === 0 || isUploading
                }
                icon={<FiUpload className="w-4 h-4" />}
              >
                {isUploading
                  ? t("members.importForm.importing")
                  : t("members.importForm.import", { count: importedData.length })}
              </SmartButton>
            </div>
          </div>
        </ColorfulModalUI>
      )}
    </AnimatePresence>
  );
};

export default ImportMembersModal;
