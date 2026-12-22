import React from "react";
import { SmartButton } from "../ui";

interface PagerProps {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}

/** "1–25 of 60" with Previous and Next; nothing when everything fits on one page. */
export default function Pager({ page, pageSize, total, onPage }: PagerProps) {
  if (total <= pageSize && page <= 1) return null;
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(page * pageSize, total);
  return (
    <div className="mt-4 flex items-center justify-between text-sm text-gray-600 dark:text-gray-400">
      <span>
        {first}–{last} of {total}
      </span>
      <div className="flex gap-2">
        <SmartButton variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous
        </SmartButton>
        <SmartButton variant="secondary" size="sm" disabled={last >= total} onClick={() => onPage(page + 1)}>
          Next
        </SmartButton>
      </div>
    </div>
  );
}
