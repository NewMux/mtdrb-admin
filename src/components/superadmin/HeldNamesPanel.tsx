import React, { useState } from "react";
import { Link } from "react-router-dom";
import { SmartButton } from "../ui";
import FreeNameModal from "./FreeNameModal";
import PanelState from "./PanelState";
import { muted } from "./panelStyles";
import { listHeldPageNames } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import { shortLink } from "../../utils/businessPage";
import { formatDate } from "../../utils/platformAdmin";

/** Every page name the owner took away, also of businesses that are gone, with a way to let it go. */
export default function HeldNamesPanel() {
  const { data, error, loading, refresh } = useRemoteData(listHeldPageNames, []);
  const [freeing, setFreeing] = useState<string | null>(null);
  return (
    <>
      <PanelState
        loading={loading} error={error} hasData={!!data} empty={(data ?? []).length === 0} onRetry={refresh}
        emptyText="You haven’t taken a page name away. That is done on a business’s own page, under Public page."
      >
        <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {(data ?? []).map((h) => (
            <li key={h.handle} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3 text-start">
              <div className="min-w-0">
                <h2 id={`held-${h.handle}`} className="break-all text-sm font-medium text-gray-900 dark:text-white">{shortLink(h.handle)}</h2>
                <p className={`mt-0.5 break-words text-sm ${muted}`}>{h.reason}</p>
                <p className={`mt-0.5 text-xs ${muted}`}>
                  Taken {formatDate(h.created_at)} from{" "}
                  {h.tenant_id && h.business ? (
                    <Link to={`/superadmin/tenants/${h.tenant_id}`} className="text-sky-700 underline dark:text-sky-300">{h.business}</Link>
                  ) : (
                    "a business that is gone"
                  )}
                </p>
              </div>
              <SmartButton size="sm" variant="secondary" aria-describedby={`held-${h.handle}`} onClick={() => setFreeing(h.handle)}>
                Let it go
              </SmartButton>
            </li>
          ))}
        </ul>
      </PanelState>
      {freeing && (
        <FreeNameModal
          handle={freeing}
          onClose={() => setFreeing(null)}
          onDone={() => {
            setFreeing(null);
            refresh();
          }}
        />
      )}
    </>
  );
}
