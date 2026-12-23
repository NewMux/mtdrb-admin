import i18n from "../../../i18n";
import * as React from "react";
import { useTranslation } from "react-i18next";
import {
  FiDownload,
  FiFileText,
  FiCalendar,
  FiUsers,
  FiX,
} from "react-icons/fi";
import { toast } from "react-hot-toast";
import { supabase } from "../../../supabaseClient";
import { useAuth } from "../../../contexts/AuthContext";
import { exportCSV, exportPDF, exportExcel } from "../../../utils/exportData";
import ColorfulModalUI from "../../ui/ColorfulModalUI";
import { SmartButton } from "../../ui/DesignSystem";

interface ExportTrainerDataModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  isPro?: boolean;
}

interface ExportOption {
  id: string;
  name: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  format: "csv" | "xlsx" | "pdf";
}

interface ClassExportRecord {
  id: string;
  name?: string;
  start_time?: string;
  end_time?: string;
  status?: string;
  price?: number;
}

interface BookingExportRecord {
  id: string;
  class_id: string;
  status?: string;
}

type ExportRow = Record<string, string | number>;

const exportOptions: ExportOption[] = [
  {
    id: "all-trainers",
    name: "trainers.exportForm.options.all",
    description: "trainers.exportForm.options.allDesc",
    icon: FiUsers,
    format: "csv",
  },
  {
    id: "trainer-performance",
    name: "trainers.exportForm.options.performance",
    description: "trainers.exportForm.options.performanceDesc",
    icon: FiFileText,
    format: "xlsx",
  },
  {
    id: "trainer-schedule",
    name: "trainers.exportForm.options.schedule",
    description: "trainers.exportForm.options.scheduleDesc",
    icon: FiCalendar,
    format: "csv",
  },
  {
    id: "trainer-analytics",
    name: "trainers.exportForm.options.analytics",
    description: "trainers.exportForm.options.analyticsDesc",
    icon: FiFileText,
    format: "pdf",
  },
];

export default function ExportTrainerDataModal({
  isOpen,
  onClose,
  onSuccess,
  isPro = false,
}: ExportTrainerDataModalProps) {
  const { tenantId } = useAuth();
  const { t } = useTranslation();
  const [selectedOptions, setSelectedOptions] = React.useState<string[]>([
    "all-trainers",
  ]);
  const [dateRange, setDateRange] = React.useState("last-30-days");
  const [loading, setLoading] = React.useState(false);

  const handleToggleOption = (optionId: string) => {
    setSelectedOptions((prev) =>
      prev.includes(optionId)
        ? prev.filter((id) => id !== optionId)
        : [...prev, optionId],
    );
  };

  const handleSelectAll = () => {
    setSelectedOptions(exportOptions.filter((opt) => opt.id !== "trainer-analytics" || isPro).map((opt) => opt.id));
  };

  const handleDeselectAll = () => {
    setSelectedOptions([]);
  };

  const handleExport = async () => {
    if (selectedOptions.length === 0) {
      toast.error(i18n.t("toasts.pickExportOption"));
      return;
    }

    if (!tenantId) {
      toast.error(i18n.t("toasts.noTenant"));
      return;
    }

    setLoading(true);

    try {
      // Calculate date range
      const now = new Date();
      let startDate: Date;
      switch (dateRange) {
        case "last-7-days":
          startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
          break;
        case "last-30-days":
          startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
          break;
        case "last-90-days":
          startDate = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
          break;
        case "this-year":
          startDate = new Date(now.getFullYear(), 0, 1);
          break;
        default:
          startDate = new Date(0);
      }

      // Fetch trainers
      const { data: trainers, error: trainersError } = await supabase
        .from("trainers")
        .select("*")
        .eq("tenant_id", tenantId)
        .order("created_at", { ascending: false });

      if (trainersError) throw trainersError;

      // Export each selected option
      for (const optionId of selectedOptions) {
        const option = exportOptions.find((opt) => opt.id === optionId);
        if (!option) continue;

        let exportData: ExportRow[] = [];
        const filename = `${option.id}-${new Date().toISOString().split("T")[0]}`;

        if (optionId === "all-trainers") {
          exportData = (trainers || []).map((trainer) => ({
            "First Name": trainer.first_name || "",
            "Last Name": trainer.last_name || "",
            Email: trainer.email || "",
            Phone: trainer.phone || "",
            Status: trainer.status || "active",
            "Specialties": (trainer.specialties ?? []).join(", "),
            "Hourly Rate": trainer.hourly_rate || 0,
            "Added On": trainer.created_at
              ? trainer.created_at.slice(0, 10)
              : "",
          }));
        } else if (optionId === "trainer-performance") {
          // Fetch performance data for each trainer
          const trainersWithPerformance = await Promise.all(
            (trainers || []).map(async (trainer) => {
              const { data: classes } = await supabase
                .from("classes")
                .select("id, price")
                .eq("trainer_id", trainer.id)
                .eq("tenant_id", tenantId)
                .gte("start_time", startDate.toISOString())
                .lte("start_time", now.toISOString())
                .neq("status", "cancelled");

              const classIds = (classes || []).map((c) => c.id);
              const { data: bookings } = classIds.length
                ? await supabase
                    .from("class_bookings")
                    .select("id, class_id, status")
                    .in("class_id", classIds)
                    .eq("tenant_id", tenantId)
                : { data: [] as BookingExportRecord[] };

              const classPrices = new Map(
                ((classes || []) as ClassExportRecord[]).map((c) => [c.id, c.price || 0]),
              );
              const totalRevenue = ((bookings || []) as BookingExportRecord[]).reduce(
                (sum: number, b) =>
                  b.status === "cancelled" ? sum : sum + (classPrices.get(b.class_id) || 0),
                0,
              );

              return {
                "Trainer Name": `${trainer.first_name || ""} ${trainer.last_name || ""}`.trim() || trainer.email || "",
                Email: trainer.email || "",
                "Total Classes": classes?.length || 0,
                "Total Bookings": ((bookings || []) as BookingExportRecord[]).filter((b) => b.status !== "cancelled").length,
                "Value of Bookings": totalRevenue,
                "Rating": trainer.rating ?? "",
                Status: trainer.status || "active",
              };
            }),
          );

          exportData = trainersWithPerformance;
        } else if (optionId === "trainer-schedule") {
          // Fetch schedule data
          const trainersWithSchedule = await Promise.all(
            (trainers || []).map(async (trainer) => {
              const { data: classes } = await supabase
                .from("classes")
                .select("id, name, start_time, end_time, status")
                .eq("trainer_id", trainer.id)
                .eq("tenant_id", tenantId)
                .gte("start_time", startDate.toISOString())
                .order("start_time", { ascending: true });

              const { data: schedule } = await supabase
                .from("trainer_schedule")
                .select("day_of_week, start_time, end_time, is_available, specific_date")
                .eq("trainer_id", trainer.id)
                .eq("tenant_id", tenantId)
                .order("day_of_week", { ascending: true });

              const availableSlots = (schedule || []).filter((slot) => slot.is_available !== false);
              const availability = availableSlots.length
                ? t("trainers.exportForm.slots", { count: availableSlots.length })
                : t("trainers.exportForm.notConfigured");

              return {
                "Trainer Name": `${trainer.first_name || ""} ${trainer.last_name || ""}`.trim() || trainer.email || "",
                Email: trainer.email || "",
                "Total Classes": classes?.length || 0,
                "Upcoming Classes": ((classes || []) as ClassExportRecord[]).filter(
                  (c) => c.status === "scheduled" || c.status === "active",
                ).length,
                "Completed Classes": ((classes || []) as ClassExportRecord[]).filter(
                  (c) => c.status === "completed",
                ).length,
                Availability: availability,
              };
            }),
          );

          exportData = trainersWithSchedule;
        } else if (optionId === "trainer-analytics" && isPro) {
          // Comprehensive analytics (Pro only)
          const trainersWithAnalytics = await Promise.all(
            (trainers || []).map(async (trainer) => {
              const { data: classes } = await supabase
                .from("classes")
                .select("id, name, start_time, end_time, price")
                .eq("trainer_id", trainer.id)
                .eq("tenant_id", tenantId)
                .gte("start_time", startDate.toISOString())
                .lte("start_time", now.toISOString())
                .neq("status", "cancelled");

              const classIds = (classes || []).map((c) => c.id);
              const { data: bookings } = classIds.length
                ? await supabase
                    .from("class_bookings")
                    .select("id, class_id, status")
                    .in("class_id", classIds)
                    .eq("tenant_id", tenantId)
                : { data: [] as BookingExportRecord[] };

              const classPrices = new Map(
                ((classes || []) as ClassExportRecord[]).map((c) => [c.id, c.price || 0]),
              );
              const typedBookings = (bookings || []) as BookingExportRecord[];
              const activeBookings = typedBookings.filter((b) => b.status !== "cancelled");
              const totalRevenue = activeBookings.reduce(
                (sum: number, b) => sum + (classPrices.get(b.class_id) || 0),
                0,
              );
              const attendanceRate =
                activeBookings.length > 0
                  ? ((activeBookings.filter((b) =>
                      b.status === "completed" || b.status === "checked_in",
                    ).length /
                      activeBookings.length) *
                      100).toFixed(2)
                  : "0";

              return {
                "Trainer Name": `${trainer.first_name || ""} ${trainer.last_name || ""}`.trim() || trainer.email || "",
                Email: trainer.email || "",
                "Total Classes": classes?.length || 0,
                "Total Bookings": ((bookings || []) as BookingExportRecord[]).filter((b) => b.status !== "cancelled").length,
                "Value of Bookings": totalRevenue,
                "Attendance Rate": `${attendanceRate}%`,
                "Rating": trainer.rating ?? "",
                Status: trainer.status || "active",
                "Specialties": (trainer.specialties ?? []).join(", "),
              };
            }),
          );

          exportData = trainersWithAnalytics;
        }

        // Export based on format
        if (option.format === "csv") {
          exportCSV(exportData, filename);
        } else if (option.format === "xlsx") {
          await exportExcel(exportData, filename, t(option.name));
        } else if (option.format === "pdf") {
          await exportPDF(exportData, filename, t(option.name));
        }
      }

      toast.success(
        i18n.t("toasts.exportCompleted", { count: selectedOptions.length }),
      );
      onSuccess?.();
      onClose();
    } catch (error) {
      console.error("Export failed:", error);
      toast.error(
        i18n.t("toasts.exportFailed", {
          message: error instanceof Error ? error.message : i18n.t("toasts.unknownError"),
        }),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleClose = () => {
    if (loading) return;
    onClose();
  };

  return (
    <ColorfulModalUI
      open={isOpen}
      onClose={handleClose}
      title={t("trainers.exportForm.title")}
      subtitle={t("trainers.exportForm.subtitle")}
    >
      <div className="space-y-6">
        {/* Date Range Selection */}
        <div>
          <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4">
            {t("classes.exportForm.dateRange")}
          </h3>
          <select
            aria-label={t("classes.exportForm.dateRange")}
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value)}
            className="w-full ps-3 pe-9 py-2 border border-gray-300 rounded-lg bg-white text-gray-900 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
          >
            <option value="last-7-days">{t("trainers.exportForm.ranges.last-7-days")}</option>
            <option value="last-30-days">{t("trainers.exportForm.ranges.last-30-days")}</option>
            <option value="last-90-days">{t("trainers.exportForm.ranges.last-90-days")}</option>
            <option value="this-year">{t("trainers.exportForm.ranges.this-year")}</option>
            <option value="all-time">{t("trainers.exportForm.ranges.all-time")}</option>
          </select>
        </div>

        {/* Export Options */}
        <div>
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("classes.exportForm.options")}
            </h3>
            <div className="flex items-center gap-2">
              <button
                onClick={handleSelectAll}
                className="text-sm text-blue-600 hover:text-blue-700 font-medium dark:text-blue-400"
              >
                {t("trainers.exportForm.selectAll")}
              </button>
              <span className="text-gray-500">|</span>
              <button
                onClick={handleDeselectAll}
                className="text-sm text-gray-600 hover:text-gray-700 font-medium dark:text-gray-400"
              >
                {t("trainers.exportForm.deselectAll")}
              </button>
            </div>
          </div>

          <div className="space-y-3">
            {exportOptions.map((option) => (
              <label
                key={option.id}
                className={`flex items-center gap-3 p-4 text-start rounded-lg border-2 cursor-pointer transition-all ${
                  selectedOptions.includes(option.id)
                    ? "border-blue-500 bg-blue-50 dark:bg-blue-900/20"
                    : "border-gray-200 hover:border-gray-300 dark:border-gray-600"
                }`}
              >
                <input
                  type="checkbox"
                  checked={selectedOptions.includes(option.id)}
                  disabled={option.id === "trainer-analytics" && !isPro}
                  onChange={() => handleToggleOption(option.id)}
                  className="w-4 h-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                />
                <div className="flex items-center gap-3 flex-1">
                  <option.icon className="text-gray-500 w-5 h-5" />
                  <div className="flex-1">
                    <span className="block font-medium text-gray-900 dark:text-white">{t(option.name)}</span>
                    <span className="block text-sm text-gray-600 dark:text-gray-400">{t(option.description)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-gray-100 text-gray-800">
                    {option.format.toUpperCase()}
                  </span>
                  {option.id === "trainer-analytics" && !isPro && (
                    <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-yellow-100 text-yellow-800">
                      {t("classes.exportForm.pro")}
                    </span>
                  )}
                </div>
              </label>
            ))}
          </div>
        </div>

        {/* Export Summary */}
        {selectedOptions.length > 0 && (
          <div className="bg-green-50 rounded-lg p-4 text-start dark:bg-green-900/20">
            <h4 className="font-medium text-green-900 mb-2 dark:text-green-200">{t("trainers.exportForm.summary")}</h4>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <span className="text-green-700 dark:text-green-300">{t("trainers.exportForm.selected")}</span>
                <span className="font-medium text-green-900 ms-2 dark:text-green-100">
                  {selectedOptions.length}
                </span>
              </div>
              <div>
                <span className="text-green-700 dark:text-green-300">{t("trainers.exportForm.rangeLabel")}</span>
                <span className="font-medium text-green-900 ms-2 dark:text-green-100">
                  {t(`trainers.exportForm.ranges.${dateRange}`)}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="flex items-center justify-end gap-3 mt-8 pt-6 border-t border-gray-200 dark:border-gray-700">
        <SmartButton
          variant="secondary"
          size="sm"
          onClick={handleClose}
          disabled={loading}
        >
          <FiX className="h-4 w-4 me-2" />
          {t("common.cancel")}
        </SmartButton>

        <SmartButton
          variant="primary"
          size="sm"
          onClick={handleExport}
          loading={loading}
        >
          <FiDownload className="h-4 w-4 me-2" />
          {loading ? t("classes.exportForm.exporting") : t("classes.exportForm.export")}
        </SmartButton>
      </div>
    </ColorfulModalUI>
  );
}
