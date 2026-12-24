import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

// jsdom has no layout, so ResponsiveContainer would measure 0×0 and draw nothing:
// give the chart a fixed size instead.
vi.mock("recharts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("recharts")>();
  return {
    ...actual,
    ResponsiveContainer: ({ children, height }: { children: React.ReactElement; height?: number | string }) =>
      React.cloneElement(children, { width: 640, height: typeof height === "number" ? height : 240 }),
  };
});

import { DailyStackedBars, GainLossBars, MrrLine, StackedPlanArea } from "../MetricCharts";
import { formatMoney } from "../../../utils/platformMetrics";

const legendItems = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("ul li")).map((li) => li.textContent);

describe("MrrLine", () => {
  it("is an image named by its summary, labels the last point, and has no legend for one series", () => {
    const { container } = render(
      <MrrLine
        ariaLabel="MRR by week, from $1,500.00 to $1,813.95."
        formatValue={formatMoney}
        points={[
          { label: "Nov 24", value: 1500 },
          { label: "Dec 1", value: 1620.5 },
          { label: "Dec 8", value: 1813.95 },
        ]}
      />,
    );
    const img = screen.getByRole("img", { name: "MRR by week, from $1,500.00 to $1,813.95." });
    expect(within(img).getByText("$1,813.95")).toBeInTheDocument();
    // Drawn left to right whatever the page's language, or its figures land on the wrong side.
    expect(img).toHaveAttribute("dir", "ltr");
    // Only the last point carries a label and a marker.
    expect(within(img).queryByText("$1,620.50")).toBeNull();
    expect(img.querySelectorAll("circle")).toHaveLength(1);
    expect(img.querySelector(".recharts-line-curve")).toHaveAttribute("stroke-width", "2");
    // Horizontal grid lines only, in the text colour (so they follow dark mode).
    expect(img.querySelectorAll(".recharts-cartesian-grid-horizontal line").length).toBeGreaterThan(0);
    expect(img.querySelector(".recharts-cartesian-grid-vertical")).toBeNull();
    expect(img.querySelector(".recharts-cartesian-grid-horizontal line")).toHaveAttribute("stroke", "currentColor");
    expect(container.querySelector("ul")).toBeNull();
  });

  it("writes the last value on the side the line does not come from", () => {
    const place = (values: number[]) => {
      const { container, unmount } = render(<MrrLine ariaLabel="Visits" points={values.map((value, i) => ({ label: `Dec ${i + 1}`, value }))} />);
      const dot = Number(container.querySelector("circle")?.getAttribute("cy"));
      const label = Number([...container.querySelectorAll("text")].find((t) => t.getAttribute("font-weight") === "600")?.getAttribute("y"));
      unmount();
      return label < dot ? "above" : "below";
    };
    expect(place([100, 200])).toBe("above");
    expect(place([200, 100])).toBe("below");
    // Down at the axis there is no room below.
    expect(place([200, 0])).toBe("above");
    expect(place([200])).toBe("above");
  });

  it("formats plain counts without a formatter", () => {
    render(<MrrLine ariaLabel="Active people per week" points={[{ label: "Dec 8", value: 2940 }]} />);
    expect(within(screen.getByRole("img", { name: "Active people per week" })).getByText("2,940")).toBeInTheDocument();
  });
});

describe("StackedPlanArea", () => {
  it("stacks the four plans in the fixed order, the two gym periods together, with the latest values in the legend", () => {
    const { container } = render(
      <StackedPlanArea
        ariaLabel="MRR by plan"
        weeks={[
          { label: "Dec 1", byPlan: { gym_month: 400, gym_year: 0, trainer_month: 600, trainer_year: 300, tracker_month: 150, tracker: 200 } },
          { label: "Dec 8", byPlan: { gym_month: 449.82, gym_year: 49.98, trainer_month: 639.36, trainer_year: 341.63, tracker_month: 183.14, tracker: 200 } },
        ]}
      />,
    );
    expect(screen.getByRole("img", { name: "MRR by plan" })).toBeInTheDocument();
    expect(legendItems(container)).toEqual([
      "MTDRB Gym$499.80",
      "Go Pro monthly$639.36",
      "Go Pro yearly$341.63",
      "Personal tracker$383.14",
    ]);
    const fills = Array.from(container.querySelectorAll(".recharts-area-area")).map((p) => p.getAttribute("fill"));
    expect(fills).toEqual(["#257de0", "#f47230", "#00b894", "#f2a600"]);
  });
});

describe("DailyStackedBars", () => {
  const series = [
    { key: "customers", label: "Customers", color: "#257de0" },
    { key: "trainers", label: "Trainers", color: "#f47230" },
    { key: "gyms", label: "Gyms", color: "#00b894" },
  ];

  it("totals each series in the legend and rounds only the top of each stack, with a gap between segments", () => {
    const { container } = render(
      <DailyStackedBars
        ariaLabel="New accounts per day"
        series={series}
        days={[
          { label: "Dec 17", values: { customers: 40, trainers: 3, gyms: 1 } },
          { label: "Dec 18", values: { customers: 35, trainers: 0, gyms: 0 } },
        ]}
      />,
    );
    expect(screen.getByRole("img", { name: "New accounts per day" })).toBeInTheDocument();
    expect(legendItems(container)).toEqual(["Customers75", "Trainers3", "Gyms1"]);

    const segments = Array.from(container.querySelectorAll("path.recharts-rectangle"));
    const byFill = (color: string) => segments.filter((p) => p.getAttribute("fill") === color);
    const [customers17, customers18] = byFill("#257de0");
    const [gyms17] = byFill("#00b894");
    // Dec 17: customers at the bottom (square), gyms on top (rounded); Dec 18 is customers alone (rounded).
    expect(customers17.getAttribute("d")).not.toMatch(/A/);
    expect(gyms17.getAttribute("d")).toMatch(/A/);
    expect(customers18.getAttribute("d")).toMatch(/A/);
  });

  it("has no legend for a single series", () => {
    const { container } = render(
      <DailyStackedBars ariaLabel="Sign-ups" series={[series[0]]} days={[{ label: "Dec 18", values: { customers: 4 } }]} />,
    );
    expect(container.querySelector("ul")).toBeNull();
  });
});

describe("GainLossBars", () => {
  it("draws gains in blue above zero and losses in red below, with the totals in the legend", () => {
    const { container } = render(
      <GainLossBars
        ariaLabel="MRR gained and lost by week"
        weeks={[
          { label: "Dec 1", gained: 49.95, lost: 9.99 },
          { label: "Dec 8", gained: 24.99, lost: 0 },
        ]}
      />,
    );
    expect(screen.getByRole("img", { name: "MRR gained and lost by week" })).toBeInTheDocument();
    expect(legendItems(container)).toEqual(["Gained$74.94", "Lost$9.99"]);
    const fills = Array.from(container.querySelectorAll("path.recharts-rectangle")).map((p) => p.getAttribute("fill"));
    expect(fills.filter((f) => f === "#257de0")).toHaveLength(2);
    expect(fills.filter((f) => f === "#ec4647")).toHaveLength(1);
  });
});
