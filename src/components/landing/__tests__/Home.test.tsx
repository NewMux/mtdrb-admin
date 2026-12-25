import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const h = vi.hoisted(() => ({ language: "en" }));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (k: string, o?: Record<string, unknown>) => (o ? `${k} ${JSON.stringify(o)}` : k),
    i18n: { language: h.language },
  }),
}));
vi.mock("../../LanguageSwitcher", () => ({ default: () => null }));

// runtimeConfig reads the VITE_* settings when it loads, so each test loads the page afresh.
async function renderHome() {
  vi.resetModules();
  const { default: Home } = await import("../Home");
  return render(
    <MemoryRouter>
      <Home />
    </MemoryRouter>,
  );
}

describe("landing page", () => {
  beforeEach(() => {
    h.language = "en";
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    window.history.replaceState(null, "", "/");
  });

  it("says MTDRB GO is coming to the App Store while there is no store link", async () => {
    vi.stubEnv("VITE_APP_STORE_URL", "");
    await renderHome();
    // The first screen and the closing call to action.
    expect(screen.getAllByText("home.store_soon")).toHaveLength(2);
    expect(screen.queryByRole("link", { name: /home\.store_cta/ })).toBeNull();
  });

  it("links to the App Store once the app is public", async () => {
    vi.stubEnv("VITE_APP_STORE_URL", "https://apps.apple.com/app/id1234567890");
    await renderHome();
    const links = screen.getAllByRole("link", { name: /home\.store_cta/ });
    // The first screen, pricing and the closing call to action.
    expect(links).toHaveLength(3);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "https://apps.apple.com/app/id1234567890");
      expect(link).toHaveAttribute("target", "_blank");
    }
    expect(screen.queryByText("home.store_soon")).toBeNull();
  });

  it("prices each plan by the month and the year, with the saving and the free days", async () => {
    vi.stubEnv("VITE_GYM_PRICE", "24.99");
    vi.stubEnv("VITE_GYM_YEARLY_PRICE", "249.99");
    vi.stubEnv("VITE_TRAINER_PRO_PRICE", "12.99");
    vi.stubEnv("VITE_TRAINER_PRO_YEARLY_PRICE", "129.99");
    vi.stubEnv("VITE_TRACKER_PRICE", "4.99");
    vi.stubEnv("VITE_TRACKER_YEARLY_PRICE", "49.99");
    await renderHome();
    for (const [plan, month, year] of [
      ["home.price_tracker", "4.99", "49\\.99"],
      ["MTDRB Go Pro", "12.99", "129\\.99"],
      ["MTDRB Gym", "24.99", "249\\.99"],
    ]) {
      const row = within(screen.getByRole("heading", { level: 3, name: plan }).closest<HTMLElement>(".go-price")!);
      expect(row.getByText(month)).toBeInTheDocument();
      expect(row.getByText(new RegExp(`home\\.price_year .*"price":${year},"currency":"USD","percent":16`))).toBeInTheDocument();
    }
    expect(screen.getByText("home.price_free")).toBeInTheDocument();
    // One gym plan, with every location and analytics: no Starter or Pro, no paid extra locations.
    expect(screen.getByText("home.price_gym_desc")).toBeInTheDocument();
    expect(screen.queryByText(/landing\.(starter|pro)|perExtraLocation/)).toBeNull();
    expect(screen.getByText(/home\.pricing_note .*"days":7/)).toBeInTheDocument();
    expect(screen.getByText(/home\.coach_step2 .*"days":7/)).toBeInTheDocument();
    // Nothing on the page is bought on the web: the buttons start an account.
    expect(screen.getByRole("link", { name: "home.gym_cta" })).toHaveAttribute("href", "/signup");
    expect(screen.getByRole("link", { name: "home.coach_cta" })).toHaveAttribute("href", "/signup?type=trainer");
  });

  it("shows the dashboard one screen at a time, by click and by keyboard", async () => {
    await renderHome();
    const tabs = within(screen.getByRole("tablist", { name: "home.tour_label" }));
    const first = tabs.getByRole("tab", { name: "home.tour_dashboard" });
    expect(first).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveAccessibleName("home.tour_dashboard");
    // The other screens are only fetched once somebody goes near the tabs.
    expect(screen.queryByAltText("home.tour_billing")).toBeNull();

    fireEvent.click(tabs.getByRole("tab", { name: "home.tour_members" }));
    expect(screen.getByText("home.tour_caption_members")).toBeInTheDocument();
    expect(screen.getByAltText("home.tour_members")).toHaveAttribute("data-shown", "true");

    fireEvent.keyDown(tabs.getByRole("tab", { name: "home.tour_members" }), { key: "ArrowRight" });
    const third = tabs.getByRole("tab", { name: "home.tour_classes" });
    expect(third).toHaveAttribute("aria-selected", "true");
    expect(third).toHaveFocus();
    fireEvent.keyDown(third, { key: "End" });
    expect(tabs.getByRole("tab", { name: "home.tour_billing" })).toHaveFocus();
    expect(tabs.getAllByRole("tab").filter((tab) => tab.tabIndex === 0)).toHaveLength(1);
  });

  it("shows the dashboard in Arabic, and turns its tabs with the reading direction", async () => {
    h.language = "ar";
    await renderHome();
    expect(screen.getByAltText("home.tour_dashboard")).toHaveAttribute("src", "/screens/dashboard-ar.webp");
    fireEvent.keyDown(screen.getByRole("tab", { name: "home.tour_dashboard" }), { key: "ArrowLeft" });
    expect(screen.getByRole("tab", { name: "home.tour_members" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByAltText("home.tour_members")).toHaveAttribute("src", "/screens/members-ar.webp");
  });

  it("shows the app's own screens, in the page's language", async () => {
    const captures = () => ["food", "coach", "gym"].map((name) => screen.getByAltText(`home.app.screen_${name}`).getAttribute("src"));
    const { unmount } = await renderHome();
    expect(captures()).toEqual(["/screens/app-member.webp", "/screens/app-trainer.webp", "/screens/app-team.webp"]);
    unmount();
    h.language = "ar";
    await renderHome();
    expect(captures()).toEqual(["/screens/app-member-ar.webp", "/screens/app-trainer-ar.webp", "/screens/app-team-ar.webp"]);
    // A drawn screen is a picture too, named by what it shows.
    expect(screen.getByRole("img", { name: "home.app.screen_home" })).toBeInTheDocument();
  });

  it("logs three sets in the workout demo, then starts again", async () => {
    await renderHome();
    const reps = within(screen.getByRole("group", { name: "home.app.reps" }));
    const weight = within(screen.getByRole("group", { name: "home.app.weight" }));
    expect(screen.getByText('home.app.set_of {"set":1,"total":3}')).toBeInTheDocument();

    fireEvent.click(reps.getByRole("button", { name: "home.app.more_reps" }));
    fireEvent.click(weight.getByRole("button", { name: "home.app.less_weight" }));
    expect(reps.getByRole("status")).toHaveTextContent("11");
    expect(weight.getByRole("status")).toHaveTextContent("37.5");

    for (let set = 0; set < 3; set++) fireEvent.click(screen.getByRole("button", { name: "home.app.done" }));
    expect(screen.getAllByText('home.app.logged_set {"reps":11,"weight":37.5}')).toHaveLength(3);
    expect(screen.getByText("home.demo_finished")).toBeInTheDocument();

    const again = screen.getByRole("button", { name: "home.demo_again" });
    expect(again).toHaveFocus();
    fireEvent.click(again);
    expect(screen.queryByText(/home\.app\.logged_set/)).toBeNull();
    expect(reps.getByRole("status")).toHaveTextContent("10");
    expect(weight.getByRole("status")).toHaveTextContent("40");
    expect(screen.getByRole("button", { name: "home.app.done" })).toHaveFocus();
  });

  it("opens a menu of the page's sections on a small screen", async () => {
    await renderHome();
    expect(screen.getAllByRole("navigation", { name: "home.nav_label" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "landing.open_menu" }));
    const menu = screen.getAllByRole("navigation", { name: "home.nav_label" })[1];
    expect(screen.getByRole("button", { name: "landing.close_menu" })).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(within(menu).getByRole("link", { name: "home.nav_pricing" }));
    expect(screen.getAllByRole("navigation", { name: "home.nav_label" })).toHaveLength(1);
    // jsdom follows the link a moment later; wait, so the next test starts at a clean address.
    await waitFor(() => expect(window.location.hash).toBe("#pricing"));
  });

  it("goes back to the top from the GO mark, and closes the menu", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    await renderHome();
    fireEvent.click(screen.getByRole("button", { name: "landing.open_menu" }));
    fireEvent.click(screen.getByRole("link", { name: "MTDRB GO" }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
    expect(screen.getAllByRole("navigation", { name: "home.nav_label" })).toHaveLength(1);
    scrollTo.mockRestore();
  });

  it("points every link inside the page at something that is there", async () => {
    const { container } = await renderHome();
    const targets = [...container.querySelectorAll('a[href^="#"]')].map((link) => link.getAttribute("href")!.slice(1));
    expect(targets.length).toBeGreaterThan(6);
    for (const id of targets) expect(document.getElementById(id), id).not.toBeNull();
  });

  it("opens at the section a link names, although the page arrives after the link does", async () => {
    // jsdom does not scroll, so it has nothing to spy on.
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    window.history.replaceState(null, "", "/#pricing");
    await renderHome();
    expect(scrolled).toEqual(["pricing"]);
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });

  it("puts the tab's title, the browser bar and the background back when it closes", async () => {
    const bar = document.createElement("meta");
    bar.name = "theme-color";
    bar.content = "#FFFFFF";
    document.head.append(bar);
    document.title = "MTDRB";
    const { unmount } = await renderHome();
    expect(document.title).toBe("home.page_title");
    expect(bar.content).toBe("#1a1918");
    expect(document.documentElement).toHaveClass("go-page");
    unmount();
    expect(document.title).toBe("MTDRB");
    expect(bar.content).toBe("#FFFFFF");
    expect(document.documentElement).not.toHaveClass("go-page");
    bar.remove();
  });
});
