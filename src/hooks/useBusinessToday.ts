import { useGymConfig } from "../contexts/gym-config-context";
import { toZonedDateString } from "../utils/periodBoundaries";

/** Today on the business's calendar (YYYY-MM-DD), whatever the browser's time zone. */
export const useBusinessToday = (): string => toZonedDateString(new Date(), useGymConfig().config.timezone);
