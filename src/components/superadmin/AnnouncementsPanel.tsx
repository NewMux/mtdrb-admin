import React, { useState } from "react";
import { toast } from "react-hot-toast";
import { SmartButton } from "../ui";
import AnnouncementForm from "./AnnouncementForm";
import Card from "./Card";
import PanelState from "./PanelState";
import { pill } from "./panelStyles";
import { endAnnouncement, listAnnouncements } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import type { PlatformAnnouncement } from "../../types/platformAdmin";
import { formatDateTime } from "../../utils/platformAdmin";
import { audienceLabel } from "../../utils/platformControls";

const STATE = {
  live: { label: "Showing", className: pill.green },
  scheduled: { label: "Scheduled", className: pill.amber },
  ended: { label: "Ended", className: pill.gray },
} as const;

/** A line at the top of the dashboard, the customer area and the app, for whoever it is meant for. */
export default function AnnouncementsPanel() {
  const { data, error, loading, refresh } = useRemoteData(listAnnouncements, []);
  const [editing, setEditing] = useState<{ item: PlatformAnnouncement | null } | null>(null);
  const [ending, setEnding] = useState<string | null>(null);

  const end = async (item: PlatformAnnouncement) => {
    setEnding(item.id);
    try {
      await endAnnouncement(item.id);
      toast.success(item.state === "scheduled" ? "Announcement removed" : "Announcement ended");
      refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn’t work. Try again.");
    } finally {
      setEnding(null);
    }
  };

  return (
    <Card
      title="Announcements"
      hint="A message at the top of the dashboard and the customer website, in English and Arabic. People can close it. MTDRB Go shows it from its next version."
      action={
        <SmartButton size="sm" onClick={() => setEditing({ item: null })}>
          New announcement
        </SmartButton>
      }
    >
      <PanelState
        loading={loading}
        error={error}
        hasData={!!data}
        empty={data?.length === 0}
        emptyText="No announcements yet."
        onRetry={refresh}
      >
        <ul className="divide-y divide-gray-100 dark:divide-gray-700">
          {(data ?? []).map((a) => (
            <li key={a.id} className="py-3 text-start">
              <div className="flex flex-wrap items-center gap-2">
                <span className={STATE[a.state].className}>{STATE[a.state].label}</span>
                <span className={pill.gray}>{audienceLabel(a.audience)}</span>
                {a.tone === "warning" && <span className={pill.amber}>Warning</span>}
              </div>
              <p className="mt-1.5 break-words text-sm text-gray-900 dark:text-gray-100">{a.message_en}</p>
              <p className="mt-0.5 break-words text-sm text-gray-700 dark:text-gray-300" dir="rtl" lang="ar">
                {a.message_ar}
              </p>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                From {formatDateTime(a.starts_at)}
                {a.ends_at ? ` to ${formatDateTime(a.ends_at)}` : ", until you end it"}
              </p>
              {a.state !== "ended" && (
                <div className="mt-2 flex gap-2">
                  <SmartButton size="sm" variant="secondary" onClick={() => setEditing({ item: a })}>
                    Change
                  </SmartButton>
                  <SmartButton size="sm" variant="danger" loading={ending === a.id} disabled={ending !== null} onClick={() => void end(a)}>
                    {a.state === "scheduled" ? "Remove" : "End now"}
                  </SmartButton>
                </div>
              )}
            </li>
          ))}
        </ul>
      </PanelState>
      {editing && (
        <AnnouncementForm
          announcement={editing.item}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refresh();
          }}
        />
      )}
    </Card>
  );
}
