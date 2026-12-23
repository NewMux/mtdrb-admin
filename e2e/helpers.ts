import type { Page } from "@playwright/test";

export type Theme = "light" | "dark";
export type Lang = "en" | "ar";

/** Sets the saved theme and language before the app boots (the way a returning user has them). */
export async function useAppearance(page: Page, theme: Theme = "light", lang: Lang = "en") {
  await page.addInitScript(
    ([t, l]) => {
      try {
        localStorage.setItem("theme", t);
        localStorage.setItem("i18nextLng", l);
      } catch {
        // storage unavailable: the defaults apply
      }
    },
    [theme, lang],
  );
}

/** Opens a screen and waits until it has stopped loading. */
export async function openPage(page: Page, path: string) {
  await page.goto(path, { waitUntil: "networkidle" });
  // Lazy chunks and entrance animations settle shortly after the network goes quiet.
  await page.waitForTimeout(600);
}

/** Puts the demo gym on a platform plan (it is on the top plan by default). */
export async function useDemoPlan(page: Page, tier: "starter" | "pro" | "none") {
  await page.addInitScript((planTier) => {
    try {
      sessionStorage.setItem("mtdrb.demoPlan", planTier);
    } catch {
      // storage unavailable: the demo's own default applies
    }
  }, tier);
}

/** Runs the demo as a personal trainer's own business (tenants.kind = 'trainer') instead of a gym. */
export async function useDemoKind(page: Page, kind: "gym" | "trainer") {
  await page.addInitScript((businessKind) => {
    try {
      sessionStorage.setItem("mtdrb.demoKind", businessKind);
    } catch {
      // storage unavailable: the demo stays a gym
    }
  }, kind);
}

/** Makes the demo gym one that has only just subscribed: nothing set up, the wizard not finished (src/mocks/demoSetup.ts). */
export async function useDemoNewGym(page: Page) {
  await page.addInitScript(() => {
    try {
      sessionStorage.setItem("mtdrb.demoSetup", "new");
    } catch {
      // storage unavailable: the demo gym stays set up
    }
  });
}

/** Signs the demo in as an MTDRB Go account instead of the gym's admin (src/mocks/portalMock.ts). */
export async function useDemoAccount(page: Page, account: "customer" | "free" | "new_customer" | "no_business" | "trainer_signup") {
  await page.addInitScript((who) => {
    try {
      sessionStorage.setItem("mtdrb.demoAccount", who);
    } catch {
      // storage unavailable: the demo stays the gym's admin
    }
  }, account);
}

/** Whether somebody is signed in when they arrive. Public pages start signed out, the others signed in; what is done on the page counts from then on. */
export async function useSignedIn(page: Page, signedIn: boolean) {
  await page.addInitScript((value) => {
    try {
      if (!sessionStorage.getItem("mock_logged_in")) sessionStorage.setItem("mock_logged_in", String(value));
    } catch {
      // storage unavailable: the demo's own default applies
    }
  }, signedIn);
}

/** Goes to another screen without loading the page again, so what was changed in the demo is still there. */
export async function goWithin(page: Page, path: string) {
  await page.evaluate((to) => {
    window.history.pushState({}, "", to);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
}

/** Starts the browser's calendar clock at a time today, and lets it run. Only `Date` moves: a
 * faked animation clock (page.clock) leaves entrance animations, and so the screen, invisible. */
export async function startAt(page: Page, hour: number, minute: number) {
  const at = new Date();
  at.setHours(hour, minute, 0, 0);
  await page.addInitScript((shift) => {
    const Real = Date;
    class Shifted extends Real {
      constructor(...args: unknown[]) {
        super(...((args.length ? args : [Real.now() + shift]) as [number]));
      }
      static now() {
        return Real.now() + shift;
      }
    }
    window.Date = Shifted as DateConstructor;
  }, at.getTime() - Date.now());
}

/** The demo gym asks its staff for a code from an authenticator app; the right one is 123456. */
export async function useDemoStaffMfa(page: Page) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("mtdrb.demoStaffMfa")) sessionStorage.setItem("mtdrb.demoStaffMfa", '{"required":true}');
  });
}
