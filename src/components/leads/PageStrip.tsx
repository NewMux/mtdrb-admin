import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { FiCopy } from "react-icons/fi";
import { fetchMyPage } from "../../api/businessPages";
import { usePermissions } from "../../hooks/usePermissions";
import { useRemoteData } from "../../hooks/useRemoteData";
import { pageLink, shortLink } from "../../utils/businessPage";

/** The business's page in one line, where its enquiries arrive: the link to send, and what it brought. */
export default function PageStrip() {
  const { t } = useTranslation();
  const { isAdmin } = usePermissions();
  const page = useRemoteData(fetchMyPage, []).data;
  if (!page) return null;
  const settings = isAdmin && (
    <Link to="/dashboard/settings?tab=marketplace" className="font-medium underline underline-offset-2">{t(page.handle ? "leads.page.manage" : "leads.page.create")}</Link>
  );
  if (!page.handle || page.state !== "live") {
    return isAdmin && page.state !== "paused" ? (
      <p className="rounded-xl bg-blue-50 px-4 py-2 text-sm text-blue-900 dark:bg-blue-900/30 dark:text-blue-100">{t(page.handle ? "leads.page.off" : "leads.page.none")} {settings}</p>
    ) : null;
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(pageLink(page.handle ?? ""));
      toast.success(t("toasts.pageLinkCopied"));
    } catch {
      toast.error(t("toasts.pageLinkNotCopied"));
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl bg-blue-50 px-4 py-2 text-sm text-blue-900 dark:bg-blue-900/30 dark:text-blue-100" data-testid="page-strip">
      <p className="min-w-0">
        {t("leads.page.share")}{" "}
        <a href={pageLink(page.handle)} target="_blank" rel="noopener noreferrer" dir="ltr" className="break-all font-semibold underline underline-offset-2">{shortLink(page.handle)}</a>
      </p>
      <button type="button" onClick={() => void copy()} className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 font-medium hover:bg-blue-100 dark:hover:bg-blue-900/60">
        <FiCopy className="h-4 w-4" aria-hidden="true" />{t("pageCard.copy")}
      </button>
      <p>{t("leads.page.counts", { views: page.views, enquiries: page.enquiries })}</p>
      {settings}
    </div>
  );
}
