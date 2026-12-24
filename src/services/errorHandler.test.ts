import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import toast from "react-hot-toast";
import i18n from "../i18n";
import { watchFailures } from "./errorHandler";
import { captureError } from "./monitoring";

vi.mock("./monitoring", () => ({ captureError: vi.fn() }));

/** jsdom has no PromiseRejectionEvent. */
const reject = (reason: unknown) => {
  const event = Object.assign(new Event("unhandledrejection", { cancelable: true }), { reason });
  window.dispatchEvent(event);
  return event;
};

describe("watchFailures", () => {
  let stop: () => void;
  const shown = vi.spyOn(toast, "error").mockReturnValue("unexpected");
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    stop = watchFailures();
  });
  afterEach(async () => {
    stop();
    vi.clearAllMocks();
    await i18n.changeLanguage("en");
  });

  it("says that something went wrong, once for a burst, and tells MTDRB", () => {
    const broken = new Error("relation does not exist");
    expect(reject(broken).defaultPrevented).toBe(true);
    expect(shown).toHaveBeenCalledWith("Something went wrong. Please try again.", { id: "unexpected" });
    expect(captureError).toHaveBeenCalledWith(broken);
  });

  it("says it in Arabic to an Arabic reader", async () => {
    await i18n.changeLanguage("ar");
    window.dispatchEvent(new ErrorEvent("error", { error: new Error("x"), message: "x" }));
    expect(shown).toHaveBeenCalledWith("حدث خطأ ما. يرجى المحاولة مرة أخرى.", { id: "unexpected" });
  });

  it("says when it is the connection", () => {
    reject(new TypeError("Failed to fetch"));
    expect(shown).toHaveBeenCalledWith("There is no connection to the server. Check your internet and try again.", { id: "unexpected" });
  });

  it("keeps quiet about what the browser says to itself, and after it has stopped", () => {
    reject(new DOMException("signal is aborted without reason", "AbortError"));
    window.dispatchEvent(new ErrorEvent("error", { message: "ResizeObserver loop completed with undelivered notifications." }));
    stop();
    reject(new Error("later"));
    expect(shown).not.toHaveBeenCalled();
    expect(captureError).not.toHaveBeenCalled();
  });
});
