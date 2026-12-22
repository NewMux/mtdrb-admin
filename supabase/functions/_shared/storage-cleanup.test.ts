import { describe, expect, it, vi } from "vitest";
import { cleanStorage } from "./storage-cleanup";

const rows = [{ bucket: "a", path: "1" }, { bucket: "b", path: "2" }, { bucket: "a", path: "3" }];

describe("cleanStorage", () => {
  it("removes files bucket by bucket, then takes them off the list", async () => {
    const deps = { list: vi.fn(async () => rows), remove: vi.fn(async () => undefined), done: vi.fn(async () => undefined) };
    expect(await cleanStorage(deps, 50)).toBe(3);
    expect(deps.list).toHaveBeenCalledWith(50);
    expect(deps.remove).toHaveBeenCalledWith("a", ["1", "3"]);
    expect(deps.done).toHaveBeenCalledWith("b", ["2"]);
  });

  it("keeps a refused bucket on the list, and still does the others", async () => {
    const deps = {
      list: vi.fn(async () => rows),
      remove: vi.fn(async (bucket: string) => { if (bucket === "a") throw new Error("denied"); }),
      done: vi.fn(async (_bucket: string, _paths: string[]) => undefined),
    };
    await expect(cleanStorage(deps)).rejects.toThrow("denied");
    expect(deps.done.mock.calls).toEqual([["b", ["2"]]]);
  });
});
