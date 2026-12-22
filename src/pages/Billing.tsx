import * as React from "react";
import { m as motion, AnimatePresence } from "framer-motion";
import {
  FiPlus,
  FiSearch,
  FiFilter,
  FiDollarSign,
  FiCreditCard,
  FiBarChart2,
  FiDownload,
  FiFileText,
  FiShoppingCart,
  FiActivity,
  FiPercent,
} from "react-icons/fi";
import { Link } from "react-router-dom";
import { toast } from "react-hot-toast";
import { useRTL } from "../hooks/useRTL";
import { useTranslation } from "react-i18next";
import { useSubscription } from "../contexts/SubscriptionContext";
import SmartVatDashboard from "../components/billing/SmartVatDashboard";
import TabFallback from "../components/ui/TabFallback";
// Charts load when the analytics tab is first opened.
const FinancialInsightsDashboard = React.lazy(() => import("../components/billing/FinancialInsightsDashboard"));
import { NewInvoiceModal } from "../components/billing/NewInvoiceModal";
import ExportBillingDataModal from "../components/billing/modals/ExportBillingDataModal";
import AddExpenseModal from "../components/billing/AddExpenseModal";
import AddInvoiceModal from "../components/billing/AddInvoiceModal";
import { usePageThemeContext } from "../contexts/PageThemeContext";
import { useAuth } from "../contexts/AuthContext";
import { supabase } from "../supabaseClient";
import { useGymConfig } from "../contexts/gym-config-context";
import { taxRateToApply } from "../config/gymConfig";
import { isBuiltInExpenseCategory } from "../config/expenseCategories";
import {
  billingFigures,
  expenseDay,
  filterExpenses,
  filterInvoices,
  invoiceStatusOn,
  NO_BILLING_FILTERS,
  type BillingFilters,
  type StoredExpense,
} from "../utils/billingFilters";
import { fetchAllRows } from "../utils/fetchAllRows";
import { formatMoney as formatCurrency } from "../utils/formatMoney";
import { invoiceMember, invoiceNumber, toEditableInvoice, type StoredInvoice } from "../utils/invoiceFields";
import { resolveInvoiceGrossAmount } from "../utils/invoiceMath";
import { INVOICE_STATUSES, type CanonicalInvoiceStatus } from "../utils/invoiceStatus";
import { toZonedDateString } from "../utils/periodBoundaries";
import { formatDay, formatNumber } from "../components/members/goalFormat";
import AdvancedFilterModal from "../components/ui/AdvancedFilterModal";
import { AppleInput } from "../components/AppleStyleModal";
import type { Expense } from "../types";
import { PageHeader } from "../components/ui/PageHeader";
import { StatStrip } from "../components/ui/StatStrip";
import Can from "../components/auth/Can";

const BADGE: Record<CanonicalInvoiceStatus, string> = {
  paid: "bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-400",
  pending: "bg-yellow-100 dark:bg-yellow-900/30 text-yellow-800 dark:text-yellow-400",
  overdue: "bg-red-100 dark:bg-red-900/30 text-red-800 dark:text-red-400",
  draft: "bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300",
  cancelled: "bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300",
};
const STATUS_KEY: Record<CanonicalInvoiceStatus, string> = {
  paid: "billing.paid",
  pending: "billing.unpaid",
  overdue: "billing.overdue",
  draft: "billing.draft",
  cancelled: "billing.cancelled",
};
/** The built-in expense categories are stored in English; these are their names. */
const CATEGORY_KEY: Record<string, string> = {
  salaries: "salaries", rent: "rent", utilities: "utilities", equipment: "equipment", cleaning: "cleaning",
  subscriptions: "subscriptions", marketing: "marketing", insurance: "insurance", maintenance: "maintenance",
  software: "software", "office supplies": "officeSupplies", other: "other",
};
const VIEW_BUTTON =
  "px-3 py-1 text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-md text-sm font-medium transition-colors border border-blue-200 dark:border-blue-700";
const EDIT_BUTTON =
  "px-3 py-1 text-green-700 dark:text-green-400 hover:bg-green-50 dark:hover:bg-green-900/20 rounded-md text-sm font-medium transition-colors border border-green-200 dark:border-green-700";
const TH = "py-3 px-4 text-start text-xs font-medium text-gray-500 dark:text-gray-400";
const TD = "py-3 px-4 text-sm text-gray-700 dark:text-gray-300 text-start";
const TR = "border-b border-gray-100 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700/50";
/** The tabs the search and the filters work on. */
const LISTS = ["overview", "invoices", "expenses"];

const Billing: React.FC = () => {
  usePageThemeContext();
  const { tenantId, can } = useAuth();
  const { isRTL } = useRTL();
  const { t, i18n } = useTranslation();
  const { config: gymConfig } = useGymConfig();
  const { canUseAnalytics } = useSubscription();

  const [activeTab, setActiveTab] = React.useState("overview");
  const [filters, setFilters] = React.useState<BillingFilters>(NO_BILLING_FILTERS);
  const [showAdvancedFilters, setShowAdvancedFilters] = React.useState(false);
  const [activeModal, setActiveModal] = React.useState<"addInvoice" | "export" | "expense" | "view" | "edit" | null>(null);
  const [selectedInvoice, setSelectedInvoice] = React.useState<StoredInvoice | null>(null);
  const [selectedExpense, setSelectedExpense] = React.useState<StoredExpense | null>(null);
  const [refreshKey, setRefreshKey] = React.useState(Date.now());
  const [loading, setLoading] = React.useState(false);
  const [invoices, setInvoices] = React.useState<StoredInvoice[]>([]);
  const [expenses, setExpenses] = React.useState<StoredExpense[]>([]);
  const [clientOptions, setClientOptions] = React.useState<{ id: string; name: string }[]>([]);
  const change = (next: Partial<BillingFilters>) => setFilters((prev) => ({ ...prev, ...next }));

  React.useEffect(() => {
    if (!tenantId) return;
    let current = true;
    const load = async () => {
      setLoading(true);
      try {
        const [allInvoices, allExpenses, members] = await Promise.all([
          fetchAllRows<StoredInvoice>((from, to) =>
            supabase.from("invoices").select("*, members(id, first_name, last_name, email)").eq("tenant_id", tenantId).order("id").range(from, to),
          ),
          fetchAllRows<StoredExpense>((from, to) => supabase.from("expenses").select("*").eq("tenant_id", tenantId).order("id").range(from, to)),
          fetchAllRows<{ id: string; first_name: string | null; last_name: string | null; email: string | null }>((from, to) =>
            supabase.from("members").select("id, first_name, last_name, email").eq("tenant_id", tenantId).order("first_name").order("id").range(from, to),
          ),
        ]);
        if (!current) return;
        setInvoices(allInvoices);
        setExpenses(allExpenses);
        setClientOptions(members.map((m) => ({ id: m.id, name: invoiceMember({ members: m }) || m.id.slice(0, 8) })));
      } catch (error) {
        console.error("Error fetching billing data:", error);
        if (current) toast.error(i18n.t("billing.failedToLoad"));
      } finally {
        if (current) setLoading(false);
      }
    };
    void load();
    return () => {
      current = false;
    };
  }, [tenantId, refreshKey, i18n]);

  const today = toZonedDateString(new Date(), gymConfig.timezone);
  const formatMoney = (value: number) => formatCurrency(value, gymConfig.currency, i18n.language);
  const categoryLabel = React.useCallback(
    (category: string) => (isBuiltInExpenseCategory(category) ? t(`billing.${CATEGORY_KEY[category.trim().toLowerCase()]}`) : category),
    [t],
  );
  const shownInvoices = React.useMemo(() => filterInvoices(invoices, filters, today), [invoices, filters, today]);
  const shownExpenses = React.useMemo(() => filterExpenses(expenses, filters, categoryLabel), [expenses, filters, categoryLabel]);
  const figures = React.useMemo(() => billingFigures(invoices, expenses, today), [invoices, expenses, today]);
  const narrowed = Boolean(filters.from || filters.to || filters.min || filters.max);

  const monthDetail = (value: string, percent: number | null) =>
    percent === null
      ? t("billing.monthDetail", { value })
      : t("billing.monthDetailChange", { value, change: `${percent > 0 ? "+" : ""}${formatNumber(percent, i18n.language, 0)}%` });
  const count = (value: number) => formatNumber(value, i18n.language, 0);
  const stats = [
    { label: t("billing.totalRevenue"), value: formatMoney(figures.revenue.total), detail: monthDetail(formatMoney(figures.revenue.month), figures.revenue.change) },
    { label: t("billing.pendingPayments"), value: formatMoney(figures.unpaid), detail: t("billing.overdueDetail", { value: formatMoney(figures.overdue) }) },
    { label: t("billing.totalInvoices"), value: count(figures.invoices.total), detail: monthDetail(count(figures.invoices.month), figures.invoices.change) },
    { label: t("billing.expensesLabel"), value: formatMoney(figures.expenses.total), detail: monthDetail(formatMoney(figures.expenses.month), figures.expenses.change) },
  ];

  const tabs = [
    { id: "overview", name: t("billing.overview"), icon: FiDollarSign },
    { id: "invoices", name: t("billing.invoices"), icon: FiFileText },
    { id: "expenses", name: t("billing.expenses"), icon: FiShoppingCart },
    { id: "analytics", name: t("billing.analytics"), icon: FiBarChart2 },
    { id: "vat", name: t("billing.vatReports"), icon: FiCreditCard },
    { id: "tax", name: t("billing.taxSettings"), icon: FiPercent },
  ].filter((tab) => tab.id !== "analytics" || canUseAnalytics);

  const refresh = () => setRefreshKey(Date.now());
  const closeModal = () => {
    setActiveModal(null);
    setSelectedInvoice(null);
    setSelectedExpense(null);
  };
  const saved = (message: string) => {
    closeModal();
    refresh();
    toast.success(message);
  };
  // The form reloads when this object changes, so it must not be rebuilt on every render.
  const gymRate = taxRateToApply(gymConfig);
  const editableInvoice = React.useMemo(() => (selectedInvoice ? toEditableInvoice(selectedInvoice, gymRate) : null), [selectedInvoice, gymRate]);

  const statusBadge = (invoice: StoredInvoice) => {
    const status = invoiceStatusOn(invoice, today);
    return <span className={`inline-flex px-2 py-1 text-xs font-medium rounded-full whitespace-nowrap ${BADGE[status]}`}>{t(STATUS_KEY[status])}</span>;
  };
  const emptyRow = (columns: number, none: string, any: boolean) => (
    <tr>
      <td colSpan={columns} className="py-8 text-center text-sm text-gray-500 dark:text-gray-400">
        {loading ? t("billing.loadingTransactions") : any ? t("billing.noMatches") : none}
      </td>
    </tr>
  );
  const rowActions = (open: (modal: "view" | "edit") => void, name: string) => (
    <div className="flex items-center gap-2">
      <button type="button" aria-label={t("billing.viewNamed", { name })} onClick={() => open("view")} className={VIEW_BUTTON}>{t("billing.view")}</button>
      <Can permission="billing.manage">
        <button type="button" aria-label={t("billing.editNamed", { name })} onClick={() => open("edit")} className={EDIT_BUTTON}>{t("billing.edit")}</button>
      </Can>
    </div>
  );

  const renderActiveTab = () => {
    switch (activeTab) {
      case "overview":
        return (
          <div className="space-y-6">
            <StatStrip items={stats} />

            <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
              <div className="flex items-center justify-between gap-4 mb-6">
                <h2 className="text-base font-semibold text-gray-900 dark:text-white text-start">{t("billing.recentTransactions")}</h2>
                <button
                  type="button"
                  onClick={() => setActiveTab("invoices")}
                  className="text-blue-700 dark:text-blue-400 text-sm font-medium hover:text-blue-800 dark:hover:text-blue-300"
                >
                  {t("billing.viewAllTransactions")}
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full" dir={isRTL ? "rtl" : "ltr"}>
                  <thead>
                    <tr className="border-b border-gray-200 dark:border-gray-700">
                      {["transactionNumber", "member", "amount", "status", "date"].map((key) => <th key={key} className={TH}>{t(`billing.${key}`)}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {shownInvoices.length === 0 && emptyRow(5, t("billing.noRecentTransactions"), invoices.length > 0)}
                    {shownInvoices.slice(0, 10).map((invoice) => (
                      <tr key={invoice.id} className={TR}>
                        <td className={`${TD} font-medium`}>{invoiceNumber(invoice)}</td>
                        <td className={TD}>{invoiceMember(invoice) || t("billing.nA")}</td>
                        <td className={TD}>{formatMoney(resolveInvoiceGrossAmount(invoice))}</td>
                        <td className={TD}>{statusBadge(invoice)}</td>
                        <td className={TD}>{formatDay(invoice.issue_date ?? invoice.created_at?.slice(0, 10), i18n.language)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        );

      case "invoices":
        return (
          <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
              <div className="text-start">
                <h2 className="text-base font-semibold text-gray-900 dark:text-white">{t("billing.invoiceManagement")}</h2>
                <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">{t("billing.invoiceManagementDesc")}</p>
              </div>
              <button type="button" onClick={() => setActiveModal("export")} className="btn btn-secondary">
                <FiDownload className="w-4 h-4" />
                <span>{t("billing.export")}</span>
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full" dir={isRTL ? "rtl" : "ltr"}>
                <thead>
                  <tr className="border-b border-gray-200 dark:border-gray-700">
                    {["invoiceNumber", "member", "amount", "status", "dueDate", "actions"].map((key) => <th key={key} className={TH}>{t(`billing.${key}`)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {shownInvoices.length === 0 && emptyRow(6, t("billing.noInvoices"), invoices.length > 0)}
                  {shownInvoices.map((invoice) => (
                    <tr key={invoice.id} className={TR}>
                      <td className={`${TD} font-medium`}>{invoiceNumber(invoice)}</td>
                      <td className={TD}>{invoiceMember(invoice) || t("billing.nA")}</td>
                      <td className={TD}>{formatMoney(resolveInvoiceGrossAmount(invoice))}</td>
                      <td className={TD}>{statusBadge(invoice)}</td>
                      <td className={TD}>{formatDay(invoice.due_date, i18n.language) || t("billing.nA")}</td>
                      <td className={TD}>
                        {rowActions((modal) => {
                          setSelectedInvoice(invoice);
                          setActiveModal(modal);
                        }, invoiceNumber(invoice))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );

      case "expenses":
        return (
          <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
              <div className="text-start">
                <h2 className="text-base font-semibold text-gray-900 dark:text-white">{t("billing.expenseManagement")}</h2>
                <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">{t("billing.expenseManagementDesc")}</p>
              </div>
              <Can permission="billing.manage">
                <button type="button" onClick={() => setActiveModal("expense")} className="btn btn-primary">
                  <FiPlus className="w-4 h-4" />
                  <span>{t("billing.addExpense")}</span>
                </button>
              </Can>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full" dir={isRTL ? "rtl" : "ltr"}>
                <thead>
                  <tr className="border-b border-gray-200 dark:border-gray-700">
                    {["expenseName", "category", "amount", "date", "actions"].map((key) => <th key={key} className={TH}>{t(`billing.${key}`)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {shownExpenses.length === 0 && emptyRow(5, t("billing.noExpenses"), expenses.length > 0)}
                  {shownExpenses.map((expense) => {
                    const name = expense.title || expense.description || expense.id.slice(0, 8).toUpperCase();
                    return (
                      <tr key={expense.id} className={TR}>
                        <td className={`${TD} font-medium`}>{name}</td>
                        <td className={TD}>{expense.category ? categoryLabel(expense.category) : t("billing.nA")}</td>
                        <td className={TD}>{formatMoney(Number(expense.amount ?? 0))}</td>
                        <td className={TD}>{formatDay(expenseDay(expense), i18n.language) || t("billing.nA")}</td>
                        <td className={TD}>
                          {rowActions((modal) => {
                            setSelectedExpense(expense);
                            setActiveModal(modal);
                          }, name)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );

      case "analytics":
        if (!canUseAnalytics) return null;
        return (
          <React.Suspense fallback={<TabFallback />}>
            <FinancialInsightsDashboard refreshKey={refreshKey} />
          </React.Suspense>
        );

      case "vat":
        return <SmartVatDashboard tenantId={tenantId ?? ""} refreshKey={refreshKey} />;

      // Read-only on purpose: the one place these are changed is Settings > Business & tax,
      // which invoices and the point of sale read too.
      case "tax": {
        const { tax } = gymConfig;
        const rows = [
          { label: t("billing.taxCharged"), value: tax.enabled ? tax.components.map((c) => `${c.name} ${formatNumber(c.rate, i18n.language, 3)}%`).join(", ") : t("billing.taxOff") },
          ...(tax.enabled ? [{ label: t("billing.taxPrices"), value: t(tax.pricesIncludeTax ? "billing.taxIncluded" : "billing.taxAdded") }] : []),
          { label: t("billing.taxNumber"), value: tax.number || t("billing.notSet") },
          { label: t("billing.currency"), value: gymConfig.currency },
        ];
        return (
          <div className="bg-gray-50 dark:bg-gray-800 rounded-xl p-6 text-start">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">{t("billing.taxSettings")}</h2>
            <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t("billing.taxSettingsDesc")}</p>
            <dl className="mt-4 divide-y divide-gray-200 dark:divide-gray-700">
              {rows.map((row) => (
                <div key={row.label} className="flex flex-wrap justify-between gap-2 py-3 text-sm">
                  <dt className="text-gray-600 dark:text-gray-400">{row.label}</dt>
                  <dd className="font-medium text-gray-900 dark:text-white">{row.value}</dd>
                </div>
              ))}
            </dl>
            {can("settings.manage") && (
              <Link to="/dashboard/settings?tab=business" className="btn btn-secondary mt-4 inline-flex">{t("billing.changeTax")}</Link>
            )}
          </div>
        );
      }

      default:
        return null;
    }
  };

  return (
    <div className="space-y-6" dir={isRTL ? "rtl" : "ltr"}>
      {/* Header */}
      <PageHeader
        title={t("billing.smartBillingManagement")}
        subtitle={t("billing.subtitle")}
        actions={
          <>
            <button
              type="button"
              onClick={() => {
                refresh();
                toast.success(t("billing.dataRefreshed"));
              }}
              className="btn btn-secondary"
            >
              <FiActivity className="w-4 h-4" />
              <span>{t("billing.refresh")}</span>
            </button>
            <Can permission="billing.manage">
              <button
                onClick={() => setActiveModal("addInvoice")}
                className="btn btn-primary"
              >
                <FiPlus className="w-4 h-4" />
                <span>{t("billing.addInvoice")}</span>
              </button>
            </Can>
          </>
        }
      />

      {/* Search and Filters */}
      {LISTS.includes(activeTab) && (
        <div className="flex flex-col sm:flex-row gap-4">
          {/* Search */}
          <div className="flex-1 relative">
            <FiSearch className={`absolute ${isRTL ? 'right-3' : 'left-3'} top-1/2 transform -translate-y-1/2 text-gray-500 dark:text-gray-400 w-4 h-4`} />
            <input
              type="text"
              aria-label={t("billing.searchPlaceholder")}
              placeholder={t("billing.searchPlaceholder")}
              value={filters.search}
              onChange={(e) => change({ search: e.target.value })}
              className={`w-full ${isRTL ? 'pr-10 pl-4 text-right' : 'pl-10 pr-4 text-left'} py-2 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-white/5 text-gray-900 dark:text-gray-100 placeholder-gray-500 dark:placeholder-gray-400 focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all duration-200`}
              dir={isRTL ? "rtl" : "ltr"}
            />
          </div>

          {/* Filters */}
          <div className="flex items-center gap-2">
            {activeTab !== "expenses" && (
              <select
                aria-label={t("billing.status")}
                value={filters.status}
                onChange={(e) => change({ status: e.target.value as BillingFilters["status"] })}
                className="ps-4 pe-9 py-2 rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              >
                <option value="all">{t("billing.allInvoices", { count: invoices.length })}</option>
                {INVOICE_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {t(STATUS_KEY[status])} ({invoices.filter((invoice) => invoiceStatusOn(invoice, today) === status).length})
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              aria-pressed={narrowed}
              onClick={() => setShowAdvancedFilters(true)}
              className={`p-2 rounded-lg transition-colors ${
                narrowed
                  ? "bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 border-2 border-blue-300 dark:border-blue-700"
                  : "bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"
              }`}
              aria-label={t("billing.advancedFilters")}
            >
              <FiFilter className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div role="tablist" className="mac-segmented max-w-full overflow-x-auto">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`mac-segment whitespace-nowrap ${
              activeTab === tab.id ? "mac-segment-active" : "hover:text-gray-900 dark:hover:text-white"
            }`}
          >
            <tab.icon className="w-3.5 h-3.5" />
            <span>{tab.name}</span>
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }}
        >
          {renderActiveTab()}
        </motion.div>
      </AnimatePresence>

      {/* Modals */}
      {activeModal === "addInvoice" && (
        <AddInvoiceModal isOpen onClose={closeModal} tenantId={tenantId} invoice={null} onInvoiceAdded={() => saved(t("billing.invoiceCreated"))} />
      )}
      {activeModal === "expense" && (
        <AddExpenseModal isOpen onClose={closeModal} tenantId={tenantId} expense={null} onExpenseAdded={() => saved(t("billing.expenseAdded"))} />
      )}
      {activeModal === "export" && <ExportBillingDataModal open onClose={closeModal} />}
      {editableInvoice && (activeModal === "view" || activeModal === "edit") && (
        <NewInvoiceModal
          isOpen
          onClose={closeModal}
          clients={clientOptions}
          tenantId={tenantId ?? ""}
          onSave={() => saved(t("billing.invoiceUpdated"))}
          invoice={editableInvoice}
          readOnly={activeModal === "view"}
        />
      )}
      {selectedExpense && (activeModal === "view" || activeModal === "edit") && (
        <AddExpenseModal
          isOpen
          onClose={closeModal}
          // The row as stored: the form writes every field back.
          expense={selectedExpense as Expense}
          tenantId={tenantId}
          onExpenseAdded={() => saved(t("billing.expenseUpdated"))}
          readOnly={activeModal === "view"}
        />
      )}

      <AdvancedFilterModal
        isOpen={showAdvancedFilters}
        onClose={() => setShowAdvancedFilters(false)}
        title={t("billing.advancedFilters")}
        clearLabel={t("billing.clearAllFilters")}
        onClear={() => setFilters(NO_BILLING_FILTERS)}
      >
        <AppleInput label={t("billing.dateFrom")} type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => change({ from: e.target.value })} />
        <AppleInput label={t("billing.dateTo")} type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => change({ to: e.target.value })} />
        <AppleInput label={t("billing.minimumAmount")} type="number" min={0} step="any" value={filters.min} onChange={(e) => change({ min: e.target.value })} />
        <AppleInput label={t("billing.maximumAmount")} type="number" min={0} step="any" placeholder={t("billing.noLimit")} value={filters.max} onChange={(e) => change({ max: e.target.value })} />
      </AdvancedFilterModal>
    </div>
  );
};

export default Billing;
