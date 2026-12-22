import i18n from "../../../i18n";
import React, { useState, useEffect } from "react";
import { m as motion } from "framer-motion";
import {
  FiDownload,
  FiFileText,
  FiUsers,
  FiCalendar,
  FiSettings,
  FiCheck,
} from "react-icons/fi";
import { SmartModal } from "../../ui/SmartModal";
import { useSmartClassModal } from "../../../hooks/useSmartClassModal";
import { SmartButton } from "../../ui/DesignSystem";
import { toast } from "react-hot-toast";
import { supabase } from "../../../supabaseClient";
import { useAuth } from "../../../contexts/AuthContext";
import { exportCSV, exportPDF, exportExcel } from "../../../utils/exportData";
import { useTranslation } from "react-i18next";
import type { Database } from "../../../types/supabase";

type MemberJoin = Pick<
  Database["public"]["Tables"]["members"]["Row"],
  "id" | "first_name" | "last_name" | "email" | "phone" | "status"
>;

type BookingRow = Database["public"]["Tables"]["class_bookings"]["Row"];

/** Who came, who did not, and who is not known yet: from the booking's own status. */
const attendanceLabel = (status: string | null): string =>
  status === "checked_in" || status === "completed" ? "Attended" : status === "no_show" ? "No Show" : status === "cancelled" ? "Cancelled" : "Booked";

type BookingWithMember = BookingRow & { member: MemberJoin | null };

// The exported rows differ per export option but are always a flat map of
// column-label -> primitive value, matching what exportCSV/exportExcel/
// exportPDF expect.
type ExportRow = Record<string, string | number>;

interface ExportOption {
  id: string;
  label: string;
  description: string;
  icon: React.ReactNode;
  format: "csv" | "pdf" | "excel";
  includes: string[];
}

interface ExportClassDataModalProps {
  isOpen: boolean;
  onClose: () => void;
  classId?: string;
  onSuccess?: () => void;
  isPro?: boolean;
}

const ExportClassDataModal: React.FC<ExportClassDataModalProps> = ({
  isOpen,
  onClose,
  classId,
  onSuccess,
  isPro = false,
}) => {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [selectedExport, setSelectedExport] = useState<string>("");
  const [exportProgress, setExportProgress] = useState(0);

  const { classData, fetchClass } = useSmartClassModal({
    classId: classId || "",
    isPro,
  });
  const { tenantId } = useAuth();

  // Load class data when modal opens
  useEffect(() => {
    if (isOpen && classId) {
      fetchClass();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, classId]);

  const exportOptions: ExportOption[] = [
    {
      id: "class-roster",
      label: t("classes.exportForm.roster"),
      description: t("classes.exportForm.rosterDesc"),
      icon: <FiUsers className="h-5 w-5" />,
      format: "csv",
      includes: [t("classes.exportForm.inc.names"), t("classes.exportForm.inc.contact"), t("classes.exportForm.inc.enrolled"), t("classes.exportForm.inc.status")],
    },
    {
      id: "attendance-report",
      label: t("classes.exportForm.attendance"),
      description: t("classes.exportForm.attendanceDesc"),
      icon: <FiCalendar className="h-5 w-5" />,
      format: "excel",
      includes: [t("classes.exportForm.inc.names"), t("classes.exportForm.inc.attendedOrNot"), t("classes.exportForm.inc.bookingDate")],
    },
    {
      id: "financial-summary",
      label: t("classes.exportForm.financial"),
      description: t("classes.exportForm.financialDesc"),
      icon: <FiFileText className="h-5 w-5" />,
      format: "pdf",
      includes: [t("classes.exportForm.inc.revenue"), t("classes.exportForm.inc.costs"), t("classes.exportForm.inc.profit"), t("classes.exportForm.inc.perMember")],
    },
    {
      id: "comprehensive-report",
      label: t("classes.exportForm.full"),
      description: t("classes.exportForm.fullDesc"),
      icon: <FiSettings className="h-5 w-5" />,
      format: "excel",
      includes: [
        t("classes.exportForm.inc.allBookings"),
        t("classes.exportForm.inc.contact"),
        t("classes.exportForm.inc.classDetails"),
        t("classes.exportForm.inc.prices"),
      ],
    },
  ];

  const handleExport = async () => {
    if (!selectedExport) {
      toast.error(i18n.t("toasts.pickExport"));
      return;
    }

    if (!tenantId) {
      toast.error(i18n.t("toasts.noTenant"));
      return;
    }

    setLoading(true);
    setExportProgress(0);

    try {
      const option = exportOptions.find((opt) => opt.id === selectedExport);
      if (!option) {
        throw new Error("Invalid export option");
      }

      // Simulate export progress
      const progressInterval = setInterval(() => {
        setExportProgress((prev) => {
          if (prev >= 90) {
            clearInterval(progressInterval);
            return 90;
          }
          return prev + 10;
        });
      }, 200);

      let exportData: ExportRow[] = [];
      let filename = `class-export-${new Date().toISOString().split("T")[0]}`;

      // Fetch data based on export type
      if (selectedExport === "class-roster" && classId) {
        // Fetch class roster with member details
        const { data: bookings, error: bookingsError } = await supabase
          .from("class_bookings")
          .select(
            `
            *,
            member:members(id, first_name, last_name, email, phone, status)
          `,
          )
          .eq("class_id", classId)
          .eq("tenant_id", tenantId);

        if (bookingsError) throw bookingsError;

        exportData = ((bookings as BookingWithMember[] | null) || []).map((booking) => ({
          "Member Name": booking.member
            ? `${booking.member.first_name || ""} ${booking.member.last_name || ""}`.trim()
            : "N/A",
          Email: booking.member?.email || "N/A",
          Phone: booking.member?.phone || "N/A",
          "Enrollment Date": booking.created_at
            ? new Date(booking.created_at).toLocaleDateString()
            : "N/A",
          Status: booking.status || "N/A",
        }));

        filename = `class-roster-${classId}`;
      } else if (selectedExport === "attendance-report" && classId) {
        // Fetch attendance data
        const { data: attendance, error: attendanceError } = await supabase
          .from("class_bookings")
          .select(
            `
            *,
            member:members(id, first_name, last_name)
          `,
          )
          .eq("class_id", classId)
          .eq("tenant_id", tenantId);

        if (attendanceError) throw attendanceError;

        exportData = ((attendance as BookingWithMember[] | null) || []).map((record) => ({
          "Member Name": record.member
            ? `${record.member.first_name || ""} ${record.member.last_name || ""}`.trim()
            : "N/A",
          "Class Date": classData?.date
            ? new Date(classData.date).toLocaleDateString()
            : "N/A",
          "Attendance Status": attendanceLabel(record.status),
          "Booking Date": record.created_at
            ? new Date(record.created_at).toLocaleDateString()
            : "N/A",
        }));

        filename = `attendance-report-${classId}`;
      } else if (selectedExport === "financial-summary" && classId) {
        // Fetch financial data
        const { data: bookings, error: bookingsError } = await supabase
          .from("class_bookings")
          .select("*")
          .eq("class_id", classId)
          .eq("tenant_id", tenantId);

        if (bookingsError) throw bookingsError;

        // The class's price for each place taken; a cancelled or missed booking takes none.
        const places = ((bookings as BookingRow[] | null) || []).filter((b) =>
          ["booked", "checked_in", "completed"].includes(b.status ?? ""),
        ).length;
        const totalRevenue = (classData?.price || 0) * places;
        const totalCost = (classData?.cost || 0) * places;

        exportData = [
          {
            "Class Name": classData?.name || "N/A",
            "Total Bookings": places,
            "Total Revenue": totalRevenue,
            "Total Costs": totalCost,
            "Profit": totalRevenue - totalCost,
            "Profit Margin": totalRevenue > 0
              ? `${((totalRevenue - totalCost) / totalRevenue * 100).toFixed(2)}%`
              : "0%",
            "Per Member Revenue": places
              ? (totalRevenue / places).toFixed(2)
              : "0",
          },
        ];

        filename = `financial-summary-${classId}`;
      } else if (selectedExport === "comprehensive-report" && classId) {
        // Comprehensive report with all data
        const [bookingsResult] = await Promise.all([
          supabase
            .from("class_bookings")
            .select(
              `
              *,
              member:members(id, first_name, last_name, email, phone, status)
            `,
            )
            .eq("class_id", classId)
            .eq("tenant_id", tenantId),
          supabase
            .from("class_bookings")
            .select("*")
            .eq("class_id", classId)
            .eq("tenant_id", tenantId),
        ]);

        if (bookingsResult.error) throw bookingsResult.error;

        exportData = ((bookingsResult.data as BookingWithMember[] | null) || []).map((booking) => ({
          "Member Name": booking.member
            ? `${booking.member.first_name || ""} ${booking.member.last_name || ""}`.trim()
            : "N/A",
          Email: booking.member?.email || "N/A",
          Phone: booking.member?.phone || "N/A",
          "Enrollment Date": booking.created_at
            ? new Date(booking.created_at).toLocaleDateString()
            : "N/A",
          Status: booking.status || "N/A",
          "Class Name": classData?.name || "N/A",
          "Class Date": classData?.date
            ? new Date(classData.date).toLocaleDateString()
            : "N/A",
          "Start Time": classData?.start_time || "N/A",
          "End Time": classData?.end_time || "N/A",
          Price: classData?.price || 0,
        }));

        filename = `comprehensive-report-${classId}`;
      }

      clearInterval(progressInterval);
      setExportProgress(100);

      // Export based on format
      if (option.format === "csv") {
        exportCSV(exportData, filename);
      } else if (option.format === "pdf") {
        await exportPDF(exportData, filename, option.label);
      } else if (option.format === "excel") {
        await exportExcel(exportData, filename, option.label);
      }

      toast.success(i18n.t("toasts.dataExported"));
      onSuccess?.();
      onClose();
    } catch (error) {
      console.error("Error exporting data:", error);
      toast.error(
        i18n.t("toasts.exportFailed", {
          message: error instanceof Error ? error.message : i18n.t("toasts.unknownError"),
        }),
      );
    } finally {
      setLoading(false);
      setExportProgress(0);
    }
  };

  const getSelectedExportOption = () => {
    return exportOptions.find((option) => option.id === selectedExport);
  };

  const isProFeature = (optionId: string) => {
    return optionId === "comprehensive-report";
  };

  return (
    <SmartModal
      isOpen={isOpen}
      onClose={onClose}
      title={t("classes.exportClassData")}
      subtitle={t("classes.exportClassInformation")}
      maxWidth="4xl"
      footer={
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2">
            {selectedExport && (
              <div className="flex items-center space-x-1 text-sm text-blue-600 dark:text-blue-400">
                <FiDownload className="h-4 w-4" />
                <span>{getSelectedExportOption()?.label}</span>
              </div>
            )}
          </div>
          <div className="flex items-center space-x-3">
            <SmartButton
              variant="secondary"
              onClick={onClose}
              disabled={loading}
            >
              {t("common.cancel")}
            </SmartButton>
            <SmartButton
              variant="primary"
              onClick={handleExport}
              loading={loading}
              disabled={loading || !selectedExport}
            >
              {loading ? t("classes.exportForm.exporting") : t("classes.exportForm.export")}
            </SmartButton>
          </div>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Class Info */}
        {classData && (
          <div className="p-4 bg-light-50 dark:bg-dark-700 rounded-xl border border-light-200 dark:border-dark-600">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-dark-900 dark:text-white">
                  {classData.name}
                </h3>
                <p className="text-sm text-light-600 dark:text-dark-400">
                  {new Date(classData.date).toLocaleDateString()} •{" "}
                  {classData.start_time} - {classData.end_time}
                </p>
              </div>
              <div className="text-right">
                <div className="text-sm text-light-600 dark:text-dark-400">
                  {t("classes.detailsView.tabs.members")}
                </div>
                <div className="text-lg font-semibold text-dark-900 dark:text-white">
                  {classData.enrolled_count}/{classData.capacity}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Export Options */}
        <div className="space-y-4">
          <h3 className="text-sm font-semibold text-dark-900 dark:text-white">
            {t("classes.exportForm.selectType")}
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {exportOptions.map((option, index) => {
              const isSelected = selectedExport === option.id;
              const isProOnly = isProFeature(option.id);

              return (
                <motion.div
                  key={option.id}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: index * 0.1 }}
                  className={`p-4 border rounded-xl transition-all duration-200 cursor-pointer ${
                    isSelected
                      ? "border-brand-500 bg-brand-50 dark:bg-brand-900/20"
                      : "border-light-200 dark:border-dark-600 bg-light-50 dark:bg-dark-700 hover:border-brand-300"
                  } ${!isPro && isProOnly ? "opacity-50" : ""}`}
                  onClick={() =>
                    !isProOnly || isPro ? setSelectedExport(option.id) : null
                  }
                >
                  <div className="flex items-start space-x-3">
                    <div className="flex-1">
                      <div className="flex items-center space-x-2">
                        <h4 className="text-sm font-semibold text-dark-900 dark:text-white">
                          {option.label}
                        </h4>
                        {isProOnly && (
                          <span className="text-xs bg-purple-100 text-purple-800 px-2 py-1 rounded-full">
                            {t("classes.exportForm.pro")}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-light-600 dark:text-dark-400 mt-1">
                        {option.description}
                      </p>
                      <div className="mt-2">
                        <div className="text-xs text-light-600 dark:text-dark-400 mb-1">
                          {t("classes.exportForm.includes")}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {option.includes.map((item, idx) => (
                            <span
                              key={idx}
                              className="text-xs bg-blue-100 text-blue-800 px-2 py-1 rounded-full"
                            >
                              {item}
                            </span>
                          ))}
                        </div>
                      </div>
                      <div className="mt-2 text-xs text-light-600 dark:text-dark-400">
                        {t("classes.exportForm.format", { format: option.format.toUpperCase() })}
                      </div>
                    </div>
                    {isSelected && (
                      <FiCheck className="h-5 w-5 text-brand-600" />
                    )}
                  </div>

                  {!isPro && isProOnly && (
                    <div className="mt-2 text-xs text-purple-600 dark:text-purple-400">
                      {t("classes.exportForm.proOnly")}
                    </div>
                  )}
                </motion.div>
              );
            })}
          </div>
        </div>

        {/* Export Filters */}
        {/* Export Progress */}
        {loading && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="p-4 bg-blue-50 dark:bg-blue-900/10 border border-blue-200 dark:border-blue-800 rounded-xl"
          >
            <div className="flex items-center space-x-3">
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-600"></div>
              <div className="flex-1">
                <div className="text-sm font-medium text-blue-900 dark:text-blue-100">
                  {t("classes.exportForm.exportingData")}
                </div>
                <div className="w-full bg-blue-200 rounded-full h-2 mt-2">
                  <div
                    className="bg-blue-600 h-2 rounded-full transition-all duration-300"
                    style={{ width: `${exportProgress}%` }}
                  ></div>
                </div>
                <div className="text-xs text-blue-700 dark:text-blue-300 mt-1">
                  {t("classes.exportForm.progress", { percent: exportProgress })}
                </div>
              </div>
            </div>
          </motion.div>
        )}

      </div>
    </SmartModal>
  );
};

export default ExportClassDataModal;
