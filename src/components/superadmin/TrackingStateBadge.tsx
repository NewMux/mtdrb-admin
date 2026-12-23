import React from "react";
import type { CustomerTrackingState } from "../../types/platformAdmin";
import { TRACKING_STATE_LABEL } from "../../utils/platformAdmin";

const TONE: Record<CustomerTrackingState, string> = {
  subscribed: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300",
  trial: "bg-violet-100 text-violet-800 dark:bg-violet-900/30 dark:text-violet-300",
  test: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
  free: "bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300",
  lapsed: "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300",
  none: "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300",
};

/** A customer's personal tracker: Subscribed, Free trial, Test purchase, Free access, Ended or No tracker. */
export default function TrackingStateBadge({ state }: { state: CustomerTrackingState }) {
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${TONE[state] ?? TONE.none}`}
    >
      {TRACKING_STATE_LABEL[state] ?? state}
    </span>
  );
}
