import React, { useState, useEffect, useCallback } from "react";
import { m as motion } from "framer-motion";
import {
  FiUsers,
  FiDollarSign,
  FiTarget,
  FiActivity,
  FiUserCheck,
  FiUserPlus,
  FiCreditCard,
  FiAlertCircle,
  FiStar,
  FiRefreshCw,
  FiCalendar,
} from "react-icons/fi";
import { supabase } from "../../../supabaseClient";
import { useAuth } from "../../../contexts/AuthContext";
import dayjs from "dayjs";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler,
  RadialLinearScale,
} from "chart.js";
import { Line, Bar, Doughnut } from "react-chartjs-2";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { fetchMemberAttention, segmentPath, type MemberAttention } from "../../../api/memberActivity";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { formatMoney } from "../../../utils/formatMoney";
import { useRTL } from "../../../hooks/useRTL";
import { useTheme } from "../../../contexts/ThemeContext";
import { fetchAllRows } from "../../../utils/fetchAllRows";

// Register Chart.js components
ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Title,
  Tooltip,
  Legend,
  Filler,
  RadialLinearScale,
);

// Overview Cards Component
interface OverviewCardsProps {
  overview: {
    activeMembers: number;
    newThisPeriod: number;
    churnedThisPeriod: number;
    avgRetentionRate: number;
  };
  loading?: boolean;
}

const OverviewCards: React.FC<OverviewCardsProps> = ({ overview }) => {
  const { t } = useTranslation();

  const cards = [
    {
      title: t("members.activeMembers"),
      value: overview.activeMembers.toLocaleString(),
      subtitle: t("members.currentlyActiveMembers"),
      icon: FiUsers,
      color: "blue",
    },
    {
      title: t("members.newThisPeriod"),
      value: overview.newThisPeriod.toLocaleString(),
      subtitle: t("members.membersJoinedThisPeriod"),
      icon: FiUserPlus,
      color: "green",
    },
    {
      title: t("members.churnedThisPeriod"),
      value: overview.churnedThisPeriod.toLocaleString(),
      subtitle: t("members.membersWhoLeft"),
      icon: FiUserCheck,
      color: "red",
    },
    {
      title: t("members.avgRetentionRate"),
      value: `${overview.avgRetentionRate}%`,
      subtitle: t("members.averageMemberRetention"),
      icon: FiTarget,
      color: "purple",
    },
  ];

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
      {cards.map((card, index) => (
        <motion.div
          key={card.title}
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: index * 0.1 }}
          className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6"
        >
          <div>
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">{card.value}</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">{card.title}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{card.subtitle}</p>
          </div>
        </motion.div>
      ))}
    </div>
  );
};

// Engagement Cards Component
interface EngagementCardsProps {
  engagement: {
    sessionsBooked: number;
    avgSessionsPerMember: number;
    topClasses: Array<{ name: string; sessions: number }>;
  };
  loading?: boolean;
}

const EngagementCards: React.FC<EngagementCardsProps> = ({ engagement }) => {
  const { t } = useTranslation();
  const { isRTL } = useRTL();

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Sessions Booked */}
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
        <div className={`flex items-center ${isRTL ? 'flex-row-reverse' : ''} justify-between mb-4`}>
          <div className="flex items-center justify-center [&_svg]:w-4 [&_svg]:h-4">
            <FiCalendar className="w-6 h-6 text-blue-600 dark:text-blue-400" />
          </div>
          <div className={isRTL ? "text-left" : "text-right"}>
            <div className="text-2xl font-bold text-gray-900 dark:text-white">
              {engagement.sessionsBooked.toLocaleString()}
            </div>
            <div className="text-sm text-gray-600 dark:text-gray-400">{t("members.sessionsBooked")}</div>
          </div>
        </div>
      </div>

      {/* Avg Sessions per Member */}
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
        <div className={`flex items-center ${isRTL ? 'flex-row-reverse' : ''} justify-between mb-4`}>
          <div className="flex items-center justify-center [&_svg]:w-4 [&_svg]:h-4">
            <FiActivity className="w-6 h-6 text-green-600 dark:text-green-400" />
          </div>
          <div className={isRTL ? "text-left" : "text-right"}>
            <div className="text-2xl font-bold text-gray-900 dark:text-white">
              {engagement.avgSessionsPerMember}
            </div>
            <div className="text-sm text-gray-600 dark:text-gray-400">
              {t("members.avgSessionsPerMember")}
            </div>
          </div>
        </div>
      </div>

      {/* Top Classes */}
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
        <div className={`flex items-center ${isRTL ? 'flex-row-reverse' : ''} justify-between mb-4`}>
          <div className="flex items-center justify-center [&_svg]:w-4 [&_svg]:h-4">
            <FiStar className="w-6 h-6 text-purple-600 dark:text-purple-400" />
          </div>
          <div className={isRTL ? "text-left" : "text-right"}>
            <div className="text-2xl font-bold text-gray-900 dark:text-white">{t("members.analyticsTop3")}</div>
            <div className="text-sm text-gray-600 dark:text-gray-400">{t("members.mostPopularClasses")}</div>
          </div>
        </div>
        <div className="space-y-2">
          {engagement.topClasses.map((classItem) => (
            <div
              key={classItem.name}
              className={`flex items-center ${isRTL ? 'flex-row-reverse' : ''} justify-between text-sm`}
            >
              <span className="text-gray-600 dark:text-gray-400">{classItem.name}</span>
              <span className="font-medium text-gray-900 dark:text-white">
                {classItem.sessions}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

// Demographic Cards Component with Modern Charts
interface DemographicCardsProps {
  demographics: {
    genderSplit: Array<{ gender: string; count: number; percentage: number }>;
    ageDistribution: Array<{ range: string; count: number }>;
    membershipTypes: Array<{ type: string; count: number; percentage: number }>;
  };
  loading?: boolean;
}

const DemographicCards: React.FC<DemographicCardsProps> = ({ demographics }) => {
  const { t } = useTranslation();
  const { isDark } = useTheme();

  // Gender Split Chart Data
  const genderChartData = {
    labels: demographics.genderSplit.map((item) => item.gender),
    datasets: [
      {
        data: demographics.genderSplit.map((item) => item.count),
        backgroundColor: [
          "rgba(59, 130, 246, 0.8)", // Blue
          "rgba(236, 72, 153, 0.8)", // Pink
          "rgba(34, 197, 94, 0.8)", // Green
        ],
        borderColor: [
          "rgba(59, 130, 246, 1)",
          "rgba(236, 72, 153, 1)",
          "rgba(34, 197, 94, 1)",
        ],
        borderWidth: 2,
      },
    ],
  };

  // Age Distribution Chart Data
  const ageChartData = {
    labels: demographics.ageDistribution.map((item) => item.range),
    datasets: [
      {
        label: t("members.members"),
        data: demographics.ageDistribution.map((item) => item.count),
        backgroundColor: "rgba(59, 130, 246, 0.8)",
        borderColor: "rgba(59, 130, 246, 1)",
        borderWidth: 2,
        borderRadius: 8,
      },
    ],
  };

  // Membership Types Chart Data
  const membershipChartData = {
    labels: demographics.membershipTypes.map((item) => item.type),
    datasets: [
      {
        data: demographics.membershipTypes.map((item) => item.count),
        backgroundColor: [
          "rgba(59, 130, 246, 0.8)", // Blue
          "rgba(34, 197, 94, 0.8)", // Green
          "rgba(245, 158, 11, 0.8)", // Yellow
          "rgba(239, 68, 68, 0.8)", // Red
        ],
        borderColor: [
          "rgba(59, 130, 246, 1)",
          "rgba(34, 197, 94, 1)",
          "rgba(245, 158, 11, 1)",
          "rgba(239, 68, 68, 1)",
        ],
        borderWidth: 2,
      },
    ],
  };

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        position: "bottom" as const,
        labels: {
          usePointStyle: true,
          padding: 20,
          font: {
            size: 12,
          },
          color: isDark ? "rgba(255, 255, 255, 0.8)" : "rgba(0, 0, 0, 0.8)",
        },
      },
      tooltip: {
        backgroundColor: isDark ? "rgba(30, 41, 59, 0.95)" : "rgba(0, 0, 0, 0.8)",
        titleColor: "white",
        bodyColor: "white",
        borderColor: isDark ? "rgba(255, 255, 255, 0.2)" : "rgba(255, 255, 255, 0.1)",
        borderWidth: 1,
        cornerRadius: 8,
      },
    },
  };

  const barChartOptions = {
    ...chartOptions,
    scales: {
      y: {
        beginAtZero: true,
        grid: {
          color: isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.1)",
        },
        ticks: {
          color: isDark ? "rgba(255, 255, 255, 0.7)" : "rgba(0, 0, 0, 0.6)",
        },
      },
      x: {
        grid: {
          display: false,
        },
        ticks: {
          color: isDark ? "rgba(255, 255, 255, 0.7)" : "rgba(0, 0, 0, 0.6)",
        },
      },
    },
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Gender Split */}
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6 text-start">
        <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4 text-start">
          {t("members.genderSplit")}
        </h3>
        <div className="h-64">
          <Doughnut data={genderChartData} options={chartOptions} />
        </div>
      </div>

      {/* Age Distribution */}
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6 text-start">
        <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4 text-start">
          {t("members.ageDistribution")}
        </h3>
        <div className="h-64">
          <Bar data={ageChartData} options={barChartOptions} />
        </div>
      </div>

      {/* Membership Type Split */}
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6 text-start">
        <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4 text-start">
          {t("members.membershipTypes")}
        </h3>
        <div className="h-64">
          <Doughnut data={membershipChartData} options={chartOptions} />
        </div>
      </div>
    </div>
  );
};

// Risk & Opportunity: the same figures as the dashboard's "Needs attention" card, each
// opening the list of members behind it.
const RiskOpportunityCards: React.FC<{ attention: MemberAttention }> = ({ attention }) => {
  const { t } = useTranslation();

  const cards = [
    // Without recorded visits these two would be about nobody.
    ...(attention.tracking
      ? [
          { id: "noVisit", value: attention.noVisit14, to: segmentPath("no_visit", 14) },
          { id: "regulars", value: attention.regulars, to: segmentPath("regulars") },
        ]
      : []),
    { id: "expiring", value: attention.expiring7, to: segmentPath("expiring", 7) },
    { id: "lapsed", value: attention.lapsed, to: segmentPath("lapsed") },
    ...(attention.overdue !== null ? [{ id: "overdue", value: attention.overdue, to: segmentPath("overdue") }] : []),
  ];

  return (
    <div className="space-y-3" data-testid="member-risk">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {cards.map((card) => (
          <Link
            key={card.id}
            to={card.to}
            className="block bg-gray-50 dark:bg-gray-800 rounded-xl p-4 hover:bg-gray-100 dark:hover:bg-gray-700"
          >
            <span className="block text-base font-semibold text-gray-900 dark:text-white">{card.value.toLocaleString()}</span>
            <span className="block text-sm text-gray-600 dark:text-gray-300 mt-1">{t(`dashboard.attention.lists.${card.id}`)}</span>
          </Link>
        ))}
      </div>
      {!attention.tracking && <p className="text-sm text-gray-600 dark:text-gray-300">{t("dashboard.attention.noVisits")}</p>}
    </div>
  );
};

// Revenue Cards Component
interface RevenueCardsProps {
  revenue: {
    totalRevenue: number;
    avgRevenuePerMember: number;
  };
  loading?: boolean;
}

const RevenueCards: React.FC<RevenueCardsProps> = ({ revenue }) => {
  const { t, i18n } = useTranslation();
  const { isRTL } = useRTL();
  const { currency } = useGymConfig().config;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Total Revenue */}
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
        <div className={`flex items-center ${isRTL ? 'flex-row-reverse' : ''} justify-between mb-4`}>
          <div className="flex items-center justify-center [&_svg]:w-4 [&_svg]:h-4">
            <FiDollarSign className="w-6 h-6 text-green-600 dark:text-green-400" />
          </div>
          <div className={isRTL ? "text-left" : "text-right"}>
            <div className="text-2xl font-bold text-gray-900 dark:text-white">
              {formatMoney(revenue.totalRevenue, currency, i18n.language)}
            </div>
            <div className="text-sm text-gray-600 dark:text-gray-400">{t("members.totalRevenue")}</div>
          </div>
        </div>
      </div>

      {/* Avg Revenue per Member */}
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
        <div className={`flex items-center ${isRTL ? 'flex-row-reverse' : ''} justify-between mb-4`}>
          <div className="flex items-center justify-center [&_svg]:w-4 [&_svg]:h-4">
            <FiCreditCard className="w-6 h-6 text-blue-600 dark:text-blue-400" />
          </div>
          <div className={isRTL ? "text-left" : "text-right"}>
            <div className="text-2xl font-bold text-gray-900 dark:text-white">
              {formatMoney(revenue.avgRevenuePerMember, currency, i18n.language)}
            </div>
            <div className="text-sm text-gray-600 dark:text-gray-400">{t("members.avgRevenuePerMember")}</div>
          </div>
        </div>
      </div>
    </div>
  );
};

// Modern Charts Component
interface AnalyticsChartsProps {
  charts: {
    memberGrowth: Array<{ month: string; active: number }>;
    churnTrend: Array<{ month: string; churned: number }>;
    revenueTrend: Array<{ month: string; revenue: number }>;
  };
  loading?: boolean;
}

const AnalyticsCharts: React.FC<AnalyticsChartsProps> = ({ charts }) => {
  const { t } = useTranslation();
  const { isDark } = useTheme();

  // Member Growth Chart
  const memberGrowthData = {
    labels: charts.memberGrowth.map((item) => item.month),
    datasets: [
      {
        label: t("members.activeMembers"),
        data: charts.memberGrowth.map((item) => item.active),
        borderColor: "rgba(59, 130, 246, 1)",
        backgroundColor: "rgba(59, 130, 246, 0.1)",
        fill: true,
        tension: 0.4,
        pointBackgroundColor: "rgba(59, 130, 246, 1)",
        pointBorderColor: "#fff",
        pointBorderWidth: 2,
        pointRadius: 6,
      },
    ],
  };

  // Revenue Trend Chart
  const revenueTrendData = {
    labels: charts.revenueTrend.map((item) => item.month),
    datasets: [
      {
        label: t("members.revenue"),
        data: charts.revenueTrend.map((item) => item.revenue),
        borderColor: "rgba(34, 197, 94, 1)",
        backgroundColor: "rgba(34, 197, 94, 0.1)",
        fill: true,
        tension: 0.4,
        pointBackgroundColor: "rgba(34, 197, 94, 1)",
        pointBorderColor: "#fff",
        pointBorderWidth: 2,
        pointRadius: 6,
      },
    ],
  };

  // Churn Trend Chart
  const churnTrendData = {
    labels: charts.churnTrend.map((item) => item.month),
    datasets: [
      {
        label: t("members.churnedMembers"),
        data: charts.churnTrend.map((item) => item.churned),
        borderColor: "rgba(239, 68, 68, 1)",
        backgroundColor: "rgba(239, 68, 68, 0.1)",
        fill: true,
        tension: 0.4,
        pointBackgroundColor: "rgba(239, 68, 68, 1)",
        pointBorderColor: "#fff",
        pointBorderWidth: 2,
        pointRadius: 6,
      },
    ],
  };

  const lineChartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        display: false,
      },
      tooltip: {
        backgroundColor: isDark ? "rgba(30, 41, 59, 0.95)" : "rgba(0, 0, 0, 0.8)",
        titleColor: "white",
        bodyColor: "white",
        borderColor: isDark ? "rgba(255, 255, 255, 0.2)" : "rgba(255, 255, 255, 0.1)",
        borderWidth: 1,
        cornerRadius: 8,
        displayColors: false,
      },
    },
    scales: {
      y: {
        beginAtZero: true,
        grid: {
          color: isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(0, 0, 0, 0.1)",
        },
        ticks: {
          color: isDark ? "rgba(255, 255, 255, 0.7)" : "rgba(0, 0, 0, 0.6)",
        },
      },
      x: {
        grid: {
          display: false,
        },
        ticks: {
          color: isDark ? "rgba(255, 255, 255, 0.7)" : "rgba(0, 0, 0, 0.6)",
        },
      },
    },
  };

  return (
    <div className="space-y-6">
      {/* Member Growth Chart */}
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6 text-start">
        <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4 text-start">
          {t("members.memberGrowth")}
        </h3>
        <div className="h-80">
          <Line data={memberGrowthData} options={lineChartOptions} />
        </div>
      </div>

      {/* Revenue Trend Chart */}
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6 text-start">
        <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4 text-start">
          {t("members.revenueTrend")}
        </h3>
        <div className="h-80">
          <Line data={revenueTrendData} options={lineChartOptions} />
        </div>
      </div>

      {/* Churn Trend Chart */}
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6 text-start">
        <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-4 text-start">
          {t("members.churnTrend")}
        </h3>
        <div className="h-80">
          <Line data={churnTrendData} options={lineChartOptions} />
        </div>
      </div>
    </div>
  );
};

// Main Analytics Tab Component
interface AnalyticsTabProps {
  refreshKey?: number;
}

// Local shape of the JSON `metadata` column on the members table, as
// consumed within this file.
interface MemberMetadata {
  gender?: string;
  age?: number;
}

interface AnalyticsData {
  overview: {
    activeMembers: number;
    newThisPeriod: number;
    churnedThisPeriod: number;
    avgRetentionRate: number;
  };
  engagement: {
    sessionsBooked: number;
    avgSessionsPerMember: number;
    topClasses: Array<{ name: string; sessions: number }>;
  };
  demographics: {
    genderSplit: Array<{ gender: string; count: number; percentage: number }>;
    ageDistribution: Array<{ range: string; count: number }>;
    membershipTypes: Array<{ type: string; count: number; percentage: number }>;
  };
  /** Null without members.manage, or when it could not be read. */
  attention: MemberAttention | null;
  revenue: {
    totalRevenue: number;
    avgRevenuePerMember: number;
  };
  charts: {
    memberGrowth: Array<{ month: string; active: number }>;
    churnTrend: Array<{ month: string; churned: number }>;
    revenueTrend: Array<{ month: string; revenue: number }>;
  };
}

const AnalyticsTab: React.FC<AnalyticsTabProps> = ({
  refreshKey = 0,
}) => {
  const { t } = useTranslation();
  const { isRTL } = useRTL();
  const { user, tenantId: contextTenantId, can } = useAuth();
  const maySeeActivity = can("members.manage");
  const [analyticsData, setAnalyticsData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchAnalyticsData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      if (!user) {
        setError("User not authenticated");
        setLoading(false);
        return;
      }

      // Get tenant_id from context first, then try user metadata, then memberships
      let tenantId: string | null | undefined = contextTenantId;
      if (!tenantId) {
        const { data: membershipData } = await supabase
          .from("memberships")
          .select("tenant_id")
          .eq("user_id", user.id)
          .single();
        tenantId = membershipData?.tenant_id;
      }

      if (!tenantId) {
        setError("Tenant ID not found");
        setLoading(false);
        return;
      }

      const now = dayjs();
      // Full instants, not bare dates: a date string is "midnight UTC", which
      // drops the whole last day of the range (today's signups never showed).
      const periodStart = now.subtract(30, "days").toDate().toISOString();
      const periodEnd = now.toDate().toISOString();

      // Every read is paged: a single PostgREST response is capped at 1000 rows,
      // and these tables (all members, all bookings, all paid invoices) grow
      // without bound - totals must not silently stop at the cap.
      const [attention, allMembers, newMembers, bookings, classes, invoices] = await Promise.all([
        // Visits, renewals and overdue invoices, worked out by the database.
        maySeeActivity
          ? fetchMemberAttention().catch((error) => {
              console.error("Error fetching member attention:", error);
              return null;
            })
          : null,
        // All members
        fetchAllRows((from, to) =>
          supabase
            .from("members")
            .select("id, status, created_at, join_date, expiry_date, membership_type, metadata")
            .eq("tenant_id", tenantId)
            .order("id", { ascending: true })
            .range(from, to),
        ),
        // New members this period
        fetchAllRows((from, to) =>
          supabase
            .from("members")
            .select("id, status, created_at, join_date")
            .eq("tenant_id", tenantId)
            .gte("created_at", periodStart)
            .lte("created_at", periodEnd)
            .order("id", { ascending: true })
            .range(from, to),
        ),
        // Bookings
        fetchAllRows((from, to) =>
          supabase
            .from("class_bookings")
            .select("id, class_id, member_id, created_at, status")
            .eq("tenant_id", tenantId)
            .in("status", ["booked", "checked_in", "completed"])
            .order("id", { ascending: true })
            .range(from, to),
        ),
        // Classes with names
        fetchAllRows((from, to) =>
          supabase
            .from("classes")
            .select("id, name")
            .eq("tenant_id", tenantId)
            .order("id", { ascending: true })
            .range(from, to),
        ),
        // Invoices for revenue
        fetchAllRows((from, to) =>
          supabase
            .from("invoices")
            .select("amount, total, created_at, status")
            .eq("tenant_id", tenantId)
            .eq("status", "paid")
            .order("id", { ascending: true })
            .range(from, to),
        ),
      ]);

      // Calculate overview metrics
      const activeMembers = allMembers.filter(
        (m) => m.status === "active" || m.status === "Active"
      ).length;

      const newThisPeriod = newMembers.length;

      // Calculate churned (members who became inactive this period)
      // This is a simplification - ideally track status changes
      const churnedThisPeriod = allMembers.filter((m) => {
        if (m.status !== "inactive") return false;
        const expiryDate = m.expiry_date ? dayjs(m.expiry_date) : null;
        if (expiryDate && expiryDate.isAfter(dayjs(periodStart)) && expiryDate.isBefore(dayjs(periodEnd))) {
          return true;
        }
        return false;
      }).length;

      // Calculate retention rate
      const totalMembers = allMembers.length;
      const retainedMembers = allMembers.filter((m) => {
        if (m.status === "inactive") return false;
        const expiryDate = m.expiry_date ? dayjs(m.expiry_date) : null;
        if (expiryDate && expiryDate.isBefore(now)) return false;
        return true;
      }).length;
      const avgRetentionRate = totalMembers > 0 ? (retainedMembers / totalMembers) * 100 : 0;

      // Calculate engagement metrics
      const sessionsBooked = bookings.length;
      const avgSessionsPerMember = activeMembers > 0 ? sessionsBooked / activeMembers : 0;

      // Calculate top classes
      const classMap = new Map(classes.map((c) => [c.id, c.name]));
      const classBookingsCount = new Map<string, number>();
      bookings.forEach((booking) => {
        const className = classMap.get(booking.class_id) || "Unknown";
        classBookingsCount.set(className, (classBookingsCount.get(className) || 0) + 1);
      });
      const topClasses = Array.from(classBookingsCount.entries())
        .map(([name, sessions]) => ({ name, sessions }))
        .sort((a, b) => b.sessions - a.sessions)
        .slice(0, 3);

      // Calculate demographics
      const genderCounts = new Map<string, number>();
      const ageRanges = {
        "18-24": 0,
        "25-34": 0,
        "35-44": 0,
        "45-54": 0,
        "55+": 0,
      };
      const membershipTypeCounts = new Map<string, number>();

      allMembers.forEach((member) => {
        // Gender from metadata
        const gender = (member.metadata as MemberMetadata | null)?.gender || "Other";
        genderCounts.set(gender, (genderCounts.get(gender) || 0) + 1);

        // Age from metadata or calculate from join_date
        const age = (member.metadata as MemberMetadata | null)?.age;
        if (age) {
          if (age >= 18 && age <= 24) ageRanges["18-24"]++;
          else if (age >= 25 && age <= 34) ageRanges["25-34"]++;
          else if (age >= 35 && age <= 44) ageRanges["35-44"]++;
          else if (age >= 45 && age <= 54) ageRanges["45-54"]++;
          else if (age >= 55) ageRanges["55+"]++;
        }

        // Membership type
        const membershipType = member.membership_type || "Monthly";
        membershipTypeCounts.set(membershipType, (membershipTypeCounts.get(membershipType) || 0) + 1);
      });

      const totalForGender = Array.from(genderCounts.values()).reduce((a, b) => a + b, 0);
      const genderSplit = Array.from(genderCounts.entries()).map(([gender, count]) => ({
        gender,
        count,
        percentage: totalForGender > 0 ? Math.round((count / totalForGender) * 100) : 0,
      }));

      const ageDistribution = Object.entries(ageRanges).map(([range, count]) => ({
        range,
        count,
      }));

      const totalForMembership = Array.from(membershipTypeCounts.values()).reduce((a, b) => a + b, 0);
      const membershipTypes = Array.from(membershipTypeCounts.entries()).map(([type, count]) => ({
        type,
        count,
        percentage: totalForMembership > 0 ? Math.round((count / totalForMembership) * 100) : 0,
      }));

      // Calculate revenue
      const totalRevenue = invoices.reduce((sum, inv) => sum + Number(inv.total || inv.amount || 0), 0);
      const avgRevenuePerMember = activeMembers > 0 ? totalRevenue / activeMembers : 0;

      // Calculate chart data (last 4 months)
      const chartData: {
        memberGrowth: Array<{ month: string; active: number }>;
        churnTrend: Array<{ month: string; churned: number }>;
        revenueTrend: Array<{ month: string; revenue: number }>;
      } = {
        memberGrowth: [],
        churnTrend: [],
        revenueTrend: [],
      };

      for (let i = 3; i >= 0; i--) {
        const monthDate = now.subtract(i, "months");
        const monthStart = new Date(monthDate.year(), monthDate.month(), 1);
        const monthEnd = new Date(monthDate.year(), monthDate.month() + 1, 0, 23, 59, 59, 999);
        const monthName = monthDate.format("MMM");

        // Active members at end of month
        const activeAtMonthEnd = allMembers.filter((m) => {
          const joinDate = m.join_date ? dayjs(m.join_date) : dayjs(m.created_at);
          return joinDate.isBefore(monthEnd) && (m.status === "active" || m.status === "Active");
        }).length;

        // Churned in month
        const churnedInMonth = allMembers.filter((m) => {
          if (m.status !== "inactive") return false;
          const expiryDate = m.expiry_date ? dayjs(m.expiry_date) : null;
          if (!expiryDate) return false;
          return expiryDate.isAfter(monthStart) && expiryDate.isBefore(monthEnd);
        }).length;

        // Revenue in month
        const revenueInMonth = invoices
          .filter((inv) => {
            const invDate = dayjs(inv.created_at);
            return invDate.isAfter(monthStart) && invDate.isBefore(monthEnd);
          })
          .reduce((sum, inv) => sum + Number(inv.total || inv.amount || 0), 0);

        chartData.memberGrowth.push({ month: monthName, active: activeAtMonthEnd });
        chartData.churnTrend.push({ month: monthName, churned: churnedInMonth });
        chartData.revenueTrend.push({ month: monthName, revenue: revenueInMonth });
      }

      const data: AnalyticsData = {
        overview: {
          activeMembers,
          newThisPeriod,
          churnedThisPeriod,
          avgRetentionRate: Math.round(avgRetentionRate * 10) / 10,
        },
        engagement: {
          sessionsBooked,
          avgSessionsPerMember: Math.round(avgSessionsPerMember * 10) / 10,
          topClasses,
        },
        demographics: {
          genderSplit,
          ageDistribution,
          membershipTypes,
        },
        attention,
        revenue: {
          totalRevenue: Math.round(totalRevenue),
          avgRevenuePerMember: Math.round(avgRevenuePerMember * 10) / 10,
        },
        charts: chartData,
      };

      setAnalyticsData(data);
    } catch (err) {
      console.error("Error fetching analytics data:", err);
      setError(t("members.failedToLoadAnalytics"));
    } finally {
      setLoading(false);
    }
  }, [user, contextTenantId, maySeeActivity, t]);

  useEffect(() => {
    fetchAnalyticsData();
  }, [fetchAnalyticsData, refreshKey]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="flex flex-col items-center gap-4">
          <FiRefreshCw className="w-8 h-8 text-blue-600 dark:text-blue-400 animate-spin" />
          <p className="text-gray-600 dark:text-gray-400">{t("members.analyticsLoading")}</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="flex flex-col items-center gap-4">
          <FiAlertCircle className="w-8 h-8 text-red-600 dark:text-red-400" />
          <p className="text-gray-600 dark:text-gray-400">{error}</p>
          <button
            onClick={() => fetchAnalyticsData()}
            className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
          >
            {t("members.retry")}
          </button>
        </div>
      </div>
    );
  }

  if (!analyticsData) {
    return null;
  }

  return (
    <div className="space-y-6 text-start" dir={isRTL ? "rtl" : "ltr"}>
      {/* Overview Cards */}
      <div className="space-y-6">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2 text-start">
          <span>{t("dashboard.overview")}</span>
        </h2>
        <OverviewCards overview={analyticsData.overview} loading={loading} />
      </div>

      {/* Engagement Cards */}
      <div className="space-y-6">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2 text-start">
          <span>{t("members.memberEngagement")}</span>
        </h2>
        <EngagementCards engagement={analyticsData.engagement} loading={loading} />
      </div>

      {/* Demographic Cards */}
      <div className="space-y-6">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2 text-start">
          <span>{t("members.demographics")}</span>
        </h2>
        <DemographicCards demographics={analyticsData.demographics} loading={loading} />
      </div>

      {/* Risk & Opportunity Cards */}
      {analyticsData.attention && (
        <div className="space-y-6">
          <h2 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2 text-start">
            <span>{t("members.riskOpportunity")}</span>
          </h2>
          <RiskOpportunityCards attention={analyticsData.attention} />
        </div>
      )}

      {/* Revenue Cards */}
      <div className="space-y-6">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2 text-start">
          <span>{t("members.revenue")}</span>
        </h2>
        <RevenueCards revenue={analyticsData.revenue} loading={loading} />
      </div>

      {/* Charts */}
      <div className="space-y-6">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2 text-start">
          <span>{t("analytics.charts")}</span>
        </h2>
        <AnalyticsCharts charts={analyticsData.charts} loading={loading} />
      </div>
    </div>
  );
};

export default AnalyticsTab;
