import React, { useState } from "react";
import { FiExternalLink } from "react-icons/fi";
import { SmartButton } from "../ui";
import Card from "./Card";
import ConfirmActionModal from "./ConfirmActionModal";
import FreeNameModal from "./FreeNameModal";
import PanelState from "./PanelState";
import { muted, pill } from "./panelStyles";
import RenamePageModal from "./RenamePageModal";
import { fetchBusinessPage, takePageName } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import type { PlatformPage } from "../../types/platformAdmin";
import { pageLink, shortLink } from "../../utils/businessPage";
import { formatDate } from "../../utils/platformAdmin";
import { PAGE_STATES } from "../../utils/platformLoops";
import { count, plural } from "../../utils/platformMetrics";

type Dialog = { kind: "rename" } | { kind: "take" | "free"; handle: string };

function Names({ page, onAsk }: { page: PlatformPage; onAsk: (dialog: Dialog) => void }) {
  return (
    <ul className="divide-y divide-gray-100 dark:divide-gray-700" aria-label="Names of the page">
      {page.names.map((n) => (
        <li key={n.handle} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2 text-sm">
          <div className="min-w-0">
            <p id={`page-name-${n.handle}`} className="break-all font-medium text-gray-900 dark:text-gray-100">{shortLink(n.handle)}</p>
            <p className={`text-xs ${muted}`}>
              {n.is_current ? "The one it uses" : "An earlier one, which still opens the page"} · since {formatDate(n.created_at)}
            </p>
          </div>
          <SmartButton size="sm" variant="secondary" aria-describedby={`page-name-${n.handle}`} onClick={() => onAsk({ kind: "take", handle: n.handle })}>
            Take away
          </SmartButton>
        </li>
      ))}
      {page.held.map((h) => (
        <li key={h.handle} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2 text-sm">
          <div className="min-w-0">
            <p id={`page-name-${h.handle}`} className={`break-all ${muted}`}>{shortLink(h.handle)}</p>
            <p className="break-words text-xs text-red-700 dark:text-red-300">Taken away {formatDate(h.created_at)}: {h.reason}</p>
          </div>
          <SmartButton size="sm" variant="secondary" aria-describedby={`page-name-${h.handle}`} onClick={() => onAsk({ kind: "free", handle: h.handle })}>
            Let it go
          </SmartButton>
        </li>
      ))}
    </ul>
  );
}

/** A business's public page: whether people can open it, how it does, and its names, which the owner can change or take away. */
export default function BusinessPageCard({ business, onChanged }: { business: { id: string; name: string }; onChanged: () => void }) {
  const { data: page, error, loading, refresh } = useRemoteData(() => fetchBusinessPage(business.id), [business.id]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const done = () => {
    setDialog(null);
    refresh();
    onChanged();
  };
  const state = page ? (PAGE_STATES[page.state] ?? PAGE_STATES.none) : null;
  const month = page?.last_30;

  return (
    <Card
      title="Public page"
      action={
        page ? (
          <SmartButton size="sm" variant="secondary" onClick={() => setDialog({ kind: "rename" })}>
            Change the name
          </SmartButton>
        ) : undefined
      }
    >
      <PanelState loading={loading} error={error} hasData={!!page} empty={false} emptyText="" onRetry={refresh}>
        {page && state && month && (
          <div className="space-y-3 text-start">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
              <span className={pill[state.tone]}>{state.label}</span>
              {page.state === "live" && page.handle ? (
                <a href={pageLink(page.handle)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 break-all font-medium text-sky-700 hover:underline dark:text-sky-300">
                  Open the page
                  <FiExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : (
                <span className={muted}>{state.why}</span>
              )}
            </div>
            <p className="text-sm text-gray-700 dark:text-gray-300">
              Last 30 days: {plural(month.views, "visit")}, {plural(month.contacts, "press", "presses")} on WhatsApp, Instagram or a map, {count(month.enquiries)} {month.enquiries === 1 ? "enquiry" : "enquiries"}.
            </p>
            {page.names.length + page.held.length > 0 ? <Names page={page} onAsk={setDialog} /> : null}
          </div>
        )}
      </PanelState>

      {page && dialog?.kind === "rename" && <RenamePageModal business={business} handle={page.handle} onClose={() => setDialog(null)} onDone={done} />}
      {dialog?.kind === "free" && <FreeNameModal handle={dialog.handle} onClose={() => setDialog(null)} onDone={done} />}
      {page && dialog?.kind === "take" && (
        <ConfirmActionModal
          isOpen
          onClose={() => setDialog(null)}
          onDone={done}
          title="Take the name away"
          subtitle={business.name}
          variant="danger"
          confirmLabel="Take it away"
          successMessage="The name is taken away"
          description={
            <>
              <span className="font-medium">{shortLink(dialog.handle)}</span> stops opening at once, for printed codes too, and nobody can choose it until you let it go.{" "}
              {dialog.handle === page.handle
                ? "The page goes on under its earlier name, or a new one made from the business’s name."
                : "The page’s other names keep working."}
            </>
          }
          action={({ reason }) => takePageName(dialog.handle, reason)}
        />
      )}
    </Card>
  );
}
