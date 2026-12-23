import { useEffect, useRef, useState } from "react";

const EVERY_MS = 60_000;

interface PollOptions {
  /** Nothing is asked for, and the answer is `none`, until this is true. */
  allowed: boolean;
  /** Fired on window when the answer has changed for a reason we know of. */
  event: string;
  /** Whose answer it is, and in what language: a new one is asked for at once. */
  subject?: string;
}

/**
 * Something asked for every minute, when `event` is fired and when the tab is looked at
 * again. A failed check keeps the last answer: a badge that blinks away would read as
 * "dealt with".
 */
export function usePoll<T>(fetcher: () => Promise<T>, none: T, { allowed, event, subject = "" }: PollOptions): T {
  const [value, setValue] = useState<T>(none);
  const latest = useRef({ fetcher, none });
  latest.current = { fetcher, none };

  useEffect(() => {
    if (!allowed) {
      setValue(latest.current.none);
      return;
    }
    let live = true;
    const load = () => {
      // A tab in the background asks again when it is looked at.
      if (document.visibilityState === "hidden") return;
      latest.current
        .fetcher()
        .then((next) => {
          if (live) setValue((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
        })
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, EVERY_MS);
    window.addEventListener(event, load);
    document.addEventListener("visibilitychange", load);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener(event, load);
      document.removeEventListener("visibilitychange", load);
    };
  }, [allowed, event, subject]);

  return value;
}
