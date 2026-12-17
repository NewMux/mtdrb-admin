import React, { useState } from "react";
import { m as motion } from "framer-motion";
import { useNavigate } from "react-router-dom";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";
import {
  FiTrendingUp,
  FiBarChart,
  FiPieChart,
  FiUsers,
} from "react-icons/fi";
import { SmartButton } from "../ui/DesignSystem";
import { useRTL } from "../../hooks/useRTL";
import { useTranslation } from "react-i18next";
import { useGymConfig } from "../../contexts/gym-config-context";
import { formatMoney } from "../../utils/formatMoney";

/** Amounts in the business's own currency (they were shown in dollars). */
function useMoney() {
  const { i18n } = useTranslation();
  const { config } = useGymConfig();
  return (amount: number) => formatMoney(amount, config.currency, i18n.language);
}

const CHART_COLORS = ["#3B82F6", "#10B981", "#F59E0B", "#8B5CF6", "#EF4444", "#06B6D4"];

type ActiveTab = "overview" | "breakdown" | "products";

interface RevenueData {
  period: string;
  revenue: number;
  change: number;
}

interface RevenueBreakdown {
  category: string;
  amount: number;
  percentage: number;
  color: string;
}

interface ChartPreviewItem {
  period?: string;
  category?: string;
  name?: string;
  revenue?: number;
  amount?: number;
  units?: number;
}

interface RevenueOverviewProps {
  timeSeriesData: RevenueData[];
  membershipRevenue: RevenueBreakdown[];
  paymentMethodRevenue: RevenueBreakdown[];
  sourceRevenue: RevenueBreakdown[];
  topProducts: { name: string; revenue: number; units: number }[];
  vatSummary: {
    total: number;
    collected: number;
    refunded: number;
    net: number;
  };
}

const ChartPlaceholder = ({
  title,
  icon,
  data,
  type = "line",
}: {
  title: string;
  icon: React.ReactNode;
  data: ChartPreviewItem[];
  type?: "line" | "bar" | "pie";
}) => {
  const { t } = useTranslation();
  const money = useMoney();
  if (!data || !Array.isArray(data)) {
    return (
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className=" [&_svg]:w-4 [&_svg]:h-4">{icon}</div>
            <div>
              <h3 className="text-base font-semibold text-gray-900 dark:text-white">{title}</h3>
              <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.revenueView.loading")}</p>
            </div>
          </div>
        </div>

        <div className="h-64 bg-gray-50 dark:bg-gray-700/50 rounded-lg flex items-center justify-center">
          <div className="text-center">
            <p className="text-gray-500 dark:text-gray-400 text-sm">
              {t("analytics.revenueView.noData")}
            </p>
          </div>
        </div>
      </div>
    );
  }

  const chartData = data.map((item, index) => ({
    label: item.period || item.category || item.name || `#${index + 1}`,
    value: item.revenue ?? item.amount ?? item.units ?? 0,
    color: (item as RevenueBreakdown).color || CHART_COLORS[index % CHART_COLORS.length],
  }));

  return (
    <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className=" [&_svg]:w-4 [&_svg]:h-4">{icon}</div>
          <div>
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">{title}</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.revenueView.dataPoints", { count: data.length })}</p>
          </div>
        </div>
      </div>

      <div className="h-64">
        {chartData.length === 0 ? (
          <div className="h-full bg-gray-50 dark:bg-gray-700/50 rounded-lg flex items-center justify-center">
            <p className="text-gray-500 dark:text-gray-400 text-sm">{t("analytics.revenueView.noData")}</p>
          </div>
        ) : type === "line" ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="label" />
              <YAxis />
              <Tooltip formatter={(value: number) => money(value)} />
              <Line type="monotone" dataKey="value" stroke="#3B82F6" strokeWidth={2} dot={{ r: 3 }} />
            </LineChart>
          </ResponsiveContainer>
        ) : type === "bar" ? (
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="label" />
              <YAxis />
              <Tooltip formatter={(value: number) => money(value)} />
              <Bar dataKey="value" radius={[4, 4, 0, 0]}>
                {chartData.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={chartData}
                cx="50%"
                cy="50%"
                outerRadius={80}
                dataKey="value"
                nameKey="label"
                label={({ label, value }: { label: string; value: number }) => `${label}: ${money(value)}`}
              >
                {chartData.map((entry, index) => (
                  <Cell key={`cell-${index}`} fill={entry.color} />
                ))}
              </Pie>
              <Tooltip formatter={(value: number) => money(value)} />
            </PieChart>
          </ResponsiveContainer>
        )}
      </div>

      {data.length > 0 && (
        <div className="mt-4 space-y-2">
          {data.slice(0, 3).map((item, index) => (
            <div
              key={index}
              className="flex items-center justify-between text-sm"
            >
              <span className="text-gray-600 dark:text-gray-400">
                {item.period || item.category || item.name}
              </span>
              <span className="font-medium text-gray-900 dark:text-white">
                {typeof item.revenue === "number"
                  ? money(item.revenue)
                  : typeof item.amount === "number"
                    ? money(item.amount)
                    : typeof item.units === "number"
                      ? t("analytics.revenueView.units", { count: item.units })
                      : ""}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const VATSummaryCard = ({
  vatSummary,
}: {
  vatSummary: RevenueOverviewProps["vatSummary"];
}) => {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const money = useMoney();
  const handleGenerateVATReport = () => {
    navigate("/dashboard/billing");
  };
  if (!vatSummary || typeof vatSummary !== "object") {
    return (
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
        <div className="flex items-center gap-3 mb-6">
          <div className=" [&_svg]:w-4 [&_svg]:h-4">
            <FiPieChart className="w-6 h-6 text-green-600 dark:text-green-400" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">{t("analytics.revenueView.vatSummary")}</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              {t("analytics.revenueView.vatSubtitle")}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div className="text-center p-4 bg-gray-50 dark:bg-gray-700/50 rounded-lg">
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.revenueView.totalRevenue")}</p>
            <div className="w-20 h-6 bg-gray-200 dark:bg-gray-600 rounded mx-auto mt-2"></div>
          </div>
          <div className="text-center p-4 bg-green-50 dark:bg-green-900/20 rounded-lg">
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.revenueView.vatCollected")}</p>
            <div className="w-16 h-6 bg-gray-200 dark:bg-gray-600 rounded mx-auto mt-2"></div>
          </div>
          <div className="text-center p-4 bg-red-50 dark:bg-red-900/20 rounded-lg">
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.revenueView.vatRefunded")}</p>
            <div className="w-16 h-6 bg-gray-200 dark:bg-gray-600 rounded mx-auto mt-2"></div>
          </div>
          <div className="text-center p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg">
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.revenueView.netVat")}</p>
            <div className="w-16 h-6 bg-gray-200 dark:bg-gray-600 rounded mx-auto mt-2"></div>
          </div>
        </div>

        <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700">
          <SmartButton
            onClick={handleGenerateVATReport}
            variant="primary"
            size="sm"
            className="w-full"
          >
            {t("analytics.revenueView.vatReport")}
          </SmartButton>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
      <div className="flex items-center gap-3 mb-6">
        <div className=" [&_svg]:w-4 [&_svg]:h-4">
          <FiPieChart className="w-6 h-6 text-green-600 dark:text-green-400" />
        </div>
        <div>
          <h3 className="text-base font-semibold text-gray-900 dark:text-white">{t("analytics.revenueView.vatSummary")}</h3>
          <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.revenueView.vatSubtitle")}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="text-center p-4 bg-gray-50 dark:bg-gray-700/50 rounded-lg">
          <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.revenueView.totalRevenue")}</p>
          <p className="text-xl font-bold text-gray-900 dark:text-white">
            {money(vatSummary.total)}
          </p>
        </div>
        <div className="text-center p-4 bg-green-50 dark:bg-green-900/20 rounded-lg">
          <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.revenueView.vatCollected")}</p>
          <p className="text-xl font-bold text-green-600 dark:text-green-400">
            {money(vatSummary.collected)}
          </p>
        </div>
        <div className="text-center p-4 bg-red-50 dark:bg-red-900/20 rounded-lg">
          <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.revenueView.vatRefunded")}</p>
          <p className="text-xl font-bold text-red-600 dark:text-red-400">
            {money(vatSummary.refunded)}
          </p>
        </div>
        <div className="text-center p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg">
          <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.revenueView.netVat")}</p>
          <p className="text-xl font-bold text-blue-600 dark:text-blue-400">
            {money(vatSummary.net)}
          </p>
        </div>
      </div>

      <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700">
        <SmartButton
          onClick={handleGenerateVATReport}
          variant="primary"
          size="sm"
          className="w-full"
        >
          {t("analytics.revenueView.vatReport")}
        </SmartButton>
      </div>
    </div>
  );
};

const TopProductsTable = ({
  products,
}: {
  products: RevenueOverviewProps["topProducts"];
}) => {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const money = useMoney();
  const handleViewAll = () => {
    navigate("/dashboard/billing");
  };
  if (!products || !Array.isArray(products)) {
    return (
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className=" [&_svg]:w-4 [&_svg]:h-4">
              <FiPieChart className="w-6 h-6 text-purple-600" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                {t("analytics.revenueView.topProducts")}
              </h3>
              <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.revenueView.topProductsSubtitle")}</p>
            </div>
          </div>
          <SmartButton onClick={handleViewAll} variant="secondary" size="sm">
            {t("analytics.revenueView.viewAll")}
          </SmartButton>
        </div>

        <div className="space-y-3">
          {[1, 2, 3].map((index) => (
            <div
              key={index}
              className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-700/50 rounded-lg animate-pulse"
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 bg-gray-200 dark:bg-gray-600 rounded-lg"></div>
                <div>
                  <div className="w-32 h-4 bg-gray-200 dark:bg-gray-600 rounded mb-1"></div>
                  <div className="w-24 h-3 bg-gray-200 dark:bg-gray-600 rounded"></div>
                </div>
              </div>
              <div className="text-right">
                <div className="w-20 h-4 bg-gray-200 dark:bg-gray-600 rounded mb-1"></div>
                <div className="w-16 h-3 bg-gray-200 dark:bg-gray-600 rounded"></div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className=" [&_svg]:w-4 [&_svg]:h-4">
            <FiPieChart className="w-6 h-6 text-purple-600" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("analytics.revenueView.topProducts")}
            </h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.revenueView.topProductsSubtitle")}</p>
          </div>
        </div>
        <SmartButton onClick={handleViewAll} variant="secondary" size="sm">
          {t("analytics.revenueView.viewAll")}
        </SmartButton>
      </div>

      <div className="space-y-3">
        {products.map((product, index) => (
          <motion.div
            key={product.name}
            className="flex items-center justify-between p-3 bg-gray-50 dark:bg-gray-700/50 rounded-lg"
            initial={{ opacity: 0, x: -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: index * 0.1 }}
          >
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 bg-purple-100 rounded-lg flex items-center justify-center">
                <span className="text-sm font-bold text-purple-600">
                  {index + 1}
                </span>
              </div>
              <div>
                <p className="font-medium text-gray-900 dark:text-white">{product.name}</p>
                <p className="text-sm text-gray-600 dark:text-gray-400">
                  {t("analytics.revenueView.unitsSold", { count: product.units })}
                </p>
              </div>
            </div>
            <div className="text-right">
              <p className="font-bold text-gray-900 dark:text-white">
                {money(product.revenue)}
              </p>
              <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.revenueView.revenue")}</p>
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  );
};

export default function RevenueOverview({
  timeSeriesData,
  membershipRevenue,
  paymentMethodRevenue,
  sourceRevenue,
  topProducts,
  vatSummary,
}: RevenueOverviewProps) {
  const { isRTL } = useRTL();
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<ActiveTab>("overview");

  const tabs: { id: ActiveTab; label: string; icon: React.ReactNode }[] = [
    {
      id: "overview",
      label: t("analytics.revenueView.tabs.overview"),
      icon: <FiBarChart className="w-4 h-4" />,
    },
    {
      id: "breakdown",
      label: t("analytics.revenueView.tabs.breakdown"),
      icon: <FiPieChart className="w-4 h-4" />,
    },
    {
      id: "products",
      label: t("analytics.revenueView.tabs.products"),
      icon: <FiPieChart className="w-4 h-4" />,
    },
  ];

  return (
    <div className="space-y-6" dir={isRTL ? "rtl" : "ltr"}>
      {/* Header */}
      <div className={`flex items-center ${isRTL ? 'flex-row-reverse' : ''} justify-between`}>
        <div className={isRTL ? 'text-right' : 'text-left'}>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t("analytics.revenueView.title")}</h2>
          <p className="text-gray-600 dark:text-gray-400">
            {t("analytics.revenueView.subtitle")}
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className={`flex ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} space-x-1 bg-gray-100 dark:bg-gray-800 p-1 rounded-lg`}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} gap-2 px-4 py-2 rounded-md text-sm font-medium transition-colors ${
              activeTab === tab.id
                ? "bg-white dark:bg-gray-700 text-blue-600 dark:text-blue-400 shadow-sm"
                : "text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
            }`}
          >
            {tab.icon}
            {tab.label}
          </button>
        ))}
      </div>

      {/* Content */}
      {activeTab === "overview" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <ChartPlaceholder
            title={t("analytics.revenueView.trend")}
            icon={<FiTrendingUp className="w-6 h-6 text-blue-600 dark:text-blue-400" />}
            data={timeSeriesData}
            type="line"
          />
          <VATSummaryCard vatSummary={vatSummary} />
        </div>
      )}

      {activeTab === "breakdown" && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          <ChartPlaceholder
            title={t("analytics.revenueView.byMembershipType")}
            icon={<FiUsers className="w-6 h-6 text-green-600 dark:text-green-400" />}
            data={membershipRevenue}
            type="pie"
          />
          <ChartPlaceholder
            title={t("analytics.revenueView.byPaymentMethod")}
            icon={<FiPieChart className="w-6 h-6 text-purple-600" />}
            data={paymentMethodRevenue}
            type="bar"
          />
          <ChartPlaceholder
            title={t("analytics.revenueView.bySource")}
            icon={<FiPieChart className="w-6 h-6 text-orange-600" />}
            data={sourceRevenue}
            type="pie"
          />
        </div>
      )}

      {activeTab === "products" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <TopProductsTable products={topProducts} />
          <ChartPlaceholder
            title={t("analytics.revenueView.productPerformance")}
            icon={<FiPieChart className="w-6 h-6 text-purple-600" />}
            data={topProducts}
            type="bar"
          />
        </div>
      )}
    </div>
  );
}

