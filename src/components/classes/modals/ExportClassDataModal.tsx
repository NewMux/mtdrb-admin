import { useTranslation } from "react-i18next";
import { useAuth } from "../../../contexts/AuthContext";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { supabase } from "../../../supabaseClient";
import { cameToClass, zonedDayHour } from "../../../utils/classStats";
import ExportModal from "../../ui/ExportModal";

interface ExportClassDataModalProps {
  isOpen: boolean;
  onClose: () => void;
  classId: string;
}

/** Everyone on one class: who they are, how to reach them and whether they came. */
const ExportClassDataModal = ({ isOpen, onClose, classId }: ExportClassDataModalProps) => {
  const { t } = useTranslation();
  const { tenantId } = useAuth();
  const { timezone } = useGymConfig().config;

  const load = async () => {
    if (!tenantId) return [];
    const [cls, bookings] = await Promise.all([
      supabase.from("classes").select("name, start_time").eq("id", classId).eq("tenant_id", tenantId).single(),
      supabase
        .from("class_bookings")
        .select("status, created_at, members(first_name, last_name, email, phone)")
        .eq("class_id", classId)
        .eq("tenant_id", tenantId)
        .order("created_at"),
    ]);
    if (cls.error) throw cls.error;
    if (bookings.error) throw bookings.error;
    return bookings.data.map(({ status, created_at, members: member }) => ({
      [t("exports.columns.name")]: `${member?.first_name ?? ""} ${member?.last_name ?? ""}`.trim(),
      [t("exports.columns.email")]: member?.email,
      [t("exports.columns.phone")]: member?.phone,
      [t("exports.columns.class")]: cls.data.name,
      [t("exports.columns.classDate")]: zonedDayHour(cls.data.start_time, timezone).day,
      [t("exports.columns.bookedOn")]: created_at ? zonedDayHour(created_at, timezone).day : "",
      [t("exports.columns.attendance")]: t(`exports.attendance.${cameToClass(status) ? "came" : status === "no_show" ? "missed" : status === "cancelled" ? "cancelled" : "booked"}`),
    }));
  };

  return (
    <ExportModal
      isOpen={isOpen}
      onClose={onClose}
      title={t("classes.exportClassData")}
      subtitle={t("classes.exportClassInformation")}
      reports={[{ id: "class-roster", name: t("exports.reports.roster.name"), description: t("exports.reports.roster.description"), load }]}
    />
  );
};
export default ExportClassDataModal;
