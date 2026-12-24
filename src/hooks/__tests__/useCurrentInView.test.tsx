import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { useCurrentInView } from "../useCurrentInView";

function Row({ current }: { current: number }) {
  const row = useCurrentInView<HTMLDivElement>(String(current));
  return (
    <div ref={row} data-testid="row">
      {[0, 1, 2, 3].map((n) => <button key={n} aria-pressed={n === current}>{n}</button>)}
    </div>
  );
}

// jsdom has no layout: a row 200 wide with four buttons of 100, moved by its scrollLeft.
const layout = () =>
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    if (this.dataset.testid === "row") return { left: 0, right: 200 } as DOMRect;
    const left = Number(this.textContent) * 100 - (this.parentElement?.scrollLeft ?? 0);
    return { left, right: left + 100 } as DOMRect;
  });

afterEach(() => vi.restoreAllMocks());

describe("useCurrentInView", () => {
  it("moves the row only when the current one is out of view, either way", () => {
    layout();
    const { rerender } = render(<Row current={1} />);
    const row = screen.getByTestId("row");
    expect(row.scrollLeft).toBe(0);
    rerender(<Row current={3} />);
    expect(row.scrollLeft).toBe(216);
    rerender(<Row current={2} />);
    expect(row.scrollLeft).toBe(184);
    rerender(<Row current={2} />);
    expect(row.scrollLeft).toBe(184);
  });
});
