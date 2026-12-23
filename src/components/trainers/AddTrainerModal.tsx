import i18n from "../../i18n";
import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  FiX,
  FiAlertCircle,
  FiImage,
  FiFile,
  FiShield,
} from "react-icons/fi";
import { UnifiedModal } from "../ui/UnifiedModal";
import { SmartButton } from "../ui/DesignSystem";
import { AppleInput, AppleSelect, AppleTextarea } from "../AppleStyleModal";
import { supabase } from "../../supabaseClient";
import { useAuth } from "../../contexts/AuthContext";
import toast from "react-hot-toast";
import { removePrivateFiles } from "../../utils/storage";
import {
  TRAINER_DOCUMENTS_BUCKET,
  TRAINER_DOCUMENT_MAX_BYTES,
  TRAINER_DOCUMENT_TYPES,
} from "../../utils/trainerFiles";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
}

interface AvailabilityDay {
  name: string;
  available: boolean;
  start_time: string;
  end_time: string;
}

interface TrainerFormData {
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  gender: string;
  date_of_birth: string;
  address: string;
  specialty: string;
  experience_level: string;
  hourly_rate: string;
  status: string;
  certifications: string;
  education: string;
  bio: string;
  notes: string;
  availability: AvailabilityDay[];
}

interface FileUpload {
  file: File;
  preview?: string;
  name: string;
  type: "profile" | "certifications" | "national_id";
}

const UPLOAD_FOLDERS: Record<FileUpload["type"], string> = {
  profile: "profile-images",
  certifications: "certifications",
  national_id: "national-ids",
};

const initialFormData: TrainerFormData = {
  first_name: "",
  last_name: "",
  email: "",
  phone: "",
  gender: "",
  date_of_birth: "",
  address: "",
  specialty: "",
  experience_level: "",
  hourly_rate: "",
  status: "active",
  certifications: "",
  education: "",
  bio: "",
  notes: "",
  availability: [
    {
      name: "Monday",
      available: false,
      start_time: "09:00",
      end_time: "17:00",
    },
    {
      name: "Tuesday",
      available: false,
      start_time: "09:00",
      end_time: "17:00",
    },
    {
      name: "Wednesday",
      available: false,
      start_time: "09:00",
      end_time: "17:00",
    },
    {
      name: "Thursday",
      available: false,
      start_time: "09:00",
      end_time: "17:00",
    },
    {
      name: "Friday",
      available: false,
      start_time: "09:00",
      end_time: "17:00",
    },
    {
      name: "Saturday",
      available: false,
      start_time: "09:00",
      end_time: "17:00",
    },
    {
      name: "Sunday",
      available: false,
      start_time: "09:00",
      end_time: "17:00",
    },
  ],
};

const experienceLevels = [
  { value: "beginner", label: "beginner" },
  { value: "intermediate", label: "intermediate" },
  { value: "advanced", label: "advanced" },
  { value: "expert", label: "expert" },
];

const statusOptions = [
  { value: "active", label: "active" },
  { value: "inactive", label: "inactive" },
  { value: "on_leave", label: "onLeave" },
  { value: "terminated", label: "terminated" },
];

export function AddTrainerModal({ isOpen, onClose, onSuccess }: Props) {
  const { tenantId } = useAuth();
  const { t } = useTranslation();
  const [formData, setFormData] = useState<TrainerFormData>(initialFormData);
  const [fileUploads, setFileUploads] = useState<FileUpload[]>([]);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Partial<TrainerFormData>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const handleInputChange = (
    e: React.ChangeEvent<
      HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
    >,
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));

    // Clear error when user starts typing
    if (errors[name as keyof TrainerFormData]) {
      setErrors((prev) => ({ ...prev, [name]: undefined }));
    }
  };

  const handleAvailabilityChange = (
    index: number,
    field: keyof AvailabilityDay,
    value: string | boolean,
  ) => {
    setFormData((prev) => ({
      ...prev,
      availability: prev.availability.map((day, i) =>
        i === index ? { ...day, [field]: value } : day,
      ),
    }));
  };

  const handleFileUpload = (
    e: React.ChangeEvent<HTMLInputElement>,
    type: FileUpload["type"],
  ) => {
    const files = Array.from(e.target.files || []);
    // So the same file can be picked again after it was removed.
    e.target.value = "";

    files.forEach((file) => {
      const allowed = type === "certifications" ? TRAINER_DOCUMENT_TYPES : TRAINER_DOCUMENT_TYPES.slice(0, type === "profile" ? 2 : 3);
      if (!allowed.includes(file.type)) {
        toast.error(i18n.t("toasts.badDocumentType"));
        return;
      }
      if (file.size > TRAINER_DOCUMENT_MAX_BYTES) {
        toast.error(i18n.t("toasts.fileTooBig"));
        return;
      }
      const reader = new FileReader();
      reader.onload = (e) => {
        const preview = e.target?.result as string;
        const fileUpload: FileUpload = {
          file,
          preview: type === "profile" ? preview : undefined,
          name: file.name,
          type,
        };

        // One photo and one ID: picking another replaces it. Certificates add up.
        setFileUploads((prev) => [...(type === "certifications" ? prev : prev.filter((f) => f.type !== type)), fileUpload]);
      };
      reader.readAsDataURL(file);
    });
  };

  const removeFileUpload = (index: number) => {
    setFileUploads((prev) => prev.filter((_, i) => i !== index));
  };

  const validateForm = (): boolean => {
    const newErrors: Partial<TrainerFormData> = {};

    if (!formData.first_name.trim())
      newErrors.first_name = t("trainers.addForm.errors.firstName");
    if (!formData.last_name.trim())
      newErrors.last_name = t("trainers.addForm.errors.lastName");
    if (!formData.email.trim()) newErrors.email = t("trainers.addForm.errors.email");
    if (!formData.phone.trim()) newErrors.phone = t("trainers.addForm.errors.phone");
    if (!formData.specialty.trim())
      newErrors.specialty = t("trainers.addForm.errors.specialty");
    if (!formData.experience_level.trim())
      newErrors.experience_level = t("trainers.addForm.errors.experience");
    if (!formData.hourly_rate.trim())
      newErrors.hourly_rate = t("trainers.addForm.errors.rate");
    if (parseFloat(formData.hourly_rate) <= 0)
      newErrors.hourly_rate = t("trainers.addForm.errors.ratePositive");

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const uploadFile = async (file: File, path: string): Promise<string> => {
    if (!tenantId) throw new Error(t("toasts.noTenantSignIn"));
    // Bucket policy requires the tenant id as the object path's 2nd
    // segment (see storage_tenant_id() / the trainer-documents storage
    // migration). The filename is sanitized rather than used as-is: an
    // uploaded file's name is attacker-controlled and was previously
    // interpolated directly into the storage path.
    const safeFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120);
    const { data, error } = await supabase.storage
      .from(TRAINER_DOCUMENTS_BUCKET)
      .upload(`documents/${tenantId}/${path}/${Date.now()}-${safeFileName}`, file);

    if (error) throw error;
    return data.path;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validateForm()) {
      toast.error(i18n.t("toasts.fillRequired"));
      return;
    }

    if (!tenantId) {
      toast.error(i18n.t("toasts.noTenantSignIn"));
      return;
    }

    setLoading(true);
    setSubmitError(null);
    const uploads: { type: FileUpload["type"]; path: string }[] = [];

    try {
      for (const { file, type } of fileUploads) {
        uploads.push({ type, path: await uploadFile(file, UPLOAD_FOLDERS[type]) });
      }
      const pathOf = (type: FileUpload["type"]) => uploads.find((u) => u.type === type)?.path ?? null;

      // "No longer with us" has no value of its own in the table: it is kept in the label.
      const dbStatus =
        formData.status === "active" || formData.status === "inactive" || formData.status === "on_leave"
          ? formData.status
          : "inactive";

      // What the table has no column for goes into `metadata`.
      const { error: trainerError } = await supabase.from("trainers").insert({
        tenant_id: tenantId,
        first_name: formData.first_name.trim(),
        last_name: formData.last_name.trim(),
        email: formData.email.trim(),
        phone: formData.phone.trim() || null,
        status: dbStatus,
        specialties: formData.specialty.trim() ? [formData.specialty.trim()] : [],
        hourly_rate: parseFloat(formData.hourly_rate) || 0,
        metadata: {
          gender: formData.gender || null,
          date_of_birth: formData.date_of_birth || null,
          address: formData.address || null,
          experience_level: formData.experience_level || null,
          education: formData.education || null,
          certificates: formData.certifications || null,
          bio: formData.bio || null,
          notes: formData.notes || null,
          availability: formData.availability,
          photo_path: pathOf("profile"),
          certifications: uploads
            .filter((u) => u.type === "certifications")
            .map((u) => ({ url: u.path, verified: false, uploaded_at: new Date().toISOString() })),
          national_id_url: pathOf("national_id"),
          status_label: formData.status,
        },
      });

      if (trainerError) throw trainerError;

      toast.success(i18n.t("toasts.trainerAdded"));
      onSuccess?.();
      onClose();

      // Reset form
      setFormData(initialFormData);
      setFileUploads([]);
      setErrors({});
    } catch (err: unknown) {
      console.error("Error adding a trainer:", err);
      // Nothing points at them: the trainer was not saved.
      void removePrivateFiles(TRAINER_DOCUMENTS_BUCKET, uploads.map((u) => u.path));
      setSubmitError(i18n.t("toasts.trainerAddFailed"));
      toast.error(i18n.t("toasts.trainerAddFailed"));
    } finally {
      setLoading(false);
    }
  };

  const getFileUploadsByType = (type: FileUpload["type"]) => {
    return fileUploads.filter((upload) => upload.type === type);
  };

  const footer = (
    <>
      <SmartButton
        variant="secondary"
        onClick={onClose}
        disabled={loading}
      >
        {t("common.cancel")}
      </SmartButton>
      <SmartButton
        variant="primary"
        onClick={handleSubmit}
        loading={loading}
        className="bg-blue-600 hover:bg-blue-700"
      >
        {loading ? t("trainers.addForm.adding") : t("trainers.addTrainer")}
      </SmartButton>
    </>
  );

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={onClose}
      title={t("trainers.addForm.title")}
      subtitle={t("trainers.addForm.subtitle")}
      footer={footer}
      maxWidth="4xl"
      slideFrom="right"
    >
      <form onSubmit={handleSubmit} className="space-y-8">
        {/* Basic Information Section */}
        <section className="space-y-6">
          <div className="flex items-center gap-3">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("members.basicInformation")}
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <AppleInput
              label={t("members.firstName")}
              name="first_name"
              value={formData.first_name}
              onChange={handleInputChange}
              required
              aria-label={t("members.firstName")}
              error={errors.first_name}
            />
            <AppleInput
              label={t("members.lastName")}
              name="last_name"
              value={formData.last_name}
              onChange={handleInputChange}
              required
              aria-label={t("members.lastName")}
              error={errors.last_name}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <AppleInput
              label={t("common.email")}
              name="email"
              type="email"
              value={formData.email}
              onChange={handleInputChange}
              required
              aria-label={t("common.email")}
              error={errors.email}
            />
            <AppleInput
              label={t("common.phone")}
              name="phone"
              value={formData.phone}
              onChange={handleInputChange}
              required
              aria-label={t("common.phone")}
              error={errors.phone}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <AppleInput
              label={t("members.dateOfBirth")}
              name="date_of_birth"
              type="date"
              value={formData.date_of_birth}
              onChange={handleInputChange}
              aria-label={t("members.dateOfBirth")}
            />
            <AppleSelect
              label={t("members.gender")}
              name="gender"
              value={formData.gender}
              onChange={handleInputChange}
              aria-label={t("members.gender")}
            >
              <option value="">{t("members.selectGender")}</option>
              <option value="male">{t("members.male")}</option>
              <option value="female">{t("members.female")}</option>
              <option value="other">{t("members.other")}</option>
              <option value="prefer_not_to_say">{t("trainers.addForm.preferNotToSay")}</option>
            </AppleSelect>
          </div>

          <AppleInput
            label={t("members.address")}
            name="address"
            value={formData.address}
            onChange={handleInputChange}
            aria-label={t("members.address")}
          />
        </section>

        {/* Professional Information Section */}
        <section className="space-y-6">
          <div className="flex items-center gap-3">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("trainers.professionalInfo")}
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <AppleInput
              label={t("trainers.specialty")}
              name="specialty"
              value={formData.specialty}
              onChange={handleInputChange}
              required
              aria-label={t("trainers.specialty")}
              error={errors.specialty}
            />
            <AppleSelect
              label={t("trainers.experienceLevel")}
              name="experience_level"
              value={formData.experience_level}
              onChange={handleInputChange}
              required
              aria-label={t("trainers.experienceLevel")}
              error={errors.experience_level}
            >
              <option value="">{t("trainers.addForm.selectExperience")}</option>
              {experienceLevels.map((level) => (
                <option key={level.value} value={level.value}>
                  {t(`trainers.addForm.experience.${level.label}`)}
                </option>
              ))}
            </AppleSelect>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <AppleInput
              label={t("trainers.addForm.hourlyRate")}
              name="hourly_rate"
              type="number"
              min="0"
              step="any"
              value={formData.hourly_rate}
              onChange={handleInputChange}
              required
              aria-label={t("trainers.addForm.hourlyRate")}
              error={errors.hourly_rate}
            />
            <AppleSelect
              label={t("common.status")}
              name="status"
              value={formData.status}
              onChange={handleInputChange}
              aria-label={t("common.status")}
            >
              {statusOptions.map((status) => (
                <option key={status.value} value={status.value}>
                  {t(`trainers.addForm.statuses.${status.label}`)}
                </option>
              ))}
            </AppleSelect>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <AppleInput
              label={t("trainers.addForm.education")}
              name="education"
              value={formData.education}
              onChange={handleInputChange}
              aria-label={t("trainers.addForm.education")}
            />
            <AppleInput
              label={t("trainers.addForm.certifications")}
              name="certifications"
              value={formData.certifications}
              onChange={handleInputChange}
              aria-label={t("trainers.addForm.certifications")}
            />
          </div>
        </section>

        {/* Availability Section */}
        <section className="space-y-6">
          <div className="flex items-center gap-3">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("trainers.addForm.availability")}
            </h3>
          </div>

          <div className="space-y-4">
            {formData.availability.map((day, index) => (
              <div
                key={day.name}
                className="flex items-center justify-between p-4 border border-gray-200 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700/50"
              >
                <div className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    id={`available-${index}`}
                    checked={day.available}
                    onChange={(e) =>
                      handleAvailabilityChange(index, "available", e.target.checked)
                    }
                    className="w-4 h-4 text-blue-600 dark:text-blue-400 border-gray-300 dark:border-gray-500 rounded focus:ring-blue-500 dark:bg-gray-600"
                  />
                  <label
                    htmlFor={`available-${index}`}
                    className="text-sm font-medium text-gray-700 dark:text-gray-200"
                  >
                    {t(`classes.form.days.${day.name.toLowerCase()}`)}
                  </label>
                </div>
                {day.available && (
                  <div className="flex items-center gap-2">
                    <input
                      type="time"
                      aria-label={t("trainers.addForm.dayFrom", { day: t(`classes.form.days.${day.name.toLowerCase()}`) })}
                      value={day.start_time}
                      onChange={(e) =>
                        handleAvailabilityChange(index, "start_time", e.target.value)
                      }
                      className="px-3 py-1 border border-gray-300 dark:border-gray-500 rounded text-sm bg-white dark:bg-gray-600 text-gray-900 dark:text-white"
                    />
                    <span className="text-gray-500 dark:text-gray-400">{t("common.to")}</span>
                    <input
                      type="time"
                      aria-label={t("trainers.addForm.dayTo", { day: t(`classes.form.days.${day.name.toLowerCase()}`) })}
                      value={day.end_time}
                      onChange={(e) =>
                        handleAvailabilityChange(index, "end_time", e.target.value)
                      }
                      className="px-3 py-1 border border-gray-300 dark:border-gray-500 rounded text-sm bg-white dark:bg-gray-600 text-gray-900 dark:text-white"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* File Uploads Section */}
        <section className="space-y-6">
          <div className="flex items-center gap-3">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("trainers.addForm.documents")}
            </h3>
          </div>

          {/* Profile Image Upload */}
          <div className="space-y-4">
            <div>
              <p className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">
                {t("trainers.addForm.profileImage")}
              </p>
              <div className="relative flex flex-wrap items-center gap-4">
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png"
                  onChange={(e) => handleFileUpload(e, "profile")}
                  className="peer sr-only"
                  id="profile-upload"
                />
                <label
                  htmlFor="profile-upload"
                  className="cursor-pointer inline-flex items-center px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg shadow-sm text-sm font-medium text-gray-700 dark:text-gray-200 bg-white dark:bg-white/5 hover:bg-gray-50 dark:hover:bg-gray-600 peer-focus-visible:ring-2 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-blue-500"
                >
                  <FiImage className="h-4 w-4 me-2" />
                  {t("trainers.addForm.uploadImage")}
                </label>
                {getFileUploadsByType("profile").map((upload, index) => (
                  <div
                    key={index}
                    className="flex items-center gap-2 p-2 bg-blue-50 dark:bg-blue-900/30 rounded-lg"
                  >
                    <FiImage className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                    <span className="text-sm text-gray-700 dark:text-gray-200 flex-1 truncate">
                      {upload.name}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        removeFileUpload(fileUploads.indexOf(upload))
                      }
                      className="text-red-500 hover:text-red-700"
                      aria-label={t("trainers.addForm.removeImage")}
                    >
                      <FiX className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Certifications Upload */}
            <div>
              <p className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">
                {t("trainers.addForm.certifications")}
              </p>
              <div className="relative flex flex-wrap items-center gap-4">
                <input
                  type="file"
                  accept=".pdf,.doc,.docx,.jpg,.jpeg,.png"
                  multiple
                  onChange={(e) => handleFileUpload(e, "certifications")}
                  className="peer sr-only"
                  id="certifications-upload"
                />
                <label
                  htmlFor="certifications-upload"
                  className="cursor-pointer inline-flex items-center px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg shadow-sm text-sm font-medium text-gray-700 dark:text-gray-200 bg-white dark:bg-white/5 hover:bg-gray-50 dark:hover:bg-gray-600 peer-focus-visible:ring-2 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-blue-500"
                >
                  <FiFile className="h-4 w-4 me-2" />
                  {t("trainers.addForm.uploadCertifications")}
                </label>
                {getFileUploadsByType("certifications").map((upload, index) => (
                  <div
                    key={index}
                    className="flex items-center gap-2 p-2 bg-green-50 dark:bg-green-900/30 rounded-lg"
                  >
                    <FiFile className="h-4 w-4 text-green-600 dark:text-green-400" />
                    <span className="text-sm text-gray-700 dark:text-gray-200 flex-1 truncate">
                      {upload.name}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        removeFileUpload(fileUploads.indexOf(upload))
                      }
                      className="text-red-500 hover:text-red-700"
                      aria-label={t("trainers.addForm.removeCertification")}
                    >
                      <FiX className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* National ID Upload */}
            <div>
              <p className="block text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">
                {t("members.nationalId")}
              </p>
              <div className="relative flex flex-wrap items-center gap-4">
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  onChange={(e) => handleFileUpload(e, "national_id")}
                  className="peer sr-only"
                  id="national-id-upload"
                />
                <label
                  htmlFor="national-id-upload"
                  className="cursor-pointer inline-flex items-center px-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg shadow-sm text-sm font-medium text-gray-700 dark:text-gray-200 bg-white dark:bg-white/5 hover:bg-gray-50 dark:hover:bg-gray-600 peer-focus-visible:ring-2 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-blue-500"
                >
                  <FiShield className="h-4 w-4 me-2" />
                  {t("trainers.addForm.uploadNationalId")}
                </label>
                {getFileUploadsByType("national_id").map((upload, index) => (
                  <div
                    key={index}
                    className="flex items-center gap-2 p-2 bg-purple-50 dark:bg-purple-900/30 rounded-lg"
                  >
                    <FiShield className="h-4 w-4 text-purple-600 dark:text-purple-400" />
                    <span className="text-sm text-gray-700 dark:text-gray-200 flex-1 truncate">
                      {upload.name}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        removeFileUpload(fileUploads.indexOf(upload))
                      }
                      className="text-red-500 hover:text-red-700"
                      aria-label={t("trainers.addForm.removeNationalId")}
                    >
                      <FiX className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Additional Information Section */}
        <section className="space-y-6">
          <div className="flex items-center gap-3">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("trainers.addForm.additional")}
            </h3>
          </div>

          <AppleTextarea
            label={t("trainers.addForm.bio")}
            name="bio"
            value={formData.bio}
            onChange={handleInputChange}
            rows={4}
            placeholder={t("trainers.addForm.bioPlaceholder")}
            aria-label={t("trainers.addForm.bio")}
          />

          <AppleTextarea
            label={t("common.notes")}
            name="notes"
            value={formData.notes}
            onChange={handleInputChange}
            rows={3}
            placeholder={t("trainers.addForm.notesPlaceholder")}
            aria-label={t("common.notes")}
          />
        </section>

        {/* Error Display */}
        {submitError && (
          <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-4">
            <div className="flex items-center">
              <FiAlertCircle className="h-5 w-5 text-red-500 me-2" />
              <p className="text-sm text-red-700 dark:text-red-300">{submitError}</p>
            </div>
          </div>
        )}
      </form>
    </UnifiedModal>
  );
}

export default AddTrainerModal;
