import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "react-hot-toast";
import {
  addToWaitlist, bookMember, excuseBooking, fetchRoster, promoteFromWaitlist, removeFromWaitlist, RosterError, searchMembers, setBookingStatus,
  type BookingStatus, type ClassRoster, type MemberOption, type RosterBooking, type RosterPerson,
} from "../../api/classRoster";
import { useAuth } from "../../contexts/AuthContext";
import { useGymConfig } from "../../contexts/gym-config-context";
import { bookingRuleLines } from "../../utils/bookingRuleLines";
import { toZonedDateString } from "../../utils/periodBoundaries";

// The front desk's view of one class: who is coming, who is here, who did not turn up and
// who is waiting. Every button calls a class_* function, which answers with the roster as
// it is afterwards, so the counts on screen are the database's.

const STATUS_STYLE: Record<BookingStatus, string> = {
  booked: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-200",
  checked_in: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200",
  completed: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200",
  no_show: "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200",
  cancelled: "bg-gray-200 text-gray-800 dark:bg-gray-700 dark:text-gray-200",
};

const ACTION =
  "min-h-[32px] rounded-lg border border-gray-300 px-3 py-1 text-sm font-medium text-gray-800 hover:bg-gray-100 disabled:opacity-60 dark:border-gray-600 dark:text-gray-100 dark:hover:bg-gray-700";
const PRIMARY =
  "min-h-[32px] rounded-lg bg-emerald-700 px-3 py-1 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-60";

const GROUPS: ReadonlyArray<{ id: string; statuses: readonly BookingStatus[] }> = [
  { id: "booked", statuses: ["booked"] },
  { id: "here", statuses: ["checked_in", "completed"] },
  { id: "noShow", statuses: ["no_show"] },
  { id: "cancelled", statuses: ["cancelled"] },
];

interface ClassRosterPanelProps {
  classId: string;
  /** Called with every roster shown, so counts around the panel are the panel's own. */
  onShown?: (roster: ClassRoster) => void;
  /** Called after every change, so the screen around it can follow. */
  onChanged?: () => void;
}

export default function ClassRosterPanel({ classId, onShown, onChanged }: ClassRosterPanelProps) {
  const { t, i18n } = useTranslation();
  const { can, tenantId } = useAuth();
  const { config } = useGymConfig();
  const allowed = can("classes.manage") || can("members.manage");
  const [roster, setRoster] = useState<ClassRoster | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const shown = useRef(onShown);
  shown.current = onShown;
  const show = useCallback((next: ClassRoster) => {
    setRoster(next);
    setNow(Date.now());
    shown.current?.(next);
  }, []);

  const load = useCallback(() => {
    if (!allowed) return;
    setFailed(false);
    fetchRoster(classId)
      .then(show)
      .catch(() => setFailed(true));
  }, [allowed, classId, show]);
  useEffect(load, [load]);
  // "No-show" opens when the class starts, while the desk has the roster open.
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  /** Runs one change, then shows the roster it answered with. True when it worked. */
  const act = async (key: string, change: () => Promise<ClassRoster>, done: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(key);
    try {
      const next = await change();
      const promoted = next.bookings.find(
        (b) => b.fromWaitlist && b.status === "booked" && roster?.waitlist.some((w) => w.memberId === b.memberId),
      );
      show(next);
      onChanged?.();
      toast.success(done);
      if (promoted && !key.startsWith("promote")) toast.success(t("toasts.rosterPromoted", { name: promoted.name }));
      return true;
    } catch (error) {
      toast.error(t(`toasts.rosterErrors.${error instanceof RosterError ? error.key : "failed"}`));
      // Someone else may have changed it: show what is true now.
      fetchRoster(classId).then(show).catch(() => undefined);
      return false;
    } finally {
      setBusy(null);
    }
  };

  if (!allowed) {
    return <p className="text-sm text-gray-600 dark:text-gray-300">{t("classes.roster.noAccess")}</p>;
  }
  if (failed && !roster) {
    return (
      <div className="space-y-3" role="alert">
        <p className="text-sm text-red-700 dark:text-red-300">{t("classes.roster.loadFailed")}</p>
        <button type="button" className={ACTION} onClick={load}>{t("common.retry")}</button>
      </div>
    );
  }
  if (!roster) return <p className="text-sm text-gray-600 dark:text-gray-300" role="status">{t("common.loading")}</p>;

  const cancelled = roster.status === "cancelled";
  const start = new Date(roster.startTime).getTime();
  const started = start <= now;
  const ended = new Date(roster.endTime).getTime() <= now;
  const checkInOpen = !cancelled && start - now <= 12 * 3_600_000;
  const full = roster.spotsLeft <= 0;
  const time = (iso: string) =>
    new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit", timeZone: config.timezone }).format(new Date(iso));

  const rules = bookingRuleLines(roster.rules, t);
  const strikeLimit = roster.rules.strikeLimit;
  const dayOf = (iso: string) => new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeZone: config.timezone }).format(new Date(iso));

  const setStatus = (b: RosterBooking, status: BookingStatus, done: string) =>
    void act(b.id, () => setBookingStatus(b.id, status), t(done, { name: b.name }));

  return (
    <div className="space-y-6" data-testid="class-roster" aria-busy={busy !== null}>
      <dl className="flex flex-wrap gap-x-8 gap-y-3">
        {[
          { label: t("classes.roster.taken"), value: t("classes.roster.takenOf", { taken: roster.taken, capacity: roster.capacity }) },
          { label: t("classes.roster.here"), value: roster.bookings.filter((b) => b.status === "checked_in" || b.status === "completed").length },
          { label: t("classes.roster.waiting"), value: roster.waitlist.length },
        ].map((s) => (
          <div key={s.label}>
            <dt className="text-xs text-gray-600 dark:text-gray-300">{s.label}</dt>
            <dd className="text-lg font-semibold tabular-nums text-gray-900 dark:text-white">{s.value}</dd>
          </div>
        ))}
      </dl>

      {rules.length > 0 && !cancelled && (
        <details className="text-sm text-gray-700 dark:text-gray-300" data-testid="roster-rules">
          <summary className="cursor-pointer font-medium text-gray-900 dark:text-white">{t("classes.roster.rules")}</summary>
          <ul className="mt-2 list-inside list-disc space-y-1">
            {rules.map((line) => <li key={line}>{line}</li>)}
          </ul>
          <p className="mt-2 text-xs text-gray-600 dark:text-gray-400">{t("classes.roster.rulesDesk")}</p>
        </details>
      )}

      {cancelled ? (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-200">{t("classes.roster.classCancelled")}</p>
      ) : (
        <AddMember
          tenantId={tenantId}
          today={toZonedDateString(new Date(), config.timezone)}
          roster={roster}
          busy={busy !== null}
          full={full}
          started={started}
          ended={ended}
          checkInOpen={checkInOpen}
          onBook={(m, checkIn) =>
            act("add", () => bookMember(classId, m.id, checkIn), t(checkIn ? "toasts.rosterCheckedIn" : "toasts.rosterBooked", { name: m.name }))
          }
          onWait={(m) => act("add", () => addToWaitlist(classId, m.id), t("toasts.rosterWaiting", { name: m.name }))}
        />
      )}

      {GROUPS.map((group) => {
        const rows = roster.bookings.filter((b) => group.statuses.includes(b.status));
        if (rows.length === 0 && group.id !== "booked") return null;
        return (
          <section key={group.id} aria-labelledby={`roster-${group.id}`}>
            <h3 id={`roster-${group.id}`} className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">
              {t(`classes.roster.groups.${group.id}`)} ({rows.length})
            </h3>
            {rows.length === 0 ? (
              <p className="text-sm text-gray-600 dark:text-gray-300">
                {t(roster.taken > 0 ? "classes.roster.nobodyLeft" : "classes.roster.nobodyBooked")}
              </p>
            ) : (
              <ul className="divide-y divide-gray-200 rounded-xl border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
                {rows.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                    <PersonLine person={b}>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[b.status]}`}>
                        {b.checkInTime && (b.status === "checked_in" || b.status === "completed")
                          ? t("classes.roster.checkedInAt", { time: time(b.checkInTime) })
                          : t(`classes.detailsView.statuses.${b.status}`)}
                      </span>
                      {b.fromWaitlist && b.status === "booked" && (
                        <span className="text-xs text-gray-600 dark:text-gray-300">{t("classes.roster.fromWaitlist")}</span>
                      )}
                      {b.lateCancel && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">{t("classes.roster.lateCancel")}</span>
                      )}
                      {b.excused && <span className="text-xs text-gray-600 dark:text-gray-300">{t("classes.roster.excused")}</span>}
                      {strikeLimit > 0 && b.strikes > 0 && (
                        <span className="text-xs text-gray-600 dark:text-gray-300">{t("classes.roster.strikes", { strikes: b.strikes, limit: strikeLimit })}</span>
                      )}
                      {b.blockedUntil && (
                        <span className="text-xs font-medium text-red-700 dark:text-red-300">{t("classes.roster.blockedUntil", { date: dayOf(b.blockedUntil) })}</span>
                      )}
                    </PersonLine>
                    {!cancelled && (
                      <div className="flex flex-wrap gap-2" role="group" aria-label={t("classes.roster.actionsFor", { name: b.name })}>
                        {b.status === "booked" && checkInOpen && (
                          <button type="button" className={PRIMARY} disabled={busy !== null} onClick={() => setStatus(b, "checked_in", "toasts.rosterCheckedIn")}>
                            {t("classes.roster.checkIn")}
                          </button>
                        )}
                        {b.status === "booked" && started && (
                          <button type="button" className={ACTION} disabled={busy !== null} onClick={() => setStatus(b, "no_show", "toasts.rosterNoShow")}>
                            {t("classes.roster.noShow")}
                          </button>
                        )}
                        {b.status === "booked" && (
                          <button type="button" className={ACTION} disabled={busy !== null} onClick={() => setStatus(b, "cancelled", "toasts.rosterCancelled")}>
                            {t("classes.roster.cancelBooking")}
                          </button>
                        )}
                        {b.status === "no_show" && (
                          <button type="button" className={PRIMARY} disabled={busy !== null || full} onClick={() => setStatus(b, "checked_in", "toasts.rosterCheckedIn")}>
                            {t("classes.roster.checkIn")}
                          </button>
                        )}
                        {strikeLimit > 0 && (b.status === "no_show" || b.lateCancel) && (
                          <button
                            type="button"
                            className={ACTION}
                            disabled={busy !== null}
                            onClick={() => void act(b.id, () => excuseBooking(b.id, !b.excused), t(b.excused ? "toasts.rosterCounted" : "toasts.rosterExcused", { name: b.name }))}
                          >
                            {t(b.excused ? "classes.roster.countAgain" : "classes.roster.excuse")}
                          </button>
                        )}
                        {(b.status === "checked_in" || b.status === "no_show" || (b.status === "cancelled" && !ended)) && (
                          <button
                            type="button"
                            className={ACTION}
                            disabled={busy !== null || (full && b.status !== "checked_in")}
                            onClick={() => setStatus(b, "booked", b.status === "cancelled" ? "toasts.rosterBooked" : "toasts.rosterUndone")}
                          >
                            {t(b.status === "cancelled" ? "classes.roster.bookAgain" : "classes.roster.undo")}
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}

      {roster.waitlist.length > 0 && (
        <section aria-labelledby="roster-waitlist">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 id="roster-waitlist" className="text-sm font-semibold text-gray-900 dark:text-white">
              {t("classes.detailsView.waitlist")} ({roster.waitlist.length})
            </h3>
            {!cancelled && !ended && !full && roster.waitlist.some((w) => w.canBook) && (
              <button
                type="button"
                className={PRIMARY}
                disabled={busy !== null}
                onClick={() => {
                  const next = roster.waitlist.find((w) => w.canBook);
                  void act("promote", () => promoteFromWaitlist(classId), t("toasts.rosterPromoted", { name: next?.name ?? "" }));
                }}
              >
                {t("classes.roster.promoteNext")}
              </button>
            )}
          </div>
          {!started && !cancelled && <p className="mb-2 text-xs text-gray-600 dark:text-gray-300">{t("classes.roster.waitlistHint")}</p>}
          <ol className="divide-y divide-gray-200 rounded-xl border border-gray-200 dark:divide-gray-700 dark:border-gray-700">
            {roster.waitlist.map((w, index) => (
              <li key={w.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <PersonLine person={w} place={index + 1} />
                <div className="flex flex-wrap gap-2" role="group" aria-label={t("classes.roster.actionsFor", { name: w.name })}>
                  {!cancelled && !ended && !full && (
                    <button
                      type="button"
                      className={ACTION}
                      disabled={busy !== null}
                      onClick={() => void act(`promote-${w.id}`, () => promoteFromWaitlist(classId, w.id), t("toasts.rosterPromoted", { name: w.name }))}
                    >
                      {t("classes.roster.givePlace")}
                    </button>
                  )}
                  <button
                    type="button"
                    className={ACTION}
                    disabled={busy !== null}
                    onClick={() => void act(w.id, () => removeFromWaitlist(w.id), t("toasts.rosterRemoved", { name: w.name }))}
                  >
                    {t("classes.roster.remove")}
                  </button>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

function PersonLine({ person, place, children }: { person: RosterPerson; place?: number; children?: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="min-w-0">
      <p className="text-sm font-medium text-gray-900 dark:text-white">
        {place !== undefined && <span className="me-2 tabular-nums text-gray-600 dark:text-gray-300">{place}.</span>}
        {person.name || t("classes.detailsView.unknownMember")}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        {children}
        {person.plan && <span className="text-xs text-gray-600 dark:text-gray-300">{person.plan}</span>}
        {!person.canBook && (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-200">
            {t("classes.roster.membershipNotCurrent")}
          </span>
        )}
        {person.phone && <span className="text-xs text-gray-600 dark:text-gray-300" dir="ltr">{person.phone}</span>}
      </div>
    </div>
  );
}

interface AddMemberProps {
  tenantId: string | null | undefined;
  today: string;
  roster: ClassRoster;
  busy: boolean;
  full: boolean;
  started: boolean;
  ended: boolean;
  checkInOpen: boolean;
  onBook: (member: MemberOption, checkIn: boolean) => Promise<boolean>;
  onWait: (member: MemberOption) => Promise<boolean>;
}

/** Find a member by name, email or phone, then book them, check them in or queue them. */
function AddMember({ tenantId, today, roster, busy, full, started, ended, checkInOpen, onBook, onWait }: AddMemberProps) {
  const { t } = useTranslation();
  const id = useId();
  const [term, setTerm] = useState("");
  const [options, setOptions] = useState<MemberOption[] | null>(null);
  const [failed, setFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const typed = term.trim();
    if (!tenantId || typed.length < 2) {
      setOptions(null);
      setFailed(false);
      return;
    }
    let live = true;
    const timer = window.setTimeout(() => {
      searchMembers(tenantId, typed, today)
        .then((found) => {
          if (!live) return;
          setOptions(found);
          setFailed(false);
        })
        .catch(() => live && setFailed(true));
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [term, tenantId, today]);

  const finish = (worked: boolean) => {
    if (!worked) return;
    setTerm("");
    inputRef.current?.focus();
  };

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-gray-900 dark:text-white">{t("classes.roster.addMember")}</label>
      <input
        ref={inputRef}
        id={id}
        type="search"
        autoComplete="off"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
        placeholder={t("classes.roster.searchPlaceholder")}
        className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder-gray-500 focus:ring-2 focus:ring-sky-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white dark:placeholder-gray-300"
      />
      <div aria-live="polite">
        {full && !ended && <p className="mt-1 text-xs text-gray-600 dark:text-gray-300">{t(started ? "classes.roster.fullStarted" : "classes.roster.fullHint")}</p>}
        {failed && <p className="mt-2 text-sm text-red-700 dark:text-red-300">{t("classes.roster.searchFailed")}</p>}
        {!failed && options?.length === 0 && <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">{t("classes.roster.noMatch")}</p>}
      </div>
      {!failed && options && options.length > 0 && (
        <ul className="mt-2 divide-y divide-gray-200 rounded-xl border border-gray-200 dark:divide-gray-700 dark:border-gray-700" data-testid="roster-options">
          {options.map((m) => {
            const booked = roster.bookings.some((b) => b.memberId === m.id && ["booked", "checked_in", "completed"].includes(b.status));
            const waiting = roster.waitlist.some((w) => w.memberId === m.id);
            return (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-900 dark:text-white">{m.name}</p>
                  <p className="flex flex-wrap gap-x-3 text-xs text-gray-600 dark:text-gray-300">
                    {m.plan && <span>{m.plan}</span>}
                    {m.phone && <span dir="ltr">{m.phone}</span>}
                    {m.warning && (
                      <span className="font-medium text-amber-800 dark:text-amber-300">{t(`classes.roster.warnings.${m.warning}`)}</span>
                    )}
                  </p>
                </div>
                {booked || waiting ? (
                  <span className="text-xs text-gray-600 dark:text-gray-300">{t(booked ? "classes.roster.alreadyIn" : "classes.roster.alreadyWaiting")}</span>
                ) : full ? (
                  !started && (
                    <button type="button" className={ACTION} disabled={busy} aria-label={t("classes.roster.addToWaitlistName", { name: m.name })} onClick={() => void onWait(m).then(finish)}>
                      {t("classes.roster.addToWaitlist")}
                    </button>
                  )
                ) : (
                  <div className="flex gap-2">
                    {!ended && (
                      <button type="button" className={ACTION} disabled={busy} aria-label={t("classes.roster.bookName", { name: m.name })} onClick={() => void onBook(m, false).then(finish)}>
                        {t("classes.roster.book")}
                      </button>
                    )}
                    {checkInOpen && (
                      <button type="button" className={PRIMARY} disabled={busy} aria-label={t("classes.roster.checkInName", { name: m.name })} onClick={() => void onBook(m, true).then(finish)}>
                        {t("classes.roster.checkIn")}
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
