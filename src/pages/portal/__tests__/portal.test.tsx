import { isoDay } from "../../../mocks/memberGoalsMock";
import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import toast from "react-hot-toast";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import i18n, { i18nReady } from "../../../i18n";
import { mockInvitesRpc } from "../../../mocks/invitesMock";
import { DEMO_ACCOUNT_KEY } from "../../../mocks/oauthMock";
import { mockPortalRpc, resetDemoPortal } from "../../../mocks/portalMock";

// The screens run on the demo's stand-in for the portal functions, which follows the
// database's rules (portalMock.test.ts), so these cover the whole path of an answer.
const auth = vi.hoisted(() => ({ user: { id: "u1", email: "rana@example.com" } as { id: string; email: string } | null, isLoading: false, signOut: vi.fn() }));
const answers = vi.hoisted(() => ({ access: null as unknown, platform: null as unknown, fail: false, freed: false }));
const calls: Array<{ name: string; args?: Record<string, unknown> }> = [];

vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));
const saved = vi.hoisted(() => vi.fn());
vi.mock("../../../utils/gymExport", async (original) => ({ ...(await original<typeof import("../../../utils/gymExport")>()), downloadJson: saved }));
// recharts needs a real layout; the browser tests cover the drawing.
vi.mock("../../../components/portal/WeightChart", () => ({ default: () => <p>weight chart</p> }));
vi.mock("../../../contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("../../../contexts/ThemeContext", () => ({ useTheme: () => ({ isDark: false, toggleTheme: vi.fn() }) }));
vi.mock("../../../supabaseClient", () => ({
  supabase: {
    rpc: async (name: string, args?: Record<string, unknown>) => {
      calls.push({ name, args });
      if (answers.fail) return { data: null, error: { message: "offline" } };
      if (name === "my_staff_access") return { data: answers.access, error: null };
      if (name === "platform_admin_status") return { data: answers.platform, error: null };
      const answer = await (mockInvitesRpc(name, args, { rows: () => [], persist: () => undefined }) ?? mockPortalRpc(name, args));
      if (answers.freed && name === "portal_classes") {
        // A place came free too close to the start for anyone to be moved up to it.
        for (const c of answer?.data as Array<Record<string, unknown>>) if (c.spots_left === 0) c.spots_left = 1;
      }
      return answer;
    },
  },
}));

import CustomerGuard from "../../../components/auth/CustomerGuard";
import PortalLayout from "../PortalLayout";
import Account from "../Account";
import Home from "../Home";
import Setup from "../Setup";
import Goal from "../Goal";
import Log from "../Log";
import Memberships from "../Memberships";

const Elsewhere = () => <p>went to {useLocation().pathname}</p>;
const open = (path: string, account: "customer" | "free" | "new_customer") => {
  sessionStorage.setItem(DEMO_ACCOUNT_KEY, account);
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<p>sign-in page</p>} />
        <Route path="/dashboard" element={<p>staff dashboard</p>} />
        <Route path="/superadmin" element={<p>owner console</p>} />
        <Route path="/j/:code" element={<Elsewhere />} />
        <Route path="/me" element={<CustomerGuard><PortalLayout /></CustomerGuard>}>
          <Route index element={<Home />} />
          <Route path="setup" element={<Setup />} />
          <Route path="goal" element={<Goal />} />
          <Route path="log" element={<Log />} />
          <Route path="account" element={<Account />} />
          <Route path="memberships" element={<Memberships />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
};
const next = () => fireEvent.click(screen.getByRole("button", { name: "Continue" }));
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const pick = (label: string | RegExp) => fireEvent.click(screen.getByRole("radio", { name: label }));
const step = (name: string) => screen.findByRole("heading", { level: 1, name });

beforeEach(async () => {
  resetDemoPortal();
  calls.length = 0;
  auth.user = { id: "u1", email: "rana@example.com" };
  Object.assign(answers, { access: null, platform: null, fail: false, freed: false });
  await i18nReady;
  await i18n.changeLanguage("en");
});

describe("who sees /me", () => {
  it("asks a signed-out visitor to sign in", async () => {
    auth.user = null;
    open("/me", "customer");
    expect(await screen.findByText("sign-in page")).toBeInTheDocument();
  });

  it("sends staff to the dashboard without loading any customer data", async () => {
    answers.access = { role: "admin", tenant_id: "t1" };
    open("/me", "customer");
    expect(await screen.findByText("staff dashboard")).toBeInTheDocument();
    expect(calls.filter((c) => c.name.startsWith("portal_"))).toEqual([]);
  });

  it("offers another try when it can't tell who this is", async () => {
    answers.fail = true;
    open("/me", "customer");
    const retry = await screen.findByRole("button", { name: "Try again" });
    answers.fail = false;
    fireEvent.click(retry);
    expect(await screen.findByRole("heading", { name: "Today" })).toBeInTheDocument();
  });
});

describe("first-run set-up", () => {
  const toGoal = async (birthDate = "1996-04-10", weight = "80") => {
    open("/me", "new_customer");
    await step("Let's set up your plan");
    fireEvent.click(screen.getByRole("button", { name: "Get started" }));
    await step("About you");
    pick("Female");
    type("Date of birth", birthDate);
    type("Height (cm)", "168");
    type("Current weight (kg)", weight);
    next();
    await step("Activity level");
    pick(/Moderately active/);
    next();
    await step("What's your goal?");
  };

  it("goes from nothing to a saved plan, and saves only at the end", async () => {
    await toGoal();
    pick(/Lose weight/);
    next();
    await step("Your target and pace");
    type("Target weight (kg)", "70");
    next();
    await step("How you train");
    next();
    await step("Your plan");
    expect(await screen.findByText("Daily calories")).toBeInTheDocument();
    expect(screen.getByText(/not medical advice/)).toBeInTheDocument();
    expect(calls.some((c) => c.name === "portal_fitness_profile_save")).toBe(false);

    fireEvent.click(await screen.findByRole("button", { name: "Save my plan" }));
    expect(await screen.findByRole("heading", { name: "Goal progress" })).toBeInTheDocument();
    expect(calls.find((c) => c.name === "portal_goal_set")?.args).toMatchObject({ p_goal_type: "lose_weight", p_target_weight_kg: 70, p_mode: "auto" });
    expect(screen.queryByText("Finish your plan")).toBeNull();
  });

  it("explains a target below the healthy range instead of sending it", async () => {
    await toGoal();
    pick(/Lose weight/);
    next();
    await step("Your target and pace");
    type("Target weight (kg)", "45");
    expect(screen.getByText(/below the healthy range for your height. Pick a higher target/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    type("Target weight (kg)", "");
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
  });

  it("offers no weight loss to someone underweight", async () => {
    await toGoal("1996-04-10", "48");
    pick(/Lose weight/);
    expect(screen.getByText(/we don't set a weight-loss goal/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    pick(/Get stronger/);
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
  });

  it("keeps someone under 18 at maintenance, and says why", async () => {
    await toGoal(`${new Date().getFullYear() - 16}-01-01`);
    pick(/Lose weight/);
    next();
    await step("Your target and pace");
    expect(screen.getByText(/While you're under 18/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Target weight/)).toBeNull();
  });

  it("can be skipped, and home then offers to finish it", async () => {
    open("/me", "new_customer");
    await step("Let's set up your plan");
    fireEvent.click(screen.getByRole("button", { name: "Skip the rest for now" }));
    expect(await screen.findByRole("heading", { name: "Finish your plan" })).toBeInTheDocument();
    expect(calls.some((c) => c.name === "portal_goal_set")).toBe(false);
  });

  it("saves a goal without targets when the calculator is missing answers", async () => {
    open("/me/setup", "new_customer");
    await step("Let's set up your plan");
    fireEvent.click(screen.getByRole("button", { name: "Get started" }));
    await step("About you");
    next();
    await step("Activity level");
    next();
    await step("What's your goal?");
    pick(/General fitness/);
    next();
    await step("How you train");
    next();
    expect(await screen.findByText(/we still need: sex, date of birth, height, current weight, activity level/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save my plan" }));
    await screen.findByRole("heading", { name: "Finish your plan" });
    expect(calls.find((c) => c.name === "portal_goal_set")?.args).toMatchObject({ p_mode: "manual", p_calorie_target: null });
  });
});

describe("set-up run again", () => {
  it("still shows which pace is chosen after the weight has changed", async () => {
    open("/me/setup", "new_customer");
    fireEvent.click(await screen.findByRole("button", { name: "Get started" }));
    await step("About you");
    type("Current weight (kg)", "80");
    next();
    next();
    pick(/Gain muscle/);
    next();
    await step("Your target and pace");
    pick(/Faster/);
    const back = () => fireEvent.click(screen.getByRole("button", { name: "Back" }));
    back();
    back();
    back();
    await step("About you");
    type("Current weight (kg)", "70");
    next();
    next();
    next();
    await step("Your target and pace");
    expect(screen.getByRole("radio", { checked: true })).toHaveAccessibleName(/Your current pace/);
  });
});

describe("home and log", () => {
  it("shows the day, and moves the water with a tap", async () => {
    open("/me", "customer");
    expect(await screen.findByText(/1 L of /)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add 0.25 L" }));
    expect(await screen.findByText(/1.25 L of /)).toBeInTheDocument();
  });

  it("is read-only without personal tracking, with no price and no link to buy", async () => {
    open("/me", "free");
    await screen.findByText(/1 L of /);
    expect(screen.getByText(/a subscription in the MTDRB Go app on iPhone/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Add 0.25 L/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^(Log weight|Update)$/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /subscri|buy|upgrade|app store/i })).toBeNull();
    // The daily check-in is free.
    expect(screen.getByRole("button", { name: /I trained today|Undo today's check-in/ })).toBeEnabled();
  });

  it("still lets a customer without tracking delete an entry", async () => {
    open("/me/log", "free");
    fireEvent.click(await screen.findByRole("button", { name: "Delete Chicken machboos" }));
    await waitFor(() => expect(screen.queryByText("Chicken machboos")).toBeNull());
    expect(screen.queryByRole("button", { name: "Add food" })).toBeNull();
  });

  it("adds food to the day", async () => {
    open("/me/log", "customer");
    fireEvent.change(await screen.findByLabelText("What did you eat?"), { target: { value: "Lentil soup" } });
    const form = within(screen.getByRole("form", { name: "Add food" }));
    // Arabic-Indic digits are numbers too.
    fireEvent.change(form.getByLabelText("Calories"), { target: { value: "٢٣٠" } });
    fireEvent.click(form.getByRole("button", { name: "Add food" }));
    expect(await screen.findByText("Lentil soup")).toBeInTheDocument();
    expect(calls.find((c) => c.name.startsWith("portal_food"))?.args).toEqual(expect.objectContaining({ p_calories: 230 }));
  });
});

describe("what a watch recorded", () => {
  it("is in the day it belongs to, and says when it adds nothing", async () => {
    open("/me/log", "customer");
    expect(await screen.findByRole("heading", { name: "Steps" })).toBeInTheDocument();
    expect(screen.getByText("5,200 of 8,000")).toBeInTheDocument();
    expect(screen.getByText("Active energy: 234 kcal, workouts included")).toBeInTheDocument();
    const walk = screen.getByTestId("watch-workout");
    expect(walk).toHaveTextContent("Walk14 minutes · 1.1 km · 56 kcal · \u2068Apple Watch\u2069Too short to count as a workout.");
    expect(screen.queryByText(/^No workouts on this day/)).toBeNull();
  });

  it("counts once with the session that was logged", async () => {
    open("/me/log", "customer");
    await screen.findByRole("heading", { name: "Steps" });
    for (let back = 0; back < 7 && !screen.queryByText("Already in the log, so it counts once."); back += 1) {
      fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
      await screen.findByRole("heading", { name: "Steps" });
    }
    expect(screen.getByText("Full body")).toBeInTheDocument();
    expect(screen.getByTestId("watch-workout")).toHaveTextContent("Strength training52 minutes · 298 kcal");
  });

  it("can be taken out, after asking, also without the tracker", async () => {
    open("/me/log", "free");
    const remove = await screen.findByRole("button", { name: "Remove Walk" });
    const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValue(true);
    fireEvent.click(remove);
    expect(calls.some((c) => c.name === "portal_health_workout_remove")).toBe(false);
    fireEvent.click(remove);
    await waitFor(() => expect(screen.queryByTestId("watch-workout")).toBeNull());
    expect(ask).toHaveBeenLastCalledWith("Remove this workout from your log? It isn't brought in again. Apple Health keeps it.");
    ask.mockRestore();
  });

  it("is on home as steps, for today and the week", async () => {
    open("/me", "customer");
    expect(await screen.findByText("5,200 of 8,000")).toBeInTheDocument();
    expect(await screen.findByText("Steps a day")).toBeInTheDocument();
  });

  it("is stopped, and then deleted, from the account page", async () => {
    open("/me/account", "customer");
    expect(await screen.findByRole("heading", { name: "Apple Health" })).toBeInTheDocument();
    expect(screen.getByText(/^28 days of steps · \d+ workouts · 1 weigh-in$/)).toBeInTheDocument();
    const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Stop, and keep what came in" }));
    expect(await screen.findByText(/^Stopped, so nothing new comes in/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete what came in" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Apple Health" })).toBeNull());
    expect(calls.filter((c) => c.name === "portal_health_disconnect").map((c) => c.args)).toEqual([{ p_forget: false }, { p_forget: true }]);
    ask.mockRestore();
  });

  it("is never mentioned to somebody who connected nothing", async () => {
    open("/me/account", "new_customer");
    await screen.findByRole("heading", { name: "Your data" });
    await waitFor(() => expect(calls.some((c) => c.name === "portal_health_status")).toBe(true));
    expect(screen.queryByText(/Apple Health/)).toBeNull();
  });
});

describe("goal and memberships", () => {
  it("keeps the old goal in the history when it changes", async () => {
    open("/me/goal", "customer");
    fireEvent.click(await screen.findByRole("button", { name: "Change goal" }));
    pick(/^Maintain/);
    fireEvent.click(screen.getByRole("button", { name: "Save goal" }));
    await screen.findByRole("button", { name: "Change goal" });
    await waitFor(() => expect(screen.getAllByText(/Lose weight/).length).toBeGreaterThan(0));
    expect(screen.getAllByText(/Maintain/).length).toBeGreaterThan(1);
  });

  it("books a class and cancels it again", async () => {
    open("/me/memberships", "customer");
    fireEvent.click(await screen.findByRole("button", { name: "Browse classes" }));
    fireEvent.click((await screen.findAllByRole("button", { name: "Book Reformer Pilates" }))[0]);
    await waitFor(() => expect(screen.getAllByRole("button", { name: "Cancel booking: Reformer Pilates" }).length).toBeGreaterThan(0));
    // Not open yet (a week ahead is the rule), so there is nothing to press.
    expect(screen.getByText(/^Booking opens (?!7 days)/)).toBeInTheDocument();
  });

  it("joins the waitlist of a full class, and leaves it", async () => {
    open("/me/memberships", "customer");
    fireEvent.click(await screen.findByRole("button", { name: "Browse classes" }));
    fireEvent.click(await screen.findByRole("button", { name: "Join waitlist: Strength circuit" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("You're on the waitlist for Strength circuit, place 3."));
    fireEvent.click((await screen.findAllByRole("button", { name: "Leave waitlist: Strength circuit" }))[0]);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Leave waitlist: Strength circuit" })).not.toBeInTheDocument());
  });

  it("lets someone waiting book a place nobody was moved up to", async () => {
    open("/me/memberships", "customer");
    fireEvent.click(await screen.findByRole("button", { name: "Browse classes" }));
    const join = await screen.findByRole("button", { name: "Join waitlist: Strength circuit" });
    answers.freed = true; // seen when the list is read again, after joining
    fireEvent.click(join);
    const book = await screen.findByRole("button", { name: "Book Strength circuit" });
    expect(screen.getAllByRole("button", { name: "Leave waitlist: Strength circuit" }).length).toBeGreaterThan(0);
    fireEvent.click(book);
    await waitFor(() => expect(calls.some((c) => c.name === "portal_book_class")).toBe(true));
  });

  it("asks first when it is too late to cancel for free", async () => {
    open("/me/memberships", "customer");
    fireEvent.click(await screen.findByRole("button", { name: "Cancel booking: Evening stretch" }));
    expect(screen.getByText(/counts as a late cancellation/)).toBeInTheDocument();
    expect(calls.some((c) => c.name === "portal_cancel_booking")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Cancel anyway" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Booking cancelled late. Late or missed so far: 1 of 3."));
  });

  it("asks for a freeze with its days", async () => {
    open("/me/memberships", "customer");
    fireEvent.click(await screen.findByRole("button", { name: "Ask to freeze" }));
    const first = screen.getByLabelText("First day");
    fireEvent.change(first, { target: { value: "2020-01-01" } });
    expect(screen.getByRole("button", { name: "Send request" })).toBeDisabled();
    fireEvent.change(first, { target: { value: isoDay(new Date()) } });
    fireEvent.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Request sent."));
    expect(calls.find((c) => c.name === "portal_request_freeze")?.args).toMatchObject({ p_from: isoDay(new Date()) });
  });

  it("opens a code's own page, from a whole link too", async () => {
    open("/me/memberships", "new_customer");
    fireEvent.change(await screen.findByLabelText("Code"), { target: { value: "https://mtdrb.net/j/memb-er22?x=1" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("went to /j/MEMB-ER22")).toBeInTheDocument();
  });
});

describe("/me/account", () => {
  it("starts the free days somebody earned, and opens the tracker with them", async () => {
    open("/me/account", "free");
    const saved = await screen.findByTestId("saved-days");
    expect(saved).toHaveTextContent("30 free days are saved for you.");
    fireEvent.click(within(saved).getByRole("button", { name: "Start 30 free days" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Your free days have started."));
    expect(await screen.findByText(/On, with your free days, until/)).toBeInTheDocument();
    expect(screen.queryByTestId("saved-days")).not.toBeInTheDocument();
  });

  it("gives a link for friends, with the owner's figures", async () => {
    open("/me/account", "customer");
    expect(await screen.findByTestId("friend-link")).toHaveTextContent("localhost:3000/j/SARA-GO22");
    expect(screen.getByText(/Your friend gets 14 free days.*logged something on 3 days, you get 30 free days\./)).toBeInTheDocument();
    expect(screen.getByText("2 friends joined · 1 on their first days · 1 thank-you earned")).toBeInTheDocument();
  });

  it("downloads everything kept about the customer, as one file", async () => {
    open("/me/account", "customer");
    fireEvent.click(await screen.findByRole("button", { name: "Download my data" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Your data is in your downloads."));
    expect(calls.some((c) => c.name === "portal_export")).toBe(true);
    const [name, data] = saved.mock.calls.at(-1) as [string, Record<string, unknown>];
    expect(name).toMatch(/^mtdrb-my.*\.json$/);
    expect(Object.keys(data)).toEqual(expect.arrayContaining(["account", "fitness", "businesses", "community"]));
  });

  it("says so when it cannot be downloaded", async () => {
    open("/me/account", "customer");
    const button = await screen.findByRole("button", { name: "Download my data" });
    saved.mockClear();
    answers.fail = true;
    fireEvent.click(button);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Your data could not be downloaded. Please try again."));
    expect(saved).not.toHaveBeenCalled();
  });
});
