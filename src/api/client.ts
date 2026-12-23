import { supabase } from "../supabaseClient";
import type { ApiResponse, Branch } from "../types";
import type { Database } from "../types/supabase";

type BranchTable = Database["public"]["Tables"]["branches"];
type BranchRow = BranchTable["Row"];

function fromBranchRow(row: BranchRow): Branch {
  const metadata = row.metadata || {};
  return {
    id: row.id,
    tenant_id: row.tenant_id,
    name: row.name,
    address: row.address ?? undefined,
    phone: row.phone ?? undefined,
    email: row.email ?? undefined,
    is_active: row.is_active ?? true,
    manager_name: metadata.manager_name as string | undefined,
    business_hours: metadata.business_hours as Branch["business_hours"],
    created_at: row.created_at ?? undefined,
    updated_at: row.updated_at ?? undefined,
  };
}

function toBranchRow<T extends Partial<Branch>>(data: T, existingMetadata: Record<string, unknown> = {}) {
  const { manager_name, business_hours, ...rest } = data;
  const row: Omit<T, "manager_name" | "business_hours"> & { metadata?: Record<string, unknown> } = { ...rest };
  if (manager_name !== undefined || business_hours !== undefined) {
    row.metadata = {
      ...existingMetadata,
      ...(manager_name !== undefined && { manager_name }),
      ...(business_hours !== undefined && { business_hours }),
    };
  }
  return row;
}

export const api = {
  auth: {
    signUp: async (email: string, password: string, name: string) => {
      return supabase.auth.signUp({
        email,
        password,
        options: { data: { name } },
      });
    },
    signIn: async (email: string, password: string) => {
      return supabase.auth.signInWithPassword({ email, password });
    },
    signOut: async () => {
      return supabase.auth.signOut();
    },
    getUser: async () => {
      return supabase.auth.getUser();
    },
    getSession: async () => {
      return supabase.auth.getSession();
    },
  },

  branches: {
    // `manager_name`/`business_hours` aren't real columns
    // on `branches` - they live under `metadata`. This boundary keeps the
    // rest of the app working with the flat `Branch` shape it already uses.
    getAll: async (): Promise<ApiResponse<Branch[]>> => {
      const result = await supabase
        .from("branches")
        .select("*")
        .order("name", { ascending: true });
      return { ...result, data: result.data?.map(fromBranchRow) ?? null };
    },
    getById: async (id: string): Promise<ApiResponse<Branch>> => {
      const result = await supabase.from("branches").select("*").eq("id", id).single();
      return { ...result, data: result.data ? fromBranchRow(result.data) : null };
    },
    create: async (data: Omit<Branch, "id" | "created_at">): Promise<ApiResponse<Branch>> => {
      const result = await supabase
        .from("branches")
        .insert(toBranchRow(data))
        .select()
        .single();
      return { ...result, data: result.data ? fromBranchRow(result.data) : null };
    },
    update: async (id: string, data: Partial<Branch>): Promise<ApiResponse<Branch>> => {
      const { data: existingRow, error: readError } = await supabase
        .from("branches")
        .select("metadata")
        .eq("id", id)
        .single();
      // Writing without it would drop the opening hours and manager kept in there.
      if (readError) return { data: null, error: readError };
      const result = await supabase
        .from("branches")
        .update(toBranchRow(data, existingRow.metadata || {}))
        .eq("id", id)
        .select()
        .single();
      return { ...result, data: result.data ? fromBranchRow(result.data) : null };
    },
    delete: async (id: string): Promise<ApiResponse<null>> => {
      return supabase.from("branches").delete().eq("id", id);
    },
    getActive: async (): Promise<ApiResponse<Branch[]>> => {
      const result = await supabase
        .from("branches")
        .select("*")
        .eq("is_active", true)
        .order("name", { ascending: true });
      return { ...result, data: result.data?.map(fromBranchRow) ?? null };
    },
  },
};
