import { describe, it, expect, vi } from "vitest";
import {
  ensureGym,
  ensureTrainerWorkspace,
  gymNameFor,
  hasSignupBusiness,
  hasSignupGymName,
  needsGymSetupRedirect,
  setupKindFor,
  trainerCountry,
  trainerNameFor,
  DEFAULT_GYM_NAME,
  TRAINER_COUNTRIES,
  type GymSetupClient,
  type TrainerSetupClient,
} from "./ensureGym";

function makeClient(opts: {
  membership?: { tenant_id: string } | null;
  lookupError?: string;
  rpcResult?: string | null;
  rpcError?: string;
}) {
  const rpc = vi.fn().mockResolvedValue({
    data: opts.rpcResult === undefined ? "new-tenant" : opts.rpcResult,
    error: opts.rpcError ? { message: opts.rpcError } : null,
  });
  const maybeSingle = vi.fn().mockResolvedValue({
    data: opts.membership ?? null,
    error: opts.lookupError ? { message: opts.lookupError } : null,
  });
  const chain = { select: () => chain, eq: () => chain, order: () => chain, limit: () => chain, maybeSingle };
  const client = { from: () => chain, rpc } as unknown as GymSetupClient;
  return { client, rpc, maybeSingle };
}

const user = { id: "u1", user_metadata: { gym_name: "  Iron House  " } };

describe("gymNameFor", () => {
  it("uses the trimmed gym name from signup", () => {
    expect(gymNameFor(user)).toBe("Iron House");
  });
  it("falls back when the name is missing, blank or not a string", () => {
    expect(gymNameFor({ id: "u" })).toBe(DEFAULT_GYM_NAME);
    expect(gymNameFor({ id: "u", user_metadata: { gym_name: "   " } })).toBe(DEFAULT_GYM_NAME);
    expect(gymNameFor({ id: "u", user_metadata: { gym_name: 42 } })).toBe(DEFAULT_GYM_NAME);
  });
  it("caps an absurdly long name", () => {
    expect(gymNameFor({ id: "u", user_metadata: { gym_name: "x".repeat(500) } })).toHaveLength(120);
  });
});

describe("ensureGym", () => {
  it("reuses an existing membership without creating a second gym", async () => {
    const { client, rpc } = makeClient({ membership: { tenant_id: "t-existing" } });
    await expect(ensureGym(client, user)).resolves.toBe("t-existing");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("creates the gym as admin using the signup gym name", async () => {
    const { client, rpc } = makeClient({});
    await expect(ensureGym(client, user)).resolves.toBe("new-tenant");
    expect(rpc).toHaveBeenCalledWith("create_tenant_with_membership", {
      p_tenant_name: "Iron House",
      p_user_role: "admin",
      p_tenant_metadata: {},
    });
  });

  it("does not create a gym when the membership lookup itself failed", async () => {
    const { client, rpc } = makeClient({ lookupError: "network down" });
    await expect(ensureGym(client, user)).rejects.toThrow("network down");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("surfaces a create failure", async () => {
    const { client } = makeClient({ rpcResult: null, rpcError: "boom" });
    await expect(ensureGym(client, user)).rejects.toThrow("boom");
  });

  it("rejects when the create call returns no tenant id", async () => {
    const { client } = makeClient({ rpcResult: null });
    await expect(ensureGym(client, user)).rejects.toThrow(/No tenant ID/);
  });
});

describe("needsGymSetupRedirect", () => {
  it("leaves auth, welcome and legal pages alone", () => {
    for (const p of ["/", "/login", "/signup", "/welcome", "/reset-password", "/forgot-password", "/terms", "/privacy", "/refund", "/reminders", "/support", "/discover", "/s/abc", "/go/alpha", "/me", "/me/goal"]) {
      expect(needsGymSetupRedirect(p)).toBe(false);
    }
  });
  it("sends app, checkout and onboarding pages to /welcome", () => {
    for (const p of ["/dashboard", "/members", "/subscribe", "/subscribe/callback", "/onboarding", "/metrics"]) {
      expect(needsGymSetupRedirect(p)).toBe(true);
    }
  });
});

describe("hasSignupGymName", () => {
  it("is true only for accounts that came through the signup form", () => {
    expect(hasSignupGymName(user)).toBe(true);
    expect(hasSignupGymName({ id: "owner" })).toBe(false);
    expect(hasSignupGymName({ id: "owner", user_metadata: { gym_name: "  " } })).toBe(false);
    expect(hasSignupGymName({ id: "owner", user_metadata: { gym_name: 7 } })).toBe(false);
  });
});

describe("setupKindFor", () => {
  it("makes a gym only for an account that signed up here as one", () => {
    expect(setupKindFor(user)).toBe("gym");
    expect(hasSignupBusiness(user)).toBe(true);
  });

  it("knows a personal trainer's sign-up, from this site or MTDRB Go", () => {
    const trainer = { id: "t", user_metadata: { intent: "trainer", first_name: "Sara" } };
    expect(setupKindFor(trainer)).toBe("trainer");
    expect(hasSignupBusiness(trainer)).toBe(true);
  });

  it("never sets up a business for a customer's MTDRB Go account", () => {
    const customer = { id: "c", user_metadata: { intent: "client" } };
    expect(setupKindFor(customer)).toBe("app_customer");
    expect(hasSignupBusiness(customer)).toBe(false);
  });

  it("asks when nothing says what the account is", () => {
    expect(setupKindFor({ id: "owner" })).toBe("choose");
    expect(setupKindFor({ id: "x", user_metadata: { intent: "something else" } })).toBe("choose");
    expect(hasSignupBusiness({ id: "owner" })).toBe(false);
  });
});

describe("trainer details from the sign-up", () => {
  it("takes the name field, else first and last name as the app records them", () => {
    expect(trainerNameFor({ id: "t", user_metadata: { name: "  Sara Haddad Coaching " } })).toBe("Sara Haddad Coaching");
    expect(trainerNameFor({ id: "t", user_metadata: { first_name: "Sara", last_name: "Haddad" } })).toBe("Sara Haddad");
    expect(trainerNameFor({ id: "t" })).toBe("");
  });

  it("offers the six Gulf states in the app's order, each with its currency and time zone", () => {
    expect(TRAINER_COUNTRIES.map((c) => `${c.code}:${c.currency}`)).toEqual([
      "BH:BHD", "KW:KWD", "OM:OMR", "QA:QAR", "SA:SAR", "AE:AED",
    ]);
    expect(trainerCountry("bh")?.timezone).toBe("Asia/Bahrain");
    expect(trainerCountry("GB")).toBeNull();
    expect(trainerCountry(42)).toBeNull();
  });
});

describe("ensureTrainerWorkspace", () => {
  const bahrain = trainerCountry("BH")!;
  const trainer = { id: "t1", user_metadata: { intent: "trainer" } };

  it("reuses a business the account already has", async () => {
    const { client, rpc } = makeClient({ membership: { tenant_id: "t-existing" } });
    await expect(
      ensureTrainerWorkspace(client as unknown as TrainerSetupClient, trainer, { name: "Sara", country: bahrain }),
    ).resolves.toBe("t-existing");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("makes it the way MTDRB Go does, in the chosen country's currency and time zone", async () => {
    const { client, rpc } = makeClient({});
    await expect(
      ensureTrainerWorkspace(client as unknown as TrainerSetupClient, trainer, { name: "  Sara Haddad ", country: bahrain }),
    ).resolves.toBe("new-tenant");
    expect(rpc).toHaveBeenCalledWith("create_trainer_workspace", {
      p_display_name: "Sara Haddad",
      p_specialties: [],
      p_country: "BH",
      p_currency: "BHD",
      p_timezone: "Asia/Bahrain",
    });
  });

  it("treats 'already has a business' from another tab as done", async () => {
    const maybeSingle = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: null })
      .mockResolvedValueOnce({ data: { tenant_id: "t-other-tab" }, error: null });
    const chain = { select: () => chain, eq: () => chain, order: () => chain, limit: () => chain, maybeSingle };
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "User already belongs to an organization", code: "23505" } });
    const client = { from: () => chain, rpc } as unknown as TrainerSetupClient;
    await expect(ensureTrainerWorkspace(client, trainer, { name: "Sara", country: bahrain })).resolves.toBe("t-other-tab");
  });

  it("surfaces a failure and refuses a blank name", async () => {
    const { client } = makeClient({ rpcResult: null, rpcError: "boom" });
    await expect(
      ensureTrainerWorkspace(client as unknown as TrainerSetupClient, trainer, { name: "Sara", country: bahrain }),
    ).rejects.toThrow("boom");
    const { client: other, rpc } = makeClient({});
    await expect(
      ensureTrainerWorkspace(other as unknown as TrainerSetupClient, trainer, { name: "   ", country: bahrain }),
    ).rejects.toThrow();
    expect(rpc).not.toHaveBeenCalled();
  });
});
