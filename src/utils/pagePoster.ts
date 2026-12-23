// The QR code and the poster a business prints for its door or desk. Drawn in the browser,
// so nothing is uploaded and the code can never point anywhere but the page.

import QRCode from "qrcode";

const FONT = '"Inter", "Cairo", system-ui, -apple-system, "Segoe UI", sans-serif';
const RTL = /[\u0590-\u08FF]/;

export const qrImage = (link: string, width = 640): Promise<string> =>
  QRCode.toDataURL(link, { width, margin: 2, errorCorrectionLevel: "M" });

/** A sentence in as many lines as it needs, at most `max`; the last one is cut with an ellipsis. */
export function wrapLines(text: string, fits: (line: string) => boolean, max: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.trim().split(/\s+/)) {
    const longer = line ? `${line} ${word}` : word;
    if (!line || fits(longer)) line = longer;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  while (kept[max - 1].length > 1 && !fits(`${kept[max - 1]}…`)) kept[max - 1] = kept[max - 1].slice(0, -1).trimEnd();
  kept[max - 1] = `${kept[max - 1]}…`;
  return kept;
}

export interface PosterText {
  name: string;
  headline: string | null;
  /** What the code opens. */
  link: string;
  /** The same as somebody would type it. */
  shortLink: string;
  /** One sentence in each language: a gym's door is read by both. */
  calls: string[];
}

/** An A4 page at 150 dots an inch, as a PNG. */
export async function makePoster(text: PosterText): Promise<Blob> {
  await document.fonts?.ready;
  const canvas = document.createElement("canvas");
  canvas.width = 1240;
  canvas.height = 1754;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw");
  const write = (line: string, y: number, size: number, weight: number, colour: string) => {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.fillStyle = colour;
    ctx.direction = RTL.test(line) ? "rtl" : "ltr";
    ctx.fillText(line, 620, y);
  };
  const fitsAt = (size: number, weight: number) => (line: string) => {
    ctx.font = `${weight} ${size}px ${FONT}`;
    return ctx.measureText(line).width <= 1040;
  };

  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 1240, 1754);
  const band = ctx.createLinearGradient(0, 0, 1240, 520);
  band.addColorStop(0, "#0f172a");
  band.addColorStop(1, "#1d4ed8");
  ctx.fillStyle = band;
  ctx.fillRect(0, 0, 1240, 520);

  // The name as large as it can be in two lines.
  const size = [112, 96, 80, 66].find((s) => wrapLines(text.name, fitsAt(s, 800), 9).length <= 2 && text.name.split(/\s+/).every(fitsAt(s, 800))) ?? 56;
  const name = wrapLines(text.name, fitsAt(size, 800), 2);
  const headline = text.headline ? wrapLines(text.headline, fitsAt(40, 500), 2) : [];
  const height = name.length * size * 1.15 + (headline.length ? 28 + headline.length * 54 : 0);
  let y = 260 - height / 2 + size * 0.9;
  for (const line of name) {
    write(line, y, size, 800, "#ffffff");
    y += size * 1.15;
  }
  y += headline.length ? 14 : 0;
  for (const line of headline) {
    write(line, y, 40, 500, "#dbeafe");
    y += 54;
  }

  const code = document.createElement("canvas");
  await QRCode.toCanvas(code, text.link, { width: 720, margin: 1, errorCorrectionLevel: "M" });
  ctx.drawImage(code, 260, 590, 720, 720);

  y = 1400;
  for (const call of text.calls) {
    write(call, y, 46, 700, "#111827");
    y += 66;
  }
  write(text.shortLink, y + 30, 38, 600, "#1d4ed8");
  write("MTDRB", 1712, 24, 700, "#6b7280");

  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The poster could not be made"))), "image/png"));
}

/** Saves a picture under a name, as if its link had been clicked. */
export function download(file: Blob | string, name: string): void {
  const url = typeof file === "string" ? file : URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  if (typeof file !== "string") setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
