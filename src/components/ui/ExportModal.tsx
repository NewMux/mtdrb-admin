import { useId, useState } from "react";
import { toast } from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { FiDownload } from "react-icons/fi";
import { useGymConfig } from "../../contexts/gym-config-context";
import { CALENDAR_PERIODS, calendarPeriod, type CalendarPeriod } from "../../utils/calendarPeriods";
import { exportRows, type ExportFormat, type ExportRow } from "../../utils/exportData";
import type { DayRange } from "../../utils/invoiceDays";
import { toZonedDateString } from "../../utils/periodBoundaries";
import { SmartButton } from "./DesignSystem";
import { UnifiedModal } from "./UnifiedModal";

export interface ExportReport {
  id: string;
  name: string;
  description: string;
  /** The rows depend on a period, so one is asked for. */
  dated?: boolean;
  load: (days: DayRange, today: string) => Promise<ExportRow[]>;
}
interface ExportModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  reports: ExportReport[];
}

const FORMATS: ExportFormat[] = ["excel", "csv", "print"];
const SELECT = "w-full rounded-lg border border-gray-300 bg-white py-2 pe-9 ps-3 text-sm text-gray-900 focus:border-blue-500 focus:ring-2 focus:ring-blue-500 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100";

/** Choose a report, a period when it has one and a format, and get the file. */
export default function ExportModal({ isOpen, onClose, title, subtitle, reports }: ExportModalProps) {
  const { t } = useTranslation();
  const group = useId();
  const { timezone } = useGymConfig().config;
  const [chosen, setChosen] = useState(reports[0]?.id ?? "");
  const [period, setPeriod] = useState<CalendarPeriod>("thisMonth");
  const [format, setFormat] = useState<ExportFormat>("excel");
  const [busy, setBusy] = useState(false);
  const report = reports.find((r) => r.id === chosen);

  const run = async () => {
    if (!report) return;
    setBusy(true);
    try {
      const today = toZonedDateString(new Date(), timezone);
      const days = calendarPeriod(period, today);
      const rows = await report.load(days, today);
      if (rows.length === 0) {
        toast.error(t("exports.empty"));
        return;
      }
      await exportRows(format, rows, `${report.id}-${report.dated ? `${days.from}-${days.to}` : today}`, report.name);
      if (format !== "print") toast.success(t("exports.done"));
      onClose();
    } catch (error) {
      console.error("Export failed:", error);
      toast.error(t("exports.failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={() => !busy && onClose()}
      title={title}
      subtitle={subtitle}
      maxWidth="lg"
      footer={
        <>
          <SmartButton variant="secondary" onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </SmartButton>
          <SmartButton variant="primary" icon={<FiDownload size={16} />} onClick={() => void run()} loading={busy} disabled={!report}>
            {t(format === "print" ? "exports.print" : "exports.download")}
          </SmartButton>
        </>
      }
    >
      <div className="space-y-6 text-start">
        {reports.length > 1 && (
          <fieldset className="space-y-2">
            <legend className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">{t("exports.report")}</legend>
            {reports.map((r) => (
              <label key={r.id} className="flex cursor-pointer items-start gap-3 rounded-lg border border-gray-200 p-3 hover:border-gray-300 dark:border-gray-600">
                <input type="radio" name={group} checked={chosen === r.id} onChange={() => setChosen(r.id)} className="mt-1 text-blue-600 focus:ring-blue-500" />
                <span>
                  <span className="block text-sm font-medium text-gray-900 dark:text-white">{r.name}</span>
                  <span className="block text-sm text-gray-600 dark:text-gray-400">{r.description}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {report?.dated && (
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
              <span className="mb-1 block">{t("exports.period")}</span>
              <select value={period} onChange={(e) => setPeriod(e.target.value as CalendarPeriod)} className={SELECT}>
                {CALENDAR_PERIODS.map((id) => (
                  <option key={id} value={id}>
                    {t(`billing.vatPage.periods.${id}`)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
            <span className="mb-1 block">{t("exports.format")}</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)} className={SELECT}>
              {FORMATS.map((id) => (
                <option key={id} value={id}>
                  {t(`exports.formats.${id}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {reports.length === 1 && <p className="text-sm text-gray-600 dark:text-gray-400">{reports[0].description}</p>}
      </div>
    </UnifiedModal>
  );
}
