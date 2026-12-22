import { fetchRequestCounts, REQUESTS_CHANGED_EVENT, type RequestCounts } from "../api/customers";
import { useStaffPoll } from "./useStaffPoll";

const NONE: RequestCounts = { join: 0, change: 0 };

/** Join and membership requests from MTDRB Go that nobody has answered yet, for the bell and the badges. */
export const usePendingRequests = (): RequestCounts => useStaffPoll(fetchRequestCounts, NONE, REQUESTS_CHANGED_EVENT);
