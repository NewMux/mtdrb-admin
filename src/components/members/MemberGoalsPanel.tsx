import React from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { FiTarget } from "react-icons/fi";
import {
  MEMBER_GOAL_TYPES,
  WEIGHT_GOALS,
  closeMemberGoal,
  deleteMeasurement,
  fetchMemberProgress,
  isMemberGoalType,
  saveMeasurement,
  saveMemberGoal,
  type MemberGoal,
  type MemberGoalType,
  type MemberMeasurement,
  type MemberProgress,
} from "../../api/memberGoals";
import { useAuth } from "../../contexts/AuthContext";
import {
  STATUS_STYLES,
  dayToDate,
  describeError,
  formatDay,
  formatNumber,
  inputClass,
  labelClass,
  parseOptionalNumber,
  primaryButton,
  secondaryButton,
  shiftDay,
  todayIso,
} from "./goalFormat";

// A member's goal as the business keeps it (member_goals), how it is going, the
// weigh-ins it took and sessions a week against the target. The database works
// out the progress; this only shows it. Writing needs members.manage (the
// database checks it, and that the business has an active plan).

interface Props {
  memberId: string;
  /** After the goal is set, changed or ended, so the list behind can catch up. */
  onGoalChanged?: () => void;
}

export default function MemberGoalsPanel({ memberId, onGoalChanged }: Props) {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const canManage = can("members.manage");
  const [data, setData] = React.useState<MemberProgress | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [busy, setBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      setData(await fetchMemberProgress(memberId));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [memberId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      await action();
      toast.success(t(success));
      await load();
      return true;
    } catch (e) {
      toast.error(describeError(e, t));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const headingId = `member-goals-${memberId}`;
  return (
    <section className="space-y-4" aria-labelledby={headingId} data-testid="member-goals">
      <h3 id={headingId} className="flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-white">
        <FiTarget className="h-5 w-5" aria-hidden="true" />
        {t("memberGoals.sectionTitle")}
      </h3>
      {failed ? (
        <p className="text-sm text-red-700 dark:text-red-300">{t("memberGoals.loadFailed")}</p>
      ) : !data ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">{t("common.loading")}</p>
      ) : (
        <>
          {editing ? (
            <GoalForm
              goal={data.goal}
              latestWeight={data.measurements.find((m) => m.weightKg !== null)?.weightKg ?? null}
              busy={busy}
              onCancel={() => setEditing(false)}
              onSave={async (input) => {
                if (await run(() => saveMemberGoal(memberId, input), "toasts.goalSaved")) {
                  setEditing(false);
                  onGoalChanged?.();
                }
              }}
            />
          ) : (
            <GoalCard
              goal={data.goal}
              week={data.week}
              canManage={canManage}
              busy={busy}
              onEdit={() => setEditing(true)}
              onClose={(status) => {
                if (status === "abandoned" && !window.confirm(t("memberGoals.stopConfirm"))) return;
                void run(() => closeMemberGoal(memberId, status), "toasts.goalClosed").then((done) => done && onGoalChanged?.());
              }}
            />
          )}
          <SessionWeeks weeks={data.weeks} target={data.goal?.weeklySessionsTarget ?? null} />
          <Measurements
            rows={data.measurements}
            canManage={canManage}
            busy={busy}
            onSave={(input) => run(() => saveMeasurement(memberId, input), "toasts.measurementSaved")}
            onDelete={(row) => {
              if (!window.confirm(t("memberGoals.measurements.deleteConfirm", { date: formatDay(row.day, i18n.language) }))) return;
              void run(() => deleteMeasurement(row.id), "toasts.measurementDeleted");
            }}
          />
          {data.history.length > 0 && <History goals={data.history} />}
        </>
      )}
    </section>
  );
}

function StatusBadge({ status }: { status: string | null }) {
  const { t } = useTranslation();
  if (!status) return null;
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLES[status] ?? STATUS_STYLES.not_enough_data}`} data-testid="goal-status">
      {t(`memberGoals.status.${status}`)}
    </span>
  );
}

function GoalCard({
  goal,
  week,
  canManage,
  busy,
  onEdit,
  onClose,
}: {
  goal: MemberGoal | null;
  week: MemberProgress["week"];
  canManage: boolean;
  busy: boolean;
  onEdit: () => void;
  onClose: (status: "achieved" | "abandoned") => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  if (!goal) {
    return (
      <div className="rounded-lg bg-gray-50 p-4 dark:bg-white/[0.04]">
        <p className="text-sm text-gray-700 dark:text-gray-300">{t("memberGoals.noGoal")}</p>
        {canManage && (
          <button type="button" className={`${primaryButton} mt-3`} onClick={onEdit}>
            {t("memberGoals.setGoal")}
          </button>
        )}
      </div>
    );
  }
  const p = goal.progress;
  const kg = (v: number | null) => t("memberGoals.kg", { value: formatNumber(v, lang) });
  return (
    <div className="space-y-3 rounded-lg bg-gray-50 p-4 dark:bg-white/[0.04]" data-testid="goal-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-base font-semibold text-gray-900 dark:text-white">{t(`memberGoals.types.${goal.goalType}`)}</span>
          <StatusBadge status={p?.status ?? null} />
        </div>
        <span className="text-xs text-gray-600 dark:text-gray-400">
          {t("memberGoals.startedOn", { date: formatDay(goal.startedOn, lang) })}
          {goal.targetDate ? ` · ${t("memberGoals.targetBy", { date: formatDay(goal.targetDate, lang) })}` : ""}
        </span>
      </div>

      {p?.kind === "weight" && (
        <div className="space-y-2">
          <div className="flex justify-between text-xs text-gray-700 dark:text-gray-300">
            <span>{t("memberGoals.start")}: {p.startKg !== null ? kg(p.startKg) : "—"}</span>
            <span>{t("memberGoals.current")}: {p.currentKg !== null ? kg(p.currentKg) : "—"}</span>
            <span>{t("memberGoals.target")}: {kg(p.targetKg)}</span>
          </div>
          <div
            className="relative h-2.5 w-full rounded-full bg-gray-200 dark:bg-gray-700"
            role="progressbar"
            aria-label={t("memberGoals.progressLabel")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={p.percent ?? 0}
          >
            <div className="h-2.5 rounded-full bg-emerald-600 dark:bg-emerald-400" style={{ width: `${p.percent ?? 0}%` }} />
            {p.expectedPercent !== null && (
              <div
                className="absolute top-[-3px] h-4 w-0.5 bg-gray-700 dark:bg-gray-200"
                style={{ insetInlineStart: `${p.expectedPercent}%` }}
                aria-hidden="true"
              />
            )}
          </div>
          <ul className="space-y-0.5 text-sm text-gray-700 dark:text-gray-300">
            {p.percent !== null && <li>{t("memberGoals.percentDone", { percent: p.percent })}</li>}
            {p.expectedPercent !== null && <li>{t("memberGoals.expectedBy", { percent: p.expectedPercent })}</li>}
            {p.changeKg !== null && <li>{t("memberGoals.change", { value: formatNumber(p.changeKg, lang) })}</li>}
            {p.rateKgWeek !== null && <li>{t("memberGoals.rate", { value: formatNumber(p.rateKgWeek, lang, 2) })}</li>}
            {p.projectedDate && <li>{t("memberGoals.projected", { date: formatDay(p.projectedDate, lang) })}</li>}
            {p.status === "not_enough_data" && <li>{t("memberGoals.needWeighIns")}</li>}
          </ul>
        </div>
      )}
      {p?.kind === "sessions" && p.averageSessions !== null && (
        <p className="text-sm text-gray-700 dark:text-gray-300">
          {t("memberGoals.averageSessions", { value: formatNumber(p.averageSessions, lang), weeks: p.weeksCounted })}
        </p>
      )}

      {p?.kind !== "weight" && goal.targetWeightKg !== null && (
        <p className="text-sm text-gray-700 dark:text-gray-300">{t("memberGoals.target")}: {kg(goal.targetWeightKg)}</p>
      )}
      {goal.weeklySessionsTarget !== null && (
        <p className="text-sm text-gray-700 dark:text-gray-300" data-testid="sessions-this-week">
          {t("memberGoals.sessionsThisWeek", { count: week.sessions, target: goal.weeklySessionsTarget })}
        </p>
      )}
      {goal.notes && <p className="whitespace-pre-wrap text-sm text-gray-700 dark:text-gray-300">{goal.notes}</p>}

      {canManage && (
        <div className="flex flex-wrap gap-2 pt-1">
          <button type="button" className={secondaryButton} disabled={busy} onClick={onEdit}>
            {t("memberGoals.editGoal")}
          </button>
          <button type="button" className={secondaryButton} disabled={busy} onClick={() => onClose("achieved")}>
            {t("memberGoals.markAchieved")}
          </button>
          <button type="button" className={secondaryButton} disabled={busy} onClick={() => onClose("abandoned")}>
            {t("memberGoals.stopGoal")}
          </button>
        </div>
      )}
    </div>
  );
}

function GoalForm({
  goal,
  latestWeight,
  busy,
  onCancel,
  onSave,
}: {
  goal: MemberGoal | null;
  latestWeight: number | null;
  busy: boolean;
  onCancel: () => void;
  onSave: (input: Parameters<typeof saveMemberGoal>[1]) => void;
}) {
  const { t } = useTranslation();
  const id = React.useId();
  const [goalType, setGoalType] = React.useState<MemberGoalType>(goal?.goalType ?? "lose_weight");
  const [start, setStart] = React.useState(goal?.startWeightKg?.toString() ?? latestWeight?.toString() ?? "");
  const [target, setTarget] = React.useState(goal?.targetWeightKg?.toString() ?? "");
  const [targetDate, setTargetDate] = React.useState(goal?.targetDate ?? "");
  const [sessions, setSessions] = React.useState(goal?.weeklySessionsTarget?.toString() ?? "");
  const [notes, setNotes] = React.useState(goal?.notes ?? "");
  // A target weight kept from the intake form on another kind of goal stays editable.
  const weightGoal = WEIGHT_GOALS.includes(goalType) || (goal?.goalType === goalType && goal.targetWeightKg !== null);
  const changingType = goal !== null && goal.goalType !== goalType;
  // A new date is from tomorrow; a date already set may have passed, and saving
  // the rest of the goal must not be blocked by it.
  const tomorrow = shiftDay(todayIso(), 1);
  const minDate = goal?.targetDate && goal.targetDate < tomorrow ? goal.targetDate : tomorrow;

  return (
    <form
      className="space-y-3 rounded-lg bg-gray-50 p-4 dark:bg-white/[0.04]"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          goalType,
          startWeightKg: weightGoal ? parseOptionalNumber(start) : null,
          targetWeightKg: weightGoal ? parseOptionalNumber(target) : null,
          targetDate: targetDate || null,
          weeklySessionsTarget: parseOptionalNumber(sessions),
          notes,
        });
      }}
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div>
          <label htmlFor={`${id}-type`} className={labelClass}>{t("memberGoals.fields.goal")}</label>
          <select
            id={`${id}-type`}
            className={inputClass}
            value={goalType}
            onChange={(e) => {
              if (!isMemberGoalType(e.target.value)) return;
              setGoalType(e.target.value);
              // Another goal starts today, from the latest weigh-in, with its own target.
              const back = goal?.goalType === e.target.value;
              if (goal) {
                setStart((back ? goal.startWeightKg : latestWeight)?.toString() ?? "");
                setTarget(back ? goal.targetWeightKg?.toString() ?? "" : "");
              }
            }}
          >
            {MEMBER_GOAL_TYPES.map((g) => (
              <option key={g} value={g}>{t(`memberGoals.types.${g}`)}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-sessions`} className={labelClass}>{t("memberGoals.fields.sessions")}</label>
          <input id={`${id}-sessions`} className={inputClass} type="number" min={1} max={14} step={1} value={sessions} onChange={(e) => setSessions(e.target.value)} />
        </div>
        {weightGoal && (
          <>
            <div>
              <label htmlFor={`${id}-start`} className={labelClass}>{t("memberGoals.fields.startWeight")}</label>
              <input id={`${id}-start`} className={inputClass} type="number" min={30} max={300} step="any" value={start} onChange={(e) => setStart(e.target.value)} />
            </div>
            <div>
              <label htmlFor={`${id}-target`} className={labelClass}>{t("memberGoals.fields.targetWeight")}</label>
              <input id={`${id}-target`} className={inputClass} type="number" min={30} max={300} step="any" value={target} onChange={(e) => setTarget(e.target.value)} />
            </div>
          </>
        )}
        <div>
          <label htmlFor={`${id}-date`} className={labelClass}>{t("memberGoals.fields.targetDate")}</label>
          <input id={`${id}-date`} className={inputClass} type="date" min={minDate} value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
        </div>
      </div>
      <div>
        <label htmlFor={`${id}-notes`} className={labelClass}>{t("memberGoals.fields.notes")}</label>
        <textarea id={`${id}-notes`} className={inputClass} rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} aria-describedby={`${id}-notes-hint`} />
        <p id={`${id}-notes-hint`} className="mt-1 text-xs text-gray-600 dark:text-gray-400">{t("memberGoals.notesHint")}</p>
      </div>
      {weightGoal && <p className="text-xs text-gray-600 dark:text-gray-400">{t("memberGoals.safePaceHint")}</p>}
      {changingType && <p className="text-xs text-gray-700 dark:text-gray-300">{t("memberGoals.changeTypeHint")}</p>}
      <div className="flex gap-2">
        <button type="submit" className={primaryButton} disabled={busy}>
          {busy ? t("memberGoals.saving") : t("memberGoals.saveGoal")}
        </button>
        <button type="button" className={secondaryButton} onClick={onCancel} disabled={busy}>
          {t("common.cancel")}
        </button>
      </div>
    </form>
  );
}

function SessionWeeks({ weeks, target }: { weeks: MemberProgress["weeks"]; target: number | null }) {
  const { t, i18n } = useTranslation();
  if (weeks.length === 0) return null;
  const max = Math.max(1, target ?? 0, ...weeks.map((w) => w.sessions));
  return (
    <div className="rounded-lg bg-gray-50 p-4 dark:bg-white/[0.04]">
      <h4 className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">{t("memberGoals.weeksTitle")}</h4>
      <ol className="relative flex h-24 items-end gap-2" aria-label={t("memberGoals.weeksTitle")}>
        {weeks.map((w) => (
          <li key={w.start} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
            <span className="text-xs text-gray-700 dark:text-gray-300" aria-hidden="true">{w.sessions}</span>
            <div
              aria-hidden="true"
              className={`w-full rounded-t ${target !== null && w.sessions >= target ? "bg-emerald-600 dark:bg-emerald-400" : "bg-sky-600 dark:bg-sky-400"}`}
              style={{ height: `${Math.max(4, (w.sessions / max) * 70)}%` }}
            />
            <span className="sr-only">{t("memberGoals.weekOf", { date: formatDay(w.start, i18n.language), count: w.sessions })}</span>
          </li>
        ))}
      </ol>
      {target !== null && (
        <p className="mt-2 text-xs text-gray-600 dark:text-gray-400">{t("memberGoals.weeksTarget", { count: target })}</p>
      )}
    </div>
  );
}

function WeightChart({ rows }: { rows: MemberMeasurement[] }) {
  const { t, i18n } = useTranslation();
  const points = rows.filter((r) => r.weightKg !== null).slice().reverse();
  if (points.length < 2) return null;
  const values = points.map((p) => p.weightKg as number);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const w = 300;
  const h = 80;
  // Spaced by date, so a gap between weigh-ins looks like one.
  const firstDay = dayToDate(points[0].day).getTime();
  const daySpan = dayToDate(points[points.length - 1].day).getTime() - firstDay || 1;
  const coords = points.map((p) => {
    const x = ((dayToDate(p.day).getTime() - firstDay) / daySpan) * (w - 8) + 4;
    const y = h - 6 - (((p.weightKg as number) - min) / span) * (h - 12);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const first = points[0];
  const last = points[points.length - 1];
  const label = t("memberGoals.measurements.chartLabel", {
    from: formatNumber(first.weightKg, i18n.language),
    fromDate: formatDay(first.day, i18n.language),
    to: formatNumber(last.weightKg, i18n.language),
    toDate: formatDay(last.day, i18n.language),
  });
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-24 w-full" role="img" aria-label={label}>
      <polyline points={coords.join(" ")} fill="none" className="stroke-sky-600 dark:stroke-sky-400" strokeWidth={2} strokeLinejoin="round" />
      {coords.map((c, i) => {
        const [x, y] = c.split(",");
        return <circle key={points[i].id} cx={x} cy={y} r={2.5} className="fill-sky-600 dark:fill-sky-400" />;
      })}
    </svg>
  );
}

function Measurements({
  rows,
  canManage,
  busy,
  onSave,
  onDelete,
}: {
  rows: MemberMeasurement[];
  canManage: boolean;
  busy: boolean;
  onSave: (input: Parameters<typeof saveMeasurement>[1]) => Promise<boolean>;
  onDelete: (row: MemberMeasurement) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [day, setDay] = React.useState(todayIso());
  const [weight, setWeight] = React.useState("");
  const [fat, setFat] = React.useState("");
  const [muscle, setMuscle] = React.useState("");
  const [waist, setWaist] = React.useState("");
  const [note, setNote] = React.useState("");
  const [source, setSource] = React.useState<"manual" | "inbody">("manual");

  // Saving replaces the whole day, so a day already measured opens with its values:
  // adding a waist after this morning's weigh-in must not wipe the weight.
  // Moving a new entry to an unmeasured day keeps what was typed.
  const openOn = (nextDay: string, keepTyped = false) => {
    const saved = rows.find((r) => r.day === nextDay);
    setDay(nextDay);
    if (keepTyped && !saved && !rows.some((r) => r.day === day)) return;
    setWeight(saved?.weightKg?.toString() ?? "");
    setFat(saved?.bodyFatPct?.toString() ?? "");
    setMuscle(saved?.muscleMassKg?.toString() ?? "");
    setWaist(saved?.waistCm?.toString() ?? "");
    setSource(saved?.source ?? "manual");
    setNote(saved?.note ?? "");
    setOpen(true);
  };

  return (
    <div className="space-y-3 rounded-lg bg-gray-50 p-4 dark:bg-white/[0.04]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-gray-900 dark:text-white">{t("memberGoals.measurements.title")}</h4>
        {canManage && !open && (
          <button type="button" className={secondaryButton} onClick={() => openOn(todayIso())}>
            {t("memberGoals.measurements.add")}
          </button>
        )}
      </div>
      {open && (
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            const saved = await onSave({
              day,
              weightKg: parseOptionalNumber(weight),
              bodyFatPct: parseOptionalNumber(fat),
              muscleMassKg: parseOptionalNumber(muscle),
              waistCm: parseOptionalNumber(waist),
              source,
              note,
            });
            if (saved) setOpen(false);
          }}
        >
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <div>
              <label htmlFor={`${id}-day`} className={labelClass}>{t("memberGoals.measurements.date")}</label>
              <input id={`${id}-day`} className={inputClass} type="date" max={todayIso()} value={day} onChange={(e) => openOn(e.target.value, true)} required />
            </div>
            <div>
              <label htmlFor={`${id}-weight`} className={labelClass}>{t("memberGoals.measurements.weight")}</label>
              <input id={`${id}-weight`} className={inputClass} type="number" min={30} max={300} step="any" value={weight} onChange={(e) => setWeight(e.target.value)} />
            </div>
            <div>
              <label htmlFor={`${id}-fat`} className={labelClass}>{t("memberGoals.measurements.bodyFat")}</label>
              <input id={`${id}-fat`} className={inputClass} type="number" min={3} max={70} step="any" value={fat} onChange={(e) => setFat(e.target.value)} />
            </div>
            <div>
              <label htmlFor={`${id}-muscle`} className={labelClass}>{t("memberGoals.measurements.muscle")}</label>
              <input id={`${id}-muscle`} className={inputClass} type="number" min={10} max={150} step="any" value={muscle} onChange={(e) => setMuscle(e.target.value)} />
            </div>
            <div>
              <label htmlFor={`${id}-waist`} className={labelClass}>{t("memberGoals.measurements.waist")}</label>
              <input id={`${id}-waist`} className={inputClass} type="number" min={40} max={250} step="any" value={waist} onChange={(e) => setWaist(e.target.value)} />
            </div>
            <div>
              <label htmlFor={`${id}-source`} className={labelClass}>{t("memberGoals.measurements.source")}</label>
              <select id={`${id}-source`} className={inputClass} value={source} onChange={(e) => setSource(e.target.value === "inbody" ? "inbody" : "manual")}>
                <option value="manual">{t("memberGoals.measurements.sourceManual")}</option>
                <option value="inbody">{t("memberGoals.measurements.sourceInbody")}</option>
              </select>
            </div>
            <div className="col-span-2 md:col-span-3">
              <label htmlFor={`${id}-note`} className={labelClass}>{t("memberGoals.measurements.note")}</label>
              <input id={`${id}-note`} className={inputClass} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          <div className="flex gap-2">
            <button type="submit" className={primaryButton} disabled={busy}>{t("memberGoals.measurements.save")}</button>
            <button type="button" className={secondaryButton} onClick={() => setOpen(false)} disabled={busy}>{t("common.cancel")}</button>
          </div>
        </form>
      )}
      <WeightChart rows={rows} />
      {rows.length === 0 ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">{t("memberGoals.measurements.none")}</p>
      ) : (
        <div className="relative overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-start text-xs text-gray-600 dark:text-gray-400">
                <th scope="col" className="py-1 pe-3 text-start font-medium">{t("memberGoals.measurements.date")}</th>
                <th scope="col" className="py-1 pe-3 text-start font-medium">{t("memberGoals.measurements.weight")}</th>
                <th scope="col" className="py-1 pe-3 text-start font-medium">{t("memberGoals.measurements.bodyFat")}</th>
                <th scope="col" className="py-1 pe-3 text-start font-medium">{t("memberGoals.measurements.muscle")}</th>
                <th scope="col" className="py-1 pe-3 text-start font-medium">{t("memberGoals.measurements.waist")}</th>
                <th scope="col" className="py-1 text-start font-medium"><span className="sr-only">{t("members.actions")}</span></th>
              </tr>
            </thead>
            <tbody className="text-gray-900 dark:text-gray-100">
              {rows.slice(0, 12).map((r) => (
                <tr key={r.id} className="border-t border-gray-200 dark:border-gray-700">
                  <td className="py-1.5 pe-3 whitespace-nowrap">
                    {formatDay(r.day, lang)}
                    {r.source === "inbody" && <span className="ms-1 text-xs text-gray-600 dark:text-gray-400">({t("memberGoals.measurements.sourceInbody")})</span>}
                    {r.note && <span className="block whitespace-normal text-xs text-gray-600 dark:text-gray-400">{r.note}</span>}
                  </td>
                  <td className="py-1.5 pe-3">{r.weightKg !== null ? formatNumber(r.weightKg, lang) : "—"}</td>
                  <td className="py-1.5 pe-3">{r.bodyFatPct !== null ? formatNumber(r.bodyFatPct, lang) : "—"}</td>
                  <td className="py-1.5 pe-3">{r.muscleMassKg !== null ? formatNumber(r.muscleMassKg, lang) : "—"}</td>
                  <td className="py-1.5 pe-3">{r.waistCm !== null ? formatNumber(r.waistCm, lang) : "—"}</td>
                  <td className="whitespace-nowrap py-1.5">
                    {canManage && (
                      <button
                        type="button"
                        className="min-h-6 min-w-6 rounded px-2 text-xs text-sky-700 hover:bg-sky-50 dark:text-sky-300 dark:hover:bg-sky-900/30"
                        disabled={busy}
                        onClick={() => openOn(r.day)}
                        aria-label={t("memberGoals.measurements.edit", { date: formatDay(r.day, lang) })}
                      >
                        {t("memberGoals.measurements.editShort")}
                      </button>
                    )}
                    {canManage && (
                      <button
                        type="button"
                        className="min-h-6 min-w-6 rounded px-2 text-xs text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-900/30"
                        disabled={busy}
                        onClick={() => onDelete(r)}
                        aria-label={t("memberGoals.measurements.delete", { date: formatDay(r.day, lang) })}
                      >
                        {t("common.delete")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function History({ goals }: { goals: MemberGoal[] }) {
  const { t, i18n } = useTranslation();
  return (
    <div className="rounded-lg bg-gray-50 p-4 dark:bg-white/[0.04]">
      <h4 className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">{t("memberGoals.history")}</h4>
      <ul className="space-y-1 text-sm text-gray-700 dark:text-gray-300">
        {goals.map((g) => (
          <li key={g.id}>
            {t("memberGoals.historyLine", {
              goal: t(`memberGoals.types.${g.goalType}`),
              status: t(`memberGoals.ended.${g.status}`),
              from: formatDay(g.startedOn, i18n.language),
              to: formatDay(g.endedOn, i18n.language),
            })}
          </li>
        ))}
      </ul>
    </div>
  );
}
