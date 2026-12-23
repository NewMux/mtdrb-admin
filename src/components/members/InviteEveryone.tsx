import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { FiCopy, FiDownload, FiPrinter, FiRefreshCw, FiSmartphone } from "react-icons/fi";
import { FaWhatsapp } from "react-icons/fa";
import { fetchBusinessInvite, renewBusinessInvite, saveBusinessInvite, type BusinessInvite } from "../../api/invites";
import { useGymConfig } from "../../contexts/gym-config-context";
import { useRemoteData } from "../../hooks/useRemoteData";
import { inviteLink, shortInviteLink } from "../../utils/inviteLink";
import { download, makePoster, qrImage } from "../../utils/pagePoster";
import { problemText } from "../../utils/problem";
import { formatNumber } from "./goalFormat";

const muted = "text-sm text-gray-600 dark:text-gray-400";
const button =
  "inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600";

/**
 * One link for everybody the business already has: they make an account with the address on
 * their record and are connected by themselves; anybody else asks, and staff choose who they
 * are in Requests. Closed it says how many use the app, open it has the link, a QR code and a
 * poster. `alwaysOpen` is for the set-up wizard.
 */
export default function InviteEveryone({ alwaysOpen = false, onShowRequests }: { alwaysOpen?: boolean; onShowRequests?: () => void }) {
  const { t, i18n } = useTranslation();
  const { name } = useGymConfig().config;
  const { data, error, refresh } = useRemoteData(fetchBusinessInvite, []);
  const [invite, setInvite] = useState<BusinessInvite | null>(null);
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  const open = alwaysOpen || opened;

  useEffect(() => {
    if (data) setInvite(data);
  }, [data]);
  const code = invite?.code;
  useEffect(() => {
    setQr(null);
    if (!code || !open) return;
    let live = true;
    qrImage(inviteLink(code)).then((image) => { if (live) setQr(image); }, () => undefined);
    return () => { live = false; };
  }, [code, open]);

  if (!invite) {
    if (!error) return alwaysOpen ? <Shell><p role="status" className={muted}>{t("common.loading")}</p></Shell> : null;
    return (
      <Shell>
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">{t("inviteAll.loadFailed")}</p>
        <button type="button" className="mt-2 text-sm text-sky-700 hover:underline dark:text-sky-400" onClick={refresh}>{t("common.retry")}</button>
      </Shell>
    );
  }
  // Nobody to invite yet: the page has other things to say first.
  if (invite.people === 0 && !alwaysOpen) return null;

  const link = inviteLink(invite.code);
  const run = async (action: () => Promise<BusinessInvite>, done: string) => {
    setBusy(true);
    try {
      setInvite(await action());
      toast.success(done);
    } catch (err) {
      toast.error(problemText(err, t("inviteAll.failed")));
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success(t("toasts.pageLinkCopied"));
    } catch {
      toast.error(t("toasts.pageLinkNotCopied"));
    }
  };
  const poster = async () => {
    setBusy(true);
    try {
      const file = await makePoster({
        name: name || shortInviteLink(invite.code), headline: null, link, shortLink: shortInviteLink(invite.code),
        calls: [t("inviteAll.poster", { lng: "en" }), t("inviteAll.poster", { lng: "ar" })],
      });
      download(file, `mtdrb-invite-${invite.code}.png`);
    } catch (err) {
      toast.error(problemText(err, t("toasts.pagePosterFailed")));
    } finally {
      setBusy(false);
    }
  };

  const share = invite.people > 0 ? Math.round((100 * invite.connected) / invite.people) : 0;
  const number = (n: number) => formatNumber(n, i18n.language, 0);
  const progress = t("inviteAll.progress", { connected: number(invite.connected), count: invite.people, people: number(invite.people) });
  return (
    <Shell>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <FiSmartphone className="h-5 w-5 shrink-0 text-sky-700 dark:text-sky-400" aria-hidden="true" />
        <div className="min-w-0 flex-1 basis-56">
          <h2 className="text-base font-semibold text-gray-900 dark:text-white">{t("inviteAll.title")}</h2>
          {invite.people > 0 && <p className={muted}>{progress}</p>}
        </div>
        {invite.people > 0 && (
          <div className="h-2 w-40 max-w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700" aria-hidden="true">
            <div className="h-full rounded-full bg-sky-600" style={{ width: `${share}%` }} />
          </div>
        )}
        {!alwaysOpen && (
          <button type="button" className={button} aria-expanded={open} aria-controls="invite-everyone" onClick={() => setOpened((o) => !o)}>
            {t(open ? "inviteAll.close" : "inviteAll.open")}
          </button>
        )}
      </div>

      {invite.waiting > 0 && (
        <p className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-900/20 dark:text-amber-200">
          {t("inviteAll.waiting", { count: invite.waiting })}
          {onShowRequests && <button type="button" className="min-h-6 font-medium underline" onClick={onShowRequests}>{t("inviteAll.showWaiting")}</button>}
        </p>
      )}

      {open && (
        <div id="invite-everyone" className="mt-5 grid gap-6 border-t border-gray-200 pt-5 dark:border-gray-700 sm:grid-cols-[minmax(0,1fr)_auto]">
          <div className="min-w-0">
            <p className={muted}>{t("inviteAll.how")}</p>
            {!invite.works && (
              <p role="status" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900/40 dark:bg-amber-900/20 dark:text-amber-200">
                {t(invite.on ? "inviteAll.noPlan" : "inviteAll.isOff")}
              </p>
            )}
            <p className="mt-4 break-all text-lg font-semibold text-gray-900 dark:text-white" data-testid="invite-link">
              <bdi dir="ltr">{shortInviteLink(invite.code)}</bdi>
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={button} onClick={() => void copy()}><FiCopy className="h-4 w-4" aria-hidden="true" />{t("inviteAll.copy")}</button>
              <a className={button} href={`https://wa.me/?text=${encodeURIComponent(t("inviteAll.message", { name, link }))}`} target="_blank" rel="noopener noreferrer">
                <FaWhatsapp className="h-4 w-4" aria-hidden="true" />{t("inviteAll.whatsapp")}
              </a>
              <button type="button" className={button} disabled={busy || !qr} onClick={() => void poster()}><FiPrinter className="h-4 w-4" aria-hidden="true" />{t("inviteAll.posterButton")}</button>
            </div>
            {invite.noEmail > 0 && <p className={`mt-4 ${muted}`}>{t("inviteAll.noEmail", { count: invite.noEmail })}</p>}
            {invite.canEdit && (
              <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
                <label className="flex min-h-6 items-center gap-2 text-sm text-gray-900 dark:text-white">
                  <input
                    type="checkbox" className="h-4 w-4 rounded border-gray-300 text-sky-600 dark:border-gray-600" checked={invite.on} disabled={busy}
                    onChange={(e) => void run(() => saveBusinessInvite(e.target.checked), t(e.target.checked ? "toasts.inviteOn" : "toasts.inviteOff"))}
                  />
                  {t("inviteAll.on")}
                </label>
                <button
                  type="button" className="inline-flex min-h-6 items-center gap-1.5 text-sm font-medium text-sky-700 hover:underline disabled:opacity-50 dark:text-sky-400" disabled={busy}
                  onClick={() => { if (window.confirm(t("inviteAll.renewConfirm"))) void run(renewBusinessInvite, t("toasts.inviteRenewed")); }}
                >
                  <FiRefreshCw className="h-4 w-4" aria-hidden="true" />{t("inviteAll.renew")}
                </button>
              </div>
            )}
          </div>
          {qr && (
            <div className="w-44">
              <img src={qr} alt={t("pageCard.qrAlt", { link: shortInviteLink(invite.code) })} className="h-44 w-44 rounded-2xl border border-gray-200 bg-white dark:border-gray-700" />
              <button type="button" className={`${button} mt-2 w-full justify-center`} onClick={() => download(qr, `mtdrb-invite-${invite.code}-qr.png`)}>
                <FiDownload className="h-4 w-4" aria-hidden="true" />{t("pageCard.qr")}
              </button>
            </div>
          )}
        </div>
      )}
    </Shell>
  );
}

const Shell = ({ children }: { children: ReactNode }) => (
  <section className="rounded-xl bg-gray-50 p-6 text-start dark:bg-gray-800" data-testid="invite-everyone">{children}</section>
);
