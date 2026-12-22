import { useEffect, useState } from "react";
import { fetchRequestCounts, REQUESTS_CHANGED_EVENT, type RequestCounts } from "../api/customers";
import { useAuth } from "../contexts/AuthContext";
import { usePermissions } from "./usePermissions";

const NONE: RequestCounts = { join: 0, change: 0 };
const EVERY_MS = 60_000;

/**
 * Join and membership requests from MTDRB Go that nobody has answered yet, for the
 * bell and the badges. Only for staff who can answer them (employee or higher, with
 * members.manage); the database gives anyone else zero too. A failed check keeps the
 * last figure: a badge that blinks away would read as "answered".
 */
export function usePendingRequests(): RequestCounts {
  const { tenantId } = useAuth();
  const { isEmployee, can } = usePermissions();
  const mayAnswer = Boolean(tenantId) && isEmployee && can("members.manage");
  const [counts, setCounts] = useState<RequestCounts>(NONE);

  useEffect(() => {
    if (!mayAnswer) {
      setCounts(NONE);
      return;
    }
    let live = true;
    const load = () => {
      // A tab in the background asks again when it is looked at.
      if (document.visibilityState === "hidden") return;
      fetchRequestCounts()
        .then((next) => {
          if (live) setCounts((was) => (was.join === next.join && was.change === next.change ? was : next));
        })
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, EVERY_MS);
    window.addEventListener(REQUESTS_CHANGED_EVENT, load);
    document.addEventListener("visibilitychange", load);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener(REQUESTS_CHANGED_EVENT, load);
      document.removeEventListener("visibilitychange", load);
    };
  }, [mayAnswer, tenantId]);

  return counts;
}
