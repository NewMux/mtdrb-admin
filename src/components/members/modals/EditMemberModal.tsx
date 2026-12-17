import React, { useEffect, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import {
  FiUser,
  FiTarget,
  FiUpload,
  FiCheck,
  FiActivity,
} from "react-icons/fi";
import { m as motion, AnimatePresence } from "framer-motion";
import { SmartModal } from "../../ui/SmartModal";
import { SmartButton } from "../../ui/DesignSystem";
import { Member } from "../../../types/member";
import { useTranslation } from "react-i18next";
import { useRTL } from "../../../hooks/useRTL";

type EditMemberForm = {
  name: string;
  age: number;
  gender: "Male" | "Female" | "Other";
  email?: string;
  phone: string;
  fitnessGoal:
    | "Weight Loss"
    | "Muscle Gain"
    | "General Fitness"
    | "Athletic Performance"
    | "Rehabilitation"
    | "Stress Relief";
  injuries?: string;
  staffNotes?: string;
  idDocument?: File | null;
};

const schema = z.object({
  name: z.string().min(1, "Full Name is required"),
  age: z.coerce
    .number<number>()
    .min(16, "Must be at least 16 years old")
    .max(100, "Invalid age"),
  gender: z.enum(["Male", "Female", "Other"]),
  email: z.string().email("Invalid email address").optional().or(z.literal("")),
  phone: z.string().min(1, "Phone number is required"),
  fitnessGoal: z.enum([
    "Weight Loss",
    "Muscle Gain",
    "General Fitness",
    "Athletic Performance",
    "Rehabilitation",
    "Stress Relief",
  ]),
  injuries: z.string().optional(),
  staffNotes: z.string().optional(),
  idDocument: z.any().optional(),
});

// Goals are stored in English; shown in the reader's language.
const GOAL_KEYS: Record<string, string> = {
  "Weight Loss": "weightLoss",
  "Muscle Gain": "muscleGain",
  "General Fitness": "general",
  "Athletic Performance": "athletic",
  "Rehabilitation": "rehab",
  "Stress Relief": "stress",
};

interface EditMemberModalProps {
  isOpen: boolean;
  onClose: () => void;
  member?: Member | null;
  onSuccess: (
    memberId: string,
    memberData: Partial<Member>,
  ) => Promise<void>;
  loading?: boolean;
}

const EditMemberModal: React.FC<EditMemberModalProps> = ({
  isOpen,
  onClose,
  member,
  onSuccess,
  loading = false,
}) => {
  const { t } = useTranslation();
  const { isRTL } = useRTL();
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const {
    control,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isValid },
  } = useForm<EditMemberForm>({
    resolver: zodResolver(schema),
    mode: "onChange",
    defaultValues: {
      name: "",
      age: 18,
      gender: "Male",
      email: "",
      phone: "",
      fitnessGoal: "General Fitness",
      injuries: "",
      staffNotes: "",
      idDocument: null,
    },
  });

  useEffect(() => {
    if (isOpen && member) {
      reset({
        name: member.name || "",
        // No age on record stays empty, so staff must enter a real one (the field is
        // required) instead of silently saving a made-up 18.
        age: member.age ?? ("" as unknown as number),
        gender: (member.gender as "Male" | "Female" | "Other") || "Male",
        email: member.email || "",
        phone: member.phone || "",
        fitnessGoal:
          (member.fitnessGoal as EditMemberForm["fitnessGoal"]) ||
          "General Fitness",
        injuries: Array.isArray(member.injuries)
          ? member.injuries.join(", ")
          : member.injuries || "",
        staffNotes: member.staffNotes || "",
        idDocument: null,
      });
      setUploadedFile(null);
    }
  }, [isOpen, member, reset]);

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      setUploadedFile(file);
      setValue("idDocument", file);
    }
  };

  const onSubmit = async (data: EditMemberForm) => {
    setIsLoading(true);
    try {
      const injuries = data.injuries
        ? data.injuries
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean)
        : undefined;
      const updatedData: Partial<Member> = {
        ...data,
        injuries,
        idDocument: uploadedFile || undefined,
      };
      await onSuccess(member?.id || "", updatedData);
      onClose();
    } catch (error) {
      // handle error
    } finally {
      setIsLoading(false);
    }
  };

  const getError = (field: keyof EditMemberForm) => {
    return errors[field]?.message;
  };

  if (!member) return null;

  return (
    <AnimatePresence>
      {isOpen && (
        <SmartModal
          isOpen={isOpen}
          onClose={onClose}
          title={t("members.editMember")}
          subtitle={t("members.updateMemberInfo")}
          maxWidth="max-w-3xl"
          footer={
            <div className="flex items-center justify-end gap-3 w-full">
              <SmartButton
                variant="secondary"
                onClick={onClose}
                disabled={isLoading || loading}
                className="px-6 py-2.5"
              >
                {t("members.cancel", "إلغاء")}
              </SmartButton>
              <SmartButton
                variant="primary"
                onClick={handleSubmit(onSubmit)}
                loading={isLoading || loading}
                disabled={!isValid}
                className="px-6 py-2.5"
              >
                {isLoading || loading ? t("members.updating", "جاري التحديث...") : t("members.updateMember", "تحديث بيانات العضو")}
              </SmartButton>
            </div>
          }
        >
          <form
            className="space-y-10 text-start"
            dir={isRTL ? "rtl" : "ltr"}
            onSubmit={(e) => {
              e.preventDefault();
              handleSubmit(onSubmit)();
            }}
          >
            {/* Basic Information Section */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 }}
              className="bg-gray-50 dark:bg-gray-800 rounded-xl p-8 mb-6"
            >
              <div className="flex items-center gap-3 mb-4">
                <div className="flex-shrink-0 [&_svg]:w-4 [&_svg]:h-4">
                  <FiUser className="h-5 w-5 text-blue-600 dark:text-blue-400" />
                </div>
                <div className="text-start">
                  <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                    {t("members.basicInformation", "المعلومات الأساسية")}
                  </h3>
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    {t("members.personalDetails", "البيانات الشخصية للعضو")}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div className="text-start">
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t("members.fullName", "الاسم الكامل")} *
                  </label>
                  <Controller
                    name="name"
                    control={control}
                    render={({ field }) => (
                      <input
                        {...field}
                        type="text"
                        className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-gray-700 dark:text-white text-start"
                        placeholder={t("members.enterFullName", "أدخل الاسم الكامل")}
                        dir={isRTL ? "rtl" : "ltr"}
                      />
                    )}
                  />
                  {getError("name") && (
                    <p className="text-red-500 text-sm mt-1">
                      {getError("name")}
                    </p>
                  )}
                </div>
                <div className="text-start">
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t("members.age", "العمر")} *
                  </label>
                  <Controller
                    name="age"
                    control={control}
                    render={({ field }) => (
                      <input
                        {...field}
                        type="number"
                        className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-gray-700 dark:text-white text-start"
                        placeholder={t("members.enterAge", "أدخل العمر")}
                        dir={isRTL ? "rtl" : "ltr"}
                      />
                    )}
                  />
                  {getError("age") && (
                    <p className="text-red-500 text-sm mt-1">
                      {getError("age")}
                    </p>
                  )}
                </div>
                <div className="text-start">
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t("members.gender", "الجنس")} *
                  </label>
                  <Controller
                    name="gender"
                    control={control}
                    render={({ field }) => (
                      <select
                        {...field}
                        className="w-full ps-4 pe-9 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-gray-700 dark:text-white text-start"
                        dir={isRTL ? "rtl" : "ltr"}
                      >
                        <option value="">{t("members.selectGender", "اختر الجنس")}</option>
                        <option value="Male">{t("members.male", "ذكر")}</option>
                        <option value="Female">{t("members.female", "أنثى")}</option>
                        <option value="Other">{t("members.other", "آخر")}</option>
                      </select>
                    )}
                  />
                  {getError("gender") && (
                    <p className="text-red-500 text-sm mt-1">
                      {getError("gender")}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Phone Number *
                  </label>
                  <Controller
                    name="phone"
                    control={control}
                    render={({ field }) => (
                      <input
                        {...field}
                        type="tel"
                        className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-gray-700 dark:text-white"
                        placeholder="+973 3xxxxxxx"
                      />
                    )}
                  />
                  {getError("phone") && (
                    <p className="text-red-500 text-sm mt-1">
                      {getError("phone")}
                    </p>
                  )}
                </div>
                <div className="md:col-span-2">
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t("members.editForm.emailOptional")}
                  </label>
                  <Controller
                    name="email"
                    control={control}
                    render={({ field }) => (
                      <input
                        {...field}
                        type="email"
                        className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-gray-700 dark:text-white"
                        placeholder="your.email@example.com"
                      />
                    )}
                  />
                  {getError("email") && (
                    <p className="text-red-500 text-sm mt-1">
                      {getError("email")}
                    </p>
                  )}
                </div>
              </div>
            </motion.div>
            {/* Fitness Goals Section */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2 }}
              className="bg-gray-50 dark:bg-gray-800 rounded-xl p-8 mb-6"
            >
              <div className="flex items-center space-x-3 mb-4">
                <div className=" [&_svg]:w-4 [&_svg]:h-4">
                  <FiTarget className="h-5 w-5 text-green-600 dark:text-green-400" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                    {t("members.editForm.goals")}
                  </h3>
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    {t("members.editForm.goalsSubtitle")}
                  </p>
                </div>
              </div>
              <Controller
                name="fitnessGoal"
                control={control}
                render={({ field }) => (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    {[
                      {
                        value: "Weight Loss",
                        icon: "⚖️",
                        description: t("members.editForm.goalDesc.weightLoss"),
                      },
                      {
                        value: "Muscle Gain",
                        icon: "💪",
                        description: t("members.editForm.goalDesc.muscleGain"),
                      },
                      {
                        value: "General Fitness",
                        icon: "🏃",
                        description: t("members.editForm.goalDesc.general"),
                      },
                      {
                        value: "Athletic Performance",
                        icon: "🏆",
                        description: t("members.editForm.goalDesc.athletic"),
                      },
                      {
                        value: "Rehabilitation",
                        icon: "🩺",
                        description: t("members.editForm.goalDesc.rehab"),
                      },
                      {
                        value: "Stress Relief",
                        icon: "🧘",
                        description: t("members.editForm.goalDesc.stress"),
                      },
                    ].map((goal) => (
                      <button
                        key={goal.value}
                        type="button"
                        onClick={() => field.onChange(goal.value)}
                        className={`p-4 border-2 rounded-xl text-left transition-all ${
                          field.value === goal.value
                            ? "border-green-500 bg-green-50 dark:bg-green-900/20"
                            : "border-gray-200 dark:border-gray-600 hover:border-gray-300 dark:hover:border-gray-500"
                        }`}
                      >
                        <div className="flex items-center space-x-3">
                          <span className="text-2xl">{goal.icon}</span>
                          <div>
                            <div className="font-medium text-gray-900 dark:text-white">
                              {GOAL_KEYS[goal.value] ? t(`members.editForm.goalNames.${GOAL_KEYS[goal.value]}`) : goal.value}
                            </div>
                            <div className="text-sm text-gray-600 dark:text-gray-400">
                              {goal.description}
                            </div>
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              />
              {getError("fitnessGoal") && (
                <p className="text-red-500 text-sm mt-1">
                  {getError("fitnessGoal")}
                </p>
              )}
            </motion.div>
            {/* Medical Info Section */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3 }}
              className="bg-gray-50 dark:bg-gray-800 rounded-xl p-8 mb-6"
            >
              <div className="flex items-center space-x-3 mb-4">
                <div className=" [&_svg]:w-4 [&_svg]:h-4">
                  <FiActivity className="h-5 w-5 text-red-600 dark:text-red-400" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                    {t("members.editForm.medical")}
                  </h3>
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    {t("members.editForm.medicalSubtitle")}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t("members.editForm.injuries")}
                  </label>
                  <Controller
                    name="injuries"
                    control={control}
                    render={({ field }) => (
                      <textarea
                        {...field}
                        rows={3}
                        className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-gray-700 dark:text-white"
                        placeholder={t("members.editForm.injuriesPlaceholder")}
                      />
                    )}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t("members.editForm.staffNotes")}
                  </label>
                  <Controller
                    name="staffNotes"
                    control={control}
                    render={({ field }) => (
                      <textarea
                        {...field}
                        rows={3}
                        className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-gray-700 dark:text-white"
                        placeholder={t("members.editForm.staffNotesPlaceholder")}
                      />
                    )}
                  />
                </div>
              </div>
            </motion.div>
            {/* Document Upload Section */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.4 }}
              className="bg-gray-50 dark:bg-gray-800 rounded-xl p-8"
            >
              <div className="flex items-center space-x-3 mb-4">
                <div className=" [&_svg]:w-4 [&_svg]:h-4">
                  <FiUpload className="h-5 w-5 text-orange-600" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                    {t("members.editForm.documents")}
                  </h3>
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    {t("members.editForm.documentsSubtitle")}
                  </p>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  {t("members.editForm.idDocument")}
                </label>
                <div className="border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-xl p-6 text-center hover:border-gray-400 dark:hover:border-gray-500 transition-colors">
                  <input
                    type="file"
                    accept="image/*,.pdf"
                    onChange={handleFileUpload}
                    className="hidden"
                    id="file-upload-edit"
                  />
                  <label htmlFor="file-upload-edit" className="cursor-pointer">
                    {uploadedFile ? (
                      <div className="space-y-2">
                        <FiCheck className="w-8 h-8 text-green-500 mx-auto" />
                        <p className="text-green-600 dark:text-green-400 font-medium">
                          {uploadedFile.name}
                        </p>
                        <p className="text-sm text-gray-500 dark:text-gray-400">
                          {t("members.editForm.uploaded")}
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <FiUpload className="w-8 h-8 text-gray-500 dark:text-gray-400 mx-auto" />
                        <p className="text-gray-600 dark:text-gray-400">
                          {t("members.editForm.uploadHint")}
                        </p>
                        <p className="text-sm text-gray-500 dark:text-gray-400">
                          {t("members.editForm.uploadTypes")}
                        </p>
                      </div>
                    )}
                  </label>
                </div>
              </div>
            </motion.div>
          </form>
        </SmartModal>
      )}
    </AnimatePresence>
  );
};

export default EditMemberModal;
