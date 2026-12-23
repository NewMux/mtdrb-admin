import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { FiEdit2, FiMessageCircle, FiPlus, FiSearch } from "react-icons/fi";
import {
  convertLead, fetchLeads, LEADS_PAGE, leadErrorKey, LOST_REASONS, moveLead, OPEN_STAGES, type Lead, type LeadStage, type LostReason,
} from "../api/leads";
import { useDebouncedSearch } from "../hooks/useDebouncedSearch";
import LeadModal from "../components/leads/LeadModal";
import LeadSources from "../components/leads/LeadSources";
import PageStrip from "../components/leads/PageStrip";
import MemberPlanModal from "../components/members/modals/MemberPlanModal";
import { formatDay } from "../components/members/goalFormat";
import { SmartButton } from "../components/ui/DesignSystem";
import { PageHeader } from "../components/ui/PageHeader";
import { usePageThemeContext } from "../contexts/PageThemeContext";
import { useGymConfig } from "../contexts/gym-config-context";
import { useRemoteData } from "../hooks/useRemoteData";
import { showInstant } from "../utils/showDay";
import { whatsAppLink } from "../utils/whatsappLink";

type View = "open" | "closed";
const muted = "text-sm text-gray-600 dark:text-gray-400";
const secondary =
  "inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600";
const field = "min-h-9 rounded-xl border border-gray-300 bg-white py-1.5 pe-9 ps-3 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-700 dark:text-white";
const TONE: Record<LeadStage, string> = {
  new: "bg-blue-50 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200",
  contacted: "bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200",
  trial: "bg-purple-50 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200",
  won: "bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200",
  lost: "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-100",
};

/**
 * People who asked about joining: who to get back to today, how far each has come, and
 * where they heard of the business. Whoever joins becomes a member and goes straight on
 * to choosing a plan.
 */
export default function Leads() {
  usePageThemeContext();
  const { t, i18n } = useTranslation();
  const { config } = useGymConfig();
  const [view, setView] = useState<View>("open");
  const { input, setInput, search: query } = useDebouncedSearch();
  const [pages, setPages] = useState(1);
  const { data, error, loading, refresh } = useRemoteData(async () => {
    const first = await fetchLeads(view, query);
    for (let p = 1; p < pages; p += 1) first.items.push(...(await fetchLeads(view, query, p * LEADS_PAGE)).items);
    return { view, list: first };
  }, [view, query, pages]);
  const list = data?.view === view ? data.list : null;
  const [editing, setEditing] = useState<Lead | "new" | null>(null);
  const [losing, setLosing] = useState<{ id: string; reason: LostReason } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [joined, setJoined] = useState<{ id: string; name: string } | null>(null);

  const act = async (lead: Lead, action: () => Promise<unknown>) => {
    setBusy(lead.id);
    try {
      await action();
      return true;
    } catch (err) {
      toast.error(t(`leads.errors.${leadErrorKey(err)}`));
      return false;
    } finally {
      setBusy(null);
      refresh();
    }
  };
  const day = (iso: string) => formatDay(iso.slice(0, 10), i18n.language);
  // A day that has come is dealt with by getting in touch; one to come stays.
  const nextOn = (lead: Lead) => (lead.nextOn && list && lead.nextOn > list.today ? lead.nextOn : null);

  const row = (lead: Lead) => {
    const link = whatsAppLink(lead.phone, config.name ? t("leads.whatsapp", { name: lead.firstName, business: config.name }) : t("leads.whatsappShort", { name: lead.firstName }), config.country || config.currency);
    const open = !lead.closedAt;
    const due = open && lead.nextOn !== null && list !== null && lead.nextOn <= list.today;
    return (
      <li key={lead.id} className="p-4" data-testid="lead">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="font-medium text-gray-900 dark:text-white">{lead.name}</h3>
          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE[lead.stage]}`}>{t(`leads.stages.${lead.stage}`)}</span>
          {open && lead.nextOn && (
            <span className={due ? "text-sm font-medium text-red-700 dark:text-red-300" : muted}>
              {t(due ? "leads.due" : "leads.next", { day: day(lead.nextOn) })}
            </span>
          )}
          {!open && lead.closedAt && <span className={muted}>{day(lead.closedAt)}{lead.lostReason && ` · ${t(`leads.reasons.${lead.lostReason}`)}`}</span>}
        </div>
        <p className={`mt-1 ${muted}`}>
          {[t(`leads.sources.${lead.source}`), lead.fromPage && t("leads.fromPage"), lead.plan, t("leads.asked", { day: day(lead.createdAt) })].filter(Boolean).join(" · ")}
        </p>
        {lead.className && lead.classAt && (
          <p className="text-sm font-medium text-gray-800 dark:text-gray-200">{t("leads.wantsClass", { name: lead.className, when: showInstant(lead.classAt, i18n.language, config.timezone, "short") })}</p>
        )}
        <p className={`${muted} flex flex-wrap gap-x-3`}>
          {lead.phone && <span dir="ltr">{lead.phone}</span>}
          {lead.email && <a className="break-all hover:underline" href={`mailto:${lead.email}`}>{lead.email}</a>}
        </p>
        {lead.message && (
          <blockquote className="mt-2 rounded-xl border border-gray-200 bg-white p-3 text-sm text-gray-800 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200">
            <p className="text-xs font-medium text-gray-600 dark:text-gray-400">{t("leads.wrote")}</p>
            <p className="mt-0.5 whitespace-pre-line break-words" dir="auto">{lead.message}</p>
          </blockquote>
        )}
        {lead.note && <p className="mt-2 whitespace-pre-line text-sm text-gray-800 dark:text-gray-200">{lead.note}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {open && (
            <>
              {link && (
                <a
                  href={link} target="_blank" rel="noopener noreferrer" aria-label={t("leads.messageNamed", { name: lead.name })}
                  onClick={() => { if (lead.stage === "new") void act(lead, () => moveLead(lead.id, "contacted", { nextOn: nextOn(lead) })); }}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-green-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-800"
                >
                  <FiMessageCircle className="h-4 w-4" aria-hidden="true" />{t("leads.message")}
                </a>
              )}
              <select
                aria-label={t("leads.stageOf", { name: lead.name })} className={field} value={lead.stage} disabled={busy !== null}
                onChange={(e) => void act(lead, () => moveLead(lead.id, e.target.value as (typeof OPEN_STAGES)[number], { nextOn: nextOn(lead) }))}
              >
                {OPEN_STAGES.map((s) => <option key={s} value={s}>{t(`leads.stages.${s}`)}</option>)}
              </select>
              <button
                type="button" className={secondary} disabled={busy !== null} aria-label={t("leads.joinedNamed", { name: lead.name })}
                onClick={() => void act(lead, async () => setJoined({ id: await convertLead(lead.id), name: lead.name }))}
              >
                {t("leads.joined")}
              </button>
              <button
                type="button" className={secondary} disabled={busy !== null} aria-expanded={losing?.id === lead.id} aria-label={t("leads.lostNamed", { name: lead.name })}
                onClick={() => setLosing(losing?.id === lead.id ? null : { id: lead.id, reason: "no_answer" })}
              >
                {t("leads.lost")}
              </button>
            </>
          )}
          {lead.stage === "lost" && (
            <button type="button" className={secondary} disabled={busy !== null} aria-label={t("leads.reopenNamed", { name: lead.name })} onClick={() => void act(lead, () => moveLead(lead.id, "contacted"))}>
              {t("leads.reopen")}
            </button>
          )}
          {lead.memberId && (
            <Link to={`/dashboard/members?search=${encodeURIComponent(lead.name)}`} className="text-sm font-medium text-sky-700 hover:underline dark:text-sky-400">{t("leads.openMember")}</Link>
          )}
          <button type="button" className={secondary} aria-label={t("leads.editNamed", { name: lead.name })} onClick={() => setEditing(lead)}>
            <FiEdit2 className="h-4 w-4" aria-hidden="true" />{t("common.edit")}
          </button>
        </div>
        {losing?.id === lead.id && (
          <div className="mt-3 flex flex-wrap items-end gap-2 rounded-xl bg-gray-50 p-3 dark:bg-gray-900">
            <label className="text-sm text-gray-800 dark:text-gray-200">
              <span className="mb-1 block">{t("leads.why")}</span>
              <select className={field} value={losing.reason} onChange={(e) => setLosing({ id: lead.id, reason: e.target.value as LostReason })}>
                {LOST_REASONS.map((r) => <option key={r} value={r}>{t(`leads.reasons.${r}`)}</option>)}
              </select>
            </label>
            <button type="button" className={secondary} disabled={busy !== null} onClick={() => void act(lead, () => moveLead(lead.id, "lost", { reason: losing.reason })).then((ok) => { if (ok) setLosing(null); })}>
              {t("leads.markLost")}
            </button>
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-5 text-start">
      <PageHeader
        title={t("leads.title")} subtitle={t("leads.subtitle")}
        actions={
          <>
            <div role="group" aria-label={t("leads.view")} className="mac-segmented">
              {(["open", "closed"] as const).map((v) => (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => { setView(v); setPages(1); }} className={`mac-segment ${view === v ? "mac-segment-active" : ""}`}>
                  {t(`leads.views.${v}`)}
                </button>
              ))}
            </div>
            <SmartButton variant="primary" size="sm" icon={<FiPlus className="h-4 w-4" aria-hidden="true" />} onClick={() => setEditing("new")}>{t("leads.add")}</SmartButton>
          </>
        }
      />
      <PageStrip />
      {list && list.appRequests > 0 && (
        <p className="rounded-xl bg-blue-50 px-4 py-2 text-sm text-blue-900 dark:bg-blue-900/30 dark:text-blue-100">
          {t("leads.appRequests", { count: list.appRequests })}{" "}
          <Link to="/dashboard/members?tab=requests" className="font-medium underline">{t("leads.appRequestsOpen")}</Link>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="relative w-full max-w-sm">
          <FiSearch className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500 dark:text-gray-400" aria-hidden="true" />
          <input
            type="search" aria-label={t("leads.search")} placeholder={t("leads.search")} value={input}
            onChange={(e) => { setInput(e.target.value); setPages(1); }}
            className="w-full rounded-xl border border-gray-300 bg-white py-2 pe-3 ps-9 text-sm text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
          />
        </div>
        {list && view === "open" && (
          <p className={muted}>
            {OPEN_STAGES.map((s) => `${t(`leads.stages.${s}`)} ${list.counts[s]}`).join(" · ")}
            {list.counts.due > 0 && <span className="font-medium text-red-700 dark:text-red-300">{` · ${t("leads.dueCount", { count: list.counts.due })}`}</span>}
          </p>
        )}
      </div>
      <section aria-label={t(`leads.views.${view}`)} aria-busy={loading} className="card overflow-hidden rounded-3xl dark:border-gray-700 dark:bg-gray-800">
        {list ? (
          list.items.length === 0 ? (
            <div className="p-8 text-center">
              <p className="font-medium text-gray-900 dark:text-white">{t(query ? "leads.noMatch" : view === "open" ? "leads.empty" : "leads.emptyClosed")}</p>
              {!query && view === "open" && <p className={`mt-1 ${muted}`}>{t("leads.emptyHint")}</p>}
            </div>
          ) : (
            <>
              <ul className="divide-y divide-gray-200 dark:divide-gray-700">{list.items.map(row)}</ul>
              {list.total > list.items.length && (
                <div className="border-t border-gray-200 p-3 text-center dark:border-gray-700">
                  <button type="button" className={secondary} disabled={loading} onClick={() => setPages((p) => p + 1)}>{t("leads.more", { count: list.total - list.items.length })}</button>
                </div>
              )}
            </>
          )
        ) : error ? (
          <div role="alert" className="p-6">
            <p className="text-sm text-red-700 dark:text-red-300">{t("leads.loadFailed")}</p>
            <button type="button" className="mt-2 text-sm text-sky-700 hover:underline dark:text-sky-400" onClick={refresh}>{t("common.retry")}</button>
          </div>
        ) : (
          <p role="status" className={`p-6 ${muted}`}>{t("common.loading")}</p>
        )}
      </section>
      <LeadSources />
      {editing && <LeadModal lead={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); refresh(); }} />}
      {joined && <MemberPlanModal isOpen member={joined} onClose={() => { toast.success(t("toasts.leadJoined", { name: joined.name })); setJoined(null); }} onDone={() => setJoined(null)} />}
    </div>
  );
}
