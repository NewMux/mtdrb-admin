import React, { useId } from "react";

interface CardProps {
  title: string;
  /** A line under the title, e.g. where the figures come from. */
  hint?: React.ReactNode;
  /** Shown at the end of the title row, e.g. a link or a button. */
  action?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

/** A titled panel on an owner-console page; the title names the region for screen readers. */
export default function Card({ title, hint, action, className = "", children }: CardProps) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className={`rounded-xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800 ${className}`}
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0 text-start">
          <h2 id={titleId} className="text-base font-semibold text-gray-900 dark:text-white">
            {title}
          </h2>
          {hint ? <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{hint}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}
