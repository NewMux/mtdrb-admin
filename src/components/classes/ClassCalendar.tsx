import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EventDropArg, EventInput } from "@fullcalendar/core";
import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin, { type EventResizeDoneArg } from "@fullcalendar/interaction";
import FullCalendar from "@fullcalendar/react";
import timeGridPlugin from "@fullcalendar/timegrid";
import { formatInTimeZone, zonedTimeToUtc } from "date-fns-tz";
import { toast } from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { FiChevronLeft, FiChevronRight } from "react-icons/fi";
import { useAuth } from "../../contexts/AuthContext";
import { useGymConfig } from "../../contexts/gym-config-context";
import { useRTL } from "../../hooks/useRTL";
import { supabase } from "../../supabaseClient";
import { CLASS_TYPES } from "../../utils/classNotes";
import { fetchAllRows } from "../../utils/fetchAllRows";
import { dayBoundary } from "../../utils/periodBoundaries";
import { SegmentedControl } from "../ui/SegmentedControl";
import { ClassFormModal, ViewClassDetailsModal } from "./modals";
import "./FullCalendar.css";

interface CalendarClass {
  id: string;
  name: string;
  start_time: string;
  end_time: string;
  status: string | null;
  capacity: number;
  current_bookings: number | null;
  trainer_id: string | null;
  metadata: Record<string, unknown> | null;
}
type View = "timeGridDay" | "timeGridWeek" | "dayGridMonth";

/** How far back the calendar goes. */
const PAST_DAYS = 60;
const FIELD = "rounded-lg border-0 bg-gray-100 py-1.5 text-sm text-gray-900 focus:ring-2 focus:ring-blue-500 dark:bg-gray-700 dark:text-gray-100";

/**
 * The timetable, on the business's own clock whatever the computer's: the calendar is given
 * each time as it reads there, labelled UTC, so it never converts it, and a class that is
 * dragged is turned back into the moment it stands for.
 */
export default function ClassCalendar({ onChanged }: { onChanged?: () => void }) {
  const { t, i18n } = useTranslation();
  const { isRTL } = useRTL();
  const { can, tenantId } = useAuth();
  const { timezone } = useGymConfig().config;
  const canSchedule = can("classes.manage");
  const calendar = useRef<FullCalendar>(null);
  const [classes, setClasses] = useState<CalendarClass[] | null>(null);
  const [trainers, setTrainers] = useState<Array<{ id: string; name: string }>>([]);
  const [view, setView] = useState<View>(() => (window.matchMedia("(max-width: 640px)").matches ? "timeGridDay" : "timeGridWeek"));
  const [title, setTitle] = useState("");
  const [filters, setFilters] = useState({ type: "", trainer: "", search: "" });
  // A class opens on its roster; the Edit button there swaps to the form.
  const [open, setOpen] = useState<{ id: string; as: "roster" | "edit" } | null>(null);
  const [adding, setAdding] = useState<{ date: string; start: string } | null>(null);

  const wall = useCallback((instant: string | Date) => formatInTimeZone(instant, timezone, "yyyy-MM-dd'T'HH:mm:ss'Z'"), [timezone]);
  const instantOf = (shown: Date) => zonedTimeToUtc(shown.toISOString().slice(0, 19), timezone).toISOString();

  // Changes reload quietly, so the calendar stays where it was.
  const load = useCallback(async () => {
    if (!tenantId) return;
    try {
      const since = dayBoundary(new Date(), PAST_DAYS, timezone).startISO;
      const [rows, staff] = await Promise.all([
        fetchAllRows<CalendarClass>((from, to) =>
          supabase
            .from("classes")
            .select("id, name, start_time, end_time, status, capacity, current_bookings, trainer_id, metadata")
            .eq("tenant_id", tenantId)
            .gte("start_time", since)
            .order("start_time", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        ),
        supabase.from("trainers").select("id, first_name, last_name, email").eq("tenant_id", tenantId).order("first_name"),
      ]);
      setClasses(rows);
      setTrainers((staff.data ?? []).map((row) => ({ id: row.id, name: `${row.first_name ?? ""} ${row.last_name ?? ""}`.trim() || row.email })));
    } catch (error) {
      console.error("Error loading events:", error);
      toast.error(t("toasts.classesFetchFailed"));
      setClasses((current) => current ?? []);
    }
  }, [tenantId, timezone, t]);
  useEffect(() => void load(), [load]);

  const changed = () => {
    void load();
    onChanged?.();
  };

  const shown = useMemo(() => {
    const words = filters.search.trim().toLowerCase();
    return (classes ?? []).filter(
      (c) =>
        (!words || c.name.toLowerCase().includes(words)) &&
        (!filters.type || c.metadata?.type === filters.type) &&
        (!filters.trainer || c.trainer_id === filters.trainer),
    );
  }, [classes, filters]);

  const events: EventInput[] = shown.map((c) => {
    const off = c.status === "cancelled";
    return {
      id: c.id,
      title: off ? `${c.name} (${t("classes.form.statuses.cancelled")})` : `${c.name} (${c.current_bookings ?? 0}/${c.capacity})`,
      start: wall(c.start_time),
      end: wall(c.end_time),
      editable: canSchedule && !off,
      classNames: off ? ["class-cancelled"] : [],
    };
  });
  // The day as this business keeps it: 06:00 to 22:00, or as early and as late as its classes go.
  const starts = events.map((e) => Number(String(e.start).slice(11, 13)));
  const ends = events.map((e) => (String(e.end).slice(0, 10) > String(e.start).slice(0, 10) ? 24 : Math.ceil(Number(String(e.end).slice(11, 13)) + Number(String(e.end).slice(14, 16)) / 60)));
  const hour = (h: number) => `${String(h).padStart(2, "0")}:00:00`;

  // Dragging or stretching a class saves its new time; if that fails it goes back.
  const saveTimes = async (event: EventDropArg["event"], revert: () => void, done: string) => {
    if (!event.start || !event.end) return revert();
    const { error } = await supabase.from("classes").update({ start_time: instantOf(event.start), end_time: instantOf(event.end) }).eq("id", event.id).select("id").single();
    if (error) {
      revert();
      toast.error(t("toasts.classUpdateFailed"));
      return;
    }
    toast.success(done);
    changed();
  };

  const move = (to: "prev" | "today" | "next") => calendar.current?.getApi()[to]();
  const arrow = "rounded-lg p-2 text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-700";
  const [Back, Forward] = isRTL ? [FiChevronRight, FiChevronLeft] : [FiChevronLeft, FiChevronRight];

  return (
    <div className="flex h-full flex-col bg-white dark:bg-gray-900">
      <div className="space-y-4 border-b border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => move("prev")} aria-label={t("classes.previous")} className={arrow}>
              <Back className="h-5 w-5" aria-hidden="true" />
            </button>
            <button type="button" onClick={() => move("today")} className="rounded-lg bg-gray-100 px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600">
              {t("classes.today")}
            </button>
            <button type="button" onClick={() => move("next")} aria-label={t("classes.next")} className={arrow}>
              <Forward className="h-5 w-5" aria-hidden="true" />
            </button>
            <h2 className="ms-2 text-lg font-semibold text-gray-900 dark:text-white" aria-live="polite">
              {title}
            </h2>
          </div>
          <SegmentedControl<View>
            label={t("classes.calendar")}
            segments={[
              { id: "timeGridDay", label: t("classes.day") },
              { id: "timeGridWeek", label: t("classes.week") },
              { id: "dayGridMonth", label: t("classes.month") },
            ]}
            value={view}
            onChange={(next) => {
              setView(next);
              calendar.current?.getApi().changeView(next);
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label={t("classes.form.type")} value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })} className={`${FIELD} pe-9 ps-3`}>
            <option value="">{t("classes.allTypes")}</option>
            {CLASS_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`classes.form.types.${type}`)}
              </option>
            ))}
          </select>
          <select aria-label={t("classes.form.trainer")} value={filters.trainer} onChange={(e) => setFilters({ ...filters, trainer: e.target.value })} className={`${FIELD} pe-9 ps-3`}>
            <option value="">{t("classes.allTrainers")}</option>
            {trainers.map((trainer) => (
              <option key={trainer.id} value={trainer.id}>
                {trainer.name}
              </option>
            ))}
          </select>
          <input
            type="search"
            aria-label={t("classes.searchClasses")}
            placeholder={t("classes.searchClasses")}
            value={filters.search}
            onChange={(e) => setFilters({ ...filters, search: e.target.value })}
            className={`${FIELD} px-3 placeholder-gray-600 dark:placeholder-gray-300`}
          />
          {canSchedule && <p className="text-sm text-gray-600 dark:text-gray-400">{t("classes.clickOnTimeSlot")}</p>}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-x-auto">
        {!classes ? (
          <p role="status" className="py-16 text-center text-sm text-gray-600 dark:text-gray-300">
            {t("classes.loadingCalendar")}
          </p>
        ) : (
          <div className="h-full min-w-[640px]">
            <FullCalendar
              ref={calendar}
              plugins={[timeGridPlugin, dayGridPlugin, interactionPlugin]}
              initialView={view}
              timeZone="UTC"
              now={() => wall(new Date())}
              locale={i18n.language}
              direction={isRTL ? "rtl" : "ltr"}
              headerToolbar={false}
              height="100%"
              allDaySlot={false}
              nowIndicator
              events={events}
              eventDisplay="block"
              displayEventEnd={false}
              dayMaxEvents={3}
              moreLinkText={(count) => t("classes.moreClasses", { count })}
              slotMinTime={hour(Math.min(6, ...starts))}
              slotMaxTime={hour(Math.max(22, ...ends))}
              scrollTime={hour(6)}
              dayHeaderFormat={view === "dayGridMonth" ? { weekday: "short" } : { weekday: "short", day: "numeric" }}
              eventTimeFormat={{ hour: "2-digit", minute: "2-digit", hour12: false }}
              slotLabelFormat={{ hour: "2-digit", minute: "2-digit", hour12: false }}
              titleFormat={{ month: "long", year: "numeric" }}
              datesSet={(dates) => setTitle(dates.view.title)}
              eventClick={(info) => setOpen({ id: info.event.id, as: "roster" })}
              dateClick={(info) => canSchedule && setAdding({ date: info.dateStr.slice(0, 10), start: info.allDay ? "" : info.dateStr.slice(11, 16) })}
              eventDrop={(info: EventDropArg) => void saveTimes(info.event, info.revert, t("toasts.classRescheduled"))}
              eventResize={(info: EventResizeDoneArg) => void saveTimes(info.event, info.revert, t("classes.classDurationUpdated"))}
            />
          </div>
        )}
      </div>

      {adding && <ClassFormModal isOpen mode="add" at={adding} onClose={() => setAdding(null)} onSuccess={changed} />}
      {open?.as === "roster" && (
        <ViewClassDetailsModal
          isOpen
          onClose={() => setOpen(null)}
          classId={open.id}
          initialTab="members"
          onRosterChanged={changed}
          onEdit={() => setOpen({ ...open, as: "edit" })}
        />
      )}
      {open?.as === "edit" && <ClassFormModal isOpen mode="edit" classId={open.id} onClose={() => setOpen(null)} onSuccess={changed} />}
    </div>
  );
}
