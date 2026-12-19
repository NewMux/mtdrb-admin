import React from "react";
import type { RangeDays } from "../../types/platformAdmin";
import { RANGE_DAYS, rangeLabel } from "../../utils/platformMetrics";

interface RangePickerProps {
  value: RangeDays;
  onChange: (days: RangeDays) => void;
  /** The group's accessible name. */
  label?: string;
}

/** 7 days · 30 days · 90 days · 12 months, as a group of toggle buttons (one pressed). */
export default function RangePicker({ value, onChange, label = "Date range" }: RangePickerProps) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex rounded-lg border border-gray-200 bg-gray-100 p-0.5 dark:border-gray-600 dark:bg-gray-700"
    >
      {RANGE_DAYS.map((days) => {
        const pressed = days === value;
        return (
          <button
            key={days}
            type="button"
            aria-pressed={pressed}
            onClick={() => {
              if (!pressed) onChange(days);
            }}
            className={`whitespace-nowrap rounded-md px-3 py-1 text-sm font-medium transition-colors ${
              pressed
                ? "bg-white text-gray-900 shadow-sm dark:bg-gray-900 dark:text-white"
                : "text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white"
            }`}
          >
            {rangeLabel(days)}
          </button>
        );
      })}
    </div>
  );
}
