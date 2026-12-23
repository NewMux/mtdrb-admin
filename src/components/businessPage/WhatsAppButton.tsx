import { useTranslation } from "react-i18next";
import { FaWhatsapp } from "react-icons/fa";
import { countVisit } from "../../api/businessPages";
import type { BusinessPage, PageSource } from "../../utils/businessPage";
import { whatsAppLink } from "../../utils/whatsappLink";

/** Opens a chat with the number the business chose to show, with the first line written. */
export function WhatsAppButton({ page, source, className = "" }: { page: BusinessPage; source: PageSource; className?: string }) {
  const { t } = useTranslation();
  const link = page.whatsapp ? whatsAppLink(`+${page.whatsapp}`, t("businessPage.whatsappText", { name: page.name })) : null;
  if (!link) return null;
  return (
    <a
      href={link} target="_blank" rel="noopener noreferrer" aria-label={t("businessPage.whatsappNamed", { name: page.name })}
      onClick={() => void countVisit(page.handle, source, true)}
      className={`inline-flex min-h-12 items-center justify-center gap-2 rounded-full bg-green-700 px-5 text-base font-semibold text-white transition-colors hover:bg-green-800 ${className}`}
    >
      <FaWhatsapp className="h-5 w-5" aria-hidden="true" />
      {t("businessPage.whatsapp")}
    </a>
  );
}
