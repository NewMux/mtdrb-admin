// The words around a business's page (/go/<name>) that a browser never shows but WhatsApp,
// Instagram and search engines read: its name, photo and description in the document itself,
// and the page's data, so it opens without asking the database again. Pure functions, used by
// api/go.js and api/sitemap.js; tested in pageHtml.test.js against the real index.html.

const WORDS = {
  en: { gym: "Gym", trainer: "Personal trainer", about: "Prices, classes and how to join.", coach: "Packages, prices and how to start.", gone: "This page isn't here" },
  ar: { gym: "نادٍ رياضي", trainer: "مدرب شخصي", about: "الأسعار والحصص وطريقة الانضمام.", coach: "الباقات والأسعار وكيف تبدأ.", gone: "هذه الصفحة غير موجودة" },
};

const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (text) => String(text ?? "").replace(/[&<>"']/g, (c) => ENTITIES[c]);

/** JSON that can sit inside a <script>: nothing in it can end the tag. */
export const scriptJson = (value) =>
  JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

const oneLine = (text, max) => {
  const line = String(text ?? "").replace(/\s+/g, " ").trim();
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`;
};

// Every replacement goes in through a function: a "$&" in a business's own text is only text.
function meta(html, kind, name, content) {
  const tag = new RegExp(`[ \\t]*<meta\\s+${kind}="${name}"\\s+content="[^"]*"\\s*/?>\\n?`);
  if (content === null) return html.replace(tag, "");
  const line = `    <meta ${kind}="${name}" content="${escapeHtml(content)}" />\n`;
  return tag.test(html) ? html.replace(tag, () => line) : html.replace(/[ \t]*<\/head>/, () => `${line}  </head>`);
}
const title = (html, text) => html.replace(/<title>[\s\S]*?<\/title>/, () => `<title>${escapeHtml(text)}</title>`);
const inHead = (html, line) => html.replace(/[ \t]*<\/head>/, () => `    ${line}\n  </head>`);
const inBody = (html, block) => html.replace(/[ \t]*<\/body>/, () => `    ${block}\n  </body>`);

/** MTDRB's own description and structured data say nothing about this business. */
const withoutOwn = (html) => html.replace(/[ \t]*<script type="application\/ld\+json">[\s\S]*?<\/script>\n?/g, "");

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
 * opens the page too), `site` the website's address and `photos` where the photos are served.
 */
export function pageHtml(shell, page, { handle, site, photos }) {
  const words = WORDS[/[\u0600-\u06FF]/.test(`${page.name} ${page.headline ?? ""}`) ? "ar" : "en"];
  const address = `${site}/go/${page.handle}`;
  const heading = oneLine([page.name, words[page.kind === "trainer" ? "trainer" : "gym"], page.city].filter(Boolean).join(" · "), 90);
  const about = oneLine(page.headline || page.bio || words[page.kind === "trainer" ? "coach" : "about"], 200);
  const photo = page.cover_path || page.logo_path;
  const image = photo ? `${photos}/${photo.split("/").map(encodeURIComponent).join("/")}` : null;

  let html = withoutOwn(shell);
  html = title(html, heading);
  html = meta(html, "name", "description", about);
  html = meta(html, "name", "robots", page.listed ? "index, follow" : "noindex, nofollow");
  html = meta(html, "property", "og:type", "website");
  html = meta(html, "property", "og:site_name", "MTDRB");
  html = meta(html, "property", "og:url", address);
  html = meta(html, "property", "og:title", heading);
  html = meta(html, "property", "og:description", about);
  html = meta(html, "property", "og:image", image);
  html = meta(html, "property", "og:image:alt", image && page.name);
  html = meta(html, "name", "twitter:card", image && page.cover_path ? "summary_large_image" : "summary");
  html = meta(html, "name", "twitter:title", heading);
  html = meta(html, "name", "twitter:description", about);
  html = meta(html, "name", "twitter:image", image);
  html = meta(html, "name", "twitter:image:alt", image && page.name);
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
