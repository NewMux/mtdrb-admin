import React from "react";
import { SmartButton } from "../ui/DesignSystem";

interface RemotePanelProps<T> {
  /** What is being loaded, as it reads after "Couldn’t load" and "Loading": "what people use". */
  what: string;
  state: { data: T | null; error: string | null; loading: boolean; refresh: () => void };
  children: (data: T) => React.ReactNode;
}

/** A part of a page that loads by itself, so one failing leaves the others: what went wrong and Try again, a grey block, or the content. */
export default function RemotePanel<T>({ what, state, children }: RemotePanelProps<T>) {
  const { data, error, loading, refresh } = state;
  if (error) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-start dark:border-red-800 dark:bg-red-900/20">
        <p className="text-sm text-red-700 dark:text-red-300" role="alert">
          Couldn’t load {what}: {error}
        </p>
        <SmartButton className="mt-3" size="sm" variant="secondary" onClick={refresh}>
          Try again
        </SmartButton>
      </div>
    );
  }
  if (!data) {
    return (
      <div aria-busy="true" className="h-64 animate-pulse rounded-xl bg-gray-100 dark:bg-gray-700/50">
        <span className="sr-only">Loading {what}…</span>
      </div>
    );
  }
  return <div className={loading ? "opacity-60 transition-opacity" : ""}>{children(data)}</div>;
}
