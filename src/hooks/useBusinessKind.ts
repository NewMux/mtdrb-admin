import { useAuth } from "../contexts/AuthContext";
import type { BusinessKind } from "../types/business";

/**
 * Whether the signed-in login runs a gym or a personal trainer's business. A trainer's
 * dashboard has no staff list, front-desk check-in, point of sale, branches or team,
 * as in MTDRB Go (mtdrb-go/lib/access.ts). This only arranges the screens: the
 * database rules are the same for both.
 */
export function useBusinessKind(): { kind: BusinessKind; isTrainer: boolean } {
  const { userMetadata } = useAuth();
  const kind: BusinessKind = userMetadata?.business_kind === "trainer" ? "trainer" : "gym";
  return { kind, isTrainer: kind === "trainer" };
}
