import { describe, expect, it } from "vitest";
import { qrImage, wrapLines } from "./pagePoster";

const upTo = (n: number) => (line: string) => line.length <= n;

describe("wrapLines", () => {
  it("breaks between words, and cuts what does not fit", () => {
    expect(wrapLines("Alpha Gym", upTo(20), 2)).toEqual(["Alpha Gym"]);
    expect(wrapLines("Boxing and strength in Manama", upTo(12), 3)).toEqual(["Boxing and", "strength in", "Manama"]);
    expect(wrapLines("Boxing and strength in Manama", upTo(12), 2)).toEqual(["Boxing and", "strength in…"]);
    expect(wrapLines("", upTo(5), 2)).toEqual([]);
  });
  it("gives a word that is too long a line of its own", () => {
    expect(wrapLines("a Supercalifragilistic b", upTo(6), 3)).toEqual(["a", "Supercalifragilistic", "b"]);
  });
});

it("makes a QR code", async () => {
  expect(await qrImage("https://mtdrb.net/go/alpha?s=qr", 200)).toMatch(/^data:image\/png;base64,/);
});
