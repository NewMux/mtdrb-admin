import { useEffect, useState } from "react";

/** A search box's text, and the trimmed value 300 ms after typing stops. */
export function useDebouncedSearch(onSearch?: () => void) {
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  useEffect(() => {
    const next = input.trim();
    if (next === search) return;
    const id = setTimeout(() => {
      setSearch(next);
      onSearch?.();
    }, 300);
    return () => clearTimeout(id);
  }, [input, search, onSearch]);
  return { input, setInput, search };
}
