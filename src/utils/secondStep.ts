import type { Session } from "@supabase/supabase-js";

/** The assurance level inside an access token: "aal2" once a code was given. */
export function assuranceLevel(token: string | undefined): string | null {
  try {
    const body = token!.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(
      atob(body.padEnd(Math.ceil(body.length / 4) * 4, "=")),
    ) as { aal?: string };
    return claims.aal ?? null;
  } catch {
    return null;
  }
}

/** Signed in, but the account has two-step sign-in and this session gave no code yet. */
export function needsCode(
  session: Pick<Session, "access_token" | "user"> | null | undefined,
): boolean {
  const on = (session?.user?.factors ?? []).some(
    (f) => f.status === "verified" && f.factor_type === "totp",
  );
  return on && assuranceLevel(session?.access_token) !== "aal2";
}
