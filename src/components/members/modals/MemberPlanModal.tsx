import * as React from "react";
import { toast } from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { UnifiedModal } from "../../ui/UnifiedModal";
import { SmartButton } from "../../ui/DesignSystem";
import { AppleInput, AppleSelect } from "../../AppleStyleModal";
import { useAuth } from "../../../contexts/AuthContext";
import { useGymConfig } from "../../../contexts/gym-config-context";
import {
  assignMemberPlan,
  MembershipPlanError,
  listActivePlans,
  type ActivePlan,
  type PlanAssignment,
  type PaymentMethod,
  PLAN_PAYMENT_METHODS,
} from "../../../api/membershipPlans";
import { fetchPromoCodeWaiting, PROMO_ERRORS, type PromoQuote } from "../../../api/promoCodes";
import { formatMoney } from "../../../utils/formatMoney";
import { taxRateToApply } from "../../../config/gymConfig";
import { getCurrencyDecimals, splitVat } from "../../../utils/invoiceMath";
import { formatDay } from "../goalFormat";
import { toZonedDateString } from "../../../utils/periodBoundaries";
import PromoCodeField from "../../plans/PromoCodeField";

interface MemberPlanModalProps {
  isOpen: boolean;
  onClose: () => void;
  member: { id: string; name: string; planEnd?: string | null };
  onDone: (result: PlanAssignment) => void;
}

/** Put a member on a plan, or renew them on it. The dates are worked out by the database. */
export default function MemberPlanModal({ isOpen, onClose, member, onDone }: MemberPlanModalProps) {
  const { t, i18n } = useTranslation();
  const { tenantId } = useAuth();
  const { config } = useGymConfig();
  const decimals = getCurrencyDecimals(config.currency);

  const [plans, setPlans] = React.useState<ActivePlan[]>([]);
  const [loadingPlans, setLoadingPlans] = React.useState(true);
  const [planId, setPlanId] = React.useState("");
  const [price, setPrice] = React.useState("");
  const [saving, setSaving] = React.useState(false);
  const [recordSale, setRecordSale] = React.useState(true);
  const [paymentMethod, setPaymentMethod] = React.useState<PaymentMethod>("cash");
  const [error, setError] = React.useState<string | null>(null);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const [promo, setPromo] = React.useState("");
  const [quote, setQuote] = React.useState<PromoQuote | null>(null);
  // What the customer sent with their request from the app: the plan and the code.
  const [sent, setSent] = React.useState<{ code: string; planId: string | null } | null>(null);

  const stillPaid = Boolean(member.planEnd) && (member.planEnd as string).slice(0, 10) >= toZonedDateString(new Date(), config.timezone);
  const [continueFromEnd, setContinueFromEnd] = React.useState(stillPaid);

  React.useEffect(() => {
    if (!isOpen || !tenantId) return;
    let cancelled = false;
    setLoadingPlans(true);
    setLoadFailed(false);
    listActivePlans(tenantId)
      .then((rows) => !cancelled && setPlans(rows))
      .catch(() => !cancelled && setLoadFailed(true))
      .finally(() => !cancelled && setLoadingPlans(false));
    return () => {
      cancelled = true;
    };
  }, [isOpen, tenantId]);

  React.useEffect(() => {
    if (!isOpen) return;
    let live = true;
    fetchPromoCodeWaiting(member.id)
      .then((found) => {
        if (!live || !found) return;
        setSent(found);
        setPromo((typed) => typed || found.code);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [isOpen, member.id]);

  // The plan they asked for, unless one was chosen meanwhile.
  React.useEffect(() => {
    const plan = sent?.planId ? plans.find((p) => p.id === sent.planId) : undefined;
    if (!plan) return;
    setPlanId((chosen) => {
      if (!chosen) setPrice(plan.price.toFixed(decimals));
      return chosen || plan.id;
    });
  }, [sent, plans, decimals]);

  const selected = plans.find((p) => p.id === planId);
  // What the invoice will say: the plan's price with the business's tax, as assign_member_plan() works it out.
  const money = (amount: number) => formatMoney(amount, config.currency, i18n.language);
  const toCollect = splitVat(quote?.final ?? Number(price), taxRateToApply(config), config.tax.pricesIncludeTax, config.currency);

  const choose = (id: string) => {
    setPlanId(id);
    const plan = plans.find((p) => p.id === id);
    setPrice(plan ? plan.price.toFixed(decimals) : "");
    setError(null);
  };

  const submit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!selected) return;
    const amount = Number(price);
    if (price.trim() === "" || !Number.isFinite(amount) || amount < 0) {
      setError(t("membershipPlans.pricePlaceholder"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const result = await assignMemberPlan(member.id, selected.id, {
        renew: stillPaid && continueFromEnd,
        price: amount,
        invoice: recordSale && amount > 0,
        paymentMethod,
        promoCode: amount > 0 ? promo : null,
      });
      toast.success(
        t("membershipPlans.applied", { name: member.name, plan: result.planName, date: formatDay(result.expiryDate, i18n.language) }),
      );
      onDone(result);
    } catch (e) {
      const hint = e instanceof MembershipPlanError ? e.hint : null;
      const refused = PROMO_ERRORS.find((k) => k === hint);
      setError(
        hint === "member_frozen" ? t("members.lifecycle.errors.member_frozen")
          : refused ? t(`promoCodes.errors.${refused}`)
          : t("membershipPlans.failed"),
      );
    } finally {
      setSaving(false);
    }
  };

  const footer = (
    <>
      <SmartButton variant="secondary" onClick={onClose} disabled={saving}>
        {t("common.cancel")}
      </SmartButton>
      <SmartButton variant="primary" onClick={() => submit()} loading={saving} disabled={!selected}>
        {saving ? t("membershipPlans.saving") : t("membershipPlans.save")}
      </SmartButton>
    </>
  );

  return (
    <UnifiedModal
      isOpen={isOpen}
      onClose={onClose}
      title={t("membershipPlans.changePlan")}
      subtitle={member.name}
      footer={footer}
      maxWidth="md"
    >
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-gray-600 dark:text-gray-400 text-start">
          {member.planEnd
            ? t("membershipPlans.currentEnd", { date: formatDay(member.planEnd, i18n.language) })
            : t("membershipPlans.noCurrentEnd")}
        </p>

        {!loadingPlans && plans.length === 0 ? (
          <p className="text-sm text-amber-700 dark:text-amber-300 text-start">{t("membershipPlans.noPlansHint")}</p>
        ) : (
          <>
            <AppleSelect
              label={t("membershipPlans.selectPlan")}
              aria-label={t("membershipPlans.selectPlan")}
              value={planId}
              onChange={(e) => choose(e.target.value)}
              disabled={loadingPlans || saving}
            >
              <option value="">{t("membershipPlans.noPlan")}</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </AppleSelect>

            {selected && (
              <>
                <p className="text-xs text-gray-500 dark:text-gray-400 text-start">
                  {t("membershipPlans.daysOfAccess", { count: selected.duration })}
                </p>
                <AppleInput
                  label={`${t("membershipPlans.priceLabel")} (${config.currency})`}
                  type="number"
                  min="0"
                  step={decimals === 0 ? "1" : `0.${"0".repeat(decimals - 1)}1`}
                  aria-label={t("membershipPlans.priceLabel")}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  disabled={saving}
                />
                {Number(price) > 0 && (
                  <PromoCodeField
                    code={promo}
                    onCode={setPromo}
                    planId={planId}
                    memberId={member.id}
                    price={Number(price)}
                    money={money}
                    onQuote={setQuote}
                    fromCustomer={sent !== null && sent.code === promo.trim().toUpperCase()}
                    disabled={saving}
                  />
                )}
                {toCollect.vat > 0 && (
                  <p className="text-sm font-medium text-gray-900 dark:text-white text-start" data-testid="to-collect">
                    {t("membershipPlans.toCollect", { total: money(toCollect.gross), tax: money(toCollect.vat), name: config.tax.name })}
                  </p>
                )}
                {Number(price) > 0 && quote?.final !== 0 ? (
                  <div className="space-y-3">
                    <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300 text-start">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={recordSale}
                        onChange={(e) => setRecordSale(e.target.checked)}
                        disabled={saving}
                      />
                      <span>{t("membershipPlans.recordSale")}</span>
                    </label>
                    {recordSale && (
                      <AppleSelect
                        label={t("membershipPlans.paymentMethod")}
                        aria-label={t("membershipPlans.paymentMethod")}
                        value={paymentMethod}
                        onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                        disabled={saving}
                      >
                        {PLAN_PAYMENT_METHODS.map((m) => (
                          <option key={m} value={m}>
                            {t(`membershipPlans.methods.${m}`)}
                          </option>
                        ))}
                      </AppleSelect>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-gray-500 dark:text-gray-400 text-start">{t("membershipPlans.freeNoInvoice")}</p>
                )}
                {stillPaid ? (
                  <label className="flex items-start gap-2 text-sm text-gray-700 dark:text-gray-300 text-start">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={continueFromEnd}
                      onChange={(e) => setContinueFromEnd(e.target.checked)}
                      disabled={saving}
                    />
                    <span>{t("membershipPlans.continueFromEnd")}</span>
                  </label>
                ) : (
                  <p className="text-xs text-gray-500 dark:text-gray-400 text-start">{t("membershipPlans.startsToday")}</p>
                )}
              </>
            )}
          </>
        )}

        {(error || loadFailed) && (
          <p className="text-sm text-red-600 dark:text-red-400 text-start" role="alert">
            {error ?? t("membershipPlans.loadFailed")}
          </p>
        )}
      </form>
    </UnifiedModal>
  );
}
