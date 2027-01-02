import React from "react";
import { useOutletContext, useSearchParams } from "react-router-dom";
import CommunitiesPanel from "../../components/superadmin/CommunitiesPanel";
import HeldNamesPanel from "../../components/superadmin/HeldNamesPanel";
import ListingsPanel from "../../components/superadmin/ListingsPanel";
import RecipesPanel from "../../components/superadmin/RecipesPanel";
import ReportsPanel from "../../components/superadmin/ReportsPanel";
import { useCurrentInView } from "../../hooks/useCurrentInView";
import type { SuperAdminOutletContext } from "./SuperAdminLayout";

const TABS = [
  { key: "reports", label: "Reports", hint: "What people reported in communities. Apple expects each one answered within a day." },
  { key: "communities", label: "Communities", hint: "Every community, its owner and how big it is. A post is shown only when somebody reports it." },
  { key: "recipes", label: "Recipes", hint: "Recipes people share in Discover. Apple expects each report answered within a day." },
  { key: "marketplace", label: "Marketplace", hint: "Listings as customers see them. Hiding one doesn’t touch the business’s account or plan." },
  { key: "names", label: "Page names", hint: "Names you took away from public pages. Nobody can choose one until you let it go." },
] as const;
type TabKey = (typeof TABS)[number]["key"];

/** What people put in public: community reports, communities, recipes, marketplace listings and the names of pages. */
export default function Moderation() {
  const [params, setParams] = useSearchParams();
  const context = useOutletContext<SuperAdminOutletContext | undefined>();
  const tab: TabKey = TABS.find((t) => t.key === params.get("tab"))?.key ?? "reports";
  const current = TABS.find((t) => t.key === tab) ?? TABS[0];
  const changed = () => context?.refreshNeedsYou();
  const tabs = useCurrentInView<HTMLDivElement>(tab);

  return (
    <div className="space-y-5">
      <div className="text-start">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Moderation</h1>
        <p className="text-sm text-gray-600 dark:text-gray-400">{current.hint}</p>
      </div>
      <div ref={tabs} className="flex gap-1 overflow-x-auto border-b border-gray-200 dark:border-gray-700" role="group" aria-label="Moderation sections">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-pressed={tab === t.key}
            onClick={() => setParams(t.key === "reports" ? {} : { tab: t.key }, { replace: true })}
            className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${
              tab === t.key
                ? "border-accent text-accent"
                : "border-transparent text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-100"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <section
        aria-label={current.label}
        className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800"
      >
        {tab === "reports" && <ReportsPanel onChanged={changed} />}
        {tab === "communities" && <CommunitiesPanel onChanged={changed} />}
        {tab === "recipes" && <RecipesPanel onChanged={changed} />}
        {tab === "marketplace" && <ListingsPanel />}
        {tab === "names" && <HeldNamesPanel />}
      </section>
    </div>
  );
}
