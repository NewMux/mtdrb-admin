import { useAuth } from "../contexts/AuthContext";
import { usePermissions } from "./usePermissions";
import { usePoll } from "./usePoll";

/**
 * A figure for a badge, asked for every minute and whenever `event` is fired on the
 * window. Only for staff who manage members (employee or higher, with members.manage);
 * the database refuses anyone else too.
 */
export function useStaffPoll<T>(fetcher: () => Promise<T>, none: T, event: string): T {
  const { tenantId } = useAuth();
  const { isEmployee, can } = usePermissions();
  return usePoll(fetcher, none, { allowed: Boolean(tenantId) && isEmployee && can("members.manage"), event, subject: tenantId ?? "" });
}
