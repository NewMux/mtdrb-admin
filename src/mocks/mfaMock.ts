// Demo-mode stand-in for two-step sign-in: Supabase's auth.mfa and staff_mfa_set()
// (20270108090000_staff_mfa.sql). The right code is always 123456. Only the dev mock
// backend imports this; it reads sessionStorage lazily (scripts/check-dist-no-mock.mjs).

/** sessionStorage key. useDemoStaffMfa() in e2e/helpers.ts sets it to {"required":true}. */
export const DEMO_MFA_KEY = "mtdrb.demoStaffMfa";
export const DEMO_MFA_CODE = "123456";
const FACTOR_ID = "demo-factor";

interface DemoMfa {
  /** The business asks its staff for a code. */
  required?: boolean;
  factor?: "unverified" | "verified";
  /** This session has given one. */
  passed?: boolean;
}

function read(): DemoMfa {
  try {
    return (JSON.parse(window.sessionStorage.getItem(DEMO_MFA_KEY) ?? "{}") ?? {}) as DemoMfa;
  } catch {
    return {};
  }
}

function write(change: DemoMfa): void {
  window.sessionStorage.setItem(DEMO_MFA_KEY, JSON.stringify({ ...read(), ...change }));
}

/** my_staff_access().mfa_required */
export const demoMfaRequired = (): boolean => {
  const { required, passed } = read();
  return required === true && passed !== true;
};

type MockResult = { data: unknown; error: { message: string; code?: string } | null };
interface MockTables {
  rows: (table: string) => Record<string, unknown>[];
  persist: () => void;
}

export function mockMfaRpc(name: string, args: Record<string, unknown> = {}, tables: MockTables): MockResult | undefined {
  if (name !== "staff_mfa_set") return undefined;
  if (!read().passed) return { data: null, error: { message: "Set up two-step sign-in for yourself first", code: "42501" } };
  const required = args.p_required === true;
  write({ required });
  for (const row of tables.rows("gym_settings")) row.require_staff_mfa = required;
  tables.persist();
  return { data: required, error: null };
}

/** supabase.auth.mfa, as far as MfaGate and Settings use it. */
export const mockMfa = {
  getAuthenticatorAssuranceLevel: async () => ({
    data: { currentLevel: read().passed ? "aal2" : "aal1", nextLevel: read().factor === "verified" ? "aal2" : "aal1", currentAuthenticationMethods: [] },
    error: null,
  }),
  listFactors: async () => {
    const { factor } = read();
    const all = factor ? [{ id: FACTOR_ID, factor_type: "totp", status: factor }] : [];
    return { data: { all, totp: all.filter((f) => f.status === "verified"), phone: [] }, error: null };
  },
  unenroll: async () => {
    write({ factor: undefined });
    return { data: { id: FACTOR_ID }, error: null };
  },
  enroll: async () => {
    write({ factor: "unverified" });
    return {
      data: {
        id: FACTOR_ID,
        type: "totp",
        totp: {
          qr_code: `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path d="M0 0h3v3H0zM5 0h3v3H5zM0 5h3v3H0zM4 4h1v1H4zM6 6h1v1H6z"/></svg>')}`,
          secret: "JBSWY3DPEHPK3PXP",
          uri: "otpauth://totp/demo",
        },
      },
      error: null,
    };
  },
  challengeAndVerify: async ({ code }: { factorId: string; code: string }) => {
    if (code !== DEMO_MFA_CODE) return { data: null, error: { message: "Invalid TOTP code entered", status: 422 } };
    write({ factor: "verified", passed: true });
    return { data: {}, error: null };
  },
};
