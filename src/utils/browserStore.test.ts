import { afterEach, describe, expect, it, vi } from "vitest";
import { recall, remember } from "./browserStore";

describe("what the browser remembers", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is what was kept", () => {
    remember("mtdrb.test", "1");
    expect(recall("mtdrb.test")).toBe("1");
    expect(recall("mtdrb.nothing")).toBeNull();
  });

  it("is nothing where the browser refuses, and nobody notices", () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("The request was denied.", "SecurityError");
    });
    expect(() => remember("mtdrb.test", "1")).not.toThrow();
    expect(recall("mtdrb.test")).toBeNull();
  });
});
