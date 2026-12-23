import * as React from "react";
import { FiTarget, FiUser } from "react-icons/fi";
import { toast } from "react-hot-toast";
import ColorfulModalUI from "../../ui/ColorfulModalUI";
import { AppleInput, AppleSelect } from "../../AppleStyleModal";
import { useTranslation } from "react-i18next";
import { useRTL } from "../../../hooks/useRTL";
import { supabase } from "../../../supabaseClient";
import { EXPERIENCE_LEVELS, TRAINER_STATUS_KEYS, dbTrainerStatus, isExperienceLevel, type TrainerStatus, type TrainerUI } from "../../../utils/trainerRow";

interface EditTrainerModalProps {
  isOpen: boolean;
  onClose: () => void;
  trainer: TrainerUI;
  onSuccess?: () => void;
}

const STATUSES = Object.keys(TRAINER_STATUS_KEYS) as TrainerStatus[];

const formOf = (trainer: TrainerUI) => ({
  name: trainer.name,
  email: trainer.email,
  phone: trainer.phone,
  specialty: trainer.specialty,
  experience: trainer.experience,
  status: trainer.status,
  rating: trainer.rating === null ? "" : String(trainer.rating),
});
type Form = ReturnType<typeof formOf>;

export default function EditTrainerModal({ isOpen, onClose, trainer, onSuccess }: EditTrainerModalProps) {
  const { t } = useTranslation();
  const { isRTL } = useRTL();
  const [form, setForm] = React.useState<Form>(() => formOf(trainer));
  const [loading, setLoading] = React.useState(false);
  const [errors, setErrors] = React.useState<Partial<Record<keyof Form, string>>>({});

  React.useEffect(() => {
    setForm(formOf(trainer));
    setErrors({});
  }, [trainer]);

  const set = (field: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { value } = e.target;
    setForm((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const handleSubmit = async () => {
    const found: typeof errors = {};
    if (!form.name.trim()) found.name = t("trainers.nameRequired");
    if (!form.email.trim()) found.email = t("trainers.emailRequired");
    if (!form.phone.trim()) found.phone = t("trainers.phoneRequired");
    if (!form.specialty.trim()) found.specialty = t("trainers.specialtyRequired");
    const rating = form.rating.trim() === "" ? null : Number(form.rating);
    if (rating !== null && !(rating >= 1 && rating <= 5)) found.rating = t("trainers.ratingRange");
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    setLoading(true);
    try {
      // Only the fields this form edits change: the rest of the metadata stays, and so
      // do the specialties after the first, which the form does not show.
      const { data: existing, error: fetchError } = await supabase
        .from("trainers")
        .select("metadata, specialties")
        .eq("id", trainer.id)
        .single();
      if (fetchError) throw fetchError;

      const [firstName, ...rest] = form.name.trim().split(/\s+/);
      const { data: saved, error } = await supabase
        .from("trainers")
        .update({
          first_name: firstName,
          last_name: rest.join(" "),
          email: form.email.trim(),
          phone: form.phone.trim(),
          specialties: [form.specialty.trim(), ...(existing.specialties ?? []).slice(1)],
          rating,
          status: dbTrainerStatus(form.status),
          metadata: { ...(existing.metadata ?? {}), experience_level: form.experience || null, status_label: form.status },
        })
        .eq("id", trainer.id)
        .select("id");
      if (error) throw error;
      // Row-level security answers a refused update with no rows, not with an error.
      if (!saved?.length) throw new Error("Nothing was updated");

      toast.success(t("trainers.updateSuccess"));
      onSuccess?.();
      onClose();
    } catch (error) {
      console.error("Error updating a trainer:", error);
      toast.error(t("trainers.updateError"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <ColorfulModalUI
      open={isOpen}
      onClose={() => !loading && onClose()}
      onAction={handleSubmit}
      actionDisabled={loading}
      actionLabel={loading ? t("trainers.updating") : t("trainers.updateTrainer")}
      title={t("trainers.editTrainerTitle")}
      subtitle={t("trainers.editTrainerSubtitle")}
    >
      <div className="space-y-8 text-start" dir={isRTL ? "rtl" : "ltr"}>
        <section>
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-5 flex items-center gap-2">
            <FiUser className="w-5 h-5 text-blue-500 flex-shrink-0" />
            <span>{t("trainers.personalInfo")}</span>
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <AppleInput label={t("trainers.fullName")} required value={form.name} onChange={set("name")} error={errors.name} />
            <AppleInput label={t("trainers.email")} required type="email" dir="ltr" value={form.email} onChange={set("email")} error={errors.email} />
            <AppleInput label={t("trainers.phone")} required type="tel" dir="ltr" value={form.phone} onChange={set("phone")} error={errors.phone} />
            <AppleSelect label={t("trainers.experienceLevel")} value={form.experience} onChange={set("experience")}>
              <option value="">{t("trainers.addForm.selectExperience")}</option>
              {/* Typed freely before there were levels: kept until somebody picks one. */}
              {trainer.experience && !isExperienceLevel(trainer.experience) && <option value={trainer.experience}>{trainer.experience}</option>}
              {EXPERIENCE_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {t(`trainers.addForm.experience.${level}`)}
                </option>
              ))}
            </AppleSelect>
          </div>
        </section>

        <section>
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
            <FiTarget className="text-green-500 flex-shrink-0" />
            <span>{t("trainers.professionalInfo")}</span>
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <AppleInput label={t("trainers.specialty")} required value={form.specialty} onChange={set("specialty")} error={errors.specialty} />
            <AppleSelect label={t("trainers.status")} value={form.status} onChange={set("status")}>
              {STATUSES.map((status) => (
                <option key={status} value={status}>
                  {t(TRAINER_STATUS_KEYS[status])}
                </option>
              ))}
            </AppleSelect>
            <AppleInput
              label={t("trainers.ratingOptional")}
              type="number"
              min="1"
              max="5"
              step="0.1"
              value={form.rating}
              onChange={set("rating")}
              error={errors.rating}
            />
          </div>
        </section>
      </div>
    </ColorfulModalUI>
  );
}
