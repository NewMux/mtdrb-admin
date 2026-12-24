import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import { ErrorBoundary } from "../ErrorBoundary";
import { captureError } from "../../services/monitoring";
import { bringUpToDate } from "../../utils/siteVersion";

vi.mock("../../services/monitoring", () => ({ captureError: vi.fn() }));
vi.mock("../../utils/siteVersion", () => ({ bringUpToDate: vi.fn() }));

let thrown: Error | null;
const Page = () => {
  if (thrown) throw thrown;
  return <p>The page</p>;
};
const shell = (path?: string) => (
  <div>
    <nav>The menu</nav>
    <ErrorBoundary path={path}>
      <Page />
    </ErrorBoundary>
  </div>
);

describe("ErrorBoundary", () => {
  beforeEach(() => {
    thrown = null;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(() => vi.clearAllMocks());

  it("says that the page broke, keeps the menu, and tells MTDRB", () => {
    thrown = new TypeError("Cannot read properties of undefined (reading 'name')");
    render(shell("/dashboard/members"));
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.getByText("The menu")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
    expect(captureError).toHaveBeenCalledWith(thrown, "screen", expect.stringContaining("Page"));
  });

  it("shows the page again when it works after all", () => {
    thrown = new Error("once");
    render(shell("/dashboard/members"));
    thrown = null;
    fireEvent.click(screen.getByRole("button", { name: "Try Again" }));
    expect(screen.getByText("The page")).toBeInTheDocument();
  });

  it("starts afresh on another page", () => {
    thrown = new Error("only here");
    const { rerender } = render(shell("/dashboard/members"));
    thrown = null;
    rerender(shell("/dashboard/classes"));
    expect(screen.getByText("The page")).toBeInTheDocument();
  });

  it("is the page itself where there is no shell around it", () => {
    thrown = new Error("everything");
    render(shell());
    expect(screen.getByRole("main")).toHaveTextContent("Something went wrong");
    expect(screen.getByRole("link", { name: "Go to Home" })).toHaveAttribute("href", "/");
  });

  describe("when a file of the site does not come", () => {
    const missing = new TypeError("Failed to fetch dynamically imported module: https://mtdrb.net/assets/Members-1.js");

    it("waits while a newer version is loaded, without an error in between", async () => {
      vi.mocked(bringUpToDate).mockResolvedValue(true);
      thrown = missing;
      render(shell("/dashboard/members"));
      await act(async () => undefined);
      expect(screen.getByRole("status")).toHaveTextContent("Loading");
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("offers to load the page again when this is the newest version", async () => {
      vi.mocked(bringUpToDate).mockResolvedValue(false);
      thrown = missing;
      render(shell("/dashboard/members"));
      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Check your internet, then reload the page."));
      expect(screen.getByRole("button", { name: "Reload Page" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
    });
  });
});
