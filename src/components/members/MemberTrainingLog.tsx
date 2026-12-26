import React from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { FiActivity } from "react-icons/fi";
import {
  deleteMemberWorkout,
  fetchMemberFitness,
  saveMemberSport,
  saveMemberWorkout,
  type MemberFitness,
  type Workout,
  type WorkoutSet,
} from "../../api/memberGoals";
import { useAuth } from "../../contexts/AuthContext";
import { useBusinessToday } from "../../hooks/useBusinessToday";
import { effortText, isTimed, measureOf, measureOfSet, minutesText, parseMinutes, type Measure } from "../../utils/exerciseMeasure";
import type { WatchWorkout } from "../../utils/watchWorkouts";
import {
  STATUS_STYLES,
  describeError,
  formatDay,
  formatNumber,
  inputClass,
  labelClass,
  parseOptionalNumber,
  primaryButton,
  secondaryButton,
  shiftDay,
} from "./goalFormat";
import SportForm from "../sports/SportForm";
import { sportLine, sportName } from "../sports/sportText";
import WatchWorkoutLine from "./WatchWorkoutLine";

// The member's training log (member_fitness): sessions the business logged, which
// staff can add, change and delete here (member_workout_save / _delete), and -
// only while the customer shares their own MTDRB Go log with this membership -
// their own workouts, food totals, profile summary, goal, weight trend, and the steps
// and workouts their watch or band recorded (Apple Health). The
// database decides what is shared; this never shows private data otherwise.

const RANGES = [7, 30, 90] as const;

export default function MemberTrainingLog({ memberId }: { memberId: string }) {
  const { t, i18n } = useTranslation();
  const today = useBusinessToday();
  const { can } = useAuth();
  const canManage = can("members.manage");
  const [range, setRange] = React.useState<(typeof RANGES)[number]>(30);
  const [data, setData] = React.useState<MemberFitness | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [editing, setEditing] = React.useState<Workout | "new" | "sport" | null>(null);
  const [busy, setBusy] = React.useState(false);
  const rangeId = React.useId();

  // Only the latest request is shown: a slower answer for another range is dropped.
  const request = React.useRef(0);
  const load = React.useCallback(async () => {
    const mine = ++request.current;
    try {
      const next = await fetchMemberFitness(memberId, shiftDay(today, -(range - 1)), today);
      if (mine !== request.current) return;
      setData(next);
      setFailed(false);
    } catch {
      if (mine === request.current) setFailed(true);
    }
  }, [memberId, range, today]);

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

  // Newest first; on one day, what was logged and then what their watch recorded.
  const sessions: Array<{ day: string; logged: Workout; watch?: undefined } | { day: string; logged?: undefined; watch: WatchWorkout }> = [
    ...(data?.workouts ?? []).map((logged) => ({ day: logged.day, logged })),
    ...(data?.watchWorkouts ?? []).map((watch) => ({ day: watch.day, watch })),
  ].sort((a, b) => b.day.localeCompare(a.day));
  const headingId = `training-log-${memberId}`;
  return (
    <section className="space-y-4" aria-labelledby={headingId} data-testid="training-log">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id={headingId} className="flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-white">
          <FiActivity className="h-5 w-5" aria-hidden="true" />
          {t("memberGoals.log.title")}
        </h3>
        <div className="flex items-center gap-2">
          <label htmlFor={rangeId} className="text-sm text-gray-700 dark:text-gray-300">{t("memberGoals.log.range")}</label>
          <select
            id={rangeId}
            className="rounded-lg border border-gray-300 bg-white ps-2 pe-8 py-1 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100"
            value={range}
            onChange={(e) => setRange(Number(e.target.value) as (typeof RANGES)[number])}
          >
            {RANGES.map((r) => (
              <option key={r} value={r}>{t("memberGoals.log.lastDays", { count: r })}</option>
            ))}
          </select>
        </div>
      </div>

      {failed ? (
        <p className="text-sm text-red-700 dark:text-red-300">{t("memberGoals.log.loadFailed")}</p>
      ) : !data ? (
        <p className="text-sm text-gray-600 dark:text-gray-400">{t("common.loading")}</p>
      ) : (
        <>
          {!data.linked ? (
            <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-700 dark:bg-white/[0.04] dark:text-gray-300">{t("memberGoals.log.notLinked")}</p>
          ) : !data.shared ? (
            <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-700 dark:bg-white/[0.04] dark:text-gray-300" data-testid="log-not-shared">
              {t("memberGoals.log.notShared")}
            </p>
          ) : (
            <SharedSummary data={data} />
          )}

          {canManage && editing === null && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={primaryButton} onClick={() => setEditing("new")}>
                {t("memberGoals.log.logSession")}
              </button>
              <button type="button" className={secondaryButton} onClick={() => setEditing("sport")}>{t("sports.log")}</button>
            </div>
          )}
          {editing === "sport" || (editing !== null && editing !== "new" && editing.sport) ? (
            <SportForm
              entry={editing === "sport" ? null : (editing.sport ?? null)}
              day={today} today={today} askDay busy={busy} primary={primaryButton} secondary={secondaryButton}
              onCancel={() => setEditing(null)}
              onSave={async (input) => {
                if (await run(() => saveMemberSport(memberId, input), "toasts.sessionSaved")) setEditing(null);
              }}
            />
          ) : editing !== null && (
            <SessionForm
              workout={editing === "new" ? null : editing}
              suggestions={data.recentExercises}
              busy={busy}
              onCancel={() => setEditing(null)}
              onSave={async (input) => {
                if (await run(() => saveMemberWorkout(memberId, input), "toasts.sessionSaved")) setEditing(null);
              }}
            />
          )}

          {sessions.length === 0 ? (
            <p className="text-sm text-gray-600 dark:text-gray-400">{t("memberGoals.log.empty")}</p>
          ) : (
            <ul className="space-y-2">
              {sessions.map(({ logged: w, watch }) => watch ? (
                <li key={watch.id} className="rounded-lg bg-gray-50 p-3 dark:bg-white/[0.04]" data-testid="watch-workout">
                  <WatchWorkoutLine workout={watch} lead={formatDay(watch.day, i18n.language)} muted="text-xs text-gray-600 dark:text-gray-400" />
                </li>
              ) : (
                <li key={w.id} className="rounded-lg bg-gray-50 p-3 dark:bg-white/[0.04]" data-testid="log-workout">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-gray-900 dark:text-white">{w.sport ? sportName(w.sport.sport, w.sport.name, t) : w.title || t("memberGoals.log.untitled")}</p>
                      <p className="text-xs text-gray-600 dark:text-gray-400">
                        {formatDay(w.day, i18n.language)} ·{" "}
                        {w.source ? t("memberGoals.log.byBusiness", { name: w.source }) : t("memberGoals.log.ownWorkout")}
                      </p>
                    </div>
                    {canManage && w.editable && (
                      <div className="flex gap-2">
                        <button type="button" className={secondaryButton} disabled={busy} onClick={() => setEditing(w)}>
                          {t("memberGoals.log.edit")}
                        </button>
                        <button
                          type="button"
                          className={secondaryButton}
                          disabled={busy}
                          onClick={() => {
                            if (window.confirm(t("memberGoals.log.deleteConfirm"))) void run(() => deleteMemberWorkout(w.id), "toasts.sessionDeleted");
                          }}
                        >
                          {t("common.delete")}
                        </button>
                      </div>
                    )}
                  </div>
                  {w.sport ? (
                    <p className="mt-2 text-sm text-gray-700 dark:text-gray-300">{sportLine(w.sport, t, (v) => formatNumber(v, i18n.language, 2))}</p>
                  ) : w.sets.length > 0 && (
                    <ul className="mt-2 space-y-0.5 text-sm text-gray-700 dark:text-gray-300">
                      {w.sets.map((s, i) => (
                        <li key={i}>
                          {isTimed(s)
                            ? t("memberGoals.log.setTimed", {
                                exercise: s.exercise,
                                what: [effortText(s, t, (v) => formatNumber(v, i18n.language, 2)), s.weightKg ? t("memberGoals.kg", { value: formatNumber(s.weightKg, i18n.language, 2) }) : ""].filter(Boolean).join(" × "),
                              })
                            : s.weightKg !== null
                            ? t("memberGoals.log.setWithWeight", { exercise: s.exercise, count: s.reps, kg: formatNumber(s.weightKg, i18n.language, 2) })
                            : t("memberGoals.log.setLine", { exercise: s.exercise, count: s.reps })}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function SharedSummary({ data }: { data: MemberFitness }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const eatenDays = data.days.filter((d) => d.foodEntries > 0);
  const avgEaten = eatenDays.length > 0 ? Math.round(eatenDays.reduce((s, d) => s + d.calories, 0) / eatenDays.length) : null;
  const p = data.profile;
  const g = data.goal;
  const gp = data.goalProgress;
  const lastWeight = data.weights[data.weights.length - 1];
  const steps = data.days.flatMap((d) => (d.steps === null ? [] : [d.steps]));
  const avgSteps = steps.length > 0 ? Math.round(steps.reduce((sum, n) => sum + n, 0) / steps.length) : null;
  return (
    <div className="space-y-3 rounded-lg bg-gray-50 p-4 dark:bg-white/[0.04]" data-testid="log-shared">
      <p className="text-sm font-semibold text-gray-900 dark:text-white">{t("memberGoals.log.sharedTitle")}</p>
      {p && (
        <dl className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
          {p.age !== null && <Fact label={t("memberGoals.log.age")} value={formatNumber(p.age, lang, 0)} />}
          {p.sex && <Fact label={t("memberGoals.log.sex")} value={t(`memberGoals.sex.${p.sex}`)} />}
          {p.heightCm !== null && <Fact label={t("memberGoals.log.height")} value={t("memberGoals.cm", { value: formatNumber(p.heightCm, lang) })} />}
          {p.activityLevel && <Fact label={t("memberGoals.log.activity")} value={t(`memberGoals.activity.${p.activityLevel}`)} />}
          {p.experience && <Fact label={t("memberGoals.log.experience")} value={t(`memberGoals.experience.${p.experience}`)} />}
          {p.trainingDays !== null && <Fact label={t("memberGoals.log.trainingDays")} value={formatNumber(p.trainingDays, lang, 0)} />}
        </dl>
      )}
      {g?.goalType && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
          <span>{t("memberGoals.log.theirGoal", { goal: t(`memberGoals.customerTypes.${g.goalType}`) })}</span>
          {gp?.status && (
            <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_STYLES[gp.status] ?? STATUS_STYLES.not_enough_data}`}>
              {t(`memberGoals.customerStatus.${gp.status}`)}
            </span>
          )}
          {g.targetWeightKg !== null && <span>{t("memberGoals.log.targetWeight", { value: formatNumber(g.targetWeightKg, lang) })}</span>}
        </div>
      )}
      {g && g.calorieTarget !== null && (
        <p className="text-sm text-gray-700 dark:text-gray-300">
          {t("memberGoals.log.targets", {
            calories: formatNumber(g.calorieTarget, lang, 0),
            protein: formatNumber(g.proteinTargetG, lang, 0) || "—",
            carbs: formatNumber(g.carbsTargetG, lang, 0) || "—",
            fat: formatNumber(g.fatTargetG, lang, 0) || "—",
          })}
        </p>
      )}
      {avgEaten !== null && (
        <p className="text-sm text-gray-700 dark:text-gray-300">{t("memberGoals.log.avgEaten", { value: formatNumber(avgEaten, lang, 0), days: eatenDays.length })}</p>
      )}
      {lastWeight && (
        <p className="text-sm text-gray-700 dark:text-gray-300">
          {t("memberGoals.log.weightTrend", {
            value: formatNumber(lastWeight.trendKg ?? lastWeight.weightKg, lang),
            date: formatDay(lastWeight.day, lang),
          })}
          {gp?.actualRateKg !== null && gp?.actualRateKg !== undefined && ` · ${t("memberGoals.rate", { value: formatNumber(gp.actualRateKg, lang, 2) })}`}
        </p>
      )}
      {avgSteps !== null && (
        <p className="text-sm text-gray-700 dark:text-gray-300">
          {t("memberGoals.log.avgSteps", { value: formatNumber(avgSteps, lang, 0), days: steps.length })}
          {data.stepsTarget !== null && ` · ${t("memberGoals.log.stepsTarget", { value: formatNumber(data.stepsTarget, lang, 0) })}`}
        </p>
      )}
      <p className="text-xs text-gray-600 dark:text-gray-400">{t("memberGoals.log.disclaimer")}</p>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-gray-600 dark:text-gray-400">{label}</dt>
      <dd className="font-medium text-gray-900 dark:text-white">{value}</dd>
    </div>
  );
}

/** `measure` is what a saved set was counted in, until its exercise is changed. Time is typed in minutes for cardio. */
type SetDraft = { exercise: string; reps: string; kg: string; time: string; km: string; measure?: Measure };
const blankSet = (exercise = ""): SetDraft => ({ exercise, reps: "", kg: "", time: "", km: "" });
const measureOfDraft = (s: SetDraft): Measure => s.measure ?? measureOf(s.exercise);

function draftOf(s: WorkoutSet): SetDraft {
  const measure = measureOfSet(s);
  return {
    exercise: s.exercise,
    measure,
    reps: measure === "reps" ? String(s.reps) : "",
    kg: s.weightKg?.toString() ?? "",
    time: !s.seconds ? "" : measure === "cardio" ? minutesText(s.seconds) : String(s.seconds),
    km: s.metres ? String(s.metres / 1000) : "",
  };
}

function setOf(s: SetDraft): WorkoutSet {
  const measure = measureOfDraft(s);
  const weightKg = parseOptionalNumber(s.kg);
  if (measure === "reps") return { exercise: s.exercise, reps: parseOptionalNumber(s.reps) ?? 0, weightKg };
  const seconds = measure === "cardio" ? parseMinutes(s.time) : parseOptionalNumber(s.time);
  const metres = Math.round((parseOptionalNumber(s.km) ?? 0) * 1000);
  return { exercise: s.exercise, reps: seconds || metres ? 1 : 0, weightKg, ...(seconds ? { seconds } : null), ...(metres ? { metres } : null) };
}

function SessionForm({
  workout,
  suggestions,
  busy,
  onCancel,
  onSave,
}: {
  workout: Workout | null;
  suggestions: string[];
  busy: boolean;
  onCancel: () => void;
  onSave: (input: Parameters<typeof saveMemberWorkout>[1]) => void;
}) {
  const { t } = useTranslation();
  const today = useBusinessToday();
  const id = React.useId();
  const [day, setDay] = React.useState(workout?.day ?? today);
  const [title, setTitle] = React.useState(workout?.title ?? "");
  const [minutes, setMinutes] = React.useState(workout?.durationMin?.toString() ?? "");
  const [notes, setNotes] = React.useState(workout?.notes ?? "");
  const [sets, setSets] = React.useState<SetDraft[]>(
    workout?.sets.length
      ? workout.sets.map(draftOf)
      : [blankSet()],
  );
  /** Another exercise may be counted in something else; figures that mean nothing for it go. */
  const rename = (i: number, exercise: string) => {
    const from = measureOfDraft(sets[i]!);
    const to = measureOf(exercise);
    update(i, { exercise, measure: undefined, ...(from === to ? null : { reps: "", time: "", km: "", ...(to === "reps" || to === "carry" ? null : { kg: "" }) }) });
  };
  const update = (i: number, patch: Partial<SetDraft>) => setSets((prev) => prev.map((s, j) => (j === i ? { ...s, ...patch } : s)));

  return (
    <form
      className="space-y-3 rounded-lg border border-gray-200 p-4 dark:border-gray-700"
      aria-label={workout ? t("memberGoals.log.editSession") : t("memberGoals.log.logSession")}
      onSubmit={(e) => {
        e.preventDefault();
        const clean: WorkoutSet[] = sets.map(setOf);
        onSave({ id: workout?.id ?? null, day, title, notes, durationMin: parseOptionalNumber(minutes), caloriesBurned: workout?.caloriesBurned ?? null, sets: clean });
      }}
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <div>
          <label htmlFor={`${id}-title`} className={labelClass}>{t("memberGoals.log.sessionTitle")}</label>
          <input id={`${id}-title`} className={inputClass} maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div>
          <label htmlFor={`${id}-day`} className={labelClass}>{t("memberGoals.log.day")}</label>
          <input id={`${id}-day`} className={inputClass} type="date" max={today} value={day} onChange={(e) => setDay(e.target.value)} required />
        </div>
        <div>
          <label htmlFor={`${id}-min`} className={labelClass}>{t("memberGoals.log.minutes")}</label>
          <input id={`${id}-min`} className={inputClass} type="number" min={1} max={600} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </div>
      </div>
      <datalist id={`${id}-exercises`}>
        {suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <fieldset className="space-y-2">
        <legend className={labelClass}>{t("memberGoals.log.sets")}</legend>
        {sets.map((s, i) => {
          const measure = measureOfDraft(s);
          const named = s.exercise.trim() !== "";
          return (
          <div key={i} className="grid grid-cols-[1fr_5rem_5rem_auto] items-end gap-2">
            <div>
              <label htmlFor={`${id}-ex-${i}`} className="sr-only">{t("memberGoals.log.exerciseN", { n: i + 1 })}</label>
              <input id={`${id}-ex-${i}`} className={inputClass} list={`${id}-exercises`} maxLength={60} placeholder={t("memberGoals.log.exercise")} required={Boolean(s.reps || s.kg || s.time || s.km)} value={s.exercise} onChange={(e) => rename(i, e.target.value)} />
            </div>
            {measure === "reps" ? <div>
              <label htmlFor={`${id}-reps-${i}`} className="sr-only">{t("memberGoals.log.repsN", { n: i + 1 })}</label>
              <input id={`${id}-reps-${i}`} className={inputClass} type="number" min={1} max={1000} placeholder={t("memberGoals.log.reps")} required={s.exercise.trim() !== ""} value={s.reps} onChange={(e) => update(i, { reps: e.target.value })} />
            </div> : measure === "cardio" ? <div>
              <label htmlFor={`${id}-time-${i}`} className="sr-only">{t("memberGoals.log.minutesN", { n: i + 1 })}</label>
              <input id={`${id}-time-${i}`} className={inputClass} type="text" dir="ltr" maxLength={6} pattern="\d{1,3}([.]\d+)?|\d{0,3}:[0-5]\d" title={t("memberGoals.log.minutesHint")} placeholder={t("memberGoals.log.minutesShort")} required={named && s.km === ""} value={s.time} onChange={(e) => update(i, { time: e.target.value })} />
            </div> : <div>
              <label htmlFor={`${id}-time-${i}`} className="sr-only">{t("memberGoals.log.secondsN", { n: i + 1 })}</label>
              <input id={`${id}-time-${i}`} className={inputClass} type="number" min={1} max={36000} placeholder={t("memberGoals.log.secondsShort")} required={named && s.km === ""} value={s.time} onChange={(e) => update(i, { time: e.target.value })} />
            </div>}
            {measure === "cardio" ? <div>
              <label htmlFor={`${id}-km-${i}`} className="sr-only">{t("memberGoals.log.kmN", { n: i + 1 })}</label>
              <input id={`${id}-km-${i}`} className={inputClass} type="number" min={0.001} max={500} step="any" placeholder={t("memberGoals.log.kmShort")} value={s.km} onChange={(e) => update(i, { km: e.target.value })} />
            </div> : measure === "hold" ? <div /> : <div>
              <label htmlFor={`${id}-kg-${i}`} className="sr-only">{t("memberGoals.log.kgN", { n: i + 1 })}</label>
              <input id={`${id}-kg-${i}`} className={inputClass} type="number" min={0} max={1000} step="any" placeholder={t("memberGoals.log.kgShort")} value={s.kg} onChange={(e) => update(i, { kg: e.target.value })} />
            </div>}
            <button
              type="button"
              className="min-h-6 min-w-6 rounded px-2 py-2 text-sm text-gray-700 hover:bg-gray-100 disabled:opacity-40 dark:text-gray-300 dark:hover:bg-gray-700"
              aria-label={t("memberGoals.log.removeSet", { n: i + 1 })}
              disabled={sets.length === 1}
              onClick={() => setSets((prev) => prev.filter((_, j) => j !== i))}
            >
              ×
            </button>
          </div>
          );
        })}
        <button
          type="button"
          className={secondaryButton}
          disabled={sets.length >= 100}
          onClick={() => setSets((prev) => [...prev, { ...blankSet(prev[prev.length - 1]?.exercise), measure: prev[prev.length - 1]?.measure }])}
        >
          {t("memberGoals.log.addSet")}
        </button>
      </fieldset>
      <div>
        <label htmlFor={`${id}-notes`} className={labelClass}>{t("memberGoals.log.notes")}</label>
        <textarea id={`${id}-notes`} className={inputClass} rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <div className="flex gap-2">
        <button type="submit" className={primaryButton} disabled={busy}>{t("memberGoals.log.saveSession")}</button>
        <button type="button" className={secondaryButton} disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </form>
  );
}
