import { describe, expect, it } from "vitest";
import { publicKeyProblem } from "./publicKey.mjs";

const jwt = (role: string) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.signature`;
const HOSTED = "https://example.supabase.co";
const OWN = "https://supabase.example.com";

describe("the key the website is built with", () => {
  it("is right when it is the publishable one", () => {
    expect(publicKeyProblem("sb_publishable_abcdefghijklmnopqrstuv_wxyz1234", HOSTED)).toBeNull();
    expect(publicKeyProblem(" sb_publishable_abcdefghijklmnopqrstuv_wxyz1234\n", HOSTED)).toBeNull();
  });

  it("is told apart when it is the old one, except on a Supabase somebody runs themselves", () => {
    expect(publicKeyProblem(jwt("anon"), HOSTED)).toBe("old");
    expect(publicKeyProblem(jwt("anon"), OWN)).toBeNull();
  });

  it("is refused when it is a secret one, of either kind, anywhere", () => {
    for (const url of [HOSTED, OWN]) {
      expect(publicKeyProblem("sb_secret_example", url)).toBe("secret");
      expect(publicKeyProblem(jwt("service_role"), url)).toBe("secret");
    }
  });

  it("says nothing about what is missing or no key at all: check-env.mjs does", () => {
    for (const value of [undefined, "", "x"]) expect(publicKeyProblem(value, HOSTED)).toBeNull();
    expect(publicKeyProblem(jwt("anon"), "not an address")).toBeNull();
  });
});
