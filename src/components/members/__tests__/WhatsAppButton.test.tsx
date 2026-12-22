import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";

const toastError = vi.fn();
vi.mock("react-hot-toast", () => ({
  toast: Object.assign(vi.fn(), { error: (...a: unknown[]) => toastError(...a), success: vi.fn() }),
  default: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() },
}));
vi.mock("../../../supabaseClient", () => ({ supabase: {} }));

const gym = vi.hoisted(() => ({ name: "Iron House" }));
vi.mock("../../../contexts/gym-config-context", () => ({ useGymConfig: () => ({ config: gym }) }));

import i18n from "../../../i18n";
import type { MemberActivity, RiskReason } from "../../../api/memberActivity";
import { whatsAppTemplate } from "../whatsAppTemplate";
import { WhatsAppButton } from "../SmartMemberTable";

type MemberProp = Parameters<typeof WhatsAppButton>[0]["member"];
const member = (over: Partial<MemberProp> = {}): MemberProp =>
  ({
    id: "m1",
    name: "Amal",
    phone: "+973 3600 0000",
    planEnd: "",
    ...over,
  }) as MemberProp;

const TODAY = "2026-06-10";

let open: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.clearAllMocks();
  gym.name = "Iron House";
  open = vi.fn();
  vi.stubGlobal("open", open);
});

const send = () => fireEvent.click(screen.getByRole("button"));

describe("WhatsAppButton", () => {
  it("does not send a renewal reminder when the member has no expiry date on record", () => {
    render(<WhatsAppButton today={TODAY} member={member({ planEnd: "" })} template="expiry" />);
    send();
    expect(open).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("no membership expiry date"));
  });

  it("sends the renewal reminder, with the real days left, when there is an expiry date", () => {
    const planEnd = "2026-06-15";
    render(<WhatsAppButton today={TODAY} member={member({ planEnd })} template="expiry" />);
    send();
    expect(open).toHaveBeenCalledTimes(1);
    const url = String(open.mock.calls[0][0]);
    expect(url).toContain("wa.me/97336000000");
    expect(decodeURIComponent(url)).toContain("expires in 5 days");
  });

  it("other messages do not need an expiry date", () => {
    render(<WhatsAppButton today={TODAY} member={member({ planEnd: "" })} template="inactive" />);
    send();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("still refuses when there is no phone number", () => {
    render(<WhatsAppButton today={TODAY} member={member({ phone: "" })} template="hello" />);
    send();
    expect(open).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalled();
  });

  it("writes in the reader's language", async () => {
    await i18n.changeLanguage("ar");
    render(<WhatsAppButton today={TODAY} member={member({ planEnd: "2026-06-12" })} template="expiry" />);
    send();
    expect(decodeURIComponent(String(open.mock.calls[0][0]))).toContain("تنتهي عضويتك خلال يومين");
    await act(async () => void (await i18n.changeLanguage("en")));
  });
});

describe("who the message is from", () => {
  const text = () => decodeURIComponent(String(open.mock.calls.at(-1)?.[0]).split("?text=")[1]);
  const cases: Array<[Parameters<typeof WhatsAppButton>[0]["template"], string]> = [
    ["hello", ""], ["inactive", ""], ["expired", "2026-06-01"], ["expiry", "2026-06-10"],
    ["expiry", "2026-06-11"], ["expiry", "2026-06-12"], ["expiry", "2026-06-15"], ["expiry", "2026-06-30"],
  ];

  it.each(["en", "ar"])("every message names the gym (%s)", async (language) => {
    await i18n.changeLanguage(language);
    for (const [template, planEnd] of cases) {
      const { unmount } = render(<WhatsAppButton today={TODAY} member={member({ planEnd })} template={template} />);
      send();
      expect(text()).toContain("Iron House");
      expect(text()).toContain("Amal");
      expect(text()).not.toContain("{{");
      unmount();
    }
    await act(async () => void (await i18n.changeLanguage("en")));
  });

  it("does not open a message that cannot say who is writing", () => {
    gym.name = "";
    render(<WhatsAppButton today={TODAY} member={member()} template="hello" />);
    send();
    expect(open).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("name did not load"));
  });
});

describe("whatsAppTemplate", () => {
  const activity = (reasons: RiskReason[]) => ({ reasons }) as MemberActivity;

  it("picks the message from why the member needs attention", () => {
    expect(whatsAppTemplate(activity(["no_visit", "expiring"]), "active")).toBe("expiry");
    expect(whatsAppTemplate(activity(["no_visit"]), "active")).toBe("inactive");
    expect(whatsAppTemplate(activity([]), "expired")).toBe("expired");
  });

  it("never says 'we missed you' to someone who comes, or whose visits are unknown", () => {
    expect(whatsAppTemplate(activity([]), "active")).toBe("hello");
    expect(whatsAppTemplate(undefined, "active")).toBe("hello");
  });
});
