import React, { useState } from "react";
import { m as motion } from "framer-motion";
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
  FiUsers,
  FiTrendingUp,
  FiBarChart,
  FiPieChart,
  FiClock,
  FiDollarSign,
  FiUserX,
} from "react-icons/fi";
import { useTranslation } from "react-i18next";
import { useRTL } from "../../hooks/useRTL";
import { useGymConfig } from "../../contexts/gym-config-context";
import { formatMoney } from "../../utils/formatMoney";

const CHART_COLORS = ["#3B82F6", "#10B981", "#F59E0B", "#8B5CF6", "#EF4444", "#06B6D4"];

type ActiveTab = "overview" | "performance" | "engagement";

interface MemberFunnel {
  stage: string;
  count: number;
  percentage: number;
  color: string;
}

interface MemberStatus {
  status: string;
  count: number;
  percentage: number;
  color: string;
}

interface TopMember {
  name: string;
  email: string;
  spend: number;
  joinDate: string;
  status: string;
  avatar?: string;
}

interface MemberAnalyticsProps {
  funnel: MemberFunnel[];
  memberStatus: MemberStatus[];
  topSpenders: TopMember[];
  longestMembers: TopMember[];
  ltvTrend: { month: string; ltv: number }[];
  noShows: { name: string; count: number; lastSeen: string }[];
}

/** An amount in the business's own currency (these were shown in dollars). */
function useMoney() {
  const { i18n } = useTranslation();
  const { config } = useGymConfig();
  return (amount: number) => formatMoney(amount, config.currency, i18n.language);
}

/** A funnel stage ("Leads", "Trials", ...) or a membership status, in the reader's words. */
function useLabels() {
  const { t } = useTranslation();
  return {
    stage: (stage: string) => t(`analytics.member.stages.${stage.toLowerCase()}`, { defaultValue: stage }),
    status: (status: string) => t(`analytics.member.statuses.${status.toLowerCase()}`, { defaultValue: status }),
  };
}

const FunnelChart = ({ funnel }: { funnel: MemberFunnel[] }) => {
  const { isRTL } = useRTL();
  const { t } = useTranslation();
  const labels = useLabels();
  // Add null/undefined check
  if (!funnel || !Array.isArray(funnel)) {
    return (
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
        <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} gap-3 mb-6`}>
          <div className=" [&_svg]:w-4 [&_svg]:h-4">
            <FiBarChart className="w-6 h-6 text-blue-600 dark:text-blue-400" />
          </div>
          <div className={isRTL ? 'text-right' : 'text-left'}>
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("analytics.member.funnelTitle")}
            </h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.member.funnelSubtitle")}</p>
          </div>
        </div>

        <div className="h-48 bg-gray-50 dark:bg-gray-700/50 rounded-lg flex items-center justify-center">
          <div className="text-center">
            <p className="text-gray-500 dark:text-gray-400 text-sm">{t("analytics.member.noData")}</p>
            <p className="text-gray-500 dark:text-gray-400 text-xs">{t("analytics.member.loading")}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
      <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} gap-3 mb-6`}>
        <div className=" [&_svg]:w-4 [&_svg]:h-4">
          <FiBarChart className="w-6 h-6 text-blue-600 dark:text-blue-400" />
        </div>
        <div className={isRTL ? 'text-right' : 'text-left'}>
          <h3 className="text-base font-semibold text-gray-900 dark:text-white">{t("analytics.member.funnelTitle")}</h3>
          <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.member.funnelSubtitle")}</p>
        </div>
      </div>

      <div className="h-48 mb-4">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={funnel}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="stage" tickFormatter={labels.stage} />
            <YAxis />
            <Tooltip />
            <Bar dataKey="count" radius={[4, 4, 0, 0]}>
              {funnel.map((_, index) => (
                <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="space-y-3">
        {funnel.map((stage, index) => (
          <motion.div
            key={stage.stage}
            className={`flex items-center ${isRTL ? 'flex-row-reverse' : ''} justify-between p-3 bg-gray-50 dark:bg-gray-700/50 rounded-lg`}
            initial={{ opacity: 0, x: isRTL ? 20 : -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: index * 0.1 }}
          >
            <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} gap-3`}>
              <div className={`w-4 h-4 rounded-full ${stage.color}`} />
              <div className={isRTL ? 'text-right' : 'text-left'}>
                <p className="font-medium text-gray-900 dark:text-white">{labels.stage(stage.stage)}</p>
                <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.member.count", { count: stage.count })}</p>
              </div>
            </div>
            <span className="font-bold text-gray-900 dark:text-white">{stage.percentage}%</span>
          </motion.div>
        ))}
      </div>
    </div>
  );
};

const StatusPieChart = ({ memberStatus }: { memberStatus: MemberStatus[] }) => {
  const { isRTL } = useRTL();
  const { t } = useTranslation();
  const labels = useLabels();
  // Add null/undefined check
  if (!memberStatus || !Array.isArray(memberStatus)) {
    return (
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
        <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} gap-3 mb-6`}>
          <div className=" [&_svg]:w-4 [&_svg]:h-4">
            <FiPieChart className="w-6 h-6 text-green-600 dark:text-green-400" />
          </div>
          <div className={isRTL ? 'text-right' : 'text-left'}>
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("analytics.member.statusTitle")}
            </h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              {t("analytics.member.statusSubtitle")}
            </p>
          </div>
        </div>

        <div className="h-48 bg-gray-50 dark:bg-gray-700/50 rounded-lg flex items-center justify-center">
          <div className="text-center">
            <p className="text-gray-500 dark:text-gray-400 text-sm">{t("analytics.member.noData")}</p>
            <p className="text-gray-500 dark:text-gray-400 text-xs">{t("analytics.member.loading")}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
      <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} gap-3 mb-6`}>
        <div className=" [&_svg]:w-4 [&_svg]:h-4">
          <FiPieChart className="w-6 h-6 text-green-600 dark:text-green-400" />
        </div>
        <div className={isRTL ? 'text-right' : 'text-left'}>
          <h3 className="text-base font-semibold text-gray-900 dark:text-white">{t("analytics.member.statusTitle")}</h3>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t("analytics.member.statusSubtitle")}
          </p>
        </div>
      </div>

      <div className="h-48 mb-4">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={memberStatus}
              cx="50%"
              cy="50%"
              outerRadius={70}
              dataKey="count"
              nameKey="status"
              label={({ status, percentage }: { status: string; percentage: number }) => `${labels.status(status)}: ${percentage}%`}
            >
              {memberStatus.map((entry, index) => (
                <Cell key={`cell-${index}`} fill={entry.color} />
              ))}
            </Pie>
            <Tooltip />
          </PieChart>
        </ResponsiveContainer>
      </div>

      <div className="space-y-3">
        {memberStatus.map((status, index) => (
          <motion.div
            key={status.status}
            className={`flex items-center ${isRTL ? 'flex-row-reverse' : ''} justify-between p-3 bg-gray-50 dark:bg-gray-700/50 rounded-lg`}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: index * 0.1 }}
          >
            <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} gap-3`}>
              <div
                className="w-4 h-4 rounded-full"
                style={{ backgroundColor: status.color }}
              />
              <div className={isRTL ? 'text-right' : 'text-left'}>
                <p className="font-medium text-gray-900 dark:text-white">{labels.status(status.status)}</p>
                <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.member.count", { count: status.count })}</p>
              </div>
            </div>
            <span className="font-bold text-gray-900 dark:text-white">
              {status.percentage}%
            </span>
          </motion.div>
        ))}
      </div>
    </div>
  );
};

const MembersTable = ({
  title,
  kind,
  members,
}: {
  title: string;
  /** "spend": the top spenders; "tenure": the longest-standing. */
  kind: "spend" | "tenure";
  members: TopMember[];
  icon: React.ReactNode;
  iconColor: string;
}) => {
  const { isRTL } = useRTL();
  const { t } = useTranslation();
  const money = useMoney();
  // Add null/undefined check
  if (!members || !Array.isArray(members)) {
    return (
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
        <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} gap-3 mb-6`}>
          <div className={isRTL ? 'text-right' : 'text-left'}>
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">{title}</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.member.topSubtitle")}</p>
          </div>
        </div>

        <div className="h-48 bg-gray-50 dark:bg-gray-700/50 rounded-lg flex items-center justify-center">
          <div className="text-center">
            <p className="text-gray-500 dark:text-gray-400 text-sm">{t("analytics.member.noData")}</p>
            <p className="text-gray-500 dark:text-gray-400 text-xs">{t("analytics.member.loading")}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
      <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} gap-3 mb-6`}>
        <div className={isRTL ? 'text-right' : 'text-left'}>
          <h3 className="text-base font-semibold text-gray-900 dark:text-white">{title}</h3>
          <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.member.topSubtitle")}</p>
        </div>
      </div>

      <div className="space-y-3">
        {members.map((member, index) => (
          <motion.div
            key={member.email}
            className={`flex items-center ${isRTL ? 'flex-row-reverse' : ''} justify-between p-3 bg-gray-50 dark:bg-gray-700/50 rounded-lg`}
            initial={{ opacity: 0, x: isRTL ? 20 : -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: index * 0.1 }}
          >
            <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} gap-3`}>
              <div className="w-10 h-10 bg-gray-200 dark:bg-gray-600 rounded-full flex items-center justify-center">
                {member.avatar ? (
                  <img
                    src={member.avatar}
                    alt={member.name}
                    className="w-10 h-10 rounded-full"
                  />
                ) : (
                  <span className="text-sm font-medium text-gray-600 dark:text-gray-400">
                    {member.name
                      .split(" ")
                      .map((n) => n[0])
                      .join("")}
                  </span>
                )}
              </div>
              <div className={isRTL ? 'text-right' : 'text-left'}>
                <p className="font-medium text-gray-900 dark:text-white">{member.name}</p>
                <p className="text-sm text-gray-600 dark:text-gray-400">{member.email}</p>
              </div>
            </div>
            <div className={isRTL ? 'text-left' : 'text-right'}>
              <p className="font-bold text-gray-900 dark:text-white">
                {kind === "spend" ? money(member.spend) : member.joinDate}
              </p>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                {kind === "spend" ? t("analytics.member.totalSpend") : t("analytics.member.memberSince")}
              </p>
            </div>
          </motion.div>
        ))}
      </div>

    </div>
  );
};

const NoShowsTable = ({
  noShows,
}: {
  noShows: MemberAnalyticsProps["noShows"];
}) => {
  const { isRTL } = useRTL();
  const { t } = useTranslation();
  // Add null/undefined check
  if (!noShows || !Array.isArray(noShows)) {
    return (
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
        <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} gap-3 mb-6`}>
          <div className=" [&_svg]:w-4 [&_svg]:h-4">
            <FiUserX className="w-6 h-6 text-red-600 dark:text-red-400" />
          </div>
          <div className={isRTL ? 'text-right' : 'text-left'}>
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("analytics.member.noShowTitle")}
            </h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.member.noShowSubtitle")}</p>
          </div>
        </div>

        <div className="h-48 bg-gray-50 dark:bg-gray-700/50 rounded-lg flex items-center justify-center">
          <div className="text-center">
            <p className="text-gray-500 dark:text-gray-400 text-sm">{t("analytics.member.noData")}</p>
            <p className="text-gray-500 dark:text-gray-400 text-xs">{t("analytics.member.loading")}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
      <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} gap-3 mb-6`}>
        <div className=" [&_svg]:w-4 [&_svg]:h-4">
          <FiUserX className="w-6 h-6 text-red-600 dark:text-red-400" />
        </div>
        <div className={isRTL ? 'text-right' : 'text-left'}>
          <h3 className="text-base font-semibold text-gray-900 dark:text-white">
            {t("analytics.member.noShowTitle")}
          </h3>
          <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.member.noShowSubtitle")}</p>
        </div>
      </div>

      <div className="space-y-3">
        {noShows.map((member, index) => (
          <motion.div
            key={member.name}
            className={`flex items-center ${isRTL ? 'flex-row-reverse' : ''} justify-between p-3 bg-red-50 dark:bg-red-900/20 rounded-lg border border-red-100 dark:border-red-800`}
            initial={{ opacity: 0, x: isRTL ? 20 : -20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: index * 0.1 }}
          >
            <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} gap-3`}>
              <div className="w-10 h-10 bg-red-100 dark:bg-red-900/30 rounded-full flex items-center justify-center">
                <FiUserX className="w-5 h-5 text-red-600 dark:text-red-400" />
              </div>
              <div className={isRTL ? 'text-right' : 'text-left'}>
                <p className="font-medium text-gray-900 dark:text-white">{member.name}</p>
                <p className="text-sm text-red-600 dark:text-red-400">{t("analytics.member.noShows", { count: member.count })}</p>
              </div>
            </div>
            <div className={isRTL ? 'text-left' : 'text-right'}>
              <p className="text-sm text-gray-600 dark:text-gray-400">{t("analytics.member.lastSeen")}</p>
              <p className="font-medium text-gray-900 dark:text-white">{member.lastSeen}</p>
            </div>
          </motion.div>
        ))}
      </div>

    </div>
  );
};

const LTVTrendChart = ({
  ltvTrend,
}: {
  ltvTrend: MemberAnalyticsProps["ltvTrend"];
}) => {
  const { isRTL } = useRTL();
  const { t } = useTranslation();
  const money = useMoney();
  // Add null/undefined check
  if (!ltvTrend || !Array.isArray(ltvTrend)) {
    return (
      <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
        <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} gap-3 mb-6`}>
          <div className=" [&_svg]:w-4 [&_svg]:h-4">
            <FiDollarSign className="w-6 h-6 text-purple-600" />
          </div>
          <div className={isRTL ? 'text-right' : 'text-left'}>
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {t("analytics.member.ltvTitle")}
            </h3>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              {t("analytics.member.ltvSubtitle")}
            </p>
          </div>
        </div>

        <div className="h-48 bg-gray-50 dark:bg-gray-700/50 rounded-lg flex items-center justify-center">
          <div className="text-center">
            <p className="text-gray-500 dark:text-gray-400 text-sm">{t("analytics.member.noData")}</p>
            <p className="text-gray-500 dark:text-gray-400 text-xs">{t("analytics.member.loading")}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
      <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} gap-3 mb-6`}>
        <div className=" [&_svg]:w-4 [&_svg]:h-4">
          <FiDollarSign className="w-6 h-6 text-purple-600" />
        </div>
        <div className={isRTL ? 'text-right' : 'text-left'}>
          <h3 className="text-base font-semibold text-gray-900 dark:text-white">
            {t("analytics.member.ltvTitle")}
          </h3>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            {t("analytics.member.ltvSubtitle")}
          </p>
        </div>
      </div>

      <div className="h-48 mb-4">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={ltvTrend}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="month" />
            <YAxis />
            <Tooltip formatter={(value: number) => money(value)} />
            <Line type="monotone" dataKey="ltv" stroke="#8B5CF6" strokeWidth={2} dot={{ r: 3 }} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="space-y-2">
        {ltvTrend.slice(-3).map((data) => (
          <div
            key={data.month}
            className={`flex items-center ${isRTL ? 'flex-row-reverse' : ''} justify-between text-sm`}
          >
            <span className="text-gray-600 dark:text-gray-400">{data.month}</span>
            <span className="font-medium text-gray-900 dark:text-white">
              {money(data.ltv)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};

export default function MemberAnalytics({
  funnel,
  memberStatus,
  topSpenders,
  longestMembers,
  ltvTrend,
  noShows,
}: MemberAnalyticsProps) {
  const { isRTL } = useRTL();
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<ActiveTab>("overview");

  const tabs: { id: ActiveTab; label: string; icon: React.ReactNode }[] = [
    {
      id: "overview",
      label: t("analytics.member.tabs.overview"),
      icon: <FiBarChart className="w-4 h-4" />,
    },
    {
      id: "performance",
      label: t("analytics.member.tabs.performance"),
      icon: <FiTrendingUp className="w-4 h-4" />,
    },
    {
      id: "engagement",
      label: t("analytics.member.tabs.engagement"),
      icon: <FiUsers className="w-4 h-4" />,
    },
  ];

  return (
    <div className="space-y-6" dir={isRTL ? "rtl" : "ltr"}>
      {/* Header */}
      <div className={`flex items-center ${isRTL ? 'flex-row-reverse' : ''} justify-between`}>
        <div className={isRTL ? 'text-right' : 'text-left'}>
          <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{t("analytics.member.title")}</h2>
          <p className="text-gray-600 dark:text-gray-400">
            {t("analytics.member.subtitle")}
          </p>
        </div>
        {/* Remove Export Data and Member Campaign buttons from MemberAnalytics header */}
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
          <FunnelChart funnel={funnel} />
          <StatusPieChart memberStatus={memberStatus} />
        </div>
      )}

      {activeTab === "performance" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <MembersTable
            title={t("analytics.member.topSpenders")}
            kind="spend"
            members={topSpenders}
            icon={<FiDollarSign className="w-6 h-6 text-green-600 dark:text-green-400" />}
            iconColor="bg-green-100"
          />
          <MembersTable
            title={t("analytics.member.longestMembers")}
            kind="tenure"
            members={longestMembers}
            icon={<FiClock className="w-6 h-6 text-blue-600 dark:text-blue-400" />}
            iconColor="bg-blue-100"
          />
        </div>
      )}

      {activeTab === "engagement" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <NoShowsTable noShows={noShows} />
          <LTVTrendChart ltvTrend={ltvTrend} />
        </div>
      )}
    </div>
  );
}

// Default data for demonstration
