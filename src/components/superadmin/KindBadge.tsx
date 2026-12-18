import React from "react";
import { KIND_LABEL, businessKind } from "../../utils/platformAdmin";

/** "Gym" or "Personal trainer", next to a business's name in the owner console. */
export default function KindBadge({ kind }: { kind: string | null | undefined }) {
  const k = businessKind(kind);
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${
        k === "trainer"
          ? "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300"
          : "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200"
      }`}
    >
      {KIND_LABEL[k]}
    </span>
  );
}

/** "Test purchase" for an App Store plan bought in Apple's sandbox (TestFlight, App Review). */
export function TestPurchaseBadge() {
  return (
    <span
      className="inline-flex items-center whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900 dark:bg-amber-900/30 dark:text-amber-200"
      title="Bought in Apple's sandbox (TestFlight or App Review): no real money"
    >
      Test purchase
    </span>
  );
}
