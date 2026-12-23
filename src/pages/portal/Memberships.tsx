import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import {
  bookClass, cancelBooking, claimInvite, fetchBusinessGoals, fetchClasses, fetchDay, fetchOverview, joinWaitlist, leaveWaitlist, quotePromo, requestChange,
  requestFreeze, shareLog, unlinkMembership, withdrawRequest, type BusinessGoal, type MembershipRequestKind, type PortalClass, type PortalMembership,
} from "../../api/portal";
import { useRemoteData } from "../../hooks/useRemoteData";
import { addDays } from "../../api/memberLifecycle";
import { bookingRuleLines } from "../../utils/bookingRuleLines";
import { formatMoney } from "../../utils/formatMoney";
import { MEMBER_GOAL_TYPES } from "../../utils/memberGoalTypes";
import Loadable from "../../components/portal/Loadable";
import MessagesCard from "../../components/portal/MessagesCard";
import { Card } from "../../components/portal/cards";
import { useBodyFormat, usePortal, usePortalError } from "../../components/portal/portalContext";
import { inputClass, labelClass, linkButton, mutedClass, noteClass, primaryButton, secondaryButton } from "../../components/portal/styles";

const INVOICE_STATUSES = ["pending", "paid", "overdue", "cancelled", "refunded"];
const REQUEST_STATUSES = ["pending", "approved", "accepted", "declined", "withdrawn"];

/** Gyms and coaches, class bookings, invoices (to read, never to pay here) and requests: /me/memberships. */
export default function Memberships() {
  const { t } = useTranslation();
  const { today, plan } = usePortal();
  const format = useBodyFormat(plan.profile.units);
  const describe = usePortalError();
  const overview = useRemoteData(fetchOverview, []);
  const goals = useRemoteData(fetchBusinessGoals, []);
  // Which memberships see the person's own log comes with a day's log.
  const sharing = useRemoteData(async () => (await fetchDay(today)).sharedMemberIds, [today]);
  const [busy, setBusy] = useState(false);

  const run: Run = async (action, message) => {
    setBusy(true);
    try {
      const answer = await action();
      toast.success(typeof message === "function" ? message(answer) : message);
      overview.refresh();
      sharing.refresh();
      goals.refresh();
      return true;
    } catch (err) {
      toast.error(describe(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold text-gray-900 dark:text-white">{t("portal.nav.memberships")}</h1>
      <Loadable state={overview}>
        {(o) => (
          <>
            {o.memberships.length === 0 && (
              <Card title={t("portal.memberships.noneTitle")}><p className={mutedClass}>{t("portal.memberships.noneBody")}</p></Card>
            )}
            {o.memberships.map((m) => (
              <MembershipCard
                key={m.memberId} membership={m} busy={busy} run={run}
                goal={goals.data?.find((g) => g.memberId === m.memberId) ?? null}
                shared={sharing.data === null ? null : sharing.data.includes(m.memberId)}
              />
            ))}

            {o.memberships.length > 0 && <MessagesCard time={format.time} />}

            {o.memberships.length > 0 && (
              <Card title={t("portal.bookings.title")}>
                {o.cancelled.map((c) => (
                  <p key={c.id} className={`mb-3 ${noteClass}`}>
                    {t("portal.bookings.classCancelled", { name: c.name, business: c.business, time: format.time(c.start) })}
                  </p>
                ))}
                {o.upcoming.length === 0 ? (
                  <p className={mutedClass}>{t("portal.bookings.empty")}</p>
                ) : (
                  <ul className="divide-y divide-gray-200 dark:divide-gray-700">
                    {o.upcoming.map((b) => (
                      <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                        <div className="min-w-0 text-sm">
                          <p className="font-medium text-gray-900 dark:text-white">{b.name}</p>
                          <p className={mutedClass}>{[format.time(b.start), b.room, b.trainerName, b.business].filter(Boolean).join(" · ")}</p>
                          {b.fromWaitlist && <p className="font-medium text-emerald-800 dark:text-emerald-300">{t("portal.waitlist.gotPlace")}</p>}
                          {b.cancelFreeUntil && Date.parse(b.cancelFreeUntil) > Date.now() && (
                            <p className={mutedClass}>{t("portal.bookings.freeUntil", { time: format.time(b.cancelFreeUntil) })}</p>
                          )}
                        </div>
                        {b.status === "booked" && (
                          <CancelBooking bookingId={b.id} name={b.name} freeUntil={b.cancelFreeUntil} className={linkButton} busy={busy} run={run} />
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {o.waitlists.length > 0 && (
                  <>
                    <h3 className="mt-4 text-sm font-semibold text-gray-900 dark:text-white">{t("portal.waitlist.title")}</h3>
                    <p className={mutedClass}>{t("portal.waitlist.hint")}</p>
                    <ul className="divide-y divide-gray-200 dark:divide-gray-700">
                      {o.waitlists.map((w) => (
                        <li key={`${w.memberId}-${w.classId}`} className="flex flex-wrap items-center justify-between gap-3 py-2">
                          <div className="min-w-0 text-sm">
                            <p className="font-medium text-gray-900 dark:text-white">{w.name}</p>
                            <p className={mutedClass}>{[format.time(w.start), w.room, w.business, t("portal.waitlist.place", { place: w.position })].filter(Boolean).join(" · ")}</p>
                          </div>
                          <button
                            type="button" className={linkButton} disabled={busy} aria-label={t("portal.waitlist.leaveNamed", { name: w.name })}
                            onClick={() => void run(() => leaveWaitlist(w.memberId, w.classId), t("toasts.portalWaitlistLeft"))}
                          >
                            {t("portal.waitlist.leave")}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </Card>
            )}

            {o.invoices.length > 0 && (
              <Card title={t("portal.invoices.title")}>
                <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t("portal.invoices.title")}>
                  <table className="w-full min-w-[28rem] text-sm">
                    <thead>
                      <tr className="text-gray-600 dark:text-gray-300">
                        {[t("portal.invoices.number"), t("portal.invoices.issued"), t("portal.invoices.due"), t("portal.invoices.total"), t("portal.invoices.status")].map((h) => (
                          <th key={h} scope="col" className="py-1 pe-3 text-start font-medium">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="text-gray-900 dark:text-white">
                      {o.invoices.map((i) => (
                        <tr key={i.id} className="border-t border-gray-200 dark:border-gray-700">
                          <td className="py-2 pe-3">{i.number ?? i.business}</td>
                          <td className="py-2 pe-3">{format.day(i.issued)}</td>
                          <td className="py-2 pe-3">{format.day(i.dueDate)}</td>
                          <td className="py-2 pe-3">{formatMoney(i.total, i.currency, format.language)}</td>
                          <td className="py-2 pe-3">
                            {INVOICE_STATUSES.includes(i.status) ? t(`portal.invoices.statuses.${i.status}`) : i.status}
                            {i.paid > 0 && (i.status === "pending" || i.status === "overdue") && (
                              <span className={`block ${mutedClass}`}>{t("portal.invoices.partPaid", { amount: formatMoney(i.paid, i.currency, format.language) })}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className={`mt-3 ${mutedClass}`}>{t("portal.invoices.payHint")}</p>
              </Card>
            )}

            {o.requests.length > 0 && (
              <Card title={t("portal.requests.title")}>
                <ul className="divide-y divide-gray-200 dark:divide-gray-700">
                  {o.requests.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                      <div className="min-w-0 text-sm">
                        <p className="font-medium text-gray-900 dark:text-white">
                          {t(`portal.requests.kinds.${r.kind}`)}
                          {r.planName ? ` · ${r.planName}` : ""}
                          {r.freezeFrom && r.freezeUntil ? ` · ${t("portal.requests.dates", { from: format.day(r.freezeFrom), until: format.day(r.freezeUntil) })}` : ""}
                        </p>
                        <p className={mutedClass}>
                          {[r.business, r.createdAt ? format.dayOf(r.createdAt) : null, REQUEST_STATUSES.includes(r.status) ? t(`portal.requests.statuses.${r.status}`) : r.status]
                            .filter(Boolean).join(" · ")}
                        </p>
                        {r.responseNote && <p className="mt-0.5 text-gray-800 dark:text-gray-200">{t("portal.requests.answer", { note: r.responseNote })}</p>}
                      </div>
                      {r.status === "pending" && (
                        <button type="button" className={linkButton} disabled={busy} onClick={() => void run(() => withdrawRequest(r.id), t("toasts.portalRequestWithdrawn"))}>
                          {t("portal.requests.withdraw")}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            )}
          </>
        )}
      </Loadable>
      <ConnectCard busy={busy} run={run} />
    </div>
  );
}

/** Does something, says how it went and refreshes. The message may depend on the answer. */
type Run = <T>(action: () => Promise<T>, message: string | ((answer: T) => string)) => Promise<boolean>;

/** Cancelling late still works, so it is asked about first instead of refused. */
function CancelBooking({ bookingId, name, freeUntil, className, busy, run, onDone }: {
  bookingId: string; name: string; freeUntil: string | null; className: string; busy: boolean; run: Run; onDone?: () => void;
}) {
  const { t } = useTranslation();
  const format = useBodyFormat("metric");
  const [asking, setAsking] = useState(false);
  const cancel = async () => {
    await run(() => cancelBooking(bookingId), (r) => {
      if (r.blockedUntil) return t("toasts.portalCancelledPaused", { date: format.dayOf(r.blockedUntil) });
      if (r.late && r.strikeLimit > 0) return t("toasts.portalCancelledCounted", { strikes: r.strikes, limit: r.strikeLimit });
      return t(r.late ? "toasts.portalCancelledLate" : "toasts.portalBookingCancelled");
    });
    setAsking(false);
    onDone?.();
  };
  if (asking) {
    return (
      <div className="w-full space-y-2 rounded-xl bg-amber-50 p-3 text-start text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-200" role="group" aria-label={t("portal.bookings.cancelNamed", { name })}>
        <p>{t("portal.bookings.lateWarning")}</p>
        <div className="flex flex-wrap gap-3">
          <button type="button" className={secondaryButton} disabled={busy} onClick={() => void cancel()}>{t("portal.bookings.cancelAnyway")}</button>
          <button type="button" className={secondaryButton} disabled={busy} onClick={() => setAsking(false)}>{t("portal.bookings.keep")}</button>
        </div>
      </div>
    );
  }
  return (
    <button
      type="button" className={className} disabled={busy} aria-label={t("portal.bookings.cancelNamed", { name })}
      onClick={() => (freeUntil && Date.parse(freeUntil) <= Date.now() ? setAsking(true) : void cancel())}
    >
      {t("portal.bookings.cancel")}
    </button>
  );
}

const MEMBERSHIP_STATUSES = ["active", "trial", "expired", "suspended", "inactive"];

function MembershipCard({ membership: m, goal, shared, busy, run }: {
  membership: PortalMembership; goal: BusinessGoal | null; shared: boolean | null; busy: boolean; run: Run;
}) {
  const { t } = useTranslation();
  const { plan } = usePortal();
  const format = useBodyFormat(plan.profile.units);
  const [panel, setPanel] = useState<"classes" | "disconnect" | MembershipRequestKind | null>(null);
  const toggle = (next: typeof panel) => setPanel((p) => (p === next ? null : next));
  const due = m.amountDue > 0 ? formatMoney(m.amountDue, m.currency, format.language) : null;
  const facts = [
    // A frozen or cancelled membership says so in its own words below.
    m.freeze?.active || m.cancelAt ? null : MEMBERSHIP_STATUSES.includes(m.membershipStatus) ? t(`portal.memberships.statuses.${m.membershipStatus}`) : null,
    m.planName,
    m.expiryDate ? (m.daysLeft !== null && m.daysLeft < 0 ? t("portal.memberships.ended", { date: format.day(m.expiryDate) }) : t("portal.memberships.until", { date: format.day(m.expiryDate) })) : null,
    m.trainerName ? t("portal.memberships.coach", { name: m.trainerName }) : null,
  ];

  return (
    <Card title={m.business}>
      <div className="space-y-3">
        <p className={mutedClass}>{facts.filter(Boolean).join(" · ")}</p>
        {m.freeze && (
          <p className={noteClass}>
            {t(m.freeze.active ? "portal.memberships.frozen" : "portal.memberships.freezePlanned", { from: format.day(m.freeze.from), until: format.day(m.freeze.until) })}
          </p>
        )}
        {m.cancelAt && <p className={noteClass}>{t("portal.memberships.leaving", { date: format.day(m.cancelAt) })}</p>}
        {m.blockedUntil && <p className={noteClass}>{t("portal.memberships.paused", { date: format.dayOf(m.blockedUntil) })}</p>}
        {due && <p className="text-sm text-gray-900 dark:text-white">{t("portal.memberships.due", { amount: due })}</p>}
        {goal && (
          <p className={mutedClass}>
            {t("portal.memberships.goal", { goal: (MEMBER_GOAL_TYPES as readonly string[]).includes(goal.goalType) ? t(`memberGoals.types.${goal.goalType}`) : goal.goalType })}
            {goal.targetWeightKg !== null && ` · ${t("portal.progress.target")} ${format.weight(goal.targetWeightKg)}`}
            {goal.weeklySessionsTarget !== null && ` · ${t("portal.memberships.sessionsAWeek", { count: goal.weeklySessionsTarget })}`}
            {goal.targetDate && ` · ${t("portal.memberships.until", { date: format.day(goal.targetDate) })}`}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <button type="button" className={m.canBook ? primaryButton : secondaryButton} aria-expanded={panel === "classes"} onClick={() => toggle("classes")}>
            {m.kind === "trainer" ? t("portal.classes.browseSessions") : t("portal.classes.browse")}
          </button>
          {(["renew", "freeze", "cancel"] as const).map((kind) =>
            m.pendingRequests.includes(kind) || (kind === "freeze" && (m.freeze || m.cancelAt)) || (kind === "cancel" && m.cancelAt) ? null : (
              <button key={kind} type="button" className={secondaryButton} aria-expanded={panel === kind} onClick={() => toggle(kind)}>
                {t(`portal.requests.ask.${kind}`)}
              </button>
            ),
          )}
        </div>

        {panel === "classes" && <ClassList membership={m} busy={busy} run={run} />}
        {(panel === "renew" || panel === "freeze" || panel === "cancel") && (
          <RequestForm key={panel} membership={m} kind={panel} busy={busy} run={run} onDone={() => setPanel(null)} />
        )}

        {shared !== null && (
          <label className="flex items-start gap-3 text-start text-sm text-gray-800 dark:text-gray-200">
            <input
              type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 rounded text-blue-600 focus:ring-blue-500" checked={shared} disabled={busy}
              onChange={(e) => void run(() => shareLog(m.memberId, e.target.checked), e.target.checked ? t("toasts.portalShareOn") : t("toasts.portalShareOff"))}
            />
            <span>
              {t("portal.memberships.share", { business: m.business })}
              <span className={`block ${mutedClass}`}>{t("portal.memberships.shareHint")}</span>
            </span>
          </label>
        )}

        <button type="button" className={linkButton} aria-expanded={panel === "disconnect"} onClick={() => toggle("disconnect")}>{t("portal.memberships.disconnect")}</button>
        {panel === "disconnect" && (
          <div className="space-y-3 rounded-xl bg-gray-50 p-3 dark:bg-gray-900">
            <p className="text-sm text-gray-800 dark:text-gray-200">{t("portal.memberships.disconnectBody", { business: m.business })}</p>
            <div className="flex gap-3">
              <button type="button" className={primaryButton} disabled={busy} onClick={() => void run(() => unlinkMembership(m.memberId), t("toasts.portalDisconnected"))}>
                {t("portal.memberships.disconnectConfirm")}
              </button>
              <button type="button" className={linkButton} onClick={() => setPanel(null)}>{t("portal.cancel")}</button>
            </div>
          </div>
        )}
      </div>
    </Card>
  );
}

/** Whether booking has not opened yet, or has closed already. */
const bookingTiming = (c: PortalClass): "early" | "over" | null =>
  c.opensAt && Date.parse(c.opensAt) > Date.now() ? "early" : c.closesAt && Date.parse(c.closesAt) <= Date.now() ? "over" : null;

function ClassList({ membership: m, busy, run }: { membership: PortalMembership; busy: boolean; run: Run }) {
  const { t } = useTranslation();
  const format = useBodyFormat("metric");
  const classes = useRemoteData(() => fetchClasses(m.memberId), [m.memberId]);
  const act: Run = async (action, message) => {
    const worked = await run(action, message);
    classes.refresh(); // after a refusal too: the class may have filled up or gone
    return worked;
  };
  const rules = bookingRuleLines(m.rules, t);
  const stopped = m.freeze?.active ? t("portal.errors.frozen") : m.blockedUntil ? t("portal.errors.bookingPaused") : m.canBook ? null : t("portal.errors.notActive");
  return (
    <div className="rounded-xl bg-gray-50 p-3 dark:bg-gray-900">
      {stopped && <p className={`mb-2 ${noteClass}`}>{stopped}</p>}
      {rules.length > 0 && (
        <details className={`mb-2 ${mutedClass}`}>
          <summary className="cursor-pointer font-medium text-gray-900 dark:text-white">{t("portal.classes.rules")}</summary>
          <ul className="mt-1 list-inside list-disc space-y-1">{rules.map((line) => <li key={line}>{line}</li>)}</ul>
          {m.strikes > 0 && m.rules.strikeLimit > 0 && <p className="mt-1">{t("portal.classes.strikes", { strikes: m.strikes, limit: m.rules.strikeLimit })}</p>}
        </details>
      )}
      <Loadable state={classes}>
        {(list) =>
          list.length === 0 ? (
            <p className={mutedClass}>{m.kind === "trainer" ? t("portal.classes.emptySessions") : t("portal.classes.empty")}</p>
          ) : (
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {list.map((c) => {
                const full = c.spotsLeft !== null && c.spotsLeft <= 0;
                const timing = bookingTiming(c);
                const book = (
                  <button
                    type="button" className={primaryButton} disabled={busy || full || stopped !== null} aria-label={t("portal.classes.bookNamed", { name: c.name })}
                    onClick={() => void act(() => bookClass(m.memberId, c.id), t("toasts.portalBooked", { name: c.name }))}
                  >
                    {t("portal.classes.book")}
                  </button>
                );
                return (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                    <div className="min-w-0 text-sm">
                      <p className="font-medium text-gray-900 dark:text-white">{c.name}</p>
                      <p className={mutedClass}>
                        {[format.time(c.start), c.room, c.trainerName, full ? t("portal.classes.full") : c.spotsLeft === null ? null : t("portal.classes.spots", { count: c.spotsLeft })]
                          .filter(Boolean).join(" · ")}
                      </p>
                      {!c.bookingId && c.waitlistPosition === null && timing && (
                        <p className={mutedClass}>{timing === "early" ? t("portal.classes.opensAt", { time: format.time(c.opensAt as string) }) : t("portal.classes.closed")}</p>
                      )}
                      {c.waitlistPosition !== null && !c.bookingId && <p className="font-medium text-gray-900 dark:text-white">{t("portal.waitlist.place", { place: c.waitlistPosition })}</p>}
                    </div>
                    {c.bookingId ? (
                      <CancelBooking bookingId={c.bookingId} name={c.name} freeUntil={c.cancelFreeUntil} className={secondaryButton} busy={busy} run={act} />
                    ) : c.waitlistPosition !== null ? (
                      <div className="flex flex-wrap gap-3">
                        {/* A place nobody was moved up to (it came free late, or they couldn't take it then) is theirs to book. */}
                        {!full && !timing && book}
                        <button
                          type="button" className={secondaryButton} disabled={busy} aria-label={t("portal.waitlist.leaveNamed", { name: c.name })}
                          onClick={() => void act(() => leaveWaitlist(m.memberId, c.id), t("toasts.portalWaitlistLeft"))}
                        >
                          {t("portal.waitlist.leave")}
                        </button>
                      </div>
                    ) : timing ? null : full && c.waitlistOpen ? (
                      <button
                        type="button" className={secondaryButton} disabled={busy || stopped !== null} aria-label={t("portal.waitlist.joinNamed", { name: c.name })}
                        onClick={() => void act(() => joinWaitlist(m.memberId, c.id), (place) => t("toasts.portalWaitlistJoined", { name: c.name, place }))}
                      >
                        {t("portal.waitlist.join")}
                      </button>
                    ) : book}
                  </li>
                );
              })}
            </ul>
          )
        }
      </Loadable>
    </div>
  );
}

function RequestForm({ membership: m, kind, busy, run, onDone }: {
  membership: PortalMembership; kind: MembershipRequestKind; busy: boolean; run: Run; onDone: () => void;
}) {
  const { t } = useTranslation();
  const { today } = usePortal();
  const { language } = useBodyFormat("metric");
  const [from, setFrom] = useState(today);
  const [until, setUntil] = useState(() => addDays(today, 13));
  const datesWrong = kind === "freeze" && (!from || !until || from < today || until < from);
  const [planId, setPlanId] = useState(m.plans.some((p) => p.id === m.planId) ? (m.planId ?? "") : (m.plans[0]?.id ?? ""));
  const [note, setNote] = useState("");
  const [promo, setPromo] = useState("");
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (datesWrong) return;
    const ask = () => (kind === "freeze" ? requestFreeze(m.memberId, from, until, note) : requestChange(m.memberId, kind, note, planId || null, promo));
    if (await run(ask, t("toasts.portalRequestSent"))) onDone();
  };
  return (
    <form onSubmit={(e) => void send(e)} className="space-y-3 rounded-xl bg-gray-50 p-3 dark:bg-gray-900">
      <p className={mutedClass}>{t(`portal.requests.explain.${kind}`, { business: m.business })}</p>
      {kind === "renew" && m.plans.length > 0 && (
        <label className="block">
          <span className={labelClass}>{t("portal.requests.plan")}</span>
          <select className={inputClass} value={planId} onChange={(e) => setPlanId(e.target.value)}>
            {m.plans.map((p) => <option key={p.id} value={p.id}>{`${p.name} · ${formatMoney(p.price, m.currency, language)}`}</option>)}
          </select>
        </label>
      )}
      {kind === "renew" && planId && (
        <PromoInput tenantId={m.tenantId} planId={planId} money={(n) => formatMoney(n, m.currency, language)} code={promo} onCode={setPromo} />
      )}
      {kind === "freeze" && (
        <div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className={labelClass}>{t("portal.requests.from")}</span>
              <input type="date" className={inputClass} required min={today} max={addDays(today, 365)} value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="block">
              <span className={labelClass}>{t("portal.requests.until")}</span>
              <input type="date" className={inputClass} required min={from || today} value={until} aria-invalid={datesWrong} onChange={(e) => setUntil(e.target.value)} />
            </label>
          </div>
          {datesWrong && <p className="mt-1 text-sm text-red-700 dark:text-red-300" role="alert">{t("portal.errors.freezeDates")}</p>}
        </div>
      )}
      <label className="block">
        <span className={labelClass}>{t("portal.requests.note")}</span>
        <textarea className={inputClass} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="flex gap-3">
        <button type="submit" className={primaryButton} disabled={busy || datesWrong}>{t("portal.requests.send")}</button>
        <button type="button" className={linkButton} onClick={onDone}>{t("portal.cancel")}</button>
      </div>
    </form>
  );
}

/** The business's own promo code, with what it takes off once it is typed. */
function PromoInput({ tenantId, planId, money, code, onCode }: {
  tenantId: string; planId: string; money: (amount: number) => string; code: string; onCode: (code: string) => void;
}) {
  const { t } = useTranslation();
  const [answer, setAnswer] = useState<Awaited<ReturnType<typeof quotePromo>> | null>(null);
  const typed = code.trim();
  useEffect(() => {
    setAnswer(null);
    if (typed.length < 3) return;
    let live = true;
    const timer = setTimeout(() => {
      quotePromo(tenantId, planId, typed).then((a) => { if (live) setAnswer(a); }).catch(() => undefined);
    }, 700);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [tenantId, planId, typed]);
  return (
    <div>
      <label className="block">
        <span className={labelClass}>{t("portal.promo.label")}</span>
        <input className={inputClass} type="text" dir="ltr" autoComplete="off" autoCapitalize="characters" maxLength={40} value={code} onChange={(e) => onCode(e.target.value)} />
      </label>
      {answer && ("problem" in answer ? (
        <p className="mt-1 text-sm text-red-700 dark:text-red-300" role="alert">{t(`portal.promo.problems.${answer.problem}`)}</p>
      ) : (
        <p className="mt-1 text-sm font-medium text-emerald-800 dark:text-emerald-300" role="status">
          {t("portal.promo.quote", { price: money(answer.final), before: money(answer.price) })}
        </p>
      ))}
    </div>
  );
}

function ConnectCard({ busy, run }: { busy: boolean; run: Run }) {
  const { t } = useTranslation();
  const [code, setCode] = useState("");
  const connect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await run(() => claimInvite(code.trim()), t("toasts.portalConnected"))) setCode("");
  };
  return (
    <Card title={t("portal.connect.title")}>
      <p className={`mb-3 ${mutedClass}`}>{t("portal.connect.body")}</p>
      <form onSubmit={(e) => void connect(e)} className="flex flex-wrap items-end gap-3">
        <label className="min-w-[10rem] flex-1">
          <span className={labelClass}>{t("portal.connect.code")}</span>
          <input className={inputClass} type="text" autoComplete="off" autoCapitalize="characters" maxLength={40} dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} />
        </label>
        <button type="submit" className={primaryButton} disabled={busy || code.trim() === ""}>{t("portal.connect.button")}</button>
      </form>
    </Card>
  );
}
