// mtdrb.net/go/<name>, before the browser runs any of the website: the same index.html with
// the business's name, photo and description in it, for link previews in WhatsApp and Instagram
// and for search engines, and with the page's data, so it opens at once. Vercel only
// (vercel.json sends the address here); anywhere else, and whenever something fails here,
// the plain index.html does the same more slowly. DEPLOYMENT.md, "Public pages".

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { askDatabase, photosAddress, siteAddress } from "./_lib/backend.js";
import { goneHtml, pageHtml } from "./_lib/pageHtml.js";

let builtShell = null;

/** The built index.html: packed with this function (vercel.json, includeFiles), so its scripts are this release's. */
async function readShell(request) {
  if (builtShell) return builtShell;
  try {
    builtShell = await readFile(join(process.cwd(), "dist", "index.html"), "utf8");
    return builtShell;
  } catch {
    // Not packed: ask the website for it, every time, because it changes with each release.
    const res = await fetch(new URL("/index.html", request.url), { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`index.html answered ${res.status}`);
    return res.text();
  }
}

const html = (body, status, cache) =>
  new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": cache } });

export async function answer(request) {
  const handle = (new URL(request.url).searchParams.get("handle") ?? "").trim().toLowerCase();
  const shell = await readShell(request);
  if (!/^[a-z0-9-]{3,30}$/.test(handle)) return html(goneHtml(shell), 404, "public, max-age=0, s-maxage=300");
  let page;
  try {
    page = await askDatabase("public_page", { p_handle: handle });
  } catch (err) {
    console.error("go:", err instanceof Error ? err.message : err);
    // The browser asks again by itself, and says so if that fails too.
    return html(shell, 200, "no-store");
  }
  if (!page) return html(goneHtml(shell), 404, "public, max-age=0, s-maxage=60");
  // Short, because a business that switches its page off means now.
  return html(pageHtml(shell, page, { handle, site: siteAddress(), photos: photosAddress() }), 200, "public, max-age=0, s-maxage=60, stale-while-revalidate=300");
}

export default { fetch: answer };
