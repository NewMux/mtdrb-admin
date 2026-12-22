import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

// The pages, the API wrappers and the demo backend together: the stand-in refuses what
// the database refuses (supabase/tests/owner_console_controls.test.sql).
vi.mock("../../../supabaseClient", () => ({
  supabase: {
    rpc: async (name: string, args?: Record<string, unknown>) =>
      (await import("../../../mocks/platformAdminMock")).mockPlatformRpc(name, args),
    storage: { from: () => ({ getPublicUrl: (path: string) => ({ data: { publicUrl: path } }) }) },
  },
}));
vi.mock("react-hot-toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import ActivityLog from "../ActivityLog";
import Controls from "../Controls";
import Moderation from "../Moderation";

const open = (page: React.ReactElement, path = "/") => render(<MemoryRouter initialEntries={[path]}>{page}</MemoryRouter>);
const dialog = () => screen.getByRole("dialog");
const reason = (value = "Because reasons") =>
  fireEvent.change(within(dialog()).getByLabelText(/reason/i), { target: { value } });
const confirm = (name: string) => fireEvent.click(within(dialog()).getByRole("button", { name }));

beforeEach(() => {
  window.sessionStorage.clear();
});

describe("Moderation", () => {
  it("shows a reported post without saying who reported it, and removes it", async () => {
    open(<Moderation />);
    expect(await screen.findByText(/Cheap supplements, message me/)).toBeInTheDocument();
    expect(screen.getByText("What they said: Same advert every day")).toBeInTheDocument();
    expect(screen.queryByText(/reported by/i)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Remove post" }));
    reason("Advertising");
    confirm("Remove post");
    expect(await screen.findByText("No open reports.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Closed" }));
    expect(await screen.findByText(/^Post removed/)).toBeInTheDocument();
  });

  it("deletes a community only once its name is typed", async () => {
    open(<Moderation />, "/?tab=communities");
    fireEvent.click(await screen.findByRole("button", { name: "Delete Weekend Hikers" }));
    reason("Nobody runs it");
    expect(within(dialog()).getByRole("button", { name: "Delete community" })).toBeDisabled();
    fireEvent.change(within(dialog()).getByLabelText(/to confirm/i), { target: { value: "Weekend Hikers" } });
    confirm("Delete community");
    await waitFor(() => expect(screen.queryByText("Weekend Hikers")).toBeNull());
    expect(screen.getByText("Pearl Runners")).toBeInTheDocument();
  });

  it("hides a listing with the reason the business reads, and shows it again", async () => {
    open(<Moderation />, "/?tab=marketplace");
    const row = async () => (await screen.findByRole("link", { name: "Al Noor Fitness" })).closest("li") as HTMLElement;
    fireEvent.click(within(await row()).getByRole("button", { name: "Hide listing" }));
    expect(dialog()).toHaveTextContent(/they will read the reason/i);
    reason("Use your own photo");
    confirm("Hide listing");
    await waitFor(async () => expect(await row()).toHaveTextContent(/Hidden .*: Use your own photo/));
    fireEvent.click(within(await row()).getByRole("button", { name: "Show again" }));
    reason("They changed it");
    confirm("Show listing");
    await waitFor(async () => expect(await row()).toHaveTextContent("Showing"));
  });
});

describe("Controls", () => {
  it("pauses one part and turns it on again", async () => {
    open(<Controls />);
    fireEvent.click(await screen.findByRole("button", { name: "Pause Communities" }));
    expect(dialog()).toHaveTextContent(/Communities and posts are kept/);
    reason("Too much spam tonight");
    confirm("Pause");
    fireEvent.click(await screen.findByRole("button", { name: "Turn on Communities" }));
    reason("It has stopped");
    confirm("Turn on");
    expect(await screen.findByRole("button", { name: "Pause Communities" })).toBeInTheDocument();
  });

  it("publishes an announcement in both languages and ends it", async () => {
    open(<Controls />);
    fireEvent.click(await screen.findByRole("button", { name: "New announcement" }));
    fireEvent.change(within(dialog()).getByLabelText("Message in English"), { target: { value: "Maintenance tonight" } });
    confirm("Publish");
    expect(within(dialog()).getByRole("alert")).toHaveTextContent("both languages");
    fireEvent.change(within(dialog()).getByLabelText("Message in Arabic"), { target: { value: "صيانة الليلة" } });
    confirm("Publish");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await screen.findByText("Maintenance tonight")).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "End now" }));
    expect(await screen.findByText("Ended")).toBeInTheDocument();
  });

  it("shows who has owner access, with nothing to change it", async () => {
    open(<Controls />);
    const access = await screen.findByRole("region", { name: "Owner access" });
    expect(await within(access).findByText("owner@mtdrb.example")).toBeInTheDocument();
    expect(within(access).queryByRole("button")).toBeNull();
  });
});

describe("Activity", () => {
  it("lists everything the console did, in plain words", async () => {
    open(<ActivityLog />);
    expect(await screen.findByText(/^Removed a reported post in Pearl Runners \(1 report closed\)/)).toBeInTheDocument();
    expect(screen.getByText(/^Deleted the community Weekend Hikers/)).toBeInTheDocument();
    expect(screen.getByText(/^Turned off communities/)).toBeInTheDocument();
    expect(screen.getByText(/^Saved an announcement for everyone/)).toBeInTheDocument();
  });
});
