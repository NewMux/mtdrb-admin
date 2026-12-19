import React from "react";
import { Link } from "react-router-dom";
import { FiArrowDownRight, FiArrowUpRight, FiMinus } from "react-icons/fi";
import { formatPercentChange } from "../../utils/platformMetrics";

export interface StatTileDelta {
  /** Percent change (percentChange()); null shows nothing. */
  percent: number | null;
  /** What it is compared with, e.g. "vs 30 days ago". */
  label?: string;
  /** For figures where going down is good (MRR lost, refunds). */
  downIsGood?: boolean;
}

interface StatTileProps {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  /** Makes the whole tile a link. */
  to?: string;
  delta?: StatTileDelta | null;
  /** Extra content under the value, such as a sparkline. */
  children?: React.ReactNode;
}

function Delta({ percent, label, downIsGood = false }: StatTileDelta) {
  if (percent === null || !Number.isFinite(percent)) return null;
  const Icon = percent > 0 ? FiArrowUpRight : percent < 0 ? FiArrowDownRight : FiMinus;
  const good = percent === 0 ? null : (percent > 0) !== downIsGood;
  const tone =
    good === null
      ? "text-gray-600 dark:text-gray-300"
      : good
        ? "text-emerald-700 dark:text-emerald-400"
        : "text-red-700 dark:text-red-400";
  return (
    <p className={`mt-1 inline-flex items-center gap-1 text-xs font-medium ${tone}`}>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        {formatPercentChange(percent)}
        {label ? <span className="font-normal text-gray-600 dark:text-gray-300"> {label}</span> : null}
      </span>
    </p>
  );
}

/** One figure on an owner-console page: a label, the value, an optional change and hint. */
export default function StatTile({ label, value, hint, to, delta, children }: StatTileProps) {
  const body = (
    <>
      <p className="text-sm font-medium text-gray-600 dark:text-gray-400">{label}</p>
      <p className="mt-1 text-2xl font-bold tabular-nums text-gray-900 dark:text-white">{value}</p>
      {delta ? <Delta {...delta} /> : null}
      {hint ? <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{hint}</p> : null}
      {children}
    </>
  );
  const frame = "block rounded-xl border border-gray-200 bg-white p-4 text-start dark:border-gray-700 dark:bg-gray-800";
  return to ? (
    <Link to={to} className={`${frame} transition-colors hover:border-sky-400`}>
      {body}
    </Link>
  ) : (
    <div className={frame}>{body}</div>
  );
}
