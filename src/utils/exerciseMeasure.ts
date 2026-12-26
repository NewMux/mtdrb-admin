// What a set of an exercise is counted in: reps and a weight for most, a time and a distance for a
// bike, a rower or a run, a time for a plank, and a time and a weight for a carry. A timed set is
// one effort: its reps are 1. The same rules as mtdrb-go/lib/measure.ts: change the two together,
// with their shared examples (exerciseMeasure.test.ts).

export type Measure = "reps" | "cardio" | "hold" | "carry";

// The words an exercise's name is known by, in both languages.
const CARRY = /\b(carry|carries|farmer'?s?|yoke)\b|حمل المزارع|حمل الحقيبة|مشي المزارع/;
const LIFT = /\b(lunges?|squats?|press|curls?|raises?|cleans?|snatch(es)?|crunch(es)?|push.?ups?|pull.?(ups?|downs?)|rows?|barbell|dumbbells?|kettlebells?|cable|band(ed)?|monster|crab|lateral)\b|طعن|سكوات|ضغط|رفع|بار|دمبل|كيبل/;
const CARDIO =
  /\b(rowing machine|rower|rowerg|ski ?erg|bikes?|biking|cycling|cycle|spinning|treadmill|elliptical|cross.?trainer|stair ?(master|climber)s?|stairs|runs?|running|jog|jogging|walks?|walking|hike|hiking|swim|swimming|jump(ing)? rope|skipping|cardio)\b|دراجة|دراجه|جري|ركض|هرولة|هروله|مشي|سباحة|سباحه|سير كهربائي|آلة التجديف|جهاز التجديف|نط الحبل|كارديو/;
// A sport typed as an exercise (sports.ts has the ones with a button). Not "mountain climbers".
const SPORT =
  /\b(football|soccer|futsal|padel|paddle|tennis(?! ball)|basketball|volleyball|handball|badminton|table tennis|squash|pickle.?ball|cricket|golf|kayak(ing)?|canoe(ing)?|paddle.?board(ing)?|boxing|kick.?boxing|martial arts|karate|judo|taekwondo|jiu.?jitsu|bjj|mma|muay thai|bouldering|horse.?riding|yoga(?! (ball|block|mat))|pilates|dancing|skating|surfing|sailing|diving)\b|^(rock |indoor |wall )?climbing$|^rowing$|كرة القدم|كره القدم|بادل|تنس|كرة السلة|كره السله|كرة الطائرة|كره الطائره|الكرة الطائرة|كرة اليد|كره اليد|كريكيت|جولف|غولف|سكواش|كاياك|ملاكمة|ملاكمه|فنون قتالية|كاراتيه|جودو|ركوب الخيل|فروسية|يوغا|يوجا|بيلاتس|غوص/;
const HOLD = /\b(planks?|hold|wall.?sit|(dead|active|passive) hang|l.?sit|stretch(es|ing)?|battle ropes?)\b|بلانك|تمدد|إطالة|اطالة|اطاله|حبال القتال|حبال المعركة|ثبات/;

/** By its English or Arabic name, from the library or as somebody typed it. */
export function measureOf(name: string): Measure {
  const n = name.trim().toLowerCase().replace(/[’]/g, "'");
  if (CARRY.test(n)) return "carry";
  if (LIFT.test(n)) return "reps";
  if (CARDIO.test(n) || SPORT.test(n)) return "cardio";
  return HOLD.test(n) ? "hold" : "reps";
}

export interface Effort {
  seconds?: number | null;
  metres?: number | null;
}
export const isTimed = (set: Effort): boolean => Boolean(set.seconds || set.metres);

/** 600 → "10", 630 → "10:30", 20 → "0:20". */
export function minutesText(seconds: number): string {
  const rest = seconds % 60;
  return rest ? `${Math.floor(seconds / 60)}:${String(rest).padStart(2, "0")}` : String(seconds / 60);
}

/** What somebody typed as minutes, in seconds: "10", "10.5" or "10:30". Null when it is not a time. */
export function parseMinutes(typed: string): number | null {
  const text = typed.trim();
  const clock = text.match(/^(\d{0,3}):([0-5]\d)$/);
  const seconds = clock ? Number(clock[1]) * 60 + Number(clock[2]) : /^\d+([.,]\d+)?$/.test(text) ? Math.round(Number(text.replace(",", ".")) * 60) : 0;
  return seconds >= 1 && seconds <= 36000 ? seconds : null;
}

/** What a set that was saved is counted in: what was saved decides, not only the name. */
export function measureOfSet(set: Effort & { exercise: string; weightKg: number | null }): Measure {
  if (!isTimed(set)) return "reps";
  const named = measureOf(set.exercise);
  if (named === "cardio") return named;
  if (set.weightKg) return "carry";
  if (named !== "reps") return named;
  return set.metres ? "cardio" : "hold";
}

type Translate = (key: string, values: Record<string, string>) => string;

/** "20 min, 8 km", "45 sec", "500 m", in the language of `t`. */
export function effortText(set: Effort, t: Translate, number: (value: number) => string): string {
  const parts: string[] = [];
  if (set.seconds) parts.push(set.seconds < 60 ? t("exerciseEffort.seconds", { value: number(set.seconds) }) : t("exerciseEffort.minutes", { value: minutesText(set.seconds) }));
  if (set.metres) parts.push(set.metres < 1000 ? t("exerciseEffort.metres", { value: number(set.metres) }) : t("exerciseEffort.km", { value: number(set.metres / 1000) }));
  return parts.join(t("exerciseEffort.and", {}));
}
