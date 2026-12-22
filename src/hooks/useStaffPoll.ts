import { useEffect, useRef, useState } from "react";
import { useAuth } from "../contexts/AuthContext";
import { usePermissions } from "./usePermissions";

const EVERY_MS = 60_000;

/**
 * A figure for a badge, asked for every minute and whenever `event` is fired on the
 * window. Only for staff who manage members (employee or higher, with members.manage);
 * the database refuses anyone else too. A failed check keeps the last figure: a badge
 * that blinks away would read as "dealt with".
 */
export function useStaffPoll<T>(fetcher: () => Promise<T>, none: T, event: string): T {
  const { tenantId } = useAuth();
  const { isEmployee, can } = usePermissions();
  const allowed = Boolean(tenantId) && isEmployee && can("members.manage");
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
  }, [allowed, tenantId, event]);

  return value;
}
