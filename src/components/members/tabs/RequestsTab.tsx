import React from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { useRemoteData } from "../../../hooks/useRemoteData";
import { usePermissions } from "../../../hooks/usePermissions";
import {
  acceptJoinRequest,
  declineJoinRequest,
  listJoinRequests,
  listMembershipRequests,
  resolveMembershipRequest,
  REQUESTS_CHANGED_EVENT,
  type JoinRequest,
  type MembershipRequest,
} from "../../../api/customers";
import { listActivePlans } from "../../../api/membershipPlans";
import { fetchLifecycleMember, type LifecycleMember } from "../../../api/memberLifecycle";
import { useAuth } from "../../../contexts/AuthContext";
import CancelMembershipModal from "../modals/CancelMembershipModal";
import FreezeMemberModal from "../modals/FreezeMemberModal";
import WhoAsked from "../WhoAsked";
import { formatDay } from "../goalFormat";
import { ltr } from "../../../utils/showDay";
import { problemText } from "../../../utils/problem";

// Members > Requests: what customers sent from the MTDRB Go app.
//   * Join requests - people who found the gym in the marketplace, and members who used
//     the business's own link with an address it doesn't have. One who is on the list
//     already is connected (WhoAsked); anybody else becomes a member linked to their app
//     account (then put them on a plan as usual, which records the sale).
//   * Membership requests - members asking to renew, freeze or cancel. Approving
//     a freeze or a cancellation opens it filled in, and makes the change and the answer
//     in one step. For a renewal the answer is recorded, and the plan is put on the
//     member as usual, so the payment is too.

const statusTone: Record<string, string> = {
  pending: "bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
  accepted: "bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300",
  approved: "bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300",
  declined: "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200",
  withdrawn: "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200",
};

interface Props {
  /** Called after a request created or changed a member, so the lists refresh. */
  onMembersChanged?: () => void;
}

export default function RequestsTab({ onMembersChanged }: Props) {
  const { t, i18n } = useTranslation();
  const { canManageMembers: canEdit } = usePermissions();
  const { tenantId } = useAuth();
  const { data, loading, refresh } = useRemoteData(async () => {
    const [joins, changes, plans] = await Promise.all([
      listJoinRequests(),
      listMembershipRequests(),
      tenantId ? listActivePlans(tenantId).catch(() => []) : Promise.resolve([]),
    ]);
    return { joins, changes, plans: new Map(plans.map((p) => [p.id, p.name])) };
  }, [tenantId]);
  const [notes, setNotes] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState<string | null>(null);
  const [answering, setAnswering] = React.useState<{ request: MembershipRequest; member: LifecycleMember } | null>(null);

  const answered = (id: string) => {
    setNotes((n) => ({ ...n, [id]: "" }));
    window.dispatchEvent(new Event(REQUESTS_CHANGED_EVENT));
    refresh();
  };
  const run = async (id: string, action: () => Promise<void>) => {
    setBusy(id);
    try {
      await action();
      answered(id);
    } catch (e) {
      toast.error(problemText(e, t("accessControl.failed")));
    } finally {
      setBusy(null);
    }
  };

  const openChange = async (request: MembershipRequest) => {
    setBusy(request.id);
    try {
      setAnswering({ request, member: await fetchLifecycleMember(request.memberId) });
    } catch {
      toast.error(t("members.lifecycle.errors.failed"));
    } finally {
      setBusy(null);
    }
  };
  const changeDone = () => {
    if (!answering) return;
    answered(answering.request.id);
    setAnswering(null);
    onMembersChanged?.();
  };

  if (!data && loading) return <p className="p-6 text-sm text-gray-500 dark:text-gray-400">…</p>;
  if (!data) {
    return (
      <div className="rounded-xl bg-gray-50 p-6 text-start dark:bg-gray-800">
        <p className="text-sm text-red-600 dark:text-red-400" role="alert">
          {t("customers.requests.loadFailed")}
        </p>
        <button type="button" className="mt-3 text-sm text-sky-600 dark:text-sky-400 hover:underline" onClick={refresh}>
          {t("customers.requests.retry")}
        </button>
      </div>
    );
  }

  const when = (iso: string) => {
    const d = new Date(iso);
    return iso && !Number.isNaN(d.getTime())
      ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(d)
      : "";
  };
  const badge = (status: string) => (
    <span className={`inline-flex rounded-lg px-2 py-0.5 text-xs font-semibold ${statusTone[status] ?? statusTone.declined}`}>
      {t(`customers.requests.status.${status}`)}
    </span>
  );
  // The plan they asked for and the promo code they typed: filled in for you when you put
  // them on a plan.
  const wanted = (r: { planId: string | null; promoCode: string | null }) => {
    const plan = r.planId ? data.plans.get(r.planId) : undefined;
    const parts = [plan && t("customers.requests.plan", { name: plan }), r.promoCode && t("customers.requests.promoCode", { code: r.promoCode })].filter(Boolean);
    return parts.length > 0 && <p className="text-xs text-gray-600 dark:text-gray-400">{parts.join(" · ")}</p>;
  };
  const noteField = (id: string, name: string) => (
    <input
      type="text"
      maxLength={1000}
      aria-label={t("customers.requests.noteLabel", { name })}
      placeholder={t("customers.requests.noteLabel", { name })}
      value={notes[id] ?? ""}
      onChange={(e) => setNotes((n) => ({ ...n, [id]: e.target.value }))}
      className="min-w-0 flex-1 rounded-xl border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-white"
    />
  );
  const primary = "rounded-xl bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50";
  const secondary = "rounded-xl border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700";

  const joinRow = (r: JoinRequest) => (
    <li key={r.id} className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-gray-900 dark:text-white">{r.name}</p>
          <p className="text-xs text-gray-600 dark:text-gray-400">
            {[r.email && ltr(r.email), r.phone && ltr(r.phone), when(r.createdAt)].filter(Boolean).join(" · ")}
          </p>
          {r.fromLink && <p className="text-xs text-gray-600 dark:text-gray-400">{t("customers.requests.fromLink")}</p>}
          {wanted(r)}
        </div>
        {badge(r.status)}
      </div>
      {r.message && <p className="whitespace-pre-wrap text-sm text-gray-700 dark:text-gray-300">{r.message}</p>}
      {r.responseNote && r.status !== "pending" && (
        <p className="text-xs text-gray-600 dark:text-gray-400">“{r.responseNote}”</p>
      )}
      {r.status === "pending" && canEdit && (
        <WhoAsked requestId={r.id} name={r.name} fromLink={r.fromLink} busy={busy === r.id}
          onConnect={(memberId, memberName) => void run(r.id, async () => {
            await acceptJoinRequest(r.id, memberId, notes[r.id]);
            toast.success(t("toasts.customerConnected", { name: memberName }));
            onMembersChanged?.();
          })} />
      )}
      {r.status === "pending" && canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          {noteField(r.id, r.name)}
          <button type="button" className={r.fromLink ? secondary : primary} disabled={busy === r.id}
            onClick={() => void run(r.id, async () => {
              await acceptJoinRequest(r.id, null, notes[r.id]);
              toast.success(t("toasts.customerRequestAccepted", { name: r.name }));
              onMembersChanged?.();
            })}>
            {t(r.fromLink ? "customers.requests.addNew" : "customers.requests.accept")}
          </button>
          <button type="button" className={secondary} disabled={busy === r.id}
            onClick={() => void run(r.id, async () => {
              await declineJoinRequest(r.id, notes[r.id]);
              toast.success(t("toasts.customerRequestDeclined"));
            })}>
            {t("customers.requests.decline")}
          </button>
        </div>
      )}
    </li>
  );

  const changeRow = (r: MembershipRequest) => (
    <li key={r.id} className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium text-gray-900 dark:text-white">
            {t(`customers.requests.kind.${r.kind}`)} · {r.memberName}
          </p>
          <p className="text-xs text-gray-600 dark:text-gray-400">{when(r.createdAt)}</p>
          {wanted(r)}
        </div>
        {badge(r.status)}
      </div>
      {r.freezeFrom && r.freezeUntil && (
        <p className="text-sm font-medium text-gray-900 dark:text-white">
          {t("members.lifecycle.fromTo", { from: formatDay(r.freezeFrom, i18n.language), until: formatDay(r.freezeUntil, i18n.language) })}
        </p>
      )}
      {r.note && <p className="whitespace-pre-wrap text-sm text-gray-700 dark:text-gray-300">{r.note}</p>}
      {r.responseNote && r.status !== "pending" && (
        <p className="text-xs text-gray-600 dark:text-gray-400">“{r.responseNote}”</p>
      )}
      {r.status === "pending" && canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          {noteField(r.id, r.memberName)}
          <button type="button" className={primary} disabled={busy === r.id}
            onClick={() =>
              void (r.kind === "renew"
                ? run(r.id, async () => {
                    await resolveMembershipRequest(r.id, true, notes[r.id]);
                    toast.success(t("toasts.membershipRequestAnswered"));
                  })
                : openChange(r))
            }>
            {t(r.kind === "renew" ? "customers.requests.approve" : `customers.requests.approveKind.${r.kind}`)}
          </button>
          <button type="button" className={secondary} disabled={busy === r.id}
            onClick={() => void run(r.id, async () => {
              await resolveMembershipRequest(r.id, false, notes[r.id]);
              toast.success(t("toasts.membershipRequestAnswered"));
            })}>
            {t("customers.requests.decline")}
          </button>
        </div>
      )}
    </li>
  );

  return (
    <div className="space-y-6 text-start">
      <section className="rounded-xl bg-gray-50 p-6 dark:bg-gray-800">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white">{t("customers.requests.joinTitle")}</h2>
        {data.joins.length === 0 ? (
          <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">{t("customers.requests.joinEmpty")}</p>
        ) : (
          <ul className="mt-4 divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-900">
            {data.joins.map(joinRow)}
          </ul>
        )}
      </section>

      <section className="rounded-xl bg-gray-50 p-6 dark:bg-gray-800">
        <h2 className="text-base font-semibold text-gray-900 dark:text-white">{t("customers.requests.changeTitle")}</h2>
        <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">{t("customers.requests.approveHint")}</p>
        {data.changes.length === 0 ? (
          <p className="mt-3 text-sm text-gray-600 dark:text-gray-400">{t("customers.requests.changeEmpty")}</p>
        ) : (
          <ul className="mt-4 divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white dark:divide-gray-700 dark:border-gray-700 dark:bg-gray-900">
            {data.changes.map(changeRow)}
          </ul>
        )}
      </section>

      {answering?.request.kind === "freeze" && (
        <FreezeMemberModal
          member={answering.member}
          request={{
            id: answering.request.id, from: answering.request.freezeFrom, until: answering.request.freezeUntil,
            note: answering.request.note, response: notes[answering.request.id] ?? "",
          }}
          onClose={() => setAnswering(null)}
          onDone={changeDone}
        />
      )}
      {answering?.request.kind === "cancel" && (
        <CancelMembershipModal
          isOpen
          member={answering.member}
          request={{ id: answering.request.id, note: answering.request.note, response: notes[answering.request.id] ?? "" }}
          onClose={() => setAnswering(null)}
          onSuccess={changeDone}
        />
      )}
    </div>
  );
}
