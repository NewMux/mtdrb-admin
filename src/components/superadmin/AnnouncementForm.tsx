import React, { useId, useState } from "react";
import { toast } from "react-hot-toast";
import { SmartButton, UnifiedModal } from "../ui";
import { panelInput, panelLabel } from "./panelStyles";
import { saveAnnouncement } from "../../api/platformAdmin";
import type { AnnouncementAudience, PlatformAnnouncement } from "../../types/platformAdmin";
import { AUDIENCES, isoToLocal, localToIso } from "../../utils/platformControls";

const MAX = 300;

interface AnnouncementFormProps {
  /** The one to change; null to write a new one. */
  announcement: PlatformAnnouncement | null;
  onClose: () => void;
  onSaved: () => void;
}

/** Writes or changes an announcement, in English and Arabic. Mount it only while it is open. */
export default function AnnouncementForm({ announcement, onClose, onSaved }: AnnouncementFormProps) {
  const id = useId();
  const [audience, setAudience] = useState<AnnouncementAudience>(announcement?.audience ?? "everyone");
  const [tone, setTone] = useState<"info" | "warning">(announcement?.tone ?? "info");
  const [en, setEn] = useState(announcement?.message_en ?? "");
  const [ar, setAr] = useState(announcement?.message_ar ?? "");
  const [starts, setStarts] = useState(announcement ? isoToLocal(announcement.starts_at) : "");
  const [ends, setEnds] = useState(isoToLocal(announcement?.ends_at ?? null));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const started = announcement?.state === "live";

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (en.trim().length < 3 || ar.trim().length < 3) {
      setError("Write the message in both languages.");
      return;
    }
    const startsAt = started ? null : localToIso(starts);
    const endsAt = localToIso(ends);
    if (endsAt && Date.parse(endsAt) <= Math.max(Date.now(), startsAt ? Date.parse(startsAt) : 0)) {
      setError("It must end after it starts, and in the future.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await saveAnnouncement({ id: announcement?.id, audience, tone, messageEn: en, messageAr: ar, startsAt, endsAt });
      toast.success("Announcement saved");
      onSaved();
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
      title={announcement ? "Change announcement" : "New announcement"}
      slideFrom="center"
      maxWidth="md"
      footer={
        <div className="flex justify-end gap-3">
          <SmartButton type="button" variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </SmartButton>
          <SmartButton type="submit" form={`${id}-form`} loading={saving} disabled={saving}>
            {announcement ? "Save" : "Publish"}
          </SmartButton>
        </div>
      }
    >
      <form id={`${id}-form`} onSubmit={submit} className="space-y-4 text-start">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${id}-audience`} className={panelLabel}>
              Who sees it
            </label>
            <select
              id={`${id}-audience`}
              value={audience}
              onChange={(e) => setAudience(e.target.value as AnnouncementAudience)}
              className={`${panelInput} mt-1 pr-9`}
            >
              {AUDIENCES.map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-tone`} className={panelLabel}>
              Look
            </label>
            <select
              id={`${id}-tone`}
              value={tone}
              onChange={(e) => setTone(e.target.value as "info" | "warning")}
              className={`${panelInput} mt-1 pr-9`}
            >
              <option value="info">News (blue)</option>
              <option value="warning">Warning (amber)</option>
            </select>
          </div>
        </div>
        <div>
          <label htmlFor={`${id}-en`} className={panelLabel}>
            Message in English
          </label>
          <textarea id={`${id}-en`} rows={3} maxLength={MAX} value={en} onChange={(e) => setEn(e.target.value)} className={`${panelInput} mt-1`} dir="ltr" lang="en" />
        </div>
        <div>
          <label htmlFor={`${id}-ar`} className={panelLabel}>
            Message in Arabic
          </label>
          <textarea id={`${id}-ar`} rows={3} maxLength={MAX} value={ar} onChange={(e) => setAr(e.target.value)} className={`${panelInput} mt-1`} dir="rtl" lang="ar" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${id}-starts`} className={panelLabel}>
              Starts (empty: now)
            </label>
            <input id={`${id}-starts`} type="datetime-local" value={starts} disabled={started} onChange={(e) => setStarts(e.target.value)} className={`${panelInput} mt-1 disabled:opacity-60`} />
          </div>
          <div>
            <label htmlFor={`${id}-ends`} className={panelLabel}>
              Ends (empty: until you end it)
            </label>
            <input id={`${id}-ends`} type="datetime-local" value={ends} onChange={(e) => setEnds(e.target.value)} className={`${panelInput} mt-1`} />
          </div>
        </div>
        {started && (
          <p className="text-xs text-gray-600 dark:text-gray-400">
            People who already closed it won’t see it again. For something new, end this one and write another.
          </p>
        )}
        {error && (
          <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300" role="alert">
            {error}
          </p>
        )}
      </form>
    </UnifiedModal>
  );
}
