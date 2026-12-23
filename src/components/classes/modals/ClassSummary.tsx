import { useTranslation } from "react-i18next";
import type { SmartClass } from "../../../hooks/useSmartClassModal";
import { showDay } from "../../../utils/showDay";

/** Which class a window is about: its name, when it is and who gives it. */
export default function ClassSummary({ classData }: { classData: SmartClass }) {
  const { t, i18n } = useTranslation();
  return (
    <div className="rounded-xl bg-gray-50 p-4 text-start dark:bg-gray-700/50">
      <p className="font-semibold text-gray-900 dark:text-white">{classData.name}</p>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
        {[showDay(classData.date, i18n.language, "full"), `${classData.start_time}–${classData.end_time}`, classData.trainer_name || t("classes.noTrainer")].join(" · ")}
      </p>
    </div>
  );
}
