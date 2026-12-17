import React from "react";
import { m as motion } from "framer-motion";
import { useTranslation } from "react-i18next";
import {
  FiAlertTriangle,
  FiTrendingUp,
  FiUsers,
  FiDollarSign,
  FiZap,
  FiArrowRight,
} from "react-icons/fi";

export interface SmartInsightCard {
  id: string;
  title: string;
  description: string;
  priority: "high" | "medium" | "low";
  category: "revenue" | "members" | "operations";
  impact?: string;
  /** The translated label of what the button opens; no button when absent. */
  actionLabel?: string;
  /** The insight's stored action, handed back on click. */
  action?: string;
}

interface SmartInsightCardsProps {
  insights: SmartInsightCard[];
  onActionClick: (insight: SmartInsightCard) => void;
}

const PRIORITY_STYLE: Record<SmartInsightCard["priority"], string> = {
  high: "border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-900/20",
  medium: "border-yellow-200 bg-yellow-50 dark:border-yellow-800 dark:bg-yellow-900/20",
  low: "border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-900/20",
};

const PRIORITY_ICON = {
  high: FiAlertTriangle,
  medium: FiTrendingUp,
  low: FiZap,
} as const;

const CATEGORY_ICON = {
  revenue: FiDollarSign,
  members: FiUsers,
  operations: FiZap,
} as const;

export default function SmartInsightCards({ insights, onActionClick }: SmartInsightCardsProps) {
  const { t } = useTranslation();

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-4">
      <h3 className="text-base font-semibold text-gray-900 dark:text-white text-start">
        {t("analytics.insightCards.title")}
      </h3>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {insights.map((insight) => {
          const PriorityIcon = PRIORITY_ICON[insight.priority];
          const CategoryIcon = CATEGORY_ICON[insight.category];

          return (
            <div
              key={insight.id}
              className={`rounded-2xl p-6 border ${PRIORITY_STYLE[insight.priority]}`}
            >
              <div className="flex items-start gap-3 mb-4">
                <div className="flex-1 text-start">
                  <h4 className="font-semibold text-gray-900 dark:text-white">{insight.title}</h4>
                  {insight.description && (
                    <p className="text-sm text-gray-700 dark:text-gray-300 mt-2">{insight.description}</p>
                  )}
                  {insight.impact && (
                    <p className="text-sm text-gray-700 dark:text-gray-300 mt-2">
                      {t("analytics.insightCards.impact", { impact: insight.impact })}
                    </p>
                  )}
                </div>
                <PriorityIcon
                  aria-label={t(`analytics.insightCards.priority.${insight.priority}`)}
                  role="img"
                  className={`w-5 h-5 flex-shrink-0 ${
                    insight.priority === "high"
                      ? "text-red-600 dark:text-red-400"
                      : insight.priority === "medium"
                        ? "text-yellow-700 dark:text-yellow-400"
                        : "text-green-700 dark:text-green-400"
                  }`}
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm text-gray-600 dark:text-gray-400">
                  <CategoryIcon className="w-4 h-4" aria-hidden="true" />
                  <span>{t(`analytics.insightCards.categories.${insight.category}`)}</span>
                </div>
                {insight.actionLabel && (
                  <button
                    type="button"
                    onClick={() => onActionClick(insight)}
                    className="btn btn-primary text-sm"
                  >
                    <span>{insight.actionLabel}</span>
                    <FiArrowRight className="w-3 h-3 rtl:rotate-180" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </motion.div>
  );
}
