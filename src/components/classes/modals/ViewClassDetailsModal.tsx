import React, { useState, useEffect } from "react";
import { m as motion } from "framer-motion";
import {
  FiUsers,
  FiCalendar,
  FiClock,
  FiTrendingUp,
  FiCheck,
  FiX,
  FiAlertCircle,
  FiDollarSign,
} from "react-icons/fi";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Title,
  Tooltip,
  Legend,
} from "chart.js";
import { Line, Bar } from "react-chartjs-2";
import { UnifiedModal } from "../../ui/UnifiedModal";
import { useTranslation } from "react-i18next";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { formatMoney } from "../../../utils/formatMoney";
import { useSmartClassModal } from "../../../hooks/useSmartClassModal";
import { useTheme } from "../../../contexts/ThemeContext";
import { supabase } from "../../../supabaseClient";
import { toLocalDateString } from "../../../utils/analyticsRange";

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Title,
  Tooltip,
  Legend,
);

interface ClassMember {
  id: string;
  name: string;
  email: string;
  status: "enrolled" | "waitlist" | "attended" | "no-show";
  joined_date: string;
  attendance_history: number;
}

interface ClassAnalytics {
  total_enrolled: number;
  total_waitlist: number;
  attendance_rate: number;
  revenue: number;
  capacity_utilization: number;
  popular_time_slot: boolean;
  trainer_rating: number;
}

interface EnrollmentTrendPoint {
  date: string;
  count: number;
}

interface AttendancePatternPoint {
  status: string;
  count: number;
}

interface ViewClassDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  classId: string;
  onSuccess?: () => void;
  isPro?: boolean;
}

// classData.start_time/end_time are "HH:mm" strings on the same day
const getClassDurationMinutes = (startTime?: string, endTime?: string) => {
  if (!startTime || !endTime) return 0;
  const [startH, startM] = startTime.split(":").map(Number);
  const [endH, endM] = endTime.split(":").map(Number);
  if ([startH, startM, endH, endM].some((n) => Number.isNaN(n))) return 0;
  return Math.max(0, endH * 60 + endM - (startH * 60 + startM));
};

const ViewClassDetailsModal: React.FC<ViewClassDetailsModalProps> = ({
  isOpen,
  onClose,
  classId,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  onSuccess,
  isPro = false,
}) => {
  const { t, i18n } = useTranslation();
  const { config: gymConfig } = useGymConfig();
  const money = (value: number) => formatMoney(value, gymConfig.currency, i18n.language);
  const statusLabel = (status: string) =>
    i18n.exists(`classes.detailsView.statuses.${status}`) ? t(`classes.detailsView.statuses.${status}`) : status;
  const { isDark } = useTheme();
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [_loading, setLoading] = useState(false);
  const [members, setMembers] = useState<ClassMember[]>([]);
  const [memberFilter, setMemberFilter] = useState<
    "all" | "enrolled" | "waitlist"
  >("all");
  const [analytics, setAnalytics] = useState<ClassAnalytics | null>(null);
  const [enrollmentTrend, setEnrollmentTrend] = useState<EnrollmentTrendPoint[]>([]);
  const [attendancePattern, setAttendancePattern] = useState<AttendancePatternPoint[]>([]);
  const [activeTab, setActiveTab] = useState<
    "overview" | "members" | "analytics"
  >("overview");

  const { classData, fetchClass } = useSmartClassModal({ classId, isPro });

  // Load class data when modal opens
  useEffect(() => {
    if (isOpen && classId) {
      fetchClass();
      loadClassDetails();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, classId]);

  const loadClassDetails = async () => {
    try {
      const { data: classRow } = await supabase
        .from("classes")
        .select("capacity, price, trainer_id")
        .eq("id", classId)
        .single();

      const { data: bookingRows } = await supabase
        .from("class_bookings")
        .select("member_id, status, check_in_time, created_at, members(first_name, last_name, email)")
        .eq("class_id", classId)
        .neq("status", "cancelled");

      const { data: waitlistRows } = await supabase
        .from("class_waitlist")
        .select("member_id, created_at, members(first_name, last_name, email)")
        .eq("class_id", classId)
        .order("position", { ascending: true });

      const memberName = (m: { first_name?: string | null; last_name?: string | null } | null) =>
        `${m?.first_name || ""} ${m?.last_name || ""}`.trim() || t("classes.detailsView.unknownMember");

      const bookedMembers: ClassMember[] = (bookingRows || []).map((b) => ({
        id: b.member_id,
        name: memberName(b.members as { first_name?: string; last_name?: string } | null),
        email: (b.members as { email?: string } | null)?.email || "",
        status: b.status === "attended" ? "attended" : b.status === "no-show" ? "no-show" : "enrolled",
        joined_date: b.created_at,
        attendance_history: 0,
      }));

      const waitlistedMembers: ClassMember[] = (waitlistRows || []).map((w) => ({
        id: w.member_id,
        name: memberName(w.members as { first_name?: string; last_name?: string } | null),
        email: (w.members as { email?: string } | null)?.email || "",
        status: "waitlist",
        joined_date: w.created_at,
        attendance_history: 0,
      }));

      // Real per-member historical attendance rate across all their bookings
      const memberIds = Array.from(
        new Set(bookedMembers.map((m) => m.id).filter(Boolean)),
      );
      if (memberIds.length > 0) {
        const { data: historyRows } = await supabase
          .from("class_bookings")
          .select("member_id, check_in_time")
          .in("member_id", memberIds);

        const totals = new Map<string, { total: number; checkedIn: number }>();
        (historyRows || []).forEach((r) => {
          const entry = totals.get(r.member_id) || { total: 0, checkedIn: 0 };
          entry.total += 1;
          if (r.check_in_time) entry.checkedIn += 1;
          totals.set(r.member_id, entry);
        });

        bookedMembers.forEach((m) => {
          const entry = totals.get(m.id);
          m.attendance_history = entry && entry.total > 0
            ? Math.round((entry.checkedIn / entry.total) * 100)
            : 0;
        });
      }

      setMembers([...bookedMembers, ...waitlistedMembers]);

      const capacity = classRow?.capacity || 0;
      const price = classRow?.price || 0;
      const enrolledCount = bookedMembers.length;
      const checkedInCount = bookedMembers.filter((m) => m.status === "attended").length;
      const noShowCount = bookedMembers.filter((m) => m.status === "no-show").length;

      let trainerRating = 0;
      if (classRow?.trainer_id) {
        const { data: trainerRow } = await supabase
          .from("trainers")
          .select("rating")
          .eq("id", classRow.trainer_id)
          .single();
        trainerRating = trainerRow?.rating || 0;
      }

      setAnalytics({
        total_enrolled: enrolledCount,
        total_waitlist: waitlistedMembers.length,
        attendance_rate:
          enrolledCount > 0 ? Math.round((checkedInCount / enrolledCount) * 100) : 0,
        revenue: price * enrolledCount,
        capacity_utilization:
          capacity > 0 ? Math.round((enrolledCount / capacity) * 100) : 0,
        popular_time_slot: capacity > 0 && enrolledCount / capacity >= 0.8,
        trainer_rating: trainerRating,
      });

      const trendMap = new Map<string, number>();
      (bookingRows || []).forEach((b) => {
        const day = toLocalDateString(new Date(b.created_at));
        trendMap.set(day, (trendMap.get(day) || 0) + 1);
      });
      setEnrollmentTrend(
        Array.from(trendMap.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([date, count]) => ({ date, count })),
      );

      setAttendancePattern([
        { status: "enrolled", count: enrolledCount - checkedInCount - noShowCount },
        { status: "attended", count: checkedInCount },
        { status: "no_show", count: noShowCount },
      ]);
    } catch (error) {
      console.error("Error loading class details:", error);
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case "enrolled":
        return "bg-green-100 text-green-800";
      case "waitlist":
        return "bg-yellow-100 text-yellow-800";
      case "attended":
        return "bg-blue-100 text-blue-800";
      case "no-show":
        return "bg-red-100 text-red-800";
      default:
        return "bg-gray-100 text-gray-800";
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case "enrolled":
        return <FiCheck className="h-3 w-3" />;
      case "waitlist":
        return <FiClock className="h-3 w-3" />;
      case "attended":
        return <FiTrendingUp className="h-3 w-3" />;
      case "no-show":
        return <FiX className="h-3 w-3" />;
      default:
        return <FiAlertCircle className="h-3 w-3" />;
    }
  };

  if (!classData) {
    return (
      <UnifiedModal
        isOpen={isOpen}
        onClose={onClose}
        title={t("classes.classDetailsTitle")}
        subtitle={t("classes.settingsForm.loading")}
        maxWidth="5xl"
        slideFrom="right"
      >
        <div className="flex items-center justify-center py-12">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
        </div>
      </UnifiedModal>
    );
  }

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={onClose}
      title={t("classes.detailsView.title")}
      subtitle={classData.name}
      maxWidth="5xl"
      slideFrom="right"
      footer={
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-4">
            <div className="flex items-center space-x-2 px-3 py-2 bg-blue-100 dark:bg-blue-900/30 rounded-lg border border-blue-200 dark:border-blue-800">
              <FiUsers className="h-4 w-4 text-blue-700 dark:text-blue-300" />
              <span className="text-sm font-medium text-blue-800 dark:text-blue-200">
                {analytics?.total_enrolled || 0} enrolled
              </span>
            </div>
            {(analytics?.total_waitlist ?? 0) > 0 && (
              <div className="flex items-center space-x-2 px-3 py-2 bg-amber-100 dark:bg-amber-900/30 rounded-lg border border-amber-200 dark:border-amber-800">
                <FiClock className="h-4 w-4 text-amber-700 dark:text-amber-300" />
                <span className="text-sm font-medium text-amber-800 dark:text-amber-200">
                  {analytics?.total_waitlist ?? 0} on waitlist
                </span>
              </div>
            )}
          </div>
          <div className="flex items-center space-x-3">
            <button
              onClick={onClose}
              className="px-6 py-2.5 text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 hover:border-gray-400 transition-all duration-200 font-medium"
            >
              {t("common.close")}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-6">
        {/* Class Header */}
        <div className="p-6 bg-blue-600 rounded-xl text-white relative overflow-hidden shadow-lg">
          <div className="absolute inset-0 bg-black/5"></div>
          <div className="relative flex items-center justify-between">
            <div>
              <div className="flex items-center space-x-3 mb-2">
                <h2 className="text-base font-semibold text-white drop-shadow-sm">{classData.name}</h2>
              </div>
              <p className="text-blue-100 mt-1 font-medium">
                {new Date(classData.date).toLocaleDateString(i18n.language, {
                  weekday: "long",
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                })}
              </p>
              <p className="text-blue-100 flex items-center space-x-2 mt-1">
                <FiClock className="h-4 w-4" />
                <span className="font-medium">{classData.start_time} - {classData.end_time}</span>
                <span className="text-blue-200">•</span>
                <span className="font-medium">{classData.trainer_name || "No trainer assigned"}</span>
              </p>
            </div>
            <div className="text-right">
              <div className="text-2xl font-bold text-white drop-shadow-sm">
                {classData.enrolled_count}/{classData.capacity}
              </div>
              <div className="text-blue-100 text-sm font-medium">{t("classes.detailsView.enrolled")}</div>
              <div className="mt-2">
                <div className="w-24 h-2 bg-white/30 rounded-full overflow-hidden backdrop-blur-sm">
                  <div 
                    className="h-full bg-white rounded-full transition-all duration-300 shadow-sm"
                    style={{ 
                      width: `${Math.min((classData.enrolled_count / classData.capacity) * 100, 100)}%` 
                    }}
                  ></div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="border-b border-light-200 dark:border-dark-600">
          <nav className="flex space-x-8">
            {[
              {
                id: "overview",
                label: t("classes.detailsView.tabs.overview"),
                icon: <FiCalendar className="h-4 w-4" />,
              },
              {
                id: "members",
                label: t("classes.detailsView.tabs.members"),
                icon: <FiUsers className="h-4 w-4" />,
              },
              {
                id: "analytics",
                label: t("classes.detailsView.tabs.analytics"),
                icon: <FiTrendingUp className="h-4 w-4" />,
              },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as "overview" | "members" | "analytics")}
                className={`flex items-center space-x-2 py-3 px-1 border-b-2 font-medium text-sm transition-all duration-200 ${
                  activeTab === tab.id
                    ? "border-blue-500 text-blue-600 bg-blue-50 dark:bg-blue-900/10"
                    : "border-transparent text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200 hover:border-gray-300"
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            ))}
          </nav>
        </div>

        {/* Tab Content */}
        <div className="min-h-[400px]">
          {activeTab === "overview" && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-6"
            >
              {/* Quick Stats */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 bg-green-50 dark:bg-green-900/20 rounded-lg">
                  <div className="flex items-center space-x-3">
                    <div>
                      <p className="text-sm text-green-600 dark:text-green-400 font-medium">
                        {t("classes.detailsView.attendanceRate")}
                      </p>
                      <p className="text-xl font-bold text-green-700 dark:text-green-300">
                        {analytics?.attendance_rate || 0}%
                      </p>
                    </div>
                  </div>
                </div>

                <div className="p-4 bg-blue-50 dark:bg-blue-900/20 rounded-lg">
                  <div className="flex items-center space-x-3">
                    <div>
                      <p className="text-sm text-blue-600 dark:text-blue-400 font-medium">
                        {t("classes.detailsView.capacityUse")}
                      </p>
                      <p className="text-xl font-bold text-blue-700 dark:text-blue-300">
                        {analytics?.capacity_utilization || 0}%
                      </p>
                    </div>
                  </div>
                </div>

                <div className="p-4 bg-yellow-50 dark:bg-yellow-900/20 rounded-lg">
                  <div className="flex items-center space-x-3">
                    <div>
                      <p className="text-sm text-yellow-600 dark:text-yellow-400 font-medium">
                        {t("classes.detailsView.trainerRating")}
                      </p>
                      <p className="text-xl font-bold text-yellow-700 dark:text-yellow-300">
                        {analytics?.trainer_rating || 0}/5
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Class Details */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="p-5 bg-whitebg-dark-800 rounded-xl border border-light-200 dark:border-dark-600 shadow-sm hover:shadow-md transition-all duration-200">
                  <div className="flex items-center space-x-2 mb-4">
                    <div className=" [&_svg]:w-4 [&_svg]:h-4">
                      <FiCalendar className="h-4 w-4 text-brand-600" />
                    </div>
                    <h3 className="text-sm font-semibold text-dark-900 dark:text-white">
                      {t("classes.form.info")}
                    </h3>
                  </div>
                  <div className="space-y-3 text-sm">
                    <div className="flex justify-between items-center py-2 border-b border-light-100 dark:border-dark-700 last:border-b-0">
                      <span className="text-light-600 dark:text-dark-400">
                        {t("classes.detailsView.typeLabel")}
                      </span>
                      <span className="text-dark-900 dark:text-white font-medium">
                        {classData.type || t("classes.detailsView.general")}
                      </span>
                    </div>
                    <div className="flex justify-between items-center py-2 border-b border-light-100 dark:border-dark-700 last:border-b-0">
                      <span className="text-light-600 dark:text-dark-400">
                        {t("classes.detailsView.durationLabel")}
                      </span>
                      <span className="text-dark-900 dark:text-white font-medium">
                        {t("classes.detailsView.minutes", { count: getClassDurationMinutes(classData.start_time, classData.end_time) })}
                      </span>
                    </div>
                    <div className="flex justify-between items-center py-2 border-b border-light-100 dark:border-dark-700 last:border-b-0">
                      <span className="text-light-600 dark:text-dark-400">
                        {t("classes.detailsView.locationLabel")}
                      </span>
                      <span className="text-dark-900 dark:text-white font-medium">
                        {classData.location || t("classes.detailsView.notSet")}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="p-5 bg-whitebg-dark-800 rounded-xl border border-light-200 dark:border-dark-600 shadow-sm hover:shadow-md transition-all duration-200">
                  <div className="flex items-center space-x-2 mb-4">
                    <div className=" [&_svg]:w-4 [&_svg]:h-4">
                      <FiDollarSign className="h-4 w-4 text-green-600 dark:text-green-400" />
                    </div>
                    <h3 className="text-sm font-semibold text-dark-900 dark:text-white">
                      {t("classes.detailsView.financial")}
                    </h3>
                  </div>
                  <div className="space-y-3 text-sm">
                    <div className="flex justify-between items-center py-2 border-b border-light-100 dark:border-dark-700 last:border-b-0">
                      <span className="text-light-600 dark:text-dark-400">
                        {t("classes.detailsView.revenueLabel")}
                      </span>
                      <span className="text-green-600 dark:text-green-400 font-semibold">
                        {money(analytics?.revenue || 0)}
                      </span>
                    </div>
                    <div className="flex justify-between items-center py-2 border-b border-light-100 dark:border-dark-700 last:border-b-0">
                      <span className="text-light-600 dark:text-dark-400">
                        {t("classes.detailsView.popularTime")}
                      </span>
                      <span className={`font-medium ${analytics?.popular_time_slot ? 'text-green-600 dark:text-green-400' : 'text-orange-600 dark:text-orange-400'}`}>
                        {analytics?.popular_time_slot ? t("common.yes") : t("common.no")}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === "members" && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-dark-900 dark:text-white">
                  Class Members ({members.length})
                </h3>
                <div className="flex items-center space-x-2">
                  <span className="text-xs text-light-600 dark:text-dark-400">
                    {t("classes.detailsView.filter")}
                  </span>
                  <select
                    aria-label={t("classes.detailsView.filter")}
                    className="text-xs border border-light-200 dark:border-dark-600 rounded-lg ps-2 pe-9 py-1 bg-light-50 dark:bg-dark-700"
                    value={memberFilter}
                    onChange={(e) =>
                      setMemberFilter(e.target.value as "all" | "enrolled" | "waitlist")
                    }
                  >
                    <option value="all">{t("classes.detailsView.allMembers")}</option>
                    <option value="enrolled">{t("classes.detailsView.enrolled")}</option>
                    <option value="waitlist">{t("classes.detailsView.waitlist")}</option>
                  </select>
                </div>
              </div>

              <div className="space-y-3">
                {members
                  .filter((member) => {
                    if (memberFilter === "all") return true;
                    if (memberFilter === "waitlist") return member.status === "waitlist";
                    return member.status !== "waitlist";
                  })
                  .map((member, index) => (
                  <motion.div
                    key={member.id}
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: index * 0.1 }}
                    className="p-4 border border-light-200 dark:border-dark-600 rounded-xl bg-light-50 dark:bg-dark-700"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center space-x-3">
                        <div className="flex items-center space-x-2">
                          {getStatusIcon(member.status)}
                          <span
                            className={`text-xs px-2 py-1 rounded-full ${getStatusColor(member.status)}`}
                          >
                            {statusLabel(member.status)}
                          </span>
                        </div>
                        <div>
                          <div className="flex items-center space-x-2">
                            <h4 className="text-sm font-semibold text-dark-900 dark:text-white">
                              {member.name}
                            </h4>
                          </div>
                          <p className="text-xs text-light-600 dark:text-dark-400">
                            {member.email}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center space-x-4 text-xs">
                        <div className="text-center">
                          <div className="text-light-600 dark:text-dark-400">
                            {t("classes.detailsView.joined")}
                          </div>
                          <div className="font-medium text-dark-900 dark:text-white">
                            {new Date(member.joined_date).toLocaleDateString(i18n.language)}
                          </div>
                        </div>
                        <div className="text-center">
                          <div className="text-light-600 dark:text-dark-400">
                            {t("classes.detailsView.attendance")}
                          </div>
                          <div className="font-medium text-dark-900 dark:text-white">
                            {member.attendance_history}%
                          </div>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                ))}
              </div>
            </motion.div>
          )}

          {activeTab === "analytics" && (
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-6"
            >
              {/* Analytics Charts */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="p-4 bg-light-50 dark:bg-dark-700 rounded-xl border border-light-200 dark:border-dark-600">
                  <h3 className="text-sm font-semibold text-dark-900 dark:text-white mb-3">
                    {t("classes.detailsView.enrollmentTrend")}
                  </h3>
                  <div className="h-32">
                    {enrollmentTrend.length > 0 ? (
                      <Line
                        data={{
                          labels: enrollmentTrend.map((p) =>
                            new Date(p.date).toLocaleDateString(i18n.language, {
                              month: "short",
                              day: "numeric",
                            }),
                          ),
                          datasets: [
                            {
                              label: t("classes.detailsView.bookings"),
                              data: enrollmentTrend.map((p) => p.count),
                              borderColor: "#3B82F6",
                              backgroundColor: "rgba(59, 130, 246, 0.2)",
                              tension: 0.3,
                              fill: true,
                            },
                          ],
                        }}
                        options={{
                          responsive: true,
                          maintainAspectRatio: false,
                          plugins: { legend: { display: false } },
                          scales: {
                            y: {
                              beginAtZero: true,
                              ticks: { precision: 0, color: isDark ? "#cbd5e1" : "#475569" },
                              grid: { color: isDark ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.1)" },
                            },
                            x: {
                              ticks: { color: isDark ? "#cbd5e1" : "#475569" },
                              grid: { display: false },
                            },
                          },
                        }}
                      />
                    ) : (
                      <div className="h-full bg-gray-100 dark:bg-gray-800 rounded-lg flex items-center justify-center">
                        <span className="text-sm text-gray-500 dark:text-gray-400">{t("classes.detailsView.noBookings")}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div className="p-4 bg-light-50 dark:bg-dark-700 rounded-xl border border-light-200 dark:border-dark-600">
                  <h3 className="text-sm font-semibold text-dark-900 dark:text-white mb-3">
                    {t("classes.detailsView.attendancePattern")}
                  </h3>
                  <div className="h-32">
                    {attendancePattern.some((p) => p.count > 0) ? (
                      <Bar
                        data={{
                          labels: attendancePattern.map((p) => statusLabel(p.status)),
                          datasets: [
                            {
                              label: t("classes.detailsView.tabs.members"),
                              data: attendancePattern.map((p) => p.count),
                              backgroundColor: ["#3B82F6", "#10B981", "#EF4444"],
                              borderRadius: 4,
                            },
                          ],
                        }}
                        options={{
                          responsive: true,
                          maintainAspectRatio: false,
                          plugins: { legend: { display: false } },
                          scales: {
                            y: {
                              beginAtZero: true,
                              ticks: { precision: 0, color: isDark ? "#cbd5e1" : "#475569" },
                              grid: { color: isDark ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.1)" },
                            },
                            x: {
                              ticks: { color: isDark ? "#cbd5e1" : "#475569" },
                              grid: { display: false },
                            },
                          },
                        }}
                      />
                    ) : (
                      <div className="h-full bg-gray-100 dark:bg-gray-800 rounded-lg flex items-center justify-center">
                        <span className="text-sm text-gray-500 dark:text-gray-400">{t("classes.detailsView.noBookings")}</span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Performance Metrics */}
              <div className="p-4 bg-light-50 dark:bg-dark-700 rounded-xl border border-light-200 dark:border-dark-600">
                <h3 className="text-sm font-semibold text-dark-900 dark:text-white mb-3">
                  {t("classes.detailsView.performance")}
                </h3>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                  <div className="text-center">
                    <div className="text-2xl font-bold text-green-600 dark:text-green-400">
                      {analytics?.attendance_rate || 0}%
                    </div>
                    <div className="text-light-600 dark:text-dark-400">
                      {t("classes.detailsView.attendanceRate")}
                    </div>
                  </div>
                  <div className="text-center">
                    <div className="text-2xl font-bold text-blue-600 dark:text-blue-400">
                      {analytics?.capacity_utilization || 0}%
                    </div>
                    <div className="text-light-600 dark:text-dark-400">
                      {t("classes.detailsView.capacityUsed")}
                    </div>
                  </div>
                  <div className="text-center">
                    <div className="text-2xl font-bold text-yellow-600">
                      {analytics?.trainer_rating || 0}/5
                    </div>
                    <div className="text-light-600 dark:text-dark-400">
                      {t("classes.detailsView.trainerRating")}
                    </div>
                  </div>
                  <div className="text-center">
                    <div className="text-2xl font-bold text-purple-600">
                      {money(analytics?.revenue || 0)}
                    </div>
                    <div className="text-light-600 dark:text-dark-400">
                      {t("classes.detailsView.revenue")}
                    </div>
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </div>
      </div>
    </UnifiedModal>
  );
};

export default ViewClassDetailsModal;
