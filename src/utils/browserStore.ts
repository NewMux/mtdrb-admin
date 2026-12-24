// What this browser remembers for us. Some private windows and strict settings refuse the
// storage and throw as soon as it is touched: then nothing is remembered, and all else works.

export function recall(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function remember(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Not remembered.
  }
}
