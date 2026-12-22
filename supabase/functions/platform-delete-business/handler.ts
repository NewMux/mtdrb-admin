// Request handling for platform-delete-business, kept free of Deno and Supabase
// imports so every branch can be unit-tested (see handler.test.ts). index.ts wires
// the real clients into `DeleteBusinessDeps`.
//
// Flow, in this order (the order is the security model):
//   1. CORS / method / bearer token checks.
//   2. The caller must be a fully verified platform admin (allowlist + aal2 +
//      verified factor + live session), checked with the CALLER'S token before
//      anything else is looked at, so every denial looks the same.
//   3. Validate input, rate-limit the caller.
//   4. platform_delete_gym() with the caller's own token. The confirmation name, the
//      refusals (a Paddle subscription still running, a platform admin on the team)
//      and the audit row all live in Postgres.
//   5. Only once the business is gone: remove the files it uploaded, which SQL cannot
//      reach. If that fails the business stays deleted and the owner is told.

import { bearerToken, corsHeaders, reply, type HttpResponse } from "../_shared/http.ts";

export interface DeleteBusinessInput {
  tenantId: string;
  confirmName: string;
  reason: string;
  deleteUsers: boolean;
}

export interface DeleteBusinessRequest {
  method: string;
  origin: string | null;
  authorization: string | null;
  bodyText: string;
}

export type DeleteBusinessResult = { ok: true; deletedUsers: number } | { ok: false; code: string | null; message: string };

export interface DeleteBusinessDeps {
  allowedOrigins: string[];
  verify(token: string): Promise<{ status: string; userId: string | null }>;
  /** true = under the limit. */
  rateLimit(key: string): Promise<boolean>;
  deleteBusiness(token: string, input: DeleteBusinessInput): Promise<DeleteBusinessResult>;
  /** false when some files are still there. */
  removeFiles(tenantId: string): Promise<boolean>;
  log(message: string, detail?: unknown): void;
}

const MAX_BODY_BYTES = 10_000;
const FORBIDDEN = "You do not have access to this.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The database's own, user-safe messages for these states are passed through.
const PASS_THROUGH: Readonly<Record<string, number>> = { "22023": 400, P0002: 404, "55000": 409 };

export function parseInput(raw: unknown): { ok: true; input: DeleteBusinessInput } | { ok: false; error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, error: "Send a JSON object." };
  const o = raw as Record<string, unknown>;

  if (typeof o.tenantId !== "string" || !UUID.test(o.tenantId)) return { ok: false, error: "Choose a business." };
  const confirmName = typeof o.confirmName === "string" ? o.confirmName.trim() : "";
  if (!confirmName) return { ok: false, error: "Type the business's name to confirm." };
  const reason = typeof o.reason === "string" ? o.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500) return { ok: false, error: "Enter a reason of 3 to 500 characters." };
  // Deleting people's accounts is never assumed.
  if (o.deleteUsers !== undefined && typeof o.deleteUsers !== "boolean") {
    return { ok: false, error: "Say whether to delete the accounts too." };
  }
  return { ok: true, input: { tenantId: o.tenantId, confirmName, reason, deleteUsers: o.deleteUsers === true } };
}

export async function handleDeleteBusiness(req: DeleteBusinessRequest, deps: DeleteBusinessDeps): Promise<HttpResponse> {
  const cors = corsHeaders(req.origin, deps.allowedOrigins);
  if (req.method === "OPTIONS") return reply(204, cors);
  if (req.method !== "POST") return reply(405, cors, { error: "Method not allowed." });

  const token = bearerToken(req.authorization);
  if (!token) return reply(401, cors, { error: "Sign in again." });

  let caller: { status: string; userId: string | null };
  try {
    caller = await deps.verify(token);
  } catch (err) {
    deps.log("verify failed", err);
    return reply(403, cors, { error: FORBIDDEN });
  }
  if (caller.status !== "ok" || !caller.userId) return reply(403, cors, { error: FORBIDDEN });

  if (req.bodyText.length > MAX_BODY_BYTES) return reply(413, cors, { error: "Request too large." });
  let raw: unknown;
  try {
    raw = JSON.parse(req.bodyText);
  } catch {
    return reply(400, cors, { error: "Send a JSON object." });
  }
  const parsed = parseInput(raw);
  if (!parsed.ok) return reply(400, cors, { error: parsed.error });

  try {
    if (!(await deps.rateLimit(`platform-delete-business:${caller.userId}`))) {
      return reply(429, cors, { error: "Too many deletions. Try again later." });
    }
  } catch (err) {
    // A broken limiter must not block a verified owner.
    deps.log("rate limit check failed", err);
  }

  let result: DeleteBusinessResult;
  try {
    result = await deps.deleteBusiness(token, parsed.input);
  } catch (err) {
    deps.log("the delete threw", err);
    result = { ok: false, code: null, message: "" };
  }
  if (!result.ok) {
    if (result.code === "42501") return reply(403, cors, { error: FORBIDDEN });
    const status = result.code ? PASS_THROUGH[result.code] : undefined;
    if (status && result.message) return reply(status, cors, { error: result.message });
    deps.log("the delete failed", result.message);
    return reply(500, cors, { error: "Could not delete the business. Check whether it is still in the list before trying again." });
  }

  let filesRemoved = false;
  try {
    filesRemoved = await deps.removeFiles(parsed.input.tenantId);
  } catch (err) {
    deps.log("could not remove the uploaded files", err);
  }
  return reply(200, cors, { deleted: true, deletedUsers: result.deletedUsers, filesRemoved });
}
