// What the gym set-up wizard reads and writes. Every write merges into what is stored
// now (gym_settings.metadata, tenants.metadata), so nothing another screen saved is
// lost, and every failure is thrown so the wizard can say so.

import { supabase } from "../supabaseClient";
import { DEFAULT_CURRENCY, DEFAULT_VAT_RATE } from "../config/runtimeConfig";
import { buildSettingsWrite, type GymConfigInput } from "../config/gymConfig";
import { toBusinessKind } from "../types/business";
import type { Branch, BusinessHours } from "../types";
import {
  isGymOnboarded,
  PLAN_TEMPLATES,
  withOnboardingDone,
  withOnboardingStep,
  type OnboardingStepId,
  type PlanTemplateId,
} from "../utils/gymOnboarding";
import { isSubscriptionEntitled } from "../utils/subscriptionEntitlement";
import { withTimeout } from "../utils/withTimeout";
import { api } from "./client";
import { fetchGymSettings, GYM_LOGOS_BUCKET, saveGymSettings } from "./settings";

type Metadata = Record<string, unknown>;
const asMetadata = (value: unknown): Metadata =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Metadata) : {};

const problem = (error: { message?: string } | null | undefined): Error =>
  error instanceof Error ? error : new Error(error?.message || "");

// --- Who is sent to the wizard ------------------------------------------------

export interface OnboardingCandidate {
  tenantId: string;
  role: string;
  user: { user_metadata?: Record<string, unknown> | null };
}

/**
 * True for the admin of a paid gym that has not been through the wizard. Anyone else
 * (other staff, a personal trainer's business, an unpaid gym) is never sent there, and a
 * check that fails sends no one: this only decides which screen opens first, never what
 * anyone may do. Gyms that finished the old wizard, which recorded it on the login or in
 * tenants.metadata, count as done.
 */
export async function needsGymOnboarding({ tenantId, role, user }: OnboardingCandidate): Promise<boolean> {
  if (role !== "admin" || user.user_metadata?.onboarding_completed === true) return false;
  try {
    return await withTimeout(checkOnboarding(tenantId), 4000, "Timed out checking the gym's set-up");
  } catch (err) {
    console.warn("Could not check the gym's set-up:", err);
    return false;
  }
}

async function checkOnboarding(tenantId: string): Promise<boolean> {
  const settings = await supabase.from("gym_settings").select("metadata").eq("tenant_id", tenantId).maybeSingle();
  if (settings.error) throw settings.error;
  if (isGymOnboarded(settings.data?.metadata)) return false;

  const [tenant, plan] = await Promise.all([
    supabase.from("tenants").select("kind, metadata").eq("id", tenantId).maybeSingle(),
    supabase
      .from("platform_subscriptions")
      .select("status, plan_tier, trial_end, current_period_end, grace_until")
      .eq("tenant_id", tenantId)
      .maybeSingle(),
  ]);
  if (tenant.error) throw tenant.error;
  if (plan.error) throw plan.error;
  const row = tenant.data as { kind?: unknown; metadata?: unknown } | null;
  if (toBusinessKind(row?.kind) === "trainer") return false;
  if (asMetadata(row?.metadata).onboarding_completed === true) return false;
  return Boolean(plan.data) && isSubscriptionEntitled(plan.data);
}

// --- gym_settings ----------------------------------------------------------------

/** Reads the settings, applies `change` to the metadata and saves; a new row starts from the platform's defaults. */
async function changeSettings(
  tenantId: string,
  change: (metadata: Metadata) => { metadata: Metadata; currency?: string; vat_enabled?: boolean; vat_rate?: number },
): Promise<void> {
  const { data: current, error: readError } = await fetchGymSettings(tenantId);
  if (readError) throw problem(readError);
  const { error } = await saveGymSettings({
    tenant_id: tenantId,
    ...(current ? {} : { currency: DEFAULT_CURRENCY, vat_enabled: DEFAULT_VAT_RATE > 0, vat_rate: DEFAULT_VAT_RATE }),
    ...change(asMetadata(current?.metadata)),
  });
  if (error) throw problem(error);
}

export async function saveOnboardingStep(tenantId: string, step: OnboardingStepId): Promise<void> {
  await changeSettings(tenantId, (metadata) => ({ metadata: withOnboardingStep(metadata, step) }));
}

/** Records on the gym that the wizard is over (finished or skipped), for every admin. */
export async function completeOnboarding(tenantId: string, skipped: boolean): Promise<void> {
  await changeSettings(tenantId, (metadata) => ({ metadata: withOnboardingDone(metadata, new Date(), skipped) }));
}

// --- Step 1: the gym --------------------------------------------------------------

export interface GymDetails {
  name: string;
  language: string;
  config: GymConfigInput;
  /** A new logo to upload, if one was chosen */
  logo: File | null;
}

async function uploadLogo(tenantId: string, file: File): Promise<string> {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120);
  const path = `logos/${tenantId}/${crypto.randomUUID()}_${safeName}`;
  const { error } = await supabase.storage.from(GYM_LOGOS_BUCKET).upload(path, file);
  if (error) throw problem(error);
  return path;
}

/**
 * Saves the gym's name, language, region, tax, business details and logo. `nextStep` is
 * recorded with them, unless the gym is already through the wizard: a step on record
 * would send a gym the old wizard set up (configured_at only) back to it.
 */
export async function saveGymDetails(tenantId: string, details: GymDetails, nextStep: OnboardingStepId): Promise<void> {
  const logoPath = details.logo ? await uploadLogo(tenantId, details.logo) : null;

  const { data: tenant, error: tenantReadError } = await supabase
    .from("tenants")
    .select("metadata")
    .eq("id", tenantId)
    .maybeSingle();
  if (tenantReadError) throw problem(tenantReadError);
  const { error: tenantError } = await supabase
    .from("tenants")
    .update({
      name: details.name,
      // Merged: has_plans and the other flags the sign-up put here stay.
      metadata: {
        ...asMetadata((tenant as { metadata?: unknown } | null)?.metadata),
        country: details.config.country,
        language: details.language,
        currency: details.config.currency,
        timezone: details.config.timezone,
        vat_enabled: details.config.tax.enabled,
        vat_number: details.config.tax.number,
      } as never,
    })
    .eq("id", tenantId);
  if (tenantError) throw problem(tenantError);

  await changeSettings(tenantId, (current) => {
    const { metadata, ...columns } = buildSettingsWrite(details.config, current, new Date());
    const next = {
      ...metadata,
      general: {
        ...asMetadata(metadata.general),
        gym_name: details.name,
        language: details.language,
        ...(logoPath ? { logo_url: logoPath } : {}),
      },
    };
    return { ...columns, metadata: isGymOnboarded(current) ? next : withOnboardingStep(next, nextStep) };
  });
}

// --- Step 2: the main location -----------------------------------------------------

/** The gym's first location: the wizard edits it when there is one, instead of adding another. */
export async function fetchMainBranch(tenantId: string): Promise<Branch | null> {
  const { data, error } = await api.branches.getAll();
  if (error) throw problem(error);
  const own = (data ?? []).filter((branch) => branch.tenant_id === tenantId);
  return own.sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")))[0] ?? null;
}

export interface MainBranchInput {
  name: string;
  address: string;
  phone: string;
  email: string;
  hours: BusinessHours;
}

export async function saveMainBranch(tenantId: string, id: string | null, input: MainBranchInput): Promise<void> {
  // null, not undefined, so clearing a field on a second run clears it in the database.
  const blank = (text: string) => (text.trim() || null) as string | undefined;
  const fields = {
    name: input.name.trim(),
    address: blank(input.address),
    phone: blank(input.phone),
    email: blank(input.email),
    business_hours: input.hours,
  };
  const { error } = id
    ? await api.branches.update(id, fields)
    : await api.branches.create({ ...fields, tenant_id: tenantId, is_active: true } as Omit<Branch, "id" | "created_at">);
  if (error) throw problem(error);
}

// --- Step 4: the first plans ---------------------------------------------------------

export interface PlanSummary {
  id: string;
  name: string;
  price: number;
  duration: number;
}

export async function fetchPlanSummaries(tenantId: string): Promise<PlanSummary[]> {
  const { data, error } = await supabase
    .from("plans")
    .select("id, name, price, duration")
    .eq("tenant_id", tenantId)
    .order("duration", { ascending: true });
  if (error) throw problem(error);
  return (data ?? []).map((row) => ({ id: row.id, name: row.name, price: Number(row.price), duration: Number(row.duration) }));
}

export async function createPlansFromTemplates(
  tenantId: string,
  plans: ReadonlyArray<{ id: PlanTemplateId; name: string; price: number }>,
): Promise<void> {
  if (plans.length === 0) return;
  const { error } = await supabase.from("plans").insert(
    plans.map(({ id, name, price }) => ({
      tenant_id: tenantId,
      name: name.trim(),
      price,
      duration: PLAN_TEMPLATES.find((template) => template.id === id)!.days,
      features: [],
      status: "active" as const,
    })),
  );
  if (error) throw problem(error);
}

// --- Members, for the import, check-in and app steps ----------------------------------

export interface OnboardingMember {
  id: string;
  name: string;
  email: string;
  phone: string;
  connected: boolean;
}

/** The newest members (at most 200, enough to pick someone to try things with) and how many there are. */
export async function fetchOnboardingMembers(tenantId: string): Promise<{ members: OnboardingMember[]; total: number }> {
  const { data, error, count } = await supabase
    .from("members")
    .select("*", { count: "exact" })
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw problem(error);
  const members = (data ?? []).map((row) => ({
    id: row.id,
    name: `${row.first_name ?? ""} ${row.last_name ?? ""}`.trim() || row.email || "",
    email: row.email ?? "",
    phone: row.phone ?? "",
    connected: Boolean((row as { user_id?: string | null }).user_id),
  }));
  return { members, total: count ?? members.length };
}
