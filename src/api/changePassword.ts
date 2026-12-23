import { createClient } from "@supabase/supabase-js";
import { IS_MOCK_MODE, SUPABASE_ANON_KEY, SUPABASE_URL, supabase } from "../supabaseClient";

/** Whether this is the account's password, asked through a sign-in of its own that nothing keeps. */
async function isCurrentPassword(email: string, password: string, captchaToken?: string): Promise<boolean> {
  if (IS_MOCK_MODE) return true;
  const { auth } = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "mtdrb-password-check" } });
  const { error } = await auth.signInWithPassword({ email, password, options: { captchaToken } });
  if (!error) {
    void auth.signOut({ scope: "local" });
    return true;
  }
  if (error.code === "invalid_credentials" || error.message === "Invalid login credentials") return false;
  throw error;
}

/** Changes the signed-in person's password; "wrong" when the current one isn't right. */
export async function changePassword(email: string, current: string, next: string, captchaToken?: string): Promise<"changed" | "wrong"> {
  if (!(await isCurrentPassword(email, current, captchaToken))) return "wrong";
  // password_changed_at is what the password expiry in AuthProvider.tsx counts from.
  const { error } = await supabase.auth.updateUser({ password: next, data: { password_changed_at: new Date().toISOString() } });
  if (error) throw error;
  return "changed";
}
