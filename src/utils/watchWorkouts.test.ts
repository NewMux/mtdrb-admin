import { describe, expect, it } from "vitest";
import i18n, { i18nReady } from "../i18n";
import { WATCH_KINDS, parseWatchWorkouts } from "./watchWorkouts";

describe("workouts from a watch or band", () => {
  it("have words for every kind, in both languages", async () => {
    await i18nReady;
    for (const lng of ["en", "ar"]) {
      for (const kind of WATCH_KINDS) expect(i18n.t(`watch.kinds.${kind}`, { lng }), `${lng} ${kind}`).not.toBe(`watch.kinds.${kind}`);
    }
    expect(new Set(WATCH_KINDS.map((k) => i18n.t(`watch.kinds.${k}`, { lng: "ar" }))).size).toBe(WATCH_KINDS.length);
  });

  it("leave out anything that is not one", () => {
    expect(parseWatchWorkouts(null)).toEqual([]);
    expect(parseWatchWorkouts([null, {}, { id: "a", day: "2026-12-24" }, "x"])).toEqual([]);
    expect(parseWatchWorkouts([{ id: "a", day: "2026-12-24", kind: "run", source: null, duration_min: 31, calories: null, distance_m: 5200, same_session: false, counts: true }])).toEqual([
      { id: "a", day: "2026-12-24", kind: "run", source: "", minutes: 31, calories: null, meters: 5200, sameSession: false, counts: true },
    ]);
  });
});
