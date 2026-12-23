import { describe, expect, it } from "vitest";
import { fitWithin, shrinkPhoto } from "./shrinkPhoto";

describe("fitWithin", () => {
  it("keeps the shape, and never makes a photo larger", () => {
    expect(fitWithin(4032, 3024, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3024, 4032, 1600)).toEqual({ width: 1200, height: 1600 });
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(9000, 2, 512)).toEqual({ width: 512, height: 1 });
  });
});

it("gives back what it cannot read, for the checks that follow", async () => {
  const gif = new File(["x"], "a.gif", { type: "image/gif" });
  expect(await shrinkPhoto(gif, 1600)).toBe(gif);
  const broken = new File(["not a photo"], "a.jpg", { type: "image/jpeg" });
  expect(await shrinkPhoto(broken, 1600)).toBe(broken);
});
