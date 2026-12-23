// The one address behind every code, mtdrb.net/j/<code>: a member's own code, a business's
// link for the people it already has, a community's code and a friend's. It opens MTDRB Go
// when that is on the phone, and goes on in the browser when it is not. What a code is and
// what it does are the database's (supabase/migrations/20270122090000_invites_and_friends.sql).

/** A code as the database reads it: letters and digits only. A whole link can be pasted too. */
export const tidyCode = (typed: string): string =>
  typed.replace(/^.*\/j\//i, "").replace(/[?#].*$/, "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 24);

/** The code as people read it out: ABCD-EFGH. */
export function readCode(code: string): string {
  const tidy = tidyCode(code);
  return tidy.length === 8 ? `${tidy.slice(0, 4)}-${tidy.slice(4)}` : tidy;
}

export const invitePath = (code: string): string => `/j/${readCode(code)}`;
/** The invite's address on this website. */
export const inviteLink = (code: string): string => `${window.location.origin}${invitePath(code)}`;
/** The same for reading and typing: mtdrb.net/j/ABCD-EFGH */
export const shortInviteLink = (code: string): string => inviteLink(code).replace(/^https?:\/\/(www\.)?/, "");
/** The same invite inside MTDRB Go, for a phone that has it. */
export const appInviteLink = (code: string): string => `mtdrbgo://j/${readCode(code)}`;

/** Only these can have MTDRB Go. An iPad says it is a Mac, but no Mac has a touch screen. */
export const isAppleMobile = (nav: Pick<Navigator, "userAgent" | "maxTouchPoints"> = navigator): boolean =>
  /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1);

// --- An invite somebody is in the middle of ---------------------------------------------
//
// Signing in can leave the page (an emailed link, the reset of a password), so the code waits
// in this browser for a day and /me and /welcome come back to it. It is only a way back: the
// page says which account is signed in and asks before it connects anything, because the next
// person on a shared computer may be somebody else. An account made for an invite carries its
// code itself (user_metadata.invite_code), so it can be confirmed on another device and is
// finished without asking again.

const KEY = "mtdrb.invite";
const KEEP_MS = 86_400_000;
/** Dealt with in this tab: the account's own copy may take a moment to go. */
const done = new Set<string>();

export function keepInvite(code: string, now: number = Date.now()): void {
  const tidy = tidyCode(code);
  if (!tidy) return;
  done.delete(tidy);
  try {
    localStorage.setItem(KEY, JSON.stringify({ code: tidy, at: now }));
  } catch {
    // No storage: signing in on this page still works.
  }
}

function kept(now: number): string | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as { code?: unknown; at?: unknown } | null;
    if (typeof saved?.code !== "string" || typeof saved.at !== "number") return null;
    return now - saved.at < KEEP_MS && now >= saved.at ? tidyCode(saved.code) || null : null;
  } catch {
    return null;
  }
}

type Account = { user_metadata?: Record<string, unknown> } | null | undefined;

/** The code this account was made with, until it was dealt with. */
export function codeOfAccount(user: Account): string | null {
  const code = user?.user_metadata?.invite_code;
  const tidy = typeof code === "string" ? tidyCode(code) : "";
  return tidy && !done.has(tidy) ? tidy : null;
}

/** The invite to go back to, or null. */
export function waitingInvite(user: Account, now: number = Date.now()): string | null {
  const own = codeOfAccount(user);
  if (own) return own;
  const code = kept(now);
  return code && !done.has(code) ? code : null;
}

/** Used, refused or not wanted: nothing goes back to it. */
export function dropInvite(code: string): void {
  done.add(tidyCode(code));
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing was kept either
  }
}
