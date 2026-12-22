// The customer area's look: one column, white cards on a light surface, text that
// passes AA in both themes, and buttons tall enough for a thumb (it is mostly used on
// a phone).
export { inputClass, labelClass } from "../members/goalFormat";

export const cardClass =
  "rounded-2xl border border-gray-200 bg-white p-5 text-start dark:border-gray-700 dark:bg-gray-800";
export const headingClass = "text-base font-semibold text-gray-900 dark:text-white";
export const mutedClass = "text-sm text-gray-600 dark:text-gray-300";
export const primaryButton =
  "inline-flex min-h-[2.5rem] items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60";
export const secondaryButton =
  "inline-flex min-h-[2.5rem] items-center justify-center gap-2 rounded-xl border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-60 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:hover:bg-gray-700";
export const linkButton =
  "inline-flex min-h-[1.75rem] items-center rounded text-sm font-medium text-blue-700 underline underline-offset-2 hover:text-blue-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60 dark:text-blue-300 dark:hover:text-blue-200";
export const noteClass =
  "rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100";
export const errorClass = "text-sm text-red-700 dark:text-red-300";
