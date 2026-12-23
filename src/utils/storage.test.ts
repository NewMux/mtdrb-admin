import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ asked: [] as [string, string][], fail: false }));
vi.mock("../supabaseClient", () => ({
  supabase: {
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string) => {
          h.asked.push([bucket, path]);
          return h.fail ? { data: null, error: { message: "not found" } } : { data: { signedUrl: `https://files.test/${path}?token=x` }, error: null };
        },
      }),
    },
  },
}));

import { createPrivateStorageUrl, openPrivateFile, storedFileName } from "./storage";
import { trainerFilePaths, trainerFiles } from "./trainerFiles";

describe("private files", () => {
  beforeEach(() => {
    h.asked = [];
    h.fail = false;
  });

  it("never turns an outside address into a link", async () => {
    expect(await createPrivateStorageUrl("expense-receipts", "https://evil.test/x.pdf")).toBeNull();
    expect(await createPrivateStorageUrl("expense-receipts", "//evil.test/x.pdf")).toBeNull();
    expect(h.asked).toEqual([]);
  });

  it("shows the name a file was uploaded with", () => {
    expect(storedFileName("t1/1f0e2d3c-0000-4000-8000-000000000001_receipt.pdf")).toBe("receipt.pdf");
    expect(storedFileName("t1/tasks/9/1766460000000-photo.png")).toBe("photo.png");
    expect(storedFileName("t1/plain.png")).toBe("plain.png");
  });

  it("opens the tab before asking for the link, and closes it when there is none", async () => {
    const tab = { opener: window as Window | null, location: { href: "" }, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    const opening = openPrivateFile("task-attachments", "t1/a.png");
    expect(open).toHaveBeenCalledTimes(1);
    expect(h.asked).toEqual([["task-attachments", "t1/a.png"]]);
    expect(await opening).toBe(true);
    expect(tab.opener).toBeNull();
    expect(tab.location.href).toBe("https://files.test/t1/a.png?token=x");

    h.fail = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await openPrivateFile("task-attachments", "t1/gone.png")).toBe(false);
    expect(tab.close).toHaveBeenCalledTimes(1);
  });
});

describe("a trainer's files", () => {
  it("are read from the record, whatever is missing or malformed", () => {
    expect(trainerFiles(null)).toEqual({ photo: null, certifications: [], nationalId: null });
    const metadata = { photo_path: "t1/p.png", national_id_url: "", certifications: [{ url: "t1/c.pdf" }, null, { url: 3 }] };
    expect(trainerFiles(metadata)).toEqual({ photo: "t1/p.png", certifications: ["t1/c.pdf"], nationalId: null });
    expect(trainerFilePaths(metadata)).toEqual(["t1/p.png", "t1/c.pdf"]);
  });
});
