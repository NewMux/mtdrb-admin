import React, { useId, useState } from "react";
import { Link } from "react-router-dom";
import { SmartButton } from "../ui";
import ConfirmActionModal from "./ConfirmActionModal";
import PanelState from "./PanelState";
import { chip, muted, panelInput, panelLabel, personLink } from "./panelStyles";
import { allowRecipes, fetchRecipeRules, setBlockedTerm } from "../../api/platformAdmin";
import { useRemoteData } from "../../hooks/useRemoteData";
import { formatDate } from "../../utils/platformAdmin";

type Dialog = { kind: "add" } | { kind: "remove"; term: string } | { kind: "allow"; userId: string; email: string | null };

/** The words a shared recipe may not use, the exceptions to them, and who may not share. */
export default function RecipeRules() {
  const id = useId();
  const { data, error, loading, refresh } = useRemoteData(fetchRecipeRules, []);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [term, setTerm] = useState("");
  const [allowed, setAllowed] = useState(false);
  const close = () => setDialog(null);
  const done = () => {
    setDialog(null);
    setTerm("");
    refresh();
  };
  const words = (isAllowed: boolean) => (data?.terms ?? []).filter((t) => t.allowed === isAllowed);

  return (
    <div className="border-t border-gray-200 pt-6 text-start dark:border-gray-700">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-gray-900 dark:text-white">Words a recipe can’t use</h2>
          <p className={`mt-0.5 text-sm ${muted}`}>In its name, ingredients or instructions. Phone numbers, links and @names are always refused.</p>
        </div>
        <SmartButton size="sm" variant="secondary" onClick={() => { setAllowed(false); setDialog({ kind: "add" }); }}>Add a word</SmartButton>
      </div>
      <PanelState loading={loading} error={error} hasData={!!data} empty={false} emptyText="" onRetry={refresh}>
        {[false, true].map((isAllowed) => (
          <div key={String(isAllowed)} className="mt-4">
            <h3 className={panelLabel}>{isAllowed ? "Exceptions, allowed although they contain a blocked word" : "Blocked"}</h3>
            {words(isAllowed).length === 0 && <p className={`mt-1 text-sm ${muted}`}>None.</p>}
            <ul className="mt-2 flex flex-wrap gap-2">
              {words(isAllowed).map((t) => (
                <li key={t.term}>
                  <button type="button" dir="auto" className={chip(false)} aria-label={`Take ${t.term} off the list`} onClick={() => setDialog({ kind: "remove", term: t.term })}>
                    {t.term} <span aria-hidden="true">×</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {data && data.stopped.length > 0 && (
          <div className="mt-6">
            <h3 className={panelLabel}>People who can’t share</h3>
            <ul className="divide-y divide-gray-100 dark:divide-gray-700">
              {data.stopped.map((p) => (
                <li key={p.user_id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
                  <div className="min-w-0">
                    <Link to={`/superadmin/customers/${p.user_id}`} className={`${personLink} underline`}>{p.email ?? "no email"}</Link>
                    <p className={`break-words ${muted}`}>{[formatDate(p.created_at), p.reason].filter(Boolean).join(": ")}</p>
                  </div>
                  <SmartButton size="sm" variant="secondary" onClick={() => setDialog({ kind: "allow", userId: p.user_id, email: p.email })}>Let them share again</SmartButton>
                </li>
              ))}
            </ul>
          </div>
        )}
      </PanelState>

      {dialog?.kind === "add" && (
        <ConfirmActionModal
          isOpen
          onClose={close}
          onDone={done}
          title="Add a word"
          confirmLabel="Add the word"
          successMessage="Word list changed"
          description={
            <>
              <label htmlFor={`${id}-term`} className={panelLabel}>Word or words, in English or Arabic</label>
              <input id={`${id}-term`} dir="auto" value={term} maxLength={60} autoComplete="off" onChange={(e) => setTerm(e.target.value)} className={`${panelInput} mt-1`} />
              <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="What it does">
                <button type="button" aria-pressed={!allowed} className={chip(!allowed)} onClick={() => setAllowed(false)}>Block it</button>
                <button type="button" aria-pressed={allowed} className={chip(allowed)} onClick={() => setAllowed(true)}>Allow it</button>
              </div>
              <p className="mt-3">
                {allowed
                  ? "For a phrase that is fine although it contains a blocked word, such as “turkey ham”."
                  : "New recipes with it are refused. Recipes already shared are not changed."}
              </p>
            </>
          }
          action={({ reason }) => setBlockedTerm(term, allowed ? "allowed" : "blocked", reason)}
        />
      )}
      {dialog?.kind === "remove" && (
        <ConfirmActionModal
          isOpen
          onClose={close}
          onDone={done}
          title="Take a word off the list"
          subtitle={dialog.term}
          confirmLabel="Take it off"
          successMessage="Word list changed"
          description={<p>Recipes shared from now on are no longer checked for it.</p>}
          action={({ reason }) => setBlockedTerm(dialog.term, "none", reason)}
        />
      )}
      {dialog?.kind === "allow" && (
        <ConfirmActionModal
          isOpen
          onClose={close}
          onDone={done}
          title="Let them share again"
          subtitle={dialog.email ?? undefined}
          confirmLabel="Let them share"
          successMessage="They can share recipes again"
          description={<p>They can share new recipes. What you hid stays hidden until you keep it.</p>}
          action={({ reason }) => allowRecipes(dialog.userId, reason)}
        />
      )}
    </div>
  );
}
