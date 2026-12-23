import * as React from "react";
import {
  FiUser,
  FiUsers,
  FiMail,
  FiPhone,
  FiTarget,
  FiClock,
  FiX,
  FiEdit,
} from "react-icons/fi";
import ColorfulModalUI from "../../ui/ColorfulModalUI";
import { SmartButton } from "../../ui/DesignSystem";
import { useTranslation } from "react-i18next";
import { useRTL } from "../../../hooks/useRTL";
import { supabase } from "../../../supabaseClient";
import { createPrivateStorageUrl } from "../../../utils/storage";
import { TRAINER_DOCUMENTS_BUCKET, trainerFiles } from "../../../utils/trainerFiles";
import { StoredFileLinks } from "../../ui/StoredFileLinks";
import { usePermissions } from "../../../hooks/usePermissions";
import { TRAINER_STATUS_COLORS, TRAINER_STATUS_KEYS, isExperienceLevel, type TrainerUI } from "../../../utils/trainerRow";
import { TrainerRating } from "../TrainerRating";


interface ViewTrainerProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  trainer: TrainerUI;
  onEdit?: () => void;
}

export default function ViewTrainerProfileModal({
  isOpen,
  onClose,
  trainer,
  onEdit,
}: ViewTrainerProfileModalProps) {
  const { t } = useTranslation();
  const { isRTL } = useRTL();
  // Their ID and certificates open only for whoever manages trainers (the storage policy).
  const { isEmployee, can } = usePermissions();
  const canManage = isEmployee && can("trainers.manage");
  const [details, setDetails] = React.useState<Record<string, unknown>>({});
  const [photoUrl, setPhotoUrl] = React.useState<string | null>(null);

  // What was filled in when they were added and the list does not carry.
  React.useEffect(() => {
    if (!isOpen) return;
    let current = true;
    const load = async () => {
      const { data } = await supabase.from("trainers").select("metadata").eq("id", trainer.id).maybeSingle();
      if (!current || !data) return;
      setDetails(data.metadata ?? {});
      const photo = await createPrivateStorageUrl(TRAINER_DOCUMENTS_BUCKET, canManage ? trainerFiles(data.metadata).photo : null);
      if (current) setPhotoUrl(photo);
    };
    void load();
    return () => {
      current = false;
    };
  }, [isOpen, trainer.id, canManage]);

  const text = (key: string) => (typeof details[key] === "string" ? (details[key] as string).trim() : "");
  const about: [string, string][] = [
    [t("trainers.addForm.bio"), text("bio")],
    [t("trainers.addForm.education"), text("education")],
    [t("trainers.addForm.certifications"), text("certificates")],
    [t("common.notes"), text("notes")],
  ].filter((row): row is [string, string] => row[1] !== "");
  const files = trainerFiles(details);
  const documents = !canManage ? [] : [
    ...files.certifications.map((path) => ({ path, label: t("trainers.addForm.certifications") })),
    ...(files.nationalId ? [{ path: files.nationalId, label: t("members.nationalId") }] : []),
  ];

  const handleEdit = () => {
    onClose();
    if (onEdit) {
      onEdit();
    }
  };

  if (!isOpen) return null;

  return (
    <ColorfulModalUI
      open={isOpen}
      onClose={onClose}
      title={t("trainers.viewProfileTitle", "الملف الشخصي للمدرب")}
      subtitle={t("trainers.viewProfileSubtitle")}
    >
      <div className="space-y-8 text-start" dir={isRTL ? "rtl" : "ltr"}>
        {/* Header with Avatar and Basic Info */}
        <div className="flex items-start gap-5 pb-6 border-b border-gray-100 dark:border-gray-700">
          <div className="w-20 h-20 rounded-2xl bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-200 flex items-center justify-center shadow-lg ring-4 ring-sky-100 flex-shrink-0">
            {photoUrl ? (
              <img src={photoUrl} alt="" className="h-full w-full rounded-2xl object-cover" />
            ) : (
              <span className="font-semibold text-xl">{trainer.avatar}</span>
            )}
          </div>
          <div className="flex-1 text-start">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">{trainer.name}</h2>
            <p className="text-gray-600 dark:text-gray-400 font-medium mb-3">{trainer.specialty}</p>
            <div className="flex items-center gap-3">
              <span
                className={`inline-flex items-center px-3 py-1 rounded-xl text-xs font-semibold ${TRAINER_STATUS_COLORS[trainer.status]}`}
              >
                {t(TRAINER_STATUS_KEYS[trainer.status])}
              </span>
              <TrainerRating rating={trainer.rating} />
            </div>
          </div>
        </div>

        {/* Contact Information */}
        <div>
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
            <FiUser className="w-5 h-5 text-blue-500 flex-shrink-0" />
            <span>{t("trainers.contactInfo", "معلومات الاتصال")}</span>
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="flex items-center gap-3 p-4 bg-white dark:bg-white/[0.04] rounded-xl">
              <div className="flex-shrink-0 [&_svg]:w-4 [&_svg]:h-4">
                <FiMail className="w-4 h-4 text-gray-500 dark:text-gray-400" />
              </div>
              <div className="text-start">
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-0.5">{t("trainers.email", "البريد الإلكتروني")}</p>
                <p className="text-sm font-medium text-gray-900 dark:text-white">{trainer.email}</p>
              </div>
            </div>
            <div className="flex items-center gap-3 p-4 bg-white dark:bg-white/[0.04] rounded-xl">
              <div className="flex-shrink-0 [&_svg]:w-4 [&_svg]:h-4">
                <FiPhone className="w-4 h-4 text-gray-500 dark:text-gray-400" />
              </div>
              <div className="text-start">
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-0.5">{t("trainers.phone", "رقم الهاتف")}</p>
                <p className="text-sm font-medium text-gray-900 dark:text-white">{trainer.phone || t("trainers.notSet")}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Professional Information */}
        <div>
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
            <FiTarget className="w-5 h-5 text-green-500 flex-shrink-0" />
            <span>{t("trainers.professionalInfo", "البيانات المهنية")}</span>
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="flex items-center gap-3 p-4 bg-white dark:bg-white/[0.04] rounded-xl">
              <div className="flex-shrink-0 [&_svg]:w-4 [&_svg]:h-4">
                <FiTarget className="w-4 h-4 text-gray-500 dark:text-gray-400" />
              </div>
              <div className="text-start">
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-0.5">{t("trainers.specialty", "التخصص")}</p>
                <p className="text-sm font-medium text-gray-900 dark:text-white">{trainer.specialty || t("trainers.notSet")}</p>
              </div>
            </div>
            <div className="flex items-center gap-3 p-4 bg-white dark:bg-white/[0.04] rounded-xl">
              <div className="flex-shrink-0 [&_svg]:w-4 [&_svg]:h-4">
                <FiClock className="w-4 h-4 text-gray-500 dark:text-gray-400" />
              </div>
              <div className="text-start">
                <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-0.5">{t("trainers.experienceLevel")}</p>
                <p className="text-sm font-medium text-gray-900 dark:text-white">{!trainer.experience ? t("trainers.notSet") : isExperienceLevel(trainer.experience) ? t(`trainers.addForm.experience.${trainer.experience}`) : trainer.experience}</p>
              </div>
            </div>
          </div>
        </div>

        {(about.length > 0 || documents.length > 0) && (
          <div>
            <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4">{t("trainers.addForm.additional")}</h3>
            <dl className="space-y-3">
              {about.map(([label, value]) => (
                <div key={label} className="p-4 bg-white dark:bg-white/[0.04] rounded-xl">
                  <dt className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-0.5">{label}</dt>
                  <dd className="whitespace-pre-line text-sm text-gray-900 dark:text-white">{value}</dd>
                </div>
              ))}
            </dl>
            <StoredFileLinks bucket={TRAINER_DOCUMENTS_BUCKET} files={documents} className={about.length > 0 ? "mt-3" : ""} />
          </div>
        )}

        {/* Classes Assigned */}
        <div>
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
            <FiUsers className="w-5 h-5 text-purple-500 flex-shrink-0" />
            <span>{t("trainers.classesAssignedTitle", "الحصص والأنشطة المسندة")}</span>
          </h3>
          <div className="p-4 bg-purple-50 dark:bg-purple-900/20 rounded-xl border border-purple-100 dark:border-purple-800">
            <div className="flex items-center justify-between">
              <div className="text-start">
                <p className="text-2xl font-bold text-purple-900 dark:text-purple-100">{trainer.classes}</p>
                <p className="text-sm text-purple-700 dark:text-purple-300">{t("trainers.classesAssignedDesc", "إجمالي الحصص الرياضية المسندة لجدول هذا المدرب")}</p>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-3 mt-8 pt-6 border-t border-gray-200 dark:border-gray-700">
          <SmartButton
            variant="secondary"
            size="sm"
            onClick={onClose}
          >
            <FiX className="h-4 w-4" />
            <span>{t("common.close", "إغلاق")}</span>
          </SmartButton>

          {onEdit && canManage && (
            <SmartButton
              variant="primary"
              size="sm"
              onClick={handleEdit}
            >
              <FiEdit className="h-4 w-4" />
              <span>{t("trainers.editTrainer", "تعديل المدرب")}</span>
            </SmartButton>
          )}
        </div>
      </div>
    </ColorfulModalUI>
  );
}
