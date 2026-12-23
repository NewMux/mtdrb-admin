import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, act, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import type { User } from "@supabase/supabase-js";

type AuthCallback = (event: string, session: { user: User } | null) => void;
const h = vi.hoisted(() => ({
  callback: null as null | AuthCallback,
  current: null as User | null,
  userChecks: 0,
  role: "admin",
  settings: null as Record<string, unknown> | null,
  plan: { status: "active", plan_tier: "starter", trial_end: null, current_period_end: null, grace_until: null } as Record<string, unknown>,
}));

function makeUser(over: Partial<User> = {}): User {
  return {
    id: "u1",
    email: "a@b.dev",
    updated_at: "2026-10-22T10:00:00Z",
    app_metadata: {},
    aud: "authenticated",
    created_at: "2026-10-01T00:00:00Z",
    user_metadata: {},
    ...over,
  } as User;
}

vi.mock("../../supabaseClient", () => {
  const chain = (data: unknown) => {
    const c: Record<string, unknown> = {};
    for (const k of ["select", "eq", "order", "limit"]) c[k] = () => c;
    c.maybeSingle = () => Promise.resolve({ data, error: null });
    return c;
  };
  return {
    IS_MOCK_MODE: false,
    getCurrentUser: async () => {
      h.userChecks += 1;
      // What supabase-js answers when nobody is signed in.
      return { user: h.current, error: h.current ? null : Object.assign(new Error("Auth session missing!"), { name: "AuthSessionMissingError" }) };
    },
    supabase: {
      from: (table: string) =>
        chain(
          table === "memberships"
            ? { tenant_id: "t1", role: h.role }
            : table === "gym_settings"
              ? { metadata: h.settings }
              : h.plan,
        ),
      rpc: async () => ({ data: null, error: null }),
      auth: {
        onAuthStateChange: (cb: AuthCallback) => {
          h.callback = cb;
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
      },
    },
  };
});

import { AuthProvider } from "../AuthProvider";
import { useAuth } from "../auth-context";

/** Sends the listener an event and lets the work it queued finish. */
async function emit(event: string, session: { user: User } | null) {
  h.callback!(event, session);
  await new Promise((resolve) => setTimeout(resolve, 20));
}

const seen: { users: Array<User | null>; path: string; search: string; go: (to: string) => void } = {
  users: [],
  path: "",
  search: "",
  go: () => {},
};

function Probe() {
  const { user } = useAuth();
  const location = useLocation();
  seen.go = useNavigate();
  seen.users.push(user);
  seen.path = location.pathname;
  seen.search = location.search;
  return null;
}

beforeEach(() => {
  seen.users = [];
  seen.path = "";
  h.callback = null;
  h.current = makeUser();
  h.userChecks = 0;
  h.role = "admin";
  h.settings = null;
  h.plan = { status: "active", plan_tier: "starter", trial_end: null, current_period_end: null, grace_until: null };
});

async function mount(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </MemoryRouter>,
  );
  await waitFor(() => expect(h.callback).not.toBeNull());
}

describe("AuthProvider session events", () => {
  it("does not move the user again when SIGNED_IN repeats on tab refocus", async () => {
    await mount("/dashboard/members");
    // Paid user who never finished onboarding: the first SIGNED_IN routes them there.
    await act(async () => {
      await emit("SIGNED_IN", { user: makeUser() });
    });
    expect(seen.path).toBe("/onboarding");

    // supabase-js re-emits SIGNED_IN whenever the tab regains focus. The user has
    // meanwhile moved on (here: to the dashboard); they must stay there.
    await act(async () => {
      seen.go("/dashboard");
    });
    await waitFor(() => expect(seen.path).toBe("/dashboard"));
    await act(async () => {
      await emit("SIGNED_IN", { user: makeUser() });
    });
    expect(seen.path).toBe("/dashboard");
  });

  it("leaves the wizard on the step it was opened at when the tab first regains focus", async () => {
    window.history.replaceState(null, "", "/onboarding?step=team"); // the live address is what is checked
    await mount("/onboarding?step=team");
    await act(async () => {
      await emit("SIGNED_IN", { user: makeUser() });
    });
    window.history.replaceState(null, "", "/");
    expect(seen.path).toBe("/onboarding");
    expect(seen.search).toBe("?step=team");
  });

  it.each([
    ["other staff of an unfinished gym", "employee", null],
    ["the admin of a gym another admin set up", "admin", { setup: { onboarded_at: "2026-12-01T00:00:00Z" } }],
  ])("leaves %s where they are", async (_label, role, settings) => {
    h.role = role as string;
    h.settings = settings;
    await mount("/dashboard/members");
    await act(async () => {
      await emit("SIGNED_IN", { user: makeUser() });
    });
    expect(seen.path).toBe("/dashboard/members");
  });

  it("keeps the same user object when an identical session is re-emitted", async () => {
    await mount("/dashboard/members");
    await act(async () => {
      await emit("SIGNED_IN", { user: makeUser() });
    });
    const first = seen.users.at(-1);
    expect(first?.id).toBe("u1");

    await act(async () => {
      await emit("TOKEN_REFRESHED", { user: makeUser() }); // new object, same user
    });
    expect(seen.users.at(-1)).toBe(first);
  });

  // supabase-js waits for its listeners while it starts up, and every query waits for
  // supabase-js: a listener that waited for a query froze the page for seconds.
  it("answers the session listener at once, before any query", async () => {
    await mount("/dashboard/members");
    expect(h.callback!("SIGNED_IN", { user: makeUser() })).toBeUndefined();
    await act(async () => {
      await emit("TOKEN_REFRESHED", { user: makeUser() });
    });
  });

  it("does adopt a changed user (profile update)", async () => {
    await mount("/dashboard/members");
    await act(async () => {
      await emit("SIGNED_IN", { user: makeUser() });
    });
    await act(async () => {
      await emit("USER_UPDATED", { user: makeUser({ updated_at: "2026-10-22T11:00:00Z", email: "new@b.dev" }) });
    });
    expect(seen.users.at(-1)?.email).toBe("new@b.dev");
  });

  it("does not ask the auth server again on every page of a paid business", async () => {
    await mount("/dashboard");
    await waitFor(() => expect(h.userChecks).toBe(1));
    await act(async () => {
      seen.go("/dashboard/members");
    });
    await act(async () => {
      seen.go("/dashboard/classes");
    });
    await waitFor(() => expect(seen.path).toBe("/dashboard/classes"));
    expect(h.userChecks).toBe(1);
  });

  it("checks an unpaid business afresh on each page, so it is never let in on an old answer", async () => {
    h.plan = { status: "cancelled", plan_tier: "starter", trial_end: null, current_period_end: null, grace_until: null };
    await mount("/dashboard");
    await waitFor(() => expect(seen.path).toBe("/subscribe"));
    const checks = h.userChecks;
    await act(async () => {
      seen.go("/dashboard/members");
    });
    await waitFor(() => expect(h.userChecks).toBeGreaterThan(checks));
    await waitFor(() => expect(seen.path).toBe("/subscribe"));
  });
});

// A gym's page, a page a trainer sent, the support page the App Store links to: people open
// these without an account, and used to be sent to the sign-in page.
describe("pages anyone can read", () => {
  const PAGES = ["/go/alpha", "/discover", "/s/abc123", "/support", "/privacy", "/reminders"];

  it.each(PAGES)("%s stays open for somebody who is not signed in", async (path) => {
    const complaints = vi.spyOn(console, "error").mockImplementation(() => undefined);
    h.current = null;
    await mount(path);
    await waitFor(() => expect(h.userChecks).toBe(1));
    await act(async () => {
      await emit("INITIAL_SESSION", null);
      // A session from long ago that could not be renewed.
      await emit("SIGNED_OUT", null);
    });
    expect(seen.path).toBe(path);
    expect(complaints).not.toHaveBeenCalled();
    complaints.mockRestore();
  });

  it("is not taken from a business whose plan ended, or from a gym that is still being set up", async () => {
    h.plan = { ...h.plan, status: "canceled" };
    await mount("/support");
    await act(async () => {
      await emit("SIGNED_IN", { user: makeUser() });
    });
    expect(seen.path).toBe("/support");
    h.plan = { ...h.plan, status: "active" };
    await act(async () => {
      seen.go("/go/alpha");
    });
    await act(async () => {
      await emit("SIGNED_IN", { user: makeUser({ id: "u2" }) });
    });
    expect(seen.path).toBe("/go/alpha");
  });

  it("while the dashboard still asks who you are", async () => {
    h.current = null;
    await mount("/dashboard/members");
    await waitFor(() => expect(seen.path).toBe("/login"));
  });
});
