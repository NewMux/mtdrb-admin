// mtdrb.net/go/<name>, before the browser runs any of the website: the same index.html with
// the business's name, photo and description in it, for link previews in WhatsApp and Instagram
// and for search engines, and with the page's data, so it opens at once. Vercel only
// (vercel.json sends the address here); anywhere else, and whenever something fails here,
// the plain index.html does the same more slowly. DEPLOYMENT.md, "Public pages".

import { appStoreId, askDatabase, photosAddress, siteAddress } from "./_lib/backend.js";
import { goneHtml, pageHtml } from "./_lib/pageHtml.js";
import { htmlAnswer, readShell } from "./_lib/shell.js";

export async function answer(request) {
  const handle = (new URL(request.url).searchParams.get("handle") ?? "").trim().toLowerCase();
  const shell = await readShell(request);
  if (!/^[a-z0-9-]{3,30}$/.test(handle)) return htmlAnswer(goneHtml(shell), 404, "public, max-age=0, s-maxage=300");
  let page;
  try {
    page = await askDatabase("public_page", { p_handle: handle });
  } catch (err) {
    console.error("go:", err instanceof Error ? err.message : err);
    // The browser asks again by itself, and says so if that fails too.
    return htmlAnswer(shell, 200, "no-store");
  }
  if (!page) return htmlAnswer(goneHtml(shell), 404, "public, max-age=0, s-maxage=60");
  const where = { handle, site: siteAddress(), photos: photosAddress(), appId: appStoreId() };
  // Short, because a business that switches its page off means now.
  return htmlAnswer(pageHtml(shell, page, where), 200, "public, max-age=0, s-maxage=60, stale-while-revalidate=300");
}

export default { fetch: answer };
