import { afterEach, describe, expect, it, vi } from "vitest";
import { errorMessage, logLine, reportError, reportSoon, supabaseErrorSink } from "./report-error";

afterEach(() => {
  vi.restoreAllMocks();
  delete (globalThis as { EdgeRuntime?: unknown }).EdgeRuntime;
});

describe("errorMessage", () => {
  it("reads an Error, a string, or an object with a message", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom");
    expect(errorMessage("  plain text  ")).toBe("plain text");
    expect(errorMessage({ message: "permission denied", code: "42501", details: "row data" })).toBe("permission denied");
    expect(errorMessage(503)).toBe("503");
    expect(errorMessage(null)).toBe("");
    expect(errorMessage(undefined)).toBe("");
  });

  it("trims to 500 characters", () => {
    expect(errorMessage(new Error("x".repeat(900)))).toHaveLength(500);
    expect(errorMessage("y".repeat(501))).toBe("y".repeat(500));
  });

  it("names an Error that has no message", () => {
    expect(errorMessage(new TypeError())).toBe("TypeError");
  });
});

describe("logLine", () => {
  it("joins the log message and the error's message", () => {
    expect(logLine("scan failed", new Error("timeout"))).toBe("scan failed: timeout");
    expect(logLine("billing is not configured")).toBe("billing is not configured");
    expect(logLine("provision failed", { ok: false, code: null, message: "" })).toBe("provision failed");
    expect(logLine("a".repeat(400), "b".repeat(400))).toHaveLength(500);
  });
});

describe("reportError", () => {
  it("records the function name and the message", async () => {
    const sink = vi.fn(async () => undefined);
    await reportError(sink, "delete-account", new Error("the delete failed"));
    expect(sink).toHaveBeenCalledWith({ function_name: "delete-account", message: "the delete failed" });
  });

  it("records something readable for an empty error, and caps the name", async () => {
    const sink = vi.fn(async () => undefined);
    await reportError(sink, "f".repeat(80), null);
    expect(sink).toHaveBeenCalledWith({ function_name: "f".repeat(64), message: "Unknown error" });
  });

  it("never throws: not for a rejecting sink, a throwing sink, or no sink", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(reportError(async () => Promise.reject(new Error("db down")), "x", "e")).resolves.toBeUndefined();
    await expect(
      reportError(
        () => {
          throw new Error("sync throw");
        },
        "x",
        "e",
      ),
    ).resolves.toBeUndefined();
    await expect(reportError(null, "x", "e")).resolves.toBeUndefined();
  });
});

describe("supabaseErrorSink", () => {
  it("inserts one row into platform_function_errors", async () => {
    const insert = vi.fn(async () => ({ error: null }));
    const from = vi.fn(() => ({ insert }));
    await supabaseErrorSink({ from })({ function_name: "invite-staff", message: "invite threw: smtp" });
    expect(from).toHaveBeenCalledWith("platform_function_errors");
    expect(insert).toHaveBeenCalledWith({ function_name: "invite-staff", message: "invite threw: smtp" });
  });

  it("turns a refused insert into a rejection, which reportError then swallows", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const sink = supabaseErrorSink({ from: () => ({ insert: async () => ({ error: { message: "relation does not exist" } }) }) });
    await expect(sink({ function_name: "a", message: "b" })).rejects.toBeTruthy();
    await expect(reportError(sink, "a", "b")).resolves.toBeUndefined();
    expect(consoleError).toHaveBeenCalledWith("a: could not record the error", "relation does not exist");
  });
});

describe("reportSoon", () => {
  it("starts the report without waiting, and keeps the worker alive for it where the runtime can", async () => {
    const waitUntil = vi.fn();
    (globalThis as { EdgeRuntime?: unknown }).EdgeRuntime = { waitUntil };
    const sink = vi.fn(async () => undefined);
    expect(reportSoon(sink, "attendance-ingest", "scan failed", new Error("timeout"))).toBeUndefined();
    expect(waitUntil).toHaveBeenCalledTimes(1);
    await waitUntil.mock.calls[0][0];
    expect(sink).toHaveBeenCalledWith({ function_name: "attendance-ingest", message: "scan failed: timeout" });
  });

  it("works without EdgeRuntime", async () => {
    const sink = vi.fn(async () => undefined);
    reportSoon(sink, "invite-staff", "verify failed");
    await Promise.resolve();
    expect(sink).toHaveBeenCalledWith({ function_name: "invite-staff", message: "verify failed" });
  });
});
