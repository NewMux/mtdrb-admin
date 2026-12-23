import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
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
  });

  it("says MTDRB Go is coming to the App Store while there is no store link", async () => {
    vi.stubEnv("VITE_APP_STORE_URL", "");
    await renderHome();
    expect(screen.getAllByText("home.app_store_soon")).toHaveLength(2);
    expect(screen.queryByRole("link", { name: /home\.app_store_cta/ })).toBeNull();
  });

  it("links to the App Store once the app is public", async () => {
    vi.stubEnv("VITE_APP_STORE_URL", "https://apps.apple.com/app/id1234567890");
    await renderHome();
    const links = screen.getAllByRole("link", { name: /home\.app_store_cta/ });
    // The MTDRB Go section, pricing and the closing call to action.
    expect(links).toHaveLength(3);
    for (const link of links) {
      expect(link).toHaveAttribute("href", "https://apps.apple.com/app/id1234567890");
      expect(link).toHaveAttribute("target", "_blank");
    }
    expect(screen.queryByText("home.app_store_soon")).toBeNull();
  });

  it("prices each plan by the month and the year, with the saving and the free days", async () => {
    vi.stubEnv("VITE_GYM_PRICE", "24.99");
    vi.stubEnv("VITE_GYM_YEARLY_PRICE", "249.99");
    vi.stubEnv("VITE_TRAINER_PRO_PRICE", "12.99");
    vi.stubEnv("VITE_TRAINER_PRO_YEARLY_PRICE", "129.99");
    vi.stubEnv("VITE_TRACKER_PRICE", "4.99");
    vi.stubEnv("VITE_TRACKER_YEARLY_PRICE", "49.99");
    await renderHome();
    // One gym plan, with every location and analytics: no Starter or Pro, no location counts.
    expect(screen.getByText("24.99")).toBeInTheDocument();
    expect(screen.getByText("home.plan_gym_locations")).toBeInTheDocument();
    expect(screen.getByText("home.plan_gym_f5")).toBeInTheDocument();
    expect(screen.queryByText("landing.starter")).toBeNull();
    expect(screen.queryByText("landing.pro")).toBeNull();
    expect(screen.getByText(/home\.plan_yearly .*"price":249\.99.*"percent":16/)).toBeInTheDocument();
    expect(screen.getByText("12.99")).toBeInTheDocument();
    expect(screen.getByText(/home\.plan_yearly .*"price":129\.99.*"percent":16/)).toBeInTheDocument();
    expect(screen.getByText(/home\.plan_member_desc .*"price":4\.99,"yearly":49\.99,"percent":16,"days":7/)).toBeInTheDocument();
    expect(screen.getAllByText(/home\.plan_trial .*"days":7/)).toHaveLength(2);
    // The Paddle-era add-on pricing is gone.
    expect(screen.queryByText(/perExtraLocation/)).toBeNull();
    // Nothing on the page is bought on the web: the plan buttons start an account.
    expect(screen.getAllByRole("link", { name: "home.get_started" })[0]).toHaveAttribute("href", "/signup");
  });

  it("shows MTDRB Go's Arabic screens in Arabic", async () => {
    h.language = "ar";
    await renderHome();
    expect(screen.getByAltText("home.app_shot_member")).toHaveAttribute("src", "/screens/app-member-ar.webp");
    expect(screen.getByAltText("home.app_shot_team")).toHaveAttribute("src", "/screens/app-team-ar.webp");
  });
});
