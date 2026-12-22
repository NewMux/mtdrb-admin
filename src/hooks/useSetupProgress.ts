import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabaseClient";
import { useAuth } from "../contexts/auth-context";
import { useGymConfig } from "../contexts/gym-config-context";
import { fetchMarketplaceProfile } from "../api/customers";
import { fetchGymSettings } from "../api/settings";
import { listStaff } from "../api/staff";
import { buildChecklist, type ChecklistInput, type ChecklistItem } from "../utils/setupChecklist";
import { useBusinessKind } from "./useBusinessKind";

type CountedTable = "plans" | "members" | "classes" | "invoices" | "attendance_member_identities" | "attendance_events";

async function count(table: CountedTable, tenantId: string): Promise<number> {
  const { count: n, error } = await supabase
    .from(table)
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId);
  if (error) throw error;
  return n ?? 0;
}

async function hasGymLogo(tenantId: string): Promise<boolean> {
  const { data, error } = await fetchGymSettings(tenantId);
  if (error) throw error;
  const general = data?.metadata?.general as { logo_url?: unknown } | undefined;
  return typeof general?.logo_url === "string" && general.logo_url !== "";
}

type Facts = Omit<ChecklistInput, "configured">;

async function readFacts(tenantId: string, isTrainer: boolean): Promise<Facts> {
  const [plans, members, classes, listing] = await Promise.all([
    count("plans", tenantId),
    count("members", tenantId),
    count("classes", tenantId),
    fetchMarketplaceProfile(tenantId),
  ]);
  const shared = { plans, members, classes, listed: listing?.published === true };
  // A trainer's list has none of the rest, so it isn't asked for.
  if (isTrainer) return { ...shared, logo: false, team: 0, checkIns: 0, invoices: 0 };
  const [invoices, credentials, visits, staff, gymLogo] = await Promise.all([
    count("invoices", tenantId),
    count("attendance_member_identities", tenantId),
    count("attendance_events", tenantId),
    listStaff(),
    hasGymLogo(tenantId),
  ]);
  return {
    ...shared,
    invoices,
    checkIns: credentials + visits,
    team: Math.max(0, staff.length - 1),
    logo: gymLogo || Boolean(listing?.logoPath),
  };
}

/**
 * What the business has set up so far, from live data, for its admin. `items` is null
 * for anyone else, while loading, or if something can't be read - callers show nothing
 * rather than a wrong "0 of 9".
 */
export function useSetupProgress(refreshKey?: number): { items: ChecklistItem[] | null } {
  const { tenantId, userMetadata } = useAuth();
  const { config, loading: configLoading } = useGymConfig();
  const { kind, isTrainer } = useBusinessKind();
  const isAdmin = userMetadata?.role === "admin";
  const [facts, setFacts] = useState<Facts | null>(null);

  const load = useCallback(async () => {
    if (!tenantId || !isAdmin) {
      setFacts(null);
      return;
    }
    try {
      setFacts(await readFacts(tenantId, isTrainer));
    } catch {
      setFacts(null);
    }
  }, [tenantId, isAdmin, isTrainer]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  if (!facts || !isAdmin || configLoading) return { items: null };
  return { items: buildChecklist({ configured: config.configured, ...facts }, kind) };
}
