const FORMULA_PREFIX = /^[=+\-@]/;

export const sanitizeSpreadsheetValue = (value: unknown): string | number | boolean => {
  if (typeof value === "number" || typeof value === "boolean") return value;
  const text = String(value ?? "");
  return FORMULA_PREFIX.test(text) ? `'${text}` : text;
};

const escapeXml = (value: unknown): string =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const sanitizeDownloadName = (filename: string): string =>
  filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "export";

/** Every column any row has, in the order they first appear: rows of different kinds share one file. */
export const exportColumns = (data: Record<string, unknown>[]): string[] => [...new Set(data.flatMap((row) => Object.keys(row)))];

export const exportJSON = (data: unknown, filename: string) => {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${sanitizeDownloadName(filename)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

/** A CSV file's text. The titles are quoted like the values: some have a comma in them. */
export const csvText = (rows: Record<string, unknown>[]): string => {
  const headers = exportColumns(rows);
  const line = (values: unknown[]) => values.map((value) => `"${String(sanitizeSpreadsheetValue(value)).replace(/"/g, '""')}"`).join(",");
  return [line(headers), ...rows.map((row) => line(headers.map((header) => row[header])))].join("\n");
};

export const exportCSV = <T extends Record<string, unknown>>(
  data: T[],
  filename: string,
) => {
  if (!data.length) return;

  // The mark at the start is what makes Excel read Arabic names as UTF-8.
  const blob = new Blob(["\uFEFF", csvText(data)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${sanitizeDownloadName(filename)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

export type ExportRow = Record<string, string | number | null | undefined>;

/** Columns are lettered: 0 is A, 26 is AA. */
const columnLetters = (index: number): string => (index < 26 ? "" : columnLetters(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26));
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const SHEETS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";

/** The files inside an .xlsx workbook with one sheet, its first row in bold. */
export function workbookFiles(rows: readonly ExportRow[], sheetName: string, rightToLeft: boolean): Record<string, string> {
  const headers = exportColumns(rows as Record<string, unknown>[]);
  const cell = (value: unknown, column: number, row: number, style = "") => {
    const at = `r="${columnLetters(column)}${row}"${style}`;
    if (value === null || value === undefined || value === "") return "";
    // Text is written as text, so a name that starts with "=" is never run as a formula.
    return typeof value === "number" && Number.isFinite(value) ? `<c ${at}><v>${value}</v></c>` : `<c ${at} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
  };
  const line = (values: unknown[], row: number, style?: string) => `<row r="${row}">${values.map((value, column) => cell(value, column, row, style)).join("")}</row>`;
  const widths = headers.map((header) => Math.min(40, Math.max(header.length, ...rows.slice(0, 200).map((row) => String(row[header] ?? "").length)) + 3));
  const name = escapeXml(sheetName.replace(/[\\/:?*[\]]/g, " ").trim().slice(0, 31) || "Sheet1");
  return {
    "[Content_Types].xml": `${XML}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${XML}<workbook xmlns="${SHEETS}" xmlns:r="${RELS}"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${XML}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${RELS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${RELS}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `${XML}<styleSheet xmlns="${SHEETS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0" xfId="0"/><xf fontId="1" xfId="0" applyFont="1"/></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": `${XML}<worksheet xmlns="${SHEETS}"><sheetViews><sheetView workbookViewId="0"${rightToLeft ? ' rightToLeft="1"' : ""}/></sheetViews><cols>${widths.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join("")}</cols><sheetData>${line(headers, 1, ' s="1"')}${rows.map((row, i) => line(headers.map((header) => row[header]), i + 2)).join("")}</sheetData></worksheet>`,
  };
}

/** A real workbook: Excel, Numbers and Google Sheets all open it. */
export async function exportExcel(rows: readonly ExportRow[], filename: string, sheetName: string = "Sheet1"): Promise<void> {
  if (rows.length === 0) return;
  const { strToU8, zipSync } = await import("fflate");
  const files = workbookFiles(rows, sheetName, document.documentElement.dir === "rtl");
  const zip = zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])));
  downloadBlob(new Blob([new Uint8Array(zip)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${sanitizeDownloadName(filename)}.xlsx`);
}

const PRINT_STYLE = `
@page { size: A4 landscape; margin: 12mm; }
body { font: 11px system-ui, sans-serif; color: #111827; margin: 0; }
h1 { font-size: 16px; margin: 0 0 12px; }
table { border-collapse: collapse; width: 100%; }
thead { display: table-header-group; }
tr { break-inside: avoid; }
th, td { border: 1px solid #d1d5db; padding: 4px 6px; text-align: start; vertical-align: top; }
th { background: #f3f4f6; }`;

/** Opens the print window on a table, where it can also be saved as a PDF: the browser draws Arabic properly. */
export function printRows(rows: readonly ExportRow[], title: string): void {
  if (rows.length === 0) return;
  const frame = document.createElement("iframe");
  frame.title = title;
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;inset-inline-end:0;bottom:0";
  document.body.appendChild(frame);
  const page = frame.contentDocument;
  const view = frame.contentWindow;
  if (!page || !view) {
    frame.remove();
    throw new Error("This browser could not open the print window");
  }
  page.documentElement.lang = document.documentElement.lang;
  page.documentElement.dir = document.documentElement.dir;
  page.title = title;
  const add = (parent: Element, tag: string, text?: string) => {
    const element = page.createElement(tag);
    if (text !== undefined) element.textContent = text;
    parent.appendChild(element);
    return element;
  };
  add(page.head, "style", PRINT_STYLE);
  add(page.body, "h1", title);
  const table = add(page.body, "table");
  const headers = exportColumns(rows as Record<string, unknown>[]);
  const head = add(add(table, "thead"), "tr");
  for (const header of headers) add(head, "th", header);
  const body = add(table, "tbody");
  for (const row of rows) {
    const line = add(body, "tr");
    for (const header of headers) add(line, "td", String(row[header] ?? ""));
  }
  view.addEventListener("afterprint", () => setTimeout(() => frame.remove()));
  view.focus();
  view.print();
}

export type ExportFormat = "excel" | "csv" | "print";
export async function exportRows(format: ExportFormat, rows: readonly ExportRow[], filename: string, title: string): Promise<void> {
  if (format === "excel") await exportExcel(rows, filename, title);
  else if (format === "csv") exportCSV([...rows], filename);
  else printRows(rows, title);
}

export const downloadBlob = (blob: Blob, filename: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = sanitizeDownloadName(filename);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};
