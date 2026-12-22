import * as React from "react";
import { AnimatePresence } from "framer-motion";
import {
  FiUser,
  FiMail,
  FiPhone,
  FiMapPin,
  FiCalendar,
  FiHeart,
  FiFileText,
  FiActivity,
  FiTrendingUp,
} from "react-icons/fi";
import { SmartModal } from "../../ui/SmartModal";
import { Member } from "../../../types/member";
import { useTranslation } from "react-i18next";
import { useRTL } from "../../../hooks/useRTL";
import MemberAppAccess from "../MemberAppAccess";
import MemberGoalsPanel from "../MemberGoalsPanel";
import MembershipHistory from "../MembershipHistory";
import MemberTrainingLog from "../MemberTrainingLog";
import Can from "../../auth/Can";
import { useAuth } from "../../../contexts/AuthContext";
import { fetchMemberActivity, type MemberActivity } from "../../../api/memberActivity";
import { useBusinessKind } from "../../../hooks/useBusinessKind";
import { supabase } from "../../../supabaseClient";
import { formatDay } from "../goalFormat";
import type { TableMember } from "../../../utils/memberTableRow";

interface ViewMemberProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  member?: Member | null;
  /** After something the list shows changed here: the goal, a freeze, a cancellation. */
  onMemberChanged?: () => void;
  modalRef?: React.RefObject<HTMLDivElement>;
}

const ViewMemberProfileModal: React.FC<ViewMemberProfileModalProps> = ({
  isOpen,
  onClose,
  member,
  onMemberChanged,
}) => {
  const { t, i18n } = useTranslation();
  const { isRTL } = useRTL();
  const { can } = useAuth();
  const memberId = member?.id;
  const maySeeVisits = can("members.manage");
  // Null until it is known, or when it can't be: then nothing is claimed about their visits.
  const [visits, setVisits] = React.useState<MemberActivity | null>(null);
  React.useEffect(() => {
    setVisits(null);
    if (!isOpen || !memberId || !maySeeVisits) return;
    let live = true;
    fetchMemberActivity([memberId])
      .then((found) => live && setVisits(found.get(memberId) ?? null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [isOpen, memberId, maySeeVisits]);

  const { isTrainer } = useBusinessKind();
  // The list opens this with its own row, which knows a little more than a Member.
  const row = member as Partial<TableMember> | null | undefined;
  const trainerId = member?.trainer_id ?? row?.assignedTrainerId;
  // Left out until (and unless) the name is known: an id says nothing to anyone.
  const [trainerName, setTrainerName] = React.useState<string | null>(null);
  React.useEffect(() => {
    setTrainerName(null);
    if (!isOpen || !trainerId) return;
    let live = true;
    void supabase
      .from("trainers")
      .select("first_name, last_name")
      .eq("id", trainerId)
      .maybeSingle()
      .then(({ data }) => {
        if (live && data) setTrainerName([data.first_name, data.last_name].filter(Boolean).join(" ") || null);
      });
    return () => {
      live = false;
    };
  }, [isOpen, trainerId]);

  if (!member) {
    return null;
  }

  const memberName = member.name ?? t("members.member");
  const status = member.status ?? "inactive";
  const membershipLabel =
    member.membership_type ?? member.membershipType ?? t("members.profileView.standard");
  const avatarInitials = memberName
    .split(" ")
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const joinDateValue = member.join_date ?? member.joinDate ?? member.created_at;
  const healthConditions = member.health_conditions ?? member.medical_conditions ?? [];

  const getStatusColor = (status: string) => {
    switch (status) {
      case "active":
        return "bg-emerald-100 text-emerald-800";
      case "inactive":
        return "bg-gray-100 text-gray-800";
      case "pending":
        return "bg-yellow-100 text-yellow-800";
      default:
        return "bg-gray-100 text-gray-800";
    }
  };

  const getMembershipColor = (type: string) => {
    switch (type) {
      case "Premium":
        return "bg-rose-100 text-rose-800";
      case "Standard":
        return "bg-sky-100 text-sky-800";
      case "Basic":
        return "bg-gray-100 text-gray-800";
      case "VIP":
        return "bg-purple-100 text-purple-800";
      case "Student":
        return "bg-green-100 text-green-800";
      default:
        return "bg-gray-100 text-gray-800";
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <SmartModal
          isOpen={isOpen}
          onClose={onClose}
          title={t("members.viewProfileTitle")}
          subtitle={t("members.viewProfileSubtitle")}
        >
          <div className="space-y-8 text-start" dir={isRTL ? "rtl" : "ltr"}>
            {/* Header with Avatar and Basic Info */}
            <div className="flex items-start gap-5 pb-6 border-b border-gray-100 dark:border-gray-700">
              <div className="w-20 h-20 rounded-2xl bg-gray-600 flex items-center justify-center shadow-lg ring-4 ring-sky-100 flex-shrink-0">
                <span className="text-white font-semibold text-xl">
                  {avatarInitials}
                </span>
              </div>
              <div className="flex-1 text-start">
                <h2 className="text-lg font-semibold text-gray-900 dark:text-white mb-1">
                  {memberName}
                </h2>
                <p className="text-gray-600 dark:text-gray-400 font-medium mb-3">
                  {member.email}
                </p>
                <div className="flex items-center gap-3 flex-wrap">
                  <span
                    className={`inline-flex items-center px-3 py-1 rounded-xl text-xs font-semibold ${getStatusColor(
                      status,
                    )}`}
                  >
                    {status === "active" ? t("common.active") : t("common.inactive")}
                  </span>
                  <span
                    className={`inline-flex items-center px-3 py-1 rounded-xl text-xs font-semibold ${getMembershipColor(
                      membershipLabel,
                    )}`}
                  >
                    {membershipLabel}
                  </span>
                </div>
                {row?.endsOn && (
                  <p className="mt-2 text-sm font-medium text-amber-800 dark:text-amber-300">
                    {t("members.profileView.ending", { date: formatDay(row.endsOn, i18n.language) })}
                  </p>
                )}
              </div>
            </div>

            {/* Contact Information */}
            <div className="space-y-4">
              <h3 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                <FiUser className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                <span>{t("members.contactInformation")}</span>
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="flex items-center gap-3 p-4 bg-white dark:bg-white/[0.04] rounded-xl">
                  <div className="flex-shrink-0 [&_svg]:w-4 [&_svg]:h-4">
                    <FiMail className="w-4 h-4 text-gray-500 dark:text-gray-400" />
                  </div>
                  <div className="text-start">
                    <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-0.5">{t("members.email")}</p>
                    <p className="text-sm font-medium text-gray-900 dark:text-white">
                      {member.email}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3 p-4 bg-white dark:bg-white/[0.04] rounded-xl">
                  <div className="flex-shrink-0 [&_svg]:w-4 [&_svg]:h-4">
                    <FiPhone className="w-4 h-4 text-gray-500 dark:text-gray-400" />
                  </div>
                  <div className="text-start">
                    <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-0.5">{t("members.phone")}</p>
                    <p className="text-sm font-medium text-gray-900 dark:text-white">
                      {member.phone}
                    </p>
                  </div>
                </div>

                {member.address && (
                  <div className="flex items-center gap-3 p-4 bg-gray-50 dark:bg-white/[0.04] rounded-xl border border-gray-100 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors md:col-span-2">
                    <div className="[&_svg]:w-4 [&_svg]:h-4">
                      <FiMapPin className="w-4 h-4 text-gray-500 dark:text-gray-400" />
                    </div>
                    <div className="flex-1">
                      <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-0.5">{t("members.address")}</p>
                      <p className="text-sm font-medium text-gray-900 dark:text-white">
                        {member.address}
                      </p>
                    </div>
                  </div>
                )}

                {member.emergency_contact && (
                  <div className="flex items-center gap-3 p-4 bg-gray-50 dark:bg-white/[0.04] rounded-xl border border-gray-100 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">
                    <div className="[&_svg]:w-4 [&_svg]:h-4">
                      <FiPhone className="w-4 h-4 text-gray-500 dark:text-gray-400" />
                    </div>
                    <div>
                      <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-0.5">{t("members.profileView.emergency")}</p>
                      <p className="text-sm font-medium text-gray-900 dark:text-white">
                        {member.emergency_contact}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Membership Details */}
            <div className="space-y-4">
              <h3 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                <FiCalendar className="w-5 h-5" />
                {t("members.profileView.membership")}
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="flex items-center gap-3 p-4 bg-gray-50 dark:bg-white/[0.04] rounded-xl border border-gray-100 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">
                  <div className="[&_svg]:w-4 [&_svg]:h-4">
                    <FiCalendar className="w-4 h-4 text-gray-500 dark:text-gray-400" />
                  </div>
                  <div>
                    <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-0.5">{t("members.joinDate")}</p>
                    <p className="text-sm font-medium text-gray-900 dark:text-white">
                      {joinDateValue
                        ? new Date(joinDateValue).toLocaleDateString(i18n.language)
                        : t("members.profileView.unknown")}
                    </p>
                  </div>
                </div>

                {visits && (
                  <div className="flex items-center gap-3 p-4 bg-gray-50 dark:bg-white/[0.04] rounded-xl border border-gray-100 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">
                    <div className="[&_svg]:w-4 [&_svg]:h-4">
                      <FiActivity className="w-4 h-4 text-gray-500 dark:text-gray-400" />
                    </div>
                    <div>
                      <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-0.5">{t("members.profileView.lastVisit")}</p>
                      <p className="text-sm font-medium text-gray-900 dark:text-white">
                        {visits.lastVisitOn
                          ? formatDay(visits.lastVisitOn, i18n.language)
                          : t(visits.quietDays === null ? "members.activity.notRecorded" : "members.activity.noVisitYet")}
                      </p>
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-3 p-4 bg-gray-50 dark:bg-white/[0.04] rounded-xl border border-gray-100 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">
                  <div className="[&_svg]:w-4 [&_svg]:h-4">
                    <FiTrendingUp className="w-4 h-4 text-gray-500 dark:text-gray-400" />
                  </div>
                  <div>
                    <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-0.5">{t("members.membershipType")}</p>
                    <p className="text-sm font-medium text-gray-900 dark:text-white">
                      {membershipLabel}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Health conditions given at intake */}
            {healthConditions.length > 0 && (
              <div className="space-y-4">
                <h3 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                  <FiHeart className="w-5 h-5" aria-hidden="true" />
                  {t("members.profileView.health")}
                </h3>
                <div className="flex flex-wrap gap-2">
                  {healthConditions.map((condition) => {
                    // Known conditions are stored as keys (asthma, back_pain); typed-in ones are shown as written.
                    const key = `members.conditionOptions.${condition}`;
                    return (
                      <span
                        key={condition}
                        className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200"
                      >
                        {i18n.exists(key) ? t(key) : condition}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {/* The trainer this member is assigned to. A personal trainer's clients are all
                their own, so there it would only say their own name. */}
            {trainerId && trainerName && !isTrainer && (
              <div className="space-y-4" data-testid="assigned-trainer">
                <h3 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                  <FiUser className="w-5 h-5" aria-hidden="true" />
                  {t("members.profileView.trainer")}
                </h3>
                <p className="bg-gray-50 dark:bg-white/[0.04] rounded-lg p-4 text-sm font-medium text-gray-900 dark:text-white">{trainerName}</p>
              </div>
            )}

            {/* MTDRB Go customer app */}
            {member.id && <MemberAppAccess memberId={member.id} memberName={memberName} />}

            {/* The membership's history, goals, progress and the training log: members.manage, as in the database */}
            {member.id && (
              <Can permission="members.manage">
                <MembershipHistory memberId={member.id} memberName={memberName} onChanged={onMemberChanged} />
                <MemberGoalsPanel memberId={member.id} onGoalChanged={onMemberChanged} />
                <MemberTrainingLog memberId={member.id} />
              </Can>
            )}

            {/* Notes */}
            {member.notes && (
              <div className="space-y-4">
                <h3 className="text-base font-semibold text-gray-900 dark:text-white flex items-center gap-2">
                  <FiFileText className="w-5 h-5" />
                  {t("common.notes")}
                </h3>

                <div className="bg-gray-50 dark:bg-white/[0.04] rounded-lg p-4">
                  <p className="text-gray-900 dark:text-white whitespace-pre-wrap">
                    {member.notes}
                  </p>
                </div>
              </div>
            )}

          </div>
        </SmartModal>
      )}
    </AnimatePresence>
  );
};

export default ViewMemberProfileModal;
