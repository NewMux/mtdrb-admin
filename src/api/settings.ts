import { supabase } from "../supabaseClient";
import {
  DEFAULT_CURRENCY,
  DEFAULT_LANGUAGE,
  DEFAULT_TIMEZONE,
  DEFAULT_VAT_RATE,
} from "../config/runtimeConfig";
import type { Database } from "../types/supabase";

// The real `gym_settings` table only has these columns (verified directly
// against the Supabase schema). Anything that isn't one of these - gym name,
// profile fields, security policy, etc. - has no column to land in and must
// go through `metadata` (jsonb) or a different table/API entirely.
type GymSettingsTable = Database["public"]["Tables"]["gym_settings"];
/** What can be written: everything but the business has a default. */
export type GymSettings = Pick<GymSettingsTable["Insert"], "tenant_id"> &
  Partial<Pick<GymSettingsTable["Row"], "id" | "currency" | "vat_enabled" | "vat_rate" | "created_at" | "updated_at" | "metadata">>;

export interface SettingsResponse {
  data: GymSettings | null;
  error: Error | null;
}

export const GYM_LOGOS_BUCKET = "gym-logos";

/** Where the gym's logo (general.logo_url, a path in a public bucket) is shown from. */
export const gymLogoUrl = (path: string): string =>
  supabase.storage.from(GYM_LOGOS_BUCKET).getPublicUrl(path).data.publicUrl;

/** What the business was called when it signed up (tenants.name), or "" if it cannot be read. */
export const fetchBusinessName = async (tenantId: string): Promise<string> => {
  const { data } = await supabase.from("tenants").select("name").eq("id", tenantId).maybeSingle();
  return ((data as { name?: string | null } | null)?.name ?? "").trim();
};

/**
 * Fetch gym settings for a specific tenant
 */
export const fetchGymSettings = async (
  tenantId: string,
): Promise<SettingsResponse> => {
  try {
    const { data, error } = await supabase
      .from("gym_settings")
      .select("*")
      .eq("tenant_id", tenantId)
      .maybeSingle();

    if (error) throw error;

    return { data, error: null };
  } catch (error) {
    console.error("Error fetching gym settings:", error);
    const resolvedError =
      error instanceof Error ? error : new Error(String(error));
    return { data: null, error: resolvedError };
  }
};

/**
 * Save or update gym settings
 */
export const saveGymSettings = async (
  settings: GymSettings,
): Promise<SettingsResponse> => {
  try {
    const payload = {
      ...settings,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from("gym_settings")
      .upsert(payload, { onConflict: "tenant_id" })
      .select()
      .single();

    if (error) throw error;

    return { data, error: null };
  } catch (error) {
    console.error("Error saving gym settings:", error);
    const resolvedError =
      error instanceof Error ? error : new Error(String(error));
    return { data: null, error: resolvedError };
  }
};

/**
 * Update specific setting fields
 */
export const updateGymSettings = async (
  tenantId: string,
  updates: Partial<GymSettings>,
): Promise<SettingsResponse> => {
  try {
    const { data, error } = await supabase
      .from("gym_settings")
      .update({
        ...updates,
        updated_at: new Date().toISOString(),
      })
      .eq("tenant_id", tenantId)
      .select()
      .single();

    if (error) throw error;

    return { data, error: null };
  } catch (error) {
    console.error("Error updating gym settings:", error);
    const resolvedError =
      error instanceof Error ? error : new Error(String(error));
    return { data: null, error: resolvedError };
  }
};

/**
 * Create default settings for a new tenant
 */
export const createDefaultSettings = async (
  tenantId: string,
): Promise<SettingsResponse> => {
  try {
    const defaultSettings: GymSettings = {
      tenant_id: tenantId,
      currency: DEFAULT_CURRENCY,
      vat_enabled: DEFAULT_VAT_RATE > 0,
      vat_rate: DEFAULT_VAT_RATE,
      metadata: {
        general: {
          gym_name: "",
          timezone: DEFAULT_TIMEZONE,
          language: DEFAULT_LANGUAGE,
          dark_mode: false,
        },
        security: {
          password_expiry: 90,
          session_timeout: 30,
          min_password_length: 8,
          require_special_chars: true,
          lockout_threshold: 5,
        },
      },
    };

    const { data, error } = await supabase
      .from("gym_settings")
      .insert(defaultSettings)
      .select()
      .single();

    if (error) throw error;

    return { data, error: null };
  } catch (error) {
    console.error("Error creating default settings:", error);
    const resolvedError =
      error instanceof Error ? error : new Error(String(error));
    return { data: null, error: resolvedError };
  }
};

/**
 * Validate settings data
 */
export const validateSettings = (
  settings: Partial<GymSettings>,
): { isValid: boolean; errors: string[] } => {
  const errors: string[] = [];

  // Required fields
  if (!settings.tenant_id) {
    errors.push("Tenant ID is required");
  }

  // Field-level validation for general/security values (gym name, password
  // policy, etc.) happens in useSettings.ts's own validateSettings() against
  // the local UI shape before it's converted for this API - those fields
  // now live in `metadata`, not as typed top-level columns here.

  return {
    isValid: errors.length === 0,
    errors,
  };
};

/**
 * Get settings with validation and error handling
 */
export const getGymSettings = async (
  tenantId: string,
): Promise<{
  settings: GymSettings | null;
  error: string | null;
  loading: boolean;
}> => {
  try {
    const { data, error } = await fetchGymSettings(tenantId);

    if (error) {
      return {
        settings: null,
        error: "Failed to load settings",
        loading: false,
      };
    }

    if (!data) {
      // Create default settings if none exist
      const { data: defaultData, error: createError } =
        await createDefaultSettings(tenantId);

      if (createError) {
        return {
          settings: null,
          error: "Failed to create default settings",
          loading: false,
        };
      }

      return {
        settings: defaultData,
        error: null,
        loading: false,
      };
    }

    return {
      settings: data,
      error: null,
      loading: false,
    };
  } catch (error) {
    console.error("Error in getGymSettings:", error);
    return {
      settings: null,
      error: "An unexpected error occurred",
      loading: false,
    };
  }
};

/**
 * Save settings with validation and error handling
 */
export const saveGymSettingsWithValidation = async (
  settings: Partial<GymSettings>,
): Promise<{
  success: boolean;
  error: string | null;
  data: GymSettings | null;
}> => {
  try {
    // Validate settings
    const validation = validateSettings(settings);
    if (!validation.isValid) {
      return {
        success: false,
        error: validation.errors.join(", "),
        data: null,
      };
    }

    // Save settings
    const { data, error } = await saveGymSettings(settings as GymSettings);

    if (error) {
      return {
        success: false,
        error: "Failed to save settings",
        data: null,
      };
    }

    return {
      success: true,
      error: null,
      data,
    };
  } catch (error) {
    console.error("Error in saveGymSettingsWithValidation:", error);
    return {
      success: false,
      error: "An unexpected error occurred",
      data: null,
    };
  }
};
