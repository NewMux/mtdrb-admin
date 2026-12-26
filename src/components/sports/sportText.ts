// How a sport reads on the website: its name, one session, and what it adds up to.
import type { TFunction } from "i18next";
import { effortText } from "../../utils/exerciseMeasure";
import { effortOf, sportOf, type LoggedSport, type SportTotals } from "../../utils/sports";

type Format = (value: number) => string;

/** Its name in the reader's language; one that is not in the list by its own name. */
export function sportName(key: string, typed: string, t: TFunction): string {
  const known = sportOf(key);
  return known && (known.key !== "other" || !typed) ? t(`sports.names.${known.key}`) : typed;
}

/** "1:30 h" is hard to read: "7 h 30 min". */
export function hoursText(minutes: number, t: TFunction, format: Format): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? t("sports.hours", { value: format(hours) }) : "", rest || !hours ? t("sports.minutesShort", { value: format(rest) }) : ""].filter(Boolean).join(" ");
}

export function sportPace(key: string, seconds: number, metres: number | null, t: TFunction, format: Format): string {
  if (!seconds || !metres) return "";
  if (key === "cycle") return t("sports.speed", { value: format(Math.round((metres / 1000 / (seconds / 3600)) * 10) / 10) });
  const per = key === "swim" ? 100 : key === "row" ? 500 : 1000;
  const pace = Math.round((seconds * per) / metres);
  return t("sports.pace", { pace: `${Math.floor(pace / 60)}:${String(pace % 60).padStart(2, "0")}`, distance: effortText({ metres: per }, t, format) });
}

/** "90 min · 6-4 6-3 · Hard". */
export function sportLine(s: LoggedSport, t: TFunction, format: Format): string {
  const effort = effortOf(s.rpe);
  return [
    effortText({ seconds: s.seconds, ...(s.metres ? { metres: s.metres } : null) }, t, format),
    sportPace(s.sport, s.seconds, s.metres, t, format),
    s.score,
    effort ? t(`sports.efforts.${effort}`) : "",
  ].filter(Boolean).join(" · ");
}

/** "6 times this month · 7 h 30 min · 12 km" and "Longest 2 km · Fastest 1 km in 25 min". */
export function sportTotalLines(s: SportTotals, t: TFunction, format: Format, day: (day: string) => string, thisMonth: boolean): string[] {
  const month = s.month.sessions
    ? [
        t(thisMonth ? "sports.thisMonth" : "sports.thatMonth", { count: s.month.sessions }),
        hoursText(s.month.minutes, t, format),
        s.month.metres ? effortText({ metres: s.month.metres }, t, format) : "",
      ]
    : [t("sports.last", { day: day(s.lastDay) })];
  const bests = [
    t("sports.longest", { what: s.longestMetres ? effortText({ metres: s.longestMetres }, t, format) : hoursText(s.longestMinutes, t, format) }),
    s.fastest ? t("sports.fastest", { distance: effortText({ metres: s.fastest.metres }, t, format), time: effortText({ seconds: s.fastest.seconds }, t, format) }) : "",
  ];
  return [month, bests].map((parts) => parts.filter(Boolean).join(" · "));
}
