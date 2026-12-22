/**
 * Reads CSV text (RFC 4180, as Excel, Numbers and Google Sheets write it) into rows of
 * cells: a quoted cell may hold commas, line breaks and doubled quotes. Splitting on
 * commas put "Street 5, Block 3" into two columns and shifted every one after it.
 *
 * The separator is a comma, or a semicolon or tab when the first line has only those
 * (Excel writes semicolons where the comma is the decimal sign). Each row carries the
 * line of the file it starts on, for messages; blank lines are left out.
 */
export function parseCsv(text: string): Array<{ line: number; cells: string[] }> {
  const input = text.replace(/^\uFEFF/, "");
  const separator = separatorOf(input);
  const rows: Array<{ line: number; cells: string[] }> = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let startedOn = 1;

  const endCell = () => {
    cells.push(cell.trim());
    cell = "";
  };
  const endRow = () => {
    endCell();
    if (cells.some((c) => c !== "")) rows.push({ line: startedOn, cells });
    cells = [];
    startedOn = line;
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const newline = ch === "\n" || ch === "\r";
    if (ch === "\r" && input[i + 1] === "\n") i++; // CRLF is one line break
    if (newline) line++;

    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += newline ? "\n" : ch;
    } else if (ch === '"' && cell.trim() === "") {
      cell = "";
      quoted = true;
    } else if (ch === separator) endCell();
    else if (newline) endRow();
    else cell += ch;
  }
  endRow();
  return rows;
}

function separatorOf(input: string): string {
  const header = input.split(/\r|\n/, 1)[0].replace(/"[^"]*"/g, "");
  if (header.includes(",")) return ",";
  return header.includes(";") ? ";" : header.includes("\t") ? "\t" : ",";
}
