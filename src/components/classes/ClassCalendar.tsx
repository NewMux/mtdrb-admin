import i18n from "../../i18n";
import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import FullCalendar from '@fullcalendar/react';
import timeGridPlugin from '@fullcalendar/timegrid';
import dayGridPlugin from '@fullcalendar/daygrid';
import interactionPlugin from '@fullcalendar/interaction';
import type { 
  EventClickArg, 
  EventDropArg
} from '@fullcalendar/core';
import type { 
  DateClickArg, 
  EventResizeDoneArg
} from '@fullcalendar/interaction';
import { 
  FiCalendar,
  FiChevronLeft,
  FiChevronRight,
} from 'react-icons/fi';
import { toast } from 'react-hot-toast';
import { supabase } from '../../supabaseClient';
import { useAuth } from '../../contexts/AuthContext';
import { fetchAllRows } from '../../utils/fetchAllRows';
import { AddClassModal, EditClassModal, ViewClassDetailsModal } from './modals';
import './FullCalendar.css';
import { useTranslation } from 'react-i18next';

// Type definitions
interface CalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  backgroundColor?: string;
  borderColor?: string;
  trainer: string;
  type: string;
  capacity: number;
  enrolled: number;
  className?: string;
  branch: string;
  room?: string;
  description?: string;
}

interface CalendarFilters {
  classType: string[];
  trainer: string[];
  branch: string[];
  timeOfDay: string[];
  search: string;
}

const emptyClasses: CalendarEvent[] = [];

/** How far back the calendar goes. */
const PAST_DAYS = 60;

const ClassCalendar: React.FC<{ onChanged?: () => void }> = ({ onChanged }) => {
  const { t } = useTranslation();
  const { can, tenantId } = useAuth();
  const canSchedule = can("classes.manage");
  const [events, setEvents] = useState<CalendarEvent[]>(emptyClasses);
  // The gym's own trainers, for the trainer filter (matched on trainer id).
  const [trainerOptions, setTrainerOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  // Clicking a class opens its roster; its Edit button swaps to the form.
  const [openAs, setOpenAs] = useState<'roster' | 'edit'>('roster');
  const [view, setView] = useState<'timeGridWeek' | 'timeGridDay' | 'dayGridMonth'>('timeGridWeek');
  const [filters, setFilters] = useState<CalendarFilters>({
    classType: [],
    trainer: [],
    branch: [],
    timeOfDay: [],
    search: ''
  });
  const [isLoading, setIsLoading] = useState(false);
  const calendarRef = useRef<FullCalendar>(null);

  // Filter events based on current filters
  const filteredEvents = useMemo(() => {
    return events.filter(event => {
      // Search filter
      if (filters.search && !event.title.toLowerCase().includes(filters.search.toLowerCase()) && 
          !event.trainer.toLowerCase().includes(filters.search.toLowerCase())) {
        return false;
      }

      // Class type filter
      if (filters.classType.length > 0 && !filters.classType.includes(event.type.toLowerCase())) {
        return false;
      }

      // Trainer filter - match by lowercase
      if (filters.trainer.length > 0 && !filters.trainer.includes(event.trainer.toLowerCase())) {
        return false;
      }

      // Branch filter
      if (filters.branch.length > 0 && !filters.branch.includes(event.branch)) {
        return false;
      }

      // Time of day filter
      if (filters.timeOfDay.length > 0) {
        const hour = new Date(event.start).getHours();
        const timeOfDay = hour < 12 ? t('classes.morning') : hour < 17 ? t('classes.afternoon') : t('classes.evening');
        if (!filters.timeOfDay.includes(timeOfDay)) {
          return false;
        }
      }

      return true;
    });
  }, [events, filters, t]);

  // Event handlers
  const handleEventClick = useCallback((info: EventClickArg) => {
    const event = events.find(e => e.id === info.event.id);
    if (event) {
      setSelectedEvent(event);
      setOpenAs('roster');
    }
  }, [events]);

  const handleDateClick = useCallback((info: DateClickArg) => {
    void info;
    if (canSchedule) setIsCreateModalOpen(true);
  }, [canSchedule]);

  // Dragging or stretching a class saves its new time; if that fails it goes back.
  const saveTimes = async (
    event: { id: string; start: Date | null; end: Date | null },
    revert: () => void,
    done: string,
  ) => {
    if (!event.start || !event.end) return revert();
    const start = event.start.toISOString();
    const end = event.end.toISOString();
    const { data, error } = await supabase
      .from("classes")
      .update({ start_time: start, end_time: end })
      .eq("id", event.id)
      .select("id");
    if (error || !data?.length) {
      revert();
      toast.error(i18n.t("toasts.classUpdateFailed"));
      return;
    }
    setEvents((current) => current.map((e) => (e.id === event.id ? { ...e, start, end } : e)));
    onChanged?.();
    toast.success(done);
  };
  const handleEventDrop = (info: EventDropArg) => void saveTimes(info.event, info.revert, i18n.t("toasts.classRescheduled"));
  const handleEventResize = (info: EventResizeDoneArg) => void saveTimes(info.event, info.revert, t('classes.classDurationUpdated'));

  // Keyboard navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsCreateModalOpen(false);
        setSelectedEvent(null);
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  // The gym's classes from the last two months on: the front desk ticks people off after a
  // class too. Changes reload quietly, so the calendar stays where it was.
  const loadEvents = useCallback(async () => {
    if (!tenantId) {
      setIsLoading(false);
      return;
    }
    try {
      const since = new Date(Date.now() - PAST_DAYS * 86_400_000).toISOString();
      const [classes, { data: trainerRows }] = await Promise.all([
        fetchAllRows((from, to) =>
          supabase
            .from("classes")
            .select("*")
            .eq("tenant_id", tenantId)
            .gte("start_time", since)
            .order("start_time", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to),
        ),
        supabase.from("trainers").select("id, first_name, last_name, email").eq("tenant_id", tenantId),
      ]);
      setTrainerOptions(
        (trainerRows || []).map((row) => ({
          id: String(row.id),
          name: `${row.first_name || ""} ${row.last_name || ""}`.trim() || String(row.email || ""),
        })),
      );
      setEvents(
        classes.map((cls) => ({
          id: cls.id,
          title: `${cls.name} (${cls.current_bookings || 0}/${cls.capacity})`,
          start: cls.start_time,
          end: cls.end_time,
          trainer: cls.trainer_id || "",
          type: (cls.metadata as { type?: string } | null)?.type || "class",
          capacity: cls.capacity,
          enrolled: cls.current_bookings || 0,
          branch: tenantId,
          room: cls.room ?? undefined,
        })),
      );
    } catch (error) {
      console.error("Error loading events:", error);
      toast.error(i18n.t("toasts.classesFetchFailed"));
    } finally {
      setIsLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    setIsLoading(true);
    void loadEvents();
  }, [loadEvents]);

  const changed = () => {
    void loadEvents();
    onChanged?.();
  };

  return (
    <>
      <div className="h-full bg-white dark:bg-gray-900 flex flex-col">
        {/* Google Calendar Style Header */}
        <div className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 p-4">
          <div className="flex items-center justify-between">
            {/* Left side - Navigation and View Controls */}
            <div className="flex items-center space-x-4">
              <div className="flex items-center space-x-2">
                <button
                  onClick={() => calendarRef.current?.getApi().prev()}
                  className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors"
                >
                  <FiChevronLeft className="w-5 h-5 text-gray-600 dark:text-gray-400" />
                </button>
                <button
                  onClick={() => calendarRef.current?.getApi().today()}
                  className="px-4 py-2 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors font-medium"
                >
                  {t('classes.today')}
                </button>
                <button
                  onClick={() => calendarRef.current?.getApi().next()}
                  className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors"
                >
                  <FiChevronRight className="w-5 h-5 text-gray-600 dark:text-gray-400" />
                </button>
              </div>
              
              <span className="text-xl font-semibold text-gray-900 dark:text-white">
                {new Date().toLocaleDateString(i18n.language, { month: 'long', year: 'numeric' })}
              </span>
            </div>

            {/* Right side - View Toggle and Create Button */}
            <div className="flex items-center space-x-4">
              {/* View Toggle */}
              <div className="flex items-center bg-gray-100 dark:bg-gray-700 rounded-lg p-1">
                <button
                  onClick={() => {
                    setView('timeGridDay');
                    calendarRef.current?.getApi().changeView('timeGridDay');
                  }}
                  className={`px-3 py-1 text-sm font-medium rounded-md transition-colors ${
                    view === 'timeGridDay' 
                      ? 'bg-white dark:bg-gray-600 text-gray-900 dark:text-white shadow-sm' 
                      : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                  }`}
                >
                  {t('classes.day')}
                </button>
                <button
                  onClick={() => {
                    setView('timeGridWeek');
                    calendarRef.current?.getApi().changeView('timeGridWeek');
                  }}
                  className={`px-3 py-1 text-sm font-medium rounded-md transition-colors ${
                    view === 'timeGridWeek' 
                      ? 'bg-white dark:bg-gray-600 text-gray-900 dark:text-white shadow-sm' 
                      : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                  }`}
                >
                  {t('classes.week')}
                </button>
                <button
                  onClick={() => {
                    setView('dayGridMonth');
                    calendarRef.current?.getApi().changeView('dayGridMonth');
                  }}
                  className={`px-3 py-1 text-sm font-medium rounded-md transition-colors ${
                    view === 'dayGridMonth' 
                      ? 'bg-white dark:bg-gray-600 text-gray-900 dark:text-white shadow-sm' 
                      : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                  }`}
                >
                  {t('classes.month')}
                </button>
              </div>
            </div>
          </div>

          {/* Filters Bar */}
          <div className="mt-4 flex items-center space-x-4">
            <div className="flex items-center space-x-2">
              <select
                value={filters.classType.join(',')}
                onChange={(e) => setFilters((prev: CalendarFilters) => ({ 
                  ...prev, 
                  classType: e.target.value ? e.target.value.split(',') : [] 
                }))}
                className="ps-3 pe-9 py-1 text-sm bg-gray-100 dark:bg-gray-700 border-0 rounded text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500"
              >
                <option value="">{t('classes.allTypes')}</option>
                <option value="hiit">{t("classes.form.types.hiit")}</option>
                <option value="yoga">{t("classes.form.types.yoga")}</option>
                <option value="pilates">{t("classes.form.types.pilates")}</option>
                <option value="strength">{t("classes.form.types.strength")}</option>
                <option value="cardio">{t("classes.form.types.cardio")}</option>
                <option value="spinning">{t("classes.form.types.spinning")}</option>
              </select>
              
              <select
                value={filters.trainer.join(',')}
                onChange={(e) => setFilters((prev: CalendarFilters) => ({ 
                  ...prev, 
                  trainer: e.target.value ? e.target.value.split(',') : [] 
                }))}
                className="ps-3 pe-9 py-1 text-sm bg-gray-100 dark:bg-gray-700 border-0 rounded text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500"
              >
                <option value="">{t('classes.allTrainers')}</option>
                {trainerOptions.map((trainer) => (
                  <option key={trainer.id} value={trainer.id.toLowerCase()}>
                    {trainer.name}
                  </option>
                ))}
              </select>
              
              <input
                type="text"
                placeholder={t('classes.searchClasses')}
                value={filters.search}
                onChange={(e) => setFilters((prev: CalendarFilters) => ({ ...prev, search: e.target.value }))}
                className="px-3 py-1 text-sm bg-gray-100 dark:bg-gray-700 border-0 rounded text-gray-900 dark:text-gray-100 placeholder-gray-500 dark:placeholder-gray-400 focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>
        </div>

        {/* Calendar */}
        <div className="flex-1 overflow-hidden bg-white dark:bg-gray-900">
          {isLoading ? (
            <div className="flex items-center justify-center h-full">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
            </div>
          ) : filteredEvents.length === 0 ? (
            <div className="p-12 text-center">
              <FiCalendar className="h-16 w-16 text-gray-500 dark:text-gray-400 mx-auto mb-4" />
              <h3 className="text-base font-semibold text-gray-900 dark:text-white mb-2">
                {t('classes.noClassesScheduled')}
              </h3>
              <p className="text-gray-600 dark:text-gray-400 mb-6">
                {t('classes.clickOnTimeSlot')}
              </p>
              <button
                onClick={() => setIsCreateModalOpen(true)}
                className="px-6 py-3 bg-blue-500 text-white rounded-xl hover:bg-blue-600 transition-all font-medium"
              >
                {t('classes.addYourFirstClass')}
              </button>
            </div>
                    ) : (
            <div className="h-full w-full">
              <div className="h-full">
                <FullCalendar
              ref={calendarRef}
              plugins={[timeGridPlugin, dayGridPlugin, interactionPlugin]}
              initialView={view}
              editable={canSchedule}
              selectable={true}
              events={filteredEvents}
              headerToolbar={false}
              height="100%"
              eventClick={handleEventClick}
              dateClick={handleDateClick}
              eventDrop={handleEventDrop}
              eventResize={handleEventResize}
              slotMinTime="06:00:00"
              slotMaxTime="22:00:00"
              allDaySlot={false}
              dayHeaderFormat={{ weekday: 'short', day: 'numeric' }}
              eventDisplay="block"
              eventTimeFormat={{
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              }}
              eventClassNames="rounded-lg border-0 shadow-sm hover:shadow-md transition-all duration-200 cursor-pointer"
              dayCellClassNames="hover:bg-gray-50 transition-colors"
              nowIndicator={false}
              businessHours={{
                daysOfWeek: [1, 2, 3, 4, 5, 6, 0],
                startTime: '06:00',
                endTime: '22:00',
              }}
              slotLabelFormat={{
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              }}
              slotLabelClassNames="text-gray-600 dark:text-gray-300 font-medium"
              dayHeaderClassNames="text-gray-900 font-semibold"
              titleFormat={{
                month: 'long',
                year: 'numeric',
              }}
              buttonText={{
                today: t('classes.today'),
                week: t('classes.week'),
                day: t('classes.day'),
              }}
                />
              </div>
            </div>
          )}
        </div>
      </div>

      <AddClassModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onSuccess={() => {
          setIsCreateModalOpen(false);
          changed();
        }}
      />

      {selectedEvent && openAs === "roster" && (
        <ViewClassDetailsModal
          isOpen
          onClose={() => setSelectedEvent(null)}
          classId={selectedEvent.id}
          initialTab="members"
          onRosterChanged={changed}
          onEdit={() => setOpenAs("edit")}
        />
      )}
      {selectedEvent && openAs === "edit" && (
        <EditClassModal
          isOpen
          onClose={() => setSelectedEvent(null)}
          classId={selectedEvent.id}
          onSuccess={() => {
            setSelectedEvent(null);
            changed();
          }}
        />
      )}
    </>
  );
};

export default ClassCalendar;
