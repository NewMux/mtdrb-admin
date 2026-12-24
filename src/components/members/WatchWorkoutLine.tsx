import { useTranslation } from "react-i18next";
import type { WatchWorkout } from "../../utils/watchWorkouts";
import { formatNumber } from "./goalFormat";

/**
 * One workout a watch or band recorded: what it was, its length, distance and energy, who
 * recorded it, and why it adds no workout when it doesn't. For the person's own log and, while
 * they share it, their gym's or coach's view.
 */
export default function WatchWorkoutLine({ workout: w, lead, muted }: { workout: WatchWorkout; lead?: string; muted: string }) {
  const { t, i18n } = useTranslation();
  const number = (value: number, digits = 0) => formatNumber(value, i18n.language, digits);
  const facts = [
    lead,
    t("watch.minutes", { count: w.minutes }),
    w.meters !== null && (w.meters >= 1000 ? t("watch.km", { value: number(w.meters / 1000, 1) }) : t("watch.meters", { value: number(w.meters) })),
    w.calories !== null && t("watch.kcal", { value: number(w.calories) }),
    // The app's own name for Apple Health; any other is a product's, the same in both languages.
    w.source && (w.source === "Apple Health" ? t("watch.appleHealth") : `\u2068${w.source}\u2069`),
  ].filter(Boolean);
  return (
    <>
      <p className="text-sm font-medium text-gray-900 dark:text-white">{t(`watch.kinds.${w.kind}`)}</p>
      <p className={muted}>{facts.join(" · ")}</p>
      {(w.sameSession || !w.counts) && <p className={muted}>{w.sameSession ? t("watch.sameSession") : t("watch.tooShort")}</p>}
    </>
  );
}
