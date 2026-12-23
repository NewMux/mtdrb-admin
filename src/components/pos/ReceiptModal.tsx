import { FiPrinter } from "react-icons/fi";
import { useTranslation } from "react-i18next";
import { useGymConfig } from "../../contexts/gym-config-context";
import type { PosSaleReceipt } from "../../types/pos";
import { formatMoney } from "../../utils/formatMoney";
import { PAYMENT_METHOD_WORDS } from "../../utils/posReceipt";
import { showInstant } from "../../utils/showDay";
import { UnifiedModal } from "../ui/UnifiedModal";

/** The receipt handed over at the till, and the same one when an old sale is opened. */
export default function ReceiptModal({ open, receipt, onClose }: { open: boolean; receipt: PosSaleReceipt | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { config } = useGymConfig();
  if (!receipt) return null;

  const money = (value: number) => formatMoney(value, receipt.currency, i18n.language);
  const taxNumber = config.tax.enabled ? config.tax.number : "";
  const taxes = receipt.tax_breakdown && receipt.tax_breakdown.length > 1
    ? receipt.tax_breakdown.map((line) => ({ name: `${line.name} (${line.rate}%)`, amount: line.amount }))
    : [{ name: config.tax.name, amount: receipt.vat_total }];
  const row = "flex justify-between gap-4";

  return (
    <UnifiedModal
      isOpen={open}
      onClose={onClose}
      title={t("pos.saleReceipt")}
      subtitle={t("pos.receipt", { number: receipt.sale_number })}
      maxWidth="lg"
      footer={
        <>
          <button type="button" onClick={onClose} className="btn btn-secondary">{t("pos.close")}</button>
          <button type="button" onClick={() => window.print()} className="btn btn-primary"><FiPrinter aria-hidden="true" />{t("pos.printReceipt")}</button>
        </>
      }
    >
      <div className="receipt-print-area text-sm text-gray-600 dark:text-gray-300">
        <div className="text-center text-xs">
          <p className="text-base font-semibold text-gray-900 dark:text-white">{config.business.legalName || config.name}</p>
          {config.business.address && <p>{config.business.address}</p>}
          {taxNumber && <p>{config.tax.name}: <bdi dir="ltr">{taxNumber}</bdi></p>}
          <p className="mt-2"><bdi dir="ltr">{receipt.sale_number}</bdi>{receipt.created_at && <> · {showInstant(receipt.created_at, i18n.language, config.timezone, "short")}</>}</p>
          <p>{receipt.customer || t("pos.walkInCustomer")}</p>
        </div>

        <ul className="mt-5 space-y-2 border-t border-gray-200 pt-4 dark:border-gray-700">
          {receipt.lines.map((line, index) => (
            <li key={index} className={`${row} text-gray-900 dark:text-white`}>
              <span>{line.name} × {line.quantity}</span>
              <span>{money(line.amount)}</span>
            </li>
          ))}
        </ul>

        <div className="mt-4 space-y-2 border-t border-gray-200 pt-4 dark:border-gray-700">
          <div className={row}><span>{t("pos.subtotal")}</span><span>{money(receipt.subtotal)}</span></div>
          {receipt.discount_total > 0 && <div className={row}><span>{t("pos.discount")}</span><span>{money(-receipt.discount_total)}</span></div>}
          {taxes.map((tax) => <div key={tax.name} className={row}><span>{tax.name}</span><span>{money(tax.amount)}</span></div>)}
          <div className={`${row} border-t border-gray-200 pt-3 text-lg font-bold text-gray-900 dark:border-gray-700 dark:text-white`}><span>{t("pos.total")}</span><span>{money(receipt.total)}</span></div>
          {receipt.payment_method && <div className={row}><span>{t("pos.paymentRecorded")}</span><span>{t(PAYMENT_METHOD_WORDS[receipt.payment_method])}</span></div>}
        </div>
      </div>
    </UnifiedModal>
  );
}
