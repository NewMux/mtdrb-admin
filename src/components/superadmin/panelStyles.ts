// Classes the Moderation and Controls panels share.

export const panelInput =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-sky-500 dark:border-gray-600 dark:bg-gray-900 dark:text-white";

export const panelLabel = "block text-sm font-medium text-gray-700 dark:text-gray-300";

export const chip = (selected: boolean) =>
  `rounded-full border px-3 py-1 text-sm ${
    selected
      ? "border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-900/20 dark:text-sky-300"
      : "border-gray-300 text-gray-700 dark:border-gray-600 dark:text-gray-300"
  }`;

const PILL = "inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium";
export const pill = {
  green: `${PILL} bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300`,
  red: `${PILL} bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300`,
  amber: `${PILL} bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200`,
  gray: `${PILL} bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200`,
};

export const personLink = "break-all text-sky-700 hover:underline dark:text-sky-300";

/** Table cells on the Growth page. */
export const table = {
  th: "px-2 py-2 text-xs font-semibold text-gray-600 dark:text-gray-300",
  rowTh: "px-2 py-2 text-start font-normal text-gray-900 dark:text-white",
  td: "px-2 py-2 text-end tabular-nums text-gray-900 dark:text-white",
};

export const muted = "text-gray-600 dark:text-gray-400";
