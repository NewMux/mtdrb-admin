import type { ReactNode } from "react";

// The pieces the analytics tabs share: a card, and one labelled bar per row.

export const CARD = "rounded-xl bg-gray-50 p-6 text-start dark:bg-gray-800";
export const HEADING = "mb-4 text-base font-semibold text-gray-900 dark:text-white";

/** One labelled bar per row, with its count written out. */
export const CountBars = ({ rows, empty }: { rows: Array<{ label: string; count: number; note?: string }>; empty?: string }) => {
  if (rows.length === 0) return <p className="text-sm text-gray-600 dark:text-gray-400">{empty}</p>;
  const most = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.label}>
          <div className="mb-1 flex justify-between gap-3 text-sm">
            <span className="min-w-0 text-gray-700 dark:text-gray-300">
              {r.label}
              {r.note && <span className="text-gray-500 dark:text-gray-400"> · {r.note}</span>}
            </span>
            <span className="font-medium tabular-nums text-gray-900 dark:text-white">{r.count}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/10" aria-hidden="true">
            <div className="h-2 rounded-full bg-blue-600 dark:bg-blue-500" style={{ width: `${(r.count / most) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
};

export const AnalyticsCard = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className={CARD}>
    <h3 className={HEADING}>{title}</h3>
    {children}
  </section>
);
