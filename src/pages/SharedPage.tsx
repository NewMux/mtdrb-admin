import React, { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "../supabaseClient";
import i18n from "../i18n";
import { formatMoney } from "../utils/formatMoney";
import { effortText, isTimed } from "../utils/exerciseMeasure";
import { isShared, type SharedInvoice, type SharedMonth, type SharedWorkout, type Shared } from "../utils/sharedPage";

// ===== A PAGE SENT TO A CLIENT (/s/<token>) =====
// A workout recap, a monthly report or an invoice, opened by whoever holds the
// link, with no sign-in. share_open() returns everything it shows, and all of it
// is public to them. It is in the language the trainer sent it in, not the
// browser's. Light only, so it prints.

type T = ReturnType<typeof i18n.getFixedT>;
type State = { kind: "loading" | "gone" | "error" } | { kind: "ready"; shared: Shared };

export default function SharedPage() {
  const { token = "" } = useParams();
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const { data, error } = await supabase.rpc("share_open", { p_token: token });
        if (error) throw error;
        // reloadResources waits for the text itself; loadLanguages answers at once
        // when a load of the same language is already under way.
        if (isShared(data) && !i18n.hasResourceBundle(data.lang, "translation")) await i18n.reloadResources([data.lang]);
        if (active) setState(isShared(data) ? { kind: "ready", shared: data } : { kind: "gone" });
      } catch {
        if (active) setState({ kind: "error" });
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  // Private to whoever was sent it: keep it out of search engines.
  useEffect(() => {
    const robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const before = robots?.content;
    if (robots) robots.content = "noindex, nofollow";
    return () => {
      if (robots && before !== undefined) robots.content = before;
    };
  }, []);

  const lang = state.kind === "ready" ? state.shared.lang : i18n.language === "ar" ? "ar" : "en";
  const t = i18n.getFixedT(lang);

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900 antialiased print:bg-white" dir={lang === "ar" ? "rtl" : "ltr"} lang={lang}>
      <main className="mx-auto max-w-xl px-4 py-8 sm:py-12">
        {state.kind === "ready" ? (
          <Ready shared={state.shared} t={t} />
        ) : (
          <div className="rounded-2xl bg-white p-6 text-center" role="status">
            {state.kind === "loading" ? (
              <p className="text-gray-600">{t("sharedPage.loading")}</p>
            ) : (
              <>
                <h1 className="text-xl font-semibold">{state.kind === "gone" ? t("sharedPage.goneTitle") : t("sharedPage.errorTitle")}</h1>
                <p className="mt-2 text-gray-600">{state.kind === "gone" ? t("sharedPage.goneBody") : t("sharedPage.errorBody")}</p>
              </>
            )}
          </div>
        )}
        <p className="mt-6 text-center text-xs text-gray-600">{t("sharedPage.footer")}</p>
      </main>
    </div>
  );
}

const locale = (lang: string) => (lang === "ar" ? "ar-BH-u-nu-latn" : "en-GB");
function day(value: string | null, lang: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", year: "numeric" }) {
  if (!value) return "";
  const date = new Date(`${value.length === 7 ? `${value}-01` : value.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat(locale(lang), { ...options, timeZone: "UTC" }).format(date);
}
const number = (value: number, lang: string) => new Intl.NumberFormat(locale(lang), { maximumFractionDigits: 2 }).format(value);

function Ready({ shared, t }: { shared: Shared; t: T }) {
  const { lang } = shared;
  return (
    <>
      <p className="text-sm font-medium text-gray-600">{shared.business}</p>
      {shared.kind === "workout" && <Workout page={shared.page} name={shared.first_name} lang={lang} t={t} />}
      {shared.kind === "month" && <Month page={shared.page} name={shared.first_name} lang={lang} t={t} />}
      {shared.kind === "invoice" && <Invoice page={shared.page} name={shared.first_name} lang={lang} t={t} />}
    </>
  );
}

type PageProps<P> = { page: P; name: string; lang: string; t: T };

function Title({ children, sub }: { children: React.ReactNode; sub?: string }) {
  return (
    <header className="mb-5 mt-1">
      <h1 className="text-2xl font-bold tracking-tight">{children}</h1>
      {sub ? <p className="mt-1 text-gray-600">{sub}</p> : null}
    </header>
  );
}

function Card({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <section className="mb-4 rounded-2xl bg-white p-5 print:border print:border-gray-200">
      {title ? <h2 className="mb-3 text-base font-semibold">{title}</h2> : null}
      {children}
    </section>
  );
}

function Row({ label, value, strong }: { label: React.ReactNode; value: React.ReactNode; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 border-t border-gray-100 py-2 first:border-t-0 ${strong ? "font-semibold" : ""}`}>
      <span className="min-w-0 break-words">{label}</span>
      <span className="shrink-0 tabular-nums">{value}</span>
    </div>
  );
}

const effortOf = (set: SharedWorkout["sets"][number]) => ({ seconds: set.seconds, metres: set.distance_m });
const timeText = (set: SharedWorkout["sets"][number], lang: string, t: T) => effortText(effortOf(set), t, (value) => number(value, lang));

function Workout({ page, name, lang, t }: PageProps<SharedWorkout>) {
  // Sets of the same exercise in a row read as one block, as they were done.
  const groups: { exercise: string; sets: SharedWorkout["sets"] }[] = [];
  for (const set of page.sets) {
    const last = groups[groups.length - 1];
    if (last && last.exercise.toLowerCase() === set.exercise.toLowerCase()) last.sets.push(set);
    else groups.push({ exercise: set.exercise, sets: [set] });
  }
  return (
    <>
      <Title sub={[day(page.day, lang), page.duration_min ? t("sharedPage.minutes", { value: number(page.duration_min, lang) }) : ""].filter(Boolean).join(" · ")}>
        {page.title || t("sharedPage.workoutTitle", { name })}
      </Title>
      {groups.map((group, i) => (
        <Card key={i} title={group.exercise}>
          {group.sets.map((set, n) => (
            <Row
              key={n}
              label={
                <>
                  {t("sharedPage.set", { n: number(n + 1, lang) })}
                  {set.record ? <span className="ms-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">{t("sharedPage.record")}</span> : null}
                </>
              }
              value={
                isTimed(effortOf(set))
                  ? set.weight_kg ? t("sharedPage.weightTime", { kg: number(set.weight_kg, lang), time: timeText(set, lang, t) }) : timeText(set, lang, t)
                  : set.weight_kg === null
                  ? t("sharedPage.reps", { reps: number(set.reps, lang) })
                  : t("sharedPage.weightReps", { kg: number(set.weight_kg, lang), reps: number(set.reps, lang) })
              }
            />
          ))}
        </Card>
      ))}
      {page.notes ? (
        <Card title={t("sharedPage.notes")}>
          <p className="whitespace-pre-line text-gray-700" dir="auto">{page.notes}</p>
        </Card>
      ) : null}
    </>
  );
}

function measurementName(what: string, t: T) {
  if (what.toLowerCase() === "weight") return t("sharedPage.weight");
  if (what.toLowerCase() === "body_fat") return t("sharedPage.bodyFat");
  return what;
}

function Month({ page, name, lang, t }: PageProps<SharedMonth>) {
  const change = (value: number, before: number | null, unit: string) =>
    `${number(value, lang)} ${unit}${before === null || before === value ? "" : ` (${value > before ? "+" : "−"}${number(Math.abs(value - before), lang)})`}`;
  const kg = t("sharedPage.kg");
  const unitOf = (unit: string) => (unit === "kg" ? kg : unit === "cm" ? t("sharedPage.cm") : unit);
  return (
    <>
      <Title sub={day(page.month, lang, { month: "long", year: "numeric" })}>{t("sharedPage.monthTitle", { name })}</Title>
      {page.comment ? (
        <Card>
          <p className="whitespace-pre-line text-gray-700" dir="auto">{page.comment}</p>
        </Card>
      ) : null}
      <Card>
        <Row label={t("sharedPage.sessions")} value={number(page.sessions, lang)} />
        <Row label={t("sharedPage.workouts")} value={number(page.workouts, lang)} />
      </Card>
      {page.lifts.length ? (
        <Card title={t("sharedPage.lifts")}>
          {page.lifts.map((lift) => (
            <Row key={lift.exercise} label={lift.exercise} value={<bdi>{change(lift.weight_kg, lift.before_kg, kg)}</bdi>} />
          ))}
        </Card>
      ) : null}
      {page.measurements.length ? (
        <Card title={t("sharedPage.measurements")}>
          {page.measurements.map((m) => (
            <Row key={m.what} label={measurementName(m.what, t)} value={<bdi>{change(m.value, m.before, unitOf(m.unit))}</bdi>} />
          ))}
        </Card>
      ) : null}
      {page.goals.length ? (
        <Card title={t("sharedPage.goals")}>
          {page.goals.map((goal, i) => (
            <Row
              key={i}
              label={goal.title || (goal.kind === "sessions" ? t("sharedPage.sessions") : measurementName(goal.what, t))}
              value={
                goal.status === "reached"
                  ? t("sharedPage.reached")
                  : goal.target === null
                    ? t("sharedPage.inProgress")
                    : t("sharedPage.ofTarget", { value: number(goal.current ?? goal.start ?? 0, lang), target: number(goal.target, lang) })
              }
            />
          ))}
        </Card>
      ) : null}
    </>
  );
}

function Invoice({ page, name, lang, t }: PageProps<SharedInvoice>) {
  const money = (value: number) => <bdi>{formatMoney(value, page.currency, locale(lang))}</bdi>;
  const status = { paid: t("sharedPage.paid"), overdue: t("sharedPage.overdue"), pending: t("sharedPage.unpaid") }[page.status];
  const colours = { paid: "bg-green-100 text-green-900", overdue: "bg-red-100 text-red-900", pending: "bg-amber-100 text-amber-900" }[page.status];
  return (
    <>
      <Title sub={t("sharedPage.invoiceFor", { name })}>
        {t("sharedPage.invoiceTitle")}
        <span className={`ms-3 rounded-full px-3 py-1 align-middle text-sm font-medium ${colours}`}>{status}</span>
      </Title>
      <Card>
        {page.number ? <Row label={t("sharedPage.invoiceNumber")} value={<bdi>{page.number}</bdi>} /> : null}
        {page.issue_date ? <Row label={t("sharedPage.issued")} value={day(page.issue_date, lang)} /> : null}
        {page.status === "paid" && page.paid_date ? (
          <Row label={t("sharedPage.paidOn")} value={day(page.paid_date, lang)} />
        ) : page.due_date ? (
          <Row label={t("sharedPage.due")} value={day(page.due_date, lang)} />
        ) : null}
      </Card>
      <Card>
        {page.items.map((item, i) => (
          <Row
            key={i}
            label={`${item.description}${item.quantity && item.quantity !== 1 ? ` × ${number(item.quantity, lang)}` : ""}`}
            value={item.unit_price === null ? "" : money(item.unit_price * (item.quantity ?? 1))}
          />
        ))}
        {page.tax > 0 ? (
          <>
            <Row label={t("sharedPage.net")} value={money(page.net)} />
            <Row label={t("sharedPage.tax")} value={money(page.tax)} />
          </>
        ) : null}
        <Row label={t("sharedPage.total")} value={money(page.total)} strong />
        {page.status !== "paid" && page.paid > 0 ? (
          <>
            <Row label={t("sharedPage.paidSoFar")} value={money(page.paid)} />
            <Row label={t("sharedPage.leftToPay")} value={money(page.total - page.paid)} strong />
          </>
        ) : null}
      </Card>
    </>
  );
}
