// The built index.html, for the functions here that answer with it, and how they answer.

import { readFile } from "node:fs/promises";
import { join } from "node:path";

let builtShell = null;

/** The built index.html: packed with the function (vercel.json, includeFiles), so its scripts are this release's. */
export async function readShell(request) {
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

export const htmlAnswer = (body, status, cache) =>
  new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": cache } });
