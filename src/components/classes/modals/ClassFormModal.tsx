import React, { useEffect, useMemo, useState } from "react";
import { FiAlertTriangle } from "react-icons/fi";
import { useTranslation } from "react-i18next";
import { AppleInput, AppleSelect, AppleTextarea } from "../../AppleStyleModal";
import { SmartButton } from "../../ui/DesignSystem";
import { UnifiedModal } from "../../ui/UnifiedModal";
import { useGymConfig } from "../../../contexts/gym-config-context";
import { useBusinessKind } from "../../../hooks/useBusinessKind";
import { useSmartClassModal, type ClassConflict } from "../../../hooks/useSmartClassModal";
import { RECURRENCES, seriesDays, sessionTimes, WEEKDAYS, weekdayOf, type Recurrence, type Weekday } from "../../../utils/classSeries";
import { getCurrencyDecimals } from "../../../utils/invoiceMath";
import { toZonedDateString } from "../../../utils/periodBoundaries";
import { CLASS_TYPES } from "../../../utils/classNotes";
import { dayToDate } from "../../members/goalFormat";

interface ClassFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  /** The class to change ("edit"), or to copy into a new series ("series"). */
  classId?: string;
  mode: "add" | "edit" | "series";
  /** Where on the calendar a new class was started: its day, and its time ("HH:mm") if one was picked. */
  at?: { date: string; start: string };
}

// The week as the pickers show it, Monday first.
const PICKER_DAYS: Weekday[] = [...WEEKDAYS.slice(1), WEEKDAYS[0]];
const PREVIEW_ROWS = 10;

const EMPTY = {
  name: "", description: "", type: "", trainer_id: "", room: "", capacity: "20", price: "",
  date: "", start: "", end: "",
  recurrence: "none" as Recurrence | "none", until: "", weekdays: [] as Weekday[], max: "",
};
type Form = typeof EMPTY;
const hourLater = (time: string) => (time && time < "23:00" ? `${String(Number(time.slice(0, 2)) + 1).padStart(2, "0")}${time.slice(2)}` : "");

/**
 * One form for a class: a new one (that may repeat), a change to one, or a series made
 * from one. Times are the gym's own, whatever the time zone of the computer.
 */
const ClassFormModal: React.FC<ClassFormModalProps> = ({ isOpen, onClose, onSuccess, classId, mode, at }) => {
  const { t, i18n } = useTranslation();
  const { config } = useGymConfig();
  const { isTrainer } = useBusinessKind();
  const timezone = config.timezone;
  const { classData, trainers, rooms, loading, createRoom, findConflicts, saveClasses } = useSmartClassModal({ classId });
  // Making a series creates new classes: the class it starts from is only read.
  const { saveClasses: createClasses, loading: creating } = useSmartClassModal({});

  const [form, setForm] = useState<Form>({ ...EMPTY, ...(isTrainer ? { type: "personal-training", capacity: "1" } : {}), recurrence: mode === "series" ? "weekly" : "none", ...(at ? { ...at, end: hourLater(at.start) } : {}) });
  const [conflicts, setConflicts] = useState<ClassConflict[]>([]);
  const [newRoom, setNewRoom] = useState<{ name: string; capacity: string } | null>(null);
  const [addingRoom, setAddingRoom] = useState(false);
  const set = (change: Partial<Form>) => setForm((prev) => ({ ...prev, ...change }));

  useEffect(() => {
    if (!classData) return;
    set({
      name: classData.name,
      description: classData.description ?? "",
      type: classData.type,
      trainer_id: classData.trainer_id ?? "",
      room: classData.room_id ?? "",
      capacity: String(classData.capacity),
      price: classData.price != null ? String(classData.price) : "",
      start: classData.start_time,
      end: classData.end_time,
      ...(mode === "edit" ? { date: classData.date } : { weekdays: [weekdayOf(classData.date)] }),
    });
  }, [classData, mode]);

  // A personal trainer's own business has one coach: them. Fill it in, as MTDRB Go does.
  useEffect(() => {
    if (isTrainer && trainers.length === 1) setForm((prev) => (prev.trainer_id ? prev : { ...prev, trainer_id: trainers[0].id }));
  }, [isTrainer, trainers]);

  const repeats = form.recurrence !== "none";
  const picksDays = form.recurrence === "weekly" || form.recurrence === "biweekly";
  const timesInOrder = !form.start || !form.end || form.start < form.end;

  const days = useMemo(() => {
    if (!form.date) return [];
    if (form.recurrence === "none") return [form.date];
    return seriesDays({ start: form.date, until: form.until, recurrence: form.recurrence, weekdays: form.weekdays, max: Number(form.max) || 0 });
  }, [form.date, form.recurrence, form.until, form.weekdays, form.max]);
  const sessions = useMemo(
    () => (form.start && form.end && form.start < form.end ? days.map((day) => sessionTimes(day, form.start, form.end, timezone)) : []),
    [days, form.start, form.end, timezone],
  );

  useEffect(() => {
    let current = true;
    void findConflicts(form.trainer_id, sessions).then((found) => current && setConflicts(found));
    return () => {
      current = false;
    };
  }, [form.trainer_id, sessions, findConflicts]);

  const capacity = Number(form.capacity);
  const price = form.price.trim() === "" ? null : Number(form.price);
  const priceValid = price === null || (Number.isFinite(price) && price >= 0);
  const valid = Boolean(
    form.name.trim().length > 1 && (form.type || mode === "edit") && form.trainer_id && sessions.length > 0 && Number.isInteger(capacity) && capacity > 0 && priceValid,
  );
  const busy = loading || creating;

  const save = async () => {
    if (!valid || busy) return;
    const details = { name: form.name, description: form.description, type: form.type, trainer_id: form.trainer_id, room: form.room, capacity, price };
    const saved = await (mode === "edit" ? saveClasses : createClasses)(details, sessions, form.recurrence);
    if (!saved) return;
    onSuccess?.();
    onClose();
  };

  const addRoom = async () => {
    if (!newRoom?.name.trim()) return;
    setAddingRoom(true);
    const room = await createRoom(newRoom.name.trim(), Number(newRoom.capacity) || 0);
    setAddingRoom(false);
    if (!room) return;
    set({ room: room.name });
    setNewRoom(null);
  };

  const pickRoom = (name: string) => {
    const room = rooms.find((r) => r.name === name);
    // A new class starts with the room's size; one being edited keeps its own.
    set({ room: name, ...(mode !== "edit" && room?.capacity ? { capacity: String(room.capacity) } : {}) });
  };

  const dayName = new Intl.DateTimeFormat(i18n.language, { weekday: "long", day: "numeric", month: "short" });
  const clock = new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit", timeZone: timezone });
  const when = new Intl.DateTimeFormat(i18n.language, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: timezone });
  const today = toZonedDateString(new Date(), timezone);
  const step = 1 / 10 ** getCurrencyDecimals(config.currency);
  const heading = "text-base font-semibold text-gray-900 dark:text-white";
  const smallInput = "rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100";

  const titles = {
    add: { title: t("classes.addNewClass"), subtitle: t("classes.createNewClassWithSmartScheduling"), save: repeats ? t("classes.form.schedule.create") : t("classes.createClass") },
    edit: { title: t("classes.editClass"), subtitle: classData?.name ?? t("classes.loadingClassData"), save: t("classes.updateClass") },
    series: { title: t("classes.form.schedule.title"), subtitle: t("classes.form.schedule.subtitle"), save: t("classes.form.schedule.create") },
  }[mode];

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={onClose}
      title={titles.title}
      subtitle={titles.subtitle}
      maxWidth="4xl"
      slideFrom="right"
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-3">
          <SmartButton variant="secondary" onClick={onClose} disabled={busy}>{t("common.cancel")}</SmartButton>
          <SmartButton variant="primary" onClick={() => void save()} loading={busy} disabled={!valid || busy}>{titles.save}</SmartButton>
        </div>
      }
    >
      {classId && !classData ? (
        <div className="flex justify-center py-12" role="status" aria-label={t("classes.loadingClassData")}>
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-blue-600" />
        </div>
      ) : (
        <form
          className="space-y-8 text-start"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {mode === "edit" && Boolean(classData?.metadata?.series_id) && (
            <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200">
              {t("classes.form.partOfSeries")}
            </p>
          )}

          <section className="space-y-4">
            <h3 className={heading}>{t("classes.form.info")}</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <AppleInput label={t("classes.form.name")} value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder={t("classes.form.namePlaceholder")} required />
              <AppleSelect label={t("classes.form.type")} value={form.type} onChange={(e) => set({ type: e.target.value })} required={mode !== "edit"}>
                <option value="">{t("classes.form.selectType")}</option>
                {/* A type set in the class's settings, where it is typed in, is kept. */}
                {form.type && !CLASS_TYPES.includes(form.type) && <option value={form.type}>{form.type}</option>}
                {CLASS_TYPES.map((type) => <option key={type} value={type}>{t(`classes.form.types.${type}`)}</option>)}
              </AppleSelect>
            </div>
            <AppleTextarea label={t("classes.form.description")} value={form.description} onChange={(e) => set({ description: e.target.value })} placeholder={t("classes.form.descriptionPlaceholder")} rows={3} />
          </section>

          <section className="space-y-4">
            <h3 className={heading}>{t("classes.trainerLocation")}</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <AppleSelect label={t("classes.form.trainer")} value={form.trainer_id} onChange={(e) => set({ trainer_id: e.target.value })} required>
                <option value="">{t("classes.form.selectTrainer")}</option>
                {form.trainer_id && !trainers.some((p) => p.id === form.trainer_id) && <option value={form.trainer_id}>{classData?.trainer_name || t("classes.form.trainer")}</option>}
                {trainers.map((trainer) => <option key={trainer.id} value={trainer.id}>{trainer.name}</option>)}
              </AppleSelect>
              <div>
                <AppleSelect label={t("classes.form.room")} value={form.room} onChange={(e) => pickRoom(e.target.value)}>
                  <option value="">{t("classes.form.selectRoom")}</option>
                  {form.room && !rooms.some((r) => r.name === form.room) && <option value={form.room}>{form.room}</option>}
                  {rooms.map((room) => <option key={room.id} value={room.name}>{t("classes.form.roomCapacity", { name: room.name, capacity: room.capacity })}</option>)}
                </AppleSelect>
                {newRoom ? (
                  <div className="mt-2 flex items-center gap-2">
                    <input type="text" aria-label={t("classes.roomName")} placeholder={t("classes.roomName")} value={newRoom.name} onChange={(e) => setNewRoom({ ...newRoom, name: e.target.value })} className={`${smallInput} min-w-0 flex-1`} />
                    <input type="number" min={0} aria-label={t("classes.form.maxCapacity")} value={newRoom.capacity} onChange={(e) => setNewRoom({ ...newRoom, capacity: e.target.value })} className={`${smallInput} w-20`} />
                    <SmartButton variant="secondary" size="sm" type="button" onClick={() => void addRoom()} loading={addingRoom} disabled={addingRoom || !newRoom.name.trim()}>{t("common.add")}</SmartButton>
                  </div>
                ) : (
                  <button type="button" onClick={() => setNewRoom({ name: "", capacity: "10" })} className="mt-1 min-h-[24px] text-xs font-medium text-blue-700 hover:text-blue-800 dark:text-blue-400">
                    + {t("classes.addNewRoom")}
                  </button>
                )}
              </div>
              <AppleInput label={t("classes.form.maxCapacity")} type="number" min={1} step={1} value={form.capacity} onChange={(e) => set({ capacity: e.target.value })} required />
              <AppleInput label={t("classes.settingsForm.price", { currency: config.currency })} type="number" min={0} step={step} value={form.price} onChange={(e) => set({ price: e.target.value })} placeholder={t("classes.settingsForm.pricePlaceholder")} />
            </div>
          </section>

          <section className="space-y-4">
            <h3 className={heading}>{t("classes.form.timeDate")}</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <AppleInput
                label={repeats ? t("classes.form.schedule.startDate") : t("classes.form.date")}
                type="date" value={form.date} min={mode === "edit" ? undefined : today} required
                onChange={(e) => set({ date: e.target.value, ...(e.target.value && form.weekdays.length === 0 ? { weekdays: [weekdayOf(e.target.value)] } : {}) })}
              />
              <AppleInput label={t("classes.form.startTime")} type="time" value={form.start} onChange={(e) => set({ start: e.target.value })} required />
              <AppleInput label={t("classes.form.endTime")} type="time" value={form.end} onChange={(e) => set({ end: e.target.value })} error={timesInOrder ? undefined : t("classes.form.endAfterStart")} required />
            </div>
            {mode !== "edit" && (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <AppleSelect label={t("classes.form.schedule.recurrenceType")} value={form.recurrence} onChange={(e) => set({ recurrence: e.target.value as Form["recurrence"] })}>
                  {mode === "add" && <option value="none">{t("classes.form.recurrence.none")}</option>}
                  {RECURRENCES.map((r) => <option key={r} value={r}>{t(`classes.form.recurrence.${r}`)}</option>)}
                </AppleSelect>
                {repeats && (
                  <>
                    <AppleInput label={t("classes.form.schedule.endDate")} type="date" value={form.until} min={form.date || today} onChange={(e) => set({ until: e.target.value })} required />
                    <AppleInput label={t("classes.form.schedule.maxOccurrences")} type="number" min={1} step={1} value={form.max} onChange={(e) => set({ max: e.target.value })} placeholder={t("classes.form.schedule.noMaximum")} />
                  </>
                )}
              </div>
            )}
            {mode !== "edit" && picksDays && (
              <div role="group" aria-label={t("classes.form.schedule.days")}>
                <p className="mb-2 text-sm text-gray-700 dark:text-gray-300">{t("classes.form.schedule.days")}</p>
                <div className="flex flex-wrap gap-2">
                  {PICKER_DAYS.map((day) => {
                    const on = form.weekdays.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        aria-pressed={on}
                        onClick={() => set({ weekdays: on ? form.weekdays.filter((d) => d !== day) : [...form.weekdays, day] })}
                        className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors ${
                          on
                            ? "border-blue-600 bg-blue-600 text-white"
                            : "border-gray-300 bg-white text-gray-700 hover:border-blue-400 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300"
                        }`}
                      >
                        {t(`classes.form.days.${day}`)}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {repeats && days.length > 0 && (
            <section aria-live="polite">
              <h3 className={heading}>{t("classes.form.schedule.preview")}</h3>
              <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">{t("classes.form.schedule.previewSubtitle", { count: days.length })}</p>
              <ul className="space-y-2">
                {days.slice(0, PREVIEW_ROWS).map((day, i) => (
                  <li key={day} className="flex justify-between rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-900 dark:bg-gray-800 dark:text-white">
                    <span>{dayName.format(dayToDate(day))}</span>
                    {sessions[i] && <span className="tabular-nums text-gray-600 dark:text-gray-400">{clock.format(new Date(sessions[i].start_time))}</span>}
                  </li>
                ))}
              </ul>
              {days.length > PREVIEW_ROWS && (
                <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">{t("classes.form.schedule.more", { count: days.length - PREVIEW_ROWS })}</p>
              )}
            </section>
          )}

          {conflicts.length > 0 && (
            <div role="status" className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
              <FiAlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-medium">{t("classes.form.conflictTitle")}</p>
                <p className="mt-1">{t("classes.form.conflictBody")}</p>
                <ul className="mt-2 list-inside list-disc text-xs">
                  {conflicts.slice(0, 3).map((c) => <li key={c.id}>{c.name}, {when.format(new Date(c.start_time))}</li>)}
                </ul>
              </div>
            </div>
          )}
        </form>
      )}
    </UnifiedModal>
  );
};

export default ClassFormModal;
