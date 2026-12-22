import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";

const cells = (text: string) => parseCsv(text).map((r) => r.cells);

describe("parseCsv", () => {
  it("keeps commas, line breaks and quotes inside a quoted cell", () => {
    expect(cells('Name,Address,Notes\nSara,"Road 12, Block 3","Says ""hi"",\nthen leaves"\n')).toEqual([
      ["Name", "Address", "Notes"],
      ["Sara", "Road 12, Block 3", 'Says "hi",\nthen leaves'],
    ]);
  });

  it("reads files from Excel: a byte order mark, CRLF, semicolons", () => {
    expect(cells("\uFEFFName;Email\r\nSara;s@x.dev\r\n")).toEqual([["Name", "Email"], ["Sara", "s@x.dev"]]);
  });

  it("keeps empty cells, skips blank lines, and says which line a row is on", () => {
    expect(parseCsv('a,b,c\n\n1,,3\n"x\ny",2,\nlast,,')).toEqual([
      { line: 1, cells: ["a", "b", "c"] },
      { line: 3, cells: ["1", "", "3"] },
      { line: 4, cells: ["x\ny", "2", ""] },
      { line: 6, cells: ["last", "", ""] },
    ]);
  });

  it("has nothing to say about an empty file", () => {
    expect(parseCsv("")).toEqual([]);
  });
});
