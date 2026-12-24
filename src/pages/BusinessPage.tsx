import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FaInstagram } from "react-icons/fa";
import { FiGlobe, FiMapPin, FiTag } from "react-icons/fi";
import { countVisit, fetchBusinessPage } from "../api/businessPages";
import { marketplacePhotoUrl } from "../api/customers";
import { BrandMark } from "../components/BrandMark";
import LanguageSwitcher from "../components/LanguageSwitcher";
import { EnquiryForm, type Topic } from "../components/businessPage/EnquiryForm";
import { pagePrice } from "../components/businessPage/format";
import { About, Classes, Locations, Plans, Team } from "../components/businessPage/Sections";
import { WhatsAppButton } from "../components/businessPage/WhatsAppButton";
import { APP_STORE_URL, SUPPORT_EMAIL } from "../config/runtimeConfig";
import { usePageMeta } from "../hooks/usePageMeta";
import { useRTL } from "../hooks/useRTL";
import { firstVisitToday, pageSource, parseBusinessPage, type BusinessPage as Page } from "../utils/businessPage";
import { listed } from "../utils/listText";
import { marketWords } from "../utils/marketWords";
import { toZonedDateString } from "../utils/periodBoundaries";

// mtdrb.net/go/<name>: a gym's or trainer's own page, for a bio, a poster or a chat. Anyone
// can open it and ask about joining; what they send becomes a lead. Nothing is paid here.
// Light only, like the landing page. api/go.js serves the same page with its name, photo
// and data already in it, so a shared link shows a preview and opens at once.

type State = { kind: "loading" | "gone" | "error" } | { kind: "ready"; page: Page };

/** What api/go.js put in the document. Good for its first minutes: a later visit in the same tab asks again. */
function preloaded(handle: string): Page | null {
  const tag = document.getElementById("mtdrb-page");
  if (!tag || tag.dataset.handle !== handle.toLowerCase() || performance.now() > 300_000) return null;
  try {
    return parseBusinessPage(JSON.parse(tag.textContent ?? ""));
  } catch {
    return null;
  }
}

export default function BusinessPage() {
  const { handle = "" } = useParams();
  const [state, setState] = useState<State>(() => {
    const page = preloaded(handle);
    return page ? { kind: "ready", page } : { kind: "loading" };
  });
  const [attempt, setAttempt] = useState(0);
  // The names the open page answers to: the one asked for and, when that is an old one, today's.
  const opened = useRef<string[]>(state.kind === "ready" ? [handle, state.page.handle] : []);

  useEffect(() => {
    if (opened.current.includes(handle)) return;
    let active = true;
    setState({ kind: "loading" });
    fetchBusinessPage(handle).then(
      (page) => {
        if (!active) return;
        opened.current = page ? [handle, page.handle] : [];
        setState(page ? { kind: "ready", page } : { kind: "gone" });
      },
      () => {
        if (active) setState({ kind: "error" });
      },
    );
    return () => {
      active = false;
    };
  }, [handle, attempt]);

  return state.kind === "ready" ? (
    <Ready key={state.page.handle} page={state.page} />
  ) : (
    <Waiting state={state.kind} onRetry={() => setAttempt((n) => n + 1)} />
  );
}

function Waiting({ state, onRetry }: { state: "loading" | "gone" | "error"; onRetry: () => void }) {
  const { t } = useTranslation();
  const { direction } = useRTL();
  usePageMeta(state === "gone" ? t("businessPage.gone.title") : "", { index: false });
  return (
    <div className="flex min-h-screen flex-col bg-gray-50 text-gray-900 antialiased" dir={direction}>
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between px-5 py-3">
        <Link to="/" aria-label={t("supportPage.home")}><BrandMark className="text-[17px]" /></Link>
        <LanguageSwitcher forceLight />
      </header>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center px-5 pb-24 text-center">
        {state === "loading" ? (
          <p role="status" className="text-gray-600">{t("businessPage.loading")}</p>
        ) : (
          <>
            <h1 className="text-2xl font-bold tracking-tight">{t(`businessPage.${state}.title`)}</h1>
            <p className="mt-2 text-[15px] leading-relaxed text-gray-600">{t(`businessPage.${state}.body`)}</p>
            {state === "gone" ? (
              <Link to="/discover" className="mt-6 inline-flex min-h-11 items-center rounded-full bg-blue-600 px-5 font-semibold text-white hover:bg-blue-700">{t("businessPage.gone.discover")}</Link>
            ) : (
              <button type="button" onClick={onRetry} className="mt-6 inline-flex min-h-11 items-center rounded-full bg-blue-600 px-5 font-semibold text-white hover:bg-blue-700">{t("common.retry")}</button>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function Ready({ page }: { page: Page }) {
  const { t, i18n } = useTranslation();
  const { direction } = useRTL();
  const location = useLocation();
  const navigate = useNavigate();
  // Where they came from, read once: the mark leaves the address, so a copied link is clean.
  const [source] = useState(() => pageSource(location.search, document.referrer, window.location.hostname, navigator.userAgent));
  const [topic, setTopic] = useState<Topic>("");
  const form = useRef<HTMLDivElement>(null);
  const name = useRef<HTMLInputElement>(null);

  usePageMeta([page.name, t(`businessPage.kinds.${page.kind}`), page.city].filter(Boolean).join(" · "), {
    description: page.headline ?? page.bio?.slice(0, 160) ?? undefined, index: page.listed,
  });

  useEffect(() => {
    if (firstVisitToday(page.handle, toZonedDateString(new Date(), page.timeZone))) void countVisit(page.handle, source);
    const clean = `/go/${page.handle}`;
    if (location.search || location.pathname !== clean) navigate(clean, { replace: true });
    // Once for each page opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const ask = (next: Topic = "") => {
    setTopic(next);
    form.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    name.current?.focus({ preventScroll: true });
  };

  const cover = marketplacePhotoUrl(page.coverPath);
  const logo = marketplacePhotoUrl(page.logoPath);
  const chips = useMemo(
    () => [page.offersInPerson && t("businessPage.inPerson"), page.offersOnline && t("businessPage.online"), ...marketWords(page.specialties)].filter((c): c is string => Boolean(c)),
    [page, t],
  );
  const canAsk = page.accepting;
  const bar = canAsk || Boolean(page.whatsapp);

  return (
    <div className={`min-h-screen bg-gray-50 text-gray-900 antialiased ${bar ? "max-sm:pb-24" : ""}`} dir={direction}>
      <div className={`relative overflow-hidden bg-gradient-to-br from-slate-900 via-blue-950 to-blue-700 ${cover ? "h-52 sm:h-80" : "h-36 sm:h-44"}`}>
        {cover && <img src={cover} alt="" className="h-full w-full object-cover" />}
        <div className="absolute inset-x-0 top-0 mx-auto flex max-w-6xl justify-end p-4">
          <div className="rounded-xl bg-white/95 p-0.5 shadow-sm"><LanguageSwitcher forceLight /></div>
        </div>
      </div>

      <div className="mx-auto max-w-6xl px-5 lg:grid lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-10">
        <main className="min-w-0">
          <header className="relative -mt-10">
            <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-2xl border-4 border-white bg-white shadow-md">
              {logo ? <img src={logo} alt="" className="h-full w-full object-cover" /> : <span aria-hidden="true" className="text-2xl font-bold text-blue-800">{page.name.trim().slice(0, 1).toUpperCase()}</span>}
            </div>
            <h1 className="mt-3 break-words text-3xl font-bold tracking-tight sm:text-4xl" dir="auto">{page.name}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] text-gray-600">
              {page.ratingAvg !== null && (
                <span className="font-semibold text-gray-900">
                  <span aria-hidden="true" className="text-amber-500">★</span>{" "}
                  <span className="sr-only">{t("businessPage.rating", { average: page.ratingAvg.toFixed(1), count: page.ratingCount })}</span>
                  <span aria-hidden="true">{page.ratingAvg.toFixed(1)} ({page.ratingCount})</span>
                </span>
              )}
              <span>{t(`businessPage.kinds.${page.kind}`)}</span>
              {page.city && <span className="inline-flex items-center gap-1"><FiMapPin className="h-4 w-4" aria-hidden="true" /><span dir="auto">{page.city}</span></span>}
              {page.priceFrom !== null && page.currency && <span className="font-semibold text-gray-900">{t("businessPage.plans.from", { price: pagePrice(page.priceFrom, page.currency, i18n.language) })}</span>}
            </p>
            {page.headline && <p className="mt-3 break-words text-lg leading-relaxed text-gray-800" dir="auto">{page.headline}</p>}
            {chips.length > 0 && (
              <ul className="mt-4 flex flex-wrap gap-2">
                {chips.map((chip, i) => <li key={`${chip}-${i}`} className="rounded-full border border-gray-200 bg-white px-3 py-1 text-sm text-gray-800" dir="auto">{chip}</li>)}
              </ul>
            )}
            {page.languages.length > 0 && (
              <p className="mt-3 flex items-center gap-2 text-sm text-gray-600"><FiGlobe className="h-4 w-4 shrink-0" aria-hidden="true" /><span>{t("businessPage.speaks", { languages: listed(marketWords(page.languages)) })}</span></p>
            )}
            {page.offer && (
              <div className="mt-5 flex items-start gap-3 rounded-2xl bg-orange-50 p-4 text-orange-900">
                <FiTag className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="break-words font-semibold" dir="auto">{page.offer}</p>
                  <p className="text-sm">{t("businessPage.offerHint")}</p>
                </div>
              </div>
            )}
            {!canAsk && <p role="status" className="mt-5 rounded-2xl bg-amber-50 p-4 text-[15px] text-amber-900">{t("businessPage.closed")}</p>}
            <div className="mt-6 flex flex-wrap gap-3 empty:hidden">
              {canAsk && (
                <button type="button" onClick={() => ask()} className="hidden min-h-12 items-center justify-center rounded-full bg-blue-600 px-6 text-base font-semibold text-white transition-colors hover:bg-blue-700 sm:inline-flex lg:hidden">
                  {t("businessPage.ask")}
                </button>
              )}
              <WhatsAppButton page={page} source={source} className="max-sm:hidden" />
              {page.instagram && (
                <a
                  href={`https://www.instagram.com/${page.instagram}/`} target="_blank" rel="noopener noreferrer" onClick={() => void countVisit(page.handle, source, true)}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-full border border-gray-300 bg-white px-5 text-base font-semibold text-gray-900 transition-colors hover:bg-gray-50"
                >
                  <FaInstagram className="h-5 w-5" aria-hidden="true" /><span dir="ltr">@{page.instagram}</span>
                </a>
              )}
            </div>
          </header>

          <Plans page={page} onAsk={ask} />
          <Classes page={page} onAsk={ask} />
          <Locations page={page} />
          <Team page={page} />
          <About page={page} />
        </main>

        <aside aria-label={t("businessPage.form.title")} className="mt-10 lg:mt-8">
          <div ref={form} className="scroll-mt-4 lg:sticky lg:top-6">
            <EnquiryForm page={page} source={source} topic={topic} onTopic={setTopic} nameRef={name} />
            {APP_STORE_URL && page.listed && (
              <p className="mt-4 text-center text-sm text-gray-600">
                {t("businessPage.app.body", { name: page.name })}{" "}
                <a href={APP_STORE_URL} target="_blank" rel="noopener noreferrer" className="font-medium text-blue-700 underline underline-offset-2">{t("businessPage.app.get")}</a>
              </p>
            )}
          </div>
        </aside>
      </div>

      <footer className="mt-16 border-t border-gray-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-5 py-8 text-sm text-gray-600 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex flex-wrap items-baseline gap-x-2">
            <Link to="/" className="text-gray-900" aria-label={t("supportPage.home")}><BrandMark className="text-base" /></Link>
            <Link to="/" className="font-medium text-blue-700 underline-offset-2 hover:underline">{t("businessPage.footer.yours")}</Link>
          </p>
          <nav aria-label={t("businessPage.footer.links")} className="flex flex-wrap gap-x-6 gap-y-2">
            <Link to="/discover" className="hover:text-gray-900">{t("businessPage.footer.discover")}</Link>
            <Link to="/privacy" className="hover:text-gray-900">{t("supportPage.privacy")}</Link>
            <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Report: /go/${page.handle}`)}`} className="hover:text-gray-900">{t("businessPage.footer.report")}</a>
          </nav>
        </div>
      </footer>

      {bar && (
        <div className="fixed inset-x-0 bottom-0 z-20 flex gap-3 border-t border-gray-200 bg-white/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur sm:hidden">
          <WhatsAppButton page={page} source={source} className="flex-1" />
          {canAsk && (
            <button type="button" onClick={() => ask()} className="inline-flex min-h-12 flex-1 items-center justify-center rounded-full bg-blue-600 px-4 text-base font-semibold text-white">
              {t("businessPage.ask")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
