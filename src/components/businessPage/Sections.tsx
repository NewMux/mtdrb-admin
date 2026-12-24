import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { FiMapPin } from "react-icons/fi";
import { clockIn, mapLink, openNow, WEEK_DAYS, type BusinessPage } from "../../utils/businessPage";
import { listed } from "../../utils/listText";
import { marketWords } from "../../utils/marketWords";
import type { Topic } from "./EnquiryForm";
import { clockTime, dayName, pagePrice, planLength, wallTime, weekDay } from "./format";

const askButton =
  "inline-flex min-h-10 shrink-0 items-center justify-center rounded-full border border-gray-300 bg-white px-4 text-sm font-semibold text-gray-900 transition-colors hover:border-gray-400 hover:bg-gray-50";

export function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={`bp-${id}`} className="mt-10">
      <h2 id={`bp-${id}`} className="text-xl font-bold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

export function Plans({ page, onAsk }: { page: BusinessPage; onAsk: (topic: Topic) => void }) {
  const { t, i18n } = useTranslation();
  if (page.plans.length === 0) return null;
  return (
    <Section id="plans" title={t("businessPage.plans.title")}>
      <ul className="mt-4 divide-y divide-gray-200 overflow-hidden rounded-3xl border border-gray-200 bg-white">
        {page.plans.map((plan) => (
          <li key={plan.id} className="flex items-center justify-between gap-4 p-5">
            <div className="min-w-0 flex-1">
              <h3 className="break-words font-semibold" dir="auto">{plan.name}</h3>
              <p className="mt-0.5 text-[15px] text-gray-900">
                <span className="font-semibold">{pagePrice(plan.price, page.currency, i18n.language)}</span>
                {planLength(plan.durationDays, t) && <span className="text-gray-600"> · {planLength(plan.durationDays, t)}</span>}
              </p>
              {plan.description && <p className="mt-1 whitespace-pre-line break-words text-sm leading-relaxed text-gray-600" dir="auto">{plan.description}</p>}
            </div>
            {page.accepting && (
              <button type="button" className={askButton} onClick={() => onAsk(`plan:${plan.id}`)}>
                {t("businessPage.plans.ask")}{" "}<span className="sr-only">{plan.name}</span>
              </button>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-gray-600">{t("businessPage.plans.note", { name: page.name })}</p>
    </Section>
  );
}

export function Classes({ page, onAsk }: { page: BusinessPage; onAsk: (topic: Topic) => void }) {
  const { t, i18n } = useTranslation();
  if (page.classes.length === 0) return null;
  const days = new Map<string, BusinessPage["classes"]>();
  for (const c of page.classes) {
    const day = dayName(c.startsAt, i18n.language, page.timeZone);
    days.set(day, [...(days.get(day) ?? []), c]);
  }
  return (
    <Section id="classes" title={t("businessPage.classes.title")}>
      {[...days].map(([day, classes]) => (
        <div key={day} className="mt-4">
          <h3 className="text-sm font-semibold text-gray-600">{day}</h3>
          <ul className="mt-2 divide-y divide-gray-200 overflow-hidden rounded-3xl border border-gray-200 bg-white">
            {classes.map((c) => {
              const at = clockTime(c.startsAt, i18n.language, page.timeZone);
              return (
                <li key={c.id} className="flex items-center justify-between gap-4 px-5 py-4">
                  <div className="min-w-0">
                    <p className="break-words font-semibold" dir="auto">{c.name}</p>
                    <p className="text-sm text-gray-600">{[at, c.coach && t("businessPage.classes.with", { coach: c.coach })].filter(Boolean).join(" · ")}</p>
                  </div>
                  {c.full ? (
                    <span className="shrink-0 rounded-full bg-gray-100 px-3 py-1 text-sm font-medium text-gray-700">{t("businessPage.classes.full")}</span>
                  ) : page.accepting ? (
                    <button type="button" className={askButton} onClick={() => onAsk(`class:${c.id}`)}>
                      {t("businessPage.classes.ask")}{" "}<span className="sr-only">{c.name}, {day}, {at}</span>
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </Section>
  );
}

export function Locations({ page }: { page: BusinessPage }) {
  const { t, i18n } = useTranslation();
  if (page.locations.length === 0) return null;
  const today = clockIn(page.timeZone).day;
  return (
    <Section id="locations" title={t("businessPage.places.title")}>
      <ul className="mt-4 grid gap-4 sm:grid-cols-2">
        {page.locations.map((place) => (
          <li key={place.name} className="rounded-3xl border border-gray-200 bg-white p-5">
            <div className="flex items-start justify-between gap-3">
              <h3 className="min-w-0 break-words font-semibold" dir="auto">{place.name}</h3>
              {place.hours && (
                <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${openNow(place.hours, page.timeZone) ? "bg-green-100 text-green-800" : "bg-gray-100 text-gray-700"}`}>
                  {t(openNow(place.hours, page.timeZone) ? "businessPage.places.open" : "businessPage.places.closedNow")}
                </span>
              )}
            </div>
            {place.address && (
              <>
                <p className="mt-1 break-words text-[15px] text-gray-600" dir="auto">{place.address}</p>
                <a
                  href={mapLink([place.address, page.city, page.countryCode].filter(Boolean).join(", "))} target="_blank" rel="noopener noreferrer"
                  className="mt-2 inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-blue-700 underline-offset-2 hover:underline"
                >
                  <FiMapPin className="h-4 w-4" aria-hidden="true" />
                  {t("businessPage.places.map")}{" "}<span className="sr-only">{place.name}</span>
                </a>
              </>
            )}
            {place.hours && (
              <dl className="mt-3 space-y-1 border-t border-gray-200 pt-3 text-sm" aria-label={t("businessPage.places.hours", { name: place.name })}>
                {WEEK_DAYS.map((day, i) => {
                  const h = place.hours?.[day];
                  return (
                    <div key={day} className={`flex justify-between gap-4 ${day === today ? "font-semibold text-gray-900" : "text-gray-600"}`}>
                      <dt>{weekDay(i, i18n.language)}</dt>
                      <dd>{h ? `${wallTime(h.open, i18n.language)} – ${wallTime(h.close, i18n.language)}` : t("businessPage.places.closed")}</dd>
                    </div>
                  );
                })}
              </dl>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function Team({ page }: { page: BusinessPage }) {
  const { t } = useTranslation();
  if (page.team.length === 0) return null;
  return (
    <Section id="team" title={t("businessPage.team.title")}>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {page.team.map((person, i) => (
          <li key={`${person.firstName}-${i}`} className="flex items-center gap-3 rounded-2xl border border-gray-200 bg-white p-4">
            <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-blue-50 text-base font-bold text-blue-800">{person.firstName.slice(0, 1).toUpperCase()}</span>
            <div className="min-w-0">
              <h3 className="break-words font-semibold" dir="auto">{person.firstName}</h3>
              {person.specialties.length > 0 && <p className="break-words text-sm text-gray-600" dir="auto">{listed(marketWords(person.specialties))}</p>}
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function About({ page }: { page: BusinessPage }) {
  const { t } = useTranslation();
  if (!page.bio) return null;
  return (
    <Section id="about" title={t("businessPage.about.title")}>
      <p className="mt-3 whitespace-pre-line break-words text-[15px] leading-relaxed text-gray-700" dir="auto">{page.bio}</p>
    </Section>
  );
}
