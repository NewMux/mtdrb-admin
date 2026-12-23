import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { FiCopy, FiDownload, FiExternalLink, FiPrinter } from "react-icons/fi";
import { FaWhatsapp } from "react-icons/fa";
import {
  fetchMyPage, myPageErrorKey, saveMyPage, saveMyPageName, type MyPage, type MyPageErrorKey, type MyPageInput, type PageState,
} from "../../api/businessPages";
import { useGymConfig } from "../../contexts/gym-config-context";
import { useBusinessKind } from "../../hooks/useBusinessKind";
import { useRemoteData } from "../../hooks/useRemoteData";
import { pageLink, shortLink, tidyHandle } from "../../utils/businessPage";
import { download, makePoster, qrImage } from "../../utils/pagePoster";
import { problemText } from "../../utils/problem";

const inputClass =
  "w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 disabled:opacity-60 dark:border-gray-600 dark:bg-gray-900 dark:text-white";
const labelClass = "block text-sm font-medium text-gray-700 dark:text-gray-300";
const hint = "mt-1 text-xs text-gray-600 dark:text-gray-400";
const muted = "text-sm text-gray-600 dark:text-gray-400";
const button =
  "inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600";
const primary = "rounded-xl bg-sky-700 px-4 py-2 text-sm font-medium text-white hover:bg-sky-800 disabled:opacity-50";
const TONE: Record<PageState, string> = {
  live: "bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200",
  none: "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-100",
  off: "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-100",
  paused: "bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200",
  no_plan: "bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200",
  hidden: "bg-red-50 text-red-800 dark:bg-red-900/30 dark:text-red-200",
};

const toInput = (p: MyPage): MyPageInput => ({
  on: p.state === "none" ? true : p.state !== "off", whatsapp: p.whatsapp && `+${p.whatsapp}`, instagram: p.instagram, showClasses: p.showClasses, showLocations: p.showLocations,
});

/**
 * The business's page on the web: its link to copy, print and send, what it brought in the
 * last 30 days, and what it shows. Whoever looks after leads sees it; an admin changes it.
 * `version` goes up when the listing is saved: publishing it is what makes the page.
 */
export default function PublicPageCard({ version = 0 }: { version?: number }) {
  const { t } = useTranslation();
  const { config } = useGymConfig();
  const { isTrainer } = useBusinessKind();
  const { data, error, refresh } = useRemoteData(fetchMyPage, [version]);
  const [page, setPage] = useState<MyPage | null>(null);
  const [form, setForm] = useState<MyPageInput | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ at: "name" | "form"; key: MyPageErrorKey } | null>(null);
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState<string | null>(null);

  const show = (next: MyPage) => {
    setPage(next);
    setForm(toInput(next));
  };
  useEffect(() => {
    if (data) show(data);
  }, [data]);
  const handle = page?.handle ?? null;
  useEffect(() => {
    setQr(null);
    if (!handle) return;
    let active = true;
    qrImage(pageLink(handle, "qr")).then((image) => { if (active) setQr(image); }, () => undefined);
    return () => { active = false; };
  }, [handle]);

  if (error && !page) {
    return (
      <Shell>
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{t("pageCard.loadFailed")}</p>
        <button type="button" className="mt-2 text-sm text-sky-700 hover:underline dark:text-sky-400" onClick={refresh}>{t("common.retry")}</button>
      </Shell>
    );
  }
  if (!page || !form) return <Shell><p role="status" className={`mt-2 ${muted}`}>{t("common.loading")}</p></Shell>;

  const run = async (at: "name" | "form", action: () => Promise<MyPage>, done: string) => {
    setBusy(true);
    setProblem(null);
    try {
      show(await action());
      toast.success(done);
      return true;
    } catch (err) {
      const key = myPageErrorKey(err);
      if (key === "failed") toast.error(problemText(err, t("pageCard.errors.failed")));
      else setProblem({ at, key });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const rename = (event: FormEvent) => {
    event.preventDefault();
    const next = (naming ?? "").replace(/^-+|-+$/g, "");
    void run("name", () => saveMyPageName(next), t("toasts.pageNameSaved")).then((ok) => { if (ok) setNaming(null); });
  };
  const save = (event: FormEvent) => {
    event.preventDefault();
    void run("form", () => saveMyPage(form), t("toasts.pageSaved"));
  };
  const copy = async () => {
    if (!handle) return;
    try {
      await navigator.clipboard.writeText(pageLink(handle));
      toast.success(t("toasts.pageLinkCopied"));
    } catch {
      toast.error(t("toasts.pageLinkNotCopied"));
    }
  };
  const poster = async () => {
    if (!handle) return;
    setBusy(true);
    try {
      const file = await makePoster({
        name: config.name || shortLink(handle), headline: null, link: pageLink(handle, "qr"), shortLink: shortLink(handle),
        calls: [t("pageCard.poster", { lng: "en" }), t("pageCard.poster", { lng: "ar" })],
      });
      download(file, `${handle}-poster.png`);
    } catch (err) {
      toast.error(problemText(err, t("toasts.pagePosterFailed")));
    } finally {
      setBusy(false);
    }
  };
  const set = <K extends keyof MyPageInput>(key: K, value: MyPageInput[K]) => setForm((f) => (f ? { ...f, [key]: value } : f));
  const errorText = (at: "name" | "form") => problem?.at === at && <p id={`page-${at}-error`} role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">{t(`pageCard.errors.${problem.key}`)}</p>;

  if (!handle) {
    return (
      <Shell state={page.state}>
        {page.canEdit ? (
          <form onSubmit={(e) => { e.preventDefault(); const next = (naming ?? page.suggested ?? "").replace(/^-+|-+$/g, ""); void run("name", () => saveMyPageName(next), t("toasts.pageNameSaved")).then((ok) => { if (ok) setNaming(null); }); }} className="mt-4 max-w-xl">
            <NameField value={naming ?? page.suggested ?? ""} onChange={setNaming} disabled={busy} invalid={problem?.at === "name"} />
            {errorText("name")}
            <button type="submit" disabled={busy} className={`mt-3 ${primary}`}>{t("pageCard.create")}</button>
          </form>
        ) : (
          <p className={`mt-3 ${muted}`}>{t("pageCard.askAdmin")}</p>
        )}
      </Shell>
    );
  }

  const sendText = t("pageCard.shareText", { name: config.name, link: pageLink(handle, "whatsapp") });
  return (
    <Shell state={page.state}>
      {page.state !== "live" && (
        <p role="status" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-200">
          {t(`pageCard.why.${page.state}`)}
          {page.state === "hidden" && <>{" "}<Link to="/support" className="font-medium underline">{t("pageCard.support")}</Link></>}
        </p>
      )}
      <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0 space-y-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <a href={pageLink(handle)} target="_blank" rel="noopener noreferrer" dir="ltr" className="min-w-0 break-all text-lg font-semibold text-sky-700 hover:underline dark:text-sky-400" data-testid="page-link">
                {shortLink(handle)}
              </a>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={button} onClick={() => void copy()}><FiCopy className="h-4 w-4" aria-hidden="true" />{t("pageCard.copy")}</button>
              <a className={button} href={pageLink(handle)} target="_blank" rel="noopener noreferrer"><FiExternalLink className="h-4 w-4" aria-hidden="true" />{t("pageCard.open")}</a>
              <a className={button} href={`https://wa.me/?text=${encodeURIComponent(sendText)}`} target="_blank" rel="noopener noreferrer"><FaWhatsapp className="h-4 w-4" aria-hidden="true" />{t("pageCard.share")}</a>
              {page.canEdit && naming === null && <button type="button" className={button} onClick={() => { setNaming(handle); setProblem(null); }}>{t("pageCard.rename")}</button>}
            </div>
            {naming !== null && (
              <form onSubmit={rename} className="mt-3 max-w-xl rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-900">
                <NameField value={naming} onChange={setNaming} disabled={busy} invalid={problem?.at === "name"} />
                {errorText("name")}
                <p className={hint}>{t("pageCard.renameHint")}</p>
                <div className="mt-3 flex gap-2">
                  <button type="submit" disabled={busy || naming === handle} className={primary}>{t("common.save")}</button>
                  <button type="button" className={button} onClick={() => { setNaming(null); setProblem(null); }}>{t("common.cancel")}</button>
                </div>
              </form>
            )}
            <p className={`mt-3 ${muted}`}>{t(page.listed ? "pageCard.listed" : "pageCard.unlisted")}</p>
            {!page.hasPhoto && <p className={`mt-1 ${muted}`}>{t("pageCard.addPhoto")}</p>}
          </div>

          <Numbers page={page} />
        </div>
        {qr && (
          <div className="w-44">
            <img src={qr} alt={t("pageCard.qrAlt", { link: shortLink(handle) })} className="h-44 w-44 rounded-2xl border border-gray-200 bg-white dark:border-gray-700" />
            <div className="mt-2 flex flex-col gap-2">
              <button type="button" className={`${button} justify-center`} onClick={() => download(qr, `${handle}-qr.png`)}><FiDownload className="h-4 w-4" aria-hidden="true" />{t("pageCard.qr")}</button>
              <button type="button" className={`${button} justify-center`} disabled={busy} onClick={() => void poster()}><FiPrinter className="h-4 w-4" aria-hidden="true" />{t("pageCard.posterButton")}</button>
            </div>
          </div>
        )}
      </div>

      {page.canEdit && (
        <form onSubmit={save} className="mt-6 space-y-4 border-t border-gray-200 pt-5 dark:border-gray-700">
          <h4 className="text-sm font-semibold text-gray-900 dark:text-white">{t("pageCard.shows")}</h4>
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <label htmlFor="page-whatsapp" className={labelClass}>{t("pageCard.whatsapp")}</label>
              <input id="page-whatsapp" type="tel" dir="ltr" className={`mt-1 ${inputClass} rtl:text-right`} maxLength={30} placeholder="+973 3300 0000" value={form.whatsapp} aria-describedby="page-whatsapp-hint" onChange={(e) => set("whatsapp", e.target.value)} />
              <p id="page-whatsapp-hint" className={hint}>{t("pageCard.whatsappHint")}</p>
            </div>
            <div>
              <label htmlFor="page-instagram" className={labelClass}>{t("pageCard.instagram")}</label>
              <input id="page-instagram" dir="ltr" className={`mt-1 ${inputClass} rtl:text-right`} maxLength={80} placeholder="@yourname" autoCapitalize="none" spellCheck={false} value={form.instagram} onChange={(e) => set("instagram", e.target.value)} />
            </div>
          </div>
          <div className="space-y-3">
            <Tick checked={form.on} onChange={(v) => set("on", v)} label={t("pageCard.on")} hint={t("pageCard.onHint")} />
            {!isTrainer && <Tick checked={form.showClasses} onChange={(v) => set("showClasses", v)} label={t("pageCard.showClasses")} hint={t("pageCard.showClassesHint")} />}
            {!isTrainer && <Tick checked={form.showLocations} onChange={(v) => set("showLocations", v)} label={t("pageCard.showLocations")} hint={t("pageCard.showLocationsHint")} />}
          </div>
          <p className={muted}>{t("pageCard.fromListing")}</p>
          {errorText("form")}
          <button type="submit" disabled={busy} className={primary}>{t("pageCard.save")}</button>
        </form>
      )}
    </Shell>
  );
}

function Shell({ state, children }: { state?: PageState; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <section aria-labelledby="page-card" className="card rounded-3xl p-6 text-start shadow-sm dark:border-gray-700 dark:bg-gray-800" data-testid="page-card">
      <div className="flex flex-wrap items-center gap-3">
        <h3 id="page-card" className="text-base font-semibold text-gray-900 dark:text-white">{t("pageCard.title")}</h3>
        {state && <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE[state]}`}>{t(`pageCard.states.${state}`)}</span>}
      </div>
      <p className={`mt-1 ${muted}`}>{t("pageCard.subtitle")}</p>
      {children}
    </section>
  );
}

function NameField({ value, onChange, disabled, invalid }: { value: string; onChange: (value: string) => void; disabled: boolean; invalid: boolean }) {
  const { t } = useTranslation();
  return (
    <div>
      <label htmlFor="page-name" className={labelClass}>{t("pageCard.name")}</label>
      <div dir="ltr" className="mt-1 flex items-center rounded-xl border border-gray-300 bg-white focus-within:ring-2 focus-within:ring-sky-500 dark:border-gray-600 dark:bg-gray-900">
        <span className="ps-3 text-sm text-gray-600 dark:text-gray-400">{shortLink("")}</span>
        <input
          id="page-name" className="min-w-0 flex-1 rounded-e-xl border-0 bg-transparent py-2 pe-3 ps-0.5 text-sm text-gray-900 focus:outline-none focus:ring-0 dark:text-white"
          value={value} maxLength={60} disabled={disabled} autoCapitalize="none" autoComplete="off" spellCheck={false}
          aria-invalid={invalid} aria-describedby={invalid ? "page-name-error" : undefined}
          onChange={(e) => onChange(tidyHandle(e.target.value))}
        />
      </div>
    </div>
  );
}

function Tick({ checked, onChange, label, hint: note }: { checked: boolean; onChange: (value: boolean) => void; label: string; hint: string }) {
  return (
    <label className="flex items-start gap-3">
      <input type="checkbox" className="mt-0.5 h-4 w-4 rounded border-gray-300 text-sky-600 dark:border-gray-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="text-sm text-gray-900 dark:text-white">{label}</span>
        <span className={`block ${hint}`}>{note}</span>
      </span>
    </label>
  );
}

/** What the page did in the last 30 days: how many came, how many asked, how many joined. */
function Numbers({ page }: { page: MyPage }) {
  const { t } = useTranslation();
  const facts = [
    ["views", page.views], ["contacts", page.contacts], ["enquiries", page.enquiries], ["joined", page.joined],
  ] as const;
  return (
    <div>
      <h4 className="text-sm font-semibold text-gray-900 dark:text-white">{t("pageCard.last30")}</h4>
      <dl className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {facts.map(([key, value]) => (
          <div key={key} className="flex flex-col-reverse justify-end rounded-2xl border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-900">
            <dt className="text-xs text-gray-600 dark:text-gray-400">{t(`pageCard.facts.${key}`)}</dt>
            <dd className="text-2xl font-bold tabular-nums text-gray-900 dark:text-white">{value}</dd>
          </div>
        ))}
      </dl>
      {page.sources.length === 0 ? (
        <p className={`mt-3 ${muted}`}>{t("pageCard.noVisits")}</p>
      ) : (
        <div className="relative mt-3 overflow-x-auto">
          <table className="w-full max-w-xl text-sm">
            <caption className="sr-only">{t("pageCard.bySource")}</caption>
            <thead>
              <tr className="border-b border-gray-200 text-xs text-gray-600 dark:border-gray-700 dark:text-gray-300">
                <th scope="col" className="py-2 pe-2 text-start font-semibold">{t("pageCard.cameFrom")}</th>
                <th scope="col" className="px-2 py-2 text-end font-semibold">{t("pageCard.facts.views")}</th>
                <th scope="col" className="px-2 py-2 text-end font-semibold">{t("pageCard.facts.contacts")}</th>
                <th scope="col" className="py-2 ps-2 text-end font-semibold">{t("pageCard.facts.enquiries")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-700">
              {page.sources.map((s) => (
                <tr key={s.source} className="tabular-nums text-gray-900 dark:text-white">
                  <th scope="row" className="py-2 pe-2 text-start font-normal">{t(`pageCard.sources.${s.source}`)}</th>
                  <td className="px-2 py-2 text-end">{s.views}</td>
                  <td className="px-2 py-2 text-end">{s.contacts}</td>
                  <td className="py-2 ps-2 text-end">{s.enquiries}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
