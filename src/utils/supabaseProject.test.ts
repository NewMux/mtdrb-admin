import { describe, expect, it } from "vitest";
import { functionLogsUrl, supabaseProjectRef } from "./supabaseProject";

describe("functionLogsUrl", () => {
  it("links to the logs of the project this build talks to", () => {
    expect(functionLogsUrl("mtdrb-mcp", "https://abcdefghij.supabase.co/")).toBe(
      "https://supabase.com/dashboard/project/abcdefghij/functions/mtdrb-mcp/logs",
    );
  });

  it("has no link for anything else", () => {
    for (const url of ["", "http://localhost:54321", "https://api.example.com", "https://a.supabase.co.evil.test"]) {
      expect(supabaseProjectRef(url)).toBeNull();
      expect(functionLogsUrl("x", url)).toBeNull();
    }
  });
});
