import { useRemoteData } from "./useRemoteData";
import { fetchAppSwitches, type AppSwitches } from "../api/notices";

/** What the platform owner has paused; null while loading or unknown, when nothing is treated as paused. */
export function useAppSwitches(): AppSwitches | null {
  return useRemoteData(fetchAppSwitches, []).data;
}
