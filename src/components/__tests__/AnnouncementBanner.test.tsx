import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import i18n from "../../i18n";

const rpc = vi.fn();
vi.mock("../../supabaseClient", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import AnnouncementBanner from "../AnnouncementBanner";

const note = { id: "a1", tone: "warning", message_en: "Maintenance tonight", message_ar: "صيانة الليلة" };

beforeEach(async () => {
  window.localStorage.removeItem("mtdrb.closedAnnouncements");
  rpc.mockReset().mockResolvedValue({ data: [note], error: null });
  await act(async () => void (await i18n.changeLanguage("en")));
});

describe("AnnouncementBanner", () => {
  it("shows the message in the person's language", async () => {
    render(<AnnouncementBanner />);
    expect(await screen.findByText("Maintenance tonight")).toBeInTheDocument();
    await act(async () => void (await i18n.changeLanguage("ar")));
    expect(screen.getByText("صيانة الليلة")).toBeInTheDocument();
  });

  it("stays closed on this device once it is closed", async () => {
    const first = render(<AnnouncementBanner />);
    fireEvent.click(await screen.findByRole("button", { name: "Close this announcement" }));
    expect(screen.queryByText("Maintenance tonight")).toBeNull();
    first.unmount();
    render(<AnnouncementBanner />);
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Maintenance tonight")).toBeNull();
  });

  it("shows nothing when there is none, or it can't be read", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: "no such function" } });
    const { container } = render(<AnnouncementBanner />);
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });
});
