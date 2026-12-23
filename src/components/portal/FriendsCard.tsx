import { useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { FiCopy, FiGift } from "react-icons/fi";
import { FaWhatsapp } from "react-icons/fa";
import { fetchMyFriends, inviteErrorKey, startFreeDays, type MyFriends } from "../../api/invites";
import { useRemoteData } from "../../hooks/useRemoteData";
import { inviteLink, shortInviteLink } from "../../utils/inviteLink";
import Loadable from "./Loadable";
import { Card } from "./cards";
import { useBodyFormat, usePortal } from "./portalContext";
import { mutedClass, primaryButton, secondaryButton } from "./styles";

/**
 * A link of one's own to send to friends: they start with free days of personal tracking, and
 * once they have logged on a few of them there are days back. What is saved up starts here.
 * The figures are the owner's to change (friend_offer), so none is written in the words.
 */
export default function FriendsCard() {
  const { t } = useTranslation();
  const state = useRemoteData(fetchMyFriends, []);
  return (
    <Card title={t("portal.friends.title")}>
      <Loadable state={state}>{(friends) => <Friends friends={friends} onChanged={state.refresh} />}</Loadable>
    </Card>
  );
}

function Friends({ friends: f, onChanged }: { friends: MyFriends; onChanged: () => void }) {
  const { t } = useTranslation();
  const { refreshTracking } = usePortal();
  const format = useBodyFormat("metric");
  const [busy, setBusy] = useState(false);
  const link = inviteLink(f.code);
  const message = t("portal.friends.message", { count: f.friendDays, link });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success(t("toasts.pageLinkCopied"));
    } catch {
      toast.error(t("toasts.pageLinkNotCopied"));
    }
  };
  const start = async () => {
    setBusy(true);
    try {
      await startFreeDays();
      toast.success(t("toasts.freeDaysStarted"));
      refreshTracking();
      onChanged();
    } catch (err) {
      toast.error(t(`invite.errors.${inviteErrorKey(err)}`));
    } finally {
      setBusy(false);
    }
  };

  const saved = f.saved.reduce((sum, days) => sum + days, 0);
  const facts = [
    f.joined > 0 && t("portal.friends.joined", { count: f.joined }),
    f.underWay > 0 && t("portal.friends.underWay", { count: f.underWay }),
    f.earned > 0 && t("portal.friends.earned", { count: f.earned }),
  ].filter(Boolean);
  return (
    <div className="space-y-4">
      {saved > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-100" data-testid="saved-days">
          <p className="flex min-w-0 flex-1 basis-56 items-start gap-2">
            <FiGift className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t("portal.friends.saved", { count: saved })} {f.openAnyway && t("portal.friends.savedLater")}</span>
          </p>
          {!f.openAnyway && (
            <button type="button" className={primaryButton} disabled={busy} onClick={() => void start()}>{t("portal.friends.start", { count: f.saved[0] })}</button>
          )}
        </div>
      )}
      {f.runningUntil && <p className="text-sm font-medium text-gray-900 dark:text-white">{t("portal.friends.running", { date: format.dayOf(f.runningUntil) })}</p>}
      {f.on ? (
        <>
          <p className={mutedClass}>
            {t("portal.friends.gives", { count: f.friendDays })}{" "}
            {f.rewardDays > 0 && (f.rewardsLeft > 0 ? t("portal.friends.earns", { count: f.neededDays, reward: t("portal.friends.days", { count: f.rewardDays }) }) : t("portal.friends.allEarned"))}
          </p>
          <p className="break-all font-semibold text-gray-900 dark:text-white" data-testid="friend-link"><bdi dir="ltr">{shortInviteLink(f.code)}</bdi></p>
          <div className="flex flex-wrap gap-2">
            <a className={secondaryButton} href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
              <FaWhatsapp className="h-4 w-4" aria-hidden="true" />{t("portal.friends.whatsapp")}
            </a>
            <button type="button" className={secondaryButton} onClick={() => void copy()}><FiCopy className="h-4 w-4" aria-hidden="true" />{t("portal.friends.copy")}</button>
          </div>
        </>
      ) : (
        <p className={mutedClass}>{t("portal.friends.paused")}</p>
      )}
      {facts.length > 0 && <p className={mutedClass}>{facts.join(" · ")}</p>}
    </div>
  );
}
