import i18n from "../../../i18n";
import React, { useState, useEffect } from "react";
import { FiFilter, FiCalendar } from "react-icons/fi";
import { supabase } from "../../../supabaseClient";
import { useAuth } from "../../../contexts/AuthContext";
import { exportCSV, exportExcel, exportJSON } from "../../../utils/exportData";
import { fetchAllRows } from "../../../utils/fetchAllRows";
import { endOfDay, parseLocalDate, toLocalDateString } from "../../../utils/analyticsRange";
import { invoiceNumber } from "../../../utils/invoiceFields";
import { resolveInvoiceGrossAmount } from "../../../utils/invoiceMath";
import { toast } from "react-hot-toast";
import ColorfulModalUI from "../../ui/ColorfulModalUI";
import { useTranslation } from "react-i18next";
import { useRTL } from "../../../hooks/useRTL";
import { useGymConfig } from "../../../contexts/gym-config-context";

interface ExportBillingDataModalProps {
  open: boolean;
  onClose: () => void;
}

type DataType = "invoices" | "expenses" | "vat" | "payments";

/** Which rows: days as the date fields give them, "" for no limit. */
interface ExportFilter {
  from: string;
  to: string;
  memberId: string;
  /** The gym's: an expense does not keep one of its own. */
  currency: string;
}

// A flat map of column label to value, as exportCSV/exportExcel/exportJSON expect.
type ExportRow = Record<string, string | number>;

const dayOf = (instant: string | null): string => (instant ? toLocalDateString(new Date(instant)) : "");
const personOf = (member: { first_name: string | null; last_name: string | null } | null): string =>
  `${member?.first_name ?? ""} ${member?.last_name ?? ""}`.trim();

async function readInvoices(tenantId: string, { from, to, memberId }: ExportFilter) {
  return fetchAllRows((first, last) => {
    let query = supabase
      .from("invoices")
      .select("*, member:members(first_name, last_name, email)")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false })
      .order("id");
    if (from) query = query.gte("created_at", parseLocalDate(from).toISOString());
    // The whole last day, not its first moment.
    if (to) query = query.lte("created_at", endOfDay(parseLocalDate(to)).toISOString());
    if (memberId) query = query.eq("member_id", memberId);
    return query.range(first, last);
  });
}

async function invoiceRows(tenantId: string, filter: ExportFilter): Promise<ExportRow[]> {
  return (await readInvoices(tenantId, filter)).map((inv) => ({
    Type: "Invoice",
    "Invoice Number": invoiceNumber(inv),
    "Member Name": personOf(inv.member),
    "Member Email": inv.member?.email ?? "",
    Amount: resolveInvoiceGrossAmount(inv),
    Currency: inv.currency,
    Status: inv.status,
    "Due Date": inv.due_date,
    Date: dayOf(inv.created_at),
  }));
}

async function vatRows(tenantId: string, filter: ExportFilter): Promise<ExportRow[]> {
  // What the VAT screen counts (SmartVatDashboard.tsx): invoices that were paid.
  const invoices = (await readInvoices(tenantId, filter)).filter((inv) => inv.status === "paid");
  return invoices.map((inv) => {
    const gross = resolveInvoiceGrossAmount(inv);
    const vat = Number(inv.vat_total ?? 0);
    const net = gross - vat;
    return {
      Type: "VAT",
      "Invoice Number": invoiceNumber(inv),
      Subtotal: Math.round(net * 1000) / 1000,
      "VAT Rate": net > 0 ? Math.round((vat / net) * 10_000) / 100 : 0,
      "VAT Amount": vat,
      "Total Amount": gross,
      Currency: inv.currency,
      Date: dayOf(inv.created_at),
    };
  });
}

async function paymentRows(tenantId: string, { from, to, memberId }: ExportFilter): Promise<ExportRow[]> {
  const payments = await fetchAllRows((first, last) => {
    let query = supabase
      .from("invoices")
      .select("*, member:members(first_name, last_name, email)")
      .eq("tenant_id", tenantId)
      .eq("status", "paid")
      .order("paid_date", { ascending: false })
      .order("id");
    if (from) query = query.gte("paid_date", from);
    if (to) query = query.lte("paid_date", to);
    if (memberId) query = query.eq("member_id", memberId);
    return query.range(first, last);
  });
  return payments.map((inv) => ({
    Type: "Payment",
    "Invoice Number": invoiceNumber(inv),
    "Member Name": personOf(inv.member),
    Amount: resolveInvoiceGrossAmount(inv),
    Currency: inv.currency,
    "Payment Method": inv.payment_method ?? "",
    "Paid At": inv.paid_date ?? "",
  }));
}

async function expenseRows(tenantId: string, { from, to, currency }: ExportFilter): Promise<ExportRow[]> {
  const expenses = await fetchAllRows((first, last) => {
    let query = supabase
      .from("expenses")
      .select("*")
      .eq("tenant_id", tenantId)
      .order("date", { ascending: false })
      .order("id");
    if (from) query = query.gte("date", from);
    if (to) query = query.lte("date", to);
    return query.range(first, last);
  });
  return expenses.map((exp) => ({
    Type: "Expense",
    Category: exp.category || "Other",
    Description: exp.description || exp.title || "",
    Amount: Number(exp.amount ?? 0),
    "VAT Amount": Number(exp.vat_amount ?? 0),
    Currency: currency,
    Status: exp.status ?? "",
    "Payment Method": exp.payment_method ?? "",
    Date: exp.date ?? "",
  }));
}

const ROWS_OF: Record<DataType, (tenantId: string, filter: ExportFilter) => Promise<ExportRow[]>> = {
  invoices: invoiceRows,
  expenses: expenseRows,
  vat: vatRows,
  payments: paymentRows,
};

const ExportBillingDataModal: React.FC<ExportBillingDataModalProps> = ({
  open,
  onClose,
}) => {
  const { t } = useTranslation();
  const { isRTL } = useRTL();
  const { tenantId } = useAuth();
  const { config } = useGymConfig();
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [selectedMember, setSelectedMember] = useState("");
  const [memberOptions, setMemberOptions] = useState<{ id: string; name: string }[]>([]);
  const [exportFormat, setExportFormat] = useState("csv");
  const [dataTypes, setDataTypes] = useState<DataType[]>(["invoices", "expenses"]);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!open || !tenantId) return;
    let current = true;
    fetchAllRows((from, to) =>
      supabase
        .from("members")
        .select("id, first_name, last_name")
        .eq("tenant_id", tenantId)
        .order("first_name", { ascending: true })
        .order("id")
        .range(from, to),
    )
      .then((rows) => {
        if (current) setMemberOptions(rows.map((m) => ({ id: m.id, name: personOf(m) })));
      })
      .catch((error: unknown) => console.error("Error loading members for the export:", error));
    return () => {
      current = false;
    };
  }, [open, tenantId]);

  const exportFormats = [
    { id: "csv", name: "CSV", description: t("billing.csvDesc") },
    { id: "excel", name: "Excel", description: t("billing.excelDesc") },
    { id: "json", name: "JSON", description: t("billing.jsonDesc") },
  ];

  const dataTypeOptions: { id: DataType; name: string; description: string }[] = [
    { id: "invoices", name: t("billing.invoices"), description: t("billing.allInvoiceData") },
    { id: "expenses", name: t("billing.expenses"), description: t("billing.allExpenseRecords") },
    {
      id: "vat",
      name: t("billing.vatData"),
      description: t("billing.vatReportsDesc"),
    },
    { id: "payments", name: t("billing.payments"), description: t("billing.paymentTransactions") },
  ];

  const handleDataTypeToggle = (typeId: DataType) => {
    setDataTypes((prev) =>
      prev.includes(typeId)
        ? prev.filter((id) => id !== typeId)
        : [...prev, typeId],
    );
  };

  const handleExportData = async () => {
    if (!tenantId) {
      toast.error(i18n.t("toasts.noTenant"));
      return;
    }
    if (dataTypes.length === 0) {
      toast.error(i18n.t("toasts.pickDataType"));
      return;
    }

    setIsLoading(true);
    try {
      const filter = { from: startDate, to: endDate, memberId: selectedMember, currency: config.currency };
      const parts = await Promise.all(dataTypes.map((type) => ROWS_OF[type](tenantId, filter)));
      const exportData = parts.flat();
      if (exportData.length === 0) {
        toast.error(i18n.t("toasts.noDataForFilters"));
        return;
      }

      const filename = `billing-export-${toLocalDateString(new Date())}`;
      if (exportFormat === "csv") exportCSV(exportData, filename);
      else if (exportFormat === "excel") exportExcel(exportData, filename, "Billing Data");
      else exportJSON(exportData, filename);

      toast.success(i18n.t("toasts.billingExported"));
      onClose();
    } catch (error) {
      console.error("Export failed:", error);
      toast.error(i18n.t("toasts.exportFailed", { message: i18n.t("common.tryAgain") }));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <ColorfulModalUI
      open={open}
      onClose={onClose}
      onAction={() => void handleExportData()}
      actionLabel={t("billing.exportData")}
      actionDisabled={isLoading || dataTypes.length === 0}
      title={t("billing.exportBillingData")}
      subtitle={t("billing.exportBillingSubtitle")}
    >
      <div className="flex flex-col h-full" dir={isRTL ? "rtl" : "ltr"}>
        {/* Content */}
        <div className="flex-1 overflow-y-auto space-y-6">
          {/* Date Range */}
          <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 text-start">
            <h3 className="font-medium text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <FiCalendar className="w-4 h-4 flex-shrink-0" />
              <span>{t("billing.dateRange")}</span>
            </h3>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="billing-export-from" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  {t("billing.startDate")}
                </label>
                <input
                  id="billing-export-from"
                  type="date"
                  value={startDate}
                  max={endDate || undefined}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent dark:bg-gray-700 dark:text-white"
                  dir={isRTL ? "rtl" : "ltr"}
                />
              </div>
              <div>
                <label htmlFor="billing-export-to" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  {t("billing.endDate")}
                </label>
                <input
                  id="billing-export-to"
                  type="date"
                  value={endDate}
                  min={startDate || undefined}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent dark:bg-gray-700 dark:text-white"
                  dir={isRTL ? "rtl" : "ltr"}
                />
              </div>
            </div>
          </div>

          {/* Filters */}
          <div className="bg-gray-50 dark:bg-gray-800 rounded-lg p-4 text-start">
            <h3 className="font-medium text-gray-900 dark:text-white mb-4 flex items-center gap-2">
              <FiFilter className="w-4 h-4 flex-shrink-0" />
              <span>{t("billing.filters")}</span>
            </h3>
            <div className="grid grid-cols-1 gap-4">
              <div className="max-w-sm">
                <label htmlFor="billing-export-member" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  {t("billing.member")}
                </label>
                <select
                  id="billing-export-member"
                  value={selectedMember}
                  onChange={(e) => setSelectedMember(e.target.value)}
                  className="w-full ps-3 pe-9 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent dark:bg-gray-700 dark:text-white"
                  dir={isRTL ? "rtl" : "ltr"}
                >
                  <option value="">{t("billing.allMembers")}</option>
                  {memberOptions.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name || "—"}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Data Types */}
          <div className="text-start">
            <h3 className="font-medium text-gray-900 dark:text-white mb-4">
              {t("billing.dataTypesToExport")}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {dataTypeOptions.map((type) => (
                <label
                  key={type.id}
                  className={`flex cursor-pointer items-center gap-3 p-4 border-2 rounded-lg text-start transition-all ${
                    dataTypes.includes(type.id)
                      ? "border-blue-500 bg-blue-50 dark:bg-blue-900/20"
                      : "border-gray-200 dark:border-gray-600 hover:border-gray-300 dark:hover:border-gray-500"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={dataTypes.includes(type.id)}
                    onChange={() => handleDataTypeToggle(type.id)}
                    className="h-5 w-5 flex-shrink-0 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                  />
                  <span className="flex-1">
                    <span className="block font-medium text-gray-900 dark:text-white">{type.name}</span>
                    <span className="block text-sm text-gray-600 dark:text-gray-400">{type.description}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          {/* Export Format */}
          <div className="text-start">
            <h3 className="font-medium text-gray-900 dark:text-white mb-4">
              {t("billing.exportFormat")}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {exportFormats.map((format) => (
                <button
                  key={format.id}
                  type="button"
                  aria-pressed={exportFormat === format.id}
                  onClick={() => setExportFormat(format.id)}
                  className={`p-4 border-2 rounded-lg cursor-pointer transition-all text-start ${
                    exportFormat === format.id
                      ? "border-green-500 bg-green-50 dark:bg-green-900/20"
                      : "border-gray-200 dark:border-gray-600 hover:border-gray-300 dark:hover:border-gray-500"
                  }`}
                >
                  <span className="block font-medium text-gray-900 dark:text-white">{format.name}</span>
                  <span className="block text-sm text-gray-600 dark:text-gray-400">{format.description}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Export Summary */}
          <div className="bg-blue-50 dark:bg-blue-900/10 border border-blue-200 dark:border-blue-800 rounded-lg p-4 text-start">
            <h4 className="font-medium text-blue-800 dark:text-blue-200 mb-3">
              {t("billing.exportSummary")}
            </h4>
            <div className="space-y-2">
              <div className="flex justify-between items-center">
                <span className="text-blue-700 dark:text-blue-300">
                  {t("billing.dataTypes")}
                </span>
                <span className="font-medium">{dataTypes.length} {t("billing.selected")}</span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-blue-700 dark:text-blue-300">
                  {t("billing.format")}
                </span>
                <span className="font-medium">
                  {exportFormats.find((f) => f.id === exportFormat)?.name}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </ColorfulModalUI>
  );
};

export default ExportBillingDataModal;
