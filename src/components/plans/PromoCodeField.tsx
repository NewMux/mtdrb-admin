import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { promoErrorKey, quotePromoCode, type PromoQuote } from "../../api/promoCodes";
import { AppleInput } from "../AppleStyleModal";

interface Props {
  code: string;
  onCode: (code: string) => void;
  planId: string;
  memberId: string;
  /** The price before the code. */
  price: number;
  money: (amount: number) => string;
  /** What it comes to, or null while there is no code that works. */
  onQuote: (quote: PromoQuote | null) => void;
  /** The customer sent this code themselves. */
  fromCustomer: boolean;
  disabled?: boolean;
}

/** A promo code on a sale: asks the database what it takes off as it is typed. */
export default function PromoCodeField({ code, onCode, planId, memberId, price, money, onQuote, fromCustomer, disabled }: Props) {
  const { t } = useTranslation();
  const [answer, setAnswer] = useState<{ quote: PromoQuote | null; problem: string | null }>({ quote: null, problem: null });
  const tell = useRef(onQuote);
  tell.current = onQuote;
  const typed = code.trim();

  useEffect(() => {
    let live = true;
    const say = (quote: PromoQuote | null, problem: string | null) => {
      if (!live) return;
      setAnswer({ quote, problem });
      tell.current(quote);
    };
    say(null, null);
    if (typed.length < 3 || !Number.isFinite(price) || price <= 0) return () => { live = false; };
    const timer = setTimeout(() => {
      quotePromoCode(typed, planId, memberId, price).then((q) => say(q, null), (err) => say(null, promoErrorKey(err)));
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [typed, planId, memberId, price]);

  return (
    <div className="space-y-1">
      <AppleInput
        label={t("promoCodes.field")} dir="ltr" maxLength={40} autoComplete="off" autoCapitalize="characters" spellCheck={false} className="uppercase"
        value={code} onChange={(e) => onCode(e.target.value)} disabled={disabled}
      />
      {fromCustomer && <p className="text-xs text-gray-600 dark:text-gray-400">{t("promoCodes.fromCustomer")}</p>}
      {answer.problem && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{t(`promoCodes.errors.${answer.problem}`)}</p>}
      {answer.quote && (
        <p role="status" className="text-sm font-medium text-emerald-800 dark:text-emerald-300" data-testid="promo-quote">
          {t("promoCodes.quote", { off: money(answer.quote.off), final: money(answer.quote.final) })}
        </p>
      )}
    </div>
  );
}
