import React, { useCallback, useState } from "react";
import { Link } from "react-router-dom";
import { SmartButton } from "../ui";
import ConfirmActionModal from "./ConfirmActionModal";
import Pager from "./Pager";
import PanelState from "./PanelState";
import RecipeRules from "./RecipeRules";
import { chip, muted, panelInput, personLink, pill } from "./panelStyles";
import { decideRecipe, listRecipes } from "../../api/platformAdmin";
import { useDebouncedSearch } from "../../hooks/useDebouncedSearch";
import { useRemoteData } from "../../hooks/useRemoteData";
import type { PlatformRecipe, RecipeFilter } from "../../types/platformAdmin";
import { formatDate } from "../../utils/platformAdmin";
import { reportAge, reportReason } from "../../utils/platformControls";

const PAGE_SIZE = 20;
const FILTERS: { value: RecipeFilter; label: string; empty: string }[] = [
  { value: "reported", label: "Reported", empty: "No open reports." },
  { value: "flagged", label: "Figures to check", empty: "No recipe has figures that look odd." },
  { value: "hidden", label: "Hidden", empty: "No recipe is hidden." },
  { value: "all", label: "All", empty: "No recipes match." },
];
const STATE: Record<PlatformRecipe["state"], { label: string; tone: string }> = {
  live: { label: "Showing", tone: pill.green },
  waiting: { label: "Hidden by reports", tone: pill.red },
  hidden: { label: "Hidden by you", tone: pill.gray },
  unshared: { label: "Taken back", tone: pill.gray },
};

type Decision = "keep" | "hide" | "stop";

/** Recipes people share: what was reported, and every one of them. Never says who reported it. */
export default function RecipesPanel({ onChanged }: { onChanged?: () => void }) {
  const [filter, setFilter] = useState<RecipeFilter>("reported");
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<{ kind: Decision; recipe: PlatformRecipe } | null>(null);
  const [rulesTick, setRulesTick] = useState(0);
  const { input, setInput, search } = useDebouncedSearch(useCallback(() => setPage(1), []));
  const { data, error, loading, refresh } = useRemoteData(
    () => listRecipes({ filter, search, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    [filter, search, page],
  );
  const rows = data?.rows ?? [];
  const done = () => {
    setDialog(null);
    // The last one on a page can be the one just decided.
    if (rows.length === 1 && page > 1) setPage(page - 1);
    refresh();
    setRulesTick((n) => n + 1);
    onChanged?.();
  };
  const recipe = dialog?.recipe;

  return (
    <div className="space-y-8">
      <div>
        <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center">
          <input
            type="search"
            aria-label="Search recipes by name or the sharer's email"
            placeholder="Search by name or the sharer’s email"
            value={input}
            maxLength={100}
            onChange={(e) => setInput(e.target.value)}
            className={`${panelInput} md:max-w-sm`}
          />
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter recipes">
            {FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                aria-pressed={filter === f.value}
                className={chip(filter === f.value)}
                onClick={() => {
                  setFilter(f.value);
                  setPage(1);
                }}
              >
                {f.label}
                {data ? <span className="ms-1.5 tabular-nums">{data.counts[f.value]}</span> : null}
              </button>
            ))}
          </div>
        </div>

        <PanelState
          loading={loading}
          error={error}
          hasData={!!data}
          empty={rows.length === 0}
          emptyText={search ? "No recipes match." : (FILTERS.find((f) => f.value === filter)?.empty ?? "")}
          onRetry={refresh}
        >
          <ul className="space-y-4">
            {rows.map((r) => (
              <RecipeRow key={r.id} recipe={r} onDecide={(kind) => setDialog({ kind, recipe: r })} />
            ))}
          </ul>
          <Pager page={page} pageSize={PAGE_SIZE} total={data?.total ?? 0} onPage={setPage} />
        </PanelState>
      </div>

      <RecipeRules key={rulesTick} />

      {recipe && dialog && (
        <ConfirmActionModal
          isOpen
          onClose={() => setDialog(null)}
          onDone={done}
          subtitle={recipe.name}
          action={({ reason }) => decideRecipe(recipe.id, dialog.kind, reason)}
          {...DECISIONS[dialog.kind]}
        />
      )}
    </div>
  );
}

const DECISIONS: Record<
  Decision,
  { title: string; confirmLabel: string; successMessage: string; variant?: "danger" | "warning"; description: React.ReactNode }
> = {
  keep: {
    title: "Keep recipe",
    confirmLabel: "Keep recipe",
    successMessage: "Recipe kept",
    description: <p>Shows the recipe and closes its reports. New reports can’t hide it again unless its author changes it.</p>,
  },
  hide: {
    title: "Hide recipe",
    confirmLabel: "Hide recipe",
    successMessage: "Recipe hidden",
    variant: "danger",
    description: (
      <p>Nobody finds or opens it any more, and its author can’t share it again. Copies people already saved stay theirs. You can show it again with Keep.</p>
    ),
  },
  stop: {
    title: "Stop sharing",
    confirmLabel: "Stop them sharing",
    successMessage: "They can’t share recipes any more",
    variant: "warning",
    description: (
      <p>Hides every recipe this person shares and lets them share no more. The rest of their account works as before. You can allow them again below.</p>
    ),
  },
};

function RecipeRow({ recipe: r, onDecide }: { recipe: PlatformRecipe; onDecide: (kind: Decision) => void }) {
  const oldest = r.reports.length ? reportAge(r.reports[0].created_at) : null;
  const state = STATE[r.state];
  return (
    <li className="rounded-lg border border-gray-200 p-4 text-start dark:border-gray-700">
      <div className="flex flex-wrap items-center gap-2">
        <span className={state.tone}>{state.label}</span>
        {oldest && <span className={oldest.late ? pill.red : pill.amber}>{r.reports.length === 1 ? "1 report" : `${r.reports.length} reports`}, first {oldest.label}</span>}
        {r.flagged && <span className={pill.amber}>Figures to check</span>}
        {r.stopped && <span className={pill.gray}>Author stopped</span>}
      </div>
      <h2 className="mt-2 break-words text-sm font-semibold text-gray-900 dark:text-white">{r.name}</h2>
      <p className={`break-words text-sm ${muted}`}>
        {r.named ? "Shared with their name by " : "Shared anonymously by "}
        <Link to={`/superadmin/customers/${r.author_id}`} className={`${personLink} underline`}>{r.author_email ?? "no email"}</Link>
        {`, ${formatDate(r.shared_at)}. `}
        {r.people === 1 ? "1 person used it." : `${r.people} people used it.`}
      </p>
      <p className="mt-2 text-sm tabular-nums text-gray-800 dark:text-gray-200">
        One serving of {r.servings}: {r.kcal} kcal, {r.protein_g} g protein, {r.carbs_g} g carbs, {r.fat_g} g fat
      </p>
      {r.reports.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm text-gray-800 dark:text-gray-200">
          {r.reports.map((x) => (
            <li key={`${x.created_at}${x.reason}`} className="break-words">
              <span className="font-medium">{reportReason(x.reason)}</span>
              {x.note ? `: ${x.note}` : ""}
            </li>
          ))}
        </ul>
      )}
      <details className="mt-3">
        <summary className="cursor-pointer text-sm font-medium text-accent">What is in it</summary>
        <ul className="mt-2 space-y-1 text-sm text-gray-800 dark:text-gray-200">
          {r.ingredients.map((i, n) => (
            <li key={n} className="break-words">
              {i.name}, {i.amount} {i.unit}
              <span className={muted}>
                {` (per 100 ${i.unit}: ${i.kcal} kcal, ${i.protein_g} / ${i.carbs_g} / ${i.fat_g} g)`}
                {i.scanned ? ", scanned" : ""}
              </span>
              {r.odd.includes(i.name) && <span className={`${pill.amber} ms-2`}>Calories don’t fit</span>}
            </li>
          ))}
        </ul>
        {r.instructions && <p className="mt-3 whitespace-pre-wrap break-words text-sm text-gray-800 dark:text-gray-200">{r.instructions}</p>}
      </details>
      {r.state !== "unshared" && (
        <div className="mt-3 flex flex-wrap gap-2">
          {(r.reports.length > 0 || r.flagged || r.state !== "live") && !r.stopped && (
            <SmartButton size="sm" variant="secondary" onClick={() => onDecide("keep")}>Keep</SmartButton>
          )}
          {r.state !== "hidden" && <SmartButton size="sm" variant="danger" onClick={() => onDecide("hide")}>Hide recipe</SmartButton>}
          {!r.stopped && <SmartButton size="sm" variant="warning" onClick={() => onDecide("stop")}>Stop this person sharing</SmartButton>}
        </div>
      )}
    </li>
  );
}
