import { describe, expect, it } from "vitest";
import {
  EMPTY_MARKETPLACE_PROFILE,
  parseAppInvite,
  parseJoinRequest,
  parseMarketplaceProfile,
  parseMembershipRequest,
  splitList,
  marketplacePhotoPath,
  marketplacePhotoProblem,
  parseMarketplaceProfile,
  parseMarketplaceRatings,
  toMarketplaceRow,
  validateMarketplaceProfile,
} from "./customers";
import { mockCustomersRpc } from "../mocks/customersMock";

describe("marketplace profile", () => {
  it("reads a stored row, with safe defaults for missing fields", () => {
    expect(parseMarketplaceProfile(null)).toBeNull();
    const p = parseMarketplaceProfile({
      published: true,
      headline: "Gym",
      specialties: ["Strength", 4, "HIIT"],
      price_from: "25.500",
      country_code: "BH",
      offers_online: true,
    });
    expect(p).toMatchObject({
      published: true,
      headline: "Gym",
      specialties: ["Strength", "HIIT"],
      priceFrom: 25.5,
      countryCode: "BH",
      offersInPerson: true,
      offersOnline: true,
      showPlans: true,
      acceptingClients: true,
    });
  });

  it("splits a typed list: trimmed, de-duplicated case-insensitively, capped", () => {
    expect(splitList(" Strength, HIIT ,, strength،Yoga\nPilates", 3)).toEqual(["Strength", "HIIT", "Yoga"]);
    expect(splitList("", 5)).toEqual([]);
  });

  it("validates what the database would refuse", () => {
    expect(validateMarketplaceProfile({ ...EMPTY_MARKETPLACE_PROFILE })).toEqual([]);
    expect(validateMarketplaceProfile({ ...EMPTY_MARKETPLACE_PROFILE, published: true })).toContain("headlineRequired");
    expect(validateMarketplaceProfile({ ...EMPTY_MARKETPLACE_PROFILE, countryCode: "Bahrain" })).toContain("countryInvalid");
    expect(validateMarketplaceProfile({ ...EMPTY_MARKETPLACE_PROFILE, currency: "dollars" })).toContain("currencyInvalid");
    expect(validateMarketplaceProfile({ ...EMPTY_MARKETPLACE_PROFILE, priceFrom: -1 })).toContain("priceInvalid");
    expect(validateMarketplaceProfile({ ...EMPTY_MARKETPLACE_PROFILE, priceFrom: Number.NaN })).toContain("priceInvalid");
    expect(validateMarketplaceProfile({ ...EMPTY_MARKETPLACE_PROFILE, offersInPerson: false })).toContain("noFormat");
    expect(validateMarketplaceProfile({ ...EMPTY_MARKETPLACE_PROFILE, headline: "x".repeat(121) })).toContain("headlineTooLong");
    expect(validateMarketplaceProfile({ ...EMPTY_MARKETPLACE_PROFILE, offer: "x".repeat(61) })).toContain("offerTooLong");
    expect(validateMarketplaceProfile({ ...EMPTY_MARKETPLACE_PROFILE, offer: "First week free" })).toEqual([]);
  });

  it("keeps photos and the offer", () => {
    const parsed = parseMarketplaceProfile({ cover_path: "listings/t1/cover-a.jpg", logo_path: null, offer: "First week free" });
    expect(parsed).toMatchObject({ coverPath: "listings/t1/cover-a.jpg", logoPath: null, offer: "First week free" });
    const row = toMarketplaceRow("t1", { ...EMPTY_MARKETPLACE_PROFILE, coverPath: "listings/t1/c.jpg", offer: "  " });
    expect(row).toMatchObject({ cover_path: "listings/t1/c.jpg", logo_path: null, offer: null });
  });

  it("accepts only photos the bucket accepts, under the gym's own folder", () => {
    expect(marketplacePhotoProblem({ type: "image/jpeg", size: 1000 })).toBeNull();
    expect(marketplacePhotoProblem({ type: "image/gif", size: 1000 })).toBe("photoWrongType");
    expect(marketplacePhotoProblem({ type: "image/png", size: 6 * 1024 * 1024 })).toBe("photoTooBig");
    expect(marketplacePhotoPath("t1", "cover", "image/png", "ab-12/../x")).toBe("listings/t1/cover-ab12x.png");
    expect(marketplacePhotoPath("t1", "logo", "image/jpeg", "z")).toMatch(/^listings\/t1\/logo-z\.jpg$/);
    // The same rule the database applies to cover_path / logo_path.
    expect(marketplacePhotoPath("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "cover", "image/webp", "f3c1e2d4-0000-4000-8000-000000000000")).toMatch(
      /^listings\/[0-9a-fA-F-]{36}\/[A-Za-z0-9._-]{1,120}$/,
    );
  });

  it("reads the ratings summary", () => {
    expect(parseMarketplaceRatings({ rating_avg: "4.6", rating_count: 23, by_stars: [16, 5, 1, 1, 0] })).toEqual({ average: 4.6, count: 23, byStars: [16, 5, 1, 1, 0] });
    expect(parseMarketplaceRatings({ rating_avg: null, rating_count: 2, by_stars: null })).toEqual({ average: null, count: 2, byStars: null });
    expect(parseMarketplaceRatings(null)).toEqual({ average: null, count: 0, byStars: null });
  });

  it("writes blanks as nulls and codes in upper case", () => {
    const row = toMarketplaceRow("t1", { ...EMPTY_MARKETPLACE_PROFILE, headline: "  ", countryCode: "bh", currency: "bhd" });
    expect(row).toMatchObject({ tenant_id: "t1", headline: null, bio: null, country_code: "BH", currency: "BHD" });
  });
});

describe("requests", () => {
  it("reads a join request and refuses unknown statuses", () => {
    expect(parseJoinRequest({ id: "1", status: "maybe" })).toBeNull();
    expect(parseJoinRequest({ id: "1", status: "pending", first_name: "Layla", last_name: "Haddad", email: "l@x" })).toMatchObject({
      name: "Layla Haddad",
      email: "l@x",
      status: "pending",
      phone: null,
    });
    expect(parseJoinRequest({ id: "2", status: "accepted", email: "only@x" })?.name).toBe("only@x");
  });

  it("reads a membership request with the member's name", () => {
    const names = new Map([["m1", "Sara Ali"]]);
    expect(parseMembershipRequest({ id: "r", member_id: "m1", kind: "freeze", status: "pending" }, names)).toMatchObject({
      memberName: "Sara Ali",
      kind: "freeze",
    });
    expect(parseMembershipRequest({ id: "r", member_id: "m1", kind: "upgrade", status: "pending" }, names)).toBeNull();
  });

  it("refuses an app invite reply without a code", () => {
    expect(() => parseAppInvite({ expires_at: "x" })).toThrow();
    expect(parseAppInvite({ code: "ABCD-EFGH", expires_at: "2027-01-01T00:00:00Z" }).code).toBe("ABCD-EFGH");
  });
});

describe("demo backend stand-in", () => {
  const store: Record<string, Record<string, unknown>[]> = {
    members: [{ id: "m1", first_name: "A", user_id: null }],
    join_requests: [
      { id: "j1", tenant_id: "t", user_id: "u1", first_name: "Layla", last_name: "H", email: "l@x", status: "pending" },
    ],
    membership_requests: [{ id: "r1", member_id: "m1", kind: "renew", status: "pending" }],
  };
  const tables = { rows: (t: string) => (store[t] ??= []), persist: () => {} };

  it("counts, accepts and answers like the database", () => {
    expect(mockCustomersRpc("customer_request_counts", {}, tables)?.data).toEqual({ join: 1, change: 1 });
    const accepted = mockCustomersRpc("join_request_accept", { p_request_id: "j1" }, tables);
    expect(typeof accepted?.data).toBe("string");
    expect(store.members[0]).toMatchObject({ user_id: "u1", first_name: "Layla" });
    expect(mockCustomersRpc("join_request_accept", { p_request_id: "j1" }, tables)?.error?.code).toBe("P0002");
    mockCustomersRpc("membership_request_resolve", { p_request_id: "r1", p_approve: false, p_note: " no " }, tables);
    expect(store.membership_requests[0]).toMatchObject({ status: "declined", response_note: "no" });
    expect(mockCustomersRpc("member_app_invite_create", { p_member_id: "m1" }, tables)?.data).toMatchObject({
      code: expect.stringMatching(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/),
    });
    expect(mockCustomersRpc("something_else", {}, tables)).toBeUndefined();
  });
});
