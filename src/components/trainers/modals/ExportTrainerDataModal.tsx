import { useTranslation } from "react-i18next";
import { fetchClassActivity } from "../../../api/classActivity";
import { useAuth } from "../../../contexts/AuthContext";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { usePermissions } from "../../../hooks/usePermissions";
import { supabase } from "../../../supabaseClient";
import { classPeriodStats } from "../../../utils/classStats";
import type { DayRange } from "../../../utils/invoiceDays";
import { dayBoundary } from "../../../utils/periodBoundaries";
import ExportModal, { type ExportReport } from "../../ui/ExportModal";

interface ExportTrainerDataModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** Whether the plan includes analytics. */
  isPro: boolean;
}
const nameOf = (trainer: { first_name: string; last_name: string; email: string }) => `${trainer.first_name} ${trainer.last_name}`.trim() || trainer.email;

export default function ExportTrainerDataModal({ isOpen, onClose, isPro }: ExportTrainerDataModalProps) {
  const { t } = useTranslation();
  const { tenantId } = useAuth();
  const { timezone } = useGymConfig().config;
  const { canSeeMoney } = usePermissions();

  const trainers = async () => {
    const { data, error } = await supabase.from("trainers").select("id, first_name, last_name, email, phone, status, specialties, hourly_rate, rating").eq("tenant_id", tenantId ?? "").order("first_name").order("id");
    if (error) throw error;
    return data;
  };

  const reports: ExportReport[] = [
    {
      id: "trainers",
      name: t("exports.reports.trainers.name"),
      description: t("exports.reports.trainers.description"),
      load: async () =>
        (await trainers()).map((trainer) => ({
          [t("exports.columns.name")]: nameOf(trainer),
          [t("exports.columns.email")]: trainer.email,
          [t("exports.columns.phone")]: trainer.phone,
          [t("exports.columns.status")]: t(`exports.trainerStatus.${trainer.status}`),
          [t("exports.columns.specialties")]: (trainer.specialties ?? []).join(", "),
          ...(canSeeMoney ? { [t("exports.columns.hourlyRate")]: Number(trainer.hourly_rate) } : {}),
          // Nobody has rated them yet: blank rather than 0.
          [t("exports.columns.rating")]: Number(trainer.rating) > 0 ? Number(trainer.rating) : "",
        })),
    },
    ...(isPro
      ? [
          {
            id: "trainer-classes",
            name: t("exports.reports.trainerClasses.name"),
            description: t("exports.reports.trainerClasses.description"),
            dated: true,
            load: async ({ from, to }: DayRange) => {
              const noon = (day: string) => new Date(`${day}T12:00:00Z`);
              const [people, { classes, bookings }] = await Promise.all([
                trainers(),
                fetchClassActivity(tenantId ?? "", new Date(dayBoundary(noon(from), 0, timezone).startISO), new Date(dayBoundary(noon(to), 0, timezone).endExclusiveISO)),
              ]);
              const now = new Date();
              return people.map((trainer) => {
                const theirs = classes.filter((c) => c.trainer_id === trainer.id);
                const stats = classPeriodStats(theirs, bookings, now);
                return {
                  [t("exports.columns.name")]: nameOf(trainer),
                  [t("exports.columns.classesHeld")]: stats.held,
                  [t("exports.columns.classesToCome")]: theirs.length - stats.held - stats.cancelled,
                  [t("exports.columns.classesCancelled")]: stats.cancelled,
                  [t("exports.columns.booked")]: stats.places,
                  [t("exports.columns.came")]: stats.attendance,
                  [t("exports.columns.missed")]: stats.noShows,
                  [t("exports.columns.showUp")]: stats.places > 0 ? Math.round(stats.showUpRate) : "",
                };
              });
            },
          },
        ]
      : []),
  ];

  return <ExportModal isOpen={isOpen} onClose={onClose} title={t("trainers.exportForm.title")} subtitle={t("trainers.exportForm.subtitle")} reports={reports} />;
}
