import React from "react";
import {
  FiRefreshCw,
  FiEdit,
  FiTrash2,
  FiEye,
  FiMessageCircle,
  FiClock,
  FiCheckCircle,
  FiXCircle,
  FiPauseCircle,
  FiUser,
  FiChevronLeft,
  FiChevronRight,
  FiChevronsLeft,
  FiChevronsRight,
  FiUserX,
} from "react-icons/fi";
import { m as motion, AnimatePresence } from "framer-motion";
import toast from "react-hot-toast";
import i18n from "../../i18n";
import { isMemberGoalType } from "../../utils/memberGoalTypes";
import { daysUntil, memberStanding, type MemberStanding, type TableMember } from "../../utils/memberTableRow";
import { toZonedDateString } from "../../utils/periodBoundaries";
import { useGymConfig } from "../../contexts/gym-config-context";
import { usePermissions } from "../../hooks/usePermissions";
import { useTranslation } from "react-i18next";
import { useRTL } from "../../hooks/useRTL";
import type { MemberActivity } from "../../api/memberActivity";
import { whatsAppLink } from "../../utils/whatsappLink";
import { whatsAppTemplate, type WhatsAppTemplate } from "./whatsAppTemplate";
import RiskTags from "./RiskTags";

type Member = TableMember;
export type SmartMember = Member;

interface SmartMemberTableProps {
  members: Member[];
  /**
   * Visits and reasons by member id, from member_activity(). Null while they load;
   * left out when this person may not see them, which hides the column.
   */
  activity?: Map<string, MemberActivity> | null;
  onEdit: (member: Member) => void;
  onDelete: (member: Member) => void;
  onCancelMembership?: (member: Member) => void;
  /** Freeze the membership, or manage the freeze it has. */
  onFreeze?: (member: Member) => void;
  /** Put the member on a plan, or renew them. */
  onChangePlan?: (member: Member) => void;
  onView: (member: Member) => void;
  onAssignTrainer?: (member: Member) => void;
  loading?: boolean;
  /** Shown instead of "Get started" when a search or filter found nobody. */
  filtered?: boolean;
  // Pagination props; without onPageChange there is one short list and no pager.
  currentPage?: number;
  totalPages?: number;
  itemsPerPage?: number;
  onPageChange?: (page: number) => void;
  onItemsPerPageChange?: (itemsPerPage: number) => void;
  totalItems?: number;
}

const STANDING: Record<MemberStanding, { color: string; icon: React.ComponentType<{ className?: string }> }> = {
  active: { color: "bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-400", icon: FiCheckCircle },
  trial: { color: "bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-300", icon: FiClock },
  inactive: { color: "bg-gray-100 dark:bg-gray-700 text-gray-800 dark:text-gray-300", icon: FiClock },
  frozen: { color: "bg-sky-100 dark:bg-sky-900/30 text-sky-900 dark:text-sky-200", icon: FiPauseCircle },
  suspended: { color: "bg-amber-100 dark:bg-amber-900/30 text-amber-900 dark:text-amber-300", icon: FiPauseCircle },
  expired: { color: "bg-red-100 dark:bg-red-900/30 text-red-800 dark:text-red-400", icon: FiXCircle },
};

/** The membership as it stands today, with the days left in its last month. */
export const StatusBadge: React.FC<{ standing: MemberStanding; daysLeft: number | null }> = ({ standing, daysLeft }) => {
  const { t } = useTranslation();
  const { color, icon: Icon } = STANDING[standing];
  return (
    <div className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${color}`}>
      <Icon className="w-3 h-3" />
      <span>{t(`members.${standing}`)}</span>
      {(standing === "active" || standing === "trial") && daysLeft !== null && daysLeft >= 0 && daysLeft <= 30 && (
        <span className="text-xs">({t("members.activity.daysLeft", { count: daysLeft })})</span>
      )}
    </div>
  );
};

// Opens WhatsApp with a message ready to send; nothing is sent from here.
export const WhatsAppButton: React.FC<{
  member: Pick<Member, "name" | "phone" | "planEnd">;
  template: WhatsAppTemplate;
  /** The gym's calendar day. */
  today: string;
}> = ({ member, template, today }) => {
  const { t } = useTranslation();
  const { name: gym, country, currency } = useGymConfig().config;
  const handleSendWhatsApp = () => {
    const daysLeft = daysUntil(member.planEnd, today);
    // The renewal reminder quotes days left: with no expiry date on record there
    // is no honest number to put in it, so do not send it.
    if (template === "expiry" && daysLeft === null) {
      toast.error(i18n.t("toasts.noExpiry", { name: member.name }));
      return;
    }
    if (!whatsAppLink(member.phone, "")) {
      toast.error(i18n.t("toasts.noPhone", { name: member.name }));
      return;
    }
    // The message comes from whoever's phone this is, so it says which gym is writing.
    if (!gym) {
      toast.error(i18n.t("toasts.noBusinessName"));
      return;
    }
    const message =
      template === "expiry" && daysLeft !== null
        ? daysLeft > 0
          ? t("members.whatsapp.expiry", { name: member.name, gym, count: daysLeft })
          : t("members.whatsapp.expiryToday", { name: member.name, gym })
        : t(`members.whatsapp.${template}`, { name: member.name, gym });
    window.open(whatsAppLink(member.phone, message, country || currency) ?? undefined, "_blank", "noopener,noreferrer");
  };

  const label = t(`members.whatsapp.buttons.${template}`);
  return (
    <button
      type="button"
      onClick={handleSendWhatsApp}
      className="p-1.5 -m-1 rounded-md text-green-700 dark:text-green-400 hover:text-green-900 dark:hover:text-green-300"
      title={label}
      aria-label={label}
    >
      <FiMessageCircle className="w-4 h-4" />
    </button>
  );
};

// Pagination Component
interface PaginationProps {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  totalItems: number;
  itemsPerPage: number;
  onItemsPerPageChange: (itemsPerPage: number) => void;
}

const Pagination: React.FC<PaginationProps> = ({
  currentPage,
  totalPages,
  onPageChange,
  totalItems,
  itemsPerPage,
  onItemsPerPageChange,
}) => {
  const { t } = useTranslation();
  const { isRTL } = useRTL();
  const getVisiblePages = () => {
    const delta = 2;
    const range = [];
    const rangeWithDots = [];

    // Always show at least page 1
    if (totalPages === 1) {
      return [1];
    }

    for (
      let i = Math.max(2, currentPage - delta);
      i <= Math.min(totalPages - 1, currentPage + delta);
      i++
    ) {
      range.push(i);
    }

    if (currentPage - delta > 2) {
      rangeWithDots.push(1, "...");
    } else {
      rangeWithDots.push(1);
    }

    rangeWithDots.push(...range);

    if (currentPage + delta < totalPages - 1) {
      rangeWithDots.push("...", totalPages);
    } else if (totalPages > 1) {
      rangeWithDots.push(totalPages);
    }

    return rangeWithDots;
  };

  const startItem = totalItems === 0 ? 0 : (currentPage - 1) * itemsPerPage + 1;
  const endItem = Math.min(currentPage * itemsPerPage, totalItems);

  return (
    <div className={`flex flex-wrap items-center ${isRTL ? 'flex-row-reverse' : ''} justify-between gap-y-3 px-4 sm:px-6 py-4 bg-white dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700`}>
      {/* Items per page selector */}
      <div className={`flex items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} space-x-2`}>
        <span className="text-sm text-gray-700 dark:text-gray-300">{t("members.show")}</span>
        <select
          aria-label={t("members.show")}
          value={itemsPerPage}
          onChange={(e) => onItemsPerPageChange(Number(e.target.value))}
          className="form-select ps-3 pe-9 text-sm border-gray-300 dark:border-gray-600 rounded-md focus:ring-blue-500 focus:border-blue-500 dark:bg-gray-700 dark:text-gray-100"
          dir={isRTL ? "rtl" : "ltr"}
        >
          <option value={5}>5</option>
          <option value={10}>10</option>
          <option value={25}>25</option>
          <option value={50}>50</option>
        </select>
        <span className="text-sm text-gray-700 dark:text-gray-300">{t("members.perPage")}</span>
      </div>

      {/* Results info */}
      <div className="text-sm text-gray-700 dark:text-gray-300">
        {t("members.showing")} {startItem} {t("members.to")} {endItem} {t("members.of")} {totalItems} {t("members.results")}
      </div>

      {/* Pagination controls */}
      <div className={`flex flex-wrap items-center ${isRTL ? 'flex-row-reverse space-x-reverse' : ''} space-x-1`}>
        {/* First page */}
        <button
          onClick={() => onPageChange(1)}
          disabled={currentPage === 1}
          className="p-2 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 disabled:opacity-50 disabled:cursor-not-allowed rounded-md hover:bg-gray-100 dark:hover:bg-gray-700"
          title={t("members.firstPage")}
          aria-label={t("members.firstPage")}
        >
          <FiChevronsLeft className="w-4 h-4" />
        </button>

        {/* Previous page */}
        <button
          onClick={() => onPageChange(currentPage - 1)}
          disabled={currentPage === 1}
          className="p-2 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 disabled:opacity-50 disabled:cursor-not-allowed rounded-md hover:bg-gray-100 dark:hover:bg-gray-700"
          title={t("members.previousPage")}
          aria-label={t("members.previousPage")}
        >
          <FiChevronLeft className="w-4 h-4" />
        </button>

        {/* Page numbers */}
        {getVisiblePages().map((page, index) => (
          <React.Fragment key={index}>
            {page === "..." ? (
              <span className="px-3 py-2 text-gray-500 dark:text-gray-400">...</span>
            ) : (
              <button
                onClick={() => onPageChange(page as number)}
                className={`px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                  currentPage === page
                    ? "bg-blue-600 text-white"
                    : "text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                }`}
              >
                {page}
              </button>
            )}
          </React.Fragment>
        ))}

        {/* Next page */}
        <button
          onClick={() => onPageChange(currentPage + 1)}
          disabled={currentPage === totalPages}
          className="p-2 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 disabled:opacity-50 disabled:cursor-not-allowed rounded-md hover:bg-gray-100 dark:hover:bg-gray-700"
          title={t("members.nextPage")}
          aria-label={t("members.nextPage")}
        >
          <FiChevronRight className="w-4 h-4" />
        </button>

        {/* Last page */}
        <button
          onClick={() => onPageChange(totalPages)}
          disabled={currentPage === totalPages}
          className="p-2 text-gray-500 dark:text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 disabled:opacity-50 disabled:cursor-not-allowed rounded-md hover:bg-gray-100 dark:hover:bg-gray-700"
          title={t("members.lastPage")}
          aria-label={t("members.lastPage")}
        >
          <FiChevronsRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

const SmartMemberTable: React.FC<SmartMemberTableProps> = ({
  members,
  activity,
  onEdit,
  onDelete,
  onCancelMembership,
  onFreeze,
  onChangePlan,
  onView,
  loading = false,
  filtered = false,
  // Pagination props with defaults
  currentPage = 1,
  totalPages = 1,
  itemsPerPage = 10,
  onPageChange,
  onItemsPerPageChange = () => {},
  totalItems = 0,
}) => {
  const { t, i18n: { language } } = useTranslation();
  const { isRTL } = useRTL();
  const { config } = useGymConfig();
  // Permission checks
  const { canEdit, canDelete } = usePermissions();
  const today = toZonedDateString(new Date(), config.timezone);
  const showDate = (day: string) =>
    new Intl.DateTimeFormat(language, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${day.slice(0, 10)}T00:00:00Z`));
  const showTime = (iso: string) =>
    new Intl.DateTimeFormat(language, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: config.timezone }).format(new Date(iso));

  /** "Today", "Yesterday" or the date; and what it means when there is none. */
  const lastVisit = (a: MemberActivity | undefined): string => {
    if (!a) return "—";
    if (!a.lastVisitOn) return t(a.quietDays === null ? "members.activity.notRecorded" : "members.activity.noVisitYet");
    const ago = -(daysUntil(a.lastVisitOn, today) ?? 0);
    return ago === 0 ? t("members.today") : ago === 1 ? t("members.activity.yesterday") : showDate(a.lastVisitOn);
  };

  if (loading) {
    return (
      <div className="card dark:bg-gray-800">
        <div className="animate-pulse space-y-4">
          {[...Array(5)].map((_, i) => (
            <div key={i} className="h-16 bg-gray-200 dark:bg-gray-700 rounded-xl" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Enhanced Table */}
      <div className="card overflow-hidden dark:bg-gray-800 dark:border-gray-700">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
            <thead className="bg-gray-50 dark:bg-gray-800/50">
              <tr>
                <th className={`px-6 py-3 ${isRTL ? 'text-right' : 'text-left'} text-xs font-medium text-gray-500 dark:text-gray-400`}>
                  {t("members.name")}
                </th>
                <th className={`px-6 py-3 ${isRTL ? 'text-right' : 'text-left'} text-xs font-medium text-gray-500 dark:text-gray-400`}>
                  {t("common.status")}
                </th>
                {activity !== undefined && (
                  <th className={`px-6 py-3 ${isRTL ? 'text-right' : 'text-left'} text-xs font-medium text-gray-500 dark:text-gray-400`}>
                    {t("members.activity.lastVisit")}
                  </th>
                )}
                <th className={`px-6 py-3 ${isRTL ? 'text-right' : 'text-left'} text-xs font-medium text-gray-500 dark:text-gray-400`}>
                  {t("members.tags")}
                </th>
                <th className={`px-6 py-3 ${isRTL ? 'text-right' : 'text-left'} text-xs font-medium text-gray-500 dark:text-gray-400`}>
                  {t("members.actions")}
                </th>
              </tr>
            </thead>
            <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
              <AnimatePresence>
                {members.map((member, index) => {
                  const standing = memberStanding(member, today);
                  const visits = activity?.get(member.id);
                  return (
                  <motion.tr
                    key={`${member.id}-${member.email ?? index}`}
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -20 }}
                    transition={{ delay: index * 0.05 }}
                    className="hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors"
                  >
                    {/* Member Info */}
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex items-center gap-3">
                        <div className="flex-shrink-0 h-10 w-10">
                          <div className="h-10 w-10 rounded-full bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center">
                            <span className="text-sm font-medium text-blue-600 dark:text-blue-400">
                              {member.name.charAt(0).toUpperCase()}
                            </span>
                          </div>
                        </div>
                        <div className="text-start">
                          <div className="text-sm font-medium text-gray-900 dark:text-white">
                            {member.name}
                          </div>
                          <div className="text-sm text-gray-500 dark:text-gray-400">
                            {member.phone}
                          </div>
                          {isMemberGoalType(member.fitnessGoal) && (
                            <div className="text-xs font-medium text-emerald-700 dark:text-emerald-300" data-testid="member-goal">
                              {t(`memberGoals.types.${member.fitnessGoal}`)}
                            </div>
                          )}
                          <div className="text-xs text-gray-500 dark:text-gray-400">
                            {t("members.joinDate")}{" "}
                            {showDate(member.joinDate)}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Status Badge */}
                    <td className="px-6 py-4 whitespace-nowrap">
                      <StatusBadge standing={standing} daysLeft={daysUntil(member.planEnd, today)} />
                      {member.freeze && member.freeze.until >= today && (
                        <div className="mt-1 text-xs text-gray-600 dark:text-gray-400">
                          {t(standing === "frozen" ? "members.lifecycle.frozenUntil" : "members.lifecycle.freezePlanned", {
                            from: showDate(member.freeze.from), until: showDate(member.freeze.until),
                          })}
                        </div>
                      )}
                      {member.endsOn && (
                        <div className="mt-1 text-xs text-gray-600 dark:text-gray-400">
                          {t("members.profileView.ending", { date: showDate(member.endsOn) })}
                        </div>
                      )}
                    </td>

                    {/* Last visit, as the business recorded it */}
                    {activity !== undefined && (
                      <td className="px-6 py-4 whitespace-nowrap text-start" data-testid="last-visit">
                        <div className="text-sm text-gray-900 dark:text-gray-100">{lastVisit(visits)}</div>
                        {visits && visits.quietDays !== null && (
                          <div className="text-xs text-gray-600 dark:text-gray-400">
                            {t("members.activity.visits30", { count: visits.visits30 })}
                          </div>
                        )}
                        {visits?.nextClassAt && (
                          <div className="text-xs text-gray-600 dark:text-gray-400">
                            {t("members.activity.nextClass", { name: visits.nextClassName, time: showTime(visits.nextClassAt) })}
                          </div>
                        )}
                      </td>
                    )}

                    {/* Tags */}
                    <td className="px-6 py-4" data-testid="member-tags">
                      <RiskTags member={member} activity={visits} today={today} />
                    </td>

                    {/* Actions */}
                    <td className="px-6 py-4 whitespace-nowrap text-sm font-medium">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => onView(member)}
                          className="p-1.5 -m-1 rounded-md text-blue-600 dark:text-blue-400 hover:text-blue-900 dark:hover:text-blue-300"
                          title={t("members.viewProfile")}
                          aria-label={t("members.viewProfile")}
                        >
                          <FiEye className="w-4 h-4" />
                        </button>

                        {canEdit && (
                          <button
                            onClick={() => onEdit(member)}
                            className="p-1.5 -m-1 rounded-md text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200"
                            title={t("members.editMember")}
                            aria-label={t("members.editMember")}
                          >
                            <FiEdit className="w-4 h-4" />
                          </button>
                        )}

                        {canEdit && onChangePlan && (
                          <button
                            onClick={() => onChangePlan(member)}
                            className="p-1.5 -m-1 rounded-md text-green-600 dark:text-green-400 hover:text-green-900 dark:hover:text-green-300"
                            title={t("membershipPlans.changePlan")}
                            aria-label={t("membershipPlans.changePlan")}
                          >
                            <FiRefreshCw className="w-4 h-4" />
                          </button>
                        )}

                        <WhatsAppButton member={member} template={whatsAppTemplate(visits, standing)} today={today} />

                        {canEdit && onFreeze && (member.freeze || standing === "active" || standing === "trial") && (
                          <button
                            onClick={() => onFreeze(member)}
                            className="p-1.5 -m-1 rounded-md text-sky-700 dark:text-sky-400 hover:text-sky-900 dark:hover:text-sky-300"
                            title={t(member.freeze ? "members.lifecycle.freeze.manage" : "members.lifecycle.freeze.title")}
                            aria-label={t(member.freeze ? "members.lifecycle.freeze.manage" : "members.lifecycle.freeze.title")}
                          >
                            <FiPauseCircle className="w-4 h-4" />
                          </button>
                        )}

                        {onCancelMembership && (member.status === "active" || member.freeze) && (
                          <button
                            onClick={() => onCancelMembership(member)}
                            className="p-1.5 -m-1 rounded-md text-amber-600 dark:text-amber-400 hover:text-amber-900 dark:hover:text-amber-300"
                            title={t("members.cancelMembership")}
                            aria-label={t("members.cancelMembership")}
                          >
                            <FiUserX className="w-4 h-4" />
                          </button>
                        )}

                        {canDelete && (
                          <button
                            onClick={() => onDelete(member)}
                            className="p-1.5 -m-1 rounded-md text-red-600 dark:text-red-400 hover:text-red-900 dark:hover:text-red-300"
                            title={t("members.deleteMember")}
                            aria-label={t("members.deleteMember")}
                          >
                            <FiTrash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </motion.tr>
                  );
                })}
              </AnimatePresence>
            </tbody>
          </table>
        </div>

        {/* Empty State */}
        {members.length === 0 && (
          <div className="text-center py-12">
            <FiUser className="mx-auto h-12 w-12 text-gray-500 dark:text-gray-400" />
            <h3 className="mt-2 text-sm font-medium text-gray-900 dark:text-white">
              {t("members.noMembersFound")}
            </h3>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {t(filtered ? "members.activity.nobodyMatches" : "members.getStartedCreating")}
            </p>
          </div>
        )}

        {/* Pagination */}
        {members.length > 0 && onPageChange && (
          <Pagination
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={onPageChange}
            totalItems={totalItems}
            itemsPerPage={itemsPerPage}
            onItemsPerPageChange={onItemsPerPageChange}
          />
        )}
      </div>
    </div>
  );
};

export default SmartMemberTable;
