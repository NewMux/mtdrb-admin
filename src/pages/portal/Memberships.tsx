import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import {
  bookClass, cancelBooking, claimInvite, fetchBusinessGoals, fetchClasses, fetchDay, fetchOverview, requestChange, shareLog, unlinkMembership,
  withdrawRequest, type BusinessGoal, type MembershipRequestKind, type PortalMembership,
} from "../../api/portal";
import { useRemoteData } from "../../hooks/useRemoteData";
import { formatMoney } from "../../utils/formatMoney";
import { MEMBER_GOAL_TYPES } from "../../utils/memberGoalTypes";
import Loadable from "../../components/portal/Loadable";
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

  const run = async (action: () => Promise<unknown>, message: string) => {
    setBusy(true);
    try {
      await action();
      toast.success(message);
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

            {o.memberships.length > 0 && (
              <Card title={t("portal.bookings.title")}>
                {o.upcoming.length === 0 ? (
                  <p className={mutedClass}>{t("portal.bookings.empty")}</p>
                ) : (
                  <ul className="divide-y divide-gray-200 dark:divide-gray-700">
                    {o.upcoming.map((b) => (
                      <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                        <div className="min-w-0 text-sm">
                          <p className="font-medium text-gray-900 dark:text-white">{b.name}</p>
                          <p className={mutedClass}>{[format.time(b.start), b.room, b.trainerName, b.business].filter(Boolean).join(" · ")}</p>
                        </div>
                        {b.status === "booked" && (
                          <button
                            type="button" className={linkButton} disabled={busy} aria-label={t("portal.bookings.cancelNamed", { name: b.name })}
                            onClick={() => void run(() => cancelBooking(b.id), t("toasts.portalBookingCancelled"))}
                          >
                            {t("portal.bookings.cancel")}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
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

type Run = (action: () => Promise<unknown>, message: string) => Promise<boolean>;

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
    MEMBERSHIP_STATUSES.includes(m.membershipStatus) ? t(`portal.memberships.statuses.${m.membershipStatus}`) : null,
    m.planName,
    m.expiryDate ? (m.daysLeft !== null && m.daysLeft < 0 ? t("portal.memberships.ended", { date: format.day(m.expiryDate) }) : t("portal.memberships.until", { date: format.day(m.expiryDate) })) : null,
    m.trainerName ? t("portal.memberships.coach", { name: m.trainerName }) : null,
  ];

  return (
    <Card title={m.business}>
      <div className="space-y-3">
        <p className={mutedClass}>{facts.filter(Boolean).join(" · ")}</p>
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
            m.pendingRequests.includes(kind) ? null : (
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

function ClassList({ membership: m, busy, run }: { membership: PortalMembership; busy: boolean; run: Run }) {
  const { t } = useTranslation();
  const format = useBodyFormat("metric");
  const classes = useRemoteData(() => fetchClasses(m.memberId), [m.memberId]);
  const act = async (action: () => Promise<unknown>, message: string) => {
    await run(action, message);
    classes.refresh(); // after a refusal too: the class may have filled up or gone
  };
  return (
    <div className="rounded-xl bg-gray-50 p-3 dark:bg-gray-900">
      {!m.canBook && <p className={`mb-2 ${noteClass}`}>{t("portal.errors.notActive")}</p>}
      <Loadable state={classes}>
        {(list) =>
          list.length === 0 ? (
            <p className={mutedClass}>{m.kind === "trainer" ? t("portal.classes.emptySessions") : t("portal.classes.empty")}</p>
          ) : (
            <ul className="divide-y divide-gray-200 dark:divide-gray-700">
              {list.map((c) => {
                const full = c.spotsLeft !== null && c.spotsLeft <= 0;
                return (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                    <div className="min-w-0 text-sm">
                      <p className="font-medium text-gray-900 dark:text-white">{c.name}</p>
                      <p className={mutedClass}>
                        {[format.time(c.start), c.room, c.trainerName, full ? t("portal.classes.full") : c.spotsLeft === null ? null : t("portal.classes.spots", { count: c.spotsLeft })]
                          .filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    {c.bookingId ? (
                      <button
                        type="button" className={secondaryButton} disabled={busy} aria-label={t("portal.bookings.cancelNamed", { name: c.name })}
                        onClick={() => void act(() => cancelBooking(c.bookingId as string), t("toasts.portalBookingCancelled"))}
                      >
                        {t("portal.bookings.cancel")}
                      </button>
                    ) : (
                      <button
                        type="button" className={primaryButton} disabled={busy || full || !m.canBook} aria-label={t("portal.classes.bookNamed", { name: c.name })}
                        onClick={() => void act(() => bookClass(m.memberId, c.id), t("toasts.portalBooked", { name: c.name }))}
                      >
                        {t("portal.classes.book")}
                      </button>
                    )}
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
  const { language } = useBodyFormat("metric");
  const [planId, setPlanId] = useState(m.plans.some((p) => p.id === m.planId) ? (m.planId ?? "") : (m.plans[0]?.id ?? ""));
  const [note, setNote] = useState("");
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await run(() => requestChange(m.memberId, kind, note, planId || null), t("toasts.portalRequestSent"))) onDone();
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
      <label className="block">
        <span className={labelClass}>{t("portal.requests.note")}</span>
        <textarea className={inputClass} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="flex gap-3">
        <button type="submit" className={primaryButton} disabled={busy}>{t("portal.requests.send")}</button>
        <button type="button" className={linkButton} onClick={onDone}>{t("portal.cancel")}</button>
      </div>
    </form>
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
