import React, { useEffect, useState } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import * as z from "zod";
import {
  FiUser,
  FiTarget,
  FiActivity,
} from "react-icons/fi";
import { m as motion, AnimatePresence } from "framer-motion";
import { SmartModal } from "../../ui/SmartModal";
import { SmartButton } from "../../ui/DesignSystem";
import { Member } from "../../../types/member";
import { useTranslation } from "react-i18next";
import { MEMBER_GOAL_TYPES, isMemberGoalType, type MemberGoalType } from "../../../utils/memberGoalTypes";
import { useRTL } from "../../../hooks/useRTL";

type EditMemberForm = {
  name: string;
  age: number;
  gender: "Male" | "Female" | "Other";
  email?: string;
  phone: string;
  /** The member's goal (member_main_goals); undefined = none set. */
  fitnessGoal?: MemberGoalType;
  injuries?: string;
  staffNotes?: string;
  address?: string;
  dateOfBirth?: string;
  language: "English" | "Arabic";
  remindersOk: boolean;
};

// The messages are translation keys: the schema is made once, the language can change.
const schema = z.object({
  name: z.string().min(1, "members.validation.nameRequired"),
  age: z.coerce
    .number<number>({ error: "members.validation.ageRange" })
    .min(16, "members.validation.ageRange")
    .max(100, "members.validation.ageRange"),
  gender: z.enum(["Male", "Female", "Other"]),
  email: z.string().email("members.validation.emailInvalid").optional().or(z.literal("")),
  phone: z.string().min(1, "members.validation.phoneRequired"),
  fitnessGoal: z.enum(MEMBER_GOAL_TYPES).optional(),
  injuries: z.string().optional(),
  staffNotes: z.string().optional(),
  address: z.string().max(300).optional(),
  dateOfBirth: z.string().optional(),
  language: z.enum(["English", "Arabic"]),
  remindersOk: z.boolean(),
});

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
  const [isLoading, setIsLoading] = useState(false);

  const {
    control,
    handleSubmit,
    reset,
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
      fitnessGoal: undefined,
      injuries: "",
      staffNotes: "",
      address: "",
      dateOfBirth: "",
      language: "English",
      remindersOk: true,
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
        fitnessGoal: isMemberGoalType(member.fitnessGoal) ? member.fitnessGoal : undefined,
        injuries: Array.isArray(member.injuries)
          ? member.injuries.join(", ")
          : member.injuries || "",
        staffNotes: member.staffNotes || "",
        address: member.address || "",
        dateOfBirth: member.date_of_birth?.slice(0, 10) || "",
        language: member.language ?? "English",
        remindersOk: member.reminders_ok ?? true,
      });
    }
  }, [isOpen, member, reset]);

  const onSubmit = async (data: EditMemberForm) => {
    setIsLoading(true);
    try {
      const injuries = data.injuries
        ? data.injuries
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean)
        : [];
      const { dateOfBirth, remindersOk, ...rest } = data;
      const updatedData: Partial<Member> = {
        ...rest,
        date_of_birth: dateOfBirth || null,
        // Only a change is sent: the database refuses to undo a member's own "no".
        reminders_ok: remindersOk === (member?.reminders_ok ?? true) ? undefined : remindersOk,
        // Only a changed goal is sent: it starts a new goal (member_main_goal_save), and
        // its target, date and weigh-ins are kept in the profile's Goals & progress.
        fitnessGoal: data.fitnessGoal && data.fitnessGoal !== member?.fitnessGoal ? data.fitnessGoal : undefined,
        injuries,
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
    const key = errors[field]?.message;
    return typeof key === "string" ? t(key) : undefined;
  };

  if (!member) return null;
  const ownChoice = member.reminders_ok === false && member.reminders_off_by === "member";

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
                {t("members.cancel")}
              </SmartButton>
              <SmartButton
                variant="primary"
                onClick={handleSubmit(onSubmit)}
                loading={isLoading || loading}
                disabled={!isValid}
                className="px-6 py-2.5"
              >
                {isLoading || loading ? t("members.updating") : t("members.updateMember")}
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
                    {t("members.basicInformation")}
                  </h3>
                  <p className="text-sm text-gray-600 dark:text-gray-400">
                    {t("members.personalDetails")}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div className="text-start">
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t("members.fullName")} *
                  </label>
                  <Controller
                    name="name"
                    control={control}
                    render={({ field }) => (
                      <input
                        {...field}
                        type="text"
                        className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-gray-700 dark:text-white text-start"
                        placeholder={t("members.enterFullName")}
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
                    {t("members.age")} *
                  </label>
                  <Controller
                    name="age"
                    control={control}
                    render={({ field }) => (
                      <input
                        {...field}
                        type="number"
                        className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-gray-700 dark:text-white text-start"
                        placeholder={t("members.enterAge")}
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
                    {t("members.gender")} *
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
                        <option value="">{t("members.selectGender")}</option>
                        <option value="Male">{t("members.male")}</option>
                        <option value="Female">{t("members.female")}</option>
                        <option value="Other">{t("members.other")}</option>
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
                    {t("members.phone")} *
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
                <div className="md:col-span-2">
                  <label htmlFor="edit-member-address" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t("members.address")}
                  </label>
                  <Controller
                    name="address"
                    control={control}
                    render={({ field }) => (
                      <input
                        {...field}
                        id="edit-member-address"
                        type="text"
                        maxLength={300}
                        className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-gray-700 dark:text-white text-start"
                      />
                    )}
                  />
                </div>
                <div>
                  <label htmlFor="edit-member-birth" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t("members.dateOfBirth")}
                  </label>
                  <Controller
                    name="dateOfBirth"
                    control={control}
                    render={({ field }) => (
                      <input
                        {...field}
                        id="edit-member-birth"
                        type="date"
                        className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-gray-700 dark:text-white text-start"
                      />
                    )}
                  />
                </div>
                <div>
                  <label htmlFor="edit-member-language" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {t("members.preferredLanguage")}
                  </label>
                  <Controller
                    name="language"
                    control={control}
                    render={({ field }) => (
                      <select
                        {...field}
                        id="edit-member-language"
                        className="w-full ps-4 pe-9 py-3 border border-gray-300 dark:border-gray-600 rounded-xl focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:bg-gray-700 dark:text-white text-start"
                      >
                        <option value="English">{t("members.english")}</option>
                        <option value="Arabic">{t("members.arabic")}</option>
                      </select>
                    )}
                  />
                </div>
                <div className="md:col-span-2">
                  <Controller
                    name="remindersOk"
                    control={control}
                    render={({ field: { value, onChange, ...field } }) => (
                      <label className="flex items-start gap-3 text-sm text-gray-900 dark:text-white">
                        <input
                          {...field}
                          type="checkbox"
                          checked={value}
                          onChange={(e) => onChange(e.target.checked)}
                          disabled={ownChoice}
                          className="mt-0.5 h-5 w-5 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                        />
                        <span>
                          {t("members.reminders.label")}
                          <span className="block text-gray-600 dark:text-gray-400">{t(ownChoice ? "members.reminders.ownChoice" : "members.reminders.hint")}</span>
                        </span>
                      </label>
                    )}
                  />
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
              <div className="flex items-center gap-3 mb-4">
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
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                    {MEMBER_GOAL_TYPES.map((goal) => (
                      <button
                        key={goal}
                        type="button"
                        aria-pressed={field.value === goal}
                        onClick={() => field.onChange(goal)}
                        className={`p-3 border-2 rounded-xl text-start text-sm font-medium transition-all text-gray-900 dark:text-white ${
                          field.value === goal
                            ? "border-green-600 bg-green-50 dark:bg-green-900/20"
                            : "border-gray-200 dark:border-gray-600 hover:border-gray-300 dark:hover:border-gray-500"
                        }`}
                      >
                        {t(`memberGoals.types.${goal}`)}
                      </button>
                    ))}
                  </div>
                )}
              />
              <p className="text-sm text-gray-600 dark:text-gray-400 mt-3">{t("memberGoals.editMemberHint")}</p>
            </motion.div>
            {/* Medical Info Section */}
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3 }}
              className="bg-gray-50 dark:bg-gray-800 rounded-xl p-8 mb-6"
            >
              <div className="flex items-center gap-3 mb-4">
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
          </form>
        </SmartModal>
      )}
    </AnimatePresence>
  );
};

export default EditMemberModal;
