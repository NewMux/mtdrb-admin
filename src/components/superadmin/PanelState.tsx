import React from "react";
import { SmartLoading } from "../ui";

interface PanelStateProps {
  loading: boolean;
  error: string | null;
  /** There is something to show already, so loading and errors stay small. */
  hasData: boolean;
  empty: boolean;
  emptyText: string;
  onRetry: () => void;
  children: React.ReactNode;
}

/** A panel's loading, error and empty states around its list. */
export default function PanelState({ loading, error, hasData, empty, emptyText, onRetry, children }: PanelStateProps) {
  return (
    <>
      {error && (
        <div className="mb-3 rounded-lg bg-red-50 p-3 text-start text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300" role="alert">
          {error}{" "}
          <button type="button" className="underline" onClick={onRetry}>
            Try again
          </button>
        </div>
      )}
      {!hasData && loading ? (
        <SmartLoading message="Loading…" />
      ) : hasData && empty ? (
        <p className="py-6 text-center text-sm text-gray-600 dark:text-gray-400">{emptyText}</p>
      ) : hasData ? (
        <div className={`transition-opacity ${loading ? "opacity-60" : ""}`}>{children}</div>
      ) : null}
    </>
  );
}
