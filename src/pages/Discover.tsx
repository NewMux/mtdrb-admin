import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FiMapPin, FiSearch } from "react-icons/fi";
import { fetchDirectory, fetchDirectoryCities, type DirectoryEntry } from "../api/businessPages";
import { marketplacePhotoUrl } from "../api/customers";
import { BrandMark } from "../components/BrandMark";
import LanguageSwitcher from "../components/LanguageSwitcher";
import { pagePrice } from "../components/businessPage/format";
import { usePageMeta } from "../hooks/usePageMeta";
import { useRemoteData } from "../hooks/useRemoteData";
import { useRTL } from "../hooks/useRTL";

// mtdrb.net/discover: the gyms and personal trainers in the marketplace who have a page.
// The same people as Discover in MTDRB Go, in the same order. Light only.

const KINDS = ["", "gym", "trainer"] as const;
type Kind = (typeof KINDS)[number];

export default function Discover() {
  const { t } = useTranslation();
  const { direction } = useRTL();
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const city = params.get("city") ?? "";
  const kind: Kind = KINDS.find((k) => k === params.get("kind")) ?? "";
  const [typed, setTyped] = useState(query);
  const [pages, setPages] = useState(1);

  usePageMeta(t("discoverPage.metaTitle"), { description: t("discoverPage.subtitle") });

  // Kept in the address, so a search can be sent to somebody.
  const choose = (key: "q" | "city" | "kind", value: string) => {
    setPages(1);
    setParams((now) => {
      const next = new URLSearchParams(now);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
  };
  useEffect(() => {
    if (typed.trim() === query) return;
    const here = window.location.pathname;
    // Not once somebody has opened a page from the list: it would bring them back here.
    const id = setTimeout(() => { if (window.location.pathname === here) choose("q", typed.trim()); }, 300);
    return () => clearTimeout(id);
    // Again when the address changes, or the wait would end by putting the old filters back.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- typing is what starts a search
  }, [typed, params]);

  const cities = useRemoteData(fetchDirectoryCities, []).data ?? [];
  const { data, error, loading, refresh } = useRemoteData(async () => {
    const items: DirectoryEntry[] = [];
    let next: number | null = 0;
    for (let p = 0; p < pages && next !== null; p += 1) {
      const part: Awaited<ReturnType<typeof fetchDirectory>> = await fetchDirectory({ query, kind, city }, next);
      items.push(...part.items);
      next = part.next;
    }
    return { items, more: next !== null };
  }, [query, kind, city, pages]);
  const searching = Boolean(query || kind || city);

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 antialiased" dir={direction}>
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-5">
          <Link to="/" aria-label={t("supportPage.home")}><BrandMark className="text-[17px]" /></Link>
          <LanguageSwitcher forceLight />
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-10">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{t("discoverPage.title")}</h1>
        <p className="mt-2 max-w-2xl text-[17px] leading-relaxed text-gray-600">{t("discoverPage.subtitle")}</p>

        <form role="search" onSubmit={(e) => { e.preventDefault(); choose("q", typed.trim()); }} className="mt-6 flex flex-wrap gap-3">
          <div className="relative min-w-0 flex-1 basis-64">
            <FiSearch className="pointer-events-none absolute start-4 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-500" aria-hidden="true" />
            <input
              type="search" aria-label={t("discoverPage.search")} placeholder={t("discoverPage.search")} value={typed} onChange={(e) => setTyped(e.target.value)}
              className="min-h-12 w-full rounded-full border border-gray-300 bg-white pe-4 ps-12 text-base text-gray-900 placeholder:text-gray-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
          </div>
          <div role="group" aria-label={t("discoverPage.kind")} className="inline-flex items-center gap-1 rounded-full bg-gray-200 p-1">
            {KINDS.map((k) => (
              <button
                key={k} type="button" aria-pressed={kind === k} onClick={() => choose("kind", k)}
                className={`min-h-10 rounded-full px-4 text-sm font-semibold transition-colors ${kind === k ? "bg-white text-gray-900 shadow-sm" : "text-gray-700 hover:text-gray-900"}`}
              >
                {t(k === "" ? "discoverPage.kinds.all" : k === "gym" ? "discoverPage.kinds.gym" : "discoverPage.kinds.trainer")}
              </button>
            ))}
          </div>
          {cities.length > 1 && (
            <select
              aria-label={t("discoverPage.city")} value={cities.includes(city) ? city : ""} onChange={(e) => choose("city", e.target.value)}
              className="min-h-12 rounded-full border border-gray-300 bg-white pe-10 ps-4 text-sm font-semibold text-gray-900"
            >
              <option value="">{t("discoverPage.anyCity")}</option>
              {cities.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          )}
        </form>

        <section aria-label={t("discoverPage.results")} aria-busy={loading} className="mt-8">
          {data ? (
            data.items.length === 0 ? (
              <div className="rounded-3xl border border-gray-200 bg-white p-10 text-center">
                <h2 className="text-lg font-semibold">{t(searching ? "discoverPage.noMatch" : "discoverPage.empty")}</h2>
                <p className="mx-auto mt-1 max-w-md text-[15px] text-gray-600">{t(searching ? "discoverPage.noMatchHint" : "discoverPage.emptyHint")}</p>
                {searching && (
                  <button type="button" onClick={() => { setTyped(""); setPages(1); setParams({}, { replace: true }); }} className="mt-4 text-sm font-semibold text-blue-700 underline-offset-2 hover:underline">
                    {t("discoverPage.clear")}
                  </button>
                )}
              </div>
            ) : (
              <>
                <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{data.items.map((item) => <Card key={item.handle} item={item} />)}</ul>
                {data.more && (
                  <div className="mt-8 text-center">
                    <button type="button" disabled={loading} onClick={() => setPages((p) => p + 1)} className="min-h-12 rounded-full border border-gray-300 bg-white px-6 font-semibold text-gray-900 hover:bg-gray-50 disabled:text-gray-600">
                      {t("discoverPage.more")}
                    </button>
                  </div>
                )}
              </>
            )
          ) : error ? (
            <div role="alert" className="rounded-3xl border border-gray-200 bg-white p-10 text-center">
              <p className="font-semibold">{t("discoverPage.failed")}</p>
              <button type="button" onClick={refresh} className="mt-3 text-sm font-semibold text-blue-700 underline-offset-2 hover:underline">{t("common.retry")}</button>
            </div>
          ) : (
            <p role="status" className="text-gray-600">{t("common.loading")}</p>
          )}
        </section>
      </main>
      <footer className="border-t border-gray-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-8 text-sm text-gray-600">
          <p>
            {t("discoverPage.owner")}{" "}
            <Link to="/" className="font-semibold text-blue-700 underline-offset-2 hover:underline">{t("discoverPage.ownerLink")}</Link>
          </p>
          <nav aria-label={t("supportPage.policies")} className="flex flex-wrap gap-x-6 gap-y-2">
            <Link to="/terms" className="hover:text-gray-900">{t("supportPage.terms")}</Link>
            <Link to="/privacy" className="hover:text-gray-900">{t("supportPage.privacy")}</Link>
            <Link to="/support" className="hover:text-gray-900">{t("home.support")}</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

function Card({ item }: { item: DirectoryEntry }) {
  const { t, i18n } = useTranslation();
  const cover = marketplacePhotoUrl(item.coverPath);
  const logo = marketplacePhotoUrl(item.logoPath);
  return (
    <li data-testid="discover-card" className="relative flex flex-col overflow-hidden rounded-3xl border border-gray-200 bg-white transition-shadow focus-within:ring-2 focus-within:ring-blue-600 hover:shadow-lg">
      <div className="relative h-40 bg-gradient-to-br from-slate-900 via-blue-950 to-blue-700">
        {cover && <img src={cover} alt="" loading="lazy" className="h-full w-full object-cover" />}
        {item.offer && (
          <span className="absolute start-3 top-3 flex max-w-[85%] rounded-lg bg-orange-700 px-2 py-1 text-xs font-bold text-white">
            <span className="truncate" dir="auto">{item.offer}</span>
          </span>
        )}
      </div>
      <div className="relative flex flex-1 flex-col px-5 pb-5 pt-9">
        <div aria-hidden="true" className="absolute -top-7 start-5 flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl border-4 border-white bg-white shadow">
          {logo ? <img src={logo} alt="" loading="lazy" className="h-full w-full object-cover" /> : <span className="text-lg font-bold text-blue-800">{item.name.trim().slice(0, 1).toUpperCase()}</span>}
        </div>
        <h2 className="break-words text-lg font-semibold" dir="auto">
          <Link to={`/go/${item.handle}?s=discover`} className="after:absolute after:inset-0 focus:outline-none">{item.name}</Link>
        </h2>
        {item.headline && <p className="mt-0.5 line-clamp-2 text-[15px] text-gray-600" dir="auto">{item.headline}</p>}
        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-gray-600">
          {item.ratingAvg !== null && (
            <span className="font-semibold text-gray-900">
              <span aria-hidden="true" className="text-amber-500">★</span>{" "}
              <span className="sr-only">{t("businessPage.rating", { average: item.ratingAvg.toFixed(1), count: item.ratingCount })}</span>
              <span aria-hidden="true">{item.ratingAvg.toFixed(1)} ({item.ratingCount})</span>
            </span>
          )}
          <span>{t(item.kind === "gym" ? "businessPage.kinds.gym" : "businessPage.kinds.trainer")}</span>
          {item.city && <span className="inline-flex items-center gap-1"><FiMapPin className="h-4 w-4" aria-hidden="true" /><span dir="auto">{item.city}</span></span>}
          {item.offersOnline && <span>{t("businessPage.online")}</span>}
        </p>
        {item.priceFrom !== null && item.currency && (
          <p className="mt-auto pt-3 text-sm font-semibold text-gray-900">{t("businessPage.plans.from", { price: pagePrice(item.priceFrom, item.currency, i18n.language) })}</p>
        )}
      </div>
    </li>
  );
}
