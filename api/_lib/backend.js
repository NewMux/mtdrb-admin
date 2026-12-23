// What the functions here need of the project's settings. The key is the public one the
// website itself uses, so they can read nothing a visitor could not.

/** The website's own address: links and previews carry it even on a preview deployment. */
export const siteAddress = () => `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL || "mtdrb.net"}`;

export const photosAddress = () => `${process.env.VITE_SUPABASE_URL}/storage/v1/object/public/marketplace-media`;

/** MTDRB Go's number in the App Store, from the address the website links to; null before it is there. */
export const appStoreId = () => /\/id(\d{6,12})\b/.exec(process.env.VITE_APP_STORE_URL ?? "")?.[1] ?? null;

/** Calls a database function as a visitor. */
export async function askDatabase(name, args = {}) {
  const res = await fetch(`${process.env.VITE_SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: { apikey: process.env.VITE_SUPABASE_ANON_KEY ?? "", "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`${name} answered ${res.status}`);
  return res.json();
}
