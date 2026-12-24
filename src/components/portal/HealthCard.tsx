import { useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { fetchHealthStatus, stopHealth } from "../../api/portal";
import { useRemoteData } from "../../hooks/useRemoteData";
import { Card } from "./cards";
import { useBodyFormat, usePortalError } from "./portalContext";
import { mutedClass, secondaryButton } from "./styles";

/**
 * Apple Health on the account page: what came in from a watch or band, and how to stop it or
 * delete it. It is connected in MTDRB Go on an iPhone, which a browser cannot do, so somebody
 * who never did sees nothing here.
 */
export default function HealthCard() {
  const { t } = useTranslation();
  const format = useBodyFormat("metric");
  const describe = usePortalError();
  const state = useRemoteData(fetchHealthStatus, []);
  const [busy, setBusy] = useState(false);
  const health = state.data;
  if (!health) return null;

  const came = [
    health.days > 0 && t("portal.health.days", { count: health.days }),
    health.workouts > 0 && t("portal.health.workouts", { count: health.workouts }),
    health.weighIns > 0 && t("portal.health.weighIns", { count: health.weighIns }),
  ].filter(Boolean);
  if (!health.connected && came.length === 0) return null;

  const stop = async (forget: boolean) => {
    if (!window.confirm(forget ? t("portal.health.forgetConfirm") : t("portal.health.stopConfirm"))) return;
    setBusy(true);
    try {
      await stopHealth(forget);
      toast.success(forget ? t("toasts.portalDeleted") : t("toasts.healthStopped"));
      state.refresh();
    } catch (err) {
      toast.error(describe(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={t("watch.appleHealth")}>
      <p className={mutedClass}>
        {health.connected
          ? health.syncedAt ? t("portal.health.connectedSince", { date: format.dayOf(health.syncedAt) }) : t("portal.health.connected")
          : t("portal.health.stopped")}
      </p>
      {came.length > 0 && <p className="mt-1 text-sm text-gray-900 dark:text-white">{came.join(" · ")}</p>}
      <p className={`mt-1 ${mutedClass}`}>{t("portal.health.private")}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {health.connected && (
          <button type="button" className={secondaryButton} disabled={busy} onClick={() => void stop(false)}>{t("portal.health.stop")}</button>
        )}
        <button type="button" className={secondaryButton} disabled={busy} onClick={() => void stop(true)}>
          {health.connected ? t("portal.health.forget") : t("portal.health.delete")}
        </button>
      </div>
    </Card>
  );
}
