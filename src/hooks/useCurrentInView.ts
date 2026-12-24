import { useEffect, useRef } from "react";

/**
 * For a row of links or tabs that scrolls sideways on a phone: brings the current one into view
 * whenever `key` changes. Only the row moves, never the page.
 */
export function useCurrentInView<T extends HTMLElement>(key: string) {
  const row = useRef<T>(null);
  useEffect(() => {
    const current = row.current?.querySelector('[aria-current="page"], [aria-pressed="true"]');
    if (!row.current || !current) return;
    const frame = row.current.getBoundingClientRect();
    const item = current.getBoundingClientRect();
    if (item.left < frame.left) row.current.scrollLeft -= frame.left - item.left + 16;
    else if (item.right > frame.right) row.current.scrollLeft += item.right - frame.right + 16;
  }, [key]);
  return row;
}
