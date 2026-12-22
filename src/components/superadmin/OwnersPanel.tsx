import React from "react";
import Card from "./Card";
import PanelState from "./PanelState";
import { pill } from "./panelStyles";
import { listOwners } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import { formatDate, formatDateTime } from "../../utils/platformAdmin";

/** Who can open this console. Read only: owner access is given and taken away in the database. */
export default function OwnersPanel() {
  const { data, error, loading, refresh } = useRemoteData(listOwners, []);
  return (
    <Card
      title="Owner access"
      hint="Who can open this console. Adding or removing someone is done in Supabase, on purpose: a stolen session can’t make another owner."
    >
      <PanelState loading={loading} error={error} hasData={!!data} empty={data?.length === 0} emptyText="Nobody." onRetry={refresh}>
        <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {(data ?? []).map((o) => (
            <li key={`${o.email}-${o.added_at}`} className="py-3 text-start text-sm">
              <p className="flex flex-wrap items-center gap-2 font-medium text-gray-900 dark:text-gray-100">
                <span className="break-all">{o.email ?? "No email"}</span>
                {o.is_you && <span className={pill.green}>You</span>}
                {o.authenticators === 0 && <span className={pill.red}>No authenticator</span>}
              </p>
              <p className="mt-0.5 text-xs text-gray-600 dark:text-gray-400">
                Added {formatDate(o.added_at)} · last signed in {o.last_sign_in_at ? formatDateTime(o.last_sign_in_at) : "never"}
                {o.note ? ` · ${o.note}` : ""}
              </p>
            </li>
          ))}
        </ul>
      </PanelState>
    </Card>
  );
}
