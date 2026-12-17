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

interface ImportMembersModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (fileData: ImportedMember[]) => Promise<void>;
  loading?: boolean;
  modalRef?: React.RefObject<HTMLDivElement>;
}

interface ImportedMember {
  name: string;
  email: string;
  phone: string;
  status: string;
  membershipType: string;
  gender?: string;
  address?: string;
  emergency_contact?: string;
  fitness_level?: string;
  goals?: string[];
  health_conditions?: string[];
  notes?: string;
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
  const [previewMode, setPreviewMode] = React.useState(false);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = event.target.files?.[0];
    if (selectedFile) {
      setFile(selectedFile);
      parseCSV(selectedFile);
    }
  };

  const parseCSV = (file: File) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target?.result as string;
      const lines = text.split("\n");
      const headers = lines[0].split(",").map((h) => h.trim().toLowerCase());

      const data: ImportedMember[] = [];
      const newErrors: string[] = [];

      for (let i = 1; i < lines.length; i++) {
        if (lines[i].trim()) {
          const values = lines[i].split(",").map((v) => v.trim());
          const row: Record<string, string> = {};

          headers.forEach((header, index) => {
            row[header] = values[index] || "";
          });

          // Validate required fields
          if (!row.name || !row.email) {
            newErrors.push(
              `Row ${i + 1}: Missing required fields (name or email)`,
            );
            continue;
          }

          // Validate email format
          if (!/\S+@\S+\.\S+/.test(row.email)) {
            newErrors.push(`Row ${i + 1}: Invalid email format`);
            continue;
          }

          data.push({
            name: row.name,
            email: row.email,
            phone: row.phone || "",
            status: row.status || "active",
            membershipType:
              row.membershiptype || row.membership_type || "Standard",
            gender: row.gender || "other",
            address: row.address || "",
            emergency_contact: row.emergency_contact || "",
            fitness_level: row.fitness_level || "beginner",
            goals: row.goals
              ? row.goals.split(";").map((g: string) => g.trim())
              : [],
            health_conditions: row.health_conditions
              ? row.health_conditions.split(";").map((h: string) => h.trim())
              : [],
            notes: row.notes || "",
          });
        }
      }

      setImportedData(data);
      setErrors(newErrors);
    };
    reader.readAsText(file);
  };

  const handleImport = async () => {
    if (importedData.length === 0) return;

    setIsUploading(true);

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        throw new Error("No user found");
      }

      // Get tenant_id from memberships table
      const { data: membershipData, error: membershipError } = await supabase
        .from("memberships")
        .select("tenant_id")
        .eq("user_id", user.id)
        .single();

      if (membershipError || !membershipData?.tenant_id) {
        throw new Error("Failed to get organization details");
      }

      const tenantId = membershipData.tenant_id;
      // A trainer's clients are coached by the trainer, as in MTDRB Go.
      const coachId = isTrainer ? await ownerTrainerId(tenantId) : null;

      // Prepare members for insertion
      const membersToInsert = importedData.map((member) => {
        // Split name into first_name and last_name
        const nameParts = (member.name || "").trim().split(" ");
        const firstName = nameParts[0] || "";
        const lastName = nameParts.slice(1).join(" ") || "";

        return {
          tenant_id: tenantId,
          first_name: firstName,
          last_name: lastName,
          name: member.name,
          email: member.email,
          phone: member.phone || null,
          status: member.status || "active",
          membership_type: member.membershipType || "Standard",
          membership_status: member.status === "active" ? "active" : "inactive",
          ...(coachId ? { trainer_id: coachId } : {}),
          metadata: {
            gender: member.gender || "other",
            address: member.address || "",
            emergency_contact: member.emergency_contact || "",
            fitness_level: member.fitness_level || "beginner",
            goals: member.goals || [],
            health_conditions: member.health_conditions || [],
            notes: member.notes || "",
          },
        };
      });

      // Insert members in batches to avoid overwhelming the database
      const batchSize = 50;
      const batches = [];
      for (let i = 0; i < membersToInsert.length; i += batchSize) {
        batches.push(membersToInsert.slice(i, i + batchSize));
      }

      let successCount = 0;
      const importErrors: string[] = [];

      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        const { error: insertError } = await supabase
          .from("members")
          .insert(batch);

        if (insertError) {
          importErrors.push(
            `Batch ${i + 1}: ${insertError.message}`,
          );
        } else {
          successCount += batch.length;
        }
      }

      if (importErrors.length > 0 && successCount === 0) {
        throw new Error(
          `Import failed: ${importErrors.join("; ")}`,
        );
      }

      if (importErrors.length > 0) {
        setErrors([
          `Imported ${successCount} members. Some errors occurred: ${importErrors.join("; ")}`,
        ]);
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
    setPreviewMode(false);
    onClose();
  };

  const downloadTemplate = () => {
    const csvContent =
      "data:text/csv;charset=utf-8," +
      "Name,Email,Phone,Status,Membership Type,Gender,Address,Emergency Contact,Fitness Level,Goals,Health Conditions,Notes\n" +
      "John Doe,john.doe@email.com,+1 (555) 123-4567,active,Standard,male,123 Main St,City,State,+1 (555) 987-6543,beginner,weight_loss;strength,,Very motivated member\n" +
      "Jane Smith,jane.smith@email.com,+1 (555) 234-5678,active,Premium,female,456 Oak Ave,City,State,+1 (555) 876-5432,intermediate,muscle_gain,asthma,Prefers morning sessions";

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
          title={t("members.importMembers", "استيراد الأعضاء")}
          subtitle={t("members.uploadCsvFile", "تحميل ملف CSV للاستيراد")}
          modalRef={modalRef}
        >
          <div className="space-y-6 text-start" dir={isRTL ? "rtl" : "ltr"}>
            {/* File Upload */}
            <div className="space-y-4">
              <div className="border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg p-6 text-center">
                <FiUpload className="w-12 h-12 text-gray-500 dark:text-gray-400 mx-auto mb-4" />
                <div className="space-y-2">
                  <p className="text-lg font-medium text-gray-900 dark:text-white">
                    {file ? file.name : t("members.dropCsvHere", "اسحب ملف CSV هنا")}
                  </p>
                  <p className="text-sm text-gray-500 dark:text-gray-400">
                    {t("members.orClickToBrowse", "أو انقر للتصفح")}
                  </p>
                  <input
                    type="file"
                    accept=".csv"
                    onChange={handleFileChange}
                    className="hidden"
                    id="file-upload"
                  />
                  <label
                    htmlFor="file-upload"
                    className="inline-flex items-center px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-md shadow-sm text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 cursor-pointer"
                  >
                    {t("common.chooseFile", "اختر الملف")}
                  </label>
                </div>
              </div>

              {/* Template Download */}
              <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg p-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="text-start">
                    <h4 className="text-sm font-medium text-blue-800 dark:text-blue-200">
                      {t("members.needTemplate", "هل تحتاج إلى نموذج؟")}
                    </h4>
                    <p className="text-xs text-blue-600 dark:text-blue-300 mt-1">
                      {t("members.downloadTemplateDesc", "قم بتنزيل نموذج CSV التجريبي لترتيب البيانات")}
                    </p>
                  </div>
                  <SmartButton
                    variant="secondary"
                    size="sm"
                    icon={<FiDownload className="w-4 h-4" />}
                    onClick={downloadTemplate}
                  >
                    {t("members.downloadTemplate", "تحميل النموذج")}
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
                      {t("members.importErrors", "أخطاء الاستيراد ({{count}})", { count: errors.length })}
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

            {/* Preview */}
            {importedData.length > 0 && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                    {t("members.previewMembers", "معاينة ({{count}} عضو)", { count: importedData.length })}
                  </h3>
                  <SmartButton
                    variant="ghost"
                    size="sm"
                    onClick={() => setPreviewMode(!previewMode)}
                  >
                    {previewMode ? t("members.hideDetails", "إخفاء التفاصيل") : t("members.showDetails", "عرض التفاصيل")}
                  </SmartButton>
                </div>

                {previewMode && (
                  <div className="max-h-64 overflow-y-auto border border-gray-200 dark:border-gray-700 rounded-lg">
                    <table className="w-full text-sm">
                      <thead className="bg-gray-50 dark:bg-gray-800">
                        <tr>
                          <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                            {t("members.importForm.name")}
                          </th>
                          <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                            {t("common.email")}
                          </th>
                          <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                            {t("common.status")}
                          </th>
                          <th className="px-4 py-2 text-left text-xs font-medium text-gray-500 dark:text-gray-400">
                            {t("members.importForm.type")}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                        {importedData.slice(0, 10).map((member, index) => (
                          <tr key={index} className="bg-whitebg-gray-900">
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
                        Showing first 10 of {importedData.length} members
                      </div>
                    )}
                  </div>
                )}

                <div className="bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-lg p-4">
                  <div className="flex items-center space-x-2">
                    <FiCheck className="w-5 h-5 text-green-600 dark:text-green-400" />
                    <span className="text-sm font-medium text-green-800 dark:text-green-200">
                      {importedData.length} members ready to import
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex items-center justify-end space-x-3 pt-6 border-t border-gray-200 dark:border-gray-700">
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
                  importedData.length === 0 || errors.length > 0 || isUploading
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
