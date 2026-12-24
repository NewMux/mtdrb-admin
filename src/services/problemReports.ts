// MTDRB hears when its website breaks: what failed, the page, the version, the browser and the
// language, with everything taken out that could be somebody's (src/utils/problemReport.ts). It is
// sent with the public key only, never the person's session, and each problem once a day from one
// browser. The owner reads them under App problems (DEPLOYMENT.md, "App problems").
import i18n from "../i18n";
import { recall, remember } from "../utils/browserStore";
import { callName, cleanMessage, cleanPlace, cleanStack, describeThrown, problemPrint, serverFault, systemName, type ProblemKind } from "../utils/problemReport";
import { siteVersion } from "../utils/siteVersion";

const STORE = "mtdrb.problems";
/** Different problems one browser tells about in a day. */
const MOST = 20;

const address = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();

let sent = { day: "", prints: [] as string[] };

/** True the first time today. Kept in the browser, so that a reload does not tell it again. */
function firstToday(print: string): boolean {
  const day = new Date().toISOString().slice(0, 10);
  try {
    const kept = JSON.parse(recall(STORE) ?? "null") as typeof sent | null;
    if (kept?.day === day && Array.isArray(kept.prints)) sent = kept;
  } catch {
    // Not ours to read: what this tab remembers has to do.
  }
  if (sent.day !== day) sent = { day, prints: [] };
  if (sent.prints.includes(print) || sent.prints.length >= MOST) return false;
  sent = { day, prints: [...sent.prints, print] };
  remember(STORE, JSON.stringify(sent));
  return true;
}

export function sendProblem(kind: ProblemKind, message: string, stack: string | null = null): void {
  const screen = cleanPlace(window.location.pathname);
  // A developer's own copy, the demo and the tests tell nobody.
  if (import.meta.env.DEV || !address || !key || !firstToday(problemPrint(message, screen))) return;
  void fetch(`${address}/rest/v1/rpc/app_problem_report`, {
    method: "POST",
    keepalive: true,
    credentials: "omit",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify({
      p_reports: [
        {
          app: "web", kind, message, screen, stack,
          version: siteVersion(),
          system: systemName(navigator.userAgent, navigator.maxTouchPoints),
          language: i18n.language?.startsWith("ar") ? "ar" : "en",
        },
      ],
    }),
  }).catch(() => undefined);
}

/** Something thrown in the browser. */
export function reportThrown(thrown: unknown, kind: ProblemKind = "error", componentStack?: string): void {
  const said = describeThrown(thrown);
  if (said) sendProblem(kind, said.message, [said.stack, cleanStack(componentStack)].filter(Boolean).join("\n").slice(0, 2000) || null);
}

/** The fetch our Supabase client uses: it looks at each answer that is not a good one, and hands it on untouched. */
export const watchedFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  if (!response.ok) {
    const request = input instanceof Request ? input : null;
    const call = callName(request?.url ?? String(input), init?.method ?? request?.method);
    const copy = response.clone();
    if (call) {
      void copy
        .json()
        .catch(() => null)
        .then((answer: unknown) => {
          const fault = serverFault(response.status, answer);
          if (fault) sendProblem("error", cleanMessage(`${call}: ${fault}`));
        });
    }
  }
  return response;
};
