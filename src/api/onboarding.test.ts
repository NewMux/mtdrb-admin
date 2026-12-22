import { beforeEach, describe, expect, it, vi } from "vitest";
import { configToInput, resolveGymConfig } from "../config/gymConfig";
import { isGymOnboarded, startingBusinessHours } from "../utils/gymOnboarding";

// Against the demo backend's table store, as a gym that has only just subscribed.
const TENANT = "00000000-0000-0000-0000-00000000aaaa";
type Client = ReturnType<typeof import("../mocks/mockSupabaseClient").createMockSupabaseClient>;
let client: Client;
let api: typeof import("./onboarding");

const config = {
  ...configToInput(resolveGymConfig(null, { currency: "BHD", timezone: "Asia/Bahrain", countryCode: "BH", vatRate: 10 })),
};
type Row = Record<string, unknown>;
const rows = async (table: string): Promise<Row[]> => {
  const { data } = await client.from(table).select("*").eq("tenant_id", TENANT);
  return data as Row[];
};
const settings = async () => (await rows("gym_settings"))[0]?.metadata as Row;
const tenant = async () => ((await client.from("tenants").select("*").eq("id", TENANT)).data as Row[])[0];

beforeEach(async () => {
  window.sessionStorage.clear();
  window.sessionStorage.setItem("mtdrb.demoSetup", "new");
  window.sessionStorage.setItem("mock_logged_in", "true");
  vi.resetModules();
  const { createMockSupabaseClient } = await import("../mocks/mockSupabaseClient");
  client = createMockSupabaseClient();
  vi.doMock("../supabaseClient", () => ({ supabase: client, IS_MOCK_MODE: true }));
  api = await import("./onboarding");
  await client.from("tenants").insert({ id: TENANT, name: "My Gym", metadata: { has_plans: false, note: "keep" } });
});

describe("saving the gym's details", () => {
  const details = { name: "Iron House", language: "ar", config, logo: null };

  it("merges tenants.metadata instead of replacing it", async () => {
    await api.saveGymDetails(TENANT, details, "location");
    const row = await tenant();
    expect(row.name).toBe("Iron House");
    expect(row.metadata).toMatchObject({ has_plans: false, note: "keep", country: "BH", language: "ar", currency: "BHD" });
  });

  it("saves the settings with the step to come back to, and keeps other settings", async () => {
    await client.from("gym_settings").insert({ tenant_id: TENANT, currency: "SAR", metadata: { security: { session_timeout: 5 }, general: { dark_mode: true } } });
    await api.saveGymDetails(TENANT, details, "location");
    expect((await rows("gym_settings"))[0].currency).toBe("BHD");
    expect(await settings()).toMatchObject({
      security: { session_timeout: 5 },
      general: { dark_mode: true, gym_name: "Iron House", language: "ar", country: "BH" },
      setup: { onboarding_step: "location", configured_at: expect.any(String) },
    });
  });

  it.each([
    ["the old wizard set up", { configured_at: "2026-01-01T00:00:00Z" }],
    ["that finished the wizard", { onboarded_at: "2026-12-01T00:00:00Z" }],
  ])("does not send a gym %s back to it when its logo or name is changed", async (_label, setup) => {
    await client.from("gym_settings").insert({ tenant_id: TENANT, metadata: { setup } });
    await api.saveGymDetails(TENANT, details, "location");
    const saved = await settings();
    expect((saved.general as Row).gym_name).toBe("Iron House");
    expect(saved.setup).not.toHaveProperty("onboarding_step");
    expect(isGymOnboarded(saved)).toBe(true);
  });

  it("uploads a logo under the gym's own folder and records it", async () => {
    const upload = vi.fn().mockResolvedValue({ data: {}, error: null });
    vi.spyOn(client.storage, "from").mockReturnValue({ upload } as never);
    await api.saveGymDetails(TENANT, { ...details, logo: new File(["x"], "my logo.png", { type: "image/png" }) }, "location");
    const path = upload.mock.calls[0][0] as string;
    expect(path).toMatch(new RegExp(`^logos/${TENANT}/[0-9a-f-]+_my_logo\\.png$`));
    expect(((await settings()).general as Row).logo_url).toBe(path);
  });

  it("says when the logo can't be uploaded, rather than dropping it", async () => {
    vi.spyOn(client.storage, "from").mockReturnValue({ upload: async () => ({ error: { message: "too big" } }) } as never);
    await expect(
      api.saveGymDetails(TENANT, { ...details, logo: new File(["x"], "l.png", { type: "image/png" }) }, "location"),
    ).rejects.toThrow("too big");
  });
});

describe("the main location", () => {
  const input = { name: "Main", address: "", phone: "", email: "", hours: startingBusinessHours() };

  it("keeps the opening hours where Branches edits them", async () => {
    await api.saveMainBranch(TENANT, null, input);
    const [branch] = await rows("branches");
    expect((branch.metadata as Row).business_hours).toEqual(startingBusinessHours());
    expect((await api.fetchMainBranch(TENANT))?.business_hours?.monday).toEqual({ is_open: true, open_time: "06:00", close_time: "22:00" });
  });

  it("edits the same location on a second run instead of adding another", async () => {
    await api.saveMainBranch(TENANT, null, { ...input, phone: "123" });
    const branch = await api.fetchMainBranch(TENANT);
    await api.saveMainBranch(TENANT, branch!.id, { ...input, name: "Seef" });
    const all = await rows("branches");
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ name: "Seef", phone: null });
  });
});

describe("the first plans", () => {
  it("are created with the template's length and the gym's own price", async () => {
    await api.createPlansFromTemplates(TENANT, [{ id: "quarterly", name: " Quarterly ", price: 45 }]);
    expect(await api.fetchPlanSummaries(TENANT)).toEqual([{ id: expect.any(String), name: "Quarterly", price: 45, duration: 90 }]);
  });
});

describe("who is sent to the wizard", () => {
  const user = { user_metadata: {} };
  const needs = (over: object = {}) => api.needsGymOnboarding({ tenantId: TENANT, role: "admin", user, ...over });
  const withPlan = (status = "active") => {
    const original = client.from.bind(client);
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: { status }, error: null }) };
    return vi
      .spyOn(client, "from")
      .mockImplementation((table: string) => (table === "platform_subscriptions" ? (query as never) : original(table)));
  };

  it("is the admin of a paid gym that has not been through it", async () => {
    withPlan();
    expect(await needs()).toBe(true);
  });

  it("is not other staff, an unpaid gym, or a trainer's business", async () => {
    withPlan();
    expect(await needs({ role: "employee" })).toBe(false);
    window.sessionStorage.setItem("mtdrb.demoKind", "trainer");
    expect(await needs()).toBe(false);
    window.sessionStorage.setItem("mtdrb.demoKind", "gym");
    vi.restoreAllMocks();
    withPlan("cancelled");
    expect(await needs()).toBe(false);
  });

  it("stops being anyone once one admin finished or skipped it", async () => {
    withPlan();
    await api.saveOnboardingStep(TENANT, "team");
    expect(await needs()).toBe(true);
    await api.completeOnboarding(TENANT, true);
    expect(await needs()).toBe(false);
  });

  it("is no one the old wizard already recorded", async () => {
    withPlan();
    expect(await needs({ user: { user_metadata: { onboarding_completed: true } } })).toBe(false);
    await client.from("tenants").update({ metadata: { onboarding_completed: true } }).eq("id", TENANT);
    expect(await needs()).toBe(false);
  });

  it("is no one when the check fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(client, "from").mockImplementation(() => {
      throw new Error("offline");
    });
    expect(await needs()).toBe(false);
  });
});
