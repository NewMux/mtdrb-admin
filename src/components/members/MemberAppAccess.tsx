import React from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { FiCopy, FiSmartphone } from "react-icons/fi";
import { FaWhatsapp } from "react-icons/fa";
import { createAppInvite, disconnectApp, fetchAppConnected, type AppInvite } from "../../api/customers";
import { useGymConfig } from "../../contexts/gym-config-context";
import { usePermissions } from "../../hooks/usePermissions";
import { inviteLink, shortInviteLink } from "../../utils/inviteLink";
import { problemText } from "../../utils/problem";
import { whatsAppLink } from "../../utils/whatsappLink";

// The member's link to the MTDRB Go customer app: a one-time invite to connect it, as a
// link to send and a code to type, or a way to disconnect. The code is shown once (only its
// hash is stored).

interface Props {
  memberId: string;
  memberName: string;
  /** Opens the chat with them; without one, WhatsApp asks who to send it to. */
  phone?: string | null;
}

const small =
  "inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600";

export default function MemberAppAccess({ memberId, memberName, phone }: Props) {
  const { t, i18n } = useTranslation();
  const { name: business, country, currency } = useGymConfig().config;
  const { canManageMembers: canEdit } = usePermissions();
  const [connected, setConnected] = React.useState<boolean | null>(null);
  const [invite, setInvite] = React.useState<AppInvite | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    fetchAppConnected(memberId)
      .then((value) => live && setConnected(value))
      .catch(() => live && setConnected(false));
    return () => {
      live = false;
    };
  }, [memberId]);

  const create = async () => {
    setBusy(true);
    try {
      setInvite(await createAppInvite(memberId));
    } catch (e) {
      toast.error(problemText(e, t("accessControl.failed")));
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    if (!window.confirm(t("customers.app.disconnectConfirm", { name: memberName }))) return;
    setBusy(true);
    try {
      await disconnectApp(memberId);
      setConnected(false);
      toast.success(t("toasts.appDisconnected"));
    } catch (e) {
      toast.error(problemText(e, t("accessControl.failed")));
    } finally {
      setBusy(false);
    }
  };

  const expiry = invite
    ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(new Date(invite.expiresAt))
    : "";
  const message = invite ? t("customers.app.message", { name: memberName.split(" ")[0], business, link: inviteLink(invite.code) }) : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      toast.success(t("toasts.inviteCopied"));
    } catch {
      toast.error(t("toasts.pageLinkNotCopied"));
    }
  };

  return (
    <section className="space-y-3" aria-labelledby={`app-access-${memberId}`}>
      <h3 id={`app-access-${memberId}`} className="flex items-center gap-2 text-base font-semibold text-gray-900 dark:text-white">
        <FiSmartphone className="h-5 w-5" aria-hidden="true" />
        {t("customers.app.title")}
      </h3>
      <div className="rounded-lg bg-gray-50 p-4 dark:bg-gray-800">
        {connected === null ? (
          <p className="text-sm text-gray-600 dark:text-gray-400">{t("customers.app.checking")}</p>
        ) : connected ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-gray-700 dark:text-gray-300">{t("customers.app.connected")}</p>
            {canEdit && (
              <button type="button" disabled={busy} onClick={() => void disconnect()}
                className="rounded-xl border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-white disabled:opacity-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700">
                {t("customers.app.disconnect")}
              </button>
            )}
          </div>
        ) : invite ? (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <a className={small} href={whatsAppLink(phone, message, country || currency) ?? `https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
                <FaWhatsapp className="h-4 w-4" aria-hidden="true" />{t("customers.app.whatsapp")}
              </a>
              <button type="button" className={small} onClick={() => void copy()}><FiCopy className="h-4 w-4" aria-hidden="true" />{t("customers.app.copy")}</button>
            </div>
            <p className="break-all text-sm font-medium text-gray-900 dark:text-white" data-testid="app-invite-link"><bdi dir="ltr">{shortInviteLink(invite.code)}</bdi></p>
            <div>
              <p className="text-xs font-medium uppercase tracking-wide text-gray-600 dark:text-gray-400">{t("customers.app.codeLabel")}</p>
              <p className="font-mono text-2xl font-semibold tracking-widest text-gray-900 dark:text-white">
                <bdi dir="ltr" data-testid="app-invite-code">{invite.code}</bdi>
              </p>
            </div>
            <p className="text-xs text-gray-600 dark:text-gray-400">{t("customers.app.expires", { date: expiry })}</p>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-gray-700 dark:text-gray-300">{t("customers.app.notConnected")}</p>
            {canEdit && (
              <button type="button" disabled={busy} onClick={() => void create()}
                className="rounded-xl bg-accent px-3 py-1.5 text-sm font-medium text-on-accent hover:bg-accent-hover disabled:opacity-50">
                {busy ? t("customers.app.creating") : t("customers.app.createCode")}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
