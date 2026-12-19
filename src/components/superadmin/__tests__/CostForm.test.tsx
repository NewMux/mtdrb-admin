import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const saveCost = vi.fn();
vi.mock("../../../api/platformAdmin", () => ({ saveCost: (...a: unknown[]) => saveCost(...a) }));
const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("react-hot-toast", () => ({
  toast: { success: (...a: unknown[]) => toastSuccess(...a), error: (...a: unknown[]) => toastError(...a) },
}));

import CostForm from "../CostForm";
import type { PlatformCost } from "../../../types/platformAdmin";

function open(cost: PlatformCost | null = null) {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  render(<CostForm isOpen cost={cost} onClose={onClose} onSaved={onSaved} />);
  return { onSaved, onClose };
}
const name = (v: string) => fireEvent.change(screen.getByLabelText("Name"), { target: { value: v } });
const amount = (v: string) => fireEvent.change(screen.getByLabelText("Amount in US dollars"), { target: { value: v } });
const submit = () => fireEvent.click(screen.getByRole("button", { name: /^(add cost|save)$/i }));

beforeEach(() => {
  vi.clearAllMocks();
  saveCost.mockResolvedValue("c9");
});

describe("CostForm", () => {
  it("has labelled fields and starts monthly", () => {
    open();
    expect(screen.getByRole("dialog", { name: "Add a running cost" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveValue("");
    expect(screen.getByRole("group", { name: "Billed" })).toBeInTheDocument();
    expect(screen.getByLabelText("Every month")).toBeChecked();
  });

  it("refuses a name over 80 characters and a negative amount, as the database does", async () => {
    open();
    name("x".repeat(81));
    amount("-5");
    submit();
    expect(await screen.findByText("Keep the name to 80 characters or fewer.")).toBeInTheDocument();
    expect(screen.getByText("The amount can’t be negative.")).toBeInTheDocument();
    expect(screen.getByLabelText("Name")).toHaveAttribute("aria-invalid", "true");
    expect(saveCost).not.toHaveBeenCalled();
  });

  it("accepts a free service at $0 and an 80-character name", async () => {
    const { onSaved } = open();
    name("y".repeat(80));
    amount("0");
    submit();
    await waitFor(() => expect(saveCost).toHaveBeenCalledWith({ id: undefined, name: "y".repeat(80), amount: 0, period: "month" }));
    expect(onSaved).toHaveBeenCalled();
    expect(toastSuccess).toHaveBeenCalledWith("Cost saved.");
  });

  it("fills in the cost being changed and saves it under its id", async () => {
    open({ id: "c1", name: "Apple Developer Program", amount: 99, period: "year" });
    expect(screen.getByRole("dialog", { name: "Change a running cost" })).toBeInTheDocument();
    expect(screen.getByLabelText("Amount in US dollars")).toHaveValue(99);
    expect(screen.getByLabelText("Every year")).toBeChecked();
    expect(screen.getByText("Counts as $8.25 a month.")).toBeInTheDocument();
    submit();
    await waitFor(() =>
      expect(saveCost).toHaveBeenCalledWith({ id: "c1", name: "Apple Developer Program", amount: 99, period: "year" }),
    );
  });

  it("keeps the form open and says why when saving fails", async () => {
    saveCost.mockRejectedValue(new Error("A name of 1 to 80 characters is required"));
    const { onSaved } = open();
    name("Sentry");
    amount("26");
    submit();
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("That didn't work: A name of 1 to 80 characters is required"));
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Add a running cost" })).toBeInTheDocument();
  });
});
