import { afterEach, describe, expect, it, vi } from "vitest";
import { exportColumns, exportCSV } from "./exportData";

describe("exports", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps the columns of every kind of row in one file", () => {
    expect(exportColumns([{ Type: "Invoice", Status: "paid" }, { Type: "Expense", Category: "Rent" }])).toEqual(["Type", "Status", "Category"]);
  });

  it("writes a CSV Excel reads as UTF-8, with a blank where a row has no such column", async () => {
    let file: Blob | null = null;
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (blob: Blob) => ((file = blob), "blob:x"), revokeObjectURL: () => {} }));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    exportCSV([{ Name: "سارة", Status: "paid" }, { Name: '=1+1 "x"', Category: "Rent" }], "report");
    const bytes = await new Promise<Uint8Array>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.readAsArrayBuffer(file as unknown as Blob);
    });
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes).split("\n")).toEqual([
      "Name,Status,Category",
      '"سارة","paid",""',
      `"'=1+1 ""x""","","Rent"`,
    ]);
  });
});
