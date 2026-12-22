import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { addWater } from "../../api/portal";
import { useBodyFormat, usePortalError } from "./portalContext";
import { secondaryButton } from "./styles";

/** Adds a glass or a bottle; the minus takes a glass back. */
export default function WaterButtons({ day, waterMl, onSaved }: { day: string; waterMl: number; onSaved: () => void }) {
  const { t } = useTranslation();
  const format = useBodyFormat("metric");
  const describe = usePortalError();
  const [busy, setBusy] = useState(false);
  const add = async (ml: number) => {
    setBusy(true);
    try {
      await addWater(day, ml);
      onSaved();
    } catch (err) {
      toast.error(describe(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div role="group" aria-label={t("portal.water.title")} className="flex flex-wrap gap-2">
      {[250, 500].map((ml) => (
        <button key={ml} type="button" className={secondaryButton} disabled={busy} onClick={() => void add(ml)}>
          {t("portal.water.add", { amount: format.litres(ml) })}
        </button>
      ))}
      <button type="button" className={secondaryButton} disabled={busy || waterMl === 0} onClick={() => void add(-Math.min(250, waterMl))}>
        {t("portal.water.remove", { amount: format.litres(Math.min(250, waterMl || 250)) })}
      </button>
    </div>
  );
}
