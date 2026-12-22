import React, { useState } from "react";
import { SmartButton } from "../ui";
import Card from "./Card";
import EditBusinessModal from "./EditBusinessModal";
import ListingVisibilityModal from "./ListingVisibilityModal";
import PanelState from "./PanelState";
import { fetchBusinessSettings } from "../../api/platformAdmin";
import { countryName } from "../../config/regions";
import { useRemoteData } from "../../hooks/useRemoteData";
import { formatDate } from "../../utils/platformAdmin";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 text-sm">
      <dt className="text-gray-500 dark:text-gray-400">{label}</dt>
      <dd className="min-w-0 break-words text-end font-medium text-gray-900 dark:text-gray-100">{children}</dd>
    </div>
  );
}

/** A business's own details and marketplace listing, which the owner can change for it. */
export default function BusinessSettingsCard({ tenantId, onChanged }: { tenantId: string; onChanged: () => void }) {
  const { data, error, loading, refresh } = useRemoteData(() => fetchBusinessSettings(tenantId), [tenantId]);
  const [dialog, setDialog] = useState<"edit" | "hide" | "show" | null>(null);
  const listing = data?.listing ?? null;
  const done = () => {
    setDialog(null);
    refresh();
    onChanged();
  };

  return (
    <Card
      title="Details"
      action={
        data ? (
          <SmartButton size="sm" variant="secondary" onClick={() => setDialog("edit")}>
            Edit details
          </SmartButton>
        ) : undefined
      }
    >
      <PanelState loading={loading} error={error} hasData={!!data} empty={false} emptyText="" onRetry={refresh}>
        {data && (
          <>
            <dl className="divide-y divide-gray-100 dark:divide-gray-700">
              <Row label="Name">{data.name}</Row>
              <Row label="Country">{data.country ? countryName(data.country, "en") : "Not set"}</Row>
              <Row label="Time zone">{data.timezone ?? "Not set (Asia/Riyadh)"}</Row>
              <Row label="Currency">{data.currency ?? "Not set"}</Row>
              <Row label="Two-step sign-in for staff">{data.two_step_required ? "Required" : "Not required"}</Row>
              <Row label="Marketplace listing">
                {listing === null
                  ? "None yet"
                  : listing.hidden
                    ? "Hidden by you"
                    : listing.published
                      ? "Published"
                      : "Not published"}
              </Row>
            </dl>
            {listing?.hidden && listing.hidden_reason && (
              <p className="mt-2 rounded-lg bg-red-50 p-2 text-start text-sm text-red-800 dark:bg-red-900/20 dark:text-red-200">
                Hidden {formatDate(listing.hidden_at)}: {listing.hidden_reason}
              </p>
            )}
            {listing && (
              <div className="mt-3 text-start">
                {listing.hidden ? (
                  <SmartButton size="sm" variant="secondary" onClick={() => setDialog("show")}>
                    Show listing again
                  </SmartButton>
                ) : (
                  <SmartButton size="sm" variant="warning" onClick={() => setDialog("hide")}>
                    Hide listing
                  </SmartButton>
                )}
              </div>
            )}
          </>
        )}
      </PanelState>

      {data && dialog === "edit" && <EditBusinessModal business={data} onClose={() => setDialog(null)} onDone={done} />}
      {data && (dialog === "hide" || dialog === "show") && (
        <ListingVisibilityModal
          action={dialog}
          business={{ id: tenantId, name: data.name }}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      )}
    </Card>
  );
}
