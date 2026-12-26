import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { FiChevronLeft, FiChevronRight, FiEdit2, FiTrash2 } from "react-icons/fi";
import {
  addFood, deleteFood, deleteMeasurements, deleteWeight, deleteWorkout, fetchDay, fetchMeasurements, fetchSports, fetchWeightTrend, MEALS, MEASUREMENT_FIELDS,
  MEASUREMENT_LIMITS, removeWatchWorkout, saveMeasurements, saveSport, type DayLog, type Meal, type MeasurementDay, type MeasurementValues,
} from "../../api/portal";
import { useRemoteData } from "../../hooks/useRemoteData";
import { shiftDay } from "../../components/members/goalFormat";
import WatchWorkoutLine from "../../components/members/WatchWorkoutLine";
import SportForm from "../../components/sports/SportForm";
import { sportLine, sportName, sportTotalLines } from "../../components/sports/sportText";
import type { LoggedSport, SportInput } from "../../utils/sports";
import { inLimits, LIMITS } from "../../utils/customerPlan";
import Loadable from "../../components/portal/Loadable";
import LogWeightForm from "../../components/portal/LogWeightForm";
import WaterButtons from "../../components/portal/WaterButtons";
import { Card, LockedNote, TargetBar } from "../../components/portal/cards";
import { LengthField, NumberField } from "../../components/portal/fields";
import { HealthDisclaimer } from "../../components/portal/PlanBreakdown";
import { useBodyFormat, usePortal, usePortalError } from "../../components/portal/portalContext";
import { inputClass, labelClass, linkButton, mutedClass, primaryButton, secondaryButton } from "../../components/portal/styles";

const iconButton =
  "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-gray-600 hover:bg-gray-100 disabled:opacity-40 dark:text-gray-300 dark:hover:bg-gray-700";

/**
 * A day's food, water, weight and measurements (/me/log). Without personal tracking
 * everything stays readable and can still be deleted, as the database allows; the
 * forms for new entries are replaced by why (LockedNote).
 */
export default function Log() {
  const { t } = useTranslation();
  const { plan, refreshPlan, tracking, today } = usePortal();
  const units = plan.profile.units;
  const format = useBodyFormat(units);
  const describe = usePortalError();
  const [day, setDay] = useState(today);
  const log = useRemoteData(() => fetchDay(day), [day]);
  const weights = useRemoteData(() => fetchWeightTrend(shiftDay(today, -364), today), [today]);
  const body = useRemoteData(() => fetchMeasurements(shiftDay(today, -364), today), [today]);
  const sports = useRemoteData(() => fetchSports(day), [day]);
  /** The sport form: a new one, one being changed, or closed. It belongs to the day it was opened on. */
  const [sportForm, setSportForm] = useState<{ day: string; entry: LoggedSport | null } | null>(null);
  const [savingSport, setSavingSport] = useState(false);
  // While the next day loads, the previous one's entries must not look like its own.
  const state = { ...log, data: log.data?.day === day ? log.data : null };

  /** Runs a delete, says so, and reloads what it changed. */
  const run = async (action: () => Promise<void>, ...reload: Array<() => void>) => {
    try {
      await action();
      toast.success(t("toasts.portalDeleted"));
      reload.forEach((fn) => fn());
    } catch (err) {
      toast.error(describe(err));
    }
  };

  const keepSport = async (input: SportInput) => {
    setSavingSport(true);
    try {
      await saveSport(input);
      toast.success(t("toasts.portalSaved"));
      setSportForm(null);
      log.refresh();
      sports.refresh();
    } catch (err) {
      toast.error(describe(err));
    } finally {
      setSavingSport(false);
    }
  };

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold text-gray-900 dark:text-white">{t("portal.nav.log")}</h1>
      {!tracking.unlocked && <LockedNote />}

      <div className="flex items-center gap-2">
        <button type="button" className={iconButton} aria-label={t("portal.log.previousDay")} onClick={() => setDay(shiftDay(day, -1))}>
          <FiChevronLeft className="h-5 w-5 rtl:rotate-180" aria-hidden="true" />
        </button>
        <label className="flex-1">
          <span className="sr-only">{t("portal.log.day")}</span>
          <input type="date" className={inputClass} value={day} max={today} onChange={(e) => e.target.value && e.target.value <= today && setDay(e.target.value)} />
        </label>
        <button type="button" className={iconButton} aria-label={t("portal.log.nextDay")} disabled={day >= today} onClick={() => setDay(shiftDay(day, 1))}>
          <FiChevronRight className="h-5 w-5 rtl:rotate-180" aria-hidden="true" />
        </button>
      </div>

      <Card title={t("portal.food.title")}>
        <Loadable state={state}>
          {(d) => (
            <div className="space-y-4">
              <TargetBar label={t("portal.food.calories")} value={d.eaten.calories} target={d.calorieTarget} format={format.calories} />
              <FoodList log={d} onDelete={(id) => void run(() => deleteFood(id), log.refresh)} />
              {tracking.unlocked && <FoodForm key={day} day={day} onSaved={log.refresh} />}
              {d.calorieTarget !== null && <HealthDisclaimer />}
            </div>
          )}
        </Loadable>
      </Card>

      <Card title={t("portal.water.title")}>
        <Loadable state={state}>
          {(d) => (
            <div className="space-y-3">
              <TargetBar label={t("portal.water.drunk")} value={d.waterMl} target={d.waterTargetMl} format={format.litres} />
              {tracking.unlocked && <WaterButtons day={day} ownMl={d.waterMl - d.waterFoodMl} onSaved={log.refresh} />}
            </div>
          )}
        </Loadable>
      </Card>

      {/* From the person's iPhone or watch, on a day it counted something. */}
      {state.data && (state.data.health.steps !== null || state.data.health.activeKcal !== null) && (
        <Card title={t("watch.steps")}>
          {state.data.health.steps !== null && (
            <TargetBar label={t("watch.counted")} value={state.data.health.steps} target={state.data.stepsTarget} format={format.number} />
          )}
          {state.data.health.activeKcal !== null && (
            <p className={`mt-2 ${mutedClass}`}>{t("watch.activeEnergy", { value: format.calories(state.data.health.activeKcal) })}</p>
          )}
        </Card>
      )}

      <Card title={t("portal.workouts.title")}>
        <Loadable state={state}>
          {(d) => (
            <div className="space-y-4">
            {d.workouts.length + d.health.workouts.length === 0 ? (
              <p className={mutedClass}>{t("portal.workouts.empty")}</p>
            ) : (
              <ul className="space-y-2">
                {d.workouts.map((w) => w.sport ? (
                  <SportItem
                    key={w.id} sport={w.sport} source={w.source}
                    onEdit={(entry) => setSportForm({ day, entry })}
                    onDelete={() => void run(() => deleteWorkout(w.id), log.refresh, sports.refresh)}
                  />
                ) : (
                  <li key={w.id} className="text-sm text-gray-900 dark:text-white">
                    <span className="font-medium">{w.title || t("portal.workouts.untitled")}</span>
                    <span className={`block ${mutedClass}`}>
                      {[
                        t("portal.workouts.sets", { count: w.sets }),
                        w.minutes === null ? null : t("portal.workouts.minutes", { count: w.minutes }),
                        w.source,
                      ].filter(Boolean).join(" · ")}
                    </span>
                  </li>
                ))}
                {d.health.workouts.map((w) => (
                  <li key={w.id} className="flex items-start justify-between gap-3" data-testid="watch-workout">
                    <div className="min-w-0"><WatchWorkoutLine workout={w} muted={mutedClass} /></div>
                    <button
                      type="button" className={iconButton} aria-label={t("watch.remove", { name: t(`watch.kinds.${w.kind}`) })}
                      onClick={() => {
                        if (window.confirm(t("watch.removeConfirm"))) void run(() => removeWatchWorkout(w.id), log.refresh);
                      }}
                    >
                      <FiTrash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {sportForm?.day === day ? (
              <SportForm
                key={sportForm.entry?.id ?? "new"} entry={sportForm.entry} day={day} today={today} busy={savingSport}
                primary={primaryButton} secondary={secondaryButton} onSave={(input) => void keepSport(input)} onCancel={() => setSportForm(null)}
              />
            ) : tracking.unlocked && (
              <button type="button" className={secondaryButton} onClick={() => setSportForm({ day, entry: null })}>{t("sports.log")}</button>
            )}
            </div>
          )}
        </Loadable>
      </Card>

      {sports.data && sports.data.length > 0 && (
        <Card title={t("sports.yours")}>
          <ul className="space-y-3" data-testid="sport-totals">
            {sports.data.map((s) => (
              <li key={`${s.sport}-${s.name}`} className="text-sm">
                <p className="font-medium text-gray-900 dark:text-white">{sportName(s.sport, s.name, t)}</p>
                {sportTotalLines(s, t, (v) => format.number(v, 2), format.day, day.slice(0, 7) === today.slice(0, 7)).map((line, i) => <p key={i} className={mutedClass}>{line}</p>)}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card title={t("portal.weight.title")}>
        <Loadable state={state}>
          {(d) => (
            <div className="space-y-4">
              {tracking.unlocked && (
                <LogWeightForm
                  key={`${day}-${d.weightKg}-${d.bodyFatPct}-${units}`}
                  withBodyFat day={day} weightKg={d.weightKg} bodyFatPct={d.bodyFatPct} units={units}
                  onSaved={() => { log.refresh(); weights.refresh(); refreshPlan(); }}
                />
              )}
              <Loadable state={weights}>
                {(w) =>
                  w.weighIns.length === 0 ? (
                    <p className={mutedClass}>{t("portal.weight.none")}</p>
                  ) : (
                    <div className="relative max-h-72 overflow-auto" tabIndex={0} role="region" aria-label={t("portal.weight.history")}>
                      <table className="w-full text-start text-sm">
                        <thead>
                          <tr className="text-gray-600 dark:text-gray-300">
                            <th scope="col" className="py-1 text-start font-medium">{t("portal.log.day")}</th>
                            <th scope="col" className="py-1 text-start font-medium">{t("portal.weight.weighIn")}</th>
                            <th scope="col" className="py-1 text-start font-medium">{t("portal.weight.trend")}</th>
                            <th scope="col" className="py-1"><span className="sr-only">{t("portal.log.actions")}</span></th>
                          </tr>
                        </thead>
                        <tbody className="text-gray-900 dark:text-white">
                          {[...w.weighIns].reverse().map((entry) => (
                            <tr key={entry.day} className="border-t border-gray-200 dark:border-gray-700">
                              <td className="py-1.5">{format.day(entry.day)}</td>
                              <td className="py-1.5">
                                {format.weight(entry.weightKg)}
                                {entry.fromHealth && <span className={`block ${mutedClass}`}>{t("watch.appleHealth")}</span>}
                              </td>
                              <td className="py-1.5">{entry.trendKg === null ? "" : format.weight(entry.trendKg)}</td>
                              <td className="text-end">
                                <button
                                  type="button" className={iconButton} aria-label={t("portal.weight.delete", { day: format.day(entry.day) })}
                                  onClick={() => void run(() => deleteWeight(entry.day), log.refresh, weights.refresh, refreshPlan)}
                                >
                                  <FiTrash2 className="h-4 w-4" aria-hidden="true" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                }
              </Loadable>
            </div>
          )}
        </Loadable>
      </Card>

      <Card title={t("portal.measurements.title")}>
        <Loadable state={body}>
          {(m) => {
            const mine = m.entries.find((e) => e.day === day) ?? null;
            return (
              <div className="space-y-4">
                {tracking.unlocked && (
                  <MeasurementForm key={`${day}-${units}-${JSON.stringify(mine)}`} day={day} saved={mine} onSaved={body.refresh} />
                )}
                {m.entries.length === 0 ? (
                  <p className={mutedClass}>{t("portal.measurements.empty")}</p>
                ) : (
                  <ul className="divide-y divide-gray-200 dark:divide-gray-700">
                    {m.entries.slice(0, 12).map((e) => (
                      <li key={e.day} className="flex items-start justify-between gap-3 py-2">
                        <div className="min-w-0 text-sm">
                          <p className="font-medium text-gray-900 dark:text-white">{format.day(e.day)}</p>
                          <p className={mutedClass}>
                            {MEASUREMENT_FIELDS.flatMap((f) => {
                              const value = e.values[f];
                              return value === null ? [] : [`${t(`portal.measurements.fields.${f}`)} ${format.length(value)}`];
                            }).concat(e.bodyFatPct === null ? [] : [`${t("portal.weight.bodyFat")} ${format.number(e.bodyFatPct, 1)}%`]).join(" · ")}
                          </p>
                        </div>
                        <button
                          type="button" className={iconButton} aria-label={t("portal.measurements.delete", { day: format.day(e.day) })}
                          onClick={() => void run(() => deleteMeasurements(e.day), body.refresh)}
                        >
                          <FiTrash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {Object.keys(m.changes).length > 0 && (
                  <p className={mutedClass}>
                    {t("portal.measurements.changes", {
                      list: MEASUREMENT_FIELDS.flatMap((f) => {
                        const change = m.changes[f];
                        return change === null || change === undefined ? [] : [`${t(`portal.measurements.fields.${f}`)} ${format.lengthChange(change)}`];
                      }).join(t("portal.listSeparator")),
                    })}
                  </p>
                )}
              </div>
            );
          }}
        </Loadable>
      </Card>
    </div>
  );
}

/** A sport on the day; one a gym or coach logged is theirs to change. */
function SportItem({ sport, source, onEdit, onDelete }: { sport: LoggedSport; source: string | null; onEdit: (entry: LoggedSport) => void; onDelete: () => void }) {
  const { t } = useTranslation();
  const format = useBodyFormat("metric");
  const name = sportName(sport.sport, sport.name, t);
  return (
    <li className="flex items-start justify-between gap-3 text-sm" data-testid="sport">
      <div className="min-w-0">
        <p className="font-medium text-gray-900 dark:text-white">{name}</p>
        <p className={mutedClass}>{[sportLine(sport, t, (v) => format.number(v, 2)), source].filter(Boolean).join(" · ")}</p>
        {sport.notes && <p className={mutedClass}>{sport.notes}</p>}
      </div>
      {!source && (
        <div className="flex">
          <button type="button" className={iconButton} aria-label={t("sports.editNamed", { name })} onClick={() => onEdit(sport)}><FiEdit2 className="h-4 w-4" aria-hidden="true" /></button>
          <button type="button" className={iconButton} aria-label={t("sports.deleteNamed", { name })} onClick={() => { if (window.confirm(t("sports.deleteConfirm", { name }))) onDelete(); }}>
            <FiTrash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </li>
  );
}

function FoodList({ log, onDelete }: { log: DayLog; onDelete: (id: string) => void }) {
  const { t } = useTranslation();
  const format = useBodyFormat("metric");
  if (log.food.length === 0) return <p className={mutedClass}>{t("portal.food.empty")}</p>;
  return (
    <div className="space-y-3">
      {MEALS.map((meal) => {
        const entries = log.food.filter((f) => f.meal === meal);
        if (entries.length === 0) return null;
        return (
          <div key={meal}>
            <h3 className="text-sm font-semibold text-gray-800 dark:text-gray-200">{t(`portal.food.meals.${meal}`)}</h3>
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {entries.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-3 py-1.5">
                  <div className="min-w-0 text-sm">
                    <p className="break-words text-gray-900 dark:text-white">{f.name}</p>
                    <p className={mutedClass}>
                      {[
                        format.calories(f.calories),
                        f.proteinG === null ? null : `${t("portal.food.protein")} ${format.grams(f.proteinG)}`,
                        f.carbsG === null ? null : `${t("portal.food.carbs")} ${format.grams(f.carbsG)}`,
                        f.fatG === null ? null : `${t("portal.food.fat")} ${format.grams(f.fatG)}`,
                      ].filter(Boolean).join(" · ")}
                    </p>
                  </div>
                  <button type="button" className={iconButton} aria-label={t("portal.food.delete", { name: f.name })} onClick={() => onDelete(f.id)}>
                    <FiTrash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

/** The meal most people are logging at this hour. */
function mealNow(): Meal {
  const hour = new Date().getHours();
  return hour < 11 ? "breakfast" : hour < 16 ? "lunch" : hour < 19 ? "snack" : "dinner";
}

function FoodForm({ day, onSaved }: { day: string; onSaved: () => void }) {
  const { t } = useTranslation();
  const describe = usePortalError();
  const empty = { name: "", calories: null, proteinG: null, carbsG: null, fatG: null };
  const [meal, setMeal] = useState<Meal>(mealNow);
  const [food, setFood] = useState<{ name: string; calories: number | null; proteinG: number | null; carbsG: number | null; fatG: number | null }>(empty);
  const [busy, setBusy] = useState(false);
  const macros = [food.proteinG, food.carbsG, food.fatG];
  const caloriesOk = inLimits(food.calories, [0, 5000]);
  const ready = food.name.trim() !== "" && food.calories !== null && caloriesOk && macros.every((m) => inLimits(m, [0, 500]));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || food.calories === null || busy) return;
    setBusy(true);
    try {
      await addFood(day, { ...food, meal, name: food.name.trim(), calories: Math.round(food.calories) });
      toast.success(t("toasts.portalSaved"));
      setFood(empty);
      onSaved();
    } catch (err) {
      toast.error(describe(err));
    } finally {
      setBusy(false);
    }
  };
  const macro = (label: string, value: number | null, set: (v: number | null) => void) => (
    <NumberField label={label} unit={t("portal.units.g")} value={value} onChange={set} error={inLimits(value, [0, 500]) ? null : t("portal.errors.macro")} />
  );

  return (
    <form onSubmit={save} noValidate aria-label={t("portal.food.add")} className="space-y-3 rounded-xl bg-gray-50 p-3 dark:bg-gray-900">
      <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
        <label>
          <span className={labelClass}>{t("portal.food.meal")}</span>
          <select className={inputClass} value={meal} onChange={(e) => setMeal(e.target.value as Meal)}>
            {MEALS.map((m) => <option key={m} value={m}>{t(`portal.food.meals.${m}`)}</option>)}
          </select>
        </label>
        <label>
          <span className={labelClass}>{t("portal.food.name")}</span>
          <input className={inputClass} type="text" maxLength={80} value={food.name} onChange={(e) => setFood({ ...food, name: e.target.value })} />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <NumberField
          whole label={t("portal.food.calories")} value={food.calories} onChange={(calories) => setFood({ ...food, calories })}
          error={caloriesOk ? null : t("portal.errors.calories")}
        />
        {macro(t("portal.food.protein"), food.proteinG, (proteinG) => setFood({ ...food, proteinG }))}
        {macro(t("portal.food.carbs"), food.carbsG, (carbsG) => setFood({ ...food, carbsG }))}
        {macro(t("portal.food.fat"), food.fatG, (fatG) => setFood({ ...food, fatG }))}
      </div>
      <button type="submit" className={primaryButton} disabled={!ready || busy}>{busy ? t("portal.saving") : t("portal.food.add")}</button>
    </form>
  );
}

const NO_VALUES = MEASUREMENT_FIELDS.reduce((all, f) => ({ ...all, [f]: null }), {} as MeasurementValues);

/** Starts from the day's saved figures, because saving replaces the day whole. */
function MeasurementForm({ day, saved, onSaved }: { day: string; saved: MeasurementDay | null; onSaved: () => void }) {
  const { t } = useTranslation();
  const { plan } = usePortal();
  const format = useBodyFormat(plan.profile.units);
  const describe = usePortalError();
  const [open, setOpen] = useState(false);
  const [values, setValues] = useState<MeasurementValues>(saved?.values ?? NO_VALUES);
  const [fat, setFat] = useState(saved?.bodyFatPct ?? null);
  const [busy, setBusy] = useState(false);
  const problems = MEASUREMENT_FIELDS.filter((f) => !inLimits(values[f], MEASUREMENT_LIMITS[f]));
  const any = fat !== null || MEASUREMENT_FIELDS.some((f) => values[f] !== null);
  const ready = any && problems.length === 0 && inLimits(fat, LIMITS.bodyFatPct);

  if (!open) {
    return (
      <button type="button" className={secondaryButton} onClick={() => setOpen(true)}>
        {saved ? t("portal.measurements.edit") : t("portal.measurements.add")}
      </button>
    );
  }
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    try {
      await saveMeasurements(day, values, fat);
      toast.success(t("toasts.portalSaved"));
      setOpen(false);
      onSaved();
    } catch (err) {
      toast.error(describe(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} noValidate className="space-y-3 rounded-xl bg-gray-50 p-3 dark:bg-gray-900">
      <p className={mutedClass}>{t("portal.measurements.for", { day: format.day(day) })}</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {MEASUREMENT_FIELDS.map((f) => (
          <LengthField
            key={f} label={t(`portal.measurements.fields.${f}`)} units={plan.profile.units} value={values[f]}
            onChange={(v) => setValues((all) => ({ ...all, [f]: v }))}
            error={problems.includes(f)
              ? t("portal.errors.range", { min: format.length(MEASUREMENT_LIMITS[f][0]), max: format.length(MEASUREMENT_LIMITS[f][1]) })
              : null}
          />
        ))}
        <NumberField label={t("portal.weight.bodyFat")} unit="%" value={fat} onChange={setFat} error={inLimits(fat, LIMITS.bodyFatPct) ? null : t("portal.errors.bodyFat")} />
      </div>
      <div className="flex gap-3">
        <button type="submit" className={primaryButton} disabled={!ready || busy}>{busy ? t("portal.saving") : t("portal.save")}</button>
        <button type="button" className={linkButton} onClick={() => setOpen(false)}>{t("portal.cancel")}</button>
      </div>
    </form>
  );
}
