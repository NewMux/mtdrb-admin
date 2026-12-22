import React from "react";
import Card from "./Card";
import PanelState from "./PanelState";
import { fetchRemindersSummary } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import { formatDateTime } from "../../utils/platformAdmin";

/** How the businesses' automatic reminders are doing, all together. Counts only: never who got one. */
export default function RemindersPanel() {
  const { data, error, loading, refresh } = useRemoteData(fetchRemindersSummary, []);
  const facts: [string, number][] = data
    ? [
        ["Businesses using them", data.businesses],
        ["Emailed", data.emailed_7d],
        ["Shown in the app", data.in_app_7d],
        ["Sent by staff", data.by_hand_7d],
        ["Emails waiting", data.waiting_email],
        ["Had a problem", data.failed_7d],
      ]
    : [];

  return (
    <Card title="Automatic reminders" hint="Renewals, unpaid invoices, birthdays and the rest, for every business together. The last 7 days.">
      <PanelState loading={loading} error={error} hasData={!!data} empty={false} emptyText="" onRetry={refresh}>
        {data && (
          <div className="space-y-4 text-start">
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
              {facts.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-gray-600 dark:text-gray-400">{label}</dt>
                  <dd className="text-xl font-semibold text-gray-900 dark:text-gray-100">{value.toLocaleString("en-US")}</dd>
                </div>
              ))}
            </dl>
            <p className="text-sm text-gray-600 dark:text-gray-400">
              {data.email_ready
                ? `Email is working${data.seen_at ? `: last checked ${formatDateTime(data.seen_at)}` : ""}.`
                : `Email is not set up or has stopped${data.seen_at ? ` (last heard from ${formatDateTime(data.seen_at)})` : ""}. Reminders go to the app and to each business’s Follow-ups list instead.`}
            </p>
          </div>
        )}
      </PanelState>
    </Card>
  );
}
