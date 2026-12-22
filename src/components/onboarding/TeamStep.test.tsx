import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const h = vi.hoisted(() => ({ invite: vi.fn() }));
vi.mock("react-i18next", async (original) => ({
  ...(await original<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("../../contexts/auth-context", () => ({ useAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("../../api/staff", () => ({ listStaff: async () => [], inviteStaff: h.invite }));

import TeamStep from "./TeamStep";

describe("inviting the team", () => {
  it("sends one invitation when Continue follows the button before it has gone out", async () => {
    let deliver: (value: { userId: string; email: string }) => void = () => {};
    h.invite.mockReturnValue(new Promise((resolve) => (deliver = resolve)));
    const results: Array<boolean | void> = [];
    const onSaved = vi.fn();
    const onContinue = vi.fn(async (save?: () => Promise<boolean | void>) => {
      if (save) results.push(await save());
    });
    const { container } = render(<TeamStep tenantId="t1" onContinue={onContinue} onSaved={onSaved} />);
    fireEvent.change(screen.getByLabelText("onboarding.team.email"), { target: { value: "coach@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "onboarding.team.send" }));
    fireEvent.submit(container.querySelector("form")!);
    await waitFor(() => expect(results).toEqual([false])); // stays until it is known how it went
    expect(h.invite).toHaveBeenCalledTimes(1);

    deliver({ userId: "u2", email: "coach@example.com" });
    await waitFor(() => expect(screen.getByLabelText("onboarding.team.email")).toHaveValue(""));
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});
