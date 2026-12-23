import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FaApple } from "react-icons/fa";
import { FiCheck, FiCopy, FiGift, FiUsers } from "react-icons/fi";
import { marketplacePhotoUrl } from "../api/customers";
import { acceptInvite, inviteErrorKey, isFinal, openInvite, type Invite, type InviteErrorKey, type InviteResult } from "../api/invites";
import { BrandMark } from "../components/BrandMark";
import LanguageSwitcher from "../components/LanguageSwitcher";
import AskForm from "../components/invite/AskForm";
import SignUpForm from "../components/invite/SignUpForm";
import { card, field, label, link, primary, problem, secondary } from "../components/invite/styles";
import { todayIso } from "../components/members/goalFormat";
import { APP_STORE_URL } from "../config/runtimeConfig";
import { useAuth } from "../contexts/AuthContext";
import { usePageMeta } from "../hooks/usePageMeta";
import { useRTL } from "../hooks/useRTL";
import { supabase } from "../supabaseClient";
import { firstVisitToday } from "../utils/businessPage";
import { customerAreaRedirect } from "../utils/customerArea";
import { appInviteLink, codeOfAccount, dropInvite, invitePath, isAppleMobile, keepInvite, readCode, tidyCode } from "../utils/inviteLink";

// mtdrb.net/j/<code>: what every invite opens. A gym's or trainer's own code for one member,
// its link for everyone it already has, a community's code and a friend's. On an iPhone the
// app comes first; everywhere else, an Android phone included, it goes on here: make an
// account or sign in, and the invite does its work. /j without a code asks for one. Light
// only and never listed by search engines. api/join.js serves the same page with a preview.

export default function InvitePage() {
  const { code: param = "" } = useParams();
  const code = tidyCode(param);
  const { t } = useTranslation();
  const { direction } = useRTL();
  usePageMeta(`${t("invite.pageTitle")} · MTDRB`, { index: false });
  return (
    <div className="flex min-h-screen flex-col bg-gray-50 text-gray-900 antialiased" dir={direction}>
      <header className="mx-auto flex w-full max-w-md items-center justify-between px-5 py-3">
        <Link to="/" aria-label={t("supportPage.home")}><BrandMark className="text-[17px]" /></Link>
        <LanguageSwitcher forceLight />
      </header>
      <main className="mx-auto w-full max-w-md flex-1 px-5 pb-16 pt-2">
        {code ? <OpenInvite key={code} code={code} /> : <TypeCode title={t("invite.type.title")} body={t("invite.type.body")} />}
      </main>
    </div>
  );
}

/** Signed in or not, and whether with a login that runs a business: those have no customer area on the web. */
type Account = { email: string; work: boolean } | null;
type View =
  | { step: "loading" }
  | { step: "error" }
  | { step: "unknown" }
  | { step: "invite"; invite: Invite; account: Account }
  | { step: "ask"; invite: Invite; account: Account }
  | { step: "done"; invite: Invite; result: InviteResult };

function OpenInvite({ code }: { code: string }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { user, isLoading } = useAuth();
  const userId = user?.id ?? null;
  const [ready, setReady] = useState(!isLoading);
  const [view, setView] = useState<View>({ step: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<InviteErrorKey | null>(null);
  const [inBrowser, setInBrowser] = useState(() => !isAppleMobile());
  const apple = isAppleMobile();

  // The first answer only: moving between pages checks the account again.
  useEffect(() => {
    if (!isLoading) setReady(true);
  }, [isLoading]);

  useEffect(() => {
    if (!ready) return;
    let live = true;
    const load = async () => {
      setView({ step: "loading" });
      setRefused(null);
      const [invite, access, platform] = await Promise.all([
        openInvite(code, firstVisitToday(`j-${code}`, todayIso())),
        userId ? supabase.rpc("my_staff_access") : null,
        userId ? supabase.rpc("platform_admin_status") : null,
      ]);
      if (access?.error) throw new Error(access.error.message);
      if (platform?.error) throw new Error(platform.error.message);
      if (!live) return;
      const account = userId ? { email: user?.email ?? "", work: customerAreaRedirect(access?.data, platform?.data) !== null } : null;
      setView(invite ? { step: "invite", invite, account } : { step: "unknown" });
    };
    load().catch(() => {
      if (live) setView({ step: "error" });
    });
    return () => {
      live = false;
    };
    // The account's own changes (its name, its waiting code) are no reason to ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, ready, userId, attempt]);

  /** Dealt with, whichever way: /me and /welcome stop coming back here. */
  const settle = useCallback(() => {
    dropInvite(code);
    if (user?.user_metadata?.invite_code) void supabase.auth.updateUser({ data: { invite_code: null } }).then(undefined, () => undefined);
  }, [code, user]);

  const finish = async (invite: Invite, account: Account) => {
    setBusy(true);
    setRefused(null);
    try {
      const result = await acceptInvite(code);
      if (result.result === "unmatched") setView({ step: "ask", invite, account });
      else {
        settle();
        setView({ step: "done", invite, result });
      }
    } catch (err) {
      const key = inviteErrorKey(err);
      if (isFinal(key)) settle();
      setRefused(key);
    } finally {
      setBusy(false);
    }
  };

  // An account made for this invite asked for it when it signed up: it goes through on its own.
  const own = codeOfAccount(user) === code;
  const started = useRef(false);
  useEffect(() => {
    if (view.step === "unknown" && userId) settle();
    if (view.step !== "invite" || !view.account || view.account.work) return;
    if (view.invite.state !== "open") settle();
    else if (own && !started.current && view.invite.kind !== "community") {
      started.current = true;
      void finish(view.invite, view.account);
    }
    // Once for each answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  if (view.step === "loading") return <p role="status" className="py-24 text-center text-gray-600">{t("invite.loading")}</p>;
  if (view.step === "error") {
    return (
      <div role="alert" className="py-24 text-center">
        <h1 className="text-2xl font-bold tracking-tight">{t("invite.error.title")}</h1>
        <p className="mt-2 text-[15px] text-gray-600">{t("invite.error.body")}</p>
        <button type="button" className={`mt-6 ${primary} !w-auto`} onClick={() => setAttempt((n) => n + 1)}>{t("common.retry")}</button>
      </div>
    );
  }
  if (view.step === "unknown") return <TypeCode title={t("invite.unknown.title")} body={t("invite.unknown.body")} />;

  const { invite } = view;
  const name = invite.name;
  const words = { name, count: invite.days };
  const myAccount = (to = "/me/memberships") => <Link to={to} className={primary}>{t("invite.done.account")}</Link>;
  const inApp = apple && <a href={appInviteLink(code)} className={secondary}>{t("invite.app.open")}</a>;

  if (view.step === "done") {
    const { result } = view;
    const until = result.until ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "long" }).format(new Date(result.until)) : "";
    const friend = invite.kind === "friend";
    const said = result.result === "already" || result.result === "joined" ? "connected" : result.result;
    return (
      <Frame invite={invite} done={said !== "asked"}>
        <div role="status" data-testid="invite-done">
          <h1 className="text-2xl font-bold tracking-tight">{t(`invite.done.${said}.title`, { name: result.name || name, count: result.days })}</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-gray-600">{t(`invite.done.${said}.body`, { name: result.name || name, date: until })}</p>
        </div>
        <div className="mt-6 space-y-3">
          {myAccount(friend ? (result.result === "saved" ? "/me/account" : "/me") : undefined)}
          {inApp}
          {apple && <p className="text-xs leading-relaxed text-gray-600">{t("invite.app.same", { email: user?.email ?? "" })}</p>}
        </div>
      </Frame>
    );
  }

  if (view.step === "ask") {
    const meta = (user?.user_metadata ?? {}) as { first_name?: unknown; last_name?: unknown };
    return (
      <Frame invite={invite}>
        <AskForm
          code={code} name={name} email={view.account?.email ?? ""}
          first={typeof meta.first_name === "string" ? meta.first_name : ""} last={typeof meta.last_name === "string" ? meta.last_name : ""}
          onDone={(result) => { settle(); setView({ step: "done", invite, result }); }}
          onRefused={(key) => { if (isFinal(key)) settle(); }}
        />
      </Frame>
    );
  }

  const { account } = view;
  // Not open to this person, or not any more.
  if (invite.state !== "open" || (refused && isFinal(refused))) {
    const connected = invite.state === "yours" && invite.kind !== "community";
    return (
      <Frame invite={invite} done={connected}>
        {refused && isFinal(refused) ? (
          <div role="alert">
            <h1 className="text-2xl font-bold tracking-tight">{t("invite.refused")}</h1>
            <p className="mt-2 text-[15px] leading-relaxed text-gray-600">{t(`invite.errors.${refused}`)}</p>
          </div>
        ) : (
          <div data-testid="invite-state">
            <h1 className="text-2xl font-bold tracking-tight">{t(`invite.states.${invite.kind}.${invite.state}.title`, words)}</h1>
            <p className="mt-2 text-[15px] leading-relaxed text-gray-600">{t(`invite.states.${invite.kind}.${invite.state}.body`, words)}</p>
          </div>
        )}
        <div className="mt-6 space-y-3">
          {account && !account.work && myAccount(invite.kind === "friend" ? "/me/account" : undefined)}
          {!account && <Link to="/login" state={{ from: { pathname: "/me/memberships" } }} className={secondary}>{t("invite.signIn")}</Link>}
          {inApp}
        </div>
      </Frame>
    );
  }

  const heading = (
    <>
      <h1 className="text-2xl font-bold tracking-tight">{t(`invite.open.${invite.kind}.title`, words)}</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-gray-600">
        {t(invite.kind === "member" || invite.kind === "business" ? `invite.open.${invite.kind}.${invite.businessKind}` : `invite.open.${invite.kind}.body`, words)}
      </p>
      {invite.kind === "community" && (
        <p className="mt-2 text-sm font-medium text-gray-700">
          {[invite.city, t("invite.open.community.people", { count: invite.members })].filter(Boolean).join(" · ")}
        </p>
      )}
    </>
  );

  // Signed in with a login that runs a business.
  if (account?.work) {
    return (
      <Frame invite={invite}>
        {heading}
        <p className="mt-5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm leading-relaxed text-amber-900" data-testid="invite-work">{t("invite.work", { email: account.email })}</p>
        <div className="mt-5 space-y-3">
          {apple && <a href={appInviteLink(code)} className={primary}>{t("invite.app.open")}</a>}
          <button type="button" className={apple ? secondary : primary} onClick={() => void switchAccount()}>{t("invite.another")}</button>
        </div>
      </Frame>
    );
  }

  async function switchAccount() {
    keepInvite(code);
    await supabase.auth.signOut({ scope: "local" });
    // A clean start: whatever the page knew was about the account that left.
    window.location.assign(invitePath(code));
  }

  // Communities are only in the app.
  if (invite.kind === "community") {
    return (
      <Frame invite={invite}>
        {heading}
        <div className="mt-6">{apple ? <AppButtons code={code} /> : <p className="text-sm leading-relaxed text-gray-700">{t("invite.open.community.phone")}</p>}</div>
        <CodeLine code={code} />
      </Frame>
    );
  }

  if (account) {
    return (
      <Frame invite={invite}>
        {heading}
        <div className="mt-6 space-y-3">
          <button type="button" className={primary} disabled={busy} onClick={() => void finish(invite, account)}>
            {t(busy ? "invite.connecting" : invite.kind === "friend" ? "invite.start" : "invite.connect", words)}
          </button>
          {refused && <p role="alert" className={problem}>{t(`invite.errors.${refused}`)}</p>}
          <p className="text-sm text-gray-600">
            {t("invite.signedIn", { email: account.email })}{" "}
            <button type="button" className={link} onClick={() => void switchAccount()}>{t("invite.another")}</button>
          </p>
          <button type="button" className={link} onClick={() => { settle(); navigate("/me"); }}>{t("invite.notNow")}</button>
        </div>
      </Frame>
    );
  }

  return (
    <Frame invite={invite}>
      {heading}
      {apple && (
        <div className="mt-6 space-y-3">
          <AppButtons code={code} />
          <CodeLine code={code} />
          {!inBrowser && <button type="button" className={`${link} mt-2`} onClick={() => setInBrowser(true)}>{t("invite.browser")}</button>}
        </div>
      )}
      {inBrowser && (
        <div className="mt-6 border-t border-gray-200 pt-6">
          <SignUpForm code={code} emailHint={invite.kind === "business" ? t("invite.signUp.emailHint", { name }) : undefined} />
        </div>
      )}
      {!apple && <CodeLine code={code} />}
    </Frame>
  );
}

/** Who the invite is from, above what it says. */
function Frame({ invite, done = false, children }: { invite: Invite; done?: boolean; children: ReactNode }) {
  const cover = marketplacePhotoUrl(invite.coverPath);
  const logo = marketplacePhotoUrl(invite.logoPath);
  const Icon = invite.kind === "friend" ? FiGift : invite.kind === "community" ? FiUsers : null;
  return (
    <div className="overflow-hidden rounded-3xl border border-gray-200 bg-white text-start">
      <div className="h-28 bg-gradient-to-br from-slate-900 via-blue-950 to-blue-700">
        {cover && <img src={cover} alt="" className="h-full w-full object-cover" />}
      </div>
      <div className="px-6 pb-6">
        <span className="relative -mt-10 mb-4 flex h-20 w-20 items-center justify-center rounded-2xl border-4 border-white bg-blue-50 text-3xl font-bold text-blue-700 shadow-sm">
          {logo ? <img src={logo} alt="" className="h-full w-full rounded-xl object-cover" /> : Icon ? <Icon className="h-8 w-8" aria-hidden="true" /> : <span aria-hidden="true">{[...invite.name.trim()][0] ?? "M"}</span>}
          {done && (
            <span className="absolute -bottom-2 -end-2 flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-green-700 text-white">
              <FiCheck className="h-4 w-4" aria-hidden="true" />
            </span>
          )}
        </span>
        {children}
      </div>
    </div>
  );
}

function AppButtons({ code }: { code: string }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      {APP_STORE_URL && (
        <a href={APP_STORE_URL} className={primary}>
          <FaApple className="h-5 w-5" aria-hidden="true" />
          {t("invite.app.get")}
        </a>
      )}
      <a href={appInviteLink(code)} className={APP_STORE_URL ? secondary : primary}>{t("invite.app.open")}</a>
      <p className="text-xs leading-relaxed text-gray-600">{t(APP_STORE_URL ? "invite.app.steps" : "invite.app.installed")}</p>
    </div>
  );
}

/** The code itself, for typing it in the app. No Android phone has the app. */
function CodeLine({ code }: { code: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  if (/Android/i.test(navigator.userAgent)) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(readCode(code));
      setCopied(true);
    } catch {
      // Not allowed here: the code is on the screen.
    }
  };
  return (
    <div className="mt-6 flex items-center justify-between gap-3 rounded-2xl bg-gray-50 p-4">
      <div>
        <p className="text-xs text-gray-600">{t("invite.code.label")}</p>
        <p className="font-mono text-lg font-semibold tracking-widest" dir="ltr" data-testid="invite-code">{readCode(code)}</p>
      </div>
      <button type="button" onClick={() => void copy()} className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-gray-300 bg-white px-4 text-sm font-medium text-gray-900 hover:bg-gray-50">
        <FiCopy className="h-4 w-4" aria-hidden="true" />
        <span role="status">{t(copied ? "invite.code.copied" : "invite.code.copy")}</span>
      </button>
    </div>
  );
}

function TypeCode({ title, body }: { title: string; body: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [typed, setTyped] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (tidyCode(typed)) navigate(invitePath(typed));
  };
  return (
    <div className={`${card} mt-4`}>
      <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-gray-600">{body}</p>
      <form onSubmit={submit} className="mt-5">
        <label htmlFor="invite-typed" className={label}>{t("invite.type.label")}</label>
        <input
          id="invite-typed" className={`${field} font-mono tracking-widest rtl:text-right`} dir="ltr" autoComplete="off" autoCapitalize="characters" spellCheck={false}
          maxLength={120} placeholder="ABCD-EFGH" value={typed} onChange={(e) => setTyped(e.target.value)}
        />
        <button type="submit" disabled={!tidyCode(typed)} className={`mt-4 ${primary} disabled:bg-gray-500`}>{t("invite.type.button")}</button>
      </form>
    </div>
  );
}
