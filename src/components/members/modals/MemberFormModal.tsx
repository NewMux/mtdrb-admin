import React from "react";
import { useTranslation } from "react-i18next";
import { addMember, updateMember } from "../../../api/saveMember";
import { listActivePlans, PLAN_PAYMENT_METHODS, type ActivePlan, type PaymentMethod } from "../../../api/membershipPlans";
import { useAuth } from "../../../contexts/AuthContext";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { useBusinessKind } from "../../../hooks/useBusinessKind";
import { getCurrencyDecimals } from "../../../utils/invoiceMath";
import { GENDERS, HEALTH_CONDITIONS, readMemberDetails, type MemberDetails } from "../../../utils/memberDetails";
import { MEMBER_GOAL_TYPES, WEIGHT_GOALS, isMemberGoalType, type MemberGoalType } from "../../../utils/memberGoalTypes";
import type { TableMember } from "../../../utils/memberTableRow";
import { toZonedDateString } from "../../../utils/periodBoundaries";
import { AppleInput, AppleSelect, AppleTextarea } from "../../AppleStyleModal";
import { SmartButton } from "../../ui/DesignSystem";
import { UnifiedModal } from "../../ui/UnifiedModal";
import { describeError } from "../goalFormat";

interface MemberFormModalProps {
  /** Whom to change; nobody for a new member. */
  member?: TableMember;
  onClose: () => void;
  /** Saved. `problems` are what could not be done with it: a new member's plan or goal. */
  onSaved: (name: string, problems: Array<{ title: string; message: string }>) => void;
}

const EMAIL = /^\S+@\S+\.\S+$/;
const HEADING = "text-base font-semibold text-gray-900 dark:text-white";
const CHECK = "h-5 w-5 rounded border-gray-300 text-blue-600 focus:ring-blue-500";
const numberOf = (value: string) => (value.trim() && Number.isFinite(Number(value)) ? Number(value) : null);

/** One form for a member: a new one, with the plan and goal they start on, or a change to one. */
export default function MemberFormModal({ member, onClose, onSaved }: MemberFormModalProps) {
  const { t } = useTranslation();
  const { tenantId } = useAuth();
  const { isTrainer } = useBusinessKind();
  const { currency, timezone } = useGymConfig().config;
  const decimals = getCurrencyDecimals(currency);

  const [contact, setContact] = React.useState({ name: member?.name ?? "", email: member?.email ?? "", phone: member?.phone ?? "" });
  const [remindersOk, setRemindersOk] = React.useState(member?.reminders_ok ?? true);
  const [details, setDetails] = React.useState<MemberDetails>(() => member?.details ?? readMemberDetails(null));
  const [plans, setPlans] = React.useState<ActivePlan[]>([]);
  const [sale, setSale] = React.useState({ planId: "", price: "", invoice: true, method: "cash" as PaymentMethod });
  const [goal, setGoal] = React.useState({ type: "" as MemberGoalType | "", weight: "", target: "", sessions: "", date: "" });
  const [checked, setChecked] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [failure, setFailure] = React.useState("");
  const detail = (change: Partial<MemberDetails>) => setDetails((prev) => ({ ...prev, ...change }));

  React.useEffect(() => {
    if (member || !tenantId) return;
    let live = true;
    listActivePlans(tenantId)
      .then((rows) => live && setPlans(rows))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [member, tenantId]);

  const plan = plans.find((p) => p.id === sale.planId);
  // Conditions somebody typed in or imported can be unticked here too.
  const conditions = [...new Set<string>([...HEALTH_CONDITIONS, ...(member?.details.conditions ?? [])])];
  const ownChoice = member?.reminders_ok === false && member.reminders_off_by === "member";
  const errors = {
    name: contact.name.trim() ? "" : t("members.validation.nameRequired"),
    email: contact.email.trim() && !EMAIL.test(contact.email.trim()) ? t("members.validation.emailInvalid") : "",
    phone: contact.email.trim() || contact.phone.trim() ? "" : t("members.validation.reachRequired"),
  };

  const save = async () => {
    setChecked(true);
    if (Object.values(errors).some(Boolean) || saving || !tenantId) return;
    setSaving(true);
    setFailure("");
    try {
      const problems: Array<{ title: string; message: string }> = [];
      if (member) {
        await updateMember(member.id, { ...contact, remindersOk: remindersOk === (member.reminders_ok ?? true) ? undefined : remindersOk }, details);
      } else {
        const failed = await addMember({ tenantId, isTrainer, today: toZonedDateString(new Date(), timezone) }, { ...contact, remindersOk }, details, {
          plan: plan ? { id: plan.id, price: numberOf(sale.price), invoice: sale.invoice, paymentMethod: sale.method } : null,
          weightKg: numberOf(goal.weight),
          goal: goal.type ? { type: goal.type, targetWeightKg: numberOf(goal.target), weeklySessions: numberOf(goal.sessions), targetDate: goal.date } : null,
        });
        // Each needs its own fix, so neither hides the other.
        if (failed.planError) problems.push({ title: t("toasts.planNotAppliedTitle"), message: t("membershipPlans.planAddedFailed", { message: describeError(failed.planError, t) }) });
        if (failed.goalError) problems.push({ title: t("toasts.goalNotSavedTitle"), message: t("toasts.goalNotSaved", { message: describeError(failed.goalError, t) }) });
      }
      onSaved(contact.name.trim(), problems);
    } catch (error) {
      console.error("Failed to save member:", error);
      setFailure(t(member ? "toasts.memberUpdateFailed" : "toasts.memberAddFailed"));
      setSaving(false);
    }
  };

  return (
    <UnifiedModal
      isOpen
      onClose={() => !saving && onClose()}
      title={t(member ? "members.editMember" : "members.addNewMember")}
      subtitle={member?.name}
      maxWidth="3xl"
      footer={
        <>
          <SmartButton variant="secondary" onClick={onClose} disabled={saving}>
            {t("members.cancel")}
          </SmartButton>
          <SmartButton variant="primary" onClick={() => void save()} loading={saving}>
            {t(member ? "members.updateMember" : "members.addMember")}
          </SmartButton>
        </>
      }
    >
      <form
        noValidate
        className="space-y-8 text-start"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <section className="space-y-4">
          <h3 className={HEADING}>{t("members.basicInformation")}</h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <AppleInput label={t("members.fullName")} required value={contact.name} error={checked ? errors.name : ""} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
            <AppleInput label={t("members.phoneNumber")} type="tel" value={contact.phone} error={checked ? errors.phone : ""} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
            <AppleInput label={t("members.email")} type="email" value={contact.email} error={checked ? errors.email : ""} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
            <AppleInput label={t("members.emergencyContact")} value={details.emergencyContact} onChange={(e) => detail({ emergencyContact: e.target.value })} />
            <AppleSelect label={t("members.gender")} value={details.gender ?? ""} onChange={(e) => detail({ gender: GENDERS.find((g) => g === e.target.value) ?? null })}>
              <option value="">{t("members.notSaid")}</option>
              {GENDERS.map((g) => (
                <option key={g} value={g}>
                  {t(`members.${g.toLowerCase()}`)}
                </option>
              ))}
            </AppleSelect>
            <AppleInput label={t("members.dateOfBirth")} type="date" value={details.dateOfBirth} onChange={(e) => detail({ dateOfBirth: e.target.value })} />
            <AppleInput label={t("members.nationalId")} value={details.nationalId} onChange={(e) => detail({ nationalId: e.target.value })} />
            <AppleSelect label={t("members.preferredLanguage")} value={details.language} onChange={(e) => detail({ language: e.target.value === "Arabic" ? "Arabic" : "English" })}>
              <option value="English">{t("members.english")}</option>
              <option value="Arabic">{t("members.arabic")}</option>
            </AppleSelect>
          </div>
          <AppleInput label={t("members.address")} maxLength={300} value={details.address} onChange={(e) => detail({ address: e.target.value })} />
          <label className="flex items-start gap-3 text-sm text-gray-900 dark:text-white">
            <input type="checkbox" checked={remindersOk} disabled={ownChoice} onChange={(e) => setRemindersOk(e.target.checked)} className={`mt-0.5 ${CHECK}`} />
            <span>
              {t("members.reminders.label")}
              <span className="block text-gray-600 dark:text-gray-400">{t(ownChoice ? "members.reminders.ownChoice" : "members.reminders.hint")}</span>
            </span>
          </label>
        </section>

        {!member && (
          <section className="space-y-4">
            <h3 className={HEADING}>{t("membershipPlans.title")}</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <AppleSelect
                label={t("membershipPlans.selectPlan")}
                value={sale.planId}
                onChange={(e) => {
                  const chosen = plans.find((p) => p.id === e.target.value);
                  setSale({ ...sale, planId: e.target.value, price: chosen ? chosen.price.toFixed(decimals) : "" });
                }}
              >
                <option value="">{t("membershipPlans.noPlan")}</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </AppleSelect>
              {plan && (
                <AppleInput
                  label={`${t("membershipPlans.priceLabel")} (${currency})`}
                  type="number"
                  min="0"
                  step={(10 ** -decimals).toFixed(decimals)}
                  value={sale.price}
                  onChange={(e) => setSale({ ...sale, price: e.target.value })}
                />
              )}
            </div>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              {plan ? `${t("membershipPlans.daysOfAccess", { count: plan.duration })} · ${t("membershipPlans.startsToday")}` : t("membershipPlans.noPlanHint")}
            </p>
            {plan && Number(sale.price) > 0 && (
              <div className="grid grid-cols-1 items-end gap-4 md:grid-cols-2">
                <label className="flex items-start gap-3 text-sm text-gray-900 dark:text-white">
                  <input type="checkbox" checked={sale.invoice} onChange={(e) => setSale({ ...sale, invoice: e.target.checked })} className={CHECK} />
                  {t("membershipPlans.recordSale")}
                </label>
                {sale.invoice && (
                  <AppleSelect
                    label={t("membershipPlans.paymentMethod")}
                    value={sale.method}
                    onChange={(e) => setSale({ ...sale, method: PLAN_PAYMENT_METHODS.find((m) => m === e.target.value) ?? "cash" })}
                  >
                    {PLAN_PAYMENT_METHODS.map((m) => (
                      <option key={m} value={m}>
                        {t(`membershipPlans.methods.${m}`)}
                      </option>
                    ))}
                  </AppleSelect>
                )}
              </div>
            )}
          </section>
        )}

        {!member && (
          <section className="space-y-4">
            <h3 className={HEADING}>{t("members.goalsPreferences")}</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <AppleSelect label={t("memberGoals.fields.goal")} value={goal.type} onChange={(e) => setGoal({ ...goal, type: isMemberGoalType(e.target.value) ? e.target.value : "" })}>
                <option value="">{t("memberGoals.noGoalOption")}</option>
                {MEMBER_GOAL_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(`memberGoals.types.${type}`)}
                  </option>
                ))}
              </AppleSelect>
              <AppleInput label={t("members.currentWeight")} type="number" min="20" max="400" step="0.1" value={goal.weight} onChange={(e) => setGoal({ ...goal, weight: e.target.value })} />
              {goal.type && WEIGHT_GOALS.includes(goal.type) && (
                <AppleInput label={t("members.targetWeight")} type="number" min="20" max="400" step="0.1" value={goal.target} onChange={(e) => setGoal({ ...goal, target: e.target.value })} />
              )}
              {goal.type && (
                <>
                  <AppleInput label={t("memberGoals.fields.sessions")} type="number" min={1} max={14} value={goal.sessions} onChange={(e) => setGoal({ ...goal, sessions: e.target.value })} />
                  <AppleInput label={t("memberGoals.fields.targetDate")} type="date" value={goal.date} onChange={(e) => setGoal({ ...goal, date: e.target.value })} />
                </>
              )}
            </div>
          </section>
        )}

        <section className="space-y-4">
          <h3 className={HEADING}>{t("members.medicalInformation")}</h3>
          <fieldset>
            <legend className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">{t("members.healthConditions")}</legend>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
              {conditions.map((condition) => (
                <label key={condition} className="flex items-center gap-2 text-sm text-gray-900 dark:text-white">
                  <input
                    type="checkbox"
                    checked={details.conditions.includes(condition)}
                    onChange={(e) => detail({ conditions: e.target.checked ? [...details.conditions, condition] : details.conditions.filter((c) => c !== condition) })}
                    className={CHECK}
                  />
                  {t(`members.conditionOptions.${condition}`, { defaultValue: condition })}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <AppleTextarea label={t("members.previousInjuries")} rows={2} value={details.injuries} onChange={(e) => detail({ injuries: e.target.value })} />
            <AppleTextarea label={t("members.medicalNotes")} rows={2} value={details.medicalNotes} onChange={(e) => detail({ medicalNotes: e.target.value })} />
          </div>
        </section>

        <section>
          <AppleTextarea label={t("members.staffNotes")} rows={3} value={details.notes} onChange={(e) => detail({ notes: e.target.value })} />
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t("members.staffNotesHint")}</p>
        </section>

        {failure && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            {failure}
          </p>
        )}
        {/* So Enter saves, as it does in any form. */}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </UnifiedModal>
  );
}
