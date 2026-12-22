import React, { useState } from "react";
import { SmartButton } from "../ui";
import Card from "./Card";
import ConfirmActionModal from "./ConfirmActionModal";
import PanelState from "./PanelState";
import { pill } from "./panelStyles";
import { listSwitches, setSwitch } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import { formatDateTime } from "../../utils/platformAdmin";
import { SWITCHES, type SwitchInfo } from "../../utils/platformControls";

/** Parts of the product the owner can pause. The database refuses the paused ones, whatever app asks. */
export default function SwitchesPanel() {
  const { data, error, loading, refresh } = useRemoteData(listSwitches, []);
  const [target, setTarget] = useState<{ info: SwitchInfo; enabled: boolean } | null>(null);
  const stored = new Map((data ?? []).map((s) => [s.key, s]));

  return (
    <Card title="Switches" hint="Pause a part of MTDRB for everyone, on the website and in the app. Nothing is deleted.">
      <PanelState
        loading={loading}
        error={error}
        hasData={!!data}
        empty={data?.length === 0}
        emptyText="No switches."
        onRetry={refresh}
      >
        <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {SWITCHES.filter((s) => stored.has(s.key)).map((s) => {
            const row = stored.get(s.key);
            const on = row?.enabled ?? true;
            return (
              <li key={s.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 flex-1 basis-64 text-start">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-gray-900 dark:text-gray-100">
                    {s.label} <span className={on ? pill.green : pill.red}>{on ? "On" : "Paused"}</span>
                  </p>
                  <p className="mt-0.5 text-sm text-gray-600 dark:text-gray-400">When paused: {s.whenOff}</p>
                  {row?.changed && (
                    <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">Last changed {formatDateTime(row.updated_at)}</p>
                  )}
                </div>
                <SmartButton
                  size="sm"
                  variant={on ? "warning" : "primary"}
                  aria-label={`${on ? "Pause" : "Turn on"} ${s.label}`}
                  onClick={() => setTarget({ info: s, enabled: !on })}
                >
                  {on ? "Pause" : "Turn on"}
                </SmartButton>
              </li>
            );
          })}
        </ul>
      </PanelState>

      {target && (
        <ConfirmActionModal
          isOpen
          onClose={() => setTarget(null)}
          onDone={() => {
            setTarget(null);
            refresh();
          }}
          title={target.enabled ? `Turn on: ${target.info.label}` : `Pause: ${target.info.label}`}
          variant={target.enabled ? "primary" : "warning"}
          confirmLabel={target.enabled ? "Turn on" : "Pause"}
          successMessage={`${target.info.label}: ${target.enabled ? "on" : "paused"}`}
          description={<p>{target.enabled ? "It works again for everyone straight away." : target.info.whenOff}</p>}
          action={({ reason }) => setSwitch(target.info.key, target.enabled, reason)}
        />
      )}
    </Card>
  );
}
