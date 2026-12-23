import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

const h = vi.hoisted(() => ({
  role: "admin",
  kind: "gym",
  tenantId: "t1" as string | null,
  status: "active",
  metadata: {} as Record<string, unknown>,
  settingsError: null as Error | null,
  save: vi.fn(),
  saveStep: vi.fn(),
  complete: vi.fn(),
}));

vi.mock("react-i18next", async (original) => ({
  ...(await original<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: { reason?: string }) => (options?.reason ? `${key} ${options.reason}` : key),
    i18n: { language: "en" },
  }),
}));
vi.mock("../supabaseClient", () => {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: { name: "Iron House" }, error: null }),
  };
  return { IS_MOCK_MODE: false, supabase: { from: () => query } };
});
const auth = vi.hoisted(() => () => ({
  user: { id: "u1", user_metadata: {} },
  isLoading: false,
  tenantId: h.tenantId,
  userMetadata: { role: h.role, business_kind: h.kind },
}));
vi.mock("../contexts/auth-context", () => ({ useAuth: auth }));
vi.mock("../contexts/AuthContext", () => ({ useAuth: auth }));
vi.mock("../contexts/SubscriptionContext", () => ({
  useSubscription: () => ({ isLoading: false, subscription: { status: h.status } }),
}));
vi.mock("../contexts/gym-config-context", () => ({
  PLATFORM_CONFIG_DEFAULTS: { currency: "BHD", timezone: "Asia/Bahrain", countryCode: "BH", vatRate: 10 },
  useGymConfig: () => ({ refresh: async () => {} }),
}));
vi.mock("../api/settings", () => ({
  fetchGymSettings: async () => ({ data: h.settingsError ? null : { metadata: h.metadata }, error: h.settingsError }),
}));
vi.mock("../api/onboarding", () => ({ saveOnboardingStep: h.saveStep, completeOnboarding: h.complete }));

// The steps have their own tests in e2e/onboarding.spec.ts; here only the frame around them.
vi.mock("../components/onboarding/GymStep", () => ({ default: () => <p>gym step</p> }));
vi.mock("../components/onboarding/LocationStep", () => ({
  default: ({ onContinue }: { onContinue: (save: () => Promise<boolean | void>) => void }) => (
    <form id="onboarding-step-form">
      <input aria-label="location name" />
      <button type="button" onClick={() => onContinue(h.save)}>save location</button>
    </form>
  ),
}));
for (const name of ["TeamStep", "PlansStep", "MembersStep", "CheckInStep", "ListingStep", "AppStep"]) {
  vi.doMock(`../components/onboarding/${name}`, () => ({ default: () => <p>{name}</p> }));
}

const { default: Onboarding } = await import("./Onboarding");

function Dashboard() {
  const { state } = useLocation();
  return <div>dashboard {(state as { message?: string } | null)?.message}</div>;
}
const show = (path = "/onboarding") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/onboarding" element={<Onboarding />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/subscribe" element={<div>subscribe</div>} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  Object.assign(h, { role: "admin", kind: "gym", tenantId: "t1", status: "active", metadata: {}, settingsError: null });
  for (const fn of [h.save, h.saveStep, h.complete]) fn.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
  window.scrollTo = vi.fn() as never;
});

describe("the wizard's door", () => {
  it.each([
    ["other staff", { role: "employee" }, /dashboard/],
    ["a personal trainer", { kind: "trainer" }, /dashboard/],
    ["an account with no business, without making one", { tenantId: null }, /dashboard/],
    ["a gym without a plan", { status: "expired" }, /subscribe/],
  ])("turns away %s", async (_who, state, where) => {
    Object.assign(h, state);
    show();
    expect(await screen.findByText(where)).toBeInTheDocument();
  });
});

describe("the wizard's frame", () => {
  const atLocation = { setup: { onboarding_step: "location" } };

  it("opens where any admin left it, and a link can't jump ahead", async () => {
    h.metadata = atLocation;
    show("/onboarding?step=app");
    expect(await screen.findByText("save location")).toBeInTheDocument();
  });

  it("stays on the step, saying why, when it can't be saved", async () => {
    h.metadata = atLocation;
    h.save.mockRejectedValue(new TypeError("Failed to fetch"));
    show();
    fireEvent.click(await screen.findByText("save location"));
    expect(await screen.findByRole("alert")).toHaveTextContent(/internet|connection|offline/i);
    expect(h.saveStep).not.toHaveBeenCalled();
    expect(screen.getByText("save location")).toBeInTheDocument();
  });

  it("records the next step and moves on", async () => {
    h.metadata = atLocation;
    show();
    fireEvent.click(await screen.findByText("save location"));
    expect(await screen.findByText("TeamStep")).toBeInTheDocument();
    expect(h.saveStep).toHaveBeenCalledWith("t1", "team");
  });

  it("asks before going back over something typed and not saved", async () => {
    h.metadata = atLocation;
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    show();
    const back = { name: "onboarding.previous" };
    fireEvent.change(await screen.findByLabelText("location name"), { target: { value: "Seef" } });
    fireEvent.click(screen.getByRole("button", back));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText("location name")).toHaveValue("Seef");

    // Saved by moving on, so the next step has nothing to ask about.
    fireEvent.click(screen.getByText("save location"));
    expect(await screen.findByText("TeamStep")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", back));
    expect(await screen.findByLabelText("location name")).toBeInTheDocument();
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("records a skip, and shows an error instead of leaving when it can't", async () => {
    h.metadata = atLocation;
    h.complete.mockRejectedValueOnce(new Error("offline"));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "onboarding.skip" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "onboarding.skip" }));
    expect(await screen.findByText("dashboard onboarding.skipped")).toBeInTheDocument();
    expect(h.complete).toHaveBeenLastCalledWith("t1", true);
  });

  it("is only a visit for a gym that is already set up", async () => {
    h.metadata = { setup: { onboarded_at: "2026-12-01T00:00:00Z" } };
    show("/onboarding?step=listing");
    expect(await screen.findByText("ListingStep")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "onboarding.backToDashboard" }));
    expect(await screen.findByText("dashboard")).toBeInTheDocument();
    expect(h.complete).not.toHaveBeenCalled();
  });

  it("offers to try again when the settings can't be read", async () => {
    h.settingsError = new Error("offline");
    show();
    const retry = await screen.findByRole("button", { name: "onboarding.retry" });
    h.settingsError = null;
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByText("gym step")).toBeInTheDocument());
  });
});
