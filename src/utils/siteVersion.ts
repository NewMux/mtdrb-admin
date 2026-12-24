// Every build of the site writes when it was made into index.html (vite.config.ts), as
// "2026.12.24.1530". Problem reports name it, and a tab left open can tell that a newer one is out.

const NAME = "site-version";

/** The version this tab runs, or null on a developer's own server. */
export const siteVersion = (): string | null =>
  document.querySelector<HTMLMetaElement>(`meta[name="${NAME}"]`)?.content ?? null;

/** Loads the page again when a newer version is out. False when this is the newest, or the site cannot be reached. */
export async function bringUpToDate(): Promise<boolean> {
  const mine = siteVersion();
  if (!mine) return false;
  const page = await fetch("/index.html", { cache: "no-store" }).then((r) => r.text()).catch(() => "");
  const served = new RegExp(`name="${NAME}" content="([\\d.]+)"`).exec(page)?.[1];
  if (!served || served === mine) return false;
  window.location.reload();
  return true;
}
