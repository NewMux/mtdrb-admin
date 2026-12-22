/**
 * Dev-only stand-in for attendance_issue_credential(), used by the mock Supabase client
 * so a member's QR code or card can be made in the demo (Attendance and the set-up
 * wizard). Rows live in the mock table store, without the code itself, as in the
 * database, where the real rules are (supabase/migrations/20261024150000_access_control.sql).
 */

import type { MockTables } from "./posMock";

const IDENTITY_TYPES: Record<string, string> = {
  qr: "qr_token_hash",
  badge: "badge_uid_hash",
  vendor_user_id: "vendor_user_id",
};

export function mockAttendanceRpc(
  name: string,
  args: Record<string, unknown> = {},
  tables: MockTables,
): { data: unknown; error: { message: string; code?: string } | null } | undefined {
  if (name !== "attendance_issue_credential") return undefined;
  const member = tables.rows("members").find((row) => row.id === args.p_member_id);
  const identityType = IDENTITY_TYPES[String(args.p_type)];
  if (!member || !identityType) return { data: null, error: { message: "Member not found", code: "P0002" } };

  const identities = tables.rows("attendance_member_identities");
  if (args.p_type === "qr") {
    // A new code replaces the member's previous one.
    for (const row of identities) {
      if (row.member_id === member.id && row.identity_type === identityType) row.status = "revoked";
    }
  }
  identities.push({
    id: crypto.randomUUID(),
    tenant_id: member.tenant_id,
    member_id: member.id,
    identity_type: identityType,
    status: "active",
    last_used_at: null,
    created_at: new Date().toISOString(),
  });
  tables.persist();
  const token = args.p_type === "qr" ? `MTDRB-${crypto.randomUUID().replace(/-/g, "").toUpperCase()}` : null;
  return { data: token, error: null };
}
