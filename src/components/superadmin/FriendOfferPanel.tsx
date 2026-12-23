import React, { useEffect, useId, useState } from "react";
import { SmartButton } from "../ui";
import Card from "./Card";
import ConfirmActionModal from "./ConfirmActionModal";
import PanelState from "./PanelState";
import { panelInput, panelLabel, pill } from "./panelStyles";
import { fetchFriendOffer, saveFriendOffer } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import type { PlatformFriendOffer } from "../../types/platformAdmin";
import { FRIEND_OFFER_FIELDS, friendOfferChanges, friendOfferProblem, type FriendOfferNumbers } from "../../utils/platformControls";
import { formatDateTime } from "../../utils/platformAdmin";

type Typed = Record<keyof FriendOfferNumbers, string>;
const typedFrom = (o: FriendOfferNumbers): Typed => ({
  friend_days: String(o.friend_days), reward_days: String(o.reward_days), needed_days: String(o.needed_days), yearly_rewards: String(o.yearly_rewards),
});
const numbersFrom = (t: Typed): FriendOfferNumbers => {
  const read = (value: string) => (/^\d+$/.test(value.trim()) ? Number(value) : NaN);
  return { friend_days: read(t.friend_days), reward_days: read(t.reward_days), needed_days: read(t.needed_days), yearly_rewards: read(t.yearly_rewards) };
};

/** What inviting a friend gives, on both sides, and how many people it brought. Counts only: never who invited whom. */
export default function FriendOfferPanel() {
  const { data, error, loading, refresh } = useRemoteData(fetchFriendOffer, []);
  return (
    <Card
      title="Friend invites"
      hint="Customers send friends a link. The friend starts with free days of the personal tracker, and there are days back for whoever sent it. Pausing it is under Switches."
      action={data && <span className={data.on ? pill.green : pill.red}>{data.on ? "On" : "Paused"}</span>}
    >
      <PanelState loading={loading} error={error} hasData={!!data} empty={false} emptyText="" onRetry={refresh}>
        {data && <Offer offer={data} onSaved={refresh} />}
      </PanelState>
    </Card>
  );
}

function Offer({ offer, onSaved }: { offer: PlatformFriendOffer; onSaved: () => void }) {
  const id = useId();
  const [typed, setTyped] = useState(() => typedFrom(offer));
  const [asking, setAsking] = useState(false);
  useEffect(() => setTyped(typedFrom(offer)), [offer]);
  const numbers = numbersFrom(typed);
  const changes = friendOfferChanges(offer, numbers);
  const facts: [string, number][] = [
    ["Joined, 30 days", offer.joined_30],
    ["Joined ever", offer.joined],
    ["Kept logging", offer.active],
    ["Bought the tracker", offer.bought],
    ["On free days now", offer.running],
    ["Days waiting to be used", offer.saved_days],
  ];
  return (
    <div className="space-y-5 text-start">
      <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-gray-600 dark:text-gray-400">{label}</dt>
            <dd className="text-xl font-semibold text-gray-900 dark:text-gray-100">{value.toLocaleString("en-US")}</dd>
          </div>
        ))}
      </dl>
      <form
        noValidate
        className="space-y-4 border-t border-gray-100 pt-4 dark:border-gray-700"
        onSubmit={(e) => {
          e.preventDefault();
          if (changes.length > 0 && FRIEND_OFFER_FIELDS.every((f) => !friendOfferProblem(f, numbers[f.key]))) setAsking(true);
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FRIEND_OFFER_FIELDS.map((f) => {
            const problem = friendOfferProblem(f, numbers[f.key]);
            return (
              <div key={f.key}>
                <label htmlFor={`${id}-${f.key}`} className={panelLabel}>{f.label}</label>
                <input
                  id={`${id}-${f.key}`} type="text" inputMode="numeric" autoComplete="off" className={`mt-1 ${panelInput}`} value={typed[f.key]}
                  onChange={(e) => setTyped({ ...typed, [f.key]: e.target.value })} aria-invalid={problem ? true : undefined} aria-describedby={`${id}-${f.key}-hint`}
                />
                <p
                  id={`${id}-${f.key}-hint`} role={problem ? "alert" : undefined}
                  className={`mt-1 text-xs ${problem ? "text-red-700 dark:text-red-300" : "text-gray-600 dark:text-gray-400"}`}
                >
                  {problem ?? f.hint}
                </p>
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SmartButton type="submit" size="sm" disabled={changes.length === 0}>Save the offer</SmartButton>
          <p className="text-xs text-gray-600 dark:text-gray-400">Last changed {formatDateTime(offer.updated_at)}. Days already given are kept.</p>
        </div>
      </form>
      {asking && (
        <ConfirmActionModal
          isOpen
          onClose={() => setAsking(false)}
          onDone={() => {
            setAsking(false);
            onSaved();
          }}
          title="Change the friend offer"
          confirmLabel="Save"
          successMessage="The offer is changed"
          description={
            <>
              <ul className="list-inside list-disc">{changes.map((line) => <li key={line}>{line}</li>)}</ul>
              <p className="mt-2">People see the new numbers straight away. It holds for everyone who joins or qualifies from now on.</p>
            </>
          }
          action={({ reason }) => saveFriendOffer(numbers, reason)}
        />
      )}
    </div>
  );
}
