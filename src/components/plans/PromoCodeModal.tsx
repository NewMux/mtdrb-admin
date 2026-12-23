import { useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { deletePromoCode, promoErrorKey, savePromoCode, type PromoCode } from "../../api/promoCodes";
import { getCurrencyDecimals } from "../../utils/invoiceMath";
import { AppleInput, AppleSelect, AppleToggle } from "../AppleStyleModal";
import { SmartButton } from "../ui/DesignSystem";
import { UnifiedModal } from "../ui/UnifiedModal";

interface Props {
  code: PromoCode | null;
  plans: Array<{ id: string; name: string }>;
  currency: string;
  onClose: () => void;
  onDone: () => void;
}

/** Makes a promo code, or changes one. */
export default function PromoCodeModal({ code, plans, currency, onClose, onDone }: Props) {
  const { t } = useTranslation();
  const [form, setForm] = useState(() => ({
    code: code?.code ?? "", kind: code?.kind ?? ("percent" as const), value: code ? String(code.value) : "",
    some: (code?.planIds.length ?? 0) > 0, planIds: code?.planIds ?? [], startsOn: code?.startsOn ?? "", endsOn: code?.endsOn ?? "",
    maxUses: code?.maxUses ? String(code.maxUses) : "", newOnly: code?.newOnly ?? false, inApp: code?.inApp ?? true, active: code?.active ?? true,
  }));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (change: Partial<typeof form>) => {
    setForm((f) => ({ ...f, ...change }));
    setProblem(null);
  };
  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await action();
      toast.success(done);
      onDone();
    } catch (err) {
      setProblem(t(`promoCodes.errors.${promoErrorKey(err)}`));
      setBusy(false);
    }
  };
  const save = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    if (form.some && form.planIds.length === 0) return setProblem(t("promoCodes.choosePlans"));
    void run(() => savePromoCode(code?.id ?? null, {
      code: form.code, kind: form.kind, value: Number(form.value), planIds: form.some ? form.planIds : [],
      startsOn: form.startsOn || null, endsOn: form.endsOn || null, maxUses: form.maxUses ? Number(form.maxUses) : null,
      newOnly: form.newOnly, inApp: form.inApp, active: form.active,
    }), t("toasts.promoCodeSaved", { code: form.code.trim().toUpperCase() }));
  };
  const decimals = form.kind === "amount" ? getCurrencyDecimals(currency) : 0;

  return (
    <UnifiedModal
      isOpen onClose={onClose} title={t(code ? "promoCodes.edit" : "promoCodes.add")} maxWidth="md"
      footer={
        <>
          <SmartButton variant="secondary" onClick={onClose} disabled={busy}>{t("common.cancel")}</SmartButton>
          <SmartButton variant="primary" onClick={() => save()} loading={busy}>{t("common.save")}</SmartButton>
        </>
      }
    >
      <form onSubmit={save} className="space-y-4">
        <AppleInput
          label={t("promoCodes.fields.code")} required dir="ltr" maxLength={20} autoComplete="off" autoCapitalize="characters" spellCheck={false}
          className="uppercase" placeholder="SUMMER20" value={form.code} onChange={(e) => set({ code: e.target.value })}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <AppleSelect label={t("promoCodes.fields.kind")} value={form.kind} onChange={(e) => set({ kind: e.target.value === "amount" ? "amount" : "percent" })}>
            <option value="percent">{t("promoCodes.kinds.percent")}</option>
            <option value="amount">{t("promoCodes.kinds.amount", { currency })}</option>
          </AppleSelect>
          <AppleInput
            label={t(form.kind === "percent" ? "promoCodes.fields.percent" : "promoCodes.fields.amount", { currency })} type="number" required
            min={decimals ? 1 / 10 ** decimals : 1} max={form.kind === "percent" ? 100 : 999999} step={1 / 10 ** decimals}
            value={form.value} onChange={(e) => set({ value: e.target.value })}
          />
          <AppleInput label={t("promoCodes.fields.startsOn")} type="date" value={form.startsOn} onChange={(e) => set({ startsOn: e.target.value })} />
          <AppleInput label={t("promoCodes.fields.endsOn")} type="date" min={form.startsOn || undefined} value={form.endsOn} onChange={(e) => set({ endsOn: e.target.value })} />
          <AppleInput label={t("promoCodes.fields.maxUses")} type="number" min={1} max={100000} step={1} placeholder={t("promoCodes.noLimit")} value={form.maxUses} onChange={(e) => set({ maxUses: e.target.value })} />
          <AppleSelect label={t("promoCodes.fields.plans")} value={form.some ? "some" : "all"} onChange={(e) => set({ some: e.target.value === "some" })}>
            <option value="all">{t("promoCodes.allPlans")}</option>
            <option value="some">{t("promoCodes.somePlans")}</option>
          </AppleSelect>
        </div>
        {form.some && (
          <fieldset className="space-y-2">
            <legend className="sr-only">{t("promoCodes.fields.plans")}</legend>
            {plans.map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-sm text-gray-800 dark:text-gray-200">
                <input
                  type="checkbox" checked={form.planIds.includes(p.id)}
                  onChange={(e) => set({ planIds: e.target.checked ? [...form.planIds, p.id] : form.planIds.filter((id) => id !== p.id) })}
                />
                {p.name}
              </label>
            ))}
          </fieldset>
        )}
        <AppleToggle label={t("promoCodes.fields.newOnly")} checked={form.newOnly} onChange={(newOnly) => set({ newOnly })} />
        <AppleToggle label={t("promoCodes.fields.inApp")} checked={form.inApp} onChange={(inApp) => set({ inApp })} />
        <AppleToggle label={t("promoCodes.fields.active")} checked={form.active} onChange={(active) => set({ active })} />
        <button type="submit" className="hidden" tabIndex={-1} aria-hidden="true" />
        {problem && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{problem}</p>}
        {code && code.uses === 0 && (
          <button
            type="button" className="text-sm font-medium text-red-700 hover:underline dark:text-red-300" disabled={busy}
            onClick={() => void run(() => deletePromoCode(code.id), t("toasts.promoCodeDeleted", { code: code.code }))}
          >
            {t("promoCodes.delete")}
          </button>
        )}
      </form>
    </UnifiedModal>
  );
}
