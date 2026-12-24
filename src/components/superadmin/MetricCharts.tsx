import React from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  Rectangle,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { TooltipProps } from "recharts";
import type { PlanKey } from "../../types/platformAdmin";
import { formatMoney } from "../../utils/platformMetrics";

/**
 * The owner console's charts (Dashboard, Money, Growth and usage). Each is a
 * Recharts chart of a fixed height inside an element with role="img" and the
 * caller's summary as its accessible name, with a tooltip on hover and, for two
 * or more series, a legend beside it (outside the img, so screen readers reach
 * it too). Marks follow the console's chart rules: 2px lines, rounded data ends,
 * a 2px surface gap between stacked fills, a recessive grid, and the fixed
 * categorical colours #257de0, #f47230, #00b894, #f2a600 (lost: #ec4647).
 *
 * Axis text and grid lines take the wrapper's text colour (currentColor), so they
 * follow light and dark mode with the page; the gap between stacked areas is the
 * card's surface colour (white, gray-800 in dark mode).
 */

const BLUE = "#257de0";
const ORANGE = "#f47230";
const GREEN = "#00b894";
const YELLOW = "#f2a600";
const RED = "#ec4647";

/** The space between stacked fills, in pixels. */
const GAP = 2;
/** The rounding of a bar's data end. */
const RADIUS = 4;

const COUNT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const formatCount = (n: number) => COUNT.format(n);

/** An axis tick in the chart's own format, less ".00" cents and with a real minus sign. */
const tickIn = (format: (n: number) => string) => (n: number) =>
  format(n).replace(/\.00(?!\d)/, "").replace("-", "−");

const AXIS_PROPS = {
  axisLine: false,
  tickLine: false,
  tick: { fill: "currentColor", fontSize: 12 },
} as const;

// Axis text: gray-600 on white and gray-300 on gray-800 both pass AA. The stacked
// areas' top edge is drawn in the surface colour to leave a gap above the band below.
const FRAME_CLASS =
  "text-gray-600 dark:text-gray-300 [&_.recharts-area-curve]:stroke-white dark:[&_.recharts-area-curve]:stroke-gray-800";

interface LegendItem {
  label: string;
  color: string;
  /** A figure shown after the label, e.g. the series' total. */
  value?: string;
}

function ChartLegend({ items }: { items: LegendItem[] }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-300">
      {items.map((item) => (
        <li key={item.label} className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: item.color }} />
          <span>{item.label}</span>
          {item.value !== undefined ? (
            <span className="font-medium tabular-nums text-gray-900 dark:text-white">{item.value}</span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function ChartFrame({
  ariaLabel,
  height,
  legend,
  children,
}: {
  ariaLabel: string;
  height: number;
  legend?: LegendItem[];
  children: React.ReactElement;
}) {
  return (
    <div className="text-start">
      {/* Left to right in Arabic too: otherwise SVG flips "end"-anchored text, and the axis
          figures and the last point's value are drawn on the wrong side, past the edge. */}
      <div role="img" dir="ltr" aria-label={ariaLabel} className={FRAME_CLASS} style={{ height }}>
        <ResponsiveContainer width="100%" height={height}>
          {children}
        </ResponsiveContainer>
      </div>
      {legend && legend.length >= 2 ? <ChartLegend items={legend} /> : null}
    </div>
  );
}

interface TipRow {
  label: string;
  value: string;
  color?: string;
  strong?: boolean;
}

function TipBox({ title, rows }: { title: string; rows: TipRow[] }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-xs shadow-lg dark:border-gray-600 dark:bg-gray-900">
      <p className="mb-1 font-medium text-gray-900 dark:text-white">{title}</p>
      <ul className="space-y-0.5">
        {rows.map((row) => (
          <li
            key={row.label}
            className={`flex items-center justify-between gap-4 ${
              row.strong ? "border-t border-gray-200 pt-0.5 dark:border-gray-700" : ""
            } text-gray-700 dark:text-gray-200`}
          >
            <span className="inline-flex items-center gap-1.5">
              {row.color ? (
                <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: row.color }} />
              ) : null}
              {row.label}
            </span>
            <span className="font-medium tabular-nums text-gray-900 dark:text-white">{row.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A Recharts tooltip `content` that renders our own row object (the hovered datum). */
function tipFor<Row>(render: (row: Row) => { title: string; rows: TipRow[] }) {
  return function ChartTip(props: TooltipProps<number, string>) {
    const row = props.active ? (props.payload?.[0]?.payload as Row | undefined) : undefined;
    if (!row) return null;
    const { title, rows } = render(row);
    return <TipBox title={title} rows={rows} />;
  };
}

const LINE_CURSOR = { stroke: "currentColor", strokeOpacity: 0.35, strokeWidth: 1 };
const BAR_CURSOR = { fill: "currentColor", fillOpacity: 0.08 };

// Recharts finds its parts by element type, so the grid is spread in place rather
// than wrapped in a component of our own.
const GRID_PROPS = { vertical: false, stroke: "currentColor", strokeOpacity: 0.15 } as const;

/** The props Recharts gives a bar's `shape`. */
interface BarShapeProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fill?: string;
  /** [start, end] in a stack, else the value. */
  value?: number | [number, number];
  payload?: { total?: number };
}

/** Bars narrower than this (a year of days) are drawn plain: gaps and rounding would only add noise. */
const THIN_BAR = 4;

/**
 * One segment of a stacked bar: a 2px gap below it unless it stands on the
 * baseline, and rounded at the top only when it is the stack's top segment.
 */
function StackedSegment(props: unknown) {
  const { x = 0, y = 0, width = 0, height = 0, fill, value, payload } = props as BarShapeProps;
  if (!(height > 0) || !(width > 0)) return <g />;
  const [start, end] = Array.isArray(value) ? value : [0, value ?? 0];
  const thin = width < THIN_BAR;
  const gap = start === 0 || thin ? 0 : Math.min(GAP, Math.max(0, height - 1));
  const top = !thin && payload?.total !== undefined && end === payload.total;
  return (
    <Rectangle
      x={x}
      y={y}
      width={width}
      height={height - gap}
      fill={fill}
      radius={top ? [RADIUS, RADIUS, 0, 0] : 0}
    />
  );
}

// ---------------------------------------------------------------------------

interface LinePoint {
  label: string;
  value: number;
}

interface DotProps {
  key?: string;
  index?: number;
  cx?: number;
  cy?: number;
  value?: number;
}

const LINE_HEIGHT = 240;

/** One series over time (MRR by week, active people per week); the last point carries its value. */
export function MrrLine({
  points,
  formatValue = formatCount,
  valueLabel = "Value",
  ariaLabel,
}: {
  points: LinePoint[];
  formatValue?: (n: number) => string;
  /** What the figure is, beside it when a point is pointed at. */
  valueLabel?: string;
  ariaLabel: string;
}) {
  const last = points.length - 1;
  const falls = last > 0 && points[last].value < points[last - 1].value;
  const renderDot = (props: unknown) => {
    const { key, index, cx, cy, value } = props as DotProps;
    if (index !== last || cx === undefined || cy === undefined || value === undefined) return <g key={key} />;
    return (
      <g key={key}>
        <circle cx={cx} cy={cy} r={4} fill={BLUE} strokeWidth={2} className="stroke-white dark:stroke-gray-800" />
        {/* On the side the line does not come from; above it when there is no room below. */}
        <text
          x={cx}
          y={falls && cy < LINE_HEIGHT - 60 ? cy + 20 : cy - 10}
          textAnchor={points.length === 1 ? "start" : "end"}
          fontSize={12}
          fontWeight={600}
          className="fill-gray-900 dark:fill-white"
        >
          {formatValue(value)}
        </text>
      </g>
    );
  };
  return (
    <ChartFrame ariaLabel={ariaLabel} height={LINE_HEIGHT}>
      <LineChart data={points} margin={{ top: 24, right: 16, bottom: 0, left: 0 }}>
        <CartesianGrid {...GRID_PROPS} />
        <XAxis dataKey="label" {...AXIS_PROPS} minTickGap={24} />
        <YAxis {...AXIS_PROPS} width={64} domain={[0, "auto"]} tickFormatter={tickIn(formatValue)} />
        <Tooltip
          cursor={LINE_CURSOR}
          content={tipFor<LinePoint>((p) => ({ title: p.label, rows: [{ label: valueLabel, value: formatValue(p.value), color: BLUE }] }))}
        />
        <Line
          type="monotone"
          dataKey="value"
          stroke={BLUE}
          strokeWidth={2}
          dot={renderDot}
          activeDot={{ r: 4, fill: BLUE, strokeWidth: 2, className: "stroke-white dark:stroke-gray-800" }}
          isAnimationActive={false}
        />
      </LineChart>
    </ChartFrame>
  );
}

// ---------------------------------------------------------------------------

const PLAN_SERIES = [
  { key: "gym", label: "MTDRB Gym", color: BLUE },
  { key: "trainer_month", label: "Go Pro monthly", color: ORANGE },
  { key: "trainer_year", label: "Go Pro yearly", color: GREEN },
  { key: "tracker", label: "Personal tracker", color: YELLOW },
] as const;

type PlanSeriesKey = (typeof PLAN_SERIES)[number]["key"];
type PlanRow = { label: string; total: number } & Record<PlanSeriesKey, number>;

/** MRR by plan over time, stacked (MTDRB Gym, Go Pro monthly, Go Pro yearly, personal tracker), in dollars. */
export function StackedPlanArea({
  weeks,
  ariaLabel,
}: {
  weeks: { label: string; byPlan: Record<PlanKey, number> }[];
  ariaLabel: string;
}) {
  const data: PlanRow[] = weeks.map(({ label, byPlan }) => {
    const row = {
      label,
      gym: (byPlan.gym_month ?? 0) + (byPlan.gym_year ?? 0),
      trainer_month: byPlan.trainer_month ?? 0,
      trainer_year: byPlan.trainer_year ?? 0,
      tracker: (byPlan.tracker_month ?? 0) + (byPlan.tracker ?? 0),
    };
    return { ...row, total: row.gym + row.trainer_month + row.trainer_year + row.tracker };
  });
  const latest = data[data.length - 1];
  const legend = PLAN_SERIES.map((s) => ({
    label: s.label,
    color: s.color,
    value: latest ? formatMoney(latest[s.key]) : undefined,
  }));
  return (
    <ChartFrame ariaLabel={ariaLabel} height={240} legend={legend}>
      <AreaChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
        <CartesianGrid {...GRID_PROPS} />
        <XAxis dataKey="label" {...AXIS_PROPS} minTickGap={24} />
        <YAxis {...AXIS_PROPS} width={64} tickFormatter={tickIn(formatMoney)} />
        <Tooltip
          cursor={LINE_CURSOR}
          content={tipFor<PlanRow>((row) => ({
            title: row.label,
            rows: [
              // Top of the stack first, as it reads on the chart.
              ...[...PLAN_SERIES].reverse().map((s) => ({ label: s.label, value: formatMoney(row[s.key]), color: s.color })),
              { label: "Total", value: formatMoney(row.total), strong: true },
            ],
          }))}
        />
        {PLAN_SERIES.map((s) => (
          <Area
            key={s.key}
            type="monotone"
            dataKey={s.key}
            name={s.label}
            stackId="plans"
            fill={s.color}
            fillOpacity={1}
            stroke="#ffffff"
            strokeWidth={GAP * 2}
            activeDot={false}
            isAnimationActive={false}
          />
        ))}
      </AreaChart>
    </ChartFrame>
  );
}

// ---------------------------------------------------------------------------

interface DailyRow {
  label: string;
  total: number;
  values: Record<string, number>;
}

/** Counts per day stacked by series (e.g. new customers, trainers and gyms), with each series' total in the legend. */
export function DailyStackedBars({
  days,
  series,
  ariaLabel,
}: {
  days: { label: string; values: Record<string, number> }[];
  series: { key: string; label: string; color: string }[];
  ariaLabel: string;
}) {
  const data: DailyRow[] = days.map(({ label, values }) => ({
    label,
    values,
    total: series.reduce((sum, s) => sum + (values[s.key] ?? 0), 0),
  }));
  const legend = series.map((s) => ({
    label: s.label,
    color: s.color,
    value: formatCount(data.reduce((sum, d) => sum + (d.values[s.key] ?? 0), 0)),
  }));
  return (
    <ChartFrame ariaLabel={ariaLabel} height={240} legend={legend}>
      <BarChart
        data={data}
        margin={{ top: 8, right: 16, bottom: 0, left: 0 }}
        // A year of days leaves no room between bars: they read as one silhouette.
        barCategoryGap={data.length > 120 ? 0 : "15%"}
        maxBarSize={32}
      >
        <CartesianGrid {...GRID_PROPS} />
        <XAxis dataKey="label" {...AXIS_PROPS} minTickGap={24} />
        <YAxis {...AXIS_PROPS} width={48} allowDecimals={false} tickFormatter={tickIn(formatCount)} />
        <Tooltip
          cursor={BAR_CURSOR}
          content={tipFor<DailyRow>((row) => ({
            title: row.label,
            rows: [
              ...[...series].reverse().map((s) => ({ label: s.label, value: formatCount(row.values[s.key] ?? 0), color: s.color })),
              ...(series.length > 1 ? [{ label: "Total", value: formatCount(row.total), strong: true }] : []),
            ],
          }))}
        />
        {series.map((s) => (
          <Bar
            key={s.key}
            dataKey={(row: DailyRow) => row.values[s.key] ?? 0}
            name={s.label}
            stackId="days"
            fill={s.color}
            shape={StackedSegment}
            isAnimationActive={false}
          />
        ))}
      </BarChart>
    </ChartFrame>
  );
}

// ---------------------------------------------------------------------------

interface GainLossRow {
  label: string;
  gained: number;
  /** Negative: drawn below zero. */
  lost: number;
}

const signedMoney = (n: number) => (n > 0 ? `+${formatMoney(n)}` : n < 0 ? `−${formatMoney(-n)}` : formatMoney(0));

/** MRR gained (above zero) and lost (below zero) by week, in dollars. */
export function GainLossBars({
  weeks,
  ariaLabel,
}: {
  weeks: { label: string; gained: number; lost: number }[];
  ariaLabel: string;
}) {
  const data: GainLossRow[] = weeks.map((w) => ({ label: w.label, gained: Math.abs(w.gained), lost: -Math.abs(w.lost) }));
  const gained = data.reduce((sum, w) => sum + w.gained, 0);
  const lost = data.reduce((sum, w) => sum - w.lost, 0);
  const legend = [
    { label: "Gained", color: BLUE, value: formatMoney(gained) },
    { label: "Lost", color: RED, value: formatMoney(lost) },
  ];
  return (
    <ChartFrame ariaLabel={ariaLabel} height={240} legend={legend}>
      <BarChart data={data} margin={{ top: 8, right: 16, bottom: 0, left: 0 }} stackOffset="sign" barCategoryGap="25%" maxBarSize={32}>
        <CartesianGrid {...GRID_PROPS} />
        <XAxis dataKey="label" {...AXIS_PROPS} minTickGap={24} />
        <YAxis {...AXIS_PROPS} width={64} tickFormatter={tickIn(formatMoney)} />
        <Tooltip
          cursor={BAR_CURSOR}
          content={tipFor<GainLossRow>((row) => ({
            title: row.label,
            rows: [
              { label: "Gained", value: signedMoney(row.gained), color: BLUE },
              { label: "Lost", value: signedMoney(row.lost), color: RED },
              { label: "Net", value: signedMoney(row.gained + row.lost), strong: true },
            ],
          }))}
        />
        {/* Radius [4,4,0,0] rounds the data end: the top of a gain, the bottom of a loss. */}
        <Bar dataKey="gained" name="Gained" stackId="mrr" fill={BLUE} radius={[RADIUS, RADIUS, 0, 0]} isAnimationActive={false} />
        <Bar dataKey="lost" name="Lost" stackId="mrr" fill={RED} radius={[RADIUS, RADIUS, 0, 0]} isAnimationActive={false} />
        <ReferenceLine y={0} stroke="currentColor" strokeOpacity={0.5} />
      </BarChart>
    </ChartFrame>
  );
}
