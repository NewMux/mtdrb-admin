/**
 * Dev-only stand-in for the customer-app and marketplace functions
 * (member_app_invite_create, join_request_accept/decline,
 * membership_request_resolve, customer_request_counts), used by the mock Supabase
 * client so Members > Requests and the member's app code can be clicked through
 * without a database. Rows live in the mock table store. The real rules
 * (permissions, entitlement, one link per account) are in
 * supabase/migrations/20261211090000_trainers_portal_marketplace.sql.
 *
 * Production builds never include this file (IS_MOCK_MODE is a build-time
 * constant); scripts/check-dist-no-mock.mjs enforces that.
 */

import type { MockTables } from "./posMock";

type Row = Record<string, unknown>;
type MockResult = { data: unknown; error: { message: string; code?: string } | null };

const ok = (data: unknown): MockResult => ({ data, error: null });
const fail = (message: string, code: string): MockResult => ({ data: null, error: { message, code } });
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function code(): string {
  let out = "";
  for (let i = 0; i < 8; i += 1) out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

const pending = (rows: Row[], id: unknown): Row | undefined => rows.find((r) => r.id === id && r.status === "pending");
const note = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

export function mockCustomersRpc(name: string, args: Record<string, unknown> = {}, tables: MockTables): MockResult | undefined {
  switch (name) {
    // A sample summary: the demo gym's clients have rated it in the app.
    case "marketplace_my_ratings":
      return ok({ rating_avg: 4.6, rating_count: 23, by_stars: [16, 5, 1, 1, 0] });

    case "customer_request_counts":
      return ok({
        join: tables.rows("join_requests").filter((r) => r.status === "pending").length,
        change: tables.rows("membership_requests").filter((r) => r.status === "pending").length,
      });

    case "member_app_invite_create": {
      const member = tables.rows("members").find((m) => m.id === args.p_member_id);
      if (!member) return fail("Member not found", "P0002");
      if (member.user_id) return fail("This member is already connected to the app", "23505");
      return ok({ code: code(), expires_at: new Date(Date.now() + 14 * 86_400_000).toISOString(), member_id: member.id });
    }

    case "membership_request_resolve": {
      const request = pending(tables.rows("membership_requests"), args.p_request_id);
      if (!request) return fail("Request not found or already answered", "P0002");
      request.status = args.p_approve === true ? "approved" : "declined";
      request.response_note = note(args.p_note);
      request.resolved_at = new Date().toISOString();
      tables.persist();
      return ok(null);
    }

    case "join_request_decline": {
      const request = pending(tables.rows("join_requests"), args.p_request_id);
      if (!request) return fail("Request not found or already answered", "P0002");
      request.status = "declined";
      request.response_note = note(args.p_note);
      request.resolved_at = new Date().toISOString();
      tables.persist();
      return ok(null);
    }

    case "join_request_accept": {
      const request = pending(tables.rows("join_requests"), args.p_request_id);
      if (!request) return fail("Request not found or already answered", "P0002");
      const members = tables.rows("members");
      let memberId: string;
      if (typeof args.p_member_id === "string") {
        const existing = members.find((m) => m.id === args.p_member_id && !m.user_id);
        if (!existing) return fail("Member not found or already connected", "P0002");
        existing.user_id = request.user_id;
        memberId = String(existing.id);
      } else {
        memberId = crypto.randomUUID();
        const name = [request.first_name, request.last_name].filter(Boolean).join(" ");
        const today = new Date().toISOString().slice(0, 10);
        members.unshift({
          id: memberId,
          tenant_id: request.tenant_id,
          first_name: request.first_name,
          last_name: request.last_name,
          name,
          full_name: name,
          email: request.email,
          phone: request.phone,
          status: "pending",
          membership_type: "New",
          membership_status: "inactive",
          join_date: today,
          expiry_date: null,
          user_id: request.user_id,
          metadata: { source: "marketplace", join_request_id: request.id },
          created_at: new Date().toISOString(),
        });
      }
      request.status = "accepted";
      request.member_id = memberId;
      request.response_note = note(args.p_note);
      request.resolved_at = new Date().toISOString();
      tables.persist();
      return ok(memberId);
    }

    default:
      return undefined;
  }
}
