import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const listActivePlans = vi.fn();
const assignMemberPlan = vi.fn();
vi.mock("../../../../api/membershipPlans", () => ({
  listActivePlans: (...a: unknown[]) => listActivePlans(...a),
  assignMemberPlan: (...a: unknown[]) => assignMemberPlan(...a),
  MembershipPlanError: class extends Error {
    constructor(message: string, readonly hint: string | null = null) {
      super(message);
    }
  },
  PLAN_PAYMENT_METHODS: ["cash", "card", "bank_transfer", "online", "other"],
}));
const fetchPromoCodeWaiting = vi.fn();
const quotePromoCode = vi.fn();
vi.mock("../../../../api/promoCodes", () => ({
  fetchPromoCodeWaiting: (...a: unknown[]) => fetchPromoCodeWaiting(...a),
  quotePromoCode: (...a: unknown[]) => quotePromoCode(...a),
  promoErrorKey: (err: { key: string }) => err.key,
  PROMO_ERRORS: ["promo_ended", "promo_used"],
}));
vi.mock("../../../../contexts/AuthContext", () => ({ useAuth: () => ({ tenantId: "t1" }) }));
const tax = { enabled: false, rate: 0, name: "VAT", pricesIncludeTax: false };
vi.mock("../../../../contexts/gym-config-context", () => ({ useGymConfig: () => ({ config: { currency: "BHD", tax } }) }));
vi.mock("react-i18next", () => ({
  // The shared modal frame reads the app's i18n instance, which registers this plugin.
  initReactI18next: { type: "3rdParty", init: () => {} },
  useTranslation: () => ({
    i18n: { language: "en" },
    t: (key: string, opts?: Record<string, unknown> | string) =>
      typeof opts === "string" ? opts : opts && "date" in opts ? `${key} ${opts.date}` : opts && "tax" in opts ? `${key} ${opts.total} ${opts.tax}` : key,
  }),
}));
vi.mock("react-hot-toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { MembershipPlanError } from "../../../../api/membershipPlans";
import MemberPlanModal from "../MemberPlanModal";

const future = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
const plans = [
  { id: "p1", name: "Monthly", price: 20.5, duration: 30 },
  { id: "p2", name: "Yearly", price: 200, duration: 365 },
];
const result = { memberId: "m1", planId: "p1", planName: "Monthly", startDate: "x", expiryDate: "2026-12-01", price: 20.5, renewed: true };

beforeEach(() => {
  vi.clearAllMocks();
  listActivePlans.mockResolvedValue(plans);
  assignMemberPlan.mockResolvedValue(result);
  fetchPromoCodeWaiting.mockResolvedValue(null);
});

const open = (planEnd: string | null) => {
  const onDone = vi.fn();
  render(<MemberPlanModal isOpen onClose={vi.fn()} member={{ id: "m1", name: "Sara", planEnd }} onDone={onDone} />);
  return onDone;
};

describe("MemberPlanModal", () => {
  it("fills the price from the plan (to the currency's decimals) and renews from the current end", async () => {
    const onDone = open(future);
    const select = await screen.findByLabelText("membershipPlans.selectPlan");
    await screen.findByRole("option", { name: "Monthly" });
    fireEvent.change(select, { target: { value: "p1" } });
    expect(screen.getByDisplayValue("20.500")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "membershipPlans.save" }));
    await waitFor(() => expect(assignMemberPlan).toHaveBeenCalledWith("m1", "p1", { renew: true, price: 20.5, invoice: true, paymentMethod: "cash", promoCode: "" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith(result));
  });

  it("says what to collect once tax is added to the price, or is in it already", async () => {
    Object.assign(tax, { enabled: true, rate: 10 });
    const { unmount } = render(<MemberPlanModal isOpen onClose={() => undefined} member={{ id: "m1", name: "Sara", planEnd: null }} onDone={() => undefined} />);
    await screen.findByRole("option", { name: "Yearly" });
    fireEvent.change(screen.getByLabelText("membershipPlans.selectPlan"), { target: { value: "p2" } });
    expect(screen.getByTestId("to-collect").textContent).toMatch(/220\.000.*20\.000/);
    unmount();
    tax.pricesIncludeTax = true;
    open(null);
    await screen.findByRole("option", { name: "Yearly" });
    fireEvent.change(screen.getByLabelText("membershipPlans.selectPlan"), { target: { value: "p2" } });
    expect(screen.getByTestId("to-collect").textContent).toMatch(/200\.000.*18\.182/);
    Object.assign(tax, { enabled: false, rate: 0, pricesIncludeTax: false });
  });

  it("lets the owner start fresh instead, and change the price", async () => {
    open(future);
    await screen.findByRole("option", { name: "Yearly" });
    fireEvent.change(screen.getByLabelText("membershipPlans.selectPlan"), { target: { value: "p2" } });
    fireEvent.click(screen.getByLabelText("membershipPlans.continueFromEnd"));
    fireEvent.change(screen.getByDisplayValue("200.000"), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "membershipPlans.save" }));
    await waitFor(() => expect(assignMemberPlan).toHaveBeenCalledWith("m1", "p2", { renew: false, price: 150, invoice: true, paymentMethod: "cash", promoCode: "" }));
  });

  it("never offers to continue from an end date that has already passed", async () => {
    open("2020-01-01");
    await screen.findByRole("option", { name: "Monthly" });
    fireEvent.change(screen.getByLabelText("membershipPlans.selectPlan"), { target: { value: "p1" } });
    expect(screen.queryByLabelText("membershipPlans.continueFromEnd")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "membershipPlans.save" }));
    await waitFor(() => expect(assignMemberPlan).toHaveBeenCalledWith("m1", "p1", { renew: false, price: 20.5, invoice: true, paymentMethod: "cash", promoCode: "" }));
  });

  it("says when it did not work, in the reader's language, and does not close", async () => {
    assignMemberPlan.mockRejectedValue(new Error("This plan is not active"));
    const onDone = open(null);
    await screen.findByRole("option", { name: "Monthly" });
    fireEvent.change(screen.getByLabelText("membershipPlans.selectPlan"), { target: { value: "p1" } });
    fireEvent.click(screen.getByRole("button", { name: "membershipPlans.save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("membershipPlans.failed");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("explains in the reader's language that a frozen membership cannot get a plan yet", async () => {
    assignMemberPlan.mockRejectedValue(new MembershipPlanError("This membership is frozen", "member_frozen"));
    open(null);
    await screen.findByRole("option", { name: "Monthly" });
    fireEvent.change(screen.getByLabelText("membershipPlans.selectPlan"), { target: { value: "p1" } });
    fireEvent.click(screen.getByRole("button", { name: "membershipPlans.save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("members.lifecycle.errors.member_frozen");
  });

  it("tells the owner to create a plan when there are none", async () => {
    listActivePlans.mockResolvedValue([]);
    open(null);
    expect(await screen.findByText("membershipPlans.noPlansHint")).toBeInTheDocument();
  });

  it("can skip the invoice and records how it was paid otherwise", async () => {
    open(null);
    await screen.findByRole("option", { name: "Monthly" });
    fireEvent.change(screen.getByLabelText("membershipPlans.selectPlan"), { target: { value: "p1" } });
    fireEvent.change(screen.getByLabelText("membershipPlans.paymentMethod"), { target: { value: "card" } });
    fireEvent.click(screen.getByRole("button", { name: "membershipPlans.save" }));
    await waitFor(() => expect(assignMemberPlan).toHaveBeenLastCalledWith("m1", "p1", { renew: false, price: 20.5, invoice: true, paymentMethod: "card", promoCode: "" }));

    fireEvent.click(screen.getByLabelText("membershipPlans.recordSale"));
    expect(screen.queryByLabelText("membershipPlans.paymentMethod")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "membershipPlans.save" }));
    await waitFor(() => expect(assignMemberPlan).toHaveBeenLastCalledWith("m1", "p1", expect.objectContaining({ invoice: false })));
  });

  it("never offers an invoice for a free plan", async () => {
    open(null);
    await screen.findByRole("option", { name: "Monthly" });
    fireEvent.change(screen.getByLabelText("membershipPlans.selectPlan"), { target: { value: "p1" } });
    fireEvent.change(screen.getByDisplayValue("20.500"), { target: { value: "0" } });
    expect(screen.getByText("membershipPlans.freeNoInvoice")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "membershipPlans.save" }));
    await waitFor(() => expect(assignMemberPlan).toHaveBeenLastCalledWith("m1", "p1", expect.objectContaining({ price: 0, invoice: false })));
  });

  it("fills in what the customer sent, and says what the code takes off", async () => {
    fetchPromoCodeWaiting.mockResolvedValue({ code: "WELCOME20", planId: "p2" });
    quotePromoCode.mockResolvedValue({ code: "WELCOME20", price: 200, off: 40, final: 160 });
    open(null);
    expect(await screen.findByDisplayValue("WELCOME20")).toBeInTheDocument();
    expect(screen.getByDisplayValue("200.000")).toBeInTheDocument();
    expect(screen.getByText("promoCodes.fromCustomer")).toBeInTheDocument();
    expect(await screen.findByText("promoCodes.quote")).toBeInTheDocument();
    expect(quotePromoCode).toHaveBeenCalledWith("WELCOME20", "p2", "m1", 200);
    fireEvent.click(screen.getByRole("button", { name: "membershipPlans.save" }));
    await waitFor(() => expect(assignMemberPlan).toHaveBeenCalledWith("m1", "p2", expect.objectContaining({ price: 200, promoCode: "WELCOME20" })));
  });

  it("says why a code does nothing, and does not record a free sale", async () => {
    quotePromoCode.mockRejectedValueOnce({ key: "promo_ended" }).mockResolvedValue({ code: "FREE", price: 20.5, off: 20.5, final: 0 });
    open(null);
    await screen.findByRole("option", { name: "Monthly" });
    fireEvent.change(screen.getByLabelText("membershipPlans.selectPlan"), { target: { value: "p1" } });
    const code = screen.getByLabelText("promoCodes.field");
    fireEvent.change(code, { target: { value: "OLD" } });
    expect(await screen.findByText("promoCodes.errors.promo_ended")).toBeInTheDocument();
    fireEvent.change(code, { target: { value: "FREE" } });
    expect(await screen.findByText("membershipPlans.freeNoInvoice")).toBeInTheDocument();
    assignMemberPlan.mockRejectedValue(new MembershipPlanError("This code cannot be used here", "promo_used"));
    fireEvent.click(screen.getByRole("button", { name: "membershipPlans.save" }));
    expect(await screen.findByText("promoCodes.errors.promo_used")).toBeInTheDocument();
  });
});
