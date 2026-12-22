import { beforeEach, describe, expect, it, vi } from "vitest";
import { handleDeleteBusiness, type DeleteBusinessDeps, type DeleteBusinessRequest } from "./handler";

const TENANT = "aaaaaaaa-0000-4000-8000-000000000001";
const ORIGIN = "https://app.test";
const body = { tenantId: TENANT, confirmName: " Iron House ", reason: " closing ", deleteUsers: true };

const deps = {
  allowedOrigins: [ORIGIN],
  verify: vi.fn<DeleteBusinessDeps["verify"]>(),
  rateLimit: vi.fn<DeleteBusinessDeps["rateLimit"]>(),
  deleteBusiness: vi.fn<DeleteBusinessDeps["deleteBusiness"]>(),
  removeFiles: vi.fn<DeleteBusinessDeps["removeFiles"]>(),
  log: vi.fn<DeleteBusinessDeps["log"]>(),
};

beforeEach(() => {
  vi.resetAllMocks();
  deps.verify.mockResolvedValue({ status: "ok", userId: "owner" });
  deps.rateLimit.mockResolvedValue(true);
  deps.deleteBusiness.mockResolvedValue({ ok: true, deletedUsers: 2 });
  deps.removeFiles.mockResolvedValue(true);
});

async function send(payload: unknown = body, over: Partial<DeleteBusinessRequest> = {}) {
  const res = await handleDeleteBusiness(
    { method: "POST", origin: ORIGIN, authorization: "Bearer tok", bodyText: typeof payload === "string" ? payload : JSON.stringify(payload), ...over },
    deps,
  );
  return { ...res, json: res.body ? (JSON.parse(res.body) as Record<string, unknown>) : null };
}

describe("platform-delete-business", () => {
  it("deletes with the caller's own token, then removes the uploaded files", async () => {
    const res = await send();
    expect(res).toMatchObject({ status: 200, json: { deleted: true, deletedUsers: 2, filesRemoved: true } });
    expect(deps.deleteBusiness).toHaveBeenCalledWith("tok", { tenantId: TENANT, confirmName: "Iron House", reason: "closing", deleteUsers: true });
    expect(deps.removeFiles).toHaveBeenCalledWith(TENANT);
    expect(deps.deleteBusiness.mock.invocationCallOrder[0]).toBeLessThan(deps.removeFiles.mock.invocationCallOrder[0]);
  });

  it("answers the preflight and refuses other methods and origins", async () => {
    expect((await send("", { method: "OPTIONS" })).headers["Access-Control-Allow-Origin"]).toBe(ORIGIN);
    expect((await send("", { method: "OPTIONS", origin: "https://evil.test" })).headers).toEqual({});
    expect((await send("", { method: "GET" })).status).toBe(405);
    expect((await send(body, { authorization: null })).status).toBe(401);
  });

  it.each(["not_admin", "mfa_required"])("refuses a caller whose status is %s before reading the request", async (status) => {
    deps.verify.mockResolvedValue({ status, userId: "someone" });
    expect(await send("not json")).toMatchObject({ status: 403 });
    expect(deps.deleteBusiness).not.toHaveBeenCalled();
    expect(deps.removeFiles).not.toHaveBeenCalled();
  });

  it("refuses when the check itself fails", async () => {
    deps.verify.mockRejectedValue(new Error("down"));
    expect((await send()).status).toBe(403);
  });

  it("checks what was sent", async () => {
    for (const bad of [
      "nope", [], { ...body, tenantId: "../other" }, { ...body, confirmName: " " }, { ...body, reason: "x" }, { ...body, deleteUsers: "yes" },
    ]) {
      expect((await send(bad)).status).toBe(400);
    }
    expect((await send("x".repeat(10_001))).status).toBe(413);
    expect(deps.deleteBusiness).not.toHaveBeenCalled();
  });

  it("keeps people's accounts unless told otherwise", async () => {
    await send({ ...body, deleteUsers: undefined });
    expect(deps.deleteBusiness.mock.calls[0][1].deleteUsers).toBe(false);
  });

  it("limits how often, but a broken limiter does not block the owner", async () => {
    deps.rateLimit.mockResolvedValueOnce(false);
    expect((await send()).status).toBe(429);
    deps.rateLimit.mockRejectedValueOnce(new Error("down"));
    expect((await send()).status).toBe(200);
  });

  it.each([
    ["22023", 400, "The confirmation name does not match this gym"],
    ["P0002", 404, "Tenant not found"],
    ["55000", 409, "Cancel this gym's Paddle subscription before deleting it"],
  ])("passes the database's refusal %s through and leaves the files alone", async (code, status, message) => {
    deps.deleteBusiness.mockResolvedValue({ ok: false, code, message });
    expect(await send()).toMatchObject({ status, json: { error: message } });
    expect(deps.removeFiles).not.toHaveBeenCalled();
  });

  it("hides anything else", async () => {
    deps.deleteBusiness.mockResolvedValueOnce({ ok: false, code: "42501", message: "forbidden" });
    expect((await send()).status).toBe(403);
    deps.deleteBusiness.mockResolvedValueOnce({ ok: false, code: "XX000", message: "secret detail" });
    const res = await send();
    expect(res.status).toBe(500);
    expect(res.body).not.toContain("secret");
    deps.deleteBusiness.mockRejectedValueOnce(new Error("network"));
    expect((await send()).status).toBe(500);
    expect(deps.removeFiles).not.toHaveBeenCalled();
  });

  it("says so when files are left over; the business is still deleted", async () => {
    deps.removeFiles.mockResolvedValueOnce(false);
    expect(await send()).toMatchObject({ status: 200, json: { deleted: true, filesRemoved: false } });
    deps.removeFiles.mockRejectedValueOnce(new Error("storage down"));
    expect(await send()).toMatchObject({ status: 200, json: { filesRemoved: false } });
  });
});
