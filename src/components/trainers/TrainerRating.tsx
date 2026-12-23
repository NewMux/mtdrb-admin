import { FiStar } from "react-icons/fi";
import { useTranslation } from "react-i18next";

/** The rating the business gave a trainer, or that it has not given one. */
export function TrainerRating({ rating }: { rating: number | null }) {
  const { t } = useTranslation();
  if (rating === null) return <span className="text-sm text-gray-500 dark:text-gray-400">{t("trainers.notRated")}</span>;
  return (
    <span className="flex items-center gap-2">
      <span aria-hidden="true" className="flex items-center gap-1">
        {Array.from({ length: 5 }, (_, i) => (
          <FiStar
            key={i}
            className={`w-4 h-4 ${
              i < Math.floor(rating)
                ? "text-yellow-400 fill-current"
                : i < rating
                  ? "text-yellow-400 fill-current opacity-50"
                  : "text-gray-300 dark:text-gray-600"
            }`}
          />
        ))}
      </span>
      <span className="text-sm text-gray-600 dark:text-gray-400">{rating}</span>
    </span>
  );
}
