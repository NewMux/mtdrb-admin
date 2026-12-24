import React, { useId, useState } from "react";
import { toast } from "react-hot-toast";
import { SmartButton, UnifiedModal } from "../ui";
import { muted, panelInput, panelLabel } from "./panelStyles";
import { renameBusinessPage } from "../../api/platformAdmin";
import { shortLink, tidyHandle } from "../../utils/businessPage";

interface RenamePageModalProps {
  business: { id: string; name: string };
  /** The name its page has now. */
  handle: string | null;
  onClose: () => void;
  onDone: () => void;
}

/** Gives a business another name for its page. Mount it only while it is open. */
export default function RenamePageModal({ business, handle, onClose, onDone }: RenamePageModalProps) {
  const id = useId();
  const [typed, setTyped] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // A dash at the end is only somebody still typing.
  const next = tidyHandle(typed).replace(/^-+|-+$/g, "");
  const canSave = next.length >= 3 && next !== handle && reason.trim().length >= 3 && !saving;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      await renameBusinessPage(business.id, next, reason);
      toast.success("The page has its new name");
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn’t work. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <UnifiedModal
      isOpen
      onClose={onClose}
      title="Change the page’s name"
      subtitle={business.name}
      slideFrom="center"
      maxWidth="md"
      footer={
        <div className="flex justify-end gap-3">
          <SmartButton type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </SmartButton>
          <SmartButton type="submit" form={`${id}-form`} loading={saving} disabled={!canSave}>
            Change it
          </SmartButton>
        </div>
      }
    >
      <form id={`${id}-form`} onSubmit={submit} className="space-y-4 text-start">
        <p className="text-sm text-gray-700 dark:text-gray-300">
          {handle ? <>Links and printed codes with <span className="font-medium">{shortLink(handle)}</span> keep working.</> : "The page opens once the business has a plan, or publishes in the marketplace."}
        </p>
        <div>
          <label htmlFor={`${id}-name`} className={panelLabel}>New name</label>
          <input
            id={`${id}-name`} value={typed} maxLength={80} autoComplete="off" autoCapitalize="none" spellCheck={false} dir="ltr"
            aria-describedby={`${id}-name-hint`} onChange={(e) => setTyped(e.target.value)} className={`${panelInput} mt-1`}
          />
          <p id={`${id}-name-hint`} className={`mt-1 break-all text-xs ${muted}`}>
            {next ? shortLink(next) : "3 to 30 letters (a to z), numbers and dashes."}
          </p>
        </div>
        <div>
          <label htmlFor={`${id}-reason`} className={panelLabel}>Reason (saved in the activity log)</label>
          <textarea id={`${id}-reason`} value={reason} rows={2} maxLength={500} onChange={(e) => setReason(e.target.value)} className={`${panelInput} mt-1`} />
        </div>
        {error && (
          <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300" role="alert">
            {error}
          </p>
        )}
      </form>
    </UnifiedModal>
  );
}
