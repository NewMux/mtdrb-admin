import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FiPlus, FiTag } from "react-icons/fi";
import { fetchPromoCodes, fetchPromoCodeUses, type PromoCode, type PromoState } from "../../api/promoCodes";
import { useGymConfig } from "../../contexts/gym-config-context";
import { useRemoteData } from "../../hooks/useRemoteData";
import { formatMoney } from "../../utils/formatMoney";
import { formatDay } from "../members/goalFormat";
import { SmartButton } from "../ui/DesignSystem";
import { UnifiedModal } from "../ui/UnifiedModal";
import PromoCodeModal from "./PromoCodeModal";

const muted = "text-sm text-gray-600 dark:text-gray-400";
const TONE: Record<PromoState, string> = {
  on: "bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200",
  early: "bg-blue-50 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200",
  off: "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-100",
  ended: "bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-100",
  used_up: "bg-amber-50 text-amber-800 dark:bg-amber-900/30 dark:text-amber-200",
};

/** The discounts a business gives on its own plans, and what each has brought in. */
export default function PromoCodes({ plans }: { plans: Array<{ id: string; name: string }> }) {
  const { t, i18n } = useTranslation();
  const { config } = useGymConfig();
  const money = (n: number) => formatMoney(n, config.currency, i18n.language);
  const day = (iso: string) => formatDay(iso.slice(0, 10), i18n.language);
  const { data, error, refresh } = useRemoteData(fetchPromoCodes, []);
  const [editing, setEditing] = useState<PromoCode | "new" | null>(null);
  const [looking, setLooking] = useState<PromoCode | null>(null);

  const terms = (c: PromoCode) => [
    c.planIds.length === 0 ? t("promoCodes.allPlans") : c.planIds.map((id) => plans.find((p) => p.id === id)?.name).filter(Boolean).join(i18n.language.startsWith("ar") ? "، " : ", "),
    c.startsOn && c.state === "early" ? t("promoCodes.from", { day: day(c.startsOn) }) : null,
    c.endsOn ? t("promoCodes.until", { day: day(c.endsOn) }) : null,
    c.newOnly ? t("promoCodes.newOnly") : null,
    c.inApp ? null : t("promoCodes.deskOnly"),
  ].filter(Boolean).join(" · ");

  return (
    <section aria-labelledby="promo-codes" className="card rounded-3xl p-5 text-start dark:border-gray-700 dark:bg-gray-800">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id="promo-codes" className="text-base font-semibold text-gray-900 dark:text-white">{t("promoCodes.title")}</h2>
          <p className={muted}>{t("promoCodes.subtitle")}</p>
        </div>
        <SmartButton variant="secondary" size="sm" icon={<FiPlus className="h-4 w-4" aria-hidden="true" />} onClick={() => setEditing("new")}>{t("promoCodes.add")}</SmartButton>
      </div>
      {error && !data ? (
        <div role="alert" className="mt-4">
          <p className="text-sm text-red-700 dark:text-red-300">{t("promoCodes.loadFailed")}</p>
          <button type="button" className="mt-2 text-sm text-sky-700 hover:underline dark:text-sky-400" onClick={refresh}>{t("common.retry")}</button>
        </div>
      ) : !data ? (
        <p role="status" className={`mt-4 ${muted}`}>{t("common.loading")}</p>
      ) : data.length === 0 ? (
        <p className={`mt-4 ${muted}`}>{t("promoCodes.empty")}</p>
      ) : (
        <ul className="mt-4 divide-y divide-gray-200 dark:divide-gray-700">
          {data.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3" data-testid="promo-code">
              <FiTag className="h-4 w-4 shrink-0 text-gray-500 dark:text-gray-400" aria-hidden="true" />
              <div className="min-w-0 flex-1 basis-56">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span dir="ltr" className="font-mono font-semibold text-gray-900 dark:text-white">{c.code}</span>
                  <span className="text-sm text-gray-900 dark:text-white">{t("promoCodes.off", { amount: c.kind === "percent" ? new Intl.NumberFormat(i18n.language, { style: "percent", maximumFractionDigits: 2 }).format(c.value / 100) : money(c.value) })}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE[c.state]}`}>{t(`promoCodes.states.${c.state}`)}</span>
                </p>
                <p className={muted}>{terms(c)}</p>
              </div>
              <p className="basis-56 text-sm text-gray-800 dark:text-gray-200">
                {c.maxUses ? t("promoCodes.usedOf", { count: c.uses, max: c.maxUses }) : t("promoCodes.used", { count: c.uses })}
                {c.uses > 0 && <span className={`block ${muted}`}>{t("promoCodes.money", { given: money(c.given), sold: money(c.sold) })}</span>}
              </p>
              <div className="flex gap-2">
                {c.uses > 0 && <SmartButton variant="ghost" size="sm" aria-label={t("promoCodes.whoNamed", { code: c.code })} onClick={() => setLooking(c)}>{t("promoCodes.who")}</SmartButton>}
                <SmartButton variant="secondary" size="sm" aria-label={t("promoCodes.editNamed", { code: c.code })} onClick={() => setEditing(c)}>{t("common.edit")}</SmartButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <PromoCodeModal
          code={editing === "new" ? null : editing} plans={plans} currency={config.currency}
          onClose={() => setEditing(null)} onDone={() => { setEditing(null); refresh(); }}
        />
      )}
      {looking && <UsesModal code={looking} money={money} day={day} onClose={() => setLooking(null)} />}
    </section>
  );
}

function UsesModal({ code, money, day, onClose }: { code: PromoCode; money: (n: number) => string; day: (iso: string) => string; onClose: () => void }) {
  const { t } = useTranslation();
  const { data, error } = useRemoteData(() => fetchPromoCodeUses(code.id), [code.id]);
  return (
    <UnifiedModal isOpen onClose={onClose} title={t("promoCodes.whoNamed", { code: code.code })} maxWidth="md">
      {error && !data ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">{t("promoCodes.loadFailed")}</p>
      ) : !data ? (
        <p role="status" className={muted}>{t("common.loading")}</p>
      ) : (
        <ul className="divide-y divide-gray-200 dark:divide-gray-700">
          {data.map((u, i) => (
            <li key={i} className="flex items-baseline justify-between gap-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="font-medium text-gray-900 dark:text-white">{u.name ?? t("promoCodes.deletedMember")}</span>
                <span className={`block ${muted}`}>{[u.plan, day(u.at)].filter(Boolean).join(" · ")}</span>
              </span>
              <span className="tabular-nums text-gray-900 dark:text-white">{t("promoCodes.off", { amount: money(u.off) })}</span>
            </li>
          ))}
        </ul>
      )}
    </UnifiedModal>
  );
}
