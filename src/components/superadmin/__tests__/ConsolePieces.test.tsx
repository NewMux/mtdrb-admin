import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Card from "../Card";
import RangePicker from "../RangePicker";
import StatTile from "../StatTile";
import StatusIcon from "../StatusIcon";

describe("RangePicker", () => {
  it("offers the four ranges with the chosen one pressed, and reports a new choice", () => {
    const onChange = vi.fn();
    render(<RangePicker value={30} onChange={onChange} />);
    const group = screen.getByRole("group", { name: "Date range" });
    const buttons = Array.from(group.querySelectorAll("button"));
    expect(buttons.map((b) => b.textContent)).toEqual(["7 days", "30 days", "90 days", "12 months"]);
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "true", "false", "false"]);
    fireEvent.click(screen.getByRole("button", { name: "12 months" }));
    expect(onChange).toHaveBeenCalledWith(365);
    fireEvent.click(screen.getByRole("button", { name: "30 days" }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe("StatTile", () => {
  it("shows the value, the change in words and the hint, and links when given a target", () => {
    render(
      <MemoryRouter>
        <StatTile label="MRR" value="$1,813.95" hint="Live App Store plans" to="/superadmin/money" delta={{ percent: 11.1, label: "vs 30 days ago" }} />
      </MemoryRouter>,
    );
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "/superadmin/money");
    expect(link).toHaveTextContent("MRR$1,813.95+11.1% vs 30 days agoLive App Store plans");
  });

  it("shows no change without a base, and colours a fall as good when lower is better", () => {
    const { rerender } = render(<StatTile label="Refunds" value="2" delta={{ percent: null }} />);
    expect(screen.queryByText(/%/)).toBeNull();
    rerender(<StatTile label="MRR lost" value="1.2%" delta={{ percent: -9.6, downIsGood: true }} />);
    expect(screen.getByText("−9.6%").closest("p")).toHaveClass("text-emerald-700");
  });
});

describe("Card and StatusIcon", () => {
  it("names the region by its title, and always writes the status out", () => {
    render(
      <Card title="Is everything working?" hint="Checked every 15 minutes">
        <StatusIcon status="critical" label="2 checks failed" />
      </Card>,
    );
    expect(screen.getByRole("region", { name: "Is everything working?" })).toHaveTextContent("2 checks failed");
    expect(screen.getByText("Checked every 15 minutes")).toBeInTheDocument();
  });
});
