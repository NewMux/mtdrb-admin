// The words around a business's page (/go/<name>) that a browser never shows but WhatsApp,
// Instagram and search engines read: its name, photo and description in the document itself,
// and the page's data, so it opens without asking the database again. Pure functions, used by
// api/go.js and api/sitemap.js; tested in pageHtml.test.js against the real index.html.

import { appBanner, card, escapeHtml, inBody, inHead, languageOf, meta, oneLine, photoAddress, scriptJson, title, withoutOwn } from "./document.js";

const WORDS = {
  en: { gym: "Gym", trainer: "Personal trainer", about: "Prices, classes and how to join.", coach: "Packages, prices and how to start.", gone: "This page isn't here" },
  ar: { gym: "نادٍ رياضي", trainer: "مدرب شخصي", about: "الأسعار والحصص وطريقة الانضمام.", coach: "الباقات والأسعار وكيف تبدأ.", gone: "هذه الصفحة غير موجودة" },
};

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** What search engines read about the business (schema.org). */
export function structuredData(page, address, image) {
  const places = Array.isArray(page.locations) ? page.locations : [];
  const only = places.length === 1 ? places[0] : null;
  const hours = DAYS.flatMap((day) => {
    const h = only?.hours?.[day.toLowerCase()];
    return h ? [{ "@type": "OpeningHoursSpecification", dayOfWeek: day, opens: h.open, closes: h.close }] : [];
  });
  const data = {
    "@context": "https://schema.org",
    "@type": page.kind === "trainer" ? "ProfessionalService" : "ExerciseGym",
    name: page.name,
    url: address,
    description: page.headline || page.bio || undefined,
    image: image || undefined,
    address: page.city || page.country_code || only?.address
      ? { "@type": "PostalAddress", streetAddress: only?.address || undefined, addressLocality: page.city || undefined, addressCountry: page.country_code || undefined }
      : undefined,
    openingHoursSpecification: hours.length ? hours : undefined,
    sameAs: page.instagram ? [`https://www.instagram.com/${page.instagram}/`] : undefined,
    // Published from three ratings up, by people who train there.
    aggregateRating: page.rating_avg != null && page.rating_count > 0
      ? { "@type": "AggregateRating", ratingValue: Number(page.rating_avg), ratingCount: Number(page.rating_count), bestRating: 5, worstRating: 1 }
      : undefined,
    makesOffer: (page.plans ?? []).slice(0, 20).map((p) => ({ "@type": "Offer", name: p.name, price: Number(p.price), priceCurrency: page.currency || undefined })),
  };
  return JSON.parse(JSON.stringify(data));
}

/**
 * index.html as this business's page. `handle` is the name that was asked for (an old one
 * opens the page too), `site` the website's address, `photos` where the photos are served and
 * `appId` MTDRB Go's number in the App Store, once it has one.
 */
export function pageHtml(shell, page, { handle, site, photos, appId = null }) {
  const words = WORDS[languageOf(`${page.name} ${page.headline ?? ""}`)];
  const address = `${site}/go/${page.handle}`;
  const about = oneLine(page.headline || page.bio || words[page.kind === "trainer" ? "coach" : "about"], 200);
  const image = photoAddress(photos, page.cover_path || page.logo_path);

  let html = card(withoutOwn(shell), {
    heading: oneLine([page.name, words[page.kind === "trainer" ? "trainer" : "gym"], page.city].filter(Boolean).join(" · "), 90),
    about, address, image,
    alt: page.name,
    wide: Boolean(page.cover_path),
    listed: page.listed,
  });
  html = appBanner(html, appId, `go/${page.handle}`);
  html = inHead(html, `<link rel="canonical" href="${escapeHtml(address)}" />`);
  if (page.cover_path) html = inHead(html, `<link rel="preload" as="image" href="${escapeHtml(image)}" />`);
  html = inHead(html, `<script type="application/ld+json">${scriptJson(structuredData(page, address, image))}</script>`);
  // Read once by src/pages/BusinessPage.tsx.
  html = inBody(html, `<script type="application/json" id="mtdrb-page" data-handle="${escapeHtml(handle)}">${scriptJson(page)}</script>`);
  const plans = (page.plans ?? []).slice(0, 20).map((p) => `<li>${escapeHtml(p.name)}: ${escapeHtml([page.currency, p.price].filter((x) => x != null).join(" "))}</li>`);
  return inBody(html, `<noscript><h1>${escapeHtml(page.name)}</h1><p>${escapeHtml(about)}</p>${plans.length ? `<ul>${plans.join("")}</ul>` : ""}</noscript>`);
}

/** index.html for a name nobody has, or a page that is off. */
export function goneHtml(shell) {
  let html = title(withoutOwn(shell), `${WORDS.en.gone} · MTDRB`);
  html = meta(html, "name", "robots", "noindex, nofollow");
  html = meta(html, "property", "og:title", `${WORDS.en.gone} · MTDRB`);
  return meta(html, "name", "twitter:title", `${WORDS.en.gone} · MTDRB`);
}

/** The website's own pages, and every business's page that search engines may list. */
export function sitemapXml(site, pages) {
  const own = ["/", "/discover", "/support", "/terms", "/privacy"].map((path) => `  <url><loc>${escapeHtml(site + path)}</loc></url>`);
  const theirs = pages
    .filter((p) => /^[a-z0-9-]{3,30}$/.test(p?.handle ?? ""))
    .map((p) => {
      const day = /^\d{4}-\d{2}-\d{2}/.exec(String(p.updated_at ?? ""))?.[0];
      return `  <url><loc>${escapeHtml(`${site}/go/${p.handle}`)}</loc>${day ? `<lastmod>${day}</lastmod>` : ""}</url>`;
    });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...own, ...theirs].join("\n")}\n</urlset>\n`;
}
