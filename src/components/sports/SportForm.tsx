import React, { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { EFFORTS, SPORTS, effortOf, hasDistance, hasScore, sportOf, type Effort, type LoggedSport, type SportInput, type SportKey } from "../../utils/sports";
import { inputClass, labelClass } from "../members/goalFormat";
import { NumberField } from "../portal/fields";
import { sportPace } from "./sportText";

const GROUPS = ["match", "distance", "time"] as const;
/** The longest distance the database takes (fitness_sport_set). */
const MOST_METRES = 500_000;

/**
 * "Log a sport": which one, how long, and what that sport is measured by, a distance or a
 * score. The customer's own page and the coach's log share it, each with its own buttons.
 */
export default function SportForm({ entry, day: startDay, today, askDay, busy, primary, secondary, onSave, onCancel }: {
  entry: LoggedSport | null;
  day: string;
  today: string;
  /** Show the date (a coach's log); the customer's page has its own day. */
  askDay?: boolean;
  busy: boolean;
  primary: string;
  secondary: string;
  onSave: (input: SportInput) => void;
  onCancel: () => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const [sport, setSport] = useState<SportKey | "">(sportOf(entry?.sport)?.key ?? "");
  const [name, setName] = useState(entry?.sport === "other" ? entry.name : "");
  const [day, setDay] = useState(entry?.day || startDay);
  const [minutes, setMinutes] = useState<number | null>(entry ? Math.max(1, Math.round(entry.seconds / 60)) : null);
  const [metres, setMetres] = useState<number | null>(entry?.metres ?? null);
  const [effort, setEffort] = useState<Effort | "">(effortOf(entry?.rpe) ?? "");
  const [score, setScore] = useState(entry?.score ?? "");
  const [notes, setNotes] = useState(entry?.notes ?? "");

  const shape = sportOf(sport)?.shape;
  const swim = sport === "swim";
  const minutesOk = minutes === null || (minutes >= 1 && minutes <= 600);
  const metresOk = metres === null || (metres >= 1 && metres <= MOST_METRES);
  const ready = shape !== undefined && minutes !== null && minutesOk && (!hasDistance(shape) || metresOk) && (sport !== "other" || name.trim() !== "");
  const number = (v: number) => new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(v);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || busy || !sport || minutes === null) return;
    // An effort logged elsewhere as 6 stays 6 unless another word is picked.
    const rpe = effort === "" ? null : entry?.rpe && effortOf(entry.rpe) === effort ? entry.rpe : EFFORTS[effort];
    onSave({
      id: entry?.id ?? null, day, sport, name, minutes, metres: hasDistance(shape) && metres !== null ? Math.round(metres) : null, rpe,
      score: hasScore(shape) ? score : "", notes, caloriesBurned: entry?.caloriesBurned ?? null,
    });
  };

  return (
    <form
      onSubmit={save} noValidate aria-label={entry ? t("sports.edit") : t("sports.log")}
      className="space-y-3 rounded-xl border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-900"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-sport`} className={labelClass}>{t("sports.sport")}</label>
          <select id={`${id}-sport`} className={inputClass} value={sport} onChange={(e) => setSport(e.target.value as SportKey)}>
            <option value="" disabled>{t("sports.pick")}</option>
            {GROUPS.map((group) => (
              <optgroup key={group} label={t(`sports.groups.${group}`)}>
                {SPORTS.filter((s) => s.shape === group || (group === "time" && s.shape === "any")).map((s) => (
                  <option key={s.key} value={s.key}>{t(`sports.names.${s.key}`)}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        {sport === "other" && (
          <div>
            <label htmlFor={`${id}-name`} className={labelClass}>{t("sports.name")}</label>
            <input id={`${id}-name`} className={inputClass} type="text" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
        )}
        {askDay && (
          <div>
            <label htmlFor={`${id}-day`} className={labelClass}>{t("sports.day")}</label>
            <input id={`${id}-day`} className={inputClass} type="date" max={today} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          </div>
        )}
      </div>
      {shape && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <NumberField whole required label={t("sports.minutes")} value={minutes} onChange={setMinutes} error={minutesOk ? null : t("sports.errors.minutes")} />
            {hasDistance(shape) && (
              <NumberField
                label={t("sports.distance")} unit={swim ? t("sports.m") : t("sports.km")} unitKey={swim ? "m" : "km"} value={metres} onChange={setMetres}
                toShown={(m) => (swim ? m : m / 1000)} fromShown={(v) => (swim ? v : Math.round(v * 1000))}
                error={metresOk ? null : t("sports.errors.distance")}
                hint={minutes !== null && minutesOk && metres !== null && metresOk ? sportPace(sport, minutes * 60, metres, t, number) : undefined}
              />
            )}
            {hasScore(shape) && (
              <div>
                <label htmlFor={`${id}-score`} className={labelClass}>{t("sports.score")}</label>
                <input id={`${id}-score`} className={inputClass} type="text" dir="auto" maxLength={40} value={score} onChange={(e) => setScore(e.target.value)} />
              </div>
            )}
            <div>
              <label htmlFor={`${id}-effort`} className={labelClass}>{t("sports.effort")}</label>
              <select id={`${id}-effort`} className={inputClass} value={effort} onChange={(e) => setEffort(e.target.value as Effort | "")}>
                <option value="">{t("sports.noEffort")}</option>
                {(Object.keys(EFFORTS) as Effort[]).map((e) => <option key={e} value={e}>{t(`sports.efforts.${e}`)}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label htmlFor={`${id}-notes`} className={labelClass}>{t("sports.notes")}</label>
            <textarea id={`${id}-notes`} className={inputClass} rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary} disabled={!ready || busy}>{busy ? t("sports.saving") : t("sports.save")}</button>
        <button type="button" className={secondary} disabled={busy} onClick={onCancel}>{t("common.cancel")}</button>
      </div>
    </form>
  );
}
