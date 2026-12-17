// Demo-mode stand-in for the kind of business (tenants.kind): the demo gym, or the
// same data as a personal trainer's own business, so the trainer dashboard can be
// tried and tested without a database. Only the dev mock backend imports this, and
// it reads sessionStorage lazily (scripts/check-dist-no-mock.mjs).

import type { BusinessKind } from "../types/business";
import { demoAccountGotBusiness, demoAccountWithoutBusiness } from "./oauthMock";

/** sessionStorage key the e2e helpers (useDemoKind) set. */
export const DEMO_KIND_KEY = "mtdrb.demoKind";

export function readDemoKind(): BusinessKind {
  try {
    return window.sessionStorage.getItem(DEMO_KIND_KEY) === "trainer" ? "trainer" : "gym";
  } catch {
    return "gym";
  }
}

export function writeDemoKind(kind: BusinessKind): void {
  try {
    window.sessionStorage.setItem(DEMO_KIND_KEY, kind);
  } catch {
    // storage unavailable: the demo stays a gym
  }
}

/** The tenants rows with the demo's kind of business on them. */
export function withDemoKind<T extends Record<string, unknown>>(rows: T[]): T[] {
  const kind = readDemoKind();
  return rows.map((row) => ({ ...row, kind }));
}

/**
 * create_trainer_workspace(): the database makes the trainer's business, its owner
 * membership, settings and trainer row. The demo already has a business, so it
 * just becomes a trainer's.
 */
export function mockCreateTrainerWorkspace(tenantId: string): { data: unknown; error: null } {
  writeDemoKind("trainer");
  demoAccountGotBusiness();
  return { data: tenantId, error: null };
}

/** create_tenant_with_membership(): the same, for a gym. */
export function mockCreateGym(tenantId: string): { data: unknown; error: null } {
  writeDemoKind("gym");
  demoAccountGotBusiness();
  return { data: tenantId, error: null };
}

/** An account without a business has no membership: its row is left out. */
export function withDemoAccountMemberships<T extends Record<string, unknown>>(rows: T[], userId: string): T[] {
  return demoAccountWithoutBusiness() ? rows.filter((row) => row.user_id !== userId) : rows;
}

/** What MTDRB Go (or nothing) recorded at sign-up for an account without a business. */
export function withDemoAccountIntent<T extends { user_metadata?: Record<string, unknown> }>(user: T): T {
  const account = demoAccountWithoutBusiness();
  if (!account) return user;
  const meta: Record<string, unknown> = { ...(user.user_metadata ?? {}), first_name: "Sara", last_name: "Haddad" };
  delete meta.name;
  if (account === "none") delete meta.intent;
  else meta.intent = account;
  return { ...user, user_metadata: meta };
}

/**
 * auth.signUp(): the demo already has a business for its one user, so signing up as a
 * personal trainer makes it a trainer's, and signing up as a gym makes it a gym again.
 */
export function demoKindFromSignup(options: unknown): void {
  const data = (options as { data?: { intent?: unknown } } | undefined)?.data;
  writeDemoKind(data?.intent === "trainer" ? "trainer" : "gym");
}
