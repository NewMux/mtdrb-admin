// mtdrb.net/j/<code>, before the browser runs any of the website: the same index.html saying
// who the invite is from, for the preview WhatsApp and Messages draw when it is sent. The page
// itself (src/pages/Invite.tsx) asks the database again. Nothing here counts as opening it, no
// member is ever named, and no search engine keeps it. DEPLOYMENT.md, "Invites and friends".

import { appStoreId, askDatabase, photosAddress, siteAddress } from "./_lib/backend.js";
import { goneInviteHtml, inviteHtml } from "./_lib/inviteHtml.js";
import { htmlAnswer, readShell } from "./_lib/shell.js";

export async function answer(request) {
  const code = (new URL(request.url).searchParams.get("code") ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const shell = await readShell(request);
  if (!/^[A-Z2-9]{8}$/.test(code)) return htmlAnswer(goneInviteHtml(shell), 404, "public, max-age=0, s-maxage=300");
  let invite;
  try {
    invite = await askDatabase("invite_open", { p_code: code, p_count: false });
  } catch (err) {
    console.error("join:", err instanceof Error ? err.message : err);
    return htmlAnswer(shell, 200, "no-store");
  }
  if (!invite) return htmlAnswer(goneInviteHtml(shell), 404, "no-store");
  // Not kept: an invite can be used, switched off or replaced at any moment.
  return htmlAnswer(inviteHtml(shell, invite, { code, site: siteAddress(), photos: photosAddress(), appId: appStoreId() }), 200, "private, no-store");
}

export default { fetch: answer };
