import React, { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { FiAlertTriangle, FiDownload, FiTrash2 } from "react-icons/fi";
import { useAuth } from "../../contexts/AuthContext";
import { deleteAccount } from "../../api/accountDeletion";
import { exportMyData } from "../../api/portal";
import { downloadJson, exportFileName } from "../../utils/gymExport";
import FriendsCard from "../../components/portal/FriendsCard";
import HealthCard from "../../components/portal/HealthCard";
import { Card, LockedNote } from "../../components/portal/cards";
import { useBodyFormat, usePortal } from "../../components/portal/portalContext";
import { errorClass, inputClass, labelClass, linkButton, mutedClass, secondaryButton } from "../../components/portal/styles";
import { problemText } from "../../utils/problem";

/** Who is signed in, personal tracking, sign out and deleting the account (/me/account). */
export default function Account() {
  const { t } = useTranslation();
  const { user, signOut } = useAuth();
  const { tracking } = usePortal();
  const format = useBodyFormat("metric");
  const email = user?.email ?? "";
  const [confirm, setConfirm] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const matches = email !== "" && confirm.trim().toLowerCase() === email.toLowerCase();

  const remove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!matches || deleting) return;
    setDeleting(true);
    setError("");
    try {
      await deleteAccount("me", confirm.trim());
      toast.success(t("dataPrivacy.deleted"));
      await signOut().catch(() => {}); // the login is gone already, so a refusal here changes nothing
    } catch (err) {
      setError(problemText(err, t("dataPrivacy.deleteFailed")));
      setDeleting(false);
    }
  };

  const download = async () => {
    setDownloading(true);
    try {
      downloadJson(exportFileName("my"), await exportMyData());
      toast.success(t("portal.account.downloaded"));
    } catch {
      toast.error(t("portal.account.downloadFailed"));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold text-gray-900 dark:text-white">{t("portal.nav.account")}</h1>
      <Card title={t("portal.account.signedIn")}>
        <p className="break-all text-sm text-gray-900 dark:text-white"><bdi dir="ltr">{email}</bdi></p>
        <button type="button" className={`mt-3 ${secondaryButton}`} onClick={() => void signOut().catch(() => {})}>{t("portal.nav.signOut")}</button>
      </Card>

      <Card title={t("portal.account.tracking")}>
        {tracking.unlocked ? (
          <p className={mutedClass}>
            {tracking.freeAccess
              ? tracking.freeAccessUntil
                ? t(tracking.freeFrom === "friends" ? "portal.account.trackingFriends" : "portal.account.trackingFreeUntil", { date: format.dayOf(tracking.freeAccessUntil) })
                : t("portal.account.trackingFree")
              : t("portal.account.trackingOn")}
          </p>
        ) : (
          <LockedNote />
        )}
      </Card>

      <HealthCard />

      <FriendsCard />

      <Card title={t("portal.account.privacy")}>
        <p className={mutedClass}>{t("portal.account.privacyBody")}</p>
        <Link to="/privacy" className={`mt-2 ${linkButton}`}>{t("auth.privacyPolicy")}</Link>
        <p className={`mt-4 ${mutedClass}`}>{t("portal.account.downloadBody")}</p>
        <button type="button" className={`mt-3 ${secondaryButton}`} disabled={downloading} onClick={() => void download()}>
          <FiDownload className="h-4 w-4" aria-hidden="true" />
          {downloading ? t("portal.account.downloading") : t("portal.account.download")}
        </button>
      </Card>

      <section aria-labelledby="me-delete" className="space-y-3 rounded-2xl border border-red-200 bg-white p-5 text-start dark:border-red-900 dark:bg-gray-800">
        <h2 id="me-delete" className="flex items-center gap-2 text-base font-semibold text-red-700 dark:text-red-300">
          <FiAlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t("dataPrivacy.deleteMeTitle")}
        </h2>
        <p className="text-sm text-gray-800 dark:text-gray-200">{t("portal.account.deleteBody")}</p>
        <form onSubmit={(e) => void remove(e)} className="space-y-3">
          <label className="block">
            <span className={labelClass}>{t("dataPrivacy.typeEmail", { email })}</span>
            <input className={inputClass} type="text" autoComplete="off" dir="ltr" value={confirm} disabled={deleting} onChange={(e) => setConfirm(e.target.value)} />
          </label>
          {error && <p role="alert" className={errorClass}>{error}</p>}
          <button
            type="submit" disabled={!matches || deleting}
            className="inline-flex min-h-[2.5rem] items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <FiTrash2 className="h-4 w-4" aria-hidden="true" />
            {deleting ? t("dataPrivacy.deleting") : t("dataPrivacy.deleteMeButton")}
          </button>
        </form>
      </section>
    </div>
  );
}
