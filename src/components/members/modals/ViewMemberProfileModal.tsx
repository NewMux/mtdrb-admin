import React from "react";
import { useTranslation } from "react-i18next";
import { fetchMemberActivity, type MemberActivity } from "../../../api/memberActivity";
import { useAuth } from "../../../contexts/AuthContext";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { useBusinessKind } from "../../../hooks/useBusinessKind";
import { supabase } from "../../../supabaseClient";
import { ageOn } from "../../../utils/memberProfile";
import { daysUntil, memberStanding, type TableMember } from "../../../utils/memberTableRow";
import { toZonedDateString } from "../../../utils/periodBoundaries";
import Can from "../../auth/Can";
import { SmartButton } from "../../ui/DesignSystem";
import { UnifiedModal } from "../../ui/UnifiedModal";
import { formatDay } from "../goalFormat";
import MemberAppAccess from "../MemberAppAccess";
import MemberGoalsPanel from "../MemberGoalsPanel";
import MembershipHistory from "../MembershipHistory";
import MemberTrainingLog from "../MemberTrainingLog";
import { StatusBadge } from "../SmartMemberTable";
import { listed } from "../../../utils/listText";

interface ViewMemberProfileModalProps {
  member: TableMember;
  onClose: () => void;
  /** Opens the form with their details; left out for somebody who may not change them. */
  onEdit?: () => void;
  /** Opens the choice of trainer; left out likewise, and for a personal trainer. */
  onAssignTrainer?: () => void;
  /** After something the list shows changed here: the goal, a freeze, a cancellation. */
  onMemberChanged: () => void;
}

const HEADING = "text-base font-semibold text-gray-900 dark:text-white";

/** Everything the business knows about a member, in one place. */
export default function ViewMemberProfileModal({ member, onClose, onEdit, onAssignTrainer, onMemberChanged }: ViewMemberProfileModalProps) {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const { isTrainer } = useBusinessKind();
  const { timezone } = useGymConfig().config;
  const today = toZonedDateString(new Date(), timezone);
  const maySeeMore = can("members.manage");
  const trainerId = member.assignedTrainerId;
  // Null until it is known, or when it can't be: then nothing is claimed about their visits.
  const [visits, setVisits] = React.useState<MemberActivity | null>(null);
  const [trainerName, setTrainerName] = React.useState("");

  React.useEffect(() => {
    let live = true;
    setVisits(null);
    setTrainerName("");
    if (maySeeMore)
      fetchMemberActivity([member.id])
        .then((found) => live && setVisits(found.get(member.id) ?? null))
        .catch(() => undefined);
    // A personal trainer's clients are all their own: it would only say their own name.
    if (trainerId && !isTrainer)
      void supabase
        .from("trainers")
        .select("first_name, last_name")
        .eq("id", trainerId)
        .maybeSingle()
        .then(({ data }) => live && data && setTrainerName([data.first_name, data.last_name].filter(Boolean).join(" ")));
    return () => {
      live = false;
    };
  }, [member.id, trainerId, isTrainer, maySeeMore]);

  const d = member.details;
  const age = ageOn(today, { date_of_birth: d.dateOfBirth });
  const facts = (rows: Array<[label: string, value: string | null | undefined, testId?: string]>) => (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 md:grid-cols-3">
      {rows.map(
        ([label, value, testId]) =>
          value && (
            <div key={label} data-testid={testId}>
              <dt className="text-xs text-gray-600 dark:text-gray-400">{t(label)}</dt>
              <dd className="whitespace-pre-wrap break-words text-sm font-medium text-gray-900 dark:text-white">{value}</dd>
            </div>
          ),
      )}
    </dl>
  );

  return (
    <UnifiedModal
      isOpen
      onClose={onClose}
      title={t("members.viewProfileTitle")}
      subtitle={member.name}
      maxWidth="4xl"
      footer={
        <>
          {onEdit && (
            <SmartButton variant="secondary" onClick={onEdit}>
              {t("members.editMember")}
            </SmartButton>
          )}
          <SmartButton onClick={onClose}>{t("common.close")}</SmartButton>
        </>
      }
    >
      <div className="space-y-8 text-start">
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-semibold text-gray-900 dark:text-white">{member.name}</h2>
            <StatusBadge standing={memberStanding(member, today)} daysLeft={daysUntil(member.planEnd, today)} />
          </div>
          {member.endsOn && <p className="text-sm font-medium text-amber-800 dark:text-amber-300">{t("members.profileView.ending", { date: formatDay(member.endsOn, i18n.language) })}</p>}
          {facts([
            ["members.membershipType", member.membership_type || t("membershipPlans.noPlan")],
            ["members.importForm.until", member.planEnd ? formatDay(member.planEnd, i18n.language) : t("members.importForm.noEnd")],
            ["members.joinDate", formatDay(member.joinDate, i18n.language)],
            ["members.profileView.lastVisit", visits && (visits.lastVisitOn ? formatDay(visits.lastVisitOn, i18n.language) : t(visits.quietDays === null ? "members.activity.notRecorded" : "members.activity.noVisitYet"))],
            ["members.profileView.trainer", trainerName || (isTrainer ? null : trainerId ? "…" : t("members.profileView.noTrainer")), "assigned-trainer"],
          ])}
          {onAssignTrainer && !isTrainer && (
            <SmartButton variant="secondary" size="sm" onClick={onAssignTrainer}>
              {t(trainerId ? "members.profileView.changeTrainer" : "classes.assignTrainer")}
            </SmartButton>
          )}
        </section>

        <section className="space-y-3">
          <h3 className={HEADING}>{t("members.contactInformation")}</h3>
          {facts([
            ["members.phone", member.phone],
            ["members.email", member.email],
            ["members.emergencyContact", d.emergencyContact],
            ["members.address", d.address],
            ["members.gender", d.gender && t(`members.${d.gender.toLowerCase()}`)],
            ["members.dateOfBirth", d.dateOfBirth && `${formatDay(d.dateOfBirth, i18n.language)}${age === null ? "" : ` (${age})`}`],
            ["members.nationalId", maySeeMore ? d.nationalId : null],
            ["members.preferredLanguage", t(d.language === "Arabic" ? "members.arabic" : "members.english")],
            ["members.reminders.label", member.reminders_ok ? null : t("members.reminders.off")],
          ])}
        </section>

        {maySeeMore && (d.conditions.length > 0 || d.injuries || d.medicalNotes) && (
          <section className="space-y-3">
            <h3 className={HEADING}>{t("members.medicalInformation")}</h3>
            {facts([
              // Known conditions are stored as keys (back_pain); typed-in ones are shown as written.
              ["members.healthConditions", listed(d.conditions.map((c) => t(`members.conditionOptions.${c}`, { defaultValue: c })))],
              ["members.previousInjuries", d.injuries],
              ["members.medicalNotes", d.medicalNotes],
            ])}
          </section>
        )}

        {d.notes && (
          <section className="space-y-3">
            <h3 className={HEADING}>{t("members.staffNotes")}</h3>
            <p className="whitespace-pre-wrap rounded-lg bg-gray-50 p-4 text-sm text-gray-900 dark:bg-white/[0.04] dark:text-white">{d.notes}</p>
          </section>
        )}

        <MemberAppAccess memberId={member.id} memberName={member.name} phone={member.phone} />

        {/* The membership's history, goals, progress and the training log: members.manage, as in the database */}
        <Can permission="members.manage">
          <MembershipHistory memberId={member.id} memberName={member.name} onChanged={onMemberChanged} />
          <MemberGoalsPanel memberId={member.id} onGoalChanged={onMemberChanged} />
          <MemberTrainingLog memberId={member.id} />
        </Can>
      </div>
    </UnifiedModal>
  );
}
