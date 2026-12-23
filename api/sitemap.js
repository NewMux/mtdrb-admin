// mtdrb.net/sitemap.xml: the website's own pages and those of every listed gym and trainer.

import { askDatabase, siteAddress } from "./_lib/backend.js";
import { sitemapXml } from "./_lib/pageHtml.js";

export async function answer() {
  let pages = [];
  let cache = "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400";
  try {
    pages = await askDatabase("page_handles");
  } catch (err) {
    console.error("sitemap:", err instanceof Error ? err.message : err);
    cache = "no-store";
  }
  return new Response(sitemapXml(siteAddress(), Array.isArray(pages) ? pages : []), {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": cache },
  });
}

export default { fetch: answer };
